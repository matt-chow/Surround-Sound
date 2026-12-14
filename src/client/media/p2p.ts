/**
 * Local files shared device-to-device over WebRTC data channels. The room's WebSocket only carries
 * signaling; file bytes never touch a server. Only free public STUN servers are used (no TURN relay),
 * so some networks cannot connect: failures are explained in plain words.
 */
import { MAX_P2P_BYTES } from "../../shared/protocol";

const ICE: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }, { urls: "stun:stun.l.google.com:19302" }];
export const CHUNK = 64 * 1024;
const HIGH_WATER = 1024 * 1024;
const CONNECT_MS = 20_000;
const IDLE_MS = 30_000;

type Signal =
  | { k: "req"; sha: string; rid: string }
  | { k: "sdp"; rid: string; sdp: RTCSessionDescriptionInit }
  | { k: "ice"; rid: string; c: RTCIceCandidateInit }
  | { k: "err"; rid: string; msg: string };

export async function sha256(blob: Blob): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Whether this device can hold a file of `size` bytes in memory. deviceMemory is in GB where supported. */
export function fitsInMemory(size: number): string | null {
  if (size > MAX_P2P_BYTES) return `Files over ${MAX_P2P_BYTES / 1024 / 1024} MB can't be shared.`;
  const gb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (gb && size > gb * 1024 ** 3 * 0.08) return "This file is too large for this device's memory.";
  return null;
}

export const explain = {
  noRtc: "This browser doesn't support direct device-to-device transfer (WebRTC).",
  connect:
    "Couldn't open a direct connection to the device sharing this file. Some networks (mobile data, guest or office Wi-Fi, strict firewalls) block direct connections, and this app doesn't use paid relay servers. Put both devices on the same home Wi-Fi, or share a link instead.",
  gone: "The device sharing this file left the room or reloaded, so the file is no longer available.",
  integrity: "The file arrived damaged (checksum mismatch). Try again.",
  stalled: "The transfer stopped making progress.",
};

export interface Transfer {
  received: number;
  size: number;
}

export class FileShare {
  /** Files this device offers, by SHA-256. */
  private offered = new Map<string, File>();
  /** Files received this session, by SHA-256. */
  private cache = new Map<string, Blob>();
  private pending = new Map<string, Promise<Blob>>();
  private peers = new Map<string, RTCPeerConnection>();
  private handlers = new Map<string, (s: Signal) => void>();
  readonly transfers = new Map<string, Transfer>();

  constructor(
    private signal: (to: string, data: Signal) => void,
    private onProgress: () => void,
  ) {}

  /** Offer a local file; returns its hash for the queue item. */
  async offer(file: File): Promise<string> {
    const why = fitsInMemory(file.size);
    if (why) throw new Error(why);
    const sha = await sha256(file);
    this.offered.set(sha, file);
    return sha;
  }

  has(sha: string) {
    return this.offered.has(sha) || this.cache.has(sha);
  }

  local(sha: string): Blob | undefined {
    return this.offered.get(sha) ?? this.cache.get(sha);
  }

  /** Fetch a file from its owner (deduplicated, cached for the session). */
  get(owner: string, sha: string, size: number): Promise<Blob> {
    const have = this.local(sha);
    if (have) return Promise.resolve(have);
    let p = this.pending.get(sha);
    if (!p) {
      p = this.receive(owner, sha, size).finally(() => {
        this.pending.delete(sha);
        this.transfers.delete(sha);
        this.onProgress();
      });
      this.pending.set(sha, p);
    }
    return p;
  }

  /** Route an incoming signaling message. */
  handle(from: string, data: unknown) {
    const s = data as Signal;
    if (!s || typeof s !== "object" || typeof (s as { rid?: unknown }).rid !== "string") return;
    if (s.k === "req") void this.serve(from, s);
    else this.handlers.get(s.rid)?.(s);
  }

  close() {
    this.peers.forEach((pc) => pc.close());
    this.peers.clear();
  }

  // ---------- receiver ----------

