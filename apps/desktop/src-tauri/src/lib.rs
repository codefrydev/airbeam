mod discovery;
mod signaling;

use std::sync::Mutex;
use tauri::State;
use tokio::sync::oneshot;

struct ServerState {
    shutdown: Mutex<Option<oneshot::Sender<()>>>,
}

#[tauri::command]
fn get_primary_ip() -> String {
    discovery::get_primary_ip()
}

#[tauri::command]
async fn discover_devices(timeout_ms: Option<u64>) -> Vec<discovery::DiscoveredDevice> {
    tauri::async_runtime::spawn_blocking(move || {
        discovery::discover_devices(timeout_ms.unwrap_or(1100))
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
fn start_signaling_server(port: u16, state: State<'_, ServerState>) -> Result<bool, String> {
    let mut guard = state.shutdown.lock().map_err(|e| e.to_string())?;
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
fn stop_signaling_server(state: State<'_, ServerState>) -> Result<bool, String> {
    let mut guard = state.shutdown.lock().map_err(|e| e.to_string())?;
    if let Some(tx) = guard.take() {
        let _ = tx.send(());
    }
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ServerState {
            shutdown: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_primary_ip,
            discover_devices,
            start_signaling_server,
            stop_signaling_server
        ])
        .run(tauri::generate_context!())
        .expect("error while running AirBeam desktop application");
}
