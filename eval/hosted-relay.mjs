// Optional Node 22+ integration test. Miniflare runs the bundled Worker and
// Durable Object locally. Every provider endpoint below is a test double.
import { Miniflare } from "miniflare";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { build } from "esbuild";
import assert from "node:assert/strict";
const origin = "https://login.example.org";
const site = "https://site.example.org";
const frame = site + "/smgen-assistant/__smgen-assistant/frame.html";
const base = origin + "/chatgpt/";
const issuer = "https://auth.openai.com";
const { privateKey, publicKey } = await generateKeyPair("RS256");
let nonce,
  challenge,
  exchanged = 0,
  answers = 0,
  scope = "resource.invoke chatgpt.tokens.use.direct";
const bundle = await build({
  entryPoints: ["cloud/worker.mjs"],
  platform: "browser",
  format: "esm",
  bundle: true,
  write: false,
});
const mf = new Miniflare({
  modules: true,
  script: bundle.outputFiles[0].text,
  compatibilityDate: "2026-01-01",
  durableObjects: { CHATGPT_SESSIONS: { className: "ChatGPTSession", useSQLite: true } },
  bindings: {
    OAUTH_ORIGIN: origin,
    OAUTH_COOKIE_KEY: randomBytes(32).toString("base64url"),
    CHATGPT_PLAN: "direct",
    ASSISTANT_FRAMES: [frame, site + "/other/__smgen-assistant/frame.html"],
    CHATGPT_CLIENT_ID: "app-id",
    CHATGPT_CLIENT_SECRET: "private",
  },
  outboundService: async (r) => {
    if (r.url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
      });
    if (r.url === issuer + "/keys")
      return Response.json({ keys: [{ ...(await exportJWK(publicKey)), alg: "RS256", kid: "1" }] });
    if (r.url === issuer + "/token") {
      const data = Object.fromEntries(new URLSearchParams(await r.text()));
      assert.equal(data.code, "code");
      assert.equal(data.client_secret, "private");
      assert.equal(data.client_id, "app-id");
      assert.equal(data.resource, "https://api.openai.com/v1");
      assert.equal(data.redirect_uri, base + "callback");
      assert.equal(challenge, createHash("sha256").update(data.code_verifier).digest("base64url"));
      exchanged++;
      const id_token = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: "RS256", kid: "1" })
        .setSubject("reader")
        .setIssuer(issuer)
        .setAudience("app-id")
        .setIssuedAt()
        .setExpirationTime("2m")
        .sign(privateKey);
      return Response.json({ id_token, access_token: "not-for-browser", expires_in: 1200, scope });
    }
    assert.equal(r.headers.get("authorization"), "Bearer not-for-browser");
    if (r.url === "https://api.openai.com/v1/models")
      return Response.json({ models: [{ visibility: "list", slug: "mock-model" }] });
    if (r.url === "https://api.openai.com/v1/responses") {
      const body = await r.json();
      assert.equal(body.store, false);
      assert.equal(body.model, "mock-model");
      assert.equal(body.stream, true);
      answers++;
      return new Response(
        'data: {"type":"response.output_text.delta","delta":"Test answer."}\n\ndata: {"type":"response.completed"}\n\n',
      );
    }
    throw new Error("Unexpected endpoint");
  },
});
try {
  const route = (action, f = frame) => base + action + "?" + new URLSearchParams({ frame: f });
  const ready = await mf.dispatchFetch(route("ready"), { headers: { origin: site } });
  assert.equal(ready.status, 200);
  const auth = async () => {
    const start = await mf.dispatchFetch(route("login") + "&channel=" + randomUUID(), { redirect: "manual" });
    assert.equal(start.status, 303);
    const cookie = start.headers.get("set-cookie").split(";")[0];
    const params = new URL(start.headers.get("location")).searchParams;
    assert.equal(params.get("client_id"), "app-id");
    assert(!params.has("ext_agent_host_id"));
    assert(!params.get("scope").includes("offline_access"));
    nonce = params.get("nonce");
    challenge = params.get("code_challenge");
    const cb = base + "callback?" + new URLSearchParams({ code: "code", iss: issuer, state: params.get("state") });
    assert.equal((await mf.dispatchFetch(cb, { redirect: "manual" })).status, 403);
    const returned = await mf.dispatchFetch(cb, { redirect: "manual", headers: { cookie } });
    assert.equal(returned.status, 303);
    const result = new URL(returned.headers.get("location"));
    assert.equal(result.origin + result.pathname, frame);
    assert(!result.href.includes("not-for-browser"));
    return new URLSearchParams(result.hash.slice(1));
  };
  const done = await auth();
  const ticket = done.get("ticket");
  assert(ticket, done.get("reason"));
  const messages = [
    { role: "system", content: "Docs" },
    { role: "user", content: "Question?" },
  ];
  const post = (action, token, f = frame, from = site) =>
    mf.dispatchFetch(route(action, f), {
      method: "POST",
      headers: { origin: from, authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ messages }),
    });
  assert.equal((await post("session", ticket, frame, "https://evil.example.org")).status, 403);
  assert.equal((await post("session", ticket, site + "/other/__smgen-assistant/frame.html")).status, 401);
  const race = await Promise.all([post("session", ticket), post("session", ticket)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 401]);
  const info = await race.find((r) => r.ok).json();
  assert.equal(info.billing, "plan");
  assert(!JSON.stringify(info).includes("not-for-browser"));
  const response = await post("answer", info.session);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: "Test answer." });
  assert.equal(answers, 1);
  assert.equal((await post("logout", info.session)).status, 200);
  assert.equal((await post("answer", info.session)).status, 401);
  scope = "openid profile";
  assert.equal((await auth()).get("reason"), "plan");
  assert.equal(exchanged, 2);
  console.log(
    "Miniflare: hosted PKCE, token verification, one-use ticket race, source-bound relay, SSE, logout, scope denial passed",
  );
} finally {
  await mf.dispose();
}
