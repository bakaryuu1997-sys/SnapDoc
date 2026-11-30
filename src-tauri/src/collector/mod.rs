//! Chế độ "Gom ảnh": khi bật, mỗi lần người dùng "Sao chép hình ảnh" ở BẤT KỲ
//! ứng dụng nào (Chrome, Edge, Zalo, Word…) — hoặc chụp bằng SnapDoc — ảnh được
//! tự xếp vào một khay theo đúng thứ tự. Sau đó "Copy tất cả" (dán một lần) hoặc
//! "Lưu tất cả" (ra một thư mục mới).
//!
//! Theo dõi clipboard bằng `GetClipboardSequenceNumber` (Windows): đọc một số
//! nguyên mỗi 300 ms, chỉ đọc ảnh khi số này đổi — rất nhẹ. Ảnh do chính
//! SnapDoc ghi vào clipboard bị bỏ qua (`note_self_write` + so trùng trong khay).

mod tray;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

use tray::Tray;

static ENABLED: AtomicBool = AtomicBool::new(false);
/// Số thứ tự clipboard ngay sau lần SnapDoc tự ghi gần nhất.
static SELF_SEQ: AtomicU32 = AtomicU32::new(0);
static TRAY: OnceLock<Mutex<Tray>> = OnceLock::new();

fn tray_dir() -> std::path::PathBuf {
    std::env::temp_dir().join("snapdoc_collector")
}

fn tray() -> &'static Mutex<Tray> {
    TRAY.get_or_init(|| Mutex::new(Tray::new(tray_dir())))
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectorState {
    pub enabled: bool,
    pub count: usize,
    pub supported: bool,
}

pub fn state() -> CollectorState {
    CollectorState {
        enabled: ENABLED.load(Ordering::Relaxed),
        count: tray().lock().map(|t| t.len()).unwrap_or(0),
        supported: cfg!(target_os = "windows"),
    }
}

fn emit_changed(app: &AppHandle) {
    let _ = app.emit("collector-changed", state());
}

#[cfg(target_os = "windows")]
fn clipboard_seq() -> u32 {
    unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() }
}

#[cfg(not(target_os = "windows"))]
fn clipboard_seq() -> u32 {
    0
}

/// Gọi NGAY SAU mỗi lần SnapDoc tự ghi ẢNH vào clipboard, để khay không gom lại
/// chính ảnh đó.
pub fn note_self_write() {
    SELF_SEQ.store(clipboard_seq(), Ordering::Relaxed);
}

/// Thêm ảnh RGBA vào khay. Trả về số ảnh mới, hoặc None nếu trùng.
fn add_rgba(app: &AppHandle, img: &image::RgbaImage) -> Option<usize> {
    let png = crate::capture::encode_png_compact(img).ok()?;
    let mut key = Vec::with_capacity(img.as_raw().len() + 8);
    key.extend_from_slice(&img.width().to_le_bytes());
    key.extend_from_slice(&img.height().to_le_bytes());
    key.extend_from_slice(img.as_raw());
    let added = tray().lock().ok()?.add(&png, &key).ok()??;
    emit_changed(app);
    crate::notify::show_toast(app, &format!("📥 Đã gom {added} ảnh — mở menu SnapDoc để Copy / Lưu tất cả"));
    Some(added)
}

/// Ảnh chụp bằng SnapDoc trong lúc đang bật gom ảnh cũng được xếp vào khay.
pub fn add_capture_png(app: &AppHandle, png: &[u8]) {
    if !ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    let png = png.to_vec();
    std::thread::spawn(move || {
        if let Ok(img) = image::load_from_memory(&png) {
            add_rgba(&app, &img.to_rgba8());
        }
    });
}

fn read_clipboard_image() -> Option<image::RgbaImage> {
    let mut cb = arboard::Clipboard::new().ok()?;
    let data = cb.get_image().ok()?;
    image::RgbaImage::from_raw(data.width as u32, data.height as u32, data.bytes.into_owned())
}

