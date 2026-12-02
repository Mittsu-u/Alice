//! Game mode: Bloom normally steps aside for a full-screen app (a game in
//! borderless full screen, a video), hiding the notch and letting every
//! click through. A shortcut (Ctrl+Alt+N unless changed in Settings > Game
//! mode, `bloom-game-mode-hotkey`) toggles game mode, which keeps the notch
//! available over such an app, either always on screen or tucked away until
//! the cursor reaches the top edge (`bloom-game-mode`: "always" or "hover").

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

static GAME_MODE_ACTIVE: AtomicBool = AtomicBool::new(false);
/// Settings > Game mode's main switch (`bloom-game-mode-enabled`, on unless
/// turned off). Off, the shortcut is released and nothing turns game mode on.
static ENABLED: AtomicBool = AtomicBool::new(true);
/// A listed game that turned game mode on, so its closing turns it off; and
/// one the user turned game mode off for, so it isn't turned back on.
static AUTO_PID: AtomicU32 = AtomicU32::new(0);
static SUPPRESSED_PID: AtomicU32 = AtomicU32::new(0);

const HOTKEY_ID: i32 = 0x4247; // "BG"
pub const DEFAULT_HOTKEY: &str = "Ctrl+Alt+N";

/// The thread that owns the shortcut, and a change waiting for it.
static HOTKEY_THREAD: AtomicU32 = AtomicU32::new(0);
static PENDING: Mutex<Option<(String, mpsc::Sender<bool>)>> = Mutex::new(None);
/// WM_APP + 0x47: register the pending shortcut instead of the current one.
const WM_REREGISTER: u32 = 0x8000 + 0x47;
/// WM_APP + 0x48: the main switch changed; register or release the shortcut.
const WM_ENABLED_CHANGED: u32 = 0x8000 + 0x48;

pub fn is_active() -> bool {
    GAME_MODE_ACTIVE.load(Ordering::Relaxed)
}

/// Whether, in game mode, the notch waits hidden for the cursor at the top
/// edge rather than staying on screen.
pub fn hides_until_hover(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "bloom-game-mode").as_deref() != Some("always")
}

fn set_active(app: &AppHandle, active: bool) {
    if GAME_MODE_ACTIVE.swap(active, Ordering::Relaxed) != active {
        let _ = app.emit("game-mode-changed", active);
    }
}

pub fn toggle(app: &AppHandle) {
    if !ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let active = !GAME_MODE_ACTIVE.load(Ordering::Relaxed);
    if !active {
        // Turned off by hand while a listed game runs: leave it off.
        let auto = AUTO_PID.swap(0, Ordering::Relaxed);
        if auto != 0 {
            SUPPRESSED_PID.store(auto, Ordering::Relaxed);
        }
    }
    set_active(app, active);
}

/// "Ctrl+Alt+N" into RegisterHotKey's modifiers and virtual key. Needs a
/// modifier, unless the key is F1-F24.
fn parse_hotkey(text: &str) -> Option<(u32, u32)> {
    // MOD_ALT 1, MOD_CONTROL 2, MOD_SHIFT 4, MOD_WIN 8.
    let mut mods = 0u32;
    let mut key: Option<u32> = None;
    for part in text.split('+').map(|p| p.trim()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= 2,
            "alt" => mods |= 1,
            "shift" => mods |= 4,
            "win" => mods |= 8,
            "space" => key = Some(0x20),
            other => {
                if key.is_some() {
                    return None;
                }
                let upper = other.to_ascii_uppercase();
                let bytes = upper.as_bytes();
                key = if bytes.len() == 1
                    && (bytes[0].is_ascii_uppercase() || bytes[0].is_ascii_digit())
                {
                    Some(bytes[0] as u32)
                } else if let Some(n) = upper.strip_prefix('F').and_then(|n| n.parse::<u32>().ok())
                {
                    (1..=24).contains(&n).then_some(0x70 + n - 1)
                } else {
                    None
                };
                key?;
            }
        }
    }
    let key = key?;
    let function_key = (0x70..=0x87).contains(&key);
    if mods == 0 && !function_key {
        return None;
    }
    Some((mods, key))
}

