import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { LAYOUT_ROLES, ROLES, youtubeId, type ChannelChoice, type Device, type Layout, type Role } from "../../shared/protocol";
import { probeUrl } from "../media/factory";
import type { RoomClient, Snapshot } from "../room";
import { fmtMs, fmtTime, Icon, Lamp, Segmented, Toggle } from "./controls";

export const ROLE_NAME: Record<Role, string> = { full: "Full mix", M: "Mono", L: "Left", R: "Right", C: "Centre", LFE: "Subwoofer", SL: "Surround left", SR: "Surround right", off: "Silent" };
const LAYOUT_NAME: Record<Layout, string> = { full: "Full mix", mono: "Mono", stereo: "Stereo", "2.1": "2.1", "4.0": "4.0", "5.1": "Virtual 5.1" };

// ---------- share ----------
export function Share({ code }: { code: string }) {
  const url = `${location.origin}/r/${code}`;
  const [copied, setCopied] = useState(false);
  const qr = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(url);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return { n, d };
  }, [url]);
  return (
    <section className="panel share" aria-labelledby="share-h">
      <h2 id="share-h">Invite speakers</h2>
      <div className="share-row">
        <svg className="qr" viewBox={`-2 -2 ${qr.n + 4} ${qr.n + 4}`} role="img" aria-label={`QR code for ${url}`} shapeRendering="crispEdges">
          <rect x="-2" y="-2" width={qr.n + 4} height={qr.n + 4} fill="var(--paper)" />
          <path d={qr.d} fill="var(--charcoal)" />
        </svg>
        <div className="share-text">
          <p className="share-code num">{code}</p>
          <p className="muted small">Scan, or open {location.host} and type the code.</p>
          <button
            className="btn btn-small"
            onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ url, title: "Join my room" });
                else {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }
              } catch {
                /* share sheet dismissed */
              }
            }}
          >
            <Icon name="copy" size={16} /> {copied ? "Link copied" : "Share link"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------- queue: the J-card tracklist ----------
export function Queue({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const host = snap.isHost;
  const send = client.send.bind(client);
  const pb = room.playback;
  return (
    <div className="queue">
      <div className="queue-head">
        <h2 id="queue-h">Tracklist</h2>
        {room.queue.length > 0 && (
          <span className="muted small num">
            {room.queue.length} {room.queue.length === 1 ? "track" : "tracks"}
            {room.queue.every((q) => q.durationSec) && ` · ${fmtTime(room.queue.reduce((a, q) => a + (q.durationSec ?? 0), 0))}`}
          </span>
        )}
        {host && (
          <div className="queue-modes">
            <button
              className="chip"
              aria-pressed={room.settings.repeat !== "off"}
              onClick={() => send({ t: "settings", patch: { repeat: room.settings.repeat === "off" ? "all" : room.settings.repeat === "all" ? "one" : "off" } })}
            >
              <Icon name="repeat" size={16} />
              {room.settings.repeat === "one" ? "Repeat one" : room.settings.repeat === "all" ? "Repeat all" : "Repeat off"}
            </button>
            <button className="chip" aria-pressed={room.settings.shuffle} onClick={() => send({ t: "settings", patch: { shuffle: !room.settings.shuffle } })}>
              <Icon name="shuffle" size={16} />
              Shuffle
            </button>
          </div>
        )}
      </div>
      {room.queue.length === 0 ? (
        <p className="queue-empty muted">{host ? "Add a YouTube link, a direct audio link, or a file from this device." : "The host hasn't added anything yet."}</p>
      ) : (
        <ol className="tracks" aria-labelledby="queue-h">
          {room.queue.map((q, i) => {
            const current = q.id === pb.itemId;
            return (
              <li key={q.id} className="track" aria-current={current || undefined}>
                <span className="track-no num">{current && pb.status === "playing" ? <span className="track-live" aria-label="Playing" /> : String(i + 1).padStart(2, "0")}</span>
                {host ? (
                  <button className="track-title" onClick={() => send({ t: "play", itemId: q.id, position: 0 })} title="Play this">
                    {q.title}
                  </button>
                ) : (
                  <span className="track-title">{q.title}</span>
                )}
                <span className="track-src small muted">{q.media.kind === "youtube" ? "YouTube" : q.media.kind === "p2p" ? "File" : "Link"}</span>
                <span className="track-time num">{fmtTime(q.durationSec)}</span>
                {host && (
                  <span className="track-actions">
                    <button className="ibtn" aria-label={`Move ${q.title} up`} disabled={i === 0} onClick={() => send({ t: "queue.move", id: q.id, to: i - 1 })}>
                      <Icon name="up" size={16} />
                    </button>
                    <button className="ibtn" aria-label={`Move ${q.title} down`} disabled={i === room.queue.length - 1} onClick={() => send({ t: "queue.move", id: q.id, to: i + 1 })}>
                      <Icon name="down" size={16} />
                    </button>
                    <button className="ibtn" aria-label={`Remove ${q.title}`} onClick={() => send({ t: "queue.remove", id: q.id })}>
                      <Icon name="close" size={16} />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {host && <AddMedia client={client} />}
    </div>
  );
}

function AddMedia({ client }: { client: RoomClient }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "warn"; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const addUrl = async () => {
    const s = url.trim();
    if (!s) return;
    setMsg(null);
    const yt = youtubeId(s);
    if (yt) {
      setBusy(true);
      // YouTube's public oEmbed endpoint gives the title without an API key; fall back to the id.
      const title = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${yt}`)}`, { signal: AbortSignal.timeout(4000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { title?: string } | null) => j?.title?.slice(0, 200))
        .catch(() => undefined);
      setBusy(false);
      client.send({ t: "queue.add", title: title || `YouTube video ${yt}`, media: { kind: "youtube", videoId: yt } });
      setUrl("");
      return;
    }
    let u: URL;
    try {
      u = new URL(s);
      if (!/^https?:$/.test(u.protocol)) throw 0;
    } catch {
      setMsg({ tone: "error", text: "That isn't a web link. Paste a YouTube link or a link that starts with https://" });
      return;
    }
    setBusy(true);
    const p = await probeUrl(u.href);
    setBusy(false);
    if (p.type === "text/html") return setMsg({ tone: "error", text: "That link opens a web page, not a media file. Use a direct link to an audio or video file." });
    if (p.support === "") return setMsg({ tone: "error", text: `This browser can't play ${p.type || "that format"}. Other devices may not either.` });
    const title = decodeURIComponent(u.pathname.split("/").pop() || u.host).replace(/\.[a-z0-9]{2,4}$/i, "") || u.host;
    client.send({ t: "queue.add", title: title.slice(0, 200), media: { kind: "url", url: u.href } });
    setUrl("");
    if (!p.cors) setMsg({ tone: "warn", text: "Added. This site blocks audio processing, so it plays as a full mix without EQ and with looser sync." });
  };

  const addFile = async (f: File) => {
    setMsg(null);
    setBusy(true);
    try {
      const sha = await client.files.offer(f);
      client.send({ t: "queue.add", title: f.name.replace(/\.[a-z0-9]{2,4}$/i, "").slice(0, 200) || "Local file", media: { kind: "p2p", ownerId: client.session.deviceId, size: f.size, sha256: sha, mime: f.type || "audio/mpeg" } });
      setMsg({ tone: "warn", text: "Shared straight from this device. Keep this tab open while the room plays it." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "Couldn't read that file." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="add">
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          void addUrl();
        }}
      >
        <label className="sr-only" htmlFor="add-url">
          YouTube or media link
        </label>
        <input id="add-url" type="url" inputMode="url" placeholder="Paste a YouTube or audio link" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
        <button className="btn" disabled={busy || !url.trim()}>
          <Icon name="plus" size={16} /> {busy ? "Checking…" : "Add"}
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => file.current?.click()}>
          <Icon name="file" size={16} /> File
        </button>
        <input
          ref={file}
          type="file"
          accept="audio/*,video/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void addFile(f);
          }}
        />
      </form>
      {msg && (
        <p className={msg.tone === "error" ? "error" : "note"} role={msg.tone === "error" ? "alert" : "status"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

// ---------- devices ----------
export function Devices({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const myId = client.session.deviceId;
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="panel devices" aria-labelledby="dev-h">
      <div className="panel-head">
        <h2 id="dev-h">Speakers</h2>
        <span className="muted small num">{room.devices.length} / 10</span>
      </div>
      <ul className="dev-list">
        {room.devices.map((d) => (
          <DeviceRow key={d.id} d={d} role={room.roles[d.id]} me={d.id === myId} isHostDev={d.id === room.hostId} hostView={snap.isHost} open={open === d.id} onToggle={() => setOpen(open === d.id ? null : d.id)} client={client} layout={room.settings.layout} />
        ))}
      </ul>
    </section>
  );
}

function DeviceRow({ d, role, me, isHostDev, hostView, open, onToggle, client, layout }: { d: Device; role?: Role; me: boolean; isHostDev: boolean; hostView: boolean; open: boolean; onToggle: () => void; client: RoomClient; layout: Layout }) {
  const send = client.send.bind(client);
  const canEdit = hostView && !me;
  const remote = canEdit && d.allowRemote;
  return (
    <li className="dev" data-off={!d.connected || undefined}>
      <div className="dev-main">
        <span className="dev-name">
          {d.name}
          {me && <span className="muted"> (you)</span>}
        </span>
        <span className="dev-tags small">
          {isHostDev && (
            <span className="tag">
              <Icon name="crown" size={14} /> Host
            </span>
          )}
          {!d.connected ? <Lamp tone="off">Away</Lamp> : !d.output ? <span className="tag">Remote only</span> : <span className="tag">{ROLE_NAME[role ?? "full"]}</span>}
          {d.output && d.muted && <span className="tag">Muted</span>}
        </span>
        {canEdit && (
          <button className="ibtn" aria-expanded={open} aria-label={`Options for ${d.name}`} onClick={onToggle}>
            <Icon name={open ? "up" : "down"} size={16} />
          </button>
        )}
      </div>
      {canEdit && open && (
        <div className="dev-more">
          {d.output && (
            <>
              {!d.allowRemote && <p className="muted small">{d.name} controls its own volume, channel and timing. They can allow you to adjust them from their Room tab.</p>}
              <div className="dev-ctl">
                <ChannelSelect value={d.channel} layout={layout} disabled={!remote} onChange={(channel) => send({ t: "device", id: d.id, patch: { channel } })} label={`Channel for ${d.name}`} />
                <label className="field field-inline">
                  <span>Volume</span>
                  <input type="range" min={0} max={1} step={0.05} value={d.volume} disabled={!remote} onChange={(e) => send({ t: "device", id: d.id, patch: { volume: Number(e.target.value) } })} />
                </label>
                <label className="field field-inline">
                  <span>Offset</span>
                  <input type="number" className="num" min={-1000} max={1000} step={1} value={d.offsetMs} disabled={!remote} onChange={(e) => send({ t: "device", id: d.id, patch: { offsetMs: Number(e.target.value) || 0 } })} />
                </label>
              </div>
            </>
          )}
          <div className="row">
            {d.output && d.connected && (
              <button className="btn btn-small" onClick={() => client.tone("ident", d.id)}>
                <Icon name="speaker" size={16} /> Chime
              </button>
            )}
            {d.connected && (
              <button className="btn btn-small" onClick={() => send({ t: "transfer", to: d.id })}>
                <Icon name="crown" size={16} /> Make host
              </button>
            )}
            <button className="btn btn-small btn-danger" onClick={() => send({ t: "kick", id: d.id })}>
              Remove
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function ChannelSelect({ value, layout, onChange, disabled, label }: { value: ChannelChoice; layout: Layout; onChange: (c: ChannelChoice) => void; disabled?: boolean; label: string }) {
  const suggested = LAYOUT_ROLES[layout];
  return (
    <label className="field field-inline">
      <span>{label.startsWith("Channel for") ? "Channel" : label}</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as ChannelChoice)} aria-label={label}>
        <option value="auto">Automatic ({LAYOUT_NAME[layout]})</option>
        <optgroup label="In this layout">
          {suggested.map((r) => (
            <option key={r} value={r}>
              {ROLE_NAME[r]}
            </option>
          ))}
        </optgroup>
        <optgroup label="Other">
          {ROLES.filter((r) => !suggested.includes(r)).map((r) => (
            <option key={r} value={r}>
              {ROLE_NAME[r]}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}

// ---------- room sound ----------
export function SoundSetup({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const st = room.settings;
  const host = snap.isHost;
  const set = (patch: Partial<typeof st>) => client.send({ t: "settings", patch });
  const me = snap.me!;
  const hasSub = st.layout === "2.1" || st.layout === "5.1";
  return (
    <div className="stack">
      {!host && (
        <>
          <p className="muted small">
            The host sets these. This room is in <strong>{st.mode === "physical" ? "same room" : "remote"}</strong> mode with a <strong>{LAYOUT_NAME[st.layout]}</strong> layout.
          </p>
          <Toggle label="Let the host adjust this speaker" hint="Volume, mute, channel and timing offset." checked={me.allowRemote} onChange={(allowRemote) => client.editMe({ allowRemote })} />
          <Toggle label="Play audio on this device" hint="Off makes this a remote, so it's skipped when the room gets ready." checked={me.output} onChange={(output) => client.editMe({ output })} />
        </>
      )}
      {host && (
        <>
          <Segmented
            label="Where are the speakers?"
            value={st.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: "physical", label: "Same room", hint: "Tight sync for speakers you hear together." },
              { value: "remote", label: "Apart", hint: "Looser sync for listeners in different places." },
            ]}
          />
          <Segmented
            label="Speaker layout"
            value={st.layout}
            onChange={(layout) => set({ layout })}
            options={(Object.keys(LAYOUT_NAME) as Layout[]).map((l) => ({ value: l, label: LAYOUT_NAME[l] }))}
          />
          <p className="muted small">
            {st.layout === "5.1"
              ? "Speakers set to Automatic take left, right, centre, sub and two surrounds. A stereo source is upmixed: the surrounds carry a derived, delayed ambience, not discrete channels. A genuine 5.1 file plays its own six channels."
              : st.layout === "full"
                ? "Every speaker plays the whole mix."
                : `Speakers set to Automatic take ${LAYOUT_ROLES[st.layout].map((r) => ROLE_NAME[r].toLowerCase()).join(", ")} in join order.`}
          </p>
          <Toggle label="This device plays audio" hint="Off turns the host into a remote control." checked={me.output} onChange={(output) => client.editMe({ output })} />
          <details className="more">
            <summary>More settings</summary>
            <div className="stack">
              {hasSub && (
                <label className="field">
                  <span>
                    Sub crossover <span className="num">{st.crossoverHz} Hz</span>
                  </span>
                  <input type="range" min={40} max={250} step={10} value={st.crossoverHz} onChange={(e) => set({ crossoverHz: Number(e.target.value) })} />
                </label>
              )}
              <Segmented
                label="When a speaker falls behind"
                value={st.recovery}
                onChange={(recovery) => set({ recovery })}
                options={[
                  { value: "wait", label: "Everyone waits", hint: "Start and resume only when all speakers are ready." },
                  { value: "independent", label: "Keep playing", hint: "Slow speakers catch up on their own." },
                ]}
              />
              <Segmented
                label="Drift correction"
                value={st.correction}
                onChange={(correction) => set({ correction })}
                options={[
                  { value: "smooth", label: "Smooth", hint: "Nudge playback speed; inaudible on music." },
                  { value: "snap", label: "Snap", hint: "Jump straight to the right spot." },
                ]}
              />
            </div>
          </details>
        </>
      )}
    </div>
  );
}

// ---------- diagnostics ----------
/** While mounted on the host: speakers keep their clocks measured and send status reports (the room's diag flag). */
export function useHostWatch(client: RoomClient, snap: Snapshot) {
  const open = snap.conn === "open"; // the server clears the flag when the host drops, so re-send on reconnect
  useEffect(() => {
    if (!snap.isHost || !open) return;
    client.send({ t: "diag", on: true });
    return () => client.send({ t: "diag", on: false });
  }, [client, snap.isHost, open]);
}

export function Diagnostics({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const c = client.conn.clock;
  const p = snap.player;
  const rows = room.devices.filter((d) => snap.isHost || d.id === client.session.deviceId).map((d) => {
    if (d.id === client.session.deviceId)
      return { d, diag: { rttMs: c.rtt, jitterMs: c.jitter, driftMs: p.driftMs, engine: p.engine ?? (d.output ? "idle" : "controller"), outputLatencyMs: Math.round(client.audio.ctx.outputLatency * 1000 || client.audio.ctx.baseLatency * 1000) || null, calConfidence: p.calConfidence, note: p.error, at: Date.now() } };
    return { d, diag: snap.diags[d.id] };
  });
  return (
    <div className="stack">
      <p className="muted small">
        <strong>Drift</strong> is measured: how far a speaker's playback is from the room clock. <strong>Output latency</strong> is what the browser reports for its audio hardware and can't be verified here; Bluetooth adds more that no browser reports. Calibrate to measure what you actually hear.
      </p>
      <div className="table-wrap">
        <table className="diag num">
          <thead>
            <tr>
              <th scope="col">Device</th>
              <th scope="col">Round trip</th>
              <th scope="col">Jitter</th>
              <th scope="col">Drift</th>
              <th scope="col">Output latency</th>
              <th scope="col">Offset</th>
              <th scope="col">Engine</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ d, diag }) => (
              <tr key={d.id}>
                <th scope="row">
                  {d.name}
                  {diag?.note && <small className="diag-note">{diag.note}</small>}
                </th>
                <td>{diag ? `${diag.rttMs.toFixed(0)} ms` : "–"}</td>
                <td>{diag ? `${diag.jitterMs.toFixed(1)} ms` : "–"}</td>
                <td>{diag ? fmtMs(diag.driftMs, 1) : "–"}</td>
                <td>{diag?.outputLatencyMs ? `${diag.outputLatencyMs} ms (reported)` : "–"}</td>
                <td>{fmtMs(d.offsetMs)}</td>
                <td>{diag?.engine ?? (d.connected ? "waiting" : "away")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!snap.isHost && <p className="muted small">Other speakers report to the host, so only this device's numbers show here.</p>}
    </div>
  );
}
