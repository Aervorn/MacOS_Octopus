//! Réseau, compléments : Wi-Fi, test de débit (networkQuality), appareils du réseau local.

use crate::sys::process;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::path::PathBuf;

// ---- Wi-Fi ----

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Wifi {
    pub interface: Option<String>,
    /// `null` si macOS masque le nom (autorisation de localisation).
    pub ssid: Option<String>,
    pub phy_mode: Option<String>,
    pub channel: Option<String>,
    /// « 2,4 GHz », « 5 GHz », « 6 GHz »
    pub band: Option<String>,
    pub width: Option<String>,
    pub security: Option<String>,
    pub signal: Option<i32>,
    pub noise: Option<i32>,
    /// Débit de la liaison, en Mbit/s.
    pub tx_rate: Option<f64>,
    pub mcs: Option<i64>,
    pub country: Option<String>,
}

fn dbm(text: &str) -> Option<i32> {
    text.trim().trim_end_matches("dBm").trim().parse().ok()
}

/// Sortie de `system_profiler SPAirPortDataType -json`. Les noms de clés et de valeurs
/// (« spairport_security_mode_wpa2_personal »…) sont ceux d'Apple.
pub fn parse_wifi(json: &Value) -> Option<Wifi> {
    let ifaces = json.get("SPAirPortDataType")?.as_array()?.first()?.get("spairport_airport_interfaces")?.as_array()?;
    let iface = ifaces.iter().find(|i| i.get("spairport_current_network_information").is_some())?;
    let net = iface.get("spairport_current_network_information")?;
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let mut wifi = Wifi { interface: s(iface, "_name"), country: s(iface, "spairport_wireless_country_code"), ..Wifi::default() };
    wifi.ssid = s(net, "_name").filter(|n| !n.is_empty() && !n.contains("redacted"));
    wifi.phy_mode = s(net, "spairport_network_phymode");
    // « 36 (5GHz, 80MHz) »
    if let Some(ch) = s(net, "spairport_network_channel") {
        let (num, rest) = ch.split_once(' ').unwrap_or((ch.as_str(), ""));
        wifi.channel = Some(num.to_string());
        let inner = rest.trim_matches(['(', ')', ' ']);
        let mut parts = inner.split(',').map(str::trim);
        wifi.band = parts.next().filter(|b| !b.is_empty()).map(|b| b.replace("GHz", " GHz").replace("2.4", "2,4"));
        wifi.width = parts.next().map(|w| w.replace("MHz", " MHz"));
    }
    wifi.security = s(net, "spairport_security_mode").map(|m| {
        let m = m.trim_start_matches("spairport_security_mode_");
        match m {
            "wpa3_personal" => "WPA3 Personnel".into(), "wpa2_personal" => "WPA2 Personnel".into(),
            "wpa2_wpa3_personal" | "wpa3_transition" => "WPA2/WPA3 Personnel".into(), "wpa3_enterprise" => "WPA3 Entreprise".into(),
            "wpa2_enterprise" => "WPA2 Entreprise".into(), "none" => "Aucune".into(), "wep" => "WEP".into(),
            other => other.replace('_', " ").to_uppercase(),
        }
    });
    // « -55 dBm / -92 dBm »
    if let Some(sn) = s(net, "spairport_signal_noise") {
        let mut it = sn.split('/');
        wifi.signal = it.next().and_then(dbm);
        wifi.noise = it.next().and_then(dbm);
    }
    wifi.tx_rate = net.get("spairport_network_rate").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.parse().ok())));
    wifi.mcs = net.get("spairport_network_mcs").and_then(Value::as_i64);
    Some(wifi)
}

/// Wi-Fi par CoreWLAN (immédiat) ; system_profiler (4 à 5 secondes) si CoreWLAN ne répond pas.
pub fn wifi() -> Option<Wifi> {
    if let Some(w) = corewlan::current() { return Some(w); }
    let out = process::run("/usr/sbin/system_profiler", &["SPAirPortDataType", "-json"], &[]).ok()?;
    parse_wifi(&serde_json::from_str(&out.stdout).ok()?)
}

