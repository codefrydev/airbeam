use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;

pub const SIGNALING_PORT: u16 = 8765;
pub const DISCOVERY_PORT: u16 = 8766;
pub const CAST_HTTP_PORT: u16 = 8008;
pub const CAST_TLS_PORT: u16 = 8009;
const DISCOVER_PROBE: &[u8] = b"AIRBEAM_DISCOVER";
const SSDP_MULTICAST: &str = "239.255.255.250:1900";
const MDNS_MULTICAST: &str = "224.0.0.251:5353";
const MAX_TCP_CONCURRENCY: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredDevice {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub role: String,
    pub host: String,
    pub port: u16,
    pub version: String,
    /// Optional hardware model / manufacturer info (e.g. "Google TV Streamer", "SONY BRAVIA")
    pub model: Option<String>,
    /// True when the AirBeam TV receiver app is actively listening on port 8765 / UDP 8766
    pub has_airbeam: bool,
    /// True when Google Cast / Android TV / Google TV services (8008/8009/_googlecast) were detected
    pub has_cast: bool,
    /// Discovery source summary for diagnostics (e.g. "airbeam-udp", "mdns", "ssdp", "cast-http")
    pub source: String,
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

/// Returns the machine's primary Wi-Fi / Ethernet LAN IPv4 address for display in QR codes and pairing.
pub fn get_primary_ip() -> String {
    if let Some(best) = get_lan_ipv4s().into_iter().next() {
        return best.to_string();
    }
    local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string())
}

fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    if ip.is_loopback() || ip.is_unspecified() || (o[0] == 169 && o[1] == 254) {
        return false;
    }
    (o[0] == 192 && o[1] == 168) || o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1]))
}

fn is_virtual_iface_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("vethernet")
        || lower.contains("wsl")
        || lower.contains("hyper-v")
        || lower.contains("docker")
        || lower.contains("virtualbox")
        || lower.contains("vbox")
        || lower.contains("vmware")
        || lower.contains("vmnet")
        || lower.contains("br-")
        || lower.contains("tailscale")
        || lower.contains("zerotier")
        || lower.contains("nordlynx")
        || lower.contains("proton")
}

fn iface_priority(name: &str, ip: Ipv4Addr, is_primary: bool) -> u8 {
    let lower = name.to_lowercase();
    let is_wifi = lower.contains("wi-fi")
        || lower.contains("wifi")
        || lower.contains("wlan")
        || lower.contains("wireless")
        || lower.contains("airport")
        || lower == "en0";
    if is_virtual_iface_name(name) {
        return 4;
    }
    if is_wifi && is_primary {
        return 0;
    }
    if is_wifi {
        return 1;
    }
    if is_primary || (ip.octets()[0] == 192 && ip.octets()[1] == 168) {
        return 2;
    }
    3
}

/// Returns all private Wi-Fi & Ethernet IPv4 addresses, prioritizing real Wi-Fi adapters
/// over virtual NICs (WSL / Hyper-V / Docker / VMware / VPN).
fn get_lan_ipv4s() -> Vec<Ipv4Addr> {
    let primary_ip = local_ip_address::local_ip().ok().and_then(|ip| match ip {
        IpAddr::V4(v4) if is_private_lan_ipv4(v4) => Some(v4),
        _ => None,
    });

    let mut ranked: Vec<(u8, Ipv4Addr)> = Vec::new();
    let mut seen: HashSet<Ipv4Addr> = HashSet::new();

    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (name, addr) in list {
            if let IpAddr::V4(v4) = addr {
                if is_private_lan_ipv4(v4) && seen.insert(v4) {
                    let prio = iface_priority(&name, v4, primary_ip == Some(v4));
                    ranked.push((prio, v4));
                }
            }
        }
    }
    if let Some(p) = primary_ip {
        if seen.insert(p) {
            ranked.push((2, p));
        }
    }

    ranked.sort_by_key(|(prio, _)| *prio);
    ranked.into_iter().map(|(_, ip)| ip).collect()
}

/// Bind a UDP socket to a specific LAN IPv4 interface so Windows/macOS sends
/// broadcast & multicast packets out the real Wi-Fi adapter instead of a virtual NIC.
fn bind_lan_udp(lan_ip: Ipv4Addr, timeout: Duration) -> Option<UdpSocket> {
    let socket = UdpSocket::bind(SocketAddrV4::new(lan_ip, 0))
        .or_else(|_| UdpSocket::bind("0.0.0.0:0"))
        .ok()?;
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(timeout));
    Some(socket)
}

