import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { generateKeyPair, SignJWT } from "jose";
import { gateway, configure } from "./server.mjs";
import { checked, identity } from "./oidc.mjs";
import { makeProvider, secret } from "./providers.mjs";

const origin = new URL("https://service.example.org");
const frame = new URL("https://docs.example.org/project/__smgen-assistant/frame.html");
const messages = [{ role: "system", content: "Documentation" }, { role: "user", content: "Question" }];

test("sign-in binds state, browser and provider, consumes tickets once and limits account spending", async t => {
  let answers = 0;
  const stub = {
    start: tx => "https://accounts.example.org/?state=" + tx.state,
    finish: async () => ({ who: "reader", plan: true, model: "model-id", displayName: "My model", token: "keep-out-of-the-browser" }),
    answer: async (account, prompt) => {
      assert.equal(account.token, "keep-out-of-the-browser");
      assert.deepEqual(prompt, messages);
      answers++;
      return "Test answer";
    }
  };
  const server = gateway({ frame, origin, providers: new Map([["chatgpt", stub], ["claude", stub]]), perUser: 1 });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  // Match the direct listener's Host header while simulating a locally forwarded gateway.
  const local = "http://127.0.0.1:" + server.address().port;
  origin.host = new URL(local).host;
  const request = (path, headers = {}, body) => fetch(local + path, {
    redirect: "manual", headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {})
  });
  const channel = randomUUID();
  const started = await request("/chatgpt/login?channel=" + channel);
  assert.equal(started.status, 303);
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  const cookie = started.headers.get("set-cookie").split(";")[0];
  assert.match(started.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Secure/);
  const callback = "/chatgpt/callback?code=test&state=" + state;
  const missingCookie = await request(callback);
  assert.equal(missingCookie.status, 403);
  assert.match(await missingCookie.text(), /cookie is missing or changed/);
  assert.equal((await request(callback + "tampered", { cookie })).status, 403);
  assert.equal((await request(callback.replace("chatgpt", "claude"), { cookie })).status, 403);
  assert.equal((await request(callback + "&state=" + state, { cookie })).status, 403);
  const response = await request(callback, { cookie });
  assert.equal(response.status, 303);
  assert.equal((await request(callback, { cookie })).status, 403);
  const returned = new URL(response.headers.get("location"));
  assert.equal(returned.origin + returned.pathname, frame.href);
  assert(!returned.href.includes("keep-out"));
  const params = new URLSearchParams(returned.hash.slice(1));
  assert.equal(params.get("smgen-cloud"), channel);
  const headers = { origin: frame.origin, authorization: "Bearer " + params.get("ticket"), "content-type": "application/json" };
  assert.equal((await request("/chatgpt/session", { ...headers, origin: "https://wrong.example.org" }, {})).status, 403);
  const result = await (await request("/chatgpt/session", headers, {})).json();
  assert.deepEqual(Object.keys(result), ["session", "billing", "model"]);
  assert.equal(result.model, "My model");
  assert.equal(result.billing, "plan");
  assert.equal((await request("/chatgpt/session", headers, {})).status, 401);
  headers.authorization = "Bearer " + result.session;
  assert.equal((await request("/claude/answer", headers, { messages })).status, 401);
  assert.equal((await request("/chatgpt/answer", headers, { messages: [] })).status, 400);
  assert.deepEqual(await (await request("/chatgpt/answer", headers, { messages })).json(), { answer: "Test answer" });
  assert.equal((await request("/chatgpt/answer", headers, { messages })).status, 429);
  assert.equal((await request("/chatgpt/logout", headers, {})).status, 200);
  assert.equal((await request("/chatgpt/answer", headers, { messages })).status, 401);
  assert.equal(answers, 1);
});

