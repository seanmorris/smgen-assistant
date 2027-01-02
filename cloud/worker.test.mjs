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
