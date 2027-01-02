// This Worker handles the authorization code handshake only. No prompts, model API or stored accounts.
import { base64url, EncryptJWT, jwtDecrypt } from "jose";
import { identity, secret } from "./oidc.mjs";

const chats = new Map([
  ["chatgpt", "https://chatgpt.com/"],
  ["claude", "https://claude.ai/new"],
  ["gemini", "https://gemini.google.com/app"]
]);
const flags = "; Path=/; Secure; HttpOnly; SameSite=Lax";

export async function handle(request, env, authorize = identity) {
  const url = new URL(request.url);
  const headers = new Headers({
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff", "Content-Type": "text/plain; charset=utf-8"
  });
  const fail = (status = 400) => new Response("Sign-in did not finish. Close this window and try again.", { status, headers });
  const redirect = location => {
    headers.set("Location", location);
    return new Response(null, { status: 303, headers });
  };
  if (url.origin !== env.OAUTH_ORIGIN || url.protocol !== "https:") return fail(403);
  const [, id, action, ...extra] = url.pathname.split("/");
  if (request.method !== "GET" || extra.length || !chats.has(id) || !["login", "callback"].includes(action))
    return fail(404);
  const client = env[id.toUpperCase() + "_CLIENT_ID"];
  const clientSecret = env[id.toUpperCase() + "_CLIENT_SECRET"];
  if (!client || (id === "gemini" && !clientSecret) || !/^[\w-]{43}$/.test(env.OAUTH_COOKIE_KEY || "")) return fail(503);
  const cookie = "__Host-smgen-" + id + "=";
  const key = base64url.decode(env.OAUTH_COOKIE_KEY);
  const provider = () => authorize(id, url.origin, { client, clientSecret });
  try {
    if (action === "login") {
      if (url.search) return fail();
      const tx = { state: secret(), nonce: secret(), verifier: secret(), client };
      const target = await (await provider()).start(tx);
      const sealed = await new EncryptJWT(tx).setProtectedHeader({ alg: "dir", enc: "A256GCM" })
        .setIssuedAt().setIssuer(url.origin).setAudience(id).setExpirationTime("5m").encrypt(key);
      headers.set("Set-Cookie", cookie + sealed + "; Max-Age=300" + flags);
      return redirect(target);
    }

    const params = url.searchParams;
    const sealed = request.headers.get("cookie")?.split(/;\s*/).find(item => item.startsWith(cookie))?.slice(cookie.length);
    if (!sealed || params.getAll("state").length !== 1) return fail(403);
    const { payload: tx } = await jwtDecrypt(sealed, key, {
      issuer: url.origin, audience: id, maxTokenAge: "5m", requiredClaims: ["exp", "state", "nonce", "verifier"],
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"]
    });
    if (params.get("state") !== tx.state || tx.client !== client) return fail(403);
    headers.set("Set-Cookie", cookie + "; Max-Age=0" + flags);
    if (params.has("error") || params.getAll("code").length !== 1 || !params.get("code")) return fail();
    await (await provider()).finish(tx, params);
    return redirect(chats.get(id));
  } catch {
    return fail();
  }
}
export default { fetch: (request, env) => handle(request, env) };