pub fn security_name(code: isize) -> Option<&'static str> {
    Some(match code {
        0 => "Aucune", 1 | 6 => "WEP", 2 | 3 => "WPA Personnel", 4 => "WPA2 Personnel", 5 => "WPA2 Personnel",
        7 | 8 => "WPA Entreprise", 9 | 10 => "WPA2 Entreprise", 11 => "WPA3 Personnel", 12 => "WPA3 Entreprise",
        13 => "WPA2/WPA3 Personnel", 14 | 15 => "OWE", _ => return None,
    })
}

#[cfg(target_os = "macos")]
mod corewlan {
    use super::{security_name, Wifi};
    use objc2_core_wlan::{CWChannelBand, CWChannelWidth, CWPHYMode, CWWiFiClient};

    pub fn current() -> Option<Wifi> {
        // SAFETY : lectures de propriétés de CoreWLAN, sans effet de bord
        unsafe {
            let iface = CWWiFiClient::sharedWiFiClient().interface()?;
            if !iface.powerOn() { return None; }
            let rssi = iface.rssiValue();
            // Pas associé à un réseau : rien à afficher
            if rssi == 0 && iface.wlanChannel().is_none() { return None; }
            let channel = iface.wlanChannel();
            let phy = iface.activePHYMode();
            Some(Wifi {
                interface: iface.interfaceName().map(|n| n.to_string()),
                ssid: iface.ssid().map(|s| s.to_string()).filter(|s| !s.is_empty()),
                phy_mode: Some(match phy {
                    CWPHYMode::Mode11a => "802.11a", CWPHYMode::Mode11b => "802.11b", CWPHYMode::Mode11g => "802.11g",
                    CWPHYMode::Mode11n => "802.11n", CWPHYMode::Mode11ac => "802.11ac", CWPHYMode::Mode11ax => "802.11ax",
                    _ => "",
                }.to_string()).filter(|m| !m.is_empty()),
                channel: channel.as_ref().map(|c| c.channelNumber().to_string()),
                band: channel.as_ref().and_then(|c| match c.channelBand() {
                    CWChannelBand::Band2GHz => Some("2,4 GHz"), CWChannelBand::Band5GHz => Some("5 GHz"), CWChannelBand::Band6GHz => Some("6 GHz"), _ => None,
                }).map(str::to_string),
                width: channel.as_ref().and_then(|c| match c.channelWidth() {
                    CWChannelWidth::Width20MHz => Some("20 MHz"), CWChannelWidth::Width40MHz => Some("40 MHz"),
                    CWChannelWidth::Width80MHz => Some("80 MHz"), CWChannelWidth::Width160MHz => Some("160 MHz"), _ => None,
                }).map(str::to_string),
                security: security_name(iface.security().0).map(str::to_string),
                signal: (rssi != 0).then_some(rssi as i32),
                noise: (iface.noiseMeasurement() != 0).then(|| iface.noiseMeasurement() as i32),
                tx_rate: Some(iface.transmitRate()).filter(|r| *r > 0.0),
                mcs: None,
                country: iface.countryCode().map(|c| c.to_string()),
            })
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod corewlan {
    pub fn current() -> Option<super::Wifi> { None }
}

// ---- Test de débit ----

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedTest {
    /// Bits par seconde.
    pub download: Option<f64>,
    pub upload: Option<f64>,
    /// Réactivité en allers-retours par minute (RPM) : plus c'est haut, mieux c'est.
    pub responsiveness: Option<f64>,
    /// Latence à vide, en millisecondes.
    pub base_rtt: Option<f64>,
    pub interface: Option<String>,
    pub time: i64,
}

/// Sortie JSON de `networkQuality -c`. Les noms des clés varient selon la version de macOS.
pub fn parse_speed(json: &Value, time: i64) -> SpeedTest {
    let n = |keys: &[&str]| keys.iter().find_map(|k| json.get(*k).and_then(Value::as_f64));
    SpeedTest {
        download: n(&["dl_throughput"]),
        upload: n(&["ul_throughput"]),
        responsiveness: n(&["responsiveness", "dl_responsiveness"]),
        base_rtt: n(&["base_rtt"]),
        interface: json.get("interface_name").and_then(Value::as_str).map(str::to_string),
        time,
    }
}

pub fn speed_test() -> Result<SpeedTest, String> {
    let out = process::run("/usr/bin/networkQuality", &["-c"], &[]).map_err(|e| e.to_string())?;
    let json: Value = out.stdout.find('{').and_then(|i| serde_json::from_str(&out.stdout[i..]).ok())
        .ok_or_else(|| out.combined.trim().lines().last().unwrap_or("networkQuality a échoué.").to_string())?;
    if let Some(err) = json.get("error_code") { return Err(format!("networkQuality : erreur {err}")); }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    Ok(parse_speed(&json, now))
}

// ---- Appareils du réseau local ----

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub ip: String,
    pub mac: String,
    pub interface: String,
    pub name: Option<String>,
    pub vendor: Option<String>,
    /// Adresse MAC privée (aléatoire) : le fabricant ne peut pas être connu.
    pub private_mac: bool,
    pub is_gateway: bool,
    /// Services annoncés en Bonjour (clés de traduction : « Imprimante », « AirPlay »…).
    pub services: Vec<String>,
    /// Nom donné par l'appareil à ses services (« EPSON ET-2850 Series », « Salon »…).
    pub bonjour_name: Option<String>,
}

/// « ? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0 ifscope [ethernet] »
pub fn parse_arp(output: &str) -> Vec<(String, String, String)> {
    output.lines().filter_map(|l| {
        let ip = l.split_once('(')?.1.split_once(')')?.0.to_string();
        let mac = l.split_once(" at ")?.1.split_whitespace().next()?.to_string();
        let iface = l.split_once(" on ")?.1.split_whitespace().next()?.to_string();
        if mac.contains("incomplete") || mac == "ff:ff:ff:ff:ff:ff" { return None; }
        let ipv4: Ipv4Addr = ip.parse().ok()?;
        // Multidiffusion (224.0.0.0/4) et diffusion : pas des appareils
        if ipv4.is_multicast() || ipv4.is_broadcast() || ip.ends_with(".255") { return None; }
        Some((ip, normalize_mac(&mac), iface))
    }).collect()
}

/// arp écrit « 0:1b:2c:… » : on complète chaque octet à deux chiffres.
pub fn normalize_mac(mac: &str) -> String {
    mac.split(':').map(|p| format!("{:0>2}", p.to_lowercase())).collect::<Vec<_>>().join(":")
}

/// Bit « administré localement » : adresse choisie au hasard par l'appareil (iPhone, Android…).
pub fn is_private_mac(mac: &str) -> bool {
    u8::from_str_radix(mac.get(0..2).unwrap_or("00"), 16).map(|b| b & 0x02 != 0).unwrap_or(false)
}

// Base des fabricants : le fichier public de l'IEEE, téléchargé à la demande. Les adresses MAC
// ne quittent jamais le Mac : c'est la liste complète qui est téléchargée.
const OUI_URL: &str = "https://standards-oui.ieee.org/oui/oui.csv";

pub fn oui_path() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/Caches/io.github.aervorn.octopus/oui.csv")
}

/// Date du fichier, s'il a déjà été téléchargé.
pub fn oui_date() -> Option<i64> {
    std::fs::metadata(oui_path()).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs() as i64)
}

