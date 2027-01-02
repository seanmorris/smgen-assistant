// Run after npm run build. No live credentials, WebLLM downloads or external hosts.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { gateway } from "../cloud/server.mjs";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
const failures = [];
const requests = [];
let cancel = false;
let denied = false;
const site = createServer(async (req, res) => {
  const path = new URL(req.url, base).pathname;
  if (path === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end('<meta name="viewport" content="width=device-width"><script defer src="/loader.js"></script>');
  }
  if (path === "/config.json") {
    const config = { title: "Documentation", greeting: "Test", models: [
      { id: "large-q4f16_1", label: "Large", quality: 2 }, { id: "small", label: "Small", quality: 1 }
    ], retrieval: { maxChunks: 1, maxCharacters: 3000 }, cloud: { chatgpt: origin.origin, claude: origin.origin, gemini: "handoff" } };
    return res.end(JSON.stringify(config));
  }
  if (path === "/corpus.json") return res.end(JSON.stringify({ chunks: [{
    id: "1", sourceId: "start", title: "Getting Started", heading: "Create a Site",
    url: "/index.html#create-a-site", content: "Run `smgen init` to create a site. Then run `smgen build`."
  }] }));
  if (!/^\/(?:chunks\/)?[\w.-]+\.(js|html|svg|css)$/.test(path)) return res.writeHead(404).end();
  const file = await readFile(new URL("../dist/browser" + path, import.meta.url));
  res.setHeader("Content-Type", { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" }[path.split(".").pop()]);
  res.end(file);
});
const base = await listen(site);
const frame = new URL("/frame.html", base);
const origin = new URL("http://127.0.0.1");
const provider = {
  start: tx => origin.origin + "/" + tx.id + "/callback?state=" + tx.state,
  finish: async () => {
    if (denied) throw new Error("denied");
    return { who: "test", token: "private" };
  },
  answer: async (account, prompt, signal) => {
    requests.push(prompt);
    if (cancel) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return "- Run `smgen init` to create a site.";
  }
};
const service = gateway({ origin, frame, providers: new Map([["chatgpt", provider], ["claude", provider]]) });
origin.href = await listen(service);
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
try {
  for (const mode of ["desktop", "no-gpu", "iphone"]) {
    const context = await browser.newContext({
      viewport: mode === "desktop" ? { width: 1280, height: 840 } : { width: 390, height: 780 },
      ...(mode === "iphone" ? { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", hasTouch: true } : {})
    });
    context.setDefaultTimeout(5000);
    await context.addInitScript(mode => {
      Object.defineProperty(navigator, "gpu", { configurable: true, value: mode === "no-gpu" ? undefined : {
        requestAdapter: async () => {
          if (mode === "iphone") { window.gpuRequested = true; return null; }
          return { features: new Set(), limits: { maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 30,
            maxComputeWorkgroupStorageSize: 32768, maxStorageBuffersPerShaderStage: 10 } };
        }
      } });
    }, mode);
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (![origin.origin, base].includes(url.origin) || url.pathname.includes("engine-")) {
        failures.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    context.on("page", tab => tab.on("pageerror", error => failures.push(error.message)));
    const page = await context.newPage();
    await page.goto(base);
    await page.locator(".smgen-assistant-launcher").click();
    const f = page.frameLocator("iframe");
    const select = f.locator("#model-select");
    await f.locator("#question:enabled").waitFor();
    assert.deepEqual(await select.locator("option").evaluateAll(items => items.map(x => x.value)),
      ["large-q4f16_1", "small", "smgen:docs", "smgen:chatgpt", "smgen:claude", "smgen:gemini"]);
    assert.equal(await select.inputValue(), mode === "desktop" ? "small" : "smgen:docs");
    assert.equal(await select.locator("option").first().isDisabled(), true);
    assert.equal(await select.evaluate(() => Boolean(window.gpuRequested)), false);
    await select.selectOption("smgen:docs");
    await f.locator("#question").fill("Earlier private question about smgen init");
    await f.locator("#submit").click();
    await f.locator(".sources").waitFor();
    await select.selectOption("smgen:gemini");
    await f.locator("#question").fill("How do I create a site with smgen init?");
    await f.locator("#submit").click();
    const draft = await f.locator("dialog textarea").inputValue();
    assert.match(draft, /smgen init/);
    assert(!draft.includes("Earlier private"));
    assert.equal(await f.locator("dialog a").getAttribute("href"), "https://gemini.google.com/app");
    await f.locator("dialog button").first().click();
    await select.selectOption("smgen:claude");
    const account = f.locator("#cloud-account");
    assert(await f.locator("#submit").isDisabled());
    denied = true;
    await account.click();
    await f.locator("#cloud-notice").filter({ hasText: "cancelled" }).waitFor();
    denied = false;
    await account.click();
    await account.filter({ hasText: "Sign out" }).waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + mode + ".png" });
    assert(await select.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const count = requests.length;
    await f.locator("#submit").click();
    await f.locator(".sources").nth(1).waitFor();
    assert.equal(requests.length, count + 1);
    assert(!JSON.stringify(requests.at(-1)).includes("Earlier private"));
    assert.match(requests.at(-1)[0].content, /smgen init/);
    await account.click();
    assert(await f.locator("#submit").isDisabled());
    await select.selectOption("smgen:chatgpt");
    await account.click();
    await account.filter({ hasText: "Sign out" }).waitFor();
    cancel = true;
    await f.locator("#question").fill("How to create a site?");
    await f.locator("#submit").click();
    await f.locator("#cancel").click();
    await f.getByText("Answer stopped.").waitFor();
    cancel = false;
    await select.selectOption(mode === "desktop" ? "small" : "smgen:docs");
    assert(await account.isHidden());
    assert(await f.locator("#submit").isEnabled());
    assert.deepEqual(failures, []);
    await context.close();
    console.log(engine.name(), mode, "passed");
  }
} finally {
  await browser.close();
  service.closeAllConnections();
  service.close();
  site.close();
}
