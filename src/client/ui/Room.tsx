import { useEffect, useRef, useState } from "react";
import type { RoomView } from "../../shared/protocol";
import type { RoomClient, Snapshot } from "../room";
import { localNow } from "../sync/clock";
import { policyFor } from "../sync/drift";
import { Brand } from "./App";
import { Calibrate } from "./calibrate";
import { fmtTime, Icon, Lamp, Meter, type LampTone } from "./controls";
import { Devices, Diagnostics, Queue, Share, SoundSetup } from "./host";
import { SpeakerPanel } from "./speaker";

/** Current position of the room's item, ticking locally between server updates. */
export function usePosition(client: RoomClient, room?: RoomView) {
  const [pos, setPos] = useState(0);
  useEffect(() => {
    if (!room) return;
    const pb = room.playback;
    const calc = () => (pb.status === "playing" ? pb.position + Math.max(0, client.conn.clock.serverNow(localNow()) - pb.anchor) / 1000 : pb.position);
    setPos(calc());
    if (pb.status !== "playing") return;
    const t = window.setInterval(() => setPos(calc()), 250);
    return () => clearInterval(t);
  }, [client, room?.playback]);
  return pos;
}

export function syncLamp(snap: Snapshot): { tone: LampTone; text: string } {
  const p = snap.player;
  if (snap.conn === "reconnecting" || snap.conn === "connecting") return { tone: "warn", text: snap.conn === "connecting" ? "Connecting" : "Reconnecting" };
  if (!snap.me?.output) return { tone: "off", text: "Remote only" };
  if (p.phase === "error") return { tone: "bad", text: "Can't play" };
  if (p.phase === "blocked") return { tone: "bad", text: "Tap to allow sound" };
  if (p.phase === "buffering" || p.phase === "loading") return { tone: "warn", text: p.phase === "loading" ? "Loading" : "Buffering" };
  if (p.phase === "playing") {
    if (p.driftMs === null) return { tone: "warn", text: "Locking" };
    const mode = snap.room?.settings.mode ?? "physical";
    // Never stricter than what the engine is corrected to: YouTube can only be held within 80/200 ms.
    const tight = Math.max(mode === "physical" ? 15 : 120, p.engine ? policyFor(p.engine, mode).deadbandMs : 0);
    return Math.abs(p.driftMs) <= tight ? { tone: "ok", text: "In step" } : { tone: "warn", text: "Correcting" };
  }
  if (p.phase === "ready") return { tone: "ok", text: "Ready" };
  return { tone: "off", text: p.phase === "paused" ? "Paused" : "Idle" };
}

