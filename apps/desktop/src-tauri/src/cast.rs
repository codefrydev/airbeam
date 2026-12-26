use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as RustlsError, SignatureScheme};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

/// Google Cast Default Media Receiver App ID — built into every Google TV,
/// Android TV, Chromecast, and Cast-enabled display with zero app install needed.
pub const DEFAULT_MEDIA_RECEIVER_APP_ID: &str = "CC1AD845";

const NS_CONNECTION: &str = "urn:x-cast:com.google.cast.tp.connection";
const NS_HEARTBEAT: &str = "urn:x-cast:com.google.cast.tp.heartbeat";
const NS_RECEIVER: &str = "urn:x-cast:com.google.cast.receiver";
const NS_MEDIA: &str = "urn:x-cast:com.google.cast.media";

/// Local LAN Google Cast devices present self-signed TLS certificates on port 8009.
#[derive(Debug)]
struct AcceptAnyCastCert;

impl ServerCertVerifier for AcceptAnyCastCert {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![
            SignatureScheme::RSA_PKCS1_SHA256,
            SignatureScheme::RSA_PKCS1_SHA384,
            SignatureScheme::RSA_PKCS1_SHA512,
            SignatureScheme::ECDSA_NISTP256_SHA256,
            SignatureScheme::ECDSA_NISTP384_SHA384,
            SignatureScheme::RSA_PSS_SHA256,
            SignatureScheme::RSA_PSS_SHA384,
            SignatureScheme::RSA_PSS_SHA512,
            SignatureScheme::ED25519,
        ]
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CastMessage {
    pub source_id: String,
    pub destination_id: String,
    pub namespace: String,
    pub payload_utf8: String,
}

fn push_varint(out: &mut Vec<u8>, mut value: u64) {
    loop {
        let mut byte = (value & 0x7f) as u8;
        value >>= 7;
        if value != 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if value == 0 {
            break;
        }
    }
}

fn read_varint(data: &[u8], pos: &mut usize) -> Option<u64> {
    let mut result = 0u64;
    let mut shift = 0u32;
    while *pos < data.len() && shift <= 63 {
        let b = data[*pos];
        *pos += 1;
        result |= ((b & 0x7f) as u64) << shift;
        if (b & 0x80) == 0 {
            return Some(result);
        }
        shift += 7;
    }
    None
}

fn push_string_field(out: &mut Vec<u8>, field_num: u64, value: &str) {
    push_varint(out, (field_num << 3) | 2);
    push_varint(out, value.len() as u64);
    out.extend_from_slice(value.as_bytes());
}

/// Encode a CastV2 `CastMessage` into its 4-byte length-prefixed protobuf frame.
pub fn encode_cast_frame(msg: &CastMessage) -> Vec<u8> {
    let mut body = Vec::with_capacity(
        msg.source_id.len() + msg.destination_id.len() + msg.namespace.len() + msg.payload_utf8.len() + 32,
    );
    // field 1: protocol_version = CASTV2_1_0 (0)
    push_varint(&mut body, (1 << 3) | 0);
    push_varint(&mut body, 0);
    // field 2: source_id
    push_string_field(&mut body, 2, &msg.source_id);
    // field 3: destination_id
    push_string_field(&mut body, 3, &msg.destination_id);
    // field 4: namespace
    push_string_field(&mut body, 4, &msg.namespace);
    // field 5: payload_type = STRING (0)
    push_varint(&mut body, (5 << 3) | 0);
    push_varint(&mut body, 0);
    // field 6: payload_utf8
    push_string_field(&mut body, 6, &msg.payload_utf8);

    let mut frame = Vec::with_capacity(4 + body.len());
    frame.extend_from_slice(&(body.len() as u32).to_be_bytes());
    frame.extend_from_slice(&body);
    frame
}

/// Decode a single CastV2 protobuf message payload (without the 4-byte length header).
pub fn decode_cast_payload(data: &[u8]) -> Option<CastMessage> {
    let mut pos = 0;
    let mut source_id = String::new();
    let mut destination_id = String::new();
    let mut namespace = String::new();
    let mut payload_utf8 = String::new();

    while pos < data.len() {
        let tag = read_varint(data, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 0x07;
        match wire {
            0 => {
                let _ = read_varint(data, &mut pos)?;
            }
            2 => {
                let len = read_varint(data, &mut pos)? as usize;
                if pos + len > data.len() {
                    return None;
                }
                let slice = &data[pos..pos + len];
                pos += len;
                let text = std::str::from_utf8(slice).ok()?.to_string();
                match field {
                    2 => source_id = text,
                    3 => destination_id = text,
                    4 => namespace = text,
                    6 => payload_utf8 = text,
                    _ => {}
                }
            }
            _ => return None,
        }
    }

    if namespace.is_empty() {
        return None;
    }
    Some(CastMessage {
        source_id,
        destination_id,
        namespace,
        payload_utf8,
    })
}

type CastTlsStream = tokio_rustls::client::TlsStream<TcpStream>;

async fn connect_cast_tls(host: &str, port: u16) -> Result<CastTlsStream, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptAnyCastCert))
        .with_no_client_auth();

    let connector = TlsConnector::from(Arc::new(cfg));
    let tcp = tokio::time::timeout(
        Duration::from_secs(4),
        TcpStream::connect(format!("{host}:{port}")),
    )
    .await
    .map_err(|_| format!("Timed out connecting to TV at {host}:{port}"))?
    .map_err(|e| format!("Failed to connect to TV at {host}:{port}: {e}"))?;

    let server_name = ServerName::try_from(host.to_string())
        .or_else(|_| ServerName::try_from("chromecast.local".to_string()))
        .map_err(|e| e.to_string())?;

    tokio::time::timeout(Duration::from_secs(4), connector.connect(server_name, tcp))
        .await
        .map_err(|_| "TLS handshake with TV timed out".to_string())?
        .map_err(|e| format!("TLS handshake failed: {e}"))
}

