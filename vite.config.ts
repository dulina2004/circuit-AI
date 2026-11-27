import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "frontend",
  plugins: [tailwindcss()],
  build: { outDir: "../dist/frontend", emptyOutDir: true },
});