export function RoomScreen({ client, snap, onLeave }: { client: RoomClient; snap: Snapshot; onLeave: () => void }) {
  const { room, me, isHost } = snap;
  const [picked, setTab] = useState<"speaker" | "sound" | "tune" | null>(null);
  const fallback = me?.output ? "speaker" : "sound";
  const tab = picked === "speaker" && !me?.output ? fallback : (picked ?? fallback);
  const announce = useRef<HTMLDivElement>(null);

  // Errors from the server and host changes are announced politely.
  useEffect(() => {
    if (snap.notice && announce.current) announce.current.textContent = snap.notice.text;
  }, [snap.notice]);

  if (!room || !me) {
    return (
      <main className="landing">
        <header className="landing-head">
          <Brand />
        </header>
        <p className="muted center" role="status">
          {snap.conn === "reconnecting" ? "Reconnecting to the room…" : "Connecting to the room…"}
        </p>
      </main>
    );
  }

  const host = room.devices.find((d) => d.id === room.hostId);
  const graceLeft = room.hostGraceUntil ? Math.max(0, Math.round((room.hostGraceUntil - client.conn.clock.serverNow(localNow())) / 1000)) : 0;

  return (
    <div className="room" data-role={isHost ? "host" : "listener"}>
      <Deck client={client} snap={snap} />
      <div className="sr-only" aria-live="polite" ref={announce} />
      {snap.notice && Date.now() - snap.notice.at < 8000 && (
        <p className="banner" role="alert">
          {snap.notice.text}
        </p>
      )}
      {room.hostGraceUntil && !isHost && (
        <p className="banner banner-quiet" role="status">
          {host?.name ?? "The host"} dropped off. If they're not back in <span className="num">{graceLeft}</span> s, the next device takes over as host.
        </p>
      )}

      {me.output && !snap.audioReady && <StartSound client={client} />}

      <main className="room-grid">
        <section className="jcard tape" aria-label="Now playing and queue">
          <div className="jcard-spine">
            <span className="num" aria-label={`Room code ${room.code}`}>
              {room.code}
            </span>
          </div>
          <div className="jcard-body">
            <NowPlaying snap={snap} />
            <Queue client={client} snap={snap} />
          </div>
        </section>

        <aside className="side">
          {isHost ? <Share code={room.code} /> : null}
          <Devices client={client} snap={snap} />
          <button className="btn btn-quiet leave" onClick={onLeave}>
            <Icon name="leave" /> Leave room
          </button>
        </aside>

        {!isHost ? (
          // Listeners get one panel: their speaker, with room permissions folded into "More settings".
          <section className="panel desk" aria-label="Your speaker">
            {me.output ? (
              <SpeakerPanel client={client} snap={snap}>
                <SoundSetup client={client} snap={snap} />
              </SpeakerPanel>
            ) : (
              <SoundSetup client={client} snap={snap} />
            )}
          </section>
        ) : (
        <section className="panel desk" aria-label="Settings">
          <div className="tabs" role="tablist" aria-label="Settings sections">
            {(
              [
                me.output && ["speaker", "This device"],
                ["sound", "Room"],
                ["tune", "Tune"],
              ].filter(Boolean) as [typeof tab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls={`pane-${k}`} className="tab" onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`pane-${tab}`} aria-labelledby={`tab-${tab}`} className="tabpanel">
            {tab === "speaker" && me.output && <SpeakerPanel client={client} snap={snap} />}
            {tab === "sound" && <SoundSetup client={client} snap={snap} />}
            {tab === "tune" && (
              <>
                <Calibrate client={client} snap={snap} />
                <details className="more">
                  <summary>Diagnostics</summary>
                  <Diagnostics client={client} snap={snap} />
                </details>
              </>
            )}
          </div>
        </section>
        )}
      </main>
    </div>
  );
}

function StartSound({ client }: { client: RoomClient }) {
  return (
    <div className="start-sound">
      <button className="btn btn-primary start-btn" onClick={() => void client.unlock()}>
        <Icon name="speaker" size={28} />
        Tap to start sound
      </button>
      <p className="muted small">Browsers only play sound after a tap. This device will then follow the room.</p>
    </div>
  );
}

function Deck({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const pb = room.playback;
  const item = room.queue.find((q) => q.id === pb.itemId);
  const pos = usePosition(client, room);
  const lamp = syncLamp(snap);
  const playing = pb.status === "playing" || pb.status === "preparing";
  const dur = item?.durationSec;
  const [scrub, setScrub] = useState<number | null>(null);
  const send = client.send.bind(client);

  return (
    <header className="deck">
      <div className="deck-cheek" aria-hidden="true" />
      <div className="deck-panel">
        <div className="deck-brand">
          <Brand />
        </div>
        {snap.isHost && (
          <div className="transport" role="group" aria-label="Transport">
            <button className="tbtn" aria-label="Previous" onClick={() => send({ t: "prev" })} disabled={!room.queue.length}>
              <Icon name="prev" />
            </button>
            <button className="tbtn tbtn-main" aria-label={playing ? "Pause" : "Play"} onClick={() => send(playing ? { t: "pause" } : { t: "play" })} disabled={!room.queue.length}>
              <Icon name={playing ? "pause" : "play"} size={24} />
            </button>
            <button className="tbtn" aria-label="Next" onClick={() => send({ t: "next" })} disabled={!room.queue.length}>
              <Icon name="next" />
            </button>
            <button className="tbtn" aria-label="Stop" onClick={() => send({ t: "stop" })} disabled={pb.status === "stopped"}>
              <Icon name="stop" />
            </button>
          </div>
        )}
        <div className="counter-wrap">
          <div className="counter num" aria-label="Position">
            <span>{fmtTime(scrub ?? pos)}</span>
            <span className="counter-sep">/</span>
            <span className="counter-dur">{fmtTime(dur)}</span>
          </div>
          {snap.isHost && dur ? (
            <input
              type="range"
              className="seek"
              aria-label="Seek"
              min={0}
              max={dur}
              step={1}
              value={scrub ?? Math.min(pos, dur)}
              onChange={(e) => setScrub(Number(e.target.value))}
              onPointerUp={() => {
                if (scrub !== null) send({ t: "seek", position: scrub });
                setScrub(null);
              }}
              onKeyUp={(e) => {
                if (scrub !== null && e.key !== "Tab") send({ t: "seek", position: scrub });
                setScrub(null);
              }}
            />
          ) : (
            <div className="seek-bar" aria-hidden="true">
              <span style={{ width: dur ? `${Math.min(100, (pos / dur) * 100)}%` : 0 }} />
            </div>
          )}
        </div>
        <div className="deck-status">
          <Lamp tone={lamp.tone}>{lamp.text}</Lamp>
          {snap.me?.output && <Meter analyser={client.audio.analyser} active={snap.player.phase === "playing" && snap.player.dsp} />}
        </div>
      </div>
      <div className="deck-cheek" aria-hidden="true" />
    </header>
  );
}

function NowPlaying({ snap }: { snap: Snapshot }) {
  const room = snap.room!;
  const pb = room.playback;
  const item = room.queue.find((q) => q.id === pb.itemId);
  const p = snap.player;
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    if (p.view && p.view.parentElement !== el) el.replaceChildren(p.view);
    if (!p.view) el.replaceChildren();
  }, [p.view]);

  const failed = Object.entries(pb.failed);
  const waiting = pb.status === "preparing" ? room.devices.filter((d) => d.output && d.connected && !pb.ready.includes(d.id) && !pb.failed[d.id]) : [];
  return (
    <div className="now">
      <h2 className="now-title">{item ? item.title : !snap.isHost ? "Waiting for the host to press play" : room.queue.length ? "Press play to start the tape" : "Nothing queued yet"}</h2>
      {item && (
        <p className="now-meta muted small">
          {item.media.kind === "youtube" ? "YouTube" : item.media.kind === "p2p" ? "Shared file" : "Link"}
          {p.engine && ` · ${p.engine === "buffer" ? "decoded audio" : p.engine === "element" ? "media element" : "YouTube player"}`}
          {p.engine && !p.dsp && " · channels, EQ and balance off for this source"}
        </p>
      )}
      <div ref={slot} className="media-slot" data-has={p.view ? "yes" : undefined} />
      {p.transfer && (
        <div className="transfer" role="status">
          <span>Receiving file</span>
          <progress max={p.transfer.size} value={p.transfer.received} />
          <span className="num">{Math.round((p.transfer.received / p.transfer.size) * 100)}%</span>
        </div>
      )}
      {p.error && (
        <p className="error" role="alert">
          {p.error}
        </p>
      )}
      {pb.status === "preparing" && (
        <p className="muted small" role="status">
          Getting every speaker ready{waiting.length ? `: waiting for ${waiting.map((d) => d.name).join(", ")}` : "…"}
        </p>
      )}
      {snap.isHost && failed.length > 0 && (
        <ul className="fail-list small">
          {failed.map(([id, why]) => (
            <li key={id}>
              <strong>{room.devices.find((d) => d.id === id)?.name ?? "A device"}</strong> can't play this: {why}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