pub fn download_oui() -> Result<usize, String> {
    let path = oui_path();
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    let out = process::run("/usr/bin/curl", &["-fsSL", "--max-time", "120", "-o", &tmp.to_string_lossy(), OUI_URL], &[]).map_err(|e| e.to_string())?;
    if !out.success { let _ = std::fs::remove_file(&tmp); return Err(format!("Téléchargement impossible : {}", out.combined.trim())); }
    let count = parse_oui(&std::fs::read_to_string(&tmp).map_err(|e| e.to_string())?).len();
    if count < 1000 { let _ = std::fs::remove_file(&tmp); return Err("Fichier reçu invalide.".into()); }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(count)
}

/// « MA-L,001B2C,"Apple, Inc.",adresse » → préfixe (6 chiffres hexadécimaux) → fabricant.
pub fn parse_oui(csv: &str) -> HashMap<String, String> {
    csv.lines().skip(1).filter_map(|line| {
        let fields = split_csv(line);
        let prefix = fields.get(1)?.to_lowercase();
        (prefix.len() == 6).then(|| (prefix, fields.get(2).cloned().unwrap_or_default()))
    }).collect()
}

fn split_csv(line: &str) -> Vec<String> {
    let (mut fields, mut cur, mut quoted) = (Vec::new(), String::new(), false);
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => { cur.push('"'); chars.next(); }
            '"' => quoted = !quoted,
            ',' if !quoted => fields.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    fields.push(cur);
    fields.into_iter().map(|f| f.trim().to_string()).collect()
}

