use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::UdpSocket;
use std::time::{Duration, Instant};

pub const DISCOVERY_PORT: u16 = 8766;
const DISCOVER_PROBE: &[u8] = b"AIRBEAM_DISCOVER";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredDevice {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub role: String,
    pub host: String,
    pub port: u16,
    pub version: String,
}

#[derive(Debug, Deserialize)]
struct RawBeacon {
    #[serde(rename = "type")]
    kind: String,
    id: Option<String>,
    name: Option<String>,
    platform: Option<String>,
    role: Option<String>,
    port: Option<u16>,
    version: Option<String>,
}

/// Returns the machine's primary LAN IPv4 address for display in QR codes and pairing.
pub fn get_primary_ip() -> String {
    local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string())
}

/// Broadcasts a UDP discovery probe on port 8766 and collects all AirBeam TV / receiver
/// beacons that respond within `timeout_ms`.
pub fn discover_devices(timeout_ms: u64) -> Vec<DiscoveredDevice> {
    let socket = match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(120)));

    let target = format!("255.255.255.255:{DISCOVERY_PORT}");
    let _ = socket.send_to(DISCOVER_PROBE, &target);

    let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(250, 5000));
    let mut found: HashMap<String, DiscoveredDevice> = HashMap::new();
    let mut buf = [0u8; 2048];

    while Instant::now() < deadline {
        match socket.recv_from(&mut buf) {
            Ok((len, src)) => {
                if let Ok(text) = std::str::from_utf8(&buf[..len]) {
                    if let Ok(beacon) = serde_json::from_str::<RawBeacon>(text) {
                        if beacon.kind == "airbeam_beacon" {
                            let host = src.ip().to_string();
                            let port = beacon.port.unwrap_or(8765);
                            let key = format!("{host}:{port}");
                            found.insert(
                                key,
                                DiscoveredDevice {
                                    id: beacon.id.unwrap_or_else(|| host.clone()),
                                    name: beacon.name.unwrap_or_else(|| "AirBeam TV".to_string()),
                                    platform: beacon.platform.unwrap_or_else(|| "android-tv".to_string()),
                                    role: beacon.role.unwrap_or_else(|| "receiver".to_string()),
                                    host,
                                    port,
                                    version: beacon.version.unwrap_or_else(|| "1.0.0".to_string()),
                                },
                            );
                        }
                    }
                }
            }
            Err(_) => continue,
        }
    }

    let mut list: Vec<DiscoveredDevice> = found.into_values().collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_ip_is_non_empty() {
        let ip = get_primary_ip();
        assert!(!ip.is_empty());
    }

    #[test]
    fn parses_beacon_json() {
        let raw = r#"{"type":"airbeam_beacon","id":"tv_1","name":"Living Room TV","platform":"android-tv","role":"receiver","port":8765,"version":"1.0.0"}"#;
        let parsed: RawBeacon = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.kind, "airbeam_beacon");
        assert_eq!(parsed.name.as_deref(), Some("Living Room TV"));
    }
}
