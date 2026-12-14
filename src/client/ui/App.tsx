import { useEffect, useState, useSyncExternalStore } from "react";
import { CODE_ALPHABET, CODE_LENGTH } from "../../shared/protocol";
import { BRAND } from "../../shared/brand";
import { api, ApiError, type Session } from "../net/connection";
import { RoomClient, sessionKey } from "../room";
import { Toggle } from "./controls";
import { RoomScreen } from "./Room";

const NAME_KEY = "ss:name";
const codeFromPath = () => location.pathname.match(/^\/r\/([A-Za-z0-9]{6})\/?$/)?.[1]?.toUpperCase();
const loadSession = (code: string): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(sessionKey(code)) ?? "null");
  } catch {
    return null;
  }
};
const defaultName = () => {
  const ua = navigator.userAgent;
  const kind = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "PC" : "Device";
  return `${kind} ${Math.floor(Math.random() * 90 + 10)}`;
};

function go(path: string) {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const code = codeFromPath();
  if (code) return <RoomRoute key={path} code={code} />;
  return <Landing />;
}

function Landing() {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? defaultName());
  const [output, setOutput] = useState(true);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState("");

  const create = async () => {
    setBusy("create");
    setError("");
    try {
      localStorage.setItem(NAME_KEY, name);
      const s = await api.create(name.trim() || defaultName(), output);
      localStorage.setItem(sessionKey(s.code), JSON.stringify(s));
      go(`/r/${s.code}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't create a room.");
      setBusy(null);
    }
  };
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
  const validCode = clean.length === CODE_LENGTH && [...clean].every((c) => CODE_ALPHABET.includes(c));

  return (
    <main className="landing">
      <header className="landing-head">
        <Brand />
        <p className="tagline">{BRAND.tagline}</p>
      </header>

      <section className="jcard landing-card" aria-labelledby="start-h">
        <div className="jcard-spine" aria-hidden="true">
          <span>{BRAND.name}</span>
        </div>
        <div className="jcard-body">
          <h1 id="start-h">Start a room</h1>
          <p className="muted">Up to 10 phones, tablets and laptops play together. Nothing to install, no accounts.</p>
          <label className="field">
            <span>Your device name</span>
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </label>
          <Toggle label="This device plays audio" hint="Turn off to use it as a remote control only." checked={output} onChange={setOutput} />
          <button className="btn btn-primary btn-wide" onClick={create} disabled={!!busy}>
            {busy === "create" ? "Opening room…" : "Create room"}
          </button>

          <hr className="rule" />

          <form
            className="join-inline"
            onSubmit={(e) => {
              e.preventDefault();
              if (validCode) go(`/r/${clean}`);
            }}
          >
            <label className="field">
              <span>Have a code?</span>
              <input value={clean} onChange={(e) => setCode(e.target.value)} placeholder="ABC234" inputMode="text" autoCapitalize="characters" autoComplete="off" className="code-input num" aria-describedby="code-help" />
            </label>
            <button className="btn" disabled={!validCode}>
              Join
            </button>
          </form>
          <p id="code-help" className="muted small">
            Six letters and numbers, shown on the host's screen. Scanning their QR code works too.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </section>
      <Footer />
    </main>
  );
}

function RoomRoute({ code }: { code: string }) {
  const [session, setSession] = useState<Session | null>(() => loadSession(code));
  if (!session) return <JoinForm code={code} onJoined={setSession} />;
  return <Connected key={session.deviceId} session={session} onGone={() => setSession(null)} />;
}

function JoinForm({ code, onJoined }: { code: string; onJoined: (s: Session) => void }) {
  const [info, setInfo] = useState<{ devices: number; host: string } | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? defaultName());
  const [output, setOutput] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.info(code).then(setInfo, (e) => setError(e instanceof ApiError ? e.message : "Couldn't reach the room."));
  }, [code]);

  const join = async () => {
    setBusy(true);
    setError("");
    try {
      localStorage.setItem(NAME_KEY, name);
      const s = await api.join(code, name.trim() || defaultName(), output);
      localStorage.setItem(sessionKey(code), JSON.stringify(s));
      onJoined(s);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't join.");
      setBusy(false);
    }
  };

  return (
    <main className="landing">
      <header className="landing-head">
        <Brand />
      </header>
      <section className="jcard landing-card" aria-labelledby="join-h">
        <div className="jcard-spine" aria-hidden="true">
          <span className="num">{code}</span>
        </div>
        <div className="jcard-body">
          <h1 id="join-h">
            Join room <span className="num">{code}</span>
          </h1>
          {info && (
            <p className="muted">
              Hosted by {info.host}. {info.devices} of 10 devices connected.
            </p>
          )}
          {!info && !error && <p className="muted">Looking up the room…</p>}
          <label className="field">
            <span>Your device name</span>
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </label>
          <Toggle label="This device plays audio" hint="Turn off to watch and control without sound." checked={output} onChange={setOutput} />
          <button className="btn btn-primary btn-wide" onClick={join} disabled={busy || (!info && !!error)}>
            {busy ? "Joining…" : "Join room"}
          </button>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-quiet" onClick={() => go("/")}>
            Back
          </button>
        </div>
      </section>
    </main>
  );
}

function Connected({ session, onGone }: { session: Session; onGone: () => void }) {
  const [client] = useState(() => new RoomClient(session));
  useEffect(() => () => client.destroy(), [client]);
  const snap = useSyncExternalStore(client.subscribe, client.get);

  if (snap.conn === "ended") {
    return (
      <main className="landing">
        <header className="landing-head">
          <Brand />
        </header>
        <section className="jcard landing-card">
          <div className="jcard-spine" aria-hidden="true">
            <span className="num">{session.code}</span>
          </div>
          <div className="jcard-body">
            <h1>Disconnected</h1>
            <p>{snap.endedReason ?? "The connection to this room ended."}</p>
            <div className="row">
              <button
                className="btn"
                onClick={() => {
                  localStorage.removeItem(sessionKey(session.code));
                  onGone();
                }}
              >
                Join again
              </button>
              <button className="btn btn-quiet" onClick={() => go("/")}>
                Start over
              </button>
            </div>
          </div>
        </section>
      </main>
    );
  }
  return (
    <RoomScreen
      client={client}
      snap={snap}
      onLeave={() => {
        client.leave();
        go("/");
      }}
    />
  );
}

export function Brand() {
  return (
    <a className="brand" href="/" aria-label={`${BRAND.name} home`}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="1" y="1" width="30" height="30" rx="7" fill="var(--walnut)" />
        <circle cx="16" cy="16" r="9" fill="none" stroke="var(--cream)" strokeWidth="2" />
        <circle cx="16" cy="16" r="3.2" fill="var(--amber)" />
      </svg>
      <span>{BRAND.name}</span>
    </a>
  );
}

function Footer() {
  return (
    <footer className="foot muted small">
      Audio and files stay on your devices. Rooms vanish after 30 minutes of quiet.
    </footer>
  );
}
