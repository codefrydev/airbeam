/// Returns the machine's primary LAN IPv4 address for display in QR codes and pairing.
pub fn get_primary_ip() -> String {
    local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_ip_is_non_empty() {
        let ip = get_primary_ip();
        assert!(!ip.is_empty());
    }
}