/// Luồng nền theo dõi clipboard — gọi một lần lúc app khởi động.
pub fn start_watcher(app: AppHandle) {
    // Dọn khay của phiên trước (file tạm).
    let _ = std::fs::remove_dir_all(tray_dir());
    if !cfg!(target_os = "windows") {
        return;
    }
    std::thread::spawn(move || {
        let mut last_seq = clipboard_seq();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let seq = clipboard_seq();
            if seq == last_seq {
                continue;
            }
            last_seq = seq;
            if !ENABLED.load(Ordering::Relaxed) {
                continue;
            }
            // Ứng dụng nguồn thường ghi nhiều định dạng liên tiếp — chờ ghi xong.
            std::thread::sleep(std::time::Duration::from_millis(150));
            let now = clipboard_seq();
            last_seq = now;
            if now == SELF_SEQ.load(Ordering::Relaxed) {
                continue;
            }
            if let Some(img) = read_clipboard_image() {
                add_rgba(&app, &img);
            }
        }
    });
}

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<CollectorState, String> {
    if enabled && !cfg!(target_os = "windows") {
        return Err("Gom ảnh hiện chỉ hỗ trợ Windows".into());
    }
    ENABLED.store(enabled, Ordering::Relaxed);
    emit_changed(app);
    Ok(state())
}

pub fn toggle(app: &AppHandle) {
    let on = !ENABLED.load(Ordering::Relaxed);
    match set_enabled(app, on) {
        Ok(s) if s.enabled => crate::notify::show_toast(
            app,
            "📥 Đã BẬT gom ảnh — chuột phải ảnh › \"Sao chép hình ảnh\" để thêm vào khay",
        ),
        Ok(s) => crate::notify::show_toast(app, &format!("Đã TẮT gom ảnh (khay còn {} ảnh)", s.count)),
        Err(e) => crate::notify::show_toast(app, &format!("⚠️ {e}")),
    }
}

pub fn copy_all(app: &AppHandle) -> Result<usize, String> {
    let items = tray().lock().map_err(|e| e.to_string())?.items().to_vec();
    if items.is_empty() {
        return Err("Khay gom ảnh đang trống".into());
    }
    crate::clipboard::copy_images_multi(&items)?;
    note_self_write();
    crate::notify::show_toast(app, &format!("📋 Đã chép {} ảnh — bấm Ctrl+V để dán", items.len()));
    Ok(items.len())
}

pub fn save_all(app: &AppHandle) -> Result<String, String> {
    let save_dir = std::path::PathBuf::from(crate::flow::resolve_save_dir(app));
    std::fs::create_dir_all(&save_dir).map_err(|e| format!("Không tạo được thư mục lưu: {e}"))?;
    let folder = crate::flow::stamp_filename("GomAnh");
    let (dest, files) = {
        let t = tray().lock().map_err(|e| e.to_string())?;
        if t.len() == 0 {
            return Err("Khay gom ảnh đang trống".into());
        }
        t.save_all(&save_dir, &folder).map_err(|e| format!("Lưu ảnh thất bại: {e}"))?
    };
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(&dest).spawn();
    }
    crate::notify::show_toast(app, &format!("💾 Đã lưu {} ảnh vào {}", files.len(), dest.display()));
    Ok(dest.to_string_lossy().to_string())
}

pub fn clear(app: &AppHandle) {
    if let Ok(mut t) = tray().lock() {
        t.clear();
    }
    emit_changed(app);
}

pub fn remove_last(app: &AppHandle) -> usize {
    let n = tray().lock().map(|mut t| t.remove_last()).unwrap_or(0);
    emit_changed(app);
    n
}

// ── Lệnh Tauri ────────────────────────────────────────────────────────────
#[tauri::command]
pub fn collector_state() -> CollectorState {
    state()
}

#[tauri::command]
pub fn collector_set_enabled(app: AppHandle, enabled: bool) -> Result<CollectorState, String> {
    set_enabled(&app, enabled)
}

#[tauri::command]
pub async fn collector_copy_all(app: AppHandle) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || copy_all(&app))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn collector_save_all(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || save_all(&app))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub fn collector_clear(app: AppHandle) -> CollectorState {
    clear(&app);
    state()
}

#[tauri::command]
pub fn collector_remove_last(app: AppHandle) -> CollectorState {
    remove_last(&app);
    state()
}
