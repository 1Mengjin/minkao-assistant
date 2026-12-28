use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;
use tauri::Manager;

/// 本地自动落盘的固定备份文件名（与浏览器端「绑定本地文件」使用同一备份 JSON 格式）
const BACKUP_FILE_NAME: &str = "minkao_backup.json";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalSyncInfo {
    default_dir: String,
    active_dir: String,
    file_path: String,
    exists: bool,
    modified_ms: Option<u64>,
    size_bytes: Option<u64>,
}

/// 解析默认目录（应用本地数据目录）与实际生效目录（用户自选目录优先）
fn resolve_sync_dirs(
    app: &tauri::AppHandle,
    custom_dir: Option<String>,
) -> Result<(PathBuf, PathBuf), String> {
    let default_dir = app
        .path()
        .app_local_data_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;

    let active_dir = match custom_dir.as_deref().map(str::trim) {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => default_dir.clone(),
    };

    Ok((default_dir, active_dir))
}

fn collect_sync_info(default_dir: &PathBuf, active_dir: &PathBuf) -> LocalSyncInfo {
    let file_path = active_dir.join(BACKUP_FILE_NAME);
    let meta = fs::metadata(&file_path).ok();
    let exists = meta.as_ref().map(|m| m.is_file()).unwrap_or(false);

    let modified_ms = if exists {
        meta.as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
    } else {
        None
    };
    let size_bytes = if exists {
        meta.as_ref().map(|m| m.len())
    } else {
        None
    };

    LocalSyncInfo {
        default_dir: default_dir.to_string_lossy().into_owned(),
        active_dir: active_dir.to_string_lossy().into_owned(),
        file_path: file_path.to_string_lossy().into_owned(),
        exists,
        modified_ms,
        size_bytes,
    }
}

#[tauri::command]
fn get_local_sync_info(
    app: tauri::AppHandle,
    custom_dir: Option<String>,
) -> Result<LocalSyncInfo, String> {
    let (default_dir, active_dir) = resolve_sync_dirs(&app, custom_dir)?;
    Ok(collect_sync_info(&default_dir, &active_dir))
}

#[tauri::command]
fn read_local_sync_file(
    app: tauri::AppHandle,
    custom_dir: Option<String>,
) -> Result<Option<String>, String> {
    let (_, active_dir) = resolve_sync_dirs(&app, custom_dir)?;
    let file_path = active_dir.join(BACKUP_FILE_NAME);
    if !file_path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(&file_path)
        .map(Some)
        .map_err(|e| format!("读取本地存档文件失败: {e}"))
}

#[tauri::command]
fn write_local_sync_file(
    app: tauri::AppHandle,
    custom_dir: Option<String>,
    content: String,
) -> Result<LocalSyncInfo, String> {
    let (default_dir, active_dir) = resolve_sync_dirs(&app, custom_dir)?;
    fs::create_dir_all(&active_dir).map_err(|e| format!("创建同步目录失败: {e}"))?;

    let file_path = active_dir.join(BACKUP_FILE_NAME);
    let tmp_path = active_dir.join(format!("{BACKUP_FILE_NAME}.tmp"));

    // 先写临时文件再原子替换，避免写入中途中断导致存档损坏
    fs::write(&tmp_path, &content).map_err(|e| format!("写入临时存档失败: {e}"))?;
    if fs::rename(&tmp_path, &file_path).is_err() {
        fs::write(&file_path, &content).map_err(|e| format!("写入本地存档文件失败: {e}"))?;
        let _ = fs::remove_file(&tmp_path);
    }

    Ok(collect_sync_info(&default_dir, &active_dir))
}

#[tauri::command]
fn open_local_sync_dir(app: tauri::AppHandle, custom_dir: Option<String>) -> Result<(), String> {
    let (_, active_dir) = resolve_sync_dirs(&app, custom_dir)?;
    fs::create_dir_all(&active_dir).map_err(|e| format!("创建同步目录失败: {e}"))?;

    #[cfg(target_os = "windows")]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let opener = "xdg-open";

    std::process::Command::new(opener)
        .arg(&active_dir)
        .spawn()
        .map_err(|e| format!("打开文件夹失败: {e}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_local_sync_info,
            read_local_sync_file,
            write_local_sync_file,
            open_local_sync_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