/// Merge two sightings of the same LAN host IP, keeping the richest friendly name,
/// model info, and combined AirBeam / Cast capability flags.
fn merge_device(map: &mut HashMap<String, DiscoveredDevice>, incoming: DiscoveredDevice) {
    let key = incoming.host.clone();
    match map.get_mut(&key) {
        Some(existing) => {
            // Prefer non-placeholder friendly names (and AirBeam explicit name if existing is generic)
            let existing_generic = existing.name.starts_with("AirBeam TV (")
                || existing.name.starts_with("Google TV (")
                || existing.name.starts_with("Smart TV (");
            let incoming_generic = incoming.name.starts_with("AirBeam TV (")
                || incoming.name.starts_with("Google TV (")
                || incoming.name.starts_with("Smart TV (");

            if existing_generic && !incoming_generic {
                existing.name = incoming.name;
            } else if !existing_generic && !incoming_generic && incoming.has_airbeam && !existing.has_airbeam {
                // Keep real Cast/SSDP TV name if AirBeam reports generic model, else keep longer descriptive name
                if incoming.name.len() > existing.name.len() {
                    existing.name = incoming.name;
                }
            }

            if existing.model.is_none() && incoming.model.is_some() {
                existing.model = incoming.model;
            }
            if incoming.has_airbeam {
                existing.has_airbeam = true;
                existing.port = incoming.port;
            }
            if incoming.has_cast {
                existing.has_cast = true;
                if existing.platform == "smart-tv" {
                    existing.platform = "google-tv".to_string();
                }
            }
            if !existing.source.contains(&incoming.source) {
                existing.source = format!("{},{}", existing.source, incoming.source);
            }
        }
        None => {
            map.insert(key, incoming);
        }
    }
}

/// Read OS ARP table (zero network packets!) to find active Wi-Fi neighbors immediately.
/// On phone hotspots and home routers this finds the TV in ~4 packets total instead of scanning 254 IPs.
fn get_arp_neighbor_ips(primary_ip: Ipv4Addr) -> Vec<Ipv4Addr> {
    let prefix = primary_ip.octets();
    let mut cmd = std::process::Command::new("arp");
    cmd.arg("-a");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output();
    let Ok(out) = output else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut neighbors = HashSet::new();
    for token in text.split(|c: char| !(c.is_ascii_digit() || c == '.')) {
        if let Ok(ip) = token.parse::<Ipv4Addr>() {
            let o = ip.octets();
            if o[0] == prefix[0]
                && o[1] == prefix[1]
                && o[2] == prefix[2]
                && o[3] != 0
                && o[3] != 255
                && ip != primary_ip
                && is_private_lan_ipv4(ip)
            {
                neighbors.insert(ip);
            }
        }
    }
    neighbors.into_iter().collect()
}

/// Probe a small list of candidate IPs gently on AirBeam (8765) and Google Cast HTTP (8008).
async fn probe_candidates(candidates: Vec<Ipv4Addr>) -> Vec<DiscoveredDevice> {
    let sem = Arc::new(Semaphore::new(MAX_TCP_CONCURRENCY));
    let mut handles = Vec::new();

    for candidate in candidates {
        let sem_clone = sem.clone();
        handles.push(tokio::spawn(async move {
            let _permit = sem_clone.acquire().await.ok()?;
            // Small pacing delay keeps mobile hotspots and consumer Wi-Fi routers happy
            tokio::time::sleep(Duration::from_millis(15)).await;
            let timeout = Duration::from_millis(260);

            let airbeam_addr = SocketAddr::V4(SocketAddrV4::new(candidate, SIGNALING_PORT));
            let cast_http_addr = SocketAddr::V4(SocketAddrV4::new(candidate, CAST_HTTP_PORT));

            let (ab_res, c8008_res) = tokio::join!(
                tokio::time::timeout(timeout, TcpStream::connect(airbeam_addr)),
                tokio::time::timeout(timeout, TcpStream::connect(cast_http_addr)),
            );

            let has_airbeam = matches!(ab_res, Ok(Ok(_)));
            let has_cast = matches!(c8008_res, Ok(Ok(_)));

            if !has_airbeam && !has_cast {
                return None;
            }

            let host = candidate.to_string();
            let (cast_name, cast_model) = if has_cast {
                probe_google_tv_metadata(host.clone()).await
            } else {
                (None, None)
            };

            let fallback_name = if has_airbeam {
                format!("AirBeam TV ({})", candidate.octets()[3])
            } else {
                format!("Google TV ({})", candidate.octets()[3])
            };

            Some(DiscoveredDevice {
                id: format!("lan_{host}"),
                name: cast_name.unwrap_or(fallback_name),
                platform: if has_airbeam { "android-tv" } else { "google-tv" }.to_string(),
                role: "receiver".to_string(),
                host,
                port: if has_airbeam { SIGNALING_PORT } else { CAST_TLS_PORT },
                version: if has_airbeam { "1.0.0" } else { "cast" }.to_string(),
                model: cast_model,
                has_airbeam,
                has_cast,
                source: match (has_airbeam, has_cast) {
                    (true, true) => "tcp-8765,tcp-cast",
                    (true, false) => "tcp-8765",
                    _ => "tcp-cast",
                }
                .to_string(),
            })
        }));
    }

    let mut devices = Vec::new();
    for handle in handles {
        if let Ok(Some(dev)) = handle.await {
            devices.push(dev);
        }
    }
    devices
}

