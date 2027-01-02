// Exercise a static deployment in Playwright without a login server, API key or live network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { defaultCloud, providers } from "../src/shared/cloud.mjs";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH || "/usr/bin/chromium" });
const base = "https://docs.example.org/manual/";
const assets = base + "__smgen-assistant/";
const login = "https://login.example.org";
const failures = [], navigations = [];
let registered = false;
try {
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 }, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"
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
      assert.equal(request.method(), "GET");
      if (url.href === base) return route.fulfill({ contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width"><script defer src="./__smgen-assistant/loader.js"></script>' });
      if (url.href.startsWith(assets)) {
        const name = url.pathname.split("__smgen-assistant/")[1];
        if (name === "config.json") return route.fulfill({ json: {
          title: "Ask SMGen", greeting: "Welcome", models: [{ id: "small", label: "Qwen 2.5" }],
          retrieval: { maxChunks: 2, maxCharacters: 3000 }, cloud: registered ? Object.fromEntries(providers.map(p => [p.id, login])) : defaultCloud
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
      assert(request.isNavigationRequest());
      assert((!url.search || providers.some(p => p.login === url.href)) && !url.hash);
      assert(!request.headers().referer);
      navigations.push(url.href);
      const provider = providers.find(p => url.href === login + "/" + p.id + "/login");
      if (provider) return route.fulfill({ contentType: "text/html", headers: { "Referrer-Policy": "no-referrer" },
        body: "<script>location.replace(" + JSON.stringify(provider.url) + ")</script>" });
      assert(providers.some(p => p.url === url.href || p.login === url.href));
      return route.fulfill({ contentType: "text/html", body: "<title>Provider chat</title>" });
    } catch (error) {
      failures.push(String(error) + " " + url);
      return route.abort();
    }
  });
  for (registered of [false, true]) {
    const page = await context.newPage();
    await page.goto(base);
    await page.locator(".smgen-assistant-launcher").click();
    const f = page.frameLocator("iframe");
    const select = f.locator("#model-select");
    await f.locator("#question:enabled").waitFor();
    assert.equal(await select.inputValue(), "smgen:docs");
    assert.deepEqual(await select.locator("optgroup").evaluateAll(groups => groups.map(group => group.label)), ["On this device", "Cloud · Sign in"]);
    for (const { id, url, name, login: direct } of providers) {
      const previous = navigations.length;
      await select.selectOption("smgen:" + id);
      const draft = "How do I create a site with smgen init?";
      await f.locator("#question").fill(draft);
      const account = f.locator("#cloud-account");
      assert.match(await account.innerText(), registered ? /^Sign in with/ : /^Sign in to /);
      assert.equal(navigations.length, previous);
      const [popup] = await Promise.all([context.waitForEvent("page"), account.click()]);
      await popup.waitForURL(registered ? url : direct);
      assert.equal(await popup.evaluate(() => window.opener), null);
      assert.equal(page.url(), base);
      assert.equal(await f.locator("#question").inputValue(), draft);
      assert.deepEqual(navigations.slice(previous), registered ? [login + "/" + id + "/login", url] : [direct]);
      const features = await account.evaluate(() => window.requestedPopup);
      assert.match(features, /popup=yes,noopener,noreferrer/);
      const requestedWidth = Number(new URLSearchParams(features.replaceAll(",", "&")).get("width"));
      assert.equal(requestedWidth, await page.evaluate(() => Math.min(720, screen.availWidth)));
      await popup.evaluate(() => window.close());
      await f.locator("#submit").click();
      const area = f.locator("dialog textarea");
      assert.match(await area.inputValue(), /smgen init/);
      assert.equal(await f.locator("dialog a").getAttribute("href"), url);
      const readable = async (name) => {
        const action = f.getByRole("button", { name, exact: true });
        assert(await action.evaluate(el => parseFloat(getComputedStyle(el).fontSize) > 0 &&
          getComputedStyle(el, "::before").content !== '"+"'));
      };
      await readable("Paste a reply");
      await f.locator("dialog .reply").click();
      await readable("Back to prompt");
      await readable("Add to conversation");
      assert(await f.locator("dialog .reply").isDisabled());
      await area.fill("My reply <img src=x> [Source 1]");
      await f.locator("dialog .reply").click();
      await f.getByText("Pasted reply · " + name, { exact: true }).waitFor();
      assert.equal(await f.locator(".messages img").count(), 0);
      assert.equal(await f.locator("#question").inputValue(), "");
      assert(await select.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    if (engine !== webkit) await page.close();
    console.log(engine.name(), registered ? "OAuth popup" : "provider sign-in", "passed for all three providers");
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
