import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/global.css";
import { applyShapesClass } from "./theme/factions";
import { applyEffectsClass } from "./ui/Atmosphere";

applyEffectsClass();
applyShapesClass();

const root = document.getElementById("root");
if (!root) throw new Error("root element missing");

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
