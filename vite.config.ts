import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { BRAND } from "./src/shared/brand";

/** Branding comes from src/shared/brand.ts: fills %BRAND_*% in index.html and emits the web manifest. */
function brand(): Plugin {
  return {
    name: "brand",
    transformIndexHtml: (html) =>
      html.replaceAll("%BRAND_NAME%", BRAND.name).replaceAll("%BRAND_TAGLINE%", BRAND.tagline).replaceAll("%BRAND_THEME%", BRAND.colors.theme),
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "manifest.webmanifest",
        source: JSON.stringify({
          name: BRAND.name,
          short_name: BRAND.shortName,
          description: BRAND.tagline,
          start_url: "/",
          scope: "/",
          display: "standalone",
          background_color: BRAND.colors.background,
          theme_color: BRAND.colors.theme,
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
            { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml" },
          ],
        }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), brand()],
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  server: { proxy: { "/api": { target: "http://localhost:8787", ws: true } } },
});