async fn write_msg(stream: &mut CastTlsStream, destination: &str, namespace: &str, payload: &str) -> Result<(), String> {
    let frame = encode_cast_frame(&CastMessage {
        source_id: "sender-0".to_string(),
        destination_id: destination.to_string(),
        namespace: namespace.to_string(),
        payload_utf8: payload.to_string(),
    });
    stream
        .write_all(&frame)
        .await
        .map_err(|e| format!("Cast write failed: {e}"))?;
    stream.flush().await.map_err(|e| format!("Cast flush failed: {e}"))
}

async fn read_msg(stream: &mut CastTlsStream, timeout_ms: u64) -> Result<CastMessage, String> {
    let mut len_buf = [0u8; 4];
    tokio::time::timeout(Duration::from_millis(timeout_ms), stream.read_exact(&mut len_buf))
        .await
        .map_err(|_| "Timed out waiting for TV response".to_string())?
        .map_err(|e| format!("Cast read failed: {e}"))?;

    let len = u32::from_be_bytes(len_buf) as usize;
    if len == 0 || len > 1024 * 1024 {
        return Err(format!("Invalid Cast frame size: {len}"));
    }
    let mut body = vec![0u8; len];
    tokio::time::timeout(Duration::from_millis(timeout_ms), stream.read_exact(&mut body))
        .await
        .map_err(|_| "Timed out reading TV payload".to_string())?
        .map_err(|e| format!("Cast body read failed: {e}"))?;

    decode_cast_payload(&body).ok_or_else(|| "Failed to decode Cast message".to_string())
}

fn find_receiver_app_transport(json_str: &str, app_id: &str) -> Option<(String, String)> {
    let v: serde_json::Value = serde_json::from_str(json_str).ok()?;
    let apps = v.get("status")?.get("applications")?.as_array()?;
    for app in apps {
        if app.get("appId").and_then(|a| a.as_str()) == Some(app_id) {
            let transport_id = app.get("transportId")?.as_str()?.to_string();
            let session_id = app.get("sessionId")?.as_str()?.to_string();
            return Some((transport_id, session_id));
        }
    }
    None
}

