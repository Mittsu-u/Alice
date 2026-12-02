//! Passing files between the PC and a phone on the same Wi-Fi.
//!
//! Sharing starts a small HTTP server on the local network. Its address, with
//! a random token in the path, goes into a QR code the phone scans; the page it
//! opens lists the shelf's files to download and takes uploads, which are saved
//! to `Downloads\Bloom`. Nothing is installed on the phone.
//!
//! Every request must carry the token, and the server stops by itself after
//! `IDLE_TIMEOUT` without requests (or when sharing is turned off). It speaks
//! just enough HTTP/1.1 for one page, a JSON list, downloads and uploads, one
//! thread per connection, with `Connection: close`.

use serde::Serialize;
use std::collections::hash_map::RandomState;
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

/// The server stops after this long without a request from the phone.
const IDLE_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// Uploads larger than this are refused.
const MAX_UPLOAD_BYTES: u64 = 8 * 1024 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 16 * 1024;
/// Connections served at once; more are closed straight away.
const MAX_CONNECTIONS: usize = 32;
/// Room always left free on the disk an upload is saved to.
const DISK_RESERVE_BYTES: u64 = 1024 * 1024 * 1024;
/// Files from the phone left in Bloom's folder longer than this are removed
/// when sharing starts again.
const INBOX_KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);
static OPEN_CONNECTIONS: AtomicUsize = AtomicUsize::new(0);

struct Share {
    token: String,
    files: Arc<Mutex<Vec<PathBuf>>>,
    stop: Arc<AtomicBool>,
}

static SHARE: Mutex<Option<Share>> = Mutex::new(None);
/// Once sharing is ended (from either side), when the phone's window to
/// download what's left closes, in ms since the epoch; 0 while sharing. In
/// between the page shows that sharing ended, takes no uploads, and still
/// serves the files.
static ENDED_UNTIL_MS: AtomicU64 = AtomicU64::new(0);

fn is_ended() -> bool {
    ENDED_UNTIL_MS.load(Ordering::Relaxed) != 0
}

/// Ends sharing, leaving the phone `minutes` to download the files.
fn end_with(minutes: u64) {
    if !is_ended() {
        ENDED_UNTIL_MS.store(now_ms() + minutes.clamp(1, 120) * 60_000, Ordering::Relaxed);
    }
}

/// Ends sharing from the PC; the phone keeps the files for the minutes set
/// in Settings (`bloom-share-download-minutes`).
pub fn end(app: &AppHandle) {
    let alive = SHARE
        .lock()
        .map(|g| g.as_ref().is_some_and(|s| !s.stop.load(Ordering::Relaxed)))
        .unwrap_or(false);
    if alive {
        end_with(download_minutes(app));
    }
}

fn download_minutes(app: &AppHandle) -> u64 {
    crate::utils::get_setting_str(app, "bloom-share-download-minutes")
        .and_then(|v| v.parse().ok())
        .unwrap_or(10)
}
/// Milliseconds since the epoch of the last request, for the idle timeout.
static LAST_ACTIVITY_MS: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Serialize)]
pub struct ShareInfo {
    pub url: String,
    pub timeout_secs: u64,
    /// Windows has the current network marked as Public (a café, a school):
    /// the link travels unencrypted, so others there could see it.
    pub public_network: bool,
}

#[derive(Clone, Serialize)]
struct Received {
    path: String,
    name: String,
}

/// A file arriving from the phone: sent when it starts, as it comes in and
/// when it's saved (`state` "progress", "done" or "error").
#[derive(Clone, Serialize)]
struct UploadProgress {
    id: u64,
    name: String,
    received: u64,
    total: u64,
    state: &'static str,
    path: Option<String>,
}

static NEXT_UPLOAD_ID: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 128 random bits as 32 hex digits. `RandomState` is seeded from the OS's
/// random source, which is enough for a link that lives a few minutes on a
/// home network and needs no extra dependency.
fn random_token() -> String {
    let mut out = String::new();
    for i in 0..2u64 {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u64(i);
        hasher.write_u128(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        out.push_str(&format!("{:016x}", hasher.finish()));
    }
    out
}

/// The PC's address on the local network: the one Windows would use to reach
/// the internet. Connecting a UDP socket sends nothing.
fn local_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket
        .connect("8.8.8.8:80")
        .or_else(|_| socket.connect("192.168.0.1:80"))
        .ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_unspecified() || ip.is_loopback() {
        None
    } else {
        Some(ip)
    }
}

