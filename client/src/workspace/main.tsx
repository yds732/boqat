import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./workspace.css";
import "../common/theme.css";
import { initTheme } from "../common/theme";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
