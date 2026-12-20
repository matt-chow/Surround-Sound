# Surround Sound

Turn up to 10 phones, laptops and tablets into one synchronized speaker system. One device hosts; the others join by room code, QR code or link. No accounts, no app store, no cost: it runs entirely on Cloudflare's free plan.

- Production: https://surround-sound.mchowcl.workers.dev
- Staging: https://surround-sound-staging.mchowcl.workers.dev

The name, colors and app manifest all come from `src/shared/brand.ts` (the build fills `index.html` and emits `manifest.webmanifest` from it), so renaming is a one-file change.

## What it does

- **Rooms:** up to 10 devices including the host. Capacity, host-only controls and permissions are enforced by the server. Rooms close after 30 minutes idle. If the host drops, it has 60 seconds to come back before the next device becomes host. Hosting can also be handed over by hand, and the host can be controller-only, with no sound.
- **Media:**
  - YouTube, through the official IFrame player, kept visible.
  - Direct audio links: CORS is checked, and a site that blocks it falls back to a plain media element.
  - Local files shared device to device over WebRTC, in chunks with a SHA-256 check, up to 150 MB. File bytes never touch a server.
- **Sync:**
  - The server owns room state, and every device estimates the server clock.
  - Playback starts at a scheduled instant once every speaker reports ready.
  - Drift is measured continuously and corrected by a small rate change, or by a seek when it is large.
  - Each speaker has its own timing offset.
- **Audio:**
  - Routing modes: full mix, distributed stereo, and virtual surround.
  - Presets: mono, stereo, 2.1, 4.0, and a virtual 5.1-style layout.
  - Per-device gain, balance, 3-band EQ and bass management.
  - A calibration wizard: placement plan, test clicks, and an experimental microphone measurement. The measurement asks consent first, stays on the device and uploads nothing.
- **Screens:** the host sees the transport, queue, invite and settings. A listener sees what is playing and one panel for their own speaker: volume and mute up front, with channel, offset, tone and permissions under "More settings". Only the host controls playback: taps on the YouTube video are blocked, and a video paused from a lock screen or media key resumes. An opt-in toggle lets the host adjust a listener's speaker. The app installs as a PWA.

## Honest limits

- **Precision.** The "In step" lamp reports *measured playback drift* against the shared clock. That number is separate from *acoustic* latency: speaker hardware, Bluetooth, and the distance sound travels. The app never claims acoustic precision it hasn't measured.
  - Physical mode aims for under 10 ms of drift. Its correction deadband is 2 ms for decoded audio and 12 ms for media elements.
  - Remote mode aims for under 250 ms.
  - Whether a given device pair actually reaches under 10 ms *acoustically* depends on hardware. Use the offset knob or the microphone calibration to close that gap.
- **YouTube:** no DSP, channel routing or tight sync. YouTube's player is a black box that can only be seeked, so drift tolerance is 80 ms in physical mode and 200 ms in remote mode. Ads play per device and can't be skipped or aligned.
- **Surround is upmixed.** A stereo source spread over 5.1 roles is *derived*, not discrete. The UI says so. Only a file that really has 6 channels gets discrete channels.
- **Peer-to-peer without TURN.** No relay server is used, because paid TURN is out of scope. Two devices behind strict or symmetric NATs (some corporate, campus and mobile carrier networks) can't connect directly. The listener is then told the file couldn't reach them. Same-Wi-Fi rooms, the main use case, work.
- **Autoplay.** Browsers require one tap per device before sound. Listeners see a large "Tap to start sound" button.
- **iOS Safari** limits Web Audio in the background and when the screen is locked. Keep the screen on.

## Free-plan quotas (Cloudflare Workers Free)

| Resource | Free allowance | How the app uses it |
|---|---|---|
| Worker requests | 100,000 / day | Room create/join/info calls. Static assets are served free and don't count. |
| Durable Object requests | 100,000 / day | Each WebSocket message *to* a room counts (Cloudflare bills them at 20:1; its docs don't say if that holds on Free). While something plays or the host has Calibrate or Diagnostics open, each device sends a clock ping every 10 s: a full 10-device room sends about 3,600 an hour, so at least 27 room-hours a day at 1:1. Diagnostics adds a status report every 5 s per speaker. Idle, each device sends only a 30 s keepalive that the room answers by auto-response; whether Cloudflare counts those as requests is undocumented. |
| Durable Object duration | 13,000 GB-s / day | WebSocket hibernation is used: a room isn't billed while it waits between messages. |
| SQLite storage | 5 GB | A few KB per room; deleted when the room expires. |

When a quota runs out, the Worker returns `over_quota` and the app shows "The free service limit for today was reached. Try again later." No paid resources are configured, and none can be reached from this config.

## Setup

```sh
npm install
npx playwright install chromium   # browser tests only
npx wrangler login                # deploys only
```

| Task | Command |
|---|---|
| Local Worker + app | `npm run worker:dev` → http://localhost:8787 |
| Unit tests (43) | `npm test` |
| Integration: 10 simulated devices over real WebSockets | `npm run test:integration` (set `BASE=<url>` to target a deploy) |
| Browser tests: 10-device room, P2P file in step, listener permissions | `npm run test:e2e` (starts its own server unless `BASE` is set) |
| Deploy staging | `npm run deploy:staging` |
| Deploy production | `npm run deploy:production` |

## Manual multi-device test

These steps need real hardware, which the automated tests can't provide.

1. Host: open the production URL on a laptop, choose **Create room**, and leave "This device plays audio" on.
2. Listeners: on two phones on the same Wi-Fi, scan the QR code and enter a name. Tap **Tap to start sound** on each.
3. Host: add a direct MP3 link, or pick a local audio file with **File**, then press **Play**.
   - **Check:** every speaker's lamp shows "In step" within about 5 s.
   - **Check:** **Tune → Diagnostics** lists each device's drift and round-trip time.
4. Stand between two devices. A slap-back echo means an acoustic offset that the drift number doesn't include. Run **Tune → Listen**, then turn the late device's **Timing offset** knob (under **More settings**) until the clicks fuse.
5. Optional: **Tune → Measure**, with the microphone, holding the host at the listening spot.
6. Set Room → layout to **Stereo** and confirm each phone's channel. Speech panned hard left should come only from the L device.
7. Turn the host's Wi-Fi off for over 60 s. A listener should become host. Turn it back on and confirm the old host rejoins as a listener.
8. Join an 11th device and confirm it's refused with "This room already has 10 devices."
9. Add a YouTube link and confirm the video stays visible on every device. EQ is marked unavailable.

## Verified and not verified

- **Verified automatically, locally and on staging; integration also on production:**
  - capacity and the 11th device turned away;
  - host-only controls;
  - the permission gate;
  - a synchronized scheduled start, with every device given the same anchor;
  - clock pings;
  - host transfer, reconnect with the same token, and kick;
  - P2P file transfer between two browsers, with both showing "In step" and counters within 1 s;
  - listener volume and channel controls.
- **Not verified:**
  - acoustic alignment on real speakers;
  - Bluetooth latency;
  - iOS Safari and Android Chrome on physical phones;
  - P2P across different networks or NATs;
  - the microphone calibration with real rooms;
  - long sessions near the free quota.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works, and [DESIGN.md](DESIGN.md) for the visual system.