/// Nom de l'appareil (Bonjour « .local » ou DNS du routeur), via le résolveur de macOS.
fn reverse_name(ip: &str) -> Option<String> {
    let out = process::run("/usr/bin/dscacheutil", &["-q", "host", "-a", "ip_address", ip], &[]).ok()?;
    out.stdout.lines().find_map(|l| l.strip_prefix("name: ")).map(|n| n.trim().trim_end_matches('.').to_string()).filter(|n| !n.is_empty() && n != ip)
}

/// Adresses à sonder pour remplir la table ARP : le sous-réseau de l'interface (1 024 au plus).
pub fn subnet_hosts(ip: Ipv4Addr, mask: Ipv4Addr) -> Vec<Ipv4Addr> {
    let (ip, mask) = (u32::from(ip), u32::from(mask));
    let network = ip & mask;
    let size = !mask;
    if size < 2 || size > 1024 { return Vec::new(); }
    (1..size).map(|i| Ipv4Addr::from(network + i)).filter(|a| u32::from(*a) != ip).collect()
}

fn default_route() -> (Option<String>, Option<String>) {
    let out = process::run("/sbin/route", &["-n", "get", "default"], &[]).map(|o| o.stdout).unwrap_or_default();
    (super::field(&out, "gateway").map(str::to_string), super::field(&out, "interface").map(str::to_string))
}

/// Paquet UDP vers une adresse locale, envoyé par Octopus lui-même : c'est ce qui déclenche la
/// demande « Autoriser Octopus à trouver des appareils sur le réseau local » de macOS. Sans
/// cette autorisation, macOS cache la table ARP à l'app (arp n'affiche alors rien).
/// Renvoie la première erreur d'envoi (« No route to host » : accès au réseau local refusé).
pub fn touch_local_network(targets: &[Ipv4Addr]) -> Option<String> {
    let socket = match std::net::UdpSocket::bind("0.0.0.0:0") { Ok(s) => s, Err(e) => return Some(e.to_string()) };
    // Port 9 (« discard ») : rien n'y répond, il ne sert qu'à faire résoudre l'adresse MAC
    let mut first = None;
    for t in targets {
        if let Err(e) = socket.send_to(&[0], (*t, 9)) { first.get_or_insert(e.to_string()); }
    }
    first
}

