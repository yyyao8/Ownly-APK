import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: "client",
  plugins: [
    tailwindcss(),
    {
      name: "ownly-probe-entry",
      transformIndexHtml: {
        order: "pre",
        handler: html => process.env.OWNLY_PROBE === "AB"
          ? html.replace("./src/main.tsx", "./src/probeEntry.tsx") : process.env.OWNLY_PROBE === "BRIDGE"
          ? html.replace("./src/main.tsx", "./src/bridgeEntry.tsx") : html,
      },
    },
  ],
  build: { outDir: "dist", emptyOutDir: true },
});
