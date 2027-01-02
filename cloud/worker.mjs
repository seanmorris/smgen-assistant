// Sign-in checks by default. Only the opt-in hosted ChatGPT integration can relay questions.
import { allowedFrame, issueTicket, relay, relayEnabled } from "./relay.mjs";
export { ChatGPTSession } from "./relay.mjs";
import { base64url, EncryptJWT, jwtDecrypt } from "jose";
import { identity, secret } from "./oidc.mjs";

const providers = new Set(["chatgpt", "claude", "gemini"]);
const flags = "; Path=/; Secure; HttpOnly; SameSite=Lax";

export async function handle(request, env, authorize = identity, fetcher = fetch) {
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
  const hostedPlan = id === "chatgpt" && env.CHATGPT_PLAN === "direct";
  if (!extra.length && hostedPlan && !["login", "callback"].includes(action)) return relay(request, env, action, headers);
  if (hostedPlan && !relayEnabled(env)) return fail(503);
  if (request.method !== "GET" || extra.length || !providers.has(id) || !["login", "callback"].includes(action))
    return fail(404);
  const client = env[id.toUpperCase() + "_CLIENT_ID"];
  const clientSecret = env[id.toUpperCase() + "_CLIENT_SECRET"];
  if (!client || client === "dynamic_agent_client" || (id === "gemini" && !clientSecret) || !/^[\w-]{43}$/.test(env.OAUTH_COOKIE_KEY || "")) return fail(503);
  const cookie = "__Host-smgen-" + id + "=";
  const key = base64url.decode(env.OAUTH_COOKIE_KEY);
  const provider = () => authorize(id, url.origin, { client, clientSecret, hostedPlan }, fetcher);
  try {
    if (action === "login") {
      if (!hostedPlan && url.search) return fail();
      const tx = { state: secret(), nonce: secret(), verifier: secret(), client };
      if (hostedPlan) {
        const frame = allowedFrame(env, url.searchParams.get("frame"));
        const channel = url.searchParams.get("channel");
        if (!frame || !/^[a-f0-9-]{36}$/.test(channel || "")) return fail(403);
        Object.assign(tx, { frame: frame.href, channel });
      }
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
    if (hostedPlan !== Boolean(tx.frame)) return fail(403);
    if (hostedPlan) {
      const frame = allowedFrame(env, tx.frame);
      if (!frame) return fail(403);
      const result = new URLSearchParams({ "smgen-cloud": tx.channel });
      try {
        if (params.has("error") || params.getAll("code").length !== 1 || !params.get("code")) throw new Error("Declined");
        const { tokens } = await (await provider()).finish(tx, params);
        result.set("ticket", await issueTicket(env, frame.href, tokens, fetcher));
      } catch (error) {
        const reason = ["plan", "model"].includes(error.reason) ? error.reason : params.has("error") ? "cancelled" : "unavailable";
        result.set("reason", reason);
      }
      frame.hash = result.toString();
      return redirect(frame.href);
    }
    if (params.has("error") || params.getAll("code").length !== 1 || !params.get("code")) return fail();
    await (await provider()).finish(tx, params);
    return new Response("Identity verified. You can close this window.", { headers });
  } catch {
    return fail();
  }
}
export default { fetch: (request, env) => handle(request, env) };
