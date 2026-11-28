//! État du réseau (portage de NetworkStore.swift) : interfaces, routeur, DNS, IP publique,
//! vidage du cache DNS et commandes de diagnostic.

use super::field;
use crate::sys::{privileged, process};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Interface {
    /// « en0 », « utun3 »…
    pub device: String,
    /// « Wi-Fi », « Ethernet »… (port matériel), si connu.
    pub port_name: Option<String>,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
    pub is_vpn: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub interfaces: Vec<Interface>,
    pub gateway: Option<String>,
    pub default_interface: Option<String>,
    pub dns_servers: Vec<String>,
}

/// Interfaces actives de `ifconfig`, hors boucle locale ; adresses IPv6 de lien local (fe80::) ignorées.
pub fn parse_ifconfig(output: &str) -> Vec<Interface> {
    let mut list: Vec<Interface> = Vec::new();
    let mut current: Option<(Interface, bool)> = None;
    let push = |current: &mut Option<(Interface, bool)>, list: &mut Vec<Interface>| {
        if let Some((i, usable)) = current.take() {
            if usable && (!i.ipv4.is_empty() || !i.ipv6.is_empty()) { list.push(i); }
        }
    };
    for l in output.lines() {
        if !l.starts_with(char::is_whitespace) && l.contains(": flags=") {
            push(&mut current, &mut list);
            let device = l.split(':').next().unwrap_or("").to_string();
            let flags = l.split('<').nth(1).and_then(|f| f.split('>').next()).unwrap_or("");
            let usable = flags.split(',').any(|f| f == "UP") && !flags.split(',').any(|f| f == "LOOPBACK");
            let is_vpn = ["utun", "ipsec", "ppp"].iter().any(|p| device.starts_with(p));
            current = Some((Interface { device, is_vpn, ..Default::default() }, usable));
            continue;
        }
        let Some((iface, _)) = current.as_mut() else { continue };
        let mut words = l.split_whitespace();
        match words.next() {
            Some("inet") => if let Some(ip) = words.next() { iface.ipv4.push(ip.to_string()); },
            Some("inet6") => if let Some(ip) = words.next() {
                let ip = ip.split('%').next().unwrap_or(ip);
                if !ip.starts_with("fe80") { iface.ipv6.push(ip.to_string()); }
            },
            _ => {}
        }
    }
    push(&mut current, &mut list);
    list
}

/// `networksetup -listallhardwareports` : « Hardware Port: Wi-Fi » suivi de « Device: en0 ».
pub fn parse_hardware_ports(output: &str) -> HashMap<String, String> {
    let mut ports = HashMap::new();
    let mut port = None;
    for l in output.lines() {
        if let Some(p) = l.strip_prefix("Hardware Port: ") { port = Some(p.to_string()); }
        if let (Some(d), Some(p)) = (l.strip_prefix("Device: "), &port) { ports.insert(d.to_string(), p.clone()); }
    }
    ports
}

/// Serveurs DNS de `scutil --dns`, sans doublons, dans l'ordre (« nameserver[0] : 1.1.1.1 »).
pub fn parse_dns(output: &str) -> Vec<String> {
    let mut servers: Vec<String> = Vec::new();
    for l in output.lines().filter(|l| l.contains("nameserver[")) {
        if let Some((_, server)) = l.rsplit_once(" : ") {
            let server = server.trim().to_string();
            if !server.is_empty() && !servers.contains(&server) { servers.push(server); }
        }
    }
    servers
}

pub fn overview() -> Overview {
    let out = |prog: &str, args: &[&str]| process::run(prog, args, &[]).map(|o| o.stdout).unwrap_or_default();
    let mut interfaces = parse_ifconfig(&out("/sbin/ifconfig", &[]));
    let ports = parse_hardware_ports(&out("/usr/sbin/networksetup", &["-listallhardwareports"]));
    for i in &mut interfaces { i.port_name = ports.get(&i.device).cloned(); }
    let route = out("/sbin/route", &["-n", "get", "default"]);
    let gateway = field(&route, "gateway").map(str::to_string);
    let default_interface = field(&route, "interface").map(str::to_string);
    // Interface par défaut d'abord, puis les autres, les tunnels à la fin
    interfaces.sort_by_key(|i| (Some(&i.device) != default_interface.as_ref(), i.is_vpn, i.device.clone()));
    Overview { interfaces, gateway, default_interface, dns_servers: parse_dns(&out("/usr/sbin/scutil", &["--dns"])) }
}

