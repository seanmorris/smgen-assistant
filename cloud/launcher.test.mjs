import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { launcher, siteRoot } from "./launcher.mjs";
import { gateway } from "./server.mjs";

test("launcher accepts HTTPS site roots and local previews only", () => {
  assert.equal(siteRoot("https://manual.example.org/docs").href, "https://manual.example.org/docs/");
  assert.equal(siteRoot("http://127.0.0.1:8100").href, "http://127.0.0.1:8100/");
  for (const site of ["data:text/html,x", "file:///a", "http://example.org/", "https://example.org/#anchor",
    "https://user@example.org/", "https://example.org/?key=value", "http://127.0.0.1:8790/"]) {
    assert.throws(() => siteRoot(site));
  }
});

test("only the local tab can attach sites and each ticket and session are bound to one Assistant frame", async t => {
  const origin = new URL("http://127.0.0.1/");
  const provider = {
    start: tx => origin.origin + "/chatgpt/callback?state=" + tx.state,
    finish: async () => ({ plan: true, model: "eligible", who: "local" })
  };
  const server = gateway({ origin, providers: new Map([["chatgpt", provider]]), launcher: launcher() });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  origin.port = server.address().port;
  const request = (path, init) => fetch(new URL(path, origin), { redirect: "manual", ...init });
  const site = "https://docs.example.com/one/";
  const open = (value, from = origin.origin) => request("/open", {
    method: "POST", headers: { Origin: from }, body: new URLSearchParams({ site: value })
  });
  const login = frame => request("/chatgpt/login?" + new URLSearchParams({ channel: randomUUID(), frame }));
  assert.equal((await open(site, "https://docs.example.com")).status, 403);
  const stale = await login(site + "__smgen-assistant/frame.html");
  assert.equal(stale.status, 403);
  assert.match(stale.headers.get("content-type"), /^text\/html/);
  assert.match(await stale.text(), /Open it again from the local launcher/);
  const first = await (await open(site)).json();
  const second = await (await open("https://docs.example.com/two/")).json();
  const third = await (await open("https://internal.example.net/")).json();
  const malformed = await request("/chatgpt/login?" + new URLSearchParams({ channel: "private-value", frame: first.frame }));
  assert.equal(malformed.status, 400);
  const message = await malformed.text();
  assert.match(message, /sign-in link is incomplete/);
  assert.doesNotMatch(message, /private-value/);
  const started = await login(first.frame);
  assert.equal(started.status, 303);
  const callback = await request(started.headers.get("location"), {
    headers: { Cookie: started.headers.get("set-cookie").split(";")[0] }
  });
  const result = new URL(callback.headers.get("location"));
  assert.equal(result.origin + result.pathname, first.frame);
  const ticket = new URLSearchParams(result.hash.slice(1)).get("ticket");
  const post = (path, scope, credential, from = origin.origin) => request("/chatgpt/" + path, {
    method: "POST", body: "{}", headers: { Authorization: "Bearer " + credential, "Content-Type": "application/json",
      Origin: from, "X-SMGen-Frame": scope.frame }
  });
  assert.equal((await post("session", first, ticket, first.origin)).status, 403);
  assert.equal((await post("session", second, ticket)).status, 401);
  assert.equal((await post("session", third, ticket)).status, 401);
  const { session } = await (await post("session", first, ticket)).json();
  assert(session);
  assert.equal((await post("session", first, ticket)).status, 401);
  assert.equal((await post("logout", second, session)).status, 401);
  assert.equal((await post("answer", third, session)).status, 401);
  assert.equal((await post("logout", first, session)).status, 200);
});

test("the Node launcher can generate a sign-in secret without a global Web Crypto binding", () => {
  const script = `
    delete globalThis.crypto;
    const { secret } = await import(${JSON.stringify(new URL("./providers.mjs", import.meta.url).href)});
    if (secret().length !== 43 || !globalThis.crypto.subtle) throw Error("Missing Web Crypto");
  `;
  execFileSync(process.execPath, ["--input-type=module", "--eval", script]);
});