/// Where files from the phone wait on the shelf until they're saved to
/// Downloads (clicking their tile, see `save_to_downloads`).
fn received_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?.join("phone-inbox");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

#[derive(Clone, Serialize)]
struct SaveProgress {
    path: String,
    copied: u64,
    total: u64,
    state: &'static str,
    saved: Option<String>,
}

/// Copies a shelf file into the user's Downloads folder, reporting progress
/// as `shelf-download` events for the tile's ring.
pub fn save_to_downloads(app: &AppHandle, source: String) -> Result<(), String> {
    let downloads = app.path().download_dir().map_err(|e| e.to_string())?;
    let from = PathBuf::from(&source);
    if !from.is_file() {
        return Err("not-a-file".into());
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let total = std::fs::metadata(&from).map(|m| m.len()).unwrap_or(0);
        let report = |copied: u64, state: &'static str, saved: Option<String>| {
            let _ = app.emit(
                "shelf-download",
                SaveProgress {
                    path: source.clone(),
                    copied,
                    total,
                    state,
                    saved,
                },
            );
        };
        let name = from
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "archivo".to_string());
        let target = unique_path(&downloads, &sanitize_name(&name));
        let result = (|| -> std::io::Result<()> {
            let mut input = File::open(&from)?;
            let mut out = File::create(&target)?;
            let mut buf = vec![0u8; 512 * 1024];
            let mut copied = 0u64;
            let mut last = std::time::Instant::now();
            loop {
                let n = input.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])?;
                copied += n as u64;
                if last.elapsed() >= Duration::from_millis(100) {
                    last = std::time::Instant::now();
                    report(copied, "progress", None);
                }
            }
            out.flush()
        })();
        match result {
            Ok(()) => {
                // A file that came from the phone keeps its "from the
                // internet" mark in Downloads, so Windows still warns.
                copy_zone_mark(&from, &target);
                report(total, "done", Some(target.to_string_lossy().to_string()))
            }
            Err(_) => {
                let _ = std::fs::remove_file(&target);
                report(0, "error", None);
            }
        }
    });
    Ok(())
}

/// Starts sharing `files` (or updates them, if already sharing) and returns
/// the address to put in the QR code.
pub fn start(app: &AppHandle, files: Vec<String>) -> Result<ShareInfo, String> {
    let files: Vec<PathBuf> = files.into_iter().map(PathBuf::from).collect();
    LAST_ACTIVITY_MS.store(now_ms(), Ordering::Relaxed);
    let ip = local_ip().ok_or("no-network")?;

    let mut guard = SHARE.lock().map_err(|e| e.to_string())?;
    // A share that was ended only lingers for the phone's downloads; a new
    // one replaces it.
    if is_ended() {
        if let Some(old) = guard.take() {
            old.stop.store(true, Ordering::Relaxed);
        }
    }
    ENDED_UNTIL_MS.store(0, Ordering::Relaxed);
    if let Some(share) = guard.as_ref() {
        if !share.stop.load(Ordering::Relaxed) {
            if let Ok(mut list) = share.files.lock() {
                *list = files;
            }
            let port = PORT.load(Ordering::Relaxed);
            return Ok(ShareInfo {
                url: format!("http://{ip}:{port}/{}/", share.token),
                timeout_secs: IDLE_TIMEOUT.as_secs(),
                public_network: on_public_network(),
            });
        }
    }

    let listener = TcpListener::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    PORT.store(port as u64, Ordering::Relaxed);

    let token = random_token();
    let stop = Arc::new(AtomicBool::new(false));
    let shared_files = Arc::new(Mutex::new(files));
    *guard = Some(Share {
        token: token.clone(),
        files: shared_files.clone(),
        stop: stop.clone(),
    });
    drop(guard);

    let app_handle = app.clone();
    let server_token = token.clone();
    std::thread::spawn(move || {
        serve(app_handle, listener, server_token, shared_files, stop);
    });

    clean_inbox(app);
    Ok(ShareInfo {
        url: format!("http://{ip}:{port}/{token}/"),
        timeout_secs: IDLE_TIMEOUT.as_secs(),
        public_network: on_public_network(),
    })
}

static PORT: AtomicU64 = AtomicU64::new(0);

/// Replaces the files offered, while sharing.
pub fn update(files: Vec<String>) {
    // After ending, the phone keeps what was shared then.
    if is_ended() {
        return;
    }
    if let Ok(guard) = SHARE.lock() {
        if let Some(share) = guard.as_ref() {
            if let Ok(mut list) = share.files.lock() {
                *list = files.into_iter().map(PathBuf::from).collect();
            }
        }
    }
}

