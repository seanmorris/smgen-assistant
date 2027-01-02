// Exercise a static deployment in Playwright without a login server, API key or live network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { defaultCloud, providers } from "../src/shared/cloud.mjs";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
const base = "https://docs.example.org/manual/";
const assets = base + "__smgen-assistant/";
const router = "https://openrouter.ai";
const key = "example-only-random-key";
const digest = value => createHash("sha256").update(value).digest();
const failures = [];
const attempts = [];
const prompts = [];
let flow = "denied", outcome = "stop", exchanges = 0;
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 }, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"
  });
  context.setDefaultTimeout(10000);
  await context.addInitScript(() => {
    const open = window.open.bind(window);
    window.open = (url, target, features) => {
      window.requestedPopup = features;
      return open(url, target, features);
    };
  });
  context.on("page", page => page.on("pageerror", error => failures.push(error.message)));
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      assert(!url.href.includes(key));
      if (url.href === base) return route.fulfill({ contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width"><script defer src="./__smgen-assistant/loader.js"></script>' });
      if (url.href.startsWith(assets)) {
        const name = url.pathname.split("__smgen-assistant/")[1];
        if (name === "config.json") return route.fulfill({ json: {
          title: "Ask SMGen", greeting: "Welcome", models: [{ id: "small", label: "Qwen 2.5" }],
          retrieval: { maxChunks: 2, maxCharacters: 3000 }, cloud: defaultCloud
        } });
        if (name === "corpus.json") return route.fulfill({ json: { chunks: [{
          id: "intro", sourceId: "intro", title: "Getting Started", heading: "Create a Site",
          url: "/manual/index.html#install", content: "Run `smgen init` to create a site. Then run `smgen build`."
        }] } });
        assert.match(name, /^(?:chunks\/)?[\w.-]+\.(js|html|css|svg)$/);
        assert(!name.includes("engine"));
        const contentType = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" }[name.split(".").pop()];
        return route.fulfill({ contentType, body: await readFile(new URL("../dist/browser/" + name, import.meta.url)) });
      }
      assert.equal(url.origin, router);
      if (url.pathname === "/auth") {
        const params = url.searchParams;
        const callback = new URL(params.get("callback_url"));
        assert.equal(callback.origin + callback.pathname, assets + "frame.html");
        assert.equal(params.get("code_challenge_method"), "S256");
        assert.equal(params.get("expiration"), "1-hour");
        assert.equal(params.get("limit"), "1");
        assert(!params.has("code_verifier"));
        assert(!url.href.includes("smgen+init"));
        assert(!attempts.some(item => item.get("state") === params.get("state") ||
          item.get("code_challenge") === params.get("code_challenge")));
        attempts.push(params);
        if (flow === "waiting") return route.fulfill({ contentType: "text/html", body: "Waiting for sign-in" });
        if (flow === "denied") callback.searchParams.set("error", "denied");
        else {
          callback.searchParams.set("state", flow === "invalid" ? "tampered" : params.get("state"));
          callback.searchParams.set("code", "test-code");
        }
        return route.fulfill({ contentType: "text/html", body: "<script>location.replace(" + JSON.stringify(callback.href) + ")</script>" });
      }
      const headers = { "access-control-allow-origin": new URL(base).origin,
        "access-control-allow-headers": "Content-Type, Authorization", "access-control-allow-methods": "POST" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      assert.equal(request.method(), "POST");
      assert(!request.headers().referer);
      const body = request.postDataJSON();
      if (url.pathname === "/api/v1/auth/keys") {
        assert.equal(body.code, "test-code");
        assert.equal(body.code_challenge_method, "S256");
        assert.equal(digest(body.code_verifier).toString("base64url"), attempts.at(-1).get("code_challenge"));
        assert(!request.headers().authorization);
        exchanges++;
        return route.fulfill({ headers, json: { key } });
      }
      assert.equal(url.pathname, "/api/v1/chat/completions");
      assert.equal(request.headers().authorization, "Bearer " + key);
      assert.equal(body.provider.data_collection, "deny");
      assert.deepEqual(body.messages.map(item => item.role), ["system", "user"]);
      assert.match(body.messages[0].content, /smgen init/);
      assert(!request.postData().includes("local-only"));
      prompts.push(body);
      if (outcome === "expired") return route.fulfill({ status: 401, headers, json: {} });
      const content = outcome === "stop" ? "- Run `smgen init` to create a site." : "partial text";
      return route.fulfill({ headers, json: { choices: [{ finish_reason: outcome, message: { content } }] } });
    } catch (error) {
      failures.push(error.message);
      return route.abort();
    }
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.locator(".smgen-assistant-launcher").click();
  const f = page.frameLocator("iframe");
  const picker = f.locator("#model-select");
  const ask = f.locator("#submit");
  const input = f.locator("#question");
  const account = f.locator("#cloud-account");
  await f.locator("#question:enabled").waitFor();
  assert.equal(await picker.inputValue(), "smgen:docs");
  assert.deepEqual(await picker.locator("option").evaluateAll(items => items.map(item => item.value)),
    ["small", "smgen:docs", "smgen:chatgpt", "smgen:claude", "smgen:gemini"]);
  await input.fill("local-only smgen init");
  await ask.click();
  await f.locator(".sources").waitFor();
  await picker.selectOption("smgen:chatgpt");
  await input.fill("How do I create a site?");
  assert(await ask.isDisabled());
  await f.locator("#cloud-review").click();
  await f.locator("dialog[open]").waitFor();
  await f.locator("dialog header button").click();
  assert.equal(attempts.length, 0);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/browser-signin.png" });
  for (flow of ["denied", "invalid", "waiting"]) {
    await account.click();
    if (flow === "waiting") {
      await account.filter({ hasText: "Cancel" }).click();
    } else await f.locator("#cloud-notice").filter({ hasText: "cancelled" }).waitFor();
    assert(await ask.isDisabled());
    assert.equal(exchanges, 0);
  }
  flow = "success";
  await account.click();
  await account.filter({ hasText: "Disconnect" }).waitFor();
  const features = await picker.evaluate(() => window.requestedPopup);
  const dimensions = new URLSearchParams(features.replaceAll(",", "&"));
  assert.equal(dimensions.get("popup"), "yes");
  assert(dimensions.has("noopener") && dimensions.has("noreferrer"));
  assert(Number(dimensions.get("width")) < Number(dimensions.get("height")));
  assert.equal(prompts.length, 0);
  assert.equal(await f.locator("#cloud-notice a").getAttribute("href"), router + "/keys/" + digest(key).toString("hex"));
  for (const choice of providers) {
    await picker.selectOption("smgen:" + choice.id);
    await input.fill("How do I create a site?");
    await ask.click();
    await f.locator("#submit:enabled").waitFor();
    assert.equal(prompts.at(-1).model, choice.model);
    assert.match(await f.locator("article.assistant").last().innerText(), /smgen init/);
  }
  assert.equal(exchanges, 1);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/browser-connected.png" });
  assert(!await picker.evaluate((el, value) => JSON.stringify([localStorage, sessionStorage, document.cookie,
    document.body.innerHTML, location.href]).includes(value), key));
  outcome = "length";
  await input.fill("How do I create a site?");
  await ask.click();
  await f.getByText(/No complete answer/).waitFor();
  assert(!await f.getByText("partial text").count());
  outcome = "expired";
  await f.locator(".retry").click();
  await account.filter({ hasText: "Sign in" }).waitFor();
  assert(await ask.isDisabled());
  await account.click();
  await account.filter({ hasText: "Disconnect" }).waitFor();
  await picker.selectOption("smgen:docs");
  await picker.selectOption("smgen:claude");
  assert(await ask.isDisabled());
  assert.equal(exchanges, 2);
  assert.deepEqual(failures, []);
  console.log(engine.name(), "static OAuth, PKCE, consent, all three models, isolation and expiry passed");
} finally {
  if (failures.length) console.error(failures);
  await browser.close();
}