unsafe fn register(text: &str) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, HOT_KEY_MODIFIERS, MOD_NOREPEAT,
    };
    let Some((mods, key)) = parse_hotkey(text) else {
        return false;
    };
    RegisterHotKey(None, HOTKEY_ID, HOT_KEY_MODIFIERS(mods) | MOD_NOREPEAT, key).is_ok()
}

/// Registers the shortcut on a thread of its own, which waits for it and
/// for changes from Settings.
pub fn setup_hotkey(app: AppHandle) {
    std::thread::spawn(move || unsafe {
        use windows::Win32::System::Threading::GetCurrentThreadId;
        use windows::Win32::UI::Input::KeyboardAndMouse::UnregisterHotKey;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY, WM_USER,
        };
        // Create this thread's message queue before anyone posts to it.
        let mut message = MSG::default();
        let _ = PeekMessageW(&mut message, None, WM_USER, WM_USER, PM_NOREMOVE);
        HOTKEY_THREAD.store(GetCurrentThreadId(), Ordering::Relaxed);

        ENABLED.store(
            crate::utils::get_setting_str(&app, "bloom-game-mode-enabled").as_deref()
                != Some("false"),
            Ordering::Relaxed,
        );
        let saved = crate::utils::get_setting_str(&app, "bloom-game-mode-hotkey")
            .filter(|s| parse_hotkey(s).is_some())
            .unwrap_or_else(|| DEFAULT_HOTKEY.to_string());
        // Another app may already own the shortcut; Settings can pick another.
        // With game mode switched off it stays free for other apps.
        let mut current = Some(saved);
        if ENABLED.load(Ordering::Relaxed) && !register(current.as_deref().unwrap_or("")) {
            current = None;
        }

        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            if message.message == WM_HOTKEY && message.wParam.0 == HOTKEY_ID as usize {
                toggle(&app);
            } else if message.message == WM_ENABLED_CHANGED {
                let _ = UnregisterHotKey(None, HOTKEY_ID);
                if ENABLED.load(Ordering::Relaxed) {
                    if let Some(combo) = &current {
                        register(combo);
                    }
                }
            } else if message.message == WM_REREGISTER {
                let Some((next, reply)) = PENDING.lock().ok().and_then(|mut p| p.take()) else {
                    continue;
                };
                if !ENABLED.load(Ordering::Relaxed) {
                    // Nothing to register while switched off; used when on.
                    current = Some(next);
                    let _ = reply.send(true);
                    continue;
                }
                let _ = UnregisterHotKey(None, HOTKEY_ID);
                if register(&next) {
                    current = Some(next);
                    let _ = reply.send(true);
                } else {
                    // Taken by another app: keep the one that worked.
                    if let Some(old) = &current {
                        register(old);
                    }
                    let _ = reply.send(false);
                }
            }
        }
    });
}

/// Switches the shortcut. Fails when it isn't a valid shortcut or another
/// app already uses it; the caller saves the setting only on success.
#[tauri::command]
pub fn set_game_mode_hotkey(hotkey: String) -> Result<(), String> {
    if parse_hotkey(&hotkey).is_none() {
        return Err("invalid".into());
    }
    let thread = HOTKEY_THREAD.load(Ordering::Relaxed);
    if thread == 0 {
        return Err("unavailable".into());
    }
    let (tx, rx) = mpsc::channel();
    if let Ok(mut pending) = PENDING.lock() {
        *pending = Some((hotkey, tx));
    }
    unsafe {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
        if PostThreadMessageW(thread, WM_REREGISTER, WPARAM(0), LPARAM(0)).is_err() {
            return Err("unavailable".into());
        }
    }
    match rx.recv_timeout(Duration::from_secs(2)) {
        Ok(true) => Ok(()),
        Ok(false) => Err("taken".into()),
        Err(_) => Err("unavailable".into()),
    }
}

