#!/usr/bin/env node
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { makeProvider, secret } from "./providers.mjs";

const minute = 60000;


function secureUrl(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")))
    throw new Error("Use HTTPS or an HTTP loopback address");
  return url;
}

export async function configure(env) {
  const origin = secureUrl(env.CLOUD_ORIGIN);
  const frame = secureUrl(env.ASSISTANT_FRAME);
  if (origin.pathname !== "/" || !frame.pathname.endsWith("/frame.html"))
    throw new Error("Set CLOUD_ORIGIN and the exact ASSISTANT_FRAME URL");
  if (origin.protocol !== "http:" || !origin.port || !env.CHATGPT_PLAN_DIR)
    throw new Error("Set a loopback port and CHATGPT_PLAN_DIR for personal use");
  const providers = new Map([["chatgpt", await makeProvider("chatgpt", origin.origin, env)]]);
  return { origin, frame, providers };
}

async function readPrompt(request) {
  let size = 0;
  const bytes = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 48000) throw new Error("Prompt too large");
    bytes.push(chunk);
  }
  const { messages } = JSON.parse(Buffer.concat(bytes).toString("utf8"));
  if (!Array.isArray(messages) || messages.length !== 2 || messages[0]?.role !== "system" || messages[1]?.role !== "user"
      || messages.some(item => typeof item.content !== "string" || !item.content.trim())
      || messages[0].content.length > 12000 || messages[1].content.length > 4000) throw new Error("Invalid prompt");
  return messages.map(({ role, content }) => ({ role, content }));
}

