import { CODE_ALPHABET, CODE_LENGTH } from "../shared/protocol";
export { Room } from "./room";

export interface Env {
  ROOMS: DurableObjectNamespace;
  ASSETS: Fetcher;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export function newCode(): string {
  const n = CODE_ALPHABET.length;
  const limit = 256 - (256 % n); // rejection sampling: no modulo bias
  let code = "";
  while (code.length < CODE_LENGTH) for (const x of crypto.getRandomValues(new Uint8Array(16))) if (x < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[x % n];
  return code;
}

async function smallBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 2048) throw new Error("too large");
  const v = text ? JSON.parse(text) : {};
  return typeof v === "object" && v && !Array.isArray(v) ? v : {};
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "rooms", CODE?, op?]
  if (parts[1] === "health") return json({ ok: true });
  if (parts[1] !== "rooms") return json({ error: "not_found" }, 404);
  const room = (code: string) => env.ROOMS.get(env.ROOMS.idFromName(code));

  if (parts.length === 2 && req.method === "POST") {
    const body = await smallBody(req);
    for (let i = 0; i < 5; i++) {
      const code = newCode();
      const res = await room(code).fetch("https://room/create", { method: "POST", body: JSON.stringify({ ...body, code }) });
      if (res.status !== 409) return res;
    }
    return json({ error: "busy", message: "Couldn't find a free room code. Try again." }, 503);
  }

  const code = (parts[2] ?? "").toUpperCase();
  // Reject junk before it reaches (and instantiates) a Durable Object.
  if (!CODE_RE.test(code)) return json({ error: "no_room", message: "That isn't a valid room code." }, 404);
  const stub = room(code);
  const op = parts[3];
  if (!op && req.method === "GET") return stub.fetch("https://room/info");
  if (op === "join" && req.method === "POST") return stub.fetch("https://room/join", { method: "POST", body: JSON.stringify(await smallBody(req)) });
  if (op === "ws" && req.method === "GET") return stub.fetch("https://room/ws", req);
  return json({ error: "not_found" }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e) {
      // Usually a free-tier daily limit or a transient Durable Object error: say so plainly.
      const msg = e instanceof Error ? e.message : String(e);
      const quota = /exceeded|limit|overloaded/i.test(msg);
      return json(
        { error: quota ? "over_quota" : "unavailable", message: quota ? "The free service limit for today was reached. Try again later." : "The room service is unavailable right now." },
        503,
      );
    }
  },
} satisfies ExportedHandler<Env>;
