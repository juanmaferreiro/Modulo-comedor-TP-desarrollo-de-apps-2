import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173
  },
  // En Railway se sirve con `vite preview` bajo un dominio *.up.railway.app.
  preview: {
    allowedHosts: true
  }
});