/// Contacte chaque adresse du sous-réseau pour que les appareils silencieux apparaissent dans
/// la table ARP (un paquet UDP par adresse : le système résout leur adresse MAC).
fn discover(interface: &str) {
    let ip = process::run("/usr/sbin/ipconfig", &["getifaddr", interface], &[]).ok().and_then(|o| o.stdout.trim().parse::<Ipv4Addr>().ok());
    let mask = process::run("/usr/sbin/ipconfig", &["getoption", interface, "subnet_mask"], &[]).ok().and_then(|o| o.stdout.trim().parse::<Ipv4Addr>().ok());
    let (Some(ip), Some(mask)) = (ip, mask) else { return };
    let hosts = subnet_hosts(ip, mask);
    // Deux passes : certains appareils en veille ne répondent qu'à la seconde
    for _ in 0..2 {
        let _ = touch_local_network(&hosts);
        std::thread::sleep(std::time::Duration::from_millis(1500));
    }
}

/// Types Bonjour écoutés, avec le libellé affiché (clé de traduction).
pub const SERVICES: [(&str, &str); 24] = [
    ("_airplay._tcp", "AirPlay"), ("_raop._tcp", "AirPlay"), ("_ipp._tcp", "Imprimante"), ("_ipps._tcp", "Imprimante"),
    ("_printer._tcp", "Imprimante"), ("_pdl-datastream._tcp", "Imprimante"), ("_uscan._tcp", "Scanner"), ("_scanner._tcp", "Scanner"),
    ("_smb._tcp", "Partage de fichiers"), ("_afpovertcp._tcp", "Partage de fichiers"), ("_adisk._tcp", "Time Machine"),
    ("_ssh._tcp", "SSH"), ("_sftp-ssh._tcp", "SSH"), ("_rfb._tcp", "Partage d'écran"), ("_http._tcp", "Web"), ("_https._tcp", "Web"),
    ("_home-assistant._tcp", "Home Assistant"), ("_hap._tcp", "HomeKit"), ("_matter._tcp", "Matter"), ("_googlecast._tcp", "Chromecast"),
    ("_spotify-connect._tcp", "Spotify Connect"), ("_sonos._tcp", "Sonos"), ("_hue._tcp", "Philips Hue"), ("_companion-link._tcp", "Appareil Apple"),
];

/// Script de découverte, lancé tel quel ou avec les droits administrateur : table ARP, annonces
/// Bonjour (3 s par type, en parallèle), adresse IPv4 des hôtes annoncés, et noms Bonjour des
/// adresses vues (requête inverse en multidiffusion, port 5353).
pub fn discovery_script() -> String {
    let types: Vec<&str> = SERVICES.iter().map(|(t, _)| *t).collect();
    format!(r#"T=$(/usr/bin/mktemp -d -t octopus)
/usr/sbin/arp -an
echo @@BONJOUR
for t in {types}; do ( /usr/bin/dns-sd -Z "$t" local. > "$T/$t" 2>/dev/null & p=$!; /bin/sleep 3; kill $p 2>/dev/null ) & done; wait
/bin/cat "$T"/_* 2>/dev/null
echo @@HOSTS
for h in $(/bin/cat "$T"/_* 2>/dev/null | /usr/bin/awk '$2=="SRV"{{print $6}}' | /usr/bin/sort -u); do ( ip=$(/usr/bin/dscacheutil -q host -a name "${{h%.}}" | /usr/bin/awk '/^ip_address:/{{print $2; exit}}'); [ -n "$ip" ] && echo "$h $ip" ) & done; wait
echo @@REVERSE
for ip in $(/usr/sbin/arp -an | /usr/bin/awk -F'[()]' '/ at [0-9a-f]/{{print $2}}'); do ( n=$(/usr/bin/dig +short +time=1 +tries=1 -p 5353 @224.0.0.251 -x "$ip" 2>/dev/null | /usr/bin/head -1); [ -n "$n" ] && echo "$ip $n" ) & done; wait
/bin/rm -rf "$T""#, types = types.join(" "))
}

/// Nom d'instance Bonjour : « EPSON\032ET-2850._ipp._tcp » → « EPSON ET-2850 ».
pub fn decode_instance(name: &str, service: &str) -> String {
    let raw = name.strip_suffix(&format!(".{service}")).unwrap_or(name);
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' { out.push(c); continue; }
        let digits: String = std::iter::from_fn(|| chars.next_if(|d| d.is_ascii_digit())).take(3).collect();
        if digits.len() == 3 {
            if let Some(ch) = digits.parse::<u32>().ok().and_then(char::from_u32) { out.push(ch); }
        } else if let Some(next) = chars.next() {
            out.push(next);
        }
    }
    out
}