pub fn stop() {
    if let Ok(mut guard) = SHARE.lock() {
        if let Some(share) = guard.take() {
            share.stop.store(true, Ordering::Relaxed);
        }
    }
}

fn serve(
    app: AppHandle,
    listener: TcpListener,
    token: String,
    files: Arc<Mutex<Vec<PathBuf>>>,
    stop: Arc<AtomicBool>,
) {
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        // Ended: the server lasts until the phone's download window closes.
        let ended_until = ENDED_UNTIL_MS.load(Ordering::Relaxed);
        if ended_until != 0 && now_ms() > ended_until {
            stop.store(true, Ordering::Relaxed);
            if let Ok(mut guard) = SHARE.lock() {
                if guard.as_ref().is_some_and(|s| Arc::ptr_eq(&s.stop, &stop)) {
                    *guard = None;
                }
            }
            break;
        }
        let idle = now_ms().saturating_sub(LAST_ACTIVITY_MS.load(Ordering::Relaxed));
        if ended_until == 0 && idle > IDLE_TIMEOUT.as_millis() as u64 {
            stop.store(true, Ordering::Relaxed);
            if let Ok(mut guard) = SHARE.lock() {
                if guard.as_ref().is_some_and(|s| Arc::ptr_eq(&s.stop, &stop)) {
                    *guard = None;
                }
            }
            let _ = app.emit("phone-share-stopped", ());
            break;
        }
        match listener.accept() {
            Ok((stream, _)) => {
                if OPEN_CONNECTIONS.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
                    drop(stream);
                    continue;
                }
                OPEN_CONNECTIONS.fetch_add(1, Ordering::Relaxed);
                let app = app.clone();
                let token = token.clone();
                let files = files.clone();
                let stop = stop.clone();
                std::thread::spawn(move || {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
                    let _ = handle(&app, stream, &token, &files, &stop);
                    OPEN_CONNECTIONS.fetch_sub(1, Ordering::Relaxed);
                });
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(300)),
        }
    }
}

struct Request {
    method: String,
    path: String,
    query: String,
    content_length: u64,
    accept_language: String,
}

fn read_request(stream_reader: &mut BufReader<TcpStream>) -> Option<Request> {
    // The request line and headers are read through a cap, so a line that
    // never ends can't grow without bound; the body is read afterwards from
    // the same buffered reader.
    let mut reader = stream_reader.by_ref().take(MAX_HEADER_BYTES as u64);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    if !first.ends_with('\n') {
        return None;
    }
    let mut parts = first.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target, String::new()),
    };

    let mut content_length = 0u64;
    let mut accept_language = String::new();
    let mut total = first.len();
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).ok()?;
        total += n;
        if n == 0 || total > MAX_HEADER_BYTES || !line.ends_with('\n') {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            let value = value.trim();
            match name.trim().to_ascii_lowercase().as_str() {
                "content-length" => content_length = value.parse().unwrap_or(0),
                "accept-language" => accept_language = value.to_string(),
                _ => {}
            }
        }
    }
    Some(Request {
        method,
        path,
        query,
        content_length,
        accept_language,
    })
}