/// Adresse vue depuis Internet (ipify.org, sans compte), par curl.
pub fn public_ip(v6: bool) -> Option<String> {
    let url = if v6 { "https://api6.ipify.org" } else { "https://api.ipify.org" };
    let out = process::run("/usr/bin/curl", &["-fsS", "--max-time", "6", url], &[]).ok().filter(|o| o.success)?;
    let ip = out.stdout.trim().to_string();
    // api6 renvoie l'IPv4 quand il n'y a pas de connectivité IPv6
    (!ip.is_empty() && (!v6 || ip.contains(':'))).then_some(ip)
}

pub fn flush_dns() -> Result<(), String> {
    privileged::run("/usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder").map(|_| ())
}

/// Nom d'hôte ou adresse IP : lettres, chiffres, « . », « - », « : » (IPv6), « _ ».
pub fn valid_host(host: &str) -> bool {
    !host.is_empty() && host.len() <= 253 && !host.starts_with('-')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:_".contains(c))
}

/// Commande de diagnostic pour le terminal intégré.
pub fn diagnostic_command(kind: &str, host: &str) -> Result<String, String> {
    if !valid_host(host) {
        return Err(format!("« {host} » n'est pas un nom d'hôte valide."));
    }
    let args: Vec<String> = match kind {
        "ping" => vec!["/sbin/ping".into(), "-c".into(), "5".into(), host.into()],
        "traceroute" => vec!["/usr/sbin/traceroute".into(), "-w".into(), "2".into(), "-q".into(), "1".into(), host.into()],
        "lookup" => vec!["/usr/bin/dscacheutil".into(), "-q".into(), "host".into(), "-a".into(), "name".into(), host.into()],
        _ => return Err(format!("Diagnostic inconnu : {kind}")),
    };
    Ok(process::shell_join(&args))
}

#[cfg(test)]
mod tests {
    use super::*;

    const IFCONFIG: &str = "lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384\n\tinet 127.0.0.1 netmask 0xff000000\nen0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500\n\tether aa:bb:cc:dd:ee:ff\n\tinet6 fe80::1c2b:3a4d%en0 prefixlen 64 secured scopeid 0xe\n\tinet 192.168.1.65 netmask 0xffffff00 broadcast 192.168.1.255\n\tinet6 2a01:cb00:1234::5 prefixlen 64 autoconf secured\nen1: flags=8822<BROADCAST,SMART,SIMPLEX,MULTICAST> mtu 1500\nutun4: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1380\n\tinet 10.8.0.2 --> 10.8.0.2 netmask 0xffffffff\n";

    #[test]
    fn interfaces() {
        let list = parse_ifconfig(IFCONFIG);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].device, "en0");
        assert_eq!(list[0].ipv4, vec!["192.168.1.65"]);
        assert_eq!(list[0].ipv6, vec!["2a01:cb00:1234::5"]);
        assert!(list[1].is_vpn);
    }

    #[test]
    fn ports_and_dns() {
        let ports = parse_hardware_ports("Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: x\n\nHardware Port: Thunderbolt Bridge\nDevice: bridge0\n");
        assert_eq!(ports.get("en0").map(String::as_str), Some("Wi-Fi"));
        let dns = parse_dns("resolver #1\n  nameserver[0] : 1.1.1.1\n  nameserver[1] : 8.8.8.8\nresolver #2\n  nameserver[0] : 1.1.1.1\n");
        assert_eq!(dns, vec!["1.1.1.1", "8.8.8.8"]);
        assert_eq!(field("   gateway: 192.168.1.1\n  interface: en0", "gateway"), Some("192.168.1.1"));
    }

    #[test]
    fn hosts_are_validated() {
        assert!(valid_host("apple.com"));
        assert!(valid_host("2001:4860:4860::8888"));
        assert!(!valid_host("apple.com; rm -rf ~"));
        assert!(!valid_host("-c 1000"));
        assert_eq!(diagnostic_command("ping", "1.1.1.1").unwrap(), "/sbin/ping -c 5 1.1.1.1");
        assert!(diagnostic_command("rm", "x").is_err());
    }
}
