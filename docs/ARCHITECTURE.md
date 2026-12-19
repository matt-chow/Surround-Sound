# Architecture

```
 browser (host / listener PWA)                    Cloudflare (free plan)
 ┌───────────────────────────────┐   HTTPS   ┌──────────────────────────────┐
 │ React UI  (src/client/ui)     │──────────▶│ Worker  (src/worker/index.ts)│
 │ RoomClient (src/client/room)  │  /api/*   │  create / join / info        │
 │  ├ Connection + Clock  (net)  │           │  static assets (dist/)       │
 │  ├ SyncPlayer          (sync) │    WS     ├──────────────────────────────┤
 │  ├ Media adapters     (media) │◀─────────▶│ Room Durable Object (SQLite) │
 │  └ AudioEngine        (audio) │           │  src/worker/room.ts          │
 └──────────────┬────────────────┘           │  pure logic: shared/room-core│
                │ WebRTC data channel        └──────────────────────────────┘
                ▼ (local files only, signalled through the room)
          other listeners
```

## Pieces

| Path | Role |
|---|---|
| `src/shared/protocol.ts` | Every message type, limits (`MAX_DEVICES`, `IDLE_MS`, `HOST_GRACE_MS`, `MAX_P2P_BYTES`) and validators. Both sides import it. |
| `src/shared/room-core.ts` | Pure room state machine: join, capacity, permissions, queue, playback and readiness, host grace and transfer, idle expiry. Unit-tested without a Worker. |
| `src/shared/brand.ts` | Name and colors; the only place to rename the app. |
| `src/worker/index.ts` | Routes `/api/*` and maps platform quota errors to a friendly `over_quota`. |
| `src/worker/room.ts` | One Durable Object per room code. Uses WebSocket hibernation, persists state to SQLite storage, and uses an alarm for host grace and the 30-minute idle expiry (then `deleteAll`). |
| `src/client/net/` | Reconnecting WebSocket with token auth, and the clock estimator (NTP-style pings, min-RTT filtering). Pings run only while something plays or the host calibrates or reads diagnostics; idle sockets send a keepalive the Durable Object auto-answers. |
| `src/client/sync/` | `SyncPlayer`: turns the server's `{itemId, position, anchor}` into local playback. `drift.ts` holds the per-engine and per-mode correction policy. |
| `src/client/media/` | Adapters behind one interface: `buffer` (decoded Web Audio, tightest), `element` (media element for CORS-blocked links), `youtube` (IFrame API), `p2p` (WebRTC chunked file transfer with SHA-256). |
| `src/client/audio/` | `AudioEngine` graph: per-role mix matrix (`graph.ts`), EQ, balance, bass management, test tones, microphone calibration (`calibration.ts`). |

## Trust and permissions

- Creating or joining returns a random 256-bit token. The room stores only its SHA-256 hash.
- A WebSocket must send `hello` with a valid token, or it is closed with code 4401.
- All authority is checked server-side in `room-core`:
  - host-only actions (play, queue, settings, transfer, kick);
  - capacity of 10;
  - remote speaker edits, which require the target device's `allowRemote`.
- Any message is validated against `protocol.ts` before it is applied.

## Synchronized start

1. The host sends `play`. The room enters `preparing` with a new `epoch`.
2. Each output device loads the item and replies `ready` (or `failed` with a reason).
3. Once every connected output device is ready (or a timeout passes), the room sets `anchor = now + lead` and `status = playing`, then broadcasts.
4. Each device converts `anchor` from server time to its own clock, and from that to `AudioContext` time. It starts at exactly that instant, with its manual offset applied.
5. Every 250 ms each device compares where it is with where it should be. That difference is **measured drift**:
   - small drift is corrected by nudging the playback rate (up to 0.3% for decoded audio);
   - large drift is corrected with a seek.
   - Status goes to the host's Diagnostics every 5 s, only while the host has that tab open.

Acoustic latency (`outputLatency`, Bluetooth, the speed of sound) is shown separately as an *estimate* and is never folded into the "In step" lamp.

## Late joins and failures

- A device that joins mid-song computes the current position from the anchor and starts there.
- A device that can't play the item reports `failed`. The host sees who and why, and the room does not wait for it.
- If the host disconnects, a 60-second grace starts. After it, the earliest-joined device that is still connected becomes host.