fn respond(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    extra_headers: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n{extra_headers}\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

fn not_found(stream: &mut TcpStream) -> std::io::Result<()> {
    respond(
        stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        "",
        b"Not found",
    )
}

fn handle(
    app: &AppHandle,
    stream: TcpStream,
    token: &str,
    files: &Arc<Mutex<Vec<PathBuf>>>,
    stop: &Arc<AtomicBool>,
) -> std::io::Result<()> {
    let mut writer = stream.try_clone()?;
    let mut reader = BufReader::new(stream);
    let Some(req) = read_request(&mut reader) else {
        return Ok(());
    };
    if stop.load(Ordering::Relaxed) {
        return not_found(&mut writer);
    }

    // Everything lives under /<token>/; anything else gets a bare 404.
    let prefix = format!("/{token}/");
    let Some(rest) = req.path.strip_prefix(&prefix).map(str::to_string) else {
        return not_found(&mut writer);
    };
    LAST_ACTIVITY_MS.store(now_ms(), Ordering::Relaxed);
    // The page polls its list every few seconds while it's open, so these
    // tell the notch a phone is still there.
    let _ = app.emit("phone-share-ping", ());

    let current: Vec<PathBuf> = files
        .lock()
        .map(|list| list.iter().filter(|p| p.is_file()).cloned().collect())
        .unwrap_or_default();

    match (req.method.as_str(), rest.as_str()) {
        ("GET", "") => {
            let spanish = req.accept_language.to_ascii_lowercase().starts_with("es");
            let _ = app.emit("phone-share-connected", ());
            respond(
                &mut writer,
                "200 OK",
                "text/html; charset=utf-8",
                "",
                page_html(spanish).as_bytes(),
            )
        }
        ("GET", "list") => {
            let items: Vec<serde_json::Value> = current
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    serde_json::json!({
                        "id": i,
                        "name": p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                        "size": std::fs::metadata(p).map(|m| m.len()).unwrap_or(0),
                    })
                })
                .collect();
            let ended_until = ENDED_UNTIL_MS.load(Ordering::Relaxed);
            let body = serde_json::to_vec(&serde_json::json!({
                "ended": ended_until != 0,
                "remaining": if ended_until != 0 { ended_until.saturating_sub(now_ms()) / 1000 } else { 0 },
                "items": items,
            }))
            .unwrap_or_else(|_| b"{}".to_vec());
            respond(&mut writer, "200 OK", "application/json", "", &body)
        }
        ("GET", path) if path.starts_with("file/") => {
            let index: usize = path["file/".len()..].parse().unwrap_or(usize::MAX);
            let Some(file_path) = current.get(index) else {
                return not_found(&mut writer);
            };
            // ?inline=1 is the page's thumbnail of an image; otherwise a download.
            let inline = query_param(&req.query, "inline").is_some();
            send_file(&mut writer, file_path, inline)
        }
        // "Finish" on the phone's page ends sharing, as it would on the PC.
        ("POST", "stop") => {
            if !is_ended() {
                end_with(download_minutes(app));
                let _ = app.emit("phone-share-stopped", ());
            }
            respond(
                &mut writer,
                "200 OK",
                "text/plain; charset=utf-8",
                "",
                b"OK",
            )
        }
        ("POST", "upload") if is_ended() => respond(
            &mut writer,
            "410 Gone",
            "text/plain; charset=utf-8",
            "",
            b"Sharing ended",
        ),
        ("POST", "upload") => {
            let name = query_param(&req.query, "name").unwrap_or_else(|| "archivo".to_string());
            if req.content_length == 0 || req.content_length > MAX_UPLOAD_BYTES {
                return respond(
                    &mut writer,
                    "413 Payload Too Large",
                    "text/plain; charset=utf-8",
                    "",
                    b"Too large",
                );
            }
            let Some(dir) = received_dir(app) else {
                return respond(
                    &mut writer,
                    "500 Internal Server Error",
                    "text/plain; charset=utf-8",
                    "",
                    b"No folder",
                );
            };
            if free_space(&dir)
                .is_some_and(|free| req.content_length.saturating_add(DISK_RESERVE_BYTES) > free)
            {
                return respond(
                    &mut writer,
                    "507 Insufficient Storage",
                    "text/plain; charset=utf-8",
                    "",
                    b"Not enough space",
                );
            }
            match receive_file(app, &mut reader, req.content_length, &dir, &name) {
                Ok(saved) => {
                    let saved_name = saved
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let _ = app.emit(
                        "phone-share-received",
                        Received {
                            path: saved.to_string_lossy().to_string(),
                            name: saved_name,
                        },
                    );
                    respond(
                        &mut writer,
                        "200 OK",
                        "text/plain; charset=utf-8",
                        "",
                        b"OK",
                    )
                }
                Err(_) => respond(
                    &mut writer,
                    "500 Internal Server Error",
                    "text/plain; charset=utf-8",
                    "",
                    b"Upload failed",
                ),
            }
        }
        _ => not_found(&mut writer),
    }
}

/// Marks a file as downloaded from the internet (the Zone.Identifier stream
/// browsers add), so SmartScreen and Office warn before it runs or opens.
/// Fails quietly on drives without NTFS streams.
fn mark_from_internet(path: &Path) {
    let stream = PathBuf::from(format!("{}:Zone.Identifier", path.display()));
    let _ = std::fs::write(stream, b"[ZoneTransfer]\r\nZoneId=3\r\n");
}

fn copy_zone_mark(from: &Path, to: &Path) {
    let source = PathBuf::from(format!("{}:Zone.Identifier", from.display()));
    if let Ok(mark) = std::fs::read(source) {
        let _ = std::fs::write(
            PathBuf::from(format!("{}:Zone.Identifier", to.display())),
            mark,
        );
    }
}

