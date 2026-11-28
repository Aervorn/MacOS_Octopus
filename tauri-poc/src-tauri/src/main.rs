// Pas de fenêtre de console supplémentaire sous Windows en release (sans effet sur macOS)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    octopus_poc_lib::run()
}
