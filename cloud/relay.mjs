// Optional, fixed-client ChatGPT plan relay. No caller-selected upstream, API
// key, provider token in the page, prompt storage or code execution tools.
import { base64url, EncryptJWT, jwtDecrypt } from "jose";
import { secret } from "./oidc.mjs";
import { planAccount, planAnswer, readPrompt } from "./chatgpt.mjs";

const minute = 60000;
const actions = new Set(["ready", "session", "answer", "logout"]);
const json = (status, data = {}) => Response.json(data, { status });
const key = env => base64url.decode(env.OAUTH_COOKIE_KEY);

export function allowedFrame(env, value) {
  if (!Array.isArray(env.ASSISTANT_FRAMES) || !env.ASSISTANT_FRAMES.includes(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === "https:" && url.origin + url.pathname === value && url.pathname.endsWith("/__smgen-assistant/frame.html"))
    return url;
}

export function relayEnabled(env) {
  return env.CHATGPT_PLAN === "direct" && env.CHATGPT_CLIENT_ID && env.CHATGPT_CLIENT_ID !== "dynamic_agent_client"
    && env.CHATGPT_SESSIONS && /^[\w-]{43}$/.test(env.OAUTH_COOKIE_KEY || "");
}

// The browser gets a short-lived, single-use ticket scoped to the initiating frame.
export async function issueTicket(env, frame, tokens, fetcher) {
  const account = await planAccount(tokens, env.CHATGPT_MODEL, fetcher);
  const expires = Math.min(account.expires, Date.now() + 30 * minute);
  const id = env.CHATGPT_SESSIONS.newUniqueId();
  const proof = secret();
  const sealed = await new EncryptJWT({ model: account.model, token: account.token })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" }).setIssuer(env.OAUTH_ORIGIN)
    .setSubject(id.toString()).setAudience(frame).setExpirationTime(Math.floor(expires / 1000)).encrypt(key(env));
  const result = await env.CHATGPT_SESSIONS.get(id).fetch("https://session/grant", {
    method: "POST", body: JSON.stringify({ sealed, frame, proof, expires, model: account.displayName })
  });
  if (!result.ok) throw new Error("Session unavailable");
  return id + "." + proof;
}

export async function relay(request, env, action, headers) {
  const url = new URL(request.url);
  if (!actions.has(action) || !relayEnabled(env)) return new Response(null, { status: 404, headers });
  const frame = allowedFrame(env, url.searchParams.get("frame"));
  if (!frame || request.headers.get("origin") !== frame.origin) return new Response(null, { status: 403, headers });
  headers.set("Access-Control-Allow-Origin", frame.origin);
  headers.set("Vary", "Origin");
  headers.set("Access-Control-Allow-Methods", "POST, GET");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Content-Type", "application/json");
  const send = (status, body = {}) => Response.json(body, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (action === "ready" && request.method === "GET") return send(200, { chatgpt: "plan" });
  if (request.method !== "POST" || action === "ready" || request.headers.get("content-type") !== "application/json") return send(400);
  const match = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})\.([\w-]{43})$/);
  if (!match) return send(401);
  let id;
  try { id = env.CHATGPT_SESSIONS.idFromString(match[1]); } catch { return send(401); }
  const messages = action === "answer" ? await readPrompt(request.body).catch(() => null) : undefined;
  if (messages === null) return send(400);
  try {
    const result = await env.CHATGPT_SESSIONS.get(id).fetch("https://session/" + action, {
      method: "POST", body: JSON.stringify({ proof: match[2], frame: frame.href, messages }), signal: request.signal
    });
    return new Response(result.body, { status: result.status, headers });
  } catch { return send(502); }
}

// One private Durable Object per sign-in. The transaction consumes a ticket
// exactly once, even when two browser tabs race. Prompts never enter storage.
export class ChatGPTSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async alarm() {
    await this.state.storage.deleteAll();
  }

  async fetch(request) {
    const { storage, id } = this.state;
    const action = new URL(request.url).pathname;
    const data = await request.json();
    if (action === "/grant") {
      const until = Math.min(data.expires, Date.now() + minute);
      await storage.setAlarm(until);
      await storage.put("grant", { ...data, ticket: true, until, count: 0 });
      return json(200);
    }
    const record = await storage.transaction(async store => {
      const grant = await store.get("grant");
      if (!grant || grant.proof !== data.proof || grant.frame !== data.frame || grant.until <= Date.now()
          || grant.ticket !== (action === "/session")) return;
      if (action === "/logout") await store.delete("grant");
      else if (action === "/session") {
        grant.proof = secret();
        grant.ticket = false;
        grant.until = grant.expires;
        await store.setAlarm(grant.until);
        await store.put("grant", grant);
      } else if (action === "/answer") {
        if (grant.count >= 10) return { limited: true };
        await store.put("grant", { ...grant, count: grant.count + 1 });
      } else return;
      return grant;
    });
    if (!record) return json(401);
    if (record.limited) return json(429);
    if (action === "/logout") return json(200);
    if (action === "/session") return json(200, { session: id + "." + record.proof, model: record.model, billing: "plan" });
    try {
      const { payload } = await jwtDecrypt(record.sealed, key(this.env), {
        issuer: this.env.OAUTH_ORIGIN, audience: record.frame, subject: id.toString(), requiredClaims: ["exp"],
        keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"]
      });
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(80000)]);
      const answer = await planAnswer(payload, data.messages, signal);
      return answer ? json(200, { answer }) : json(502);
    } catch (error) { return json(error.status === 429 ? 429 : 502); }
  }
}
