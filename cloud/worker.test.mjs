import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "./worker.mjs";
import { secret } from "./oidc.mjs";

const origin = "https://accounts.example.org";
for (const id of ["chatgpt", "claude", "gemini"]) {
  test(id + " Worker binds callbacks to one browser and finishes without opening a chat", async () => {
    const env = { OAUTH_ORIGIN: origin, OAUTH_COOKIE_KEY: secret(), [id.toUpperCase() + "_CLIENT_ID"]: "id",
      [id.toUpperCase() + "_CLIENT_SECRET"]: "server-only" };
    let tx, calls = 0;
    const mock = async (provider, base, credentials) => {
      assert.equal(provider, id);
      assert.equal(base, origin);
      assert.equal(credentials.clientSecret, "server-only");
      return {
        start(transaction) {
          tx = transaction;
          return "https://accounts.example.org/test?state=" + tx.state;
        },
        finish(transaction, params) {
          for (const key of Object.keys(tx)) assert.equal(transaction[key], tx[key]);
          assert.equal(params.get("code"), "single-use");
          calls++;
        }
      };
    };
    const go = (action, cookie = "", method = "GET", domain = origin) =>
      handle(new Request(domain + "/" + id + "/" + action, { method, headers: { cookie } }), env, mock);
    for (const action of ["answer", "session", "login", "callback", "logout"])
      assert.equal((await go(action, "", "POST")).status, 404);
    assert.equal((await go("login?redirect=https://other.example.org")).status, 400);
    assert.equal((await go("login", "", "GET", "https://other.example.org")).status, 403);
    assert.equal((await go("answer")).status, 404);
    const response = await go("login");
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const sealed = response.headers.get("set-cookie");
    assert.match(sealed, /Secure; HttpOnly; SameSite=Lax/);
    assert(!sealed.includes(tx.verifier));
    const cookie = sealed.split(";")[0];
    const path = "callback?state=" + tx.state + "&code=single-use";
    assert.equal((await go(path)).status, 403);
    assert.equal((await go(path.replace(tx.state, "other"), cookie)).status, 403);
    assert.equal((await go(path + "&error=access_denied", cookie)).status, 400);
    assert.equal((await go(path + "&code=other", cookie)).status, 400);
    assert.equal(calls, 0);
    const success = await go(path + "&next=https://other.example.org", cookie);
    assert.equal(calls, 1);
    assert.equal(success.status, 200);
    assert.equal(success.headers.get("location"), null);
    assert.match(success.headers.get("set-cookie"), /Max-Age=0/);
    assert(!JSON.stringify([...success.headers]).includes("single-use"));
    assert.equal(await success.text(), "Identity verified. You can close this window.");
  });
}

test("an explicit hosted relay accepts only configured frames and a fixed client", async () => {
  const site = "https://docs.example.com";
  const frame = site + "/project/__smgen-assistant/frame.html";
  const env = { OAUTH_ORIGIN: origin, OAUTH_COOKIE_KEY: secret(), CHATGPT_PLAN: "direct",
    CHATGPT_CLIENT_ID: "fixed", CHATGPT_SESSIONS: {}, ASSISTANT_FRAMES: [frame] };
  const route = (action, page = frame) => origin + "/chatgpt/" + action + "?" + new URLSearchParams({ frame: page });
  const ready = (settings, from = site, page = frame) => handle(new Request(route("ready", page), {
    headers: { Origin: from }
  }), settings);
  for (const override of [{ CHATGPT_CLIENT_ID: "dynamic_agent_client" }, { CHATGPT_PLAN: undefined },
    { CHATGPT_SESSIONS: undefined }, { OAUTH_COOKIE_KEY: "bad" }]) {
    assert.equal((await ready({ ...env, ...override })).status, 404);
  }
  const result = await ready(env);
  assert.deepEqual(await result.json(), { chatgpt: "plan" });
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), site);
  assert.equal((await ready(env, "https://other.example.org")).status, 403);
  assert.equal((await ready(env, site, site + "/other/__smgen-assistant/frame.html")).status, 403);
  assert.equal((await handle(new Request(route("grant"), { method: "POST" }), env)).status, 404);
  const post = (token, body) => handle(new Request(route("answer"), { method: "POST", body,
    headers: { Origin: site, Authorization: "Bearer " + token, "Content-Type": "application/json" } }), env);
  assert.equal((await post("raw-api-token", "{}")).status, 401);
  env.CHATGPT_SESSIONS.idFromString = id => id;
  const token = "a".repeat(64) + "." + secret();
  assert.equal((await post(token, '{"messages":[]}')).status, 400);
  assert.equal((await post(token, "x".repeat(48001))).status, 400);
});

test("a hosted client must be authorized separately and never uses loopback registration", async () => {
  const { identity } = await import("./oidc.mjs");
  const setup = { hostedPlan: true, client: "fixed" };
  for (const settings of [{ ...setup, client: "dynamic_agent_client" }, { ...setup, registrationInfo: {} },
    { hostedPlan: true }]) await assert.rejects(identity("chatgpt", origin, settings), /registered HTTPS/);
  await assert.rejects(identity("claude", origin, setup), /registered HTTPS/);
  await assert.rejects(identity("chatgpt", "http://127.0.0.1:8790", setup), /registered HTTPS/);
  const issuer = "https://auth.openai.com";
  const provider = await identity("chatgpt", origin, setup, async () => Response.json({
    issuer, token_endpoint: issuer + "/token", authorization_endpoint: issuer + "/authorize", jwks_uri: issuer + "/keys"
  }));
  const next = new URL(await provider.start({ nonce: secret(), verifier: secret(), state: secret() }));
  const params = next.searchParams;
  assert.equal(params.get("client_id"), "fixed");
  assert.equal(params.get("redirect_uri"), origin + "/chatgpt/callback");
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.equal(params.get("resource"), "https://api.openai.com/v1");
  assert.match(params.get("scope"), /resource.invoke chatgpt.tokens.use.direct/);
  assert.doesNotMatch(params.get("scope"), /offline_access/);
  assert(!params.has("ext_agent_host_id"));
});