// One short-lived memory store for a single Node process. No provider tokens or
// prompts in URLs, logs, or the frame. Sign-in tickets are consumed exactly once.
export function gateway({ origin, frame, launcher, providers, limit = 100, perUser = 10 }) {
  const pending = new Map(), tickets = new Map(), sessions = new Map(), counts = new Map();
  const cookie = origin.protocol === "https:" ? "__Host-smgen-oauth" : "smgen-oauth";
  const flags = "; Path=/; HttpOnly; SameSite=Lax" + (origin.protocol === "https:" ? "; Secure" : "");
  let total = 0, reset = Date.now() + 60 * minute;
  function prune() {
    for (const map of [pending, tickets, sessions])
      for (const [key, item] of map) if (item.until <= Date.now()) map.delete(key);
    if (Date.now() >= reset) {
      counts.clear();
      total = 0;
      reset = Date.now() + 60 * minute;
    }
  }
  const timer = setInterval(prune, minute);
  timer.unref();
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    const send = (status, body = {}) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    // Only fixed guidance goes to the popup. Never echo parameters or exceptions.
    const popupError = (status, message) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>SMGen Assistant · Sign-in</title>
<main><h1>Sign-in couldn't finish</h1><p>${message}</p>
<p>Close this window and return to SMGen Assistant.</p></main></html>`);
    };
    const redirect = target => {
      res.writeHead(303, { Location: target });
      res.end();
    };
    try {
      if (req.headers.host !== origin.host) return send(403);
      if (launcher && await launcher.handle(req, res, origin)) return;
      const { pathname, searchParams } = new URL(req.url, origin);
      const [, id, action, ...extra] = pathname.split("/");
      const provider = providers.get(id);
      if (extra.length || !provider) return send(404);
      prune();
      if (req.method === "GET" && action === "login") {
        const targetFrame = launcher ? launcher.frames.get(searchParams.get("frame")) : frame;
        if (!targetFrame || (searchParams.has("frame") && searchParams.get("frame") !== targetFrame.href))
          return popupError(403, launcher
            ? "This site is no longer connected. Open it again from the local launcher and keep that tab open."
            : "This documentation site does not match the configured Assistant address.");
        const channel = searchParams.get("channel");
        if (!/^[a-f0-9-]{36}$/.test(channel || ""))
          return popupError(400, "The sign-in link is incomplete. Start a new sign-in from the model picker.");
        if (pending.size >= 256 || tickets.size + sessions.size >= 512)
          return popupError(429, "Too many sign-ins are open. Wait a few minutes before trying again.");
        const tx = { id, channel, frame: targetFrame, state: secret(), binding: secret(), nonce: secret(), verifier: secret(), until: Date.now() + 3 * minute };
        let target;
        try {
          target = await provider.start(tx);
        } catch (error) {
          if (error.status === 429) return popupError(429, "OpenAI is busy. Wait a few minutes and try again.");
          return popupError(502, "The launcher could not start OpenAI sign-in. Check your connection to auth.openai.com and try again.");
        }
        pending.set(tx.state, tx);
        res.setHeader("Set-Cookie", cookie + "=" + tx.binding + "; Max-Age=180" + flags);
        return redirect(target);
      }
      if (req.method === "GET" && action === "callback") {
        const tx = pending.get(searchParams.get("state"));
        if (!tx || tx.id !== id || searchParams.getAll("state").length !== 1)
          return popupError(403, "This sign-in request expired or is no longer valid. Start a new sign-in from the model picker.");
        if (!(req.headers.cookie || "").split(/;\s*/).includes(cookie + "=" + tx.binding))
          return popupError(403, "The sign-in cookie is missing or changed. Allow cookies for the local launcher and try again in the same browser.");
        pending.delete(tx.state);
        res.setHeader("Set-Cookie", cookie + "=; Max-Age=0" + flags);
        const result = new URL(tx.frame);
        const params = new URLSearchParams({ "smgen-cloud": tx.channel });
        try {
          const account = await provider.finish(tx, searchParams);
          const ticket = secret();
          tickets.set(ticket, { id, account, frame: tx.frame.href, until: Date.now() + minute });
          params.set("ticket", ticket);
        } catch (error) {
          // Pass only known status codes to the popup, never provider diagnostics.
          if (["plan", "model"].includes(error.reason)) params.set("reason", error.reason);
        }
        result.hash = params.toString();
        return redirect(result.href);
      }
      const source = launcher ? launcher.frames.get(req.headers["x-smgen-frame"]) : frame;
      const caller = launcher ? origin.origin : frame.origin;
      if (!source || req.headers.origin !== caller) return send(403);
      res.setHeader("Access-Control-Allow-Origin", caller);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      if (req.method === "OPTIONS") return send(204);
      if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return send(400);
      const key = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      if (action === "session") {
        const ticket = tickets.get(key);
        if (!ticket || ticket.id !== id || ticket.frame !== source.href) return send(401);
        tickets.delete(key);
        if (!ticket.account.plan || !ticket.account.model || ticket.account.expires <= Date.now()) return send(403);
        const session = secret();
        sessions.set(session, { ...ticket, until: Math.min(ticket.account.expires ?? Infinity, Date.now() + 30 * minute) });
        return send(200, { session, billing: "plan", model: ticket.account.displayName || ticket.account.model });
      }
      const record = sessions.get(key);
      if (!record || record.id !== id || record.frame !== source.href) return send(401);
      if (action === "logout") {
        sessions.delete(key);
        return send(200);
      }
      if (action !== "answer") return send(404);
      const messages = await readPrompt(req).catch(() => null);
      if (!messages) return send(400);
      if (sessions.get(key) !== record || record.until <= Date.now()) return send(401);
      const used = counts.get(record.account.who) || 0;
      if (used >= perUser || total >= limit) return send(429);
      counts.set(record.account.who, used + 1);
      total++;
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      const answer = await provider.answer(record.account, messages, AbortSignal.any([controller.signal, AbortSignal.timeout(80000)]));
      if (!answer || typeof answer !== "string" || answer.length > 16000) return send(502);
      return send(200, { answer });
    } catch (error) {
      if (res.destroyed || res.headersSent) return;
      if (req.method === "GET" && /^\/chatgpt\/(login|callback)(?:\?|$)/.test(req.url))
        return popupError(502, "The launcher could not prepare sign-in. Restart it with Node.js 20 or newer and try again.");
      send(error.status === 429 ? 429 : 502);
    }
  });
  server.on("close", () => clearInterval(timer));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const settings = await configure(process.env);
  const port = Number(settings.origin.port);
  if (!port) throw new Error("Specify the port of your loopback service");
  gateway(settings).listen(port, "127.0.0.1", () => console.log("SMGen cloud service listening on 127.0.0.1:" + port));
}
