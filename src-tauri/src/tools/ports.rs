//! Ports TCP en écoute (portage de PortScanner.swift), avec `lsof` et `ps`.
//!
//! Sans droits administrateur, `lsof` ne voit que les processus de l'utilisateur :
//! les services du système (lancés par root) n'apparaissent qu'avec l'option « système ».

use crate::sys::{privileged, process};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningPort {
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub user: Option<String>,
    /// « * » (toutes), « 127.0.0.1 », « [::1] »…
    pub addresses: Vec<String>,
    pub executable_path: Option<String>,
    pub command_line: Option<String>,
}

/// Sortie `lsof -F pcLn` : p1234 / cnode / Lyohan / f23 / n*:3000 / f24 / n[::1]:3000 / p…
pub fn parse_lsof(output: &str) -> Vec<ListeningPort> {
    let mut by_key: BTreeMap<(u16, u32), ListeningPort> = BTreeMap::new();
    let (mut pid, mut command, mut user) = (0u32, String::new(), None::<String>);
    for l in output.lines() {
        let Some(field) = l.chars().next() else { continue };
        let value = &l[field.len_utf8()..];
        match field {
            'p' => { pid = value.parse().unwrap_or(0); command.clear(); user = None; }
            'c' => command = value.to_string(),
            'L' => user = Some(value.to_string()),
            'n' => {
                let Some((address, port)) = value.rsplit_once(':') else { continue };
                let Ok(port) = port.parse::<u16>() else { continue };
                let entry = by_key.entry((port, pid)).or_insert_with(|| ListeningPort {
                    port, pid, process_name: command.clone(), user: user.clone(), addresses: Vec::new(),
                    executable_path: None, command_line: None,
                });
                if !entry.addresses.iter().any(|a| a == address) { entry.addresses.push(address.to_string()); }
            }
            _ => {}
        }
    }
    by_key.into_values().collect()
}

/// « 1234 /usr/bin/node server.js » → {1234: "/usr/bin/node server.js"}
pub fn parse_ps(output: &str) -> HashMap<u32, String> {
    output.lines().filter_map(|l| {
        let l = l.trim();
        let (pid, rest) = l.split_once(' ')?;
        Some((pid.parse().ok()?, rest.trim().to_string()))
    }).collect()
}

const SEPARATOR: &str = "__OCTOPUS_PS__";

pub fn scan(include_system: bool) -> Result<Vec<ListeningPort>, String> {
    let (mut ports, commands) = if include_system {
        // Une seule autorisation pour lsof et ps ; « true » car lsof renvoie 1 s'il ne trouve rien
        let out = privileged::run(&format!("/usr/sbin/lsof -nP -iTCP -sTCP:LISTEN -F pcLn; echo {SEPARATOR}; /bin/ps -ww -A -o pid=,args=; true"))?;
        let (lsof, ps) = out.split_once(SEPARATOR).unwrap_or((&out, ""));
        (parse_lsof(lsof), parse_ps(ps))
    } else {
        let out = process::run("/usr/sbin/lsof", &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcLn"], &[]).map_err(|e| e.to_string())?;
        let ports = parse_lsof(&out.stdout);
        let mut pids: Vec<String> = ports.iter().map(|p| p.pid.to_string()).collect();
        pids.sort();
        pids.dedup();
        let commands = if pids.is_empty() {
            HashMap::new()
        } else {
            let ps = process::run("/bin/ps", &["-ww", "-o", "pid=,args=", "-p", &pids.join(",")], &[]).map_err(|e| e.to_string())?;
            parse_ps(&ps.stdout)
        };
        (ports, commands)
    };
    for p in &mut ports {
        p.command_line = commands.get(&p.pid).cloned();
        p.executable_path = p.command_line.as_deref().filter(|c| c.starts_with('/')).and_then(|c| c.split(' ').next()).map(str::to_string);
    }
    Ok(ports)
}

/// Demande au processus de se fermer (TERM) ou le force (KILL). Processus d'un autre utilisateur :
/// droits administrateur. Le numéro est un entier : rien d'autre ne peut passer dans la commande.
pub fn stop(pid: u32, force: bool, other_user: bool) -> Result<(), String> {
    if pid <= 1 {
        return Err("Processus protégé.".into());
    }
    let signal = if force { "KILL" } else { "TERM" };
    if other_user {
        return privileged::run(&format!("/bin/kill -{signal} {pid}")).map(|_| ());
    }
    let out = process::run("/bin/kill", &[&format!("-{signal}"), &pid.to_string()], &[]).map_err(|e| e.to_string())?;
    if out.success { Ok(()) } else { Err(out.combined.trim().to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsof_output() {
        let out = "p501\ncnode\nLyohan\nf23\nn*:3000\nf24\nn[::1]:3000\np88\ncrapportd\nLyohan\nf5\nn127.0.0.1:49152\n";
        let ports = parse_lsof(out);
        assert_eq!(ports.len(), 2);
        let node = ports.iter().find(|p| p.port == 3000).unwrap();
        assert_eq!(node.addresses, vec!["*", "[::1]"]);
        assert_eq!(node.process_name, "node");
        assert_eq!(node.user.as_deref(), Some("yohan"));
        assert_eq!(ports[0].port, 3000, "triés par port");
    }

    #[test]
    fn ps_output() {
        let ps = parse_ps("  501 /usr/local/bin/node server.js --port 3000\n88 /usr/libexec/rapportd\n");
        assert_eq!(ps.get(&501).map(String::as_str), Some("/usr/local/bin/node server.js --port 3000"));
    }

    #[test]
    fn launchd_is_protected() {
        assert!(stop(1, false, false).is_err());
    }
}
