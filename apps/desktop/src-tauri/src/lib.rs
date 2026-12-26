mod cast;
mod discovery;
mod media_server;
mod signaling;

use media_server::MediaHub;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

struct AppState {
    signaling_shutdown: Mutex<Option<oneshot::Sender<()>>>,
    cast_shutdown: Mutex<Option<oneshot::Sender<()>>>,
    media_port: Mutex<Option<u16>>,
    media_hub: MediaHub,
}

#[tauri::command]
fn get_primary_ip() -> String {
    discovery::get_primary_ip()
}

#[tauri::command]
async fn discover_devices(timeout_ms: Option<u64>) -> Vec<discovery::DiscoveredDevice> {
    discovery::discover_devices_hybrid(timeout_ms.unwrap_or(1200)).await
}

#[tauri::command]
fn start_signaling_server(port: u16, state: State<'_, AppState>) -> Result<bool, String> {
    let mut guard = state.signaling_shutdown.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(true);
    }
    let (tx, rx) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let _ = signaling::run_signaling_server(port, rx).await;
    });
    *guard = Some(tx);
    Ok(true)
}

#[tauri::command]
fn stop_signaling_server(state: State<'_, AppState>) -> Result<bool, String> {
    let mut guard = state.signaling_shutdown.lock().map_err(|e| e.to_string())?;
    if let Some(tx) = guard.take() {
        let _ = tx.send(());
    }
    Ok(true)
}

#[tauri::command]
async fn ensure_media_server(state: State<'_, AppState>) -> Result<u16, String> {
    if let Ok(guard) = state.media_port.lock() {
        if let Some(port) = *guard {
            return Ok(port);
        }
    }
    let port = media_server::start_media_server(state.media_hub.clone(), media_server::DEFAULT_MEDIA_PORT).await?;
    if let Ok(mut guard) = state.media_port.lock() {
        *guard = Some(port);
    }
    Ok(port)
}

#[tauri::command]
fn create_live_stream(stream_id: String, mime: String, state: State<'_, AppState>) {
    state.media_hub.create_session(&stream_id, &mime);
}

#[tauri::command]
fn reset_live_stream(mime: String, state: State<'_, AppState>) {
    state.media_hub.reset_live(&mime);
}

#[tauri::command]
fn push_live_chunk(data: Vec<u8>, is_init: bool, state: State<'_, AppState>) {
    state.media_hub.push_chunk(data, is_init);
}

#[tauri::command]
async fn register_local_media(path: String, state: State<'_, AppState>) -> Result<String, String> {
    let port = ensure_media_server(state.clone()).await?;
    let path_buf = PathBuf::from(&path);
    if !path_buf.exists() {
        return Err(format!("File not found: {path}"));
    }
    let mime = media_server::guess_mime(&path).to_string();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let id = format!("m{stamp}");
    state.media_hub.register_file(id.clone(), path_buf, mime);
    let host_ip = discovery::get_primary_ip();
    Ok(format!("http://{host_ip}:{port}/media/{id}"))
}

#[tauri::command]
async fn cast_to_google_tv(
    app: AppHandle,
    host: String,
    port: Option<u16>,
    content_url: String,
    content_type: String,
    title: String,
    is_live: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    // Stop any existing Cast session cleanly before launching a fresh URL
    let had_prev = if let Ok(mut guard) = state.cast_shutdown.lock() {
        if let Some(prev_tx) = guard.take() {
            let _ = prev_tx.send(());
            true
        } else {
            false
        }
    } else {
        false
    };
    if had_prev {
        // Give the TV receiver a moment to finish handling the previous STOP
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    }
    let (tx, rx) = oneshot::channel();
    let app_clone = app.clone();
    let session_id = cast::run_cast_session(
        host,
        port.unwrap_or(discovery::CAST_TLS_PORT),
        content_url,
        content_type,
        title,
        is_live,
        rx,
        move |payload| {
            let _ = app_clone.emit("cast-media-error", payload);
        },
    )
    .await?;
    if let Ok(mut guard) = state.cast_shutdown.lock() {
        *guard = Some(tx);
    }
    Ok(session_id)
}

#[tauri::command]
fn stop_google_tv_cast(state: State<'_, AppState>) -> Result<bool, String> {
    if let Ok(mut guard) = state.cast_shutdown.lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState {
            signaling_shutdown: Mutex::new(None),
            cast_shutdown: Mutex::new(None),
            media_port: Mutex::new(None),
            media_hub: MediaHub::new(),
        })
        .invoke_handler(tauri::generate_handler![
            get_primary_ip,
            discover_devices,
            start_signaling_server,
            stop_signaling_server,
            ensure_media_server,
            create_live_stream,
            reset_live_stream,
            push_live_chunk,
            register_local_media,
            cast_to_google_tv,
            stop_google_tv_cast
        ])
        .run(tauri::generate_context!())
        .expect("error while running AirBeam desktop application");
}