  private receive(owner: string, sha: string, size: number): Promise<Blob> {
    if (typeof RTCPeerConnection === "undefined") return Promise.reject(new Error(explain.noRtc));
    const why = fitsInMemory(size);
    if (why) return Promise.reject(new Error(why));
    const rid = crypto.randomUUID();
    const pc = new RTCPeerConnection({ iceServers: ICE });
    this.peers.set(rid, pc);
    const parts: ArrayBuffer[] = [];
    let received = 0;
    this.transfers.set(sha, { received: 0, size });

    return new Promise<Blob>((resolve, reject) => {
      let idle = window.setTimeout(() => fail(explain.connect), CONNECT_MS);
      const bump = () => {
        clearTimeout(idle);
        idle = window.setTimeout(() => fail(explain.stalled), IDLE_MS);
      };
      const cleanup = () => {
        clearTimeout(idle);
        this.handlers.delete(rid);
        this.peers.delete(rid);
        pc.close();
      };
      const fail = (msg: string) => {
        cleanup();
        reject(new Error(msg));
      };

      pc.onicecandidate = (e) => e.candidate && this.signal(owner, { k: "ice", rid, c: e.candidate.toJSON() });
      pc.onconnectionstatechange = () => pc.connectionState === "failed" && fail(explain.connect);
      pc.ondatachannel = (e) => {
        const ch = e.channel;
        ch.binaryType = "arraybuffer";
        ch.onmessage = async (m) => {
          bump();
          if (typeof m.data !== "string") {
            parts.push(m.data as ArrayBuffer);
            received += (m.data as ArrayBuffer).byteLength;
            if (received > size) return fail(explain.integrity);
            this.transfers.set(sha, { received, size });
            this.onProgress();
            return;
          }
          if (m.data !== "end") return;
          cleanup();
          const blob = new Blob(parts);
          parts.length = 0;
          if (blob.size !== size || (await sha256(blob)) !== sha) return reject(new Error(explain.integrity));
          this.cache.set(sha, blob);
          resolve(blob);
        };
      };
      this.handlers.set(rid, async (s) => {
        try {
          if (s.k === "err") return fail(s.msg);
          if (s.k === "sdp") {
            await pc.setRemoteDescription(s.sdp);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            this.signal(owner, { k: "sdp", rid, sdp: answer });
          }
          if (s.k === "ice") await pc.addIceCandidate(s.c).catch(() => {});
        } catch {
          fail(explain.connect);
        }
      });
      this.signal(owner, { k: "req", sha, rid });
    });
  }

  // ---------- owner ----------

  private async serve(to: string, req: Extract<Signal, { k: "req" }>) {
    const file = this.local(req.sha);
    if (!file) return this.signal(to, { k: "err", rid: req.rid, msg: explain.gone });
    const pc = new RTCPeerConnection({ iceServers: ICE });
    this.peers.set(req.rid, pc);
    const done = () => {
      this.handlers.delete(req.rid);
      this.peers.delete(req.rid);
      pc.close();
    };
    setTimeout(() => pc.connectionState !== "connected" && done(), CONNECT_MS + 5000);
    pc.onicecandidate = (e) => e.candidate && this.signal(to, { k: "ice", rid: req.rid, c: e.candidate.toJSON() });
    this.handlers.set(req.rid, (s) => {
      if (s.k === "sdp") void pc.setRemoteDescription(s.sdp).catch(done);
      if (s.k === "ice") void pc.addIceCandidate(s.c).catch(() => {});
    });
    const ch = pc.createDataChannel("file", { ordered: true });
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = HIGH_WATER / 2;
    ch.onopen = async () => {
      try {
        for (let off = 0; off < file.size; off += CHUNK) {
          if (ch.bufferedAmount > HIGH_WATER) await new Promise((r) => (ch.onbufferedamountlow = r));
          if (ch.readyState !== "open") return done();
          ch.send(await file.slice(off, off + CHUNK).arrayBuffer());
        }
        ch.send("end");
        // Let the last chunks drain before closing.
        const wait = () => (ch.bufferedAmount === 0 || ch.readyState !== "open" ? setTimeout(done, 1000) : setTimeout(wait, 100));
        wait();
      } catch {
        done();
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.signal(to, { k: "sdp", rid: req.rid, sdp: offer });
  }
}
