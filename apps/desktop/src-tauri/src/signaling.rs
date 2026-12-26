use futures_util::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, Mutex};
use tokio_tungstenite::{accept_async, tungstenite::Message};

type ClientMap = Arc<Mutex<HashMap<SocketAddr, broadcast::Sender<String>>>>;

/// Minimal LAN WebSocket signaling hub.
/// Relays JSON signaling messages (pair_request, pair_accept, rtc_offer, rtc_answer, rtc_ice,
/// cast_media, cast_url, cast_text) between sender and receiver peers on the same Wi-Fi.
pub async fn run_signaling_server(
    port: u16,
    mut shutdown: tokio::sync::oneshot::Receiver<()>,
) -> Result<(), String> {
    let bind_addr = format!("0.0.0.0:{port}");
    let listener = TcpListener::bind(&bind_addr)
        .await
        .map_err(|e| format!("Failed to bind {bind_addr}: {e}"))?;

    let (hub_tx, _) = broadcast::channel::<(SocketAddr, String)>(128);
    let _clients: ClientMap = Arc::new(Mutex::new(HashMap::new()));

    loop {
        tokio::select! {
            _ = &mut shutdown => {
                break;
            }
            accepted = listener.accept() => {
                let (stream, addr) = match accepted {
                    Ok(pair) => pair,
                    Err(_) => continue,
                };
                let tx = hub_tx.clone();
                let mut rx = hub_tx.subscribe();

                tokio::spawn(async move {
                    let ws_stream = match accept_async(stream).await {
                        Ok(ws) => ws,
                        Err(_) => return,
                    };
                    let (mut write, mut read) = ws_stream.split();

                    loop {
                        tokio::select! {
                            incoming = read.next() => {
                                match incoming {
                                    Some(Ok(Message::Text(text))) => {
                                        let _ = tx.send((addr, text.to_string()));
                                    }
                                    Some(Ok(Message::Close(_))) | None => break,
                                    _ => {}
                                }
                            }
                            broadcast_msg = rx.recv() => {
                                if let Ok((origin, payload)) = broadcast_msg {
                                    if origin != addr && write.send(Message::Text(payload)).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                });
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn server_starts_and_stops_cleanly() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let handle = tokio::spawn(run_signaling_server(0, rx));
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        let _ = tx.send(());
        let res = handle.await.unwrap();
        assert!(res.is_ok());
    }
}
