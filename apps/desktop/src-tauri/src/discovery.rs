use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;

pub const SIGNALING_PORT: u16 = 8765;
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

fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    // Skip loopback, link-local (169.254.x.x), and unspecified
    if ip.is_loopback() || ip.is_unspecified() || (o[0] == 169 && o[1] == 254) {
        return false;
    }
    // Standard RFC1918 private ranges (home/office Wi-Fi)
    o[0] == 192 && o[1] == 168
        || o[0] == 10
        || (o[0] == 172 && (16..=31).contains(&o[1]))
}

fn get_lan_ipv4s() -> Vec<Ipv4Addr> {
    let mut ips = HashSet::new();
    if let Ok(IpAddr::V4(primary)) = local_ip_address::local_ip() {
        if is_private_lan_ipv4(primary) {
            ips.insert(primary);
        }
    }
    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (_name, addr) in list {
            if let IpAddr::V4(v4) = addr {
                if is_private_lan_ipv4(v4) {
                    ips.insert(v4);
                }
            }
        }
    }
    ips.into_iter().collect()
}

/// Layer 1: UDP broadcast probe across global + every local /24 subnet broadcast address.
fn discover_via_udp(timeout_ms: u64, lan_ips: &[Ipv4Addr]) -> HashMap<String, DiscoveredDevice> {
    let mut found: HashMap<String, DiscoveredDevice> = HashMap::new();
    let socket = match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => s,
        Err(_) => return found,
    };
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(120)));

    // Build list of broadcast targets: global 255.255.255.255 + each subnet x.y.z.255
    let mut targets: HashSet<Ipv4Addr> = HashSet::new();
    targets.insert(Ipv4Addr::BROADCAST);
    for ip in lan_ips {
        let o = ip.octets();
        targets.insert(Ipv4Addr::new(o[0], o[1], o[2], 255));
    }

    // Send probe twice for better reliability over Wi-Fi
    for target_ip in &targets {
        let addr = SocketAddrV4::new(*target_ip, DISCOVERY_PORT);
        let _ = socket.send_to(DISCOVER_PROBE, addr);
    }

    let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(350, 2500));
    let mut sent_retry = false;
    let mut buf = [0u8; 2048];

    while Instant::now() < deadline {
        if !sent_retry && deadline.saturating_duration_since(Instant::now()) < Duration::from_millis(timeout_ms / 2) {
            sent_retry = true;
            for target_ip in &targets {
                let addr = SocketAddrV4::new(*target_ip, DISCOVERY_PORT);
                let _ = socket.send_to(DISCOVER_PROBE, addr);
            }
        }
        match socket.recv_from(&mut buf) {
            Ok((len, src)) => {
                if let Ok(text) = std::str::from_utf8(&buf[..len]) {
                    if let Ok(beacon) = serde_json::from_str::<RawBeacon>(text) {
                        if beacon.kind == "airbeam_beacon" {
                            let host = src.ip().to_string();
                            let port = beacon.port.unwrap_or(SIGNALING_PORT);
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

    found
}

/// Layer 2: Fast concurrent TCP probe on port 8765 across the local /24 Wi-Fi subnet.
/// Finds Android TV / Google TV receivers even when routers drop UDP broadcast packets.
async fn discover_via_tcp_subnet(lan_ips: &[Ipv4Addr]) -> Vec<DiscoveredDevice> {
    let local_set: HashSet<Ipv4Addr> = lan_ips.iter().copied().collect();
    let mut prefixes: HashSet<[u8; 3]> = HashSet::new();
    for ip in lan_ips {
        let o = ip.octets();
        // Scan up to 2 LAN subnets (typically home Wi-Fi has just 1)
        if prefixes.len() < 2 {
            prefixes.insert([o[0], o[1], o[2]]);
        }
    }

    let mut handles = Vec::new();
    for prefix in prefixes {
        for last in 1u8..=254u8 {
            let candidate = Ipv4Addr::new(prefix[0], prefix[1], prefix[2], last);
            if local_set.contains(&candidate) {
                continue;
            }
            handles.push(tokio::spawn(async move {
                let addr = SocketAddr::V4(SocketAddrV4::new(candidate, SIGNALING_PORT));
                match tokio::time::timeout(Duration::from_millis(280), TcpStream::connect(addr)).await {
                    Ok(Ok(_stream)) => Some(candidate),
                    _ => None,
                }
            }));
        }
    }

    let mut devices = Vec::new();
    for handle in handles {
        if let Ok(Some(ip)) = handle.await {
            let host = ip.to_string();
            devices.push(DiscoveredDevice {
                id: format!("lan_{host}"),
                name: format!("AirBeam TV ({})", ip.octets()[3]),
                platform: "android-tv".to_string(),
                role: "receiver".to_string(),
                host,
                port: SIGNALING_PORT,
                version: "1.0.0".to_string(),
            });
        }
    }
    devices
}

/// Hybrid LAN discovery: runs UDP broadcast probes AND falls back to /24 TCP port 8765 scanning
/// so Android TV / Google TV receivers are always discovered reliably on Wi-Fi.
pub async fn discover_devices_hybrid(timeout_ms: u64) -> Vec<DiscoveredDevice> {
    let lan_ips = get_lan_ipv4s();
    let udp_ips = lan_ips.clone();

    let (udp_res, tcp_res) = tokio::join!(
        tokio::task::spawn_blocking(move || discover_via_udp(timeout_ms, &udp_ips)),
        discover_via_tcp_subnet(&lan_ips)
    );

    let mut combined: HashMap<String, DiscoveredDevice> = udp_res.unwrap_or_default();

    // Merge TCP-found receivers only if UDP didn't already give us their friendly name
    for dev in tcp_res {
        let key = format!("{}:{}", dev.host, dev.port);
        combined.entry(key).or_insert(dev);
    }

    let mut list: Vec<DiscoveredDevice> = combined.into_values().collect();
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
    fn detects_private_lan_ranges() {
        assert!(is_private_lan_ipv4(Ipv4Addr::new(192, 168, 1, 20)));
        assert!(is_private_lan_ipv4(Ipv4Addr::new(10, 0, 0, 12)));
        assert!(is_private_lan_ipv4(Ipv4Addr::new(172, 16, 0, 5)));
        assert!(!is_private_lan_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
        assert!(!is_private_lan_ipv4(Ipv4Addr::new(169, 254, 1, 1)));
    }

    #[test]
    fn parses_beacon_json() {
        let raw = r#"{"type":"airbeam_beacon","id":"tv_1","name":"Living Room TV","platform":"android-tv","role":"receiver","port":8765,"version":"1.0.0"}"#;
        let parsed: RawBeacon = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.kind, "airbeam_beacon");
        assert_eq!(parsed.name.as_deref(), Some("Living Room TV"));
    }
}
