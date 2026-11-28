import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// Pas de StrictMode : en développement il monterait deux fois le terminal, donc deux processus.
createRoot(document.getElementById("root")!).render(<App />);
