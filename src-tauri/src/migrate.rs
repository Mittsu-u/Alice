//! First run as Alice: bring over what Bloom had.
//!
//! Alice has its own identifier (`com.mittsu.alice`), so Windows gives it new
//! folders for settings and data. The first time it starts, before any window
//! or webview exists, it copies Bloom's folders (`com.sehaz.bloom`) so
//! nothing is lost: settings, pinned apps, icons, the shelf, and the webview's
//! own storage. It also moves "start with Windows" over from an older entry.
//!
//! It runs once: when Alice's settings folder already exists, it does nothing.

use std::path::{Path, PathBuf};

const OLD_ID: &str = "com.sehaz.bloom";
const NEW_ID: &str = "com.mittsu.alice";
/// Names earlier builds were installed under, as "start with Windows" entries.
const OLD_AUTOSTART: &[&str] = &["Bloom Beta", "Bloom Test"];
/// Alice's own "start with Windows" entry (the autostart plugin names it after
/// the product name).
const NEW_AUTOSTART: &str = "Alice";
/// Browser caches the webview rebuilds by itself: not worth copying.
const SKIP_DIRS: &[&str] = &[
    "Cache",
    "Code Cache",
    "GPUCache",
    "GrShaderCache",
    "ShaderCache",
    "DawnCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "Crashpad",
];

pub fn from_bloom() {
    let Some(roaming) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return;
    };
    let new_roaming = roaming.join(NEW_ID);
    if new_roaming.exists() {
        return; // Alice has run before.
    }
    let old_roaming = roaming.join(OLD_ID);
    let had_bloom = old_roaming.is_dir();
    if had_bloom {
        copy_dir(&old_roaming, &new_roaming);
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        let old_local = local.join(OLD_ID);
        if old_local.is_dir() {
            copy_dir(&old_local, &local.join(NEW_ID));
        }
    }
    let _ = std::fs::create_dir_all(&new_roaming);
    let _ = std::fs::write(
        new_roaming.join("migrated-from-bloom.txt"),
        if had_bloom {
            "Settings and data were copied from Bloom (com.sehaz.bloom) on Alice's first run.\n"
        } else {
            "No Bloom settings were found on Alice's first run.\n"
        },
    );
    move_autostart();
}

/// Copies a folder tree, file by file. A file that can't be copied (in use,
/// no permission) is skipped rather than stopping the rest.
fn copy_dir(from: &Path, to: &Path) {
    if std::fs::create_dir_all(to).is_err() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(from) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let source = entry.path();
        let target = to.join(&name);
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if SKIP_DIRS.iter().any(|skip| name.eq_ignore_ascii_case(skip)) {
                continue;
            }
            copy_dir(&source, &target);
        } else if kind.is_file() {
            let _ = std::fs::copy(&source, &target);
        }
    }
}

/// An earlier build's "start with Windows" entry would launch an uninstalled exe:
/// remove it, and if there was one, start Alice with Windows instead.
fn move_autostart() {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
    };
    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }
    unsafe {
        let path = wide(r"Software\Microsoft\Windows\CurrentVersion\Run");
        let mut key = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            Some(0),
            KEY_QUERY_VALUE | KEY_SET_VALUE,
            &mut key,
        )
        .is_err()
        {
            return;
        }
        let mut found = false;
        for old in OLD_AUTOSTART {
            let name = wide(old);
            let exists =
                RegQueryValueExW(key, PCWSTR(name.as_ptr()), None, None, None, None).is_ok();
            if exists && RegDeleteValueW(key, PCWSTR(name.as_ptr())).is_ok() {
                found = true;
            }
        }
        if found {
            if let Ok(exe) = std::env::current_exe() {
                let command = format!("\"{}\"", exe.display());
                let data: Vec<u8> = wide(&command)
                    .iter()
                    .flat_map(|unit| unit.to_le_bytes())
                    .collect();
                let name = wide(NEW_AUTOSTART);
                let _ = RegSetValueExW(key, PCWSTR(name.as_ptr()), Some(0), REG_SZ, Some(&data));
            }
        }
        let _ = RegCloseKey(key);
    }
}
