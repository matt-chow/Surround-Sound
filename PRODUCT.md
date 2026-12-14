# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Friends or a household in one room who want several phones, laptops and tablets to play the same audio as one speaker system (primary). A second, smaller group listens together from different places (remote mode). One person hosts and controls; everyone else is a listener who mostly sets their own volume and channel. *(Inferred from the brief: sessions are short, casual and set up on the spot, often on phones.)*

## Product Purpose
Turn up to 10 ordinary devices into one synchronized speaker system with no accounts and no install: create a room, others join by code, QR or link, and playback starts together on a shared clock. Success means everyone hears the same moment, and when that isn't achievable the app says so plainly instead of pretending.

## Positioning
Physical-room sync with honest numbers: measured drift is shown separately from estimated acoustic latency, upmixed stereo is never called discrete surround, and nothing claims precision that wasn't verified. It runs on free infrastructure only, and media never touches a server (local files go device to device).

## Operating Context
A living room or kitchen. Phones are propped on shelves as speakers, and the host holds a phone or laptop as the controller (which may itself play no audio). Phones may sleep, be on Bluetooth, or sit on poor Wi-Fi. Sources: YouTube (official player, kept visible), direct audio/video links, and local files.

## Capabilities and Constraints
- Rooms: no accounts, at most 10 devices including the host, expire after 30 minutes idle. Host has 60 s to reconnect before ownership moves. Ownership can be transferred.
- Host: transport, queue (reorder, remove, repeat, shuffle), modes, settings, calibration. Can be controller-only.
- Listener: own volume, mute, channel, timing offset. Can allow the host to adjust these remotely.
- Audio: full mix, distributed stereo, virtual surround (mono, stereo, 2.1, 4.0, virtual 5.1-style), EQ, balance, bass management. YouTube cannot be processed, so DSP is disabled for it.
- Calibration: test tones, manual ms offsets, placement plan, experimental mic measurement (local only, explicit consent, nothing kept).
- $0: Cloudflare Free only. No paid TURN, so some networks cannot transfer local files.

## Brand Commitments
Name "Surround Sound", kept centralized in `src/shared/brand.ts` so it can be renamed. The look is pinned by the brief: warm, minimal, modern-retro Hi-Fi with cream, walnut, charcoal and amber indicators, tactile knobs, subtle meters and restrained animation. Not a generic dashboard.

## Evidence on Hand
No testimonials, user counts or measured latency benchmarks exist. Do not invent any.

## Product Principles
1. Honest over impressive: show what was measured, label what was estimated.
2. One tap to sound: joining and starting audio must work for a guest who has never seen the app.
3. The host runs the room; listeners own their own speaker.
4. Degrade plainly: every failure (autoplay, CORS, P2P, quota) gets a sentence a non-technical person understands.

## Accessibility & Inclusion
Every control is operable by keyboard and screen reader, including knobs (slider semantics). Status is never shown by colour alone. Reduced motion is respected. *(Inferred: no specific standard was named; WCAG 2.2 AA is the working target.)*