/// Launch the built-in Google Cast Default Media Receiver (`CC1AD845`) on the TV
/// and load any HTTP media/live URL directly — ZERO APK required on the TV!
/// Keeps the Cast control session alive with heartbeat PONGs until `shutdown` fires.
pub async fn run_cast_session(
    host: String,
    port: u16,
    content_url: String,
    content_type: String,
    title: String,
    is_live: bool,
    mut shutdown: tokio::sync::oneshot::Receiver<()>,
    on_error: impl Fn(String) + Send + 'static,
) -> Result<String, String> {
    let mut stream = connect_cast_tls(&host, port).await?;

    // 1. Connect to receiver control channel
    write_msg(&mut stream, "receiver-0", NS_CONNECTION, r#"{"type":"CONNECT"}"#).await?;

    // 2. Launch Default Media Receiver (built into every Google TV / Chromecast)
    let launch_payload = format!(
        r#"{{"type":"LAUNCH","appId":"{}","requestId":1}}"#,
        DEFAULT_MEDIA_RECEIVER_APP_ID
    );
    write_msg(&mut stream, "receiver-0", NS_RECEIVER, &launch_payload).await?;

    // 3. Wait for RECEIVER_STATUS with the app's transportId & sessionId
    // Cold-starting Default Media Receiver on a streaming stick can take 5-12s with no interim frames.
    let mut transport_id = None;
    let mut session_id = None;
    let wait_deadline = tokio::time::Instant::now() + Duration::from_secs(20);

    while tokio::time::Instant::now() < wait_deadline {
        let msg = match read_msg(&mut stream, 8000).await {
            Ok(m) => m,
            Err(e) if e.contains("Timed out") => {
                let _ = write_msg(&mut stream, "receiver-0", NS_HEARTBEAT, r#"{"type":"PING"}"#).await;
                continue;
            }
            Err(e) => return Err(e),
        };
        if msg.namespace == NS_HEARTBEAT && msg.payload_utf8.contains("PING") {
            let _ = write_msg(&mut stream, "receiver-0", NS_HEARTBEAT, r#"{"type":"PONG"}"#).await;
            continue;
        }
        if msg.namespace == NS_RECEIVER && msg.payload_utf8.contains("RECEIVER_STATUS") {
            if let Some((tid, sid)) = find_receiver_app_transport(&msg.payload_utf8, DEFAULT_MEDIA_RECEIVER_APP_ID) {
                transport_id = Some(tid);
                session_id = Some(sid);
                break;
            }
        }
    }

    let tid = transport_id.ok_or_else(|| "TV did not launch the Cast Media Receiver in time.".to_string())?;
    let sid = session_id.unwrap_or_default();

    // 4. Connect to the launched receiver app transport (small settle pause helps cold CC1AD845 web apps)
    tokio::time::sleep(Duration::from_millis(250)).await;
    write_msg(&mut stream, &tid, NS_CONNECTION, r#"{"type":"CONNECT"}"#).await?;
    tokio::time::sleep(Duration::from_millis(120)).await;

    // 5. LOAD the media or live stream URL
    let load_json = serde_json::json!({
        "type": "LOAD",
        "requestId": 2,
        "autoplay": true,
        "currentTime": 0,
        "media": {
            "contentId": content_url,
            "streamType": if is_live { "LIVE" } else { "BUFFERED" },
            "contentType": content_type,
            "metadata": {
                "metadataType": 0,
                "title": title,
            }
        }
    });
    write_msg(&mut stream, &tid, NS_MEDIA, &load_json.to_string()).await?;

    // 6. Keep session alive (answer PINGs) until stopped
    let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
    let sid_for_stop = sid.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown => {
                    if !sid_for_stop.is_empty() {
                        let stop_payload = format!(r#"{{"type":"STOP","sessionId":"{sid_for_stop}","requestId":3}}"#);
                        let _ = write_msg(&mut stream, "receiver-0", NS_RECEIVER, &stop_payload).await;
                    }
                    break;
                }
                _ = heartbeat.tick() => {
                    if write_msg(&mut stream, "receiver-0", NS_HEARTBEAT, r#"{"type":"PING"}"#).await.is_err() {
                        break;
                    }
                }
                incoming = read_msg(&mut stream, 4500) => {
                    match incoming {
                        Ok(msg) if msg.namespace == NS_HEARTBEAT && msg.payload_utf8.contains("PING") => {
                            let _ = write_msg(&mut stream, "receiver-0", NS_HEARTBEAT, r#"{"type":"PONG"}"#).await;
                        }
                        Ok(msg) => {
                            if msg.namespace != NS_HEARTBEAT {
                                eprintln!("[cast] <- {} : {}", msg.namespace, msg.payload_utf8);
                                if msg.namespace == NS_MEDIA && msg.payload_utf8.contains(r#""type":"ERROR""#) {
                                    on_error(msg.payload_utf8);
                                }
                            }
                        }
                        Err(e) if e.contains("Timed out") => continue,
                        Err(e) => {
                            eprintln!("[cast] closed: {e}");
                            break;
                        }
                    }
                }
            }
        }
    });

    Ok(sid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cast_frame_round_trips_protobuf() {
        let orig = CastMessage {
            source_id: "sender-0".into(),
            destination_id: "receiver-0".into(),
            namespace: NS_RECEIVER.into(),
            payload_utf8: r#"{"type":"LAUNCH","appId":"CC1AD845","requestId":1}"#.into(),
        };
        let frame = encode_cast_frame(&orig);
        let len = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
        assert_eq!(len, frame.len() - 4);
        let decoded = decode_cast_payload(&frame[4..]).unwrap();
        assert_eq!(decoded, orig);
    }

    #[test]
    fn extracts_transport_and_session_from_receiver_status() {
        let json = r#"{"type":"RECEIVER_STATUS","status":{"applications":[{"appId":"CC1AD845","transportId":"tr-123","sessionId":"sess-456"}]}}"#;
        assert_eq!(
            find_receiver_app_transport(json, DEFAULT_MEDIA_RECEIVER_APP_ID),
            Some(("tr-123".into(), "sess-456".into()))
        );
    }
}
