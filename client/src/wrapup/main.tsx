import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initTheme } from "../common/theme";
import { App } from "./App";
import "../common/theme.css";
import "./wrapup.css";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
