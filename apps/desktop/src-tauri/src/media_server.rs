use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;

pub const DEFAULT_MEDIA_PORT: u16 = 8767;

struct LiveSession {
    mime: String,
    tx: broadcast::Sender<(u64, Vec<u8>)>,
    /// Cached initial WebM EBML header + opening bytes (up to 192 KB) so TV always starts at byte 0.
    init_bytes: Vec<u8>,
    init_last_seq: u64,
    next_seq: u64,
}

impl LiveSession {
    fn new(mime: String) -> Self {
        let (tx, _) = broadcast::channel::<(u64, Vec<u8>)>(512);
        Self {
            mime,
            tx,
            init_bytes: Vec::new(),
            init_last_seq: 0,
            next_seq: 0,
        }
    }
}

/// Manages strictly isolated per-session live streams keyed by `stream_id`.
/// Flushed chunks from a previous MediaRecorder can NEVER corrupt a new stream!
#[derive(Clone)]
pub struct MediaHub {
    sessions: Arc<Mutex<HashMap<String, Arc<Mutex<LiveSession>>>>>,
    active_id: Arc<Mutex<String>>,
    pub files: Arc<Mutex<HashMap<String, (PathBuf, String)>>>,
}

impl MediaHub {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            active_id: Arc::new(Mutex::new("default".to_string())),
            files: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn create_session(&self, stream_id: &str, mime: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            // Keep only the 3 most recent sessions in memory
            if map.len() >= 3 {
                let oldest = map.keys().find(|k| *k != stream_id).cloned();
                if let Some(k) = oldest {
                    map.remove(&k);
                }
            }
            map.insert(stream_id.to_string(), Arc::new(Mutex::new(LiveSession::new(mime.to_string()))));
        }
        if let Ok(mut active) = self.active_id.lock() {
            *active = stream_id.to_string();
        }
    }

    pub fn reset_live(&self, mime: &str) {
        let id = self
            .active_id
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "default".to_string());
        self.create_session(&id, mime);
    }

    pub fn push_chunk_for(&self, stream_id: &str, data: Vec<u8>) {
        let session = {
            let map = match self.sessions.lock() {
                Ok(m) => m,
                Err(_) => return,
            };
            map.get(stream_id).cloned()
        };
        let Some(session_arc) = session else {
            return;
        };
        let (tx, seq) = if let Ok(mut st) = session_arc.lock() {
            st.next_seq += 1;
            let seq = st.next_seq;
            if st.init_bytes.len() < 192 * 1024 {
                st.init_bytes.extend_from_slice(&data);
                st.init_last_seq = seq;
            }
            (st.tx.clone(), seq)
        } else {
            return;
        };
        let _ = tx.send((seq, data));
    }

    pub fn push_chunk(&self, data: Vec<u8>, _is_init: bool) {
        let id = self
            .active_id
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "default".to_string());
        self.push_chunk_for(&id, data);
    }

    fn get_session(&self, stream_id: &str) -> Option<Arc<Mutex<LiveSession>>> {
        self.sessions.lock().ok()?.get(stream_id).cloned()
    }

    pub fn register_file(&self, id: String, path: PathBuf, mime: String) {
        if let Ok(mut files) = self.files.lock() {
            files.insert(id, (path, mime));
        }
    }
}