/// Bytes free for this user on the drive holding `dir`.
fn free_space(dir: &Path) -> Option<u64> {
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let mut available = 0u64;
    unsafe {
        GetDiskFreeSpaceExW(
            windows::core::PCWSTR(wide.as_ptr()),
            Some(&mut available),
            None,
            None,
        )
        .ok()?;
    }
    Some(available)
}

/// Removes files from the phone that have waited in Bloom's folder for a week.
fn clean_inbox(app: &AppHandle) {
    let Some(dir) = received_dir(app) else { return };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > INBOX_KEEP);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Whether Windows has the network in use marked as Public. Wi-Fi networks
/// are matched by name to their profile under NetworkList; a wired one is
/// looked up the same way when Windows names it after nothing better.
fn on_public_network() -> bool {
    use windows::Win32::System::Registry::{RegEnumKeyExW, HKEY_LOCAL_MACHINE, REG_DWORD};
    let Some(ssid) = crate::wifi::connected_ssid() else {
        return false;
    };
    unsafe {
        let Some(root) = crate::tray::open_key(
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\NetworkList\\Profiles",
        ) else {
            return false;
        };
        let mut public = false;
        for index in 0..1024 {
            let mut name = [0u16; 256];
            let mut length = name.len() as u32;
            if RegEnumKeyExW(
                root.0,
                index,
                Some(windows::core::PWSTR(name.as_mut_ptr())),
                &mut length,
                None,
                None,
                None,
                None,
            )
            .is_err()
            {
                break;
            }
            let key_name = String::from_utf16_lossy(&name[..length as usize]);
            let Some(key) = crate::tray::open_key(root.0, &key_name) else {
                continue;
            };
            let Some(profile) = crate::tray::string(key.0, "ProfileName") else {
                continue;
            };
            // Windows numbers repeats: "Casa", "Casa 2".
            let same = profile == ssid
                || profile
                    .strip_prefix(&ssid)
                    .is_some_and(|rest| rest.trim_start().chars().all(|c| c.is_ascii_digit()));
            if !same {
                continue;
            }
            let category = crate::tray::value(key.0, "Category", REG_DWORD)
                .and_then(|v| <[u8; 4]>::try_from(v).ok())
                .map(u32::from_le_bytes);
            match category {
                Some(0) => public = true,
                // An exact private match wins over an older public "Casa 2".
                Some(_) if profile == ssid => return false,
                _ => {}
            }
        }
        public
    }
}

/// The type to serve a file as, for the page's image thumbnails.
fn content_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    }
}

fn send_file(stream: &mut TcpStream, path: &Path, inline: bool) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    // An ASCII fallback, then the real name for browsers that read filename*.
    let ascii: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let (kind, disposition) = if inline && content_type(path) != "application/octet-stream" {
        (content_type(path), "inline")
    } else {
        ("application/octet-stream", "attachment")
    };
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\nContent-Disposition: {disposition}; filename=\"{ascii}\"; filename*=UTF-8''{}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        percent_encode(&name)
    );
    stream.write_all(head.as_bytes())?;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        stream.write_all(&buf[..n])?;
        LAST_ACTIVITY_MS.store(now_ms(), Ordering::Relaxed);
    }
    stream.flush()
}

fn receive_file(
    app: &AppHandle,
    reader: &mut BufReader<TcpStream>,
    length: u64,
    dir: &Path,
    name: &str,
) -> std::io::Result<PathBuf> {
    let target = unique_path(dir, &sanitize_name(name));
    let id = NEXT_UPLOAD_ID.fetch_add(1, Ordering::Relaxed);
    let shown_name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let report = |received: u64, state: &'static str, path: Option<String>| {
        let _ = app.emit(
            "phone-share-upload",
            UploadProgress {
                id,
                name: shown_name.clone(),
                received,
                total: length,
                state,
                path,
            },
        );
    };
    report(0, "progress", None);
    let mut last_report = std::time::Instant::now();
    let partial = target.with_file_name(format!(
        "{}.part",
        target
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    ));
    let result = (|| {
        let mut out = File::create(&partial)?;
        let mut remaining = length;
        let mut buf = vec![0u8; 256 * 1024];
        while remaining > 0 {
            let want = remaining.min(buf.len() as u64) as usize;
            let n = reader.read(&mut buf[..want])?;
            if n == 0 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "upload cut short",
                ));
            }
            out.write_all(&buf[..n])?;
            remaining -= n as u64;
            LAST_ACTIVITY_MS.store(now_ms(), Ordering::Relaxed);
            // A few updates a second are enough for a smooth bar.
            if last_report.elapsed() >= Duration::from_millis(120) {
                last_report = std::time::Instant::now();
                report(length - remaining, "progress", None);
            }
        }
        out.flush()?;
        Ok(())
    })();
    let result = result.and_then(|()| std::fs::rename(&partial, &target));
    match result {
        Ok(()) => {
            mark_from_internet(&target);
            report(length, "done", Some(target.to_string_lossy().to_string()));
            Ok(target)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&partial);
            report(0, "error", None);
            Err(e)
        }
    }
}

