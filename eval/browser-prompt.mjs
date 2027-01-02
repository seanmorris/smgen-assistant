// Exercise a static deployment in Playwright without a model download or live network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
const base = "https://docs.example.org/manual/";
const assets = base + "__smgen-assistant/";
const failures = [];

try {
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 }, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"
  });
  context.setDefaultTimeout(10000);
  context.on("page", page => page.on("pageerror", error => failures.push(error.message + " " + error.stack)));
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
          retrieval: { maxChunks: 2, maxCharacters: 3000 }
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

  for (const state of ["missing", "blocked", "unavailable", "downloading", "downloadable", "available"]) {
    const page = await context.newPage();
    await page.addInitScript(mode => {
      window.counts = { created: 0, destroyed: 0, queries: [] };
      Object.defineProperty(window, "LanguageModel", { configurable: true, value: mode === "missing" ? undefined : {
        async availability() {
          if (mode === "blocked") throw new DOMException("Blocked", "NotAllowedError");
          return mode;
        },
        async create({ signal, monitor }) {
          window.counts.created++;
          signal.throwIfAborted();
          monitor({ addEventListener(name, callback) {
            if (name === "downloadprogress") callback({ loaded: 0.5 });
          } });
          return {
            contextWindow: 4096, contextUsage: 0,
            async measureContextUsage(input) { return input.length; },
            async prompt(input, { signal }) {
              window.counts.queries.push(input);
              if (input.includes("stop here")) return new Promise((_, reject) =>
                signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
              if (input.includes("fail here")) throw new DOMException("No model", "NotAllowedError");
              return "Run `smgen init` to create a site. Then run `smgen build`.";
            },
            destroy() { window.counts.destroyed++; }
          };
        }
      } });
    }, state);
    await page.goto(base);
    await page.locator(".smgen-assistant-launcher").click();
    const frame = page.frameLocator("iframe");
    const select = frame.locator("#model-select");
    const submit = frame.locator("#submit");
    const question = frame.locator("#question");
    const counts = () => question.evaluate(() => window.counts);
    await frame.locator("#question:enabled").waitFor();
    assert.equal(await select.inputValue(), "smgen:docs");
    const offered = ["downloading", "downloadable", "available"].includes(state);
    assert.deepEqual(await select.locator("option").evaluateAll(items => items.map(item => item.value)),
      offered ? ["small", "smgen:prompt", "smgen:docs"] : ["small", "smgen:docs"]);
    assert.equal(await frame.locator("#cloud-panel").count(), 0);
    assert.equal((await counts()).created, 0);
    if (offered) {
      await select.selectOption("smgen:prompt");
      if (state === "downloadable") assert.match(await frame.locator("#status").innerText(), /download/i);
      assert.equal((await counts()).created, 0);
    }
    await question.fill("How do I create a site with smgen init?");
    await submit.click();
    await frame.locator(".sources").last().waitFor();
    assert.equal((await counts()).created, Number(offered));
    if (offered) {
      const assistant = frame.locator("article.assistant").last();
      assert.match(await assistant.innerText(), /Run smgen init to create a site. Then run smgen build/);
      assert.equal(await assistant.locator(":scope > ul > li").count(), 0);
      assert.match((await counts()).queries[0], /Question: How do I create a site/);
      await question.fill("smgen init stop here");
      await submit.click();
      await frame.locator("#cancel").click();
      await frame.getByText("Answer stopped.").waitFor();
      assert.equal((await counts()).destroyed, 2);
      await question.fill("smgen init fail here");
      await submit.click();
      await frame.getByText(/browser model couldn’t answer/).waitFor();
      assert.equal((await counts()).destroyed, 3);
      assert(await assistant.locator(".sources").isVisible());
    }
  }
  assert.deepEqual(failures, []);
  console.log(engine.name(), "Prompt API availability, activation, grounding, cancellation and fallback passed");
} finally {
  await browser.close();
}
