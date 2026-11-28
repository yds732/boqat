import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Two pages from one build: phone.html (players) and screen.html (big screen).
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        phone: fileURLToPath(new URL("./phone.html", import.meta.url)),
        screen: fileURLToPath(new URL("./screen.html", import.meta.url)),
        workspace: fileURLToPath(new URL("./workspace.html", import.meta.url)),
        wrapup: fileURLToPath(new URL("./wrapup.html", import.meta.url)),
        map: fileURLToPath(new URL("./map.html", import.meta.url)),
      },
    },
  },
});