/// Settings > Game mode's main switch.
#[tauri::command]
pub fn set_game_mode_enabled(app: AppHandle, enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
    if !enabled {
        AUTO_PID.store(0, Ordering::Relaxed);
        set_active(&app, false);
    }
    let thread = HOTKEY_THREAD.load(Ordering::Relaxed);
    if thread != 0 {
        unsafe {
            use windows::Win32::Foundation::{LPARAM, WPARAM};
            use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
            let _ = PostThreadMessageW(thread, WM_ENABLED_CHANGED, WPARAM(0), LPARAM(0));
        }
    }
}

#[tauri::command]
pub fn get_game_mode() -> bool {
    is_active()
}

/// The executable names (lowercase, e.g. "fortniteclient-win64-shipping.exe")
/// that turn game mode on (`bloom-game-mode-games`: [{ name, exe }]).
fn listed_games(app: &AppHandle) -> Vec<String> {
    let Some(raw) = crate::utils::get_setting_str(app, "bloom-game-mode-games") else {
        return Vec::new();
    };
    let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(&raw)
    else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| item.get("exe")?.as_str())
        .map(|exe| exe.to_ascii_lowercase())
        .collect()
}

/// A process's executable file name, lowercase, and whether it still runs.
fn process_info(pid: u32) -> Option<(String, bool)> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    if pid == 0 {
        return None;
    }
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 520];
        let mut length = buffer.len() as u32;
        let name = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
        .ok()
        .map(|_| {
            let path = String::from_utf16_lossy(&buffer[..length as usize]);
            path.rsplit(['\\', '/'])
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
        });
        let mut code = 0u32;
        // STILL_ACTIVE (259) while the process runs.
        let alive = GetExitCodeProcess(process, &mut code).is_ok() && code == 259;
        let _ = CloseHandle(process);
        Some((name.unwrap_or_default(), alive))
    }
}

fn process_alive(pid: u32) -> bool {
    process_info(pid).is_some_and(|(_, alive)| alive)
}

/// Turns game mode on when a listed game comes to the front, and off again
/// when the game that turned it on closes.
pub fn setup_auto_games(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(1000));
        if !ENABLED.load(Ordering::Relaxed) {
            continue;
        }
        let suppressed = SUPPRESSED_PID.load(Ordering::Relaxed);
        if suppressed != 0 && !process_alive(suppressed) {
            SUPPRESSED_PID.store(0, Ordering::Relaxed);
        }
        let auto = AUTO_PID.load(Ordering::Relaxed);
        if auto != 0 {
            if !process_alive(auto) {
                AUTO_PID.store(0, Ordering::Relaxed);
                set_active(&app, false);
            }
            continue;
        }
        let games = listed_games(&app);
        if games.is_empty() {
            continue;
        }
        let pid = unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{
                GetForegroundWindow, GetWindowThreadProcessId,
            };
            let mut pid = 0u32;
            GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
            pid
        };
        if pid == 0 || pid == SUPPRESSED_PID.load(Ordering::Relaxed) {
            continue;
        }
        if let Some((exe, true)) = process_info(pid) {
            if games.iter().any(|g| *g == exe) {
                AUTO_PID.store(pid, Ordering::Relaxed);
                set_active(&app, true);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::parse_hotkey;

    #[test]
    fn parses_shortcuts() {
        assert_eq!(parse_hotkey("Ctrl+Alt+N"), Some((3, b'N' as u32)));
        assert_eq!(parse_hotkey("Win+Shift+5"), Some((12, b'5' as u32)));
        assert_eq!(parse_hotkey("F9"), Some((0, 0x78)));
        assert_eq!(parse_hotkey("N"), None);
        assert_eq!(parse_hotkey("Ctrl+N+M"), None);
        assert_eq!(parse_hotkey("Ctrl+Tab"), None);
    }
}
