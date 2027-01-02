// Exercise a static deployment in Playwright without a login server, API key or live network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
const base = "https://docs.example.org/manual/";
const assets = base + "__smgen-assistant/";
const failures = [];
let settings;
try {
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 }, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"
  });
  context.setDefaultTimeout(10000);
  context.on("page", page => page.on("pageerror", error => failures.push(error.message)));
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      assert.equal(request.method(), "GET");
      if (url.href === base) return route.fulfill({ contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width"><script defer src="./__smgen-assistant/loader.js"></script>' });
      if (url.href.startsWith(assets)) {
        const name = url.pathname.split("__smgen-assistant/")[1];
        if (name === "config.json") return route.fulfill({ json: {
          title: "Ask SMGen", greeting: "Welcome", models: [{ id: "small", label: "Qwen 2.5" }],
          retrieval: { maxChunks: 2, maxCharacters: 3000 }, cloud: settings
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
      assert.fail("Unexpected request to " + url.href);
    } catch (error) {
      failures.push(String(error) + " " + url);
      return route.abort();
    }
  });

  for (settings of [undefined, { chatgpt: "handoff", claude: "https://login.example.org", gemini: "handoff" },
    { chatgpt: "https://login.example.org" }]) {
    const page = await context.newPage();
    const tabs = context.pages().length;
    await page.goto(base);
    await page.locator(".smgen-assistant-launcher").click();
    const f = page.frameLocator("iframe");
    const select = f.locator("#model-select");
    const account = f.locator("#cloud-account");
    const submit = f.locator("#submit");
    const question = f.locator("#question");
    await f.locator("#question:enabled").waitFor();
    assert.equal(await select.inputValue(), "smgen:docs");
    assert.deepEqual(await select.locator("option").evaluateAll(items => items.map(item => item.value)),
      ["small", "smgen:docs"]);
    assert.equal(await submit.innerText(), "Ask");
    assert(await account.isHidden());
    await question.fill("Earlier private question about smgen init");
    await submit.click();
    await f.locator(".sources").waitFor();
    assert.equal(await f.locator("dialog").count(), 0);
    assert.equal(context.pages().length, tabs);
  }
  assert.deepEqual(failures, []);
  console.log(engine.name(), "static and legacy configurations stay local");
} finally {
  await browser.close();
}
