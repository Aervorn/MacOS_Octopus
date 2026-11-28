import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Port fixe attendu par src-tauri/tauri.conf.json (devUrl).
// Sortie dans build/web : dist/ sert déjà aux DMG de l'app Swift.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/Octopus/**", "**/tauri-poc/**"] } },
  build: { target: "safari17", outDir: "build/web", emptyOutDir: true },
});