/// A file name safe for Windows: no path parts, reserved characters or
/// trailing dots and spaces.
fn sanitize_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    let mut result: String = trimmed.chars().take(150).collect();
    let stem = result.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if result.is_empty() || reserved.contains(&stem.as_str()) {
        result = format!("archivo_{result}");
    }
    result
}

/// `name`, or "name (2).ext", "name (3).ext"... if it's taken.
fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 2..10_000 {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem} ({}){ext}", now_ms()))
}

fn percent_encode(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(v) => {
                        out.push(v);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

/// The phone's page: the PC's files to download and a button to send files.
fn page_html(spanish: bool) -> String {
    let strings: &[(&str, &str)] = if spanish {
        &[
            ("title", "Alice · Pasar archivos"),
            ("fromPc", "Archivos de la PC"),
            ("tapHint", "Toca un archivo para guardarlo en Descargas."),
            (
                "none",
                "No hay archivos en la repisa. Arrástralos al notch en la PC.",
            ),
            ("send", "Enviar archivos a la PC"),
            ("sending", "Enviando"),
            ("sent", "Enviado a la PC"),
            ("failed", "No se pudo enviar"),
            ("finish", "Terminar"),
            ("endedTitle", "Se terminó de compartir"),
            ("endedLeft", "Puedes descargar los archivos durante"),
            ("endedOver", "Ya no se pueden descargar los archivos."),
            (
                "ends",
                "El enlace deja de funcionar tras 10 minutos sin uso.",
            ),
        ]
    } else {
        &[
            ("title", "Alice · Share files"),
            ("fromPc", "Files on the PC"),
            ("tapHint", "Tap a file to save it to Downloads."),
            (
                "none",
                "The shelf is empty. Drag files onto the notch on the PC.",
            ),
            ("send", "Send files to the PC"),
            ("sending", "Sending"),
            ("sent", "Sent to the PC"),
            ("failed", "Couldn't send"),
            ("finish", "Finish"),
            ("endedTitle", "Sharing has ended"),
            ("endedLeft", "You can still download the files for"),
            ("endedOver", "The files can no longer be downloaded."),
            (
                "ends",
                "The link stops working after 10 minutes without use.",
            ),
        ]
    };
    let mut page = PAGE_TEMPLATE.replace("{{lang}}", if spanish { "es" } else { "en" });
    for (key, value) in strings {
        page = page.replace(&format!("{{{{{key}}}}}"), value);
    }
    page
}

const PAGE_TEMPLATE: &str = r##"<!DOCTYPE html>
<html lang="{{lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{title}}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font: 15px/1.4 -apple-system, "Segoe UI", Roboto, sans-serif; background: #0b0b0c; color: #f2f2f2; }
  main { max-width: 560px; margin: 0 auto; padding: 18px 16px 40px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
  h1 { font-size: 19px; margin: 0; }
  .finish { border: 1px solid rgba(255,69,58,.5); color: #ff6b61; background: transparent; border-radius: 999px; padding: 7px 14px; font: inherit; font-size: 14px; font-weight: 600; }
  .banner { display: none; padding: 14px 16px; border-radius: 14px; background: #1b1b1e; border: 1px solid #2c2c30; margin-bottom: 6px; }
  .banner b { display: block; font-size: 15px; margin-bottom: 2px; }
  .banner span { color: #9a9a9f; font-size: 13px; }
  .banner .clock { color: #f2f2f2; font-variant-numeric: tabular-nums; font-weight: 600; }
  body.ended .banner { display: block; }
  body.ended .finish, body.ended label.send, body.ended #uploads, body.ended .hint.send-hint { display: none; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #9a9a9f; margin: 22px 0 4px; }
  .hint { color: #6e6e73; font-size: 12px; margin: 0 0 10px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
  .tile { border: 0; padding: 6px; border-radius: 14px; background: #1b1b1e; color: inherit; font: inherit; text-align: left; min-width: 0; transition: opacity .3s, filter .3s; }
  body.expired .tile { opacity: .4; filter: grayscale(1); pointer-events: none; }
  .thumb { position: relative; height: 92px; border-radius: 9px; background: #26262a; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .ext { font-size: 13px; font-weight: 700; color: #9a9a9f; text-transform: uppercase; }
  .name { display: block; margin-top: 5px; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .size { display: block; font-size: 11px; color: #6e6e73; }
  /* Download: a frosted veil, a translucent disc with a bouncing arrow and a
     thin glowing ring that fills; then the disc turns green and a check
     draws itself. */
  .dl { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(10,10,12,.25); -webkit-backdrop-filter: blur(6px) saturate(1.2); backdrop-filter: blur(6px) saturate(1.2); opacity: 0; transition: opacity .25s; }
  .dl.on { opacity: 1; }
  .dl svg { width: 54px; height: 54px; overflow: visible; }
  .dl .disc { fill: rgba(255,255,255,.18); stroke: rgba(255,255,255,.35); stroke-width: .8; transition: fill .3s, stroke .3s; }
  .dl .track { fill: none; stroke: rgba(255,255,255,.16); stroke-width: 2.2; }
  .dl .ring { fill: none; stroke: #fff; stroke-width: 2.2; stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset .25s ease-out; filter: drop-shadow(0 0 3px rgba(255,255,255,.85)); }
  .dl .arrow { fill: none; stroke: #fff; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; animation: bob 1.1s ease-in-out infinite; }
  @keyframes bob { 0%, 100% { transform: translateY(-1.5px); } 50% { transform: translateY(2px); } }
  .dl .check, .dl .cross { display: none; fill: none; stroke: #fff; stroke-width: 2.8; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 30; stroke-dashoffset: 30; }
  .dl.done .disc { fill: #34c759; stroke: #34c759; }
  .dl.fail .disc { fill: #ff453a; stroke: #ff453a; }
  .dl.done .ring, .dl.done .track, .dl.done .arrow, .dl.fail .ring, .dl.fail .track, .dl.fail .arrow { display: none; }
  .dl.done .check, .dl.fail .cross { display: inline; animation: draw .4s .1s ease-out forwards; }
  @keyframes draw { to { stroke-dashoffset: 0; } }
  .empty { color: #9a9a9f; padding: 10px 2px; }
  label.send { display: block; text-align: center; padding: 14px; border-radius: 14px; background: #f2f2f2; color: #0b0b0c; font-weight: 600; cursor: pointer; }
  input[type=file] { display: none; }
  .up { padding: 10px 14px; border-radius: 12px; background: #1b1b1e; margin-top: 8px; font-size: 14px; }
  .bar { height: 4px; border-radius: 2px; background: #333; margin-top: 6px; overflow: hidden; }
  .bar span { display: block; height: 100%; width: 0; background: #34c759; transition: width .2s; }
  .ok { color: #34c759; } .err { color: #ff453a; }
  footer { margin-top: 26px; color: #6e6e73; font-size: 12px; text-align: center; }
  body.ended footer { display: none; }
</style>
</head>
<body>
<main>
  <header>
    <h1>{{title}}</h1>
    <button class="finish" id="finish">{{finish}}</button>
  </header>
  <div class="banner" id="banner"><b>{{endedTitle}}</b><span id="left"></span></div>
  <label class="send">{{send}}<input id="pick" type="file" multiple></label>
  <div id="uploads"></div>
  <h2>{{fromPc}}</h2>
  <p class="hint" id="tapHint">{{tapHint}}</p>
  <div id="files" class="grid"><div class="empty">…</div></div>
  <footer>{{ends}}</footer>
</main>
<script>
const base = location.pathname.endsWith("/") ? location.pathname : location.pathname + "/";
const IMAGE = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
const RING = 2 * Math.PI * 22;
let endsAt = 0;
let failures = 0;
function fmt(n) {
  const u = ["B", "KB", "MB", "GB"]; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : n) + " " + u[i];
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
function ext(name) { const m = name.match(/\.([^.]{1,5})$/); return m ? m[1] : "?"; }
const overlay = `<div class="dl"><svg viewBox="0 0 52 52">
  <circle class="disc" cx="26" cy="26" r="22"/>
  <circle class="track" cx="26" cy="26" r="22"/>
  <circle class="ring" cx="26" cy="26" r="22" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/>
  <path class="arrow" d="M26 17v16M20 27l6 6 6-6"/>
  <path class="check" d="M17.5 26.5l6 6 11-12"/>
  <path class="cross" d="M20 20l12 12M32 20l-12 12"/>
</svg></div>`;
// Sharing ended (on either side): no more sending; the files stay, and can be
// downloaded until the countdown runs out.
function showEnded(seconds) {
  document.body.classList.add("ended");
  const at = Date.now() + seconds * 1000;
  if (!endsAt || Math.abs(at - endsAt) > 2000) endsAt = at;
  tick();
}
function tick() {
  if (!endsAt) return;
  const left = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
  const el = document.getElementById("left");
  if (left > 0) {
    const m = Math.floor(left / 60), s = String(left % 60).padStart(2, "0");
    el.innerHTML = `{{endedLeft}} <span class="clock">${m}:${s}</span>`;
  } else {
    el.textContent = "{{endedOver}}";
    document.body.classList.add("expired");
    document.getElementById("tapHint").style.display = "none";
  }
}
setInterval(tick, 1000);
let last = "";
async function refresh() {
  if (document.body.classList.contains("expired")) return;
  try {
    const r = await fetch(base + "list", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    failures = 0;
    const data = await r.json();
    if (data.ended) showEnded(data.remaining);
    const items = data.items || [];
    const key = JSON.stringify(items);
    if (key === last) return;
    last = key;
    const box = document.getElementById("files");
    box.innerHTML = items.length
      ? items.map(f => `<button class="tile" data-id="${f.id}" data-name="${esc(f.name)}">
          <div class="thumb">${IMAGE.test(f.name) ? `<img loading="lazy" src="${base}file/${f.id}?inline=1" alt="">` : `<span class="ext">${esc(ext(f.name))}</span>`}${overlay}</div>
          <span class="name">${esc(f.name)}</span><span class="size">${fmt(f.size)}</span></button>`).join("")
      : `<div class="empty">{{none}}</div>`;
  } catch (e) {
    // The PC is gone (sharing over, Bloom closed or off the Wi-Fi).
    if (++failures >= 2) { endsAt = Date.now(); showEnded(0); }
  }
}
// Tapping a file downloads it with its progress on the tile; the finished
// file is handed to the browser, which saves it to Downloads.
document.getElementById("files").addEventListener("click", (e) => {
  const tile = e.target.closest(".tile");
  if (!tile || tile.dataset.busy) return;
  tile.dataset.busy = "1";
  const dl = tile.querySelector(".dl");
  const ring = tile.querySelector(".ring");
  dl.className = "dl on";
  ring.style.strokeDashoffset = RING;
  const started = Date.now();
  const xhr = new XMLHttpRequest();
  xhr.open("GET", base + "file/" + tile.dataset.id);
  xhr.responseType = "blob";
  xhr.onprogress = (ev) => {
    if (ev.lengthComputable) ring.style.strokeDashoffset = RING * (1 - ev.loaded / ev.total);
  };
  const finish = (ok) => {
    const show = () => {
      dl.className = "dl on " + (ok ? "done" : "fail");
      setTimeout(() => { dl.className = "dl"; delete tile.dataset.busy; }, 2200);
    };
    // Let a quick download's ring be seen filling.
    setTimeout(show, Math.max(0, 650 - (Date.now() - started)));
  };
  xhr.onload = () => {
    if (xhr.status !== 200) return finish(false);
    ring.style.strokeDashoffset = 0;
    const url = URL.createObjectURL(xhr.response);
    const a = document.createElement("a");
    a.href = url;
    a.download = tile.dataset.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    finish(true);
  };
  xhr.onerror = () => finish(false);
  xhr.send();
});
document.getElementById("finish").addEventListener("click", async () => {
  try { await fetch(base + "stop", { method: "POST" }); } catch (e) {}
  last = "";
  refresh();
});
refresh();
setInterval(refresh, 3000);
document.getElementById("pick").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  for (const file of files) {
    const row = document.createElement("div");
    row.className = "up";
    row.innerHTML = `<div>{{sending}} · ${esc(file.name)}</div><div class="bar"><span></span></div>`;
    document.getElementById("uploads").prepend(row);
    const bar = row.querySelector(".bar span");
    await new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", base + "upload?name=" + encodeURIComponent(file.name));
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) bar.style.width = (ev.loaded / ev.total * 100) + "%"; };
      xhr.onload = () => {
        const ok = xhr.status === 200;
        row.firstElementChild.innerHTML = (ok ? `<span class="ok">✓ {{sent}}</span>` : `<span class="err">✕ {{failed}}</span>`) + ` · ${esc(file.name)}`;
        bar.style.width = "100%";
        resolve();
      };
      xhr.onerror = () => { row.firstElementChild.innerHTML = `<span class="err">✕ {{failed}}</span> · ${esc(file.name)}`; resolve(); };
      xhr.send(file);
    });
  }
});
</script>
</body>
</html>
"##;