for (const name of ["chatgpt", "claude", "gemini", "plan"]) {
  test(name + " verifies issuer, audience, expiry, nonce and PKCE", async t => {
    const plan = name === "plan";
    const id = plan ? "chatgpt" : name;
    const alg = id === "claude" ? "ES256" : "RS256";
    const { privateKey, publicKey } = await generateKeyPair(alg);
    const env = plan ? { CHATGPT_PLAN_DIR: await mkdtemp(join(tmpdir(), "sa-plan-")) } : {
      client: "client", clientSecret: "secret"
    };
    if (plan) t.after(() => rm(env.CHATGPT_PLAN_DIR, { force: true, recursive: true }));
    const tx = { state: secret(), nonce: secret(), verifier: secret() };
    let issuer, expectedNonce = "wrong", scope = "openid", calls = 0, expiry = "2m";
    const fetcher = async (url, init) => {
      assert.equal(init.redirect, "manual");
      if (url.includes(".well-known")) {
        issuer = url.split("/.well-known")[0];
        return Response.json({ issuer, authorization_endpoint: "https://login.example/auth",
          token_endpoint: "https://login.example/token", jwks_uri: "https://login.example/keys" });
      }
      if (url === "https://login.example/token") {
        const data = id === "claude" ? JSON.parse(init.body) : Object.fromEntries(init.body);
        assert.equal(data.code_verifier, tx.verifier);
        assert.equal(data.client_id, "client");
        assert.equal(data.client_secret, plan ? undefined : "secret");
        const token = await new SignJWT({ nonce: expectedNonce }).setProtectedHeader({ alg })
          .setSubject("reader").setIssuer(issuer).setAudience("client").setIssuedAt().setExpirationTime(expiry).sign(privateKey);
        return Response.json({ id_token: token, access_token: "user-token", scope, expires_in: 900 });
      }
      if (url.endsWith("/models")) {
        assert.equal(init.headers.Authorization, "Bearer user-token");
        return Response.json({ models: [
          { visibility: "hidden", slug: "private" }, { visibility: "list", slug: "fixed", display_name: "Eligible model" }
        ] });
      }
      calls++;
      const body = JSON.parse(init.body);
      assert.match(init.body, /Documentation/);
      assert.match(init.body, /Question/);
      if (plan) {
        assert.equal(init.headers.Authorization, "Bearer user-token");
        assert.equal(body.store, false);
        assert.equal(body.stream, true);
        assert.equal(body.model, "fixed");
        return new Response('data: {"type":"response.output_text.delta","delta":"Test answer"}\n\ndata: {"type":"response.completed"}\n\n');
      }
      assert.fail("Unexpected request");
    };
    const make = base => plan ? makeProvider(id, base, env, fetcher, () => publicKey)
      : identity(id, base, env, fetcher, () => publicKey);
    if (plan) await assert.rejects(make("https://host.example.org"), /loopback/);
    const provider = await make("http://127.0.0.1:8900");
    const login = new URL(await provider.start(tx));
    assert.equal(login.searchParams.get("state"), tx.state);
    assert.equal(login.searchParams.get("code_challenge"), createHash("sha256").update(tx.verifier).digest("base64url"));
    assert.equal(login.searchParams.get("client_id"), plan ? "dynamic_agent_client" : "client");
    const params = new URLSearchParams({ iss: issuer, code: "code", client_id: "client" });
    if (plan) {
      assert.equal(login.searchParams.get("resource"), "https://api.openai.com/v1");
      assert(login.searchParams.get("scope").includes("chatgpt.tokens.use.direct"));
      assert.equal(login.searchParams.get("redirect_uri"), "http://127.0.0.1:8900/chatgpt/callback");
      await assert.rejects(provider.finish(tx, new URLSearchParams("code=x&client_id=dynamic_agent_client")), /declined/);
      await assert.rejects(provider.finish(tx, new URLSearchParams("code=x&client_id=a&client_id=b")), /declined/);
    }
    await assert.rejects(provider.finish(tx, params), /Invalid identity/);
    expectedNonce = tx.nonce;
    expiry = "1m ago";
    await assert.rejects(provider.finish(tx, params), /exp/);
    expiry = "2m";
    if (plan) await assert.rejects(provider.finish(tx, params), /Plan usage/);
    scope = "openid resource.invoke chatgpt.tokens.use.direct";
    const account = await provider.finish(tx, params);
    if (!plan) { assert.equal(account, undefined); assert.equal(calls, 0); return; }
    assert.equal(await provider.answer(account, messages, new AbortController().signal), "Test answer");
    assert.equal(calls, 1);
    if (plan) {
      const again = await make("http://127.0.0.1:8900");
      const returning = new URL(await again.start(tx));
      assert.equal(returning.searchParams.get("client_id"), "client");
      assert.equal(returning.searchParams.get("ext_agent_host_id"), login.searchParams.get("ext_agent_host_id"));
    }
  });
}

test("a hosted listener cannot take model requests", async () => {
  await assert.rejects(configure({ CLOUD_ORIGIN: "https://host.example.org", ASSISTANT_FRAME: frame.href,
    CHATGPT_PLAN_DIR: "/unused" }), /loopback/);
});

test("provider requests reject redirects, including on Workers", async () => {
  let calls = 0;
  await assert.rejects(checked(async (url, options) => {
    calls++;
    assert.equal(options.redirect, "manual");
    return Response.redirect("https://other.example.org");
  }, "https://accounts.google.com/test"), /Provider request failed/);
  assert.equal(calls, 1);
});

test("offline discovery leaves the launcher running and retries from a fresh login", async t => {
  const directory = await mkdtemp(join(tmpdir(), "smgen-login-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let requests = 0;
  const fetcher = async () => {
    if (++requests === 1) throw new Error("private error details");
    const issuer = "https://auth.openai.com";
    return Response.json({ issuer, authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token", jwks_uri: issuer + "/keys" });
  };
  const local = new URL("http://127.0.0.1/");
  const providers = new Map();
  const server = gateway({ frame, origin: local, providers });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  local.port = server.address().port;
  providers.set("chatgpt", await makeProvider("chatgpt", local.origin, { CHATGPT_PLAN_DIR: directory }, fetcher));
  assert.equal(requests, 0);
  const login = () => fetch(new URL("/chatgpt/login?channel=" + randomUUID(), local), { redirect: "manual" });
  const offline = await login();
  assert.equal(offline.status, 502);
  assert.equal(offline.headers.get("set-cookie"), null);
  const html = await offline.text();
  assert.match(html, /Check your connection to auth.openai.com/);
  assert.doesNotMatch(html, /private error details/);
  const retry = await login();
  assert.equal(retry.status, 303);
  assert.equal(new URL(retry.headers.get("location")).origin, "https://auth.openai.com");
  assert.equal(requests, 2);
});
