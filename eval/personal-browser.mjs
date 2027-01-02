// Use the real loopback listener with two independent HTTPS docsites and a simulated provider.
import { chromium, webkit } from "playwright-core";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:https";
import assert from "node:assert/strict";
import { gateway } from "../cloud/server.mjs";
import { localOrigin, launcher } from "../cloud/launcher.mjs";

const origin = new URL(localOrigin);
const directory = await mkdtemp(join(tmpdir(), "test-docs-"));
const key = join(directory, "key.pem"), cert = join(directory, "cert.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1",
  "-days", "1", "-keyout", key, "-out", cert], { stdio: "ignore" });
const tls = { key: await readFile(key), cert: await readFile(cert) };
await rm(directory, { recursive: true, force: true });
const hosts = [], sites = [];
const app = launcher();
const answers = [];
const provider = {
  start: tx => origin.origin + "/chatgpt/callback?code=one-use&state=" + tx.state,
  finish: async tx => ({ who: "reader", plan: true, model: "example", token: "provider-only", site: tx.frame.origin }),
  answer: async (account, messages) => {
    assert.equal(account.token, "provider-only");
    answers.push([account.site, messages]);
    assert.match(messages[1].content, /natural, conversational paragraphs/);
    assert.doesNotMatch(messages[1].content, /short Markdown bullets/);
    return "Run `smgen init` to create a site. Then run `smgen build`.";
  }
};
const server = gateway({ origin, launcher: app, providers: new Map([["chatgpt", provider]]) });
server.listen(Number(origin.port), "127.0.0.1");
await once(server, "listening");
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
if (process.env.DEBUG_APP) server.on("request", req => console.log("local",req.method,req.url.split("?")[0], req.headers.origin,req.headers["content-type"]));
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 }, hasTouch: true });
  context.setDefaultTimeout(10000);
  const errors = [];
  context.on("page", page => {
    page.on("pageerror", e => errors.push(e.message));
    if (process.env.DEBUG_APP) {
      page.on("console", msg => console.log(msg.type(), msg.text().slice(0, 140)));
      page.on("response", res => console.log(res.status(), res.url().split("?")[0]));
      page.on("requestfailed", req => console.log(req.failure(), req.url().split("?")[0]));
    }
  });
  for (const prefix of ["/docs/", "/"]) {
    const host = createServer(tls, async (req, res) => {
      const path = req.url.split("?")[0];
      if (path === prefix) {
        res.setHeader("Content-Type", "text/html");
        return res.end('<meta name="viewport" content="width=device-width"><script defer src="./__smgen-assistant/loader.js"></script>');
      }
      if (!path.startsWith(prefix + "__smgen-assistant/")) return res.writeHead(404).end();
      const file = path.split("__smgen-assistant/")[1];
      if (file === "config.json") return res.end(JSON.stringify({
        title: "Ask a question", greeting: "Hello", models: [{ id: "small", label: "Small" }],
        retrieval: { maxChunks: 1, maxCharacters: 2000 }, cloud: {}
      }));
      if (file === "corpus.json") return res.end(JSON.stringify({ chunks: [{
        id: "one", sourceId: "howto", title: "Create a Site", heading: "Install",
        url: prefix + "#create", content: "Run `smgen init` to create a site. Then run `smgen build`."
      }] }));
      if (!/^(?:chunks\/)?[\w.-]+\.(js|html|css|svg)$/.test(file)) return res.writeHead(404).end();
      res.setHeader("Content-Type", { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" }[file.split(".").pop()]);
      res.end(await readFile(new URL("../dist/browser/" + file, import.meta.url)));
    });
    host.listen(0, "127.0.0.1");
    await once(host, "listening");
    hosts.push(host);
    sites.push("https://127.0.0.1:" + host.address().port + prefix);
  }
  const hub = await context.newPage();
  await hub.goto(localOrigin);
  if (process.env.SHOTS) await hub.screenshot({ path: process.env.SHOTS + "/launcher-" + engine.name() + ".png" });
  for (const site of sites) {
    await hub.locator("#site").fill(site);
    const [page] = await Promise.all([context.waitForEvent("page"), hub.getByText("Open documentation").click()]);
    if (process.env.DEBUG_APP) console.log("opened", page.url(), await page.title(), (await page.locator("body").innerText()).slice(0,120));
    const panel = page.frameLocator(".smgen-assistant-frame");
    const models = panel.locator("#model-select");
    await panel.locator("#question:enabled").waitFor();
    assert.equal(page.url(), site);
    await models.locator('option[value="smgen:chatgpt"]').waitFor({ state: "attached" });
    assert.equal(await models.locator("option").last().getAttribute("value"), "smgen:chatgpt");
    assert.notEqual(await models.inputValue(), "smgen:chatgpt");
    await models.selectOption("smgen:chatgpt");
    await panel.locator("#cloud-account").click();
    await panel.locator("#cloud-account").filter({ hasText: "Sign out" }).waitFor();
    await panel.locator("#question").fill("How do I create a site with smgen init?");
    await panel.locator("#submit").click();
    await panel.locator(".sources").first().waitFor();
    const reply = panel.locator(".message.assistant").last();
    assert.match(await reply.locator("p").first().innerText(), /to create a site. Then run smgen build/);
    assert.equal(await reply.locator("p a.citation").count(), 1);
    assert.equal(await reply.locator(":scope > ul").count(), 0);
    assert.equal(answers.at(-1)[0], new URL(site).origin);
    assert.match(answers.at(-1)[1][0].content, /smgen init/);
    assert(!await models.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("provider-only")));
    await panel.locator("#cloud-account").click();
    assert(await panel.locator("#submit").isDisabled());
  }
  assert.deepEqual(errors, []);
  assert.equal(answers.length, 2);
  console.log(engine.name(), "one personal launcher, two HTTPS sites, two in-panel answers with sources");
} finally {
  await browser.close();
  for (const host of hosts) { host.closeAllConnections(); host.close(); }
  server.closeAllConnections();
  server.close();
}
