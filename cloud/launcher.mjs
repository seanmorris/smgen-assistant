// This page is served only by the reader's loopback process. A same-origin
// form submission is the only way to enroll a site in a running instance.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { gateway } from "./server.mjs";
import { makeProvider } from "./providers.mjs";

export const localOrigin = "http://127.0.0.1:8790";

export function siteRoot(value) {
  const url = new URL(value);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
      || url.username || url.password || url.hash || url.search || url.origin === localOrigin)
    throw new Error("Use an HTTPS documentation root.");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SMGen Assistant · ChatGPT</title>
<style>
:root{color-scheme:light dark;font:100%/1.55 system-ui,sans-serif}
body{margin:0;background:light-dark(#f3f7fb,#101a27);color:light-dark(#172438,#e3edf9)}
main{margin:clamp(2em,12vh,9em) auto;padding:0 1.25em;max-width:32em}
h1{font-size:clamp(1.6em,6vw,2.25em);line-height:1.2;margin:.3em 0}
b,a{color:light-dark(#05669c,#86d5ff)}
form{display:grid;gap:.65em;margin:1.75em 0;grid-template-columns:minmax(0,1fr)}
input,button{padding:.8em;font:inherit;border-radius:.5em;border:1px solid #839cb2}
button{font-weight:bold;background:#08639a;color:white;cursor:pointer;border-color:transparent}
aside{font-size:.925em}
</style>
<script defer src="/launcher.js"></script><main><b>SMGen Assistant</b>
<h1>Use your ChatGPT plan</h1>
<p>Open a trusted documentation site with SMGen Assistant installed. Choose ChatGPT in the model list and sign in with OpenAI.</p>
<form action="/open" method="post" target="_blank" rel="noopener">
<label for="site">Documentation root URL</label>
<input type="url" name="site" id="site" placeholder="https://example.org/docs/" required>
<button>Open documentation</button></form>
<p role="status" aria-live="polite">Keep this tab open while you use ChatGPT.</p><aside>Or choose a demo.
<form action="/open" method="post" target="_blank" rel="noopener">
<button name="site" value="https://seanmorris.github.io/smgen-assistant/">Open SMGen Assistant</button>
<button name="site" value="https://seanmorris.github.io/smgen-extras/">Open SMGen Extras</button></form>
The site can use your ChatGPT plan while connected. Your OpenAI credentials stay on this computer. Stop this app to end all connections.</aside></main></html>`;

export function launcher() {
  const frames = new Map();
  return {
    frames,
    async handle(req, res, origin) {
      if (req.method === "GET" && req.url === "/") {
        res.setHeader("Referrer-Policy", "same-origin");
        res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(page);
        return true;
      }
      if (req.method === "GET" && req.url === "/launcher.js") {
        const script = await readFile(new URL("./launcher.js", import.meta.url));
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }).end(script);
        return true;
      }
      if (req.method !== "POST" || req.url !== "/open") return false;
      if (req.headers.origin !== origin.origin || req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
        res.writeHead(403).end();
        return true;
      }
      try {
        let body = "";
        for await (const data of req) {
          body += data;
          if (body.length > 4096) throw new Error("Site URL too long");
        }
        const site = siteRoot(new URLSearchParams(body).get("site"));
        const frame = new URL("__smgen-assistant/frame.html", site);
        frames.set(frame.href, frame);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ site: site.href, origin: site.origin, frame: frame.href }));
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Enter the HTTPS root of a trusted documentation site without a query or fragment.");
      }
      return true;
    }
  };
}

export async function startLauncher() {
  const origin = new URL(localOrigin);
  const env = { ...process.env, CHATGPT_PLAN_DIR: process.env.CHATGPT_PLAN_DIR || join(homedir(), ".config", "smgen-assistant") };
  const provider = await makeProvider("chatgpt", origin.origin, env);
  const server = gateway({ origin, launcher: launcher(), providers: new Map([["chatgpt", provider]]) });
  await new Promise((resolve, reject) => {
    server.once("error", error => {
      if (error.code === "EADDRINUSE") reject(new Error("Port 8790 is in use. Stop the existing listener and try again."));
      else reject(error);
    });
    server.listen(Number(origin.port), "127.0.0.1", resolve);
  });
  console.log("Open " + origin.href + " to connect a documentation site. Press Ctrl+C to stop.");
}