pub fn guess_mime(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".mkv") {
        "video/x-matroska"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

fn extract_stream_id(path: &str) -> String {
    let clean = path.split('?').next().unwrap_or(path);
    let trimmed = clean
        .trim_start_matches("/ingest/")
        .trim_start_matches("/live/")
        .trim_start_matches('/')
        .trim_end_matches(".webm")
        .trim_end_matches(".mp4");
    if trimmed.is_empty() || trimmed == "ingest" || trimmed == "live" {
        "default".to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn start_media_server(hub: MediaHub, preferred_port: u16) -> Result<u16, String> {
    let listener = match TcpListener::bind(format!("0.0.0.0:{preferred_port}")).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("Failed to start local media server: {e}"))?,
    };
    let actual_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    tokio::spawn(async move {
        loop {
            let (socket, _) = match listener.accept().await {
                Ok(pair) => pair,
                Err(_) => continue,
            };
            let _ = socket.set_nodelay(true);
            let hub_clone = hub.clone();
            tokio::spawn(async move {
                let _ = handle_http_client(socket, hub_clone).await;
            });
        }
    });

    Ok(actual_port)
}

async fn handle_http_client(mut stream: TcpStream, hub: MediaHub) -> Result<(), String> {
    let mut header_buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        header_buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = header_buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if header_buf.len() > 16384 {
            return Err("Headers too large".to_string());
        }
    };

    let req_text = String::from_utf8_lossy(&header_buf[..header_end]).to_string();
    let first_line = req_text.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    // Isolated session ingest: POST /ingest/<stream_id>
    if method == "POST" && path.starts_with("/ingest") {
        let stream_id = extract_stream_id(path);
        let content_len = req_text
            .lines()
            .find(|l| l.to_lowercase().starts_with("content-length:"))
            .and_then(|l| l.split_once(':'))
            .and_then(|(_, v)| v.trim().parse::<usize>().ok())
            .unwrap_or(0);

        let mut body = header_buf[header_end..].to_vec();
        while body.len() < content_len && body.len() < 8 * 1024 * 1024 {
            let mut more = vec![0u8; (content_len - body.len()).min(65536)];
            match stream.read(&mut more).await {
                Ok(0) | Err(_) => break,
                Ok(m) => body.extend_from_slice(&more[..m]),
            }
        }
        if !body.is_empty() {
            // Auto-create session on first chunk if not pre-created
            if hub.get_session(&stream_id).is_none() {
                hub.create_session(&stream_id, "video/webm");
            }
            if path.contains("init=1") {
                let magic: Vec<String> = body.iter().take(4).map(|b| format!("{b:02X}")).collect();
                eprintln!("[media] INGEST[{stream_id}] init len={} bytes magic={}", body.len(), magic.join(" "));
            }
            hub.push_chunk_for(&stream_id, body);
        }
        let resp = "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK";
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    // Isolated live playback: GET /live/<stream_id>.webm
    if path.starts_with("/live") {
        let stream_id = extract_stream_id(path);
        let peer = stream.peer_addr().map(|a| a.to_string()).unwrap_or_default();
        eprintln!("[media] {method} /live/{stream_id}.webm from {peer}");

        let wait_until = tokio::time::Instant::now() + std::time::Duration::from_secs(4);
        let session_arc = loop {
            if let Some(s) = hub.get_session(&stream_id) {
                break Some(s);
            }
            if tokio::time::Instant::now() >= wait_until {
                break None;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        };

        let Some(session_arc) = session_arc else {
            let _ = stream
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 16\r\n\r\nStream not found")
                .await;
            return Ok(());
        };

        let (mime, mut rx) = if let Ok(st) = session_arc.lock() {
            (st.mime.clone(), st.tx.subscribe())
        } else {
            return Ok(());
        };

        let headers = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nCache-Control: no-store, no-cache\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(headers.as_bytes()).await.map_err(|e| e.to_string())?;

        if method == "HEAD" {
            return Ok(());
        }

        // Wait cleanly for initial WebM EBML header (>= 1 KB)
        let (init_bytes, mut last_seq) = loop {
            let snapshot = session_arc
                .lock()
                .ok()
                .map(|s| (s.init_bytes.clone(), s.init_last_seq));
            if let Some((bytes, seq)) = snapshot {
                if bytes.len() >= 1024 {
                    break (bytes, seq);
                }
            }
            if tokio::time::Instant::now() >= wait_until {
                let fallback = session_arc
                    .lock()
                    .ok()
                    .map(|s| (s.init_bytes.clone(), s.init_last_seq))
                    .unwrap_or_default();
                break fallback;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        };

        if !init_bytes.is_empty() {
            stream.write_all(&init_bytes).await.map_err(|e| e.to_string())?;
        }

        // Stream strictly newer chunks (seq > last_seq) — zero duplicates, zero stale bytes!
        loop {
            match rx.recv().await {
                Ok((seq, chunk)) => {
                    if seq <= last_seq {
                        continue;
                    }
                    last_seq = seq;
                    if stream.write_all(&chunk).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(skipped)) => {
                    eprintln!("[media] warning[{stream_id}]: TV lagged by {skipped} chunks");
                    continue;
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
        return Ok(());
    }

    if let Some(id) = path.strip_prefix("/media/") {
        let entry = hub.files.lock().ok().and_then(|f| f.get(id).cloned());
        let (file_path, mime) = match entry {
            Some(e) => e,
            None => {
                let _ = stream
                    .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\n\r\nNot Found")
                    .await;
                return Ok(());
            }
        };

        let mut file = File::open(&file_path).await.map_err(|e| e.to_string())?;
        let file_len = file.metadata().await.map_err(|e| e.to_string())?.len();
        let range_header = req_text
            .lines()
            .find(|l| l.to_lowercase().starts_with("range:"))
            .and_then(|l| l.split_once(':'))
            .map(|(_, v)| v.trim().to_string());

        let (start, end, is_partial) = parse_byte_range(range_header.as_deref(), file_len);
        let content_len = end.saturating_sub(start) + 1;

        let headers = if is_partial {
            format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{file_len}\r\nContent-Length: {content_len}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
            )
        } else {
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\nContent-Length: {content_len}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
            )
        };
        stream.write_all(headers.as_bytes()).await.map_err(|e| e.to_string())?;

        if method == "HEAD" {
            return Ok(());
        }

        file.seek(SeekFrom::Start(start)).await.map_err(|e| e.to_string())?;
        let mut remaining = content_len;
        let mut buf = vec![0u8; 64 * 1024];
        while remaining > 0 {
            let to_read = remaining.min(buf.len() as u64) as usize;
            let read_n = file.read(&mut buf[..to_read]).await.map_err(|e| e.to_string())?;
            if read_n == 0 {
                break;
            }
            if stream.write_all(&buf[..read_n]).await.is_err() {
                break;
            }
            remaining -= read_n as u64;
        }
        return Ok(());
    }

    let body = b"AirBeam local streaming server OK";
    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.write_all(body).await;
    Ok(())
}

fn parse_byte_range(header: Option<&str>, total_len: u64) -> (u64, u64, bool) {
    if total_len == 0 {
        return (0, 0, false);
    }
    let last_valid = total_len - 1;
    let Some(h) = header else {
        return (0, last_valid, false);
    };
    let Some(spec) = h.strip_prefix("bytes=") else {
        return (0, last_valid, false);
    };
    let Some((start_s, end_s)) = spec.split_once('-') else {
        return (0, last_valid, false);
    };
    let start = start_s.trim().parse::<u64>().unwrap_or(0).min(last_valid);
    let end = if end_s.trim().is_empty() {
        last_valid
    } else {
        end_s.trim().parse::<u64>().unwrap_or(last_valid).min(last_valid)
    };
    if end < start {
        (0, last_valid, false)
    } else {
        (start, end, true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_http_byte_ranges() {
        assert_eq!(parse_byte_range(None, 1000), (0, 999, false));
        assert_eq!(parse_byte_range(Some("bytes=0-99"), 1000), (0, 99, true));
        assert_eq!(parse_byte_range(Some("bytes=500-"), 1000), (500, 999, true));
    }

    #[test]
    fn extracts_session_ids_cleanly() {
        assert_eq!(extract_stream_id("/ingest/s123?init=1"), "s123");
        assert_eq!(extract_stream_id("/live/s123.webm"), "s123");
    }

    #[test]
    fn isolates_sessions_so_old_chunks_never_mix() {
        let hub = MediaHub::new();
        hub.create_session("s1", "video/webm");
        hub.create_session("s2", "video/webm");
        hub.push_chunk_for("s1", vec![1, 2, 3]);
        hub.push_chunk_for("s2", vec![0x1A, 0x45, 0xDF, 0xA3]);
        let s1 = hub.get_session("s1").unwrap();
        let s2 = hub.get_session("s2").unwrap();
        assert_eq!(s1.lock().unwrap().init_bytes, vec![1, 2, 3]);
        assert_eq!(s2.lock().unwrap().init_bytes, vec![0x1A, 0x45, 0xDF, 0xA3]);
    }
}