#[derive(Debug, Default, PartialEq)]
pub struct Discovery {
    pub arp: String,
    /// Hôte annoncé (« EPSON1234.local. ») → services (type, nom d'instance).
    pub announced: HashMap<String, Vec<(String, String)>>,
    pub host_ips: HashMap<String, String>,
    /// Adresse IP → nom Bonjour (« MacBook-Air.local »).
    pub reverse: HashMap<String, String>,
}

pub fn parse_discovery(output: &str) -> Discovery {
    let mut d = Discovery::default();
    let mut section = "arp";
    let mut arp = Vec::new();
    for line in output.lines() {
        match line.trim() {
            "@@BONJOUR" => { section = "bonjour"; continue; }
            "@@HOSTS" => { section = "hosts"; continue; }
            "@@REVERSE" => { section = "reverse"; continue; }
            _ => {}
        }
        let f: Vec<&str> = line.split_whitespace().collect();
        match section {
            "arp" => arp.push(line),
            // « Instance._ipp._tcp  SRV  0 0 631 EPSON1234.local. ; … »
            "bonjour" if f.len() >= 6 && f[1] == "SRV" => {
                if let Some((service, _)) = SERVICES.iter().find(|(t, _)| f[0].ends_with(&format!(".{t}"))) {
                    d.announced.entry(f[5].to_string()).or_default().push((service.to_string(), decode_instance(f[0], service)));
                }
            }
            "hosts" if f.len() == 2 => { d.host_ips.insert(f[0].to_string(), f[1].to_string()); }
            "reverse" if f.len() == 2 => { d.reverse.insert(f[0].to_string(), f[1].trim_end_matches('.').to_string()); }
            _ => {}
        }
    }
    d.arp = arp.join("\n");
    d
}

/// Ce qu'Octopus a lu, pour comprendre une liste vide (table ARP vide, sonde bloquée…).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub arp_lines: usize,
    pub arp_error: Option<String>,
    pub interface: Option<String>,
    /// Résultat d'un ping vers le routeur : faux si macOS bloque l'accès au réseau local.
    pub gateway_reachable: Option<bool>,
    /// Erreur d'un paquet UDP envoyé au routeur par Octopus lui-même.
    pub udp_error: Option<String>,
    /// Code de sortie d'arp et début de sa sortie, telle qu'Octopus la reçoit.
    pub arp_code: Option<i32>,
    pub arp_sample: Option<String>,
    /// Lignes de la table de routage avec une adresse MAC (autre source que arp).
    pub netstat_lines: usize,
    /// Table lue avec les droits administrateur.
    pub admin: bool,
}

