import { useRef, useState } from "react";
import { placementAdvice } from "../audio/calibration";
import type { RoomClient, Snapshot } from "../room";
import { fmtMs, Icon } from "./controls";
import { ROLE_NAME, useHostWatch } from "./host";

/** Host-side wizard: place speakers, listen to test clicks, optionally measure with a microphone. */
export function Calibrate({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const speakers = room.devices.filter((d) => d.output);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  useHostWatch(client, snap); // test clicks and chirps are scheduled on every speaker's clock: keep them fresh
  return (
    <div className="stack">
      <ol className="steps" aria-label="Calibration steps">
        {(["Place", "Listen", "Measure"] as const).map((s, i) => (
          <li key={s}>
            <button className="step" aria-current={step === i + 1 ? "step" : undefined} onClick={() => setStep((i + 1) as 1 | 2 | 3)}>
              <span className="num">{i + 1}</span> {s}
            </button>
          </li>
        ))}
      </ol>
      {speakers.length === 0 && <p className="muted">No device in the room plays audio yet.</p>}
      {speakers.length > 0 && step === 1 && <Placement client={client} snap={snap} />}
      {speakers.length > 0 && step === 2 && <Listen client={client} snap={snap} />}
      {speakers.length > 0 && step === 3 && <Measure client={client} snap={snap} />}
    </div>
  );
}

const ROOM_W = 5;
const ROOM_H = 4;
const SEAT = { x: 0.5, y: 0.72 };

function Placement({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const speakers = room.devices.filter((d) => d.output);
  const plan = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const placed = speakers.map((d, i) => ({ id: d.id, ...(drag?.id === d.id ? drag : (d.pos ?? { x: (i + 1) / (speakers.length + 1), y: 0.15 })) }));
  const advice = placementAdvice(placed, SEAT, { w: ROOM_W, h: ROOM_H });
  const at = (e: React.PointerEvent) => {
    const r = plan.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const move = (id: string, x: number, y: number) => client.send({ t: "device", id, patch: { pos: { x, y } } });
  const blocked = speakers.filter((d) => d.id !== client.session.deviceId && !d.allowRemote);

  return (
    <div className="stack">
      <p className="muted small">
        Drag each speaker to where it sits in a {ROOM_W} × {ROOM_H} m room. The chair is where you listen. Arrow keys move a focused speaker.
      </p>
      <svg ref={plan} className="plan" viewBox={`0 0 ${ROOM_W * 100} ${ROOM_H * 100}`} role="group" aria-label="Room plan" onPointerMove={(e) => drag && setDrag({ id: drag.id, ...at(e) })} onPointerUp={() => {
        if (drag) move(drag.id, drag.x, drag.y);
        setDrag(null);
      }}>
        <rect x="1" y="1" width={ROOM_W * 100 - 2} height={ROOM_H * 100 - 2} rx="6" className="plan-room" />
        <g className="plan-seat" transform={`translate(${SEAT.x * ROOM_W * 100} ${SEAT.y * ROOM_H * 100})`}>
          <rect x="-16" y="-14" width="32" height="28" rx="6" />
          <text y="34" textAnchor="middle">
            You
          </text>
        </g>
        {placed.map((p) => {
          const d = room.devices.find((x) => x.id === p.id)!;
          const a = advice.find((x) => x.id === p.id)!;
          const cx = p.x * ROOM_W * 100;
          const cy = p.y * ROOM_H * 100;
          return (
            <g
              key={p.id}
              className="plan-spk"
              transform={`translate(${cx} ${cy})`}
              tabIndex={0}
              role="button"
              aria-label={`${d.name}: ${a.dist.toFixed(1)} m away, suggested ${ROLE_NAME[a.role]}`}
              onPointerDown={(e) => {
                (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture?.(e.pointerId);
                setDrag({ id: p.id, ...at(e) });
              }}
              onKeyDown={(e) => {
                const k: Record<string, [number, number]> = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] };
                if (!(e.key in k)) return;
                e.preventDefault();
                move(p.id, Math.min(1, Math.max(0, p.x + k[e.key][0])), Math.min(1, Math.max(0, p.y + k[e.key][1])));
              }}
            >
              <circle r="18" />
              <text y="5" textAnchor="middle" className="plan-role">
                {a.role}
              </text>
              <text y="36" textAnchor="middle">
                {d.name.length > 14 ? d.name.slice(0, 13) + "…" : d.name}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="table-wrap">
        <table className="diag num">
          <thead>
            <tr>
              <th scope="col">Speaker</th>
              <th scope="col">Distance</th>
              <th scope="col">Suggested channel</th>
              <th scope="col">Delay to align</th>
            </tr>
          </thead>
          <tbody>
            {advice.map((a) => (
              <tr key={a.id}>
                <th scope="row">{room.devices.find((d) => d.id === a.id)?.name}</th>
                <td>{a.dist.toFixed(1)} m</td>
                <td>{ROLE_NAME[a.role]}</td>
                <td>{fmtMs(a.alignMs, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">These are estimates from distance alone (sound travels about 2.9 ms per metre). They don't include each device's own audio delay; step 3 measures that.</p>
      {blocked.length > 0 && <p className="note">{blocked.map((d) => d.name).join(", ")} must turn on "Let the host adjust this speaker" before you can apply these.</p>}
      <button
        className="btn btn-primary"
        onClick={() => {
          for (const a of advice) {
            const d = room.devices.find((x) => x.id === a.id)!;
            if (d.id !== client.session.deviceId && !d.allowRemote) continue;
            client.send({ t: "device", id: a.id, patch: { channel: room.settings.layout === "full" ? "auto" : a.role, offsetMs: a.alignMs } });
          }
        }}
      >
        Apply channels and delays
      </button>
    </div>
  );
}

function Listen({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  return (
    <div className="stack">
      <p>Every speaker plays eight clicks together, one second from now. Sit in your listening spot.</p>
      <ul className="muted small bullets">
        <li>One crisp click: the speakers are aligned.</li>
        <li>A flam or echo: one speaker is early or late. Use Chime on the Speakers list to find it, then turn its timing offset.</li>
      </ul>
      <div className="row">
        <button className="btn btn-primary" onClick={() => client.tone("click")}>
          <Icon name="wave" /> Play test clicks
        </button>
      </div>
      <p className="muted small">
        Offsets now: {room.devices.filter((d) => d.output).map((d) => `${d.name} ${fmtMs(d.offsetMs)}`).join(" · ")}
      </p>
    </div>
  );
}

function Measure({ client, snap }: { client: RoomClient; snap: Snapshot }) {
  const room = snap.room!;
  const cal = snap.cal;
  const [consent, setConsent] = useState(false);
  const name = (id: string) => room.devices.find((d) => d.id === id)?.name ?? "A device";
  const blocked = room.devices.filter((d) => d.output && d.id !== client.session.deviceId && !d.allowRemote);

  return (
    <div className="stack">
      <p>
        <strong>Experimental.</strong> Hold this device at your listening spot. Each speaker plays a short chirp in turn, and this device's microphone hears when each one arrives.
      </p>
      <p className="muted small">The recording stays in this browser's memory for a few seconds, is analysed here, and is then discarded. Nothing is uploaded. The microphone turns off as soon as the chirps finish.</p>
      {blocked.length > 0 && <p className="note">{blocked.map((d) => d.name).join(", ")} must allow host adjustment for their result to be applied.</p>}

      {(cal.step === "idle" || cal.step === "error") && (
        <>
          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Use this device's microphone for about {Math.ceil((room.devices.filter((d) => d.output && d.connected).length * 700 + 3000) / 1000)} seconds</span>
          </label>
          <button className="btn btn-primary" disabled={!consent} onClick={() => void client.measure()}>
            <Icon name="mic" /> Start measuring
          </button>
          {cal.step === "error" && (
            <p className="error" role="alert">
              {cal.message}
            </p>
          )}
        </>
      )}
      {(cal.step === "listening" || cal.step === "measuring") && (
        <p className="lamp-line" role="status">
          <span className="rec-dot" aria-hidden="true" />
          {cal.step === "listening" ? "Opening the microphone…" : "Listening. Keep the room quiet."}
        </p>
      )}
      {cal.step === "done" && (
        <>
          <div className="table-wrap">
            <table className="diag num">
              <thead>
                <tr>
                  <th scope="col">Speaker</th>
                  <th scope="col">Arrived</th>
                  <th scope="col">Confidence</th>
                  <th scope="col">New offset</th>
                </tr>
              </thead>
              <tbody>
                {cal.results.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{name(r.id)}</th>
                    <td>{r.confidence > 0 ? fmtMs(r.residualMs, 1) : "not heard"}</td>
                    <td>{Math.round(r.confidence * 100)}%</td>
                    <td>{r.id in cal.proposed ? fmtMs(cal.proposed[r.id], 1) : "unchanged"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">"Arrived" is relative to when the chirp was scheduled and includes the microphone's own delay, which is the same for every speaker. Results under 35% confidence are not applied; move closer or turn speakers up and try again.</p>
          <div className="row">
            <button className="btn btn-primary" disabled={!Object.keys(cal.proposed).length} onClick={() => client.applyCalibration(Object.fromEntries(Object.entries(cal.proposed).filter(([id]) => id === client.session.deviceId || room.devices.find((d) => d.id === id)?.allowRemote)))}>
              Apply offsets
            </button>
            <button className="btn btn-quiet" onClick={() => client.resetCalibration()}>
              Discard
            </button>
          </div>
        </>
      )}
    </div>
  );
}
