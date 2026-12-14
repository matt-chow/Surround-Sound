import { useEffect, useId, useRef, type ReactNode } from "react";

// ---------- icons: one 1.75px stroke family, 20px grid ----------
const paths: Record<string, ReactNode> = {
  play: <path d="M7 4.5v11l9-5.5z" fill="currentColor" stroke="none" />,
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="5.5" y="4.5" width="3" height="11" rx="0.6" />
      <rect x="11.5" y="4.5" width="3" height="11" rx="0.6" />
    </g>
  ),
  stop: <rect x="5.5" y="5.5" width="9" height="9" rx="0.8" fill="currentColor" stroke="none" />,
  next: <path d="M5 5l7 5-7 5zM14.5 5v10" />,
  prev: <path d="M15 5l-7 5 7 5zM5.5 5v10" />,
  up: <path d="M5 12.5l5-5 5 5" />,
  down: <path d="M5 7.5l5 5 5-5" />,
  close: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  repeat: <path d="M4 9V7.5A2.5 2.5 0 0 1 6.5 5H15m-2-2.5L15.5 5 13 7.5M16 11v1.5A2.5 2.5 0 0 1 13.5 15H5m2 2.5L4.5 15 7 12.5" />,
  shuffle: <path d="M3.5 6h3c3 0 4 8 7 8h3m-2-2.5L16.5 14 14.5 16.5M3.5 14h3c1.2 0 2-1.3 2.7-2.8M11.5 8.3C12.1 7 12.8 6 14 6h2.5M14.5 3.5L16.5 6 14.5 8.5" />,
  file: <path d="M6 3h5.5L15 6.5V17H6zM11 3v4h4" />,
  link: <path d="M8.5 11.5l3-3M7 9.5l-1.8 1.8a2.6 2.6 0 0 0 3.7 3.7L10.7 13.2M13 10.5l1.8-1.8a2.6 2.6 0 0 0-3.7-3.7L9.3 6.8" />,
  copy: <path d="M7.5 7.5h8v8h-8zM12.5 7.5V4.5h-8v8h3" />,
  speaker: <path d="M4 8h3l4-3.5v11L7 12H4zM14 7.5a3.5 3.5 0 0 1 0 5" />,
  mute: <path d="M4 8h3l4-3.5v11L7 12H4zM13.5 8l4 4M17.5 8l-4 4" />,
  crown: <path d="M4 14.5h12M4.5 13l-1-7 4 3 2.5-4.5 2.5 4.5 4-3-1 7z" />,
  leave: <path d="M8 4H4.5v12H8M12 6.5L15.5 10 12 13.5M15.5 10H7.5" />,
  mic: <path d="M10 3a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 10 3zM5.5 9.5a4.5 4.5 0 0 0 9 0M10 14v3" />,
  wave: <path d="M2.5 10h2l1.5-4 2 8 2-10 2 12 2-8 1.5 2h2" />,
};

export function Icon({ name, size = 20 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

// ---------- knob: a slider with a knurled cap ----------
interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  size?: number;
  disabled?: boolean;
  /** Arc starts from the centre (balance, EQ) instead of the minimum. */
  bipolar?: boolean;
}

const SWEEP = 270;

export function Knob({ label, value, min, max, step = 1, onChange, format = String, size = 88, disabled, bipolar }: KnobProps) {
  const id = useId();
  const drag = useRef<{ y: number; v: number } | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  const frac = (value - min) / (max - min);
  const angle = -SWEEP / 2 + frac * SWEEP;
  const r = 44;
  const polar = (a: number, rad = r) => [50 + rad * Math.sin((a * Math.PI) / 180), 50 - rad * Math.cos((a * Math.PI) / 180)];
  const arc = (a0: number, a1: number) => {
    const [x0, y0] = polar(a0);
    const [x1, y1] = polar(a1);
    return `M${x0} ${y0}A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${x1} ${y1}`;
  };
  const from = bipolar ? 0 : -SWEEP / 2;
  const ticks = Array.from({ length: 11 }, (_, i) => -SWEEP / 2 + (i * SWEEP) / 10);

  const onKey = (e: React.KeyboardEvent) => {
    const big = (max - min) / 10;
    const map: Record<string, number> = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big };
    if (e.key in map) onChange(clamp(value + map[e.key]));
    else if (e.key === "Home") onChange(min);
    else if (e.key === "End") onChange(max);
    else return;
    e.preventDefault();
  };

  return (
    <div className="knob" data-disabled={disabled || undefined}>
      <div
        className="knob-dial"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={id}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        aria-disabled={disabled}
        style={{ width: size, height: size }}
        onKeyDown={disabled ? undefined : onKey}
        onPointerDown={(e) => {
          if (disabled) return;
          (e.target as Element).setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, v: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dy = drag.current.y - e.clientY;
          onChange(clamp(drag.current.v + (dy / 160) * (max - min)));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => !disabled && onChange(clamp(bipolar ? 0 : min + (max - min) * 0.7))}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {ticks.map((t) => {
            const [x0, y0] = polar(t, 49);
            const [x1, y1] = polar(t, 46);
            return <line key={t} x1={x0} y1={y0} x2={x1} y2={y1} className="knob-tick" />;
          })}
          <path d={arc(-SWEEP / 2, SWEEP / 2)} className="knob-track" />
          {Math.abs(angle - from) > 0.5 && <path d={arc(Math.min(from, angle), Math.max(from, angle))} className="knob-value" />}
        </svg>
        <div className="knob-cap" style={{ transform: `rotate(${angle}deg)` }}>
          <span className="knob-pointer" />
        </div>
      </div>
      <div className="knob-label" id={id}>
        {label}
      </div>
      <output className="knob-readout num">{format(value)}</output>
    </div>
  );
}

// ---------- meter: twelve segments driven by an analyser ----------
export function Meter({ analyser, active, label = "Output level" }: { analyser?: AnalyserNode; active: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !analyser || !active) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const buf = new Float32Array(analyser.fftSize);
    let level = 0;
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < (reduce ? 500 : 50)) return;
      last = t;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9);
      const target = Math.max(0, Math.min(1, (db + 48) / 48));
      level = target > level ? target : level * 0.85 + target * 0.15; // fast attack, slow release like a VU
      el.style.setProperty("--lit", String(Math.round(level * 12)));
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.style.setProperty("--lit", "0");
    };
  }, [analyser, active]);
  return (
    <div className="meter" ref={ref} role="img" aria-label={active ? label : `${label}: no signal`}>
      {Array.from({ length: 12 }, (_, i) => (
        <span key={i} style={{ "--i": i } as React.CSSProperties} />
      ))}
    </div>
  );
}

// ---------- lamp: state shown by colour AND text ----------
export type LampTone = "ok" | "warn" | "bad" | "off";
export function Lamp({ tone, children }: { tone: LampTone; children: ReactNode }) {
  return (
    <span className="lamp" data-tone={tone}>
      <span className="lamp-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <fieldset className="segmented" disabled={disabled}>
      <legend>{label}</legend>
      <div className="segmented-row">
        {options.map((o) => (
          <label key={o.value} title={o.hint}>
            <input type="radio" name={label} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span className="toggle-track" aria-hidden="true" />
      <span className="toggle-text">
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export const fmtTime = (s: number | undefined) => {
  if (s === undefined || !Number.isFinite(s)) return "--:--";
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

export const fmtMs = (ms: number | null | undefined, digits = 0) => (ms === null || ms === undefined || !Number.isFinite(ms) ? "–" : `${ms > 0 ? "+" : ""}${ms.toFixed(digits)} ms`);
