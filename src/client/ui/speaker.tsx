import type { ReactNode } from "react";
import { EQ_PRESETS } from "../audio/graph";
import type { RoomClient, Snapshot } from "../room";
import { Icon, Knob, Toggle } from "./controls";
import { ChannelSelect, ROLE_NAME } from "./host";

const db = (v: number) => `${v > 0 ? "+" : ""}${v} dB`;

/** This device's own speaker: volume and mute up front, everything else folded under "More settings". */
export function SpeakerPanel({ client, snap, children }: { client: RoomClient; snap: Snapshot; children?: ReactNode }) {
  const room = snap.room!;
  const me = snap.me!;
  const role = room.roles[me.id] ?? "full";
  const p = snap.player;
  const prefs = snap.prefs;
  const dspOff = p.engine !== undefined && !p.dsp;
  const derived = !dspOff && p.channels < 6 && (role === "C" || role === "SL" || role === "SR" || role === "LFE");

  return (
    <div className="stack">
      <div className="knob-row">
        <Knob label="Volume" value={Math.round(me.volume * 100)} min={0} max={100} onChange={(v) => client.editMe({ volume: v / 100 })} format={(v) => `${v}%`} size={104} />
        <div className="knob-side">
          <button className="btn" aria-pressed={me.muted} onClick={() => client.editMe({ muted: !me.muted })}>
            <Icon name={me.muted ? "mute" : "speaker"} /> {me.muted ? "Unmute" : "Mute"}
          </button>
          <p className="muted small">
            Playing <strong>{ROLE_NAME[role]}</strong>
            {dspOff ? ". Channel routing is off for this source, so it plays the full mix." : derived ? ", derived from a stereo source." : p.channels >= 6 ? ", a discrete channel from the file." : "."}
          </p>
        </div>
      </div>

      <details className="more">
        <summary>More settings</summary>
        <div className="stack">
          <ChannelSelect value={me.channel} layout={room.settings.layout} onChange={(channel) => client.editMe({ channel })} label="Channel" />

          <div className="knob-row">
            <Knob label="Timing offset" value={me.offsetMs} min={-300} max={300} step={1} bipolar onChange={(offsetMs) => client.editMe({ offsetMs })} format={(v) => `${v > 0 ? "+" : ""}${v} ms`} />
            <p className="muted small knob-note">Turn right if this speaker sounds early, left if it sounds late. Bluetooth speakers usually need +100 to +250 ms. Arrow keys move 1 ms.</p>
          </div>

          <fieldset className="eq" disabled={dspOff}>
            <legend>Tone</legend>
            {dspOff && <p className="muted small">EQ and balance aren't available for YouTube or for sites that block audio processing.</p>}
            <div className="preset-row" role="group" aria-label="EQ presets">
              {Object.keys(EQ_PRESETS).map((k) => (
                <button key={k} className="chip" aria-pressed={prefs.preset === k} onClick={() => client.setPrefs({ eq: EQ_PRESETS[k], preset: k })}>
                  {k}
                </button>
              ))}
            </div>
            <div className="knob-row knob-row-4">
              {(["low", "mid", "high"] as const).map((band) => (
                <Knob
                  key={band}
                  label={band === "low" ? "Bass" : band === "mid" ? "Mid" : "Treble"}
                  value={prefs.eq[band]}
                  min={-12}
                  max={12}
                  bipolar
                  size={64}
                  disabled={dspOff}
                  onChange={(v) => client.setPrefs({ eq: { ...prefs.eq, [band]: v }, preset: "Custom" })}
                  format={db}
                />
              ))}
              <Knob label="Balance" value={Math.round(prefs.balance * 100)} min={-100} max={100} step={5} bipolar size={64} disabled={dspOff} onChange={(v) => client.setPrefs({ balance: v / 100 })} format={(v) => (v === 0 ? "Centre" : `${Math.abs(v)}% ${v < 0 ? "L" : "R"}`)} />
            </div>
            {room.settings.layout === "5.1" && (
              <Toggle label="Surround ambience" hint="Delays and softens the surround channels of an upmixed stereo source so they sound like room reflections." checked={prefs.surroundFx} disabled={dspOff} onChange={(surroundFx) => client.setPrefs({ surroundFx })} />
            )}
          </fieldset>
          {children}
        </div>
      </details>
    </div>
  );
}
