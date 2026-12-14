import { defineConfig } from "@playwright/test";

// Local: builds and serves through `wrangler dev`. Deployed: BASE=https://... npm run test:e2e
const BASE = process.env.BASE ?? "http://localhost:8787";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: BASE,
    launchOptions: {
      args: [
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        // Plain host ICE candidates so two contexts in one browser can connect without mDNS.
        "--disable-features=WebRtcHideLocalIpsWithMdns",
      ],
    },
  },
  webServer: process.env.BASE
    ? undefined
    : { command: "npm run build && npx wrangler dev --port 8787", url: "http://localhost:8787", reuseExistingServer: true, timeout: 180_000 },
});
