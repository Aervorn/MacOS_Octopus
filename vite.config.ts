import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Port fixe attendu par src-tauri/tauri.conf.json (devUrl).
// Sortie dans build/web : dist/ sert déjà aux DMG de l'app Swift.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/Octopus/**", "**/tauri-poc/**"] } },
  // App de bureau : le code est lu depuis le disque, l'alerte de Vite à 500 Ko (pensée pour le web) ne sert pas
  build: { target: "safari17", outDir: "build/web", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