/// Hotspot-safe single-shot UDP AirBeam probe on the primary Wi-Fi adapter only.
fn discover_airbeam_udp(timeout_ms: u64, lan_ips: &[Ipv4Addr]) -> Vec<DiscoveredDevice> {
    let mut results = Vec::new();
    let per_iface_budget = Duration::from_millis(timeout_ms.clamp(400, 1800));
    let targets_base: Vec<Ipv4Addr> = {
        let mut t = HashSet::new();
        t.insert(Ipv4Addr::BROADCAST);
        for ip in lan_ips {
            let o = ip.octets();
            t.insert(Ipv4Addr::new(o[0], o[1], o[2], 255));
        }
        t.into_iter().collect()
    };

    let bind_ips: Vec<Ipv4Addr> = lan_ips.iter().take(1).copied().collect();
    let bind_ips = if bind_ips.is_empty() {
        vec![Ipv4Addr::UNSPECIFIED]
    } else {
        bind_ips
    };

    let sockets: Vec<UdpSocket> = bind_ips
        .iter()
        .filter_map(|ip| bind_lan_udp(*ip, Duration::from_millis(80)))
        .collect();

    if sockets.is_empty() {
        return results;
    }

    let send_probes = |socks: &[UdpSocket]| {
        for sock in socks {
            for target_ip in &targets_base {
                let addr = SocketAddrV4::new(*target_ip, DISCOVERY_PORT);
                let _ = sock.send_to(DISCOVER_PROBE, addr);
            }
        }
    };

    send_probes(&sockets);
    let deadline = Instant::now() + per_iface_budget;
    let mut buf = [0u8; 2048];
    let mut seen = HashSet::new();

    while Instant::now() < deadline {
        for sock in &sockets {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                if let Ok(text) = std::str::from_utf8(&buf[..len]) {
                    if let Ok(beacon) = serde_json::from_str::<RawBeacon>(text) {
                        if beacon.kind == "airbeam_beacon" {
                            let host = src.ip().to_string();
                            if seen.insert(host.clone()) {
                                results.push(DiscoveredDevice {
                                    id: beacon.id.unwrap_or_else(|| format!("ab_{host}")),
                                    name: beacon.name.unwrap_or_else(|| "AirBeam TV".to_string()),
                                    platform: beacon.platform.unwrap_or_else(|| "android-tv".to_string()),
                                    role: beacon.role.unwrap_or_else(|| "receiver".to_string()),
                                    host,
                                    port: beacon.port.unwrap_or(SIGNALING_PORT),
                                    version: beacon.version.unwrap_or_else(|| "1.0.0".to_string()),
                                    model: None,
                                    has_airbeam: true,
                                    has_cast: false,
                                    source: "airbeam-udp".to_string(),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    results
}

/// Layer 3: SSDP / UPnP / DIAL discovery (`239.255.255.250:1900`).
/// Finds Google TV, Android TV, Chromecast, Fire TV, Samsung Smart TV, LG webOS, Sony & Roku.
fn discover_ssdp_locations(timeout_ms: u64, lan_ips: &[Ipv4Addr]) -> Vec<(String, String, String)> {
    let mut locations: HashMap<String, (String, String, String)> = HashMap::new();
    let multicast_addr: SocketAddr = match SSDP_MULTICAST.parse() {
        Ok(a) => a,
        Err(_) => return Vec::new(),
    };

    let bind_ips: Vec<Ipv4Addr> = lan_ips.iter().take(1).copied().collect();
    let bind_ips = if bind_ips.is_empty() {
        vec![Ipv4Addr::UNSPECIFIED]
    } else {
        bind_ips
    };

    let sockets: Vec<UdpSocket> = bind_ips
        .iter()
        .filter_map(|ip| bind_lan_udp(*ip, Duration::from_millis(80)))
        .collect();

    if sockets.is_empty() {
        return Vec::new();
    }

    let search_targets = [
        "urn:dial-multiscreen-org:service:dial:1",
        "urn:schemas-upnp-org:device:MediaRenderer:1",
    ];

    let send_msearch = |socks: &[UdpSocket]| {
        for sock in socks {
            for st in &search_targets {
                let req = format!(
                    "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP_MULTICAST}\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: {st}\r\n\r\n"
                );
                let _ = sock.send_to(req.as_bytes(), multicast_addr);
            }
        }
    };

    send_msearch(&sockets);
    let budget = Duration::from_millis(timeout_ms.clamp(400, 900));
    let deadline = Instant::now() + budget;
    let mut buf = [0u8; 4096];

    while Instant::now() < deadline {
        for sock in &sockets {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                if let Ok(text) = std::str::from_utf8(&buf[..len]) {
                    let st = parse_ssdp_header(text, "st").unwrap_or_default();
                    let server = parse_ssdp_header(text, "server").unwrap_or_default();
                    let location = parse_ssdp_header(text, "location").unwrap_or_default();
                    if location.is_empty() {
                        continue;
                    }
                    let combined_hint = format!("{st} {server}").to_lowercase();
                    // Ignore obvious routers/IGDs/gateways so only TVs/cast targets surface
                    if combined_hint.contains("internetgatewaydevice")
                        || combined_hint.contains("wandevice")
                        || combined_hint.contains("wanconnectiondevice")
                        || combined_hint.contains("wfawlanconfig")
                    {
                        continue;
                    }
                    let host = src.ip().to_string();
                    locations.entry(format!("{host}|{st}")).or_insert((host, location, st));
                }
            }
        }
    }

    locations.into_values().collect()
}

fn parse_ssdp_header(response: &str, name: &str) -> Option<String> {
    let prefix = format!("{}:", name.to_lowercase());
    for line in response.lines() {
        let lower = line.to_lowercase();
        if lower.starts_with(&prefix) {
            return Some(line[prefix.len()..].trim().to_string());
        }
    }
    None
}

/// Build an RFC 6762 mDNS PTR query packet for `_googlecast._tcp.local.` with QU (unicast response) bit.
fn build_mdns_googlecast_query() -> Vec<u8> {
    let mut pkt = Vec::with_capacity(64);
    // Header: ID=0, Flags=0, QDCOUNT=1, ANCOUNT=0, NSCOUNT=0, ARCOUNT=0
    pkt.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    for label in ["_googlecast", "_tcp", "local"] {
        pkt.push(label.len() as u8);
        pkt.extend_from_slice(label.as_bytes());
    }
    pkt.push(0x00); // end of name
    pkt.extend_from_slice(&[0x00, 0x0c]); // QTYPE = PTR (12)
    pkt.extend_from_slice(&[0x80, 0x01]); // QCLASS = IN | QU (unicast response)
    pkt
}

/// Parse DNS TXT record key/value strings (`fn=Living Room TV`, `md=Chromecast`, etc.).
fn parse_txt_map(rdata: &[u8]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut pos = 0;
    while pos < rdata.len() {
        let len = rdata[pos] as usize;
        pos += 1;
        if len == 0 || pos + len > rdata.len() {
            break;
        }
        if let Ok(entry) = std::str::from_utf8(&rdata[pos..pos + len]) {
            if let Some((k, v)) = entry.split_once('=') {
                map.insert(k.to_lowercase(), v.trim().to_string());
            }
        }
        pos += len;
    }
    map
}

/// Skip a DNS wire-format domain name safely (handles compression pointers).
fn skip_dns_name(buf: &[u8], mut offset: usize) -> Option<usize> {
    let mut jumps = 0;
    while offset < buf.len() && jumps < 32 {
        let b = buf[offset];
        if b == 0 {
            return Some(offset + 1);
        }
        if (b & 0xC0) == 0xC0 {
            return if offset + 1 < buf.len() {
                Some(offset + 2)
            } else {
                None
            };
        }
        offset += 1 + (b as usize);
        jumps += 1;
    }
    None
}

/// Extract TXT friendly name (`fn`) / model (`md`) / id from an mDNS response packet.
fn parse_mdns_cast_response(buf: &[u8]) -> Option<(String, Option<String>, Option<String>)> {
    if buf.len() < 12 {
        return None;
    }
    let qdcount = u16::from_be_bytes([buf[4], buf[5]]) as usize;
    let ancount = u16::from_be_bytes([buf[6], buf[7]]) as usize;
    let nscount = u16::from_be_bytes([buf[8], buf[9]]) as usize;
    let arcount = u16::from_be_bytes([buf[10], buf[11]]) as usize;
    let total_rr = ancount + nscount + arcount;
    if total_rr == 0 {
        return None;
    }

    let mut pos = 12;
    for _ in 0..qdcount {
        pos = skip_dns_name(buf, pos)?;
        pos += 4;
        if pos > buf.len() {
            return None;
        }
    }

    let mut friendly_name: Option<String> = None;
    let mut model: Option<String> = None;
    let mut id: Option<String> = None;

    for _ in 0..total_rr {
        pos = skip_dns_name(buf, pos)?;
        if pos + 10 > buf.len() {
            break;
        }
        let rr_type = u16::from_be_bytes([buf[pos], buf[pos + 1]]);
        let rdlen = u16::from_be_bytes([buf[pos + 8], buf[pos + 9]]) as usize;
        pos += 10;
        if pos + rdlen > buf.len() {
            break;
        }
        if rr_type == 16 {
            // TXT record
            let txt = parse_txt_map(&buf[pos..pos + rdlen]);
            if let Some(fn_val) = txt.get("fn") {
                if !fn_val.is_empty() {
                    friendly_name = Some(fn_val.clone());
                }
            }
            if let Some(md_val) = txt.get("md") {
                if !md_val.is_empty() {
                    model = Some(md_val.clone());
                }
            }
            if let Some(id_val) = txt.get("id") {
                if !id_val.is_empty() {
                    id = Some(id_val.clone());
                }
            }
        }
        pos += rdlen;
    }

    friendly_name.map(|name| (name, model, id))
}

/// Layer 4: mDNS `_googlecast._tcp.local.` query using QU unicast-response bit.
fn discover_mdns_googlecast(timeout_ms: u64, lan_ips: &[Ipv4Addr]) -> Vec<DiscoveredDevice> {
    let mut results = Vec::new();
    let multicast_addr: SocketAddr = match MDNS_MULTICAST.parse() {
        Ok(a) => a,
        Err(_) => return results,
    };

    let bind_ips: Vec<Ipv4Addr> = lan_ips.iter().take(1).copied().collect();
    let bind_ips = if bind_ips.is_empty() {
        vec![Ipv4Addr::UNSPECIFIED]
    } else {
        bind_ips
    };

    let sockets: Vec<UdpSocket> = bind_ips
        .iter()
        .filter_map(|ip| bind_lan_udp(*ip, Duration::from_millis(80)))
        .collect();

    if sockets.is_empty() {
        return results;
    }

    let query = build_mdns_googlecast_query();
    for sock in &sockets {
        let _ = sock.send_to(&query, multicast_addr);
    }

    let budget = Duration::from_millis(timeout_ms.clamp(400, 900));
    let deadline = Instant::now() + budget;
    let mut seen = HashSet::new();
    let mut buf = [0u8; 4096];

    while Instant::now() < deadline {
        for sock in &sockets {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                if let Some((name, model, id)) = parse_mdns_cast_response(&buf[..len]) {
                    let host = src.ip().to_string();
                    if seen.insert(host.clone()) {
                        results.push(DiscoveredDevice {
                            id: id.unwrap_or_else(|| format!("cast_{host}")),
                            name,
                            platform: "google-tv".to_string(),
                            role: "receiver".to_string(),
                            host,
                            port: CAST_TLS_PORT,
                            version: "cast".to_string(),
                            model,
                            has_airbeam: false,
                            has_cast: true,
                            source: "mdns-cast".to_string(),
                        });
                    }
                }
            }
        }
    }

    results
}

/// Minimal pure-Tokio HTTP/1.1 GET (no OpenSSL/reqwest needed) returning response body if readable.
async fn http_get_body(host: &str, port: u16, path: &str, timeout_ms: u64) -> Option<String> {
    let addr: SocketAddr = format!("{host}:{port}").parse().ok()?;
    let timeout = Duration::from_millis(timeout_ms);
    let mut stream = tokio::time::timeout(timeout, TcpStream::connect(addr))
        .await
        .ok()?
        .ok()?;
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUser-Agent: AirBeam/1.0\r\nConnection: close\r\n\r\n"
    );
    tokio::time::timeout(timeout, stream.write_all(req.as_bytes()))
        .await
        .ok()?
        .ok()?;

    let mut data = Vec::with_capacity(4096);
    let mut chunk = [0u8; 2048];
    let read_deadline = tokio::time::Instant::now() + timeout;
    while data.len() < 16384 {
        let rem = read_deadline.saturating_duration_since(tokio::time::Instant::now());
        if rem.is_zero() {
            break;
        }
        match tokio::time::timeout(rem, stream.read(&mut chunk)).await {
            Ok(Ok(0)) => break,
            Ok(Ok(n)) => data.extend_from_slice(&chunk[..n]),
            _ => break,
        }
    }
    let text = String::from_utf8_lossy(&data).to_string();
    let (_headers, body) = text.split_once("\r\n\r\n").or_else(|| text.split_once("\n\n"))?;
    Some(body.to_string())
}

fn parse_http_url(url: &str) -> Option<(String, u16, String)> {
    let rest = url.strip_prefix("http://")?;
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().ok()?),
        None => (host_port.to_string(), 80),
    };
    Some((host, port, path))
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    let value = xml[start..end].trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

/// Inspect a TV's Google Cast HTTP port (8008) for its real friendly name & model.
async fn probe_google_tv_metadata(host: String) -> (Option<String>, Option<String>) {
    // 1. Try Google Cast /setup/eureka_info JSON endpoint
    let (mut name, mut model) = match http_get_body(&host, CAST_HTTP_PORT, "/setup/eureka_info?params=name,device_info", 600).await {
        Some(body) => match parse_eureka_json(&body) {
            Some((n, m)) => (Some(n), m),
            None => (None, None),
        },
        None => (None, None),
    };
    // 2. Also read DIAL /ssdp/device-desc.xml if name or model is missing (many Google TV sticks omit model in eureka_info)
    if name.is_none() || model.is_none() {
        if let Some(xml) = http_get_body(&host, CAST_HTTP_PORT, "/ssdp/device-desc.xml", 600).await {
            if name.is_none() {
                name = extract_xml_tag(&xml, "friendlyName");
            }
            if model.is_none() {
                model = extract_xml_tag(&xml, "modelName").or_else(|| extract_xml_tag(&xml, "manufacturer"));
            }
        }
    }
    (name, model)
}

fn parse_eureka_json(raw: &str) -> Option<(String, Option<String>)> {
    // Some HTTP responses might have chunked framing around JSON; trim to outer braces
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    let slice = &raw[start..=end];
    let val: serde_json::Value = serde_json::from_str(slice).ok()?;
    let name = val.get("name")?.as_str()?.trim();
    if name.is_empty() {
        return None;
    }
    let model = val
        .get("model_name")
        .and_then(|v| v.as_str())
        .or_else(|| {
            val.get("device_info")
                .and_then(|d| d.get("model_name"))
                .and_then(|v| v.as_str())
        })
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Some((name.to_string(), model))
}

async fn resolve_ssdp_device(host: String, location: String, st: String) -> Option<DiscoveredDevice> {
    let (url_host, url_port, path) = parse_http_url(&location)?;
    let xml = http_get_body(&url_host, url_port, &path, 650).await?;
    let device_type = extract_xml_tag(&xml, "deviceType").unwrap_or_default().to_lowercase();
    let friendly = extract_xml_tag(&xml, "friendlyName")?;
    let model = extract_xml_tag(&xml, "modelName");
    let manufacturer = extract_xml_tag(&xml, "manufacturer");

    let lower_st = st.to_lowercase();
    let is_tv_like = lower_st.contains("dial")
        || lower_st.contains("mediarenderer")
        || device_type.contains("mediarenderer")
        || device_type.contains("tv")
        || device_type.contains("dial")
        || friendly.to_lowercase().contains("tv")
        || friendly.to_lowercase().contains("chromecast")
        || friendly.to_lowercase().contains("bravia")
        || friendly.to_lowercase().contains("shield")
        || friendly.to_lowercase().contains("roku")
        || friendly.to_lowercase().contains("fire")
        || model
            .as_deref()
            .map(|m| {
                let ml = m.to_lowercase();
                ml.contains("tv") || ml.contains("cast") || ml.contains("bravia") || ml.contains("shield")
            })
            .unwrap_or(false);

    if !is_tv_like {
        return None;
    }

    let hint = format!("{friendly} {} {}", model.clone().unwrap_or_default(), manufacturer.clone().unwrap_or_default()).to_lowercase();
    let is_google_tv = lower_st.contains("dial")
        || hint.contains("google")
        || hint.contains("android")
        || hint.contains("chromecast")
        || hint.contains("bravia")
        || hint.contains("shield");

    Some(DiscoveredDevice {
        id: format!("ssdp_{host}"),
        name: friendly,
        platform: if is_google_tv { "google-tv" } else { "smart-tv" }.to_string(),
        role: "receiver".to_string(),
        host,
        port: if is_google_tv { CAST_TLS_PORT } else { url_port },
        version: "ssdp".to_string(),
        model: model.or(manufacturer),
        has_airbeam: false,
        has_cast: is_google_tv,
        source: "ssdp".to_string(),
    })
}

/// Hotspot-safe hybrid Wi-Fi & LAN TV discovery:
/// 1. Reads local ARP neighbor table (ZERO packets) and probes only those few IPs first!
/// 2. Sends ONE gentle AirBeam UDP / SSDP / mDNS query on the primary Wi-Fi adapter only.
/// 3. Only if nothing was found yet, performs a single-subnet rate-limited TCP scan (max 8 concurrent, 15ms pacing).
pub async fn discover_devices_hybrid(timeout_ms: u64) -> Vec<DiscoveredDevice> {
    let lan_ips = get_lan_ipv4s();
    let primary_opt = lan_ips.first().copied();
    let mut combined: HashMap<String, DiscoveredDevice> = HashMap::new();

    // Fast path: probe ARP neighbors first (zero flood, finds TV in <150ms on hotspots!)
    if let Some(primary) = primary_opt {
        let neighbors = get_arp_neighbor_ips(primary);
        if !neighbors.is_empty() {
            for dev in probe_candidates(neighbors).await {
                merge_device(&mut combined, dev);
            }
        }
    }

    // Single-shot gentle multicast/broadcast queries on the primary Wi-Fi interface
    let ips_udp = lan_ips.iter().take(1).copied().collect::<Vec<_>>();
    let ips_ssdp = ips_udp.clone();
    let ips_mdns = ips_udp.clone();
    let gentle_ms = timeout_ms.min(850);

    let (ab_udp, ssdp_locs, mdns_cast) = tokio::join!(
        tokio::task::spawn_blocking(move || discover_airbeam_udp(gentle_ms, &ips_udp)),
        tokio::task::spawn_blocking(move || discover_ssdp_locations(gentle_ms, &ips_ssdp)),
        tokio::task::spawn_blocking(move || discover_mdns_googlecast(gentle_ms, &ips_mdns)),
    );

    for dev in ab_udp.unwrap_or_default() {
        merge_device(&mut combined, dev);
    }
    for dev in mdns_cast.unwrap_or_default() {
        merge_device(&mut combined, dev);
    }

    // Resolve SSDP XML descriptions concurrently
    let mut ssdp_handles = Vec::new();
    for (host, loc, st) in ssdp_locs.unwrap_or_default() {
        ssdp_handles.push(tokio::spawn(resolve_ssdp_device(host, loc, st)));
    }
    for handle in ssdp_handles {
        if let Ok(Some(dev)) = handle.await {
            merge_device(&mut combined, dev);
        }
    }

    // Fallback: only run a gentle single-subnet TCP sweep if ARP + multicast found zero TVs
    if combined.is_empty() {
        if let Some(primary) = primary_opt {
            let o = primary.octets();
            let sweep: Vec<Ipv4Addr> = (1u8..=254u8)
                .map(|last| Ipv4Addr::new(o[0], o[1], o[2], last))
                .filter(|ip| *ip != primary)
                .collect();
            for dev in probe_candidates(sweep).await {
                merge_device(&mut combined, dev);
            }
        }
    }

    // Sort: AirBeam Ready TVs first, then Google TV / Cast, then Smart TVs
    let mut list: Vec<DiscoveredDevice> = combined.into_values().collect();
    list.sort_by(|a, b| {
        let rank = |d: &DiscoveredDevice| match (d.has_airbeam, d.has_cast) {
            (true, _) => 0,
            (false, true) => 1,
            _ => 2,
        };
        rank(a).cmp(&rank(b)).then_with(|| a.name.cmp(&b.name))
    });
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_ip_is_non_empty() {
        assert!(!get_primary_ip().is_empty());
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
    fn prioritizes_wifi_over_virtual_adapters() {
        let wifi = iface_priority("Wi-Fi", Ipv4Addr::new(192, 168, 1, 20), false);
        let wsl = iface_priority("vEthernet (WSL)", Ipv4Addr::new(172, 24, 0, 1), true);
        let docker = iface_priority("docker0", Ipv4Addr::new(172, 17, 0, 1), false);
        assert!(wifi < wsl);
        assert!(wifi < docker);
    }

    #[test]
    fn parses_beacon_json() {
        let raw = r#"{"type":"airbeam_beacon","id":"tv_1","name":"Living Room TV","platform":"android-tv","role":"receiver","port":8765,"version":"1.0.0"}"#;
        let parsed: RawBeacon = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.kind, "airbeam_beacon");
        assert_eq!(parsed.name.as_deref(), Some("Living Room TV"));
    }

    #[test]
    fn parses_xml_and_eureka_metadata() {
        let xml = r#"<root><device><friendlyName>Sony BRAVIA 4K</friendlyName><modelName>KD-55X85K</modelName></device></root>"#;
        assert_eq!(extract_xml_tag(xml, "friendlyName").as_deref(), Some("Sony BRAVIA 4K"));
        assert_eq!(extract_xml_tag(xml, "modelName").as_deref(), Some("KD-55X85K"));

        let eureka = r#"{"name":"Living Room TV","model_name":"Google TV Streamer"}"#;
        let (name, model) = parse_eureka_json(eureka).unwrap();
        assert_eq!(name, "Living Room TV");
        assert_eq!(model.as_deref(), Some("Google TV Streamer"));
    }

    #[test]
    fn merges_airbeam_and_google_tv_same_ip() {
        let mut map = HashMap::new();
        merge_device(
            &mut map,
            DiscoveredDevice {
                id: "lan_1".into(),
                name: "AirBeam TV (42)".into(),
                platform: "android-tv".into(),
                role: "receiver".into(),
                host: "192.168.1.42".into(),
                port: 8765,
                version: "1.0.0".into(),
                model: None,
                has_airbeam: true,
                has_cast: false,
                source: "tcp-8765".into(),
            },
        );
        merge_device(
            &mut map,
            DiscoveredDevice {
                id: "cast_1".into(),
                name: "Living Room TV".into(),
                platform: "google-tv".into(),
                role: "receiver".into(),
                host: "192.168.1.42".into(),
                port: 8009,
                version: "cast".into(),
                model: Some("Google TV".into()),
                has_airbeam: false,
                has_cast: true,
                source: "mdns-cast".into(),
            },
        );
        let merged = map.get("192.168.1.42").unwrap();
        assert_eq!(merged.name, "Living Room TV");
        assert!(merged.has_airbeam);
        assert!(merged.has_cast);
        assert_eq!(merged.port, 8765);
    }

    #[test]
    fn parses_mdns_txt_records() {
        let query = build_mdns_googlecast_query();
        assert!(query.len() > 20);
        let mut rdata = Vec::new();
        for s in ["fn=Bedroom TV", "md=Chromecast with Google TV"] {
            rdata.push(s.len() as u8);
            rdata.extend_from_slice(s.as_bytes());
        }
        let map = parse_txt_map(&rdata);
        assert_eq!(map.get("fn").map(String::as_str), Some("Bedroom TV"));
        assert_eq!(map.get("md").map(String::as_str), Some("Chromecast with Google TV"));
    }

    #[test]
    fn parses_ssdp_location_header() {
        let resp = "HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.42:8008/ssdp/device-desc.xml\r\nST: urn:dial-multiscreen-org:service:dial:1\r\n\r\n";
        assert_eq!(
            parse_ssdp_header(resp, "location").as_deref(),
            Some("http://192.168.1.42:8008/ssdp/device-desc.xml")
        );
    }
}