/// `admin` : lit la table ARP avec les droits administrateur (Touch ID ou mot de passe).
/// Depuis macOS 27, un programme lancé par une app compilée reçoit une table ARP IPv4 vide,
/// même avec l'autorisation « Réseau local » (lancé détaché de l'app, pareil) : seul root la voit.
pub fn devices(scan: bool, admin: bool) -> Result<(Vec<Device>, Diagnostic), String> {
    let (gateway, interface) = default_route();
    if scan { if let Some(i) = &interface { discover(i); } }
    let mut diag = Diagnostic { interface: interface.clone(), ..Diagnostic::default() };
    // Même sans analyse : un paquet vers le routeur, pour que macOS demande l'autorisation
    if let Some(gw) = gateway.as_ref().and_then(|g| g.parse::<Ipv4Addr>().ok()) { diag.udp_error = touch_local_network(&[gw]); }
    let script = discovery_script();
    let output = if admin {
        diag.admin = true;
        crate::sys::privileged::run(&script)?
    } else {
        match process::run("/bin/sh", &["-c", &script], &[]) {
            Ok(o) => {
                if !o.success { diag.arp_error = Some(o.combined.trim().lines().last().unwrap_or("").to_string()); }
                diag.arp_code = o.code;
                o.stdout
            }
            Err(e) => { diag.arp_error = Some(e.to_string()); String::new() }
        }
    };
    let found = parse_discovery(&output);
    let arp = found.arp.clone();
    diag.arp_sample = Some(arp.lines().take(2).collect::<Vec<_>>().join(" ⏎ ")).filter(|t| !t.is_empty());
    // Services Bonjour rangés par adresse IP
    let mut by_ip: HashMap<String, (Vec<String>, Option<String>, Option<String>)> = HashMap::new();
    for (host, services) in &found.announced {
        let Some(ip) = found.host_ips.get(host) else { continue };
        let entry = by_ip.entry(ip.clone()).or_default();
        for (service, instance) in services {
            let label = SERVICES.iter().find(|(t, _)| t == service).map(|(_, l)| l.to_string()).unwrap_or_default();
            if !entry.0.contains(&label) { entry.0.push(label); }
            // Le nom le plus parlant : celui de l'imprimante ou d'AirPlay plutôt que d'un service web
            if entry.1.is_none() || matches!(service.as_str(), "_ipp._tcp" | "_airplay._tcp" | "_googlecast._tcp" | "_hap._tcp") {
                entry.1 = Some(instance.clone());
            }
        }
        entry.2.get_or_insert_with(|| host.trim_end_matches('.').to_string());
    }
    diag.arp_lines = arp.lines().count();
    diag.netstat_lines = process::run("/usr/sbin/netstat", &["-rn", "-f", "inet"], &[]).map(|o| o.stdout.lines()
        .filter(|l| l.split_whitespace().nth(1).is_some_and(|g| g.matches(':').count() == 5)).count()).unwrap_or(0);
    let entries = parse_arp(&arp);
    if entries.is_empty() {
        if let Some(gw) = &gateway {
            diag.gateway_reachable = process::run("/sbin/ping", &["-c", "1", "-t", "2", gw], &[]).ok().map(|o| o.success);
        }
    }
    let oui = std::fs::read_to_string(oui_path()).map(|t| parse_oui(&t)).unwrap_or_default();
    let names: Vec<_> = entries.iter().map(|(ip, _, _)| { let ip = ip.clone(); std::thread::spawn(move || reverse_name(&ip)) }).collect();
    let mut list: Vec<Device> = entries.into_iter().zip(names).map(|((ip, mac, iface), name)| {
        let private = is_private_mac(&mac);
        let vendor = if private { None } else { oui.get(&mac.replace(':', "")[..6]).cloned() };
        let (services, bonjour_name, bonjour_host) = by_ip.remove(&ip).unwrap_or_default();
        // Nom : DNS du routeur, sinon nom Bonjour de l'adresse, sinon hôte qui annonce des services
        let name = name.join().ok().flatten().or_else(|| found.reverse.get(&ip).cloned()).or(bonjour_host);
        Device { is_gateway: gateway.as_deref() == Some(ip.as_str()), name, ip, mac, interface: iface, vendor, private_mac: private, services, bonjour_name }
    }).collect();
    list.sort_by_key(|d| d.ip.parse::<Ipv4Addr>().map(u32::from).unwrap_or(u32::MAX));
    Ok((list, diag))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wifi_is_parsed() {
        let json: Value = serde_json::from_str(r#"{"SPAirPortDataType":[{"spairport_airport_interfaces":[{"_name":"en0","spairport_wireless_country_code":"FR",
            "spairport_current_network_information":{"_name":"Maison","spairport_network_channel":"36 (5GHz, 80MHz)","spairport_network_phymode":"802.11ax",
            "spairport_network_rate":1200,"spairport_security_mode":"spairport_security_mode_wpa3_personal","spairport_signal_noise":"-55 dBm / -92 dBm","spairport_network_mcs":11}},
            {"_name":"awdl0"}]}]}"#).unwrap();
        let w = parse_wifi(&json).unwrap();
        assert_eq!((w.ssid.as_deref(), w.channel.as_deref(), w.band.as_deref(), w.width.as_deref()), (Some("Maison"), Some("36"), Some("5 GHz"), Some("80 MHz")));
        assert_eq!((w.signal, w.noise, w.tx_rate, w.security.as_deref()), (Some(-55), Some(-92), Some(1200.0), Some("WPA3 Personnel")));
        let redacted: Value = serde_json::from_str(r#"{"SPAirPortDataType":[{"spairport_airport_interfaces":[{"_name":"en0","spairport_current_network_information":{"_name":"<redacted>","spairport_network_channel":"6 (2GHz, 20MHz)"}}]}]}"#).unwrap();
        assert_eq!(parse_wifi(&redacted).unwrap().ssid, None);
    }

    #[test]
    fn bonjour() {
        let out = "? (192.168.1.27) at e0:bb:9e:48:fe:6a on en0 ifscope [ethernet]\n@@BONJOUR\n_ipp._tcp PTR EPSON\\032ET-2850\\032Series._ipp._tcp\nEPSON\\032ET-2850\\032Series._ipp._tcp SRV 0 0 631 EPSON48FE6A.local. ; Replace with unicast FQDN of target host\nSalon._airplay._tcp SRV 0 0 7000 Apple-TV.local. ; x\n@@HOSTS\nEPSON48FE6A.local. 192.168.1.27\n@@REVERSE\n192.168.1.30 MacBook-Air.local.\n";
        let d = parse_discovery(out);
        assert_eq!(parse_arp(&d.arp).len(), 1);
        assert_eq!(d.announced.get("EPSON48FE6A.local.").unwrap()[0], ("_ipp._tcp".to_string(), "EPSON ET-2850 Series".to_string()));
        assert_eq!(d.host_ips.get("EPSON48FE6A.local.").map(String::as_str), Some("192.168.1.27"));
        assert_eq!(d.reverse.get("192.168.1.30").map(String::as_str), Some("MacBook-Air.local"));
        assert_eq!(decode_instance("Salon\\.Cuisine._airplay._tcp", "_airplay._tcp"), "Salon.Cuisine");
        assert!(discovery_script().contains("_home-assistant._tcp") && discovery_script().contains("@@REVERSE"));
    }

    #[test]
    fn speed_and_lan() {
        let s = parse_speed(&serde_json::from_str(r#"{"dl_throughput":512000000,"ul_throughput":48000000,"responsiveness":1890.5,"base_rtt":12.3,"interface_name":"en0"}"#).unwrap(), 1);
        assert_eq!((s.download, s.responsiveness, s.interface.as_deref()), (Some(512000000.0), Some(1890.5), Some("en0")));
        let arp = "? (192.168.1.1) at 0:1b:2c:aa:bb:c on en0 ifscope [ethernet]\n? (192.168.1.50) at (incomplete) on en0 ifscope [ethernet]\n? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]\n? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]\n";
        assert_eq!(parse_arp(arp), vec![("192.168.1.1".to_string(), "00:1b:2c:aa:bb:0c".to_string(), "en0".to_string())]);
        assert!(is_private_mac("da:a1:19:00:00:01") && !is_private_mac("00:1b:2c:aa:bb:0c"));
        let oui = parse_oui("Registry,Assignment,Organization Name,Organization Address\nMA-L,001B2C,\"Apple, Inc.\",\"1 Infinite Loop\"\n");
        assert_eq!(oui.get("001b2c").map(String::as_str), Some("Apple, Inc."));
        assert_eq!(subnet_hosts("192.168.1.10".parse().unwrap(), "255.255.255.0".parse().unwrap()).len(), 253);
        assert!(subnet_hosts("10.0.0.1".parse().unwrap(), "255.0.0.0".parse().unwrap()).is_empty());
    }
}
