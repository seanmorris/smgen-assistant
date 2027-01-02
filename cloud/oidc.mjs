import { createRemoteJWKSet, jwtVerify, base64url } from "jose";

export const secret = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));

const resource = "https://api.openai.com/v1";
const issuers = {
  chatgpt: "https://auth.openai.com",
  claude: "https://identity.anthropic.com/users",
  gemini: "https://accounts.google.com"
};

export async function checked(fetcher, url, options = {}) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(15000), ...options, redirect: "manual" });
  if (!response.ok) throw Object.assign(new Error("Provider request failed"), { status: response.status === 429 ? 429 : 502 });
  return response;
}

// Dynamic registration belongs exclusively to the loopback flow. A hosted
// plan relay requires a separately registered fixed client and explicit scopes.
export async function identity(id, origin, { client, clientSecret, registrationInfo, hostedPlan = false }, fetcher = fetch, keySet = createRemoteJWKSet) {
  const plan = Boolean(registrationInfo) || hostedPlan;
  if (hostedPlan && (registrationInfo || id !== "chatgpt" || !client || client === "dynamic_agent_client" || !origin.startsWith("https://")))
    throw new Error("Hosted plan access requires a registered HTTPS client");
  const issuer = issuers[id];
  if (!issuer || (!plan && !client)) throw new Error("Unknown provider");
  if (registrationInfo && (id !== "chatgpt" || !origin.startsWith("http://127.0.0.1:"))) throw new Error("Plan sign-in requires loopback");
  const redirect = origin + "/" + id + "/callback";
  const discovery = await checked(fetcher, issuer + "/.well-known/openid-configuration");
  const metadata = await discovery.json();
  if (metadata.issuer !== issuer || ![metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]
    .every(url => new URL(url).protocol === "https:")) throw new Error("Invalid issuer metadata");
  const keys = keySet(new URL(metadata.jwks_uri));
  return {
    async start(tx) {
      tx.client = registrationInfo?.data.client || client || "dynamic_agent_client";
      const url = new URL(metadata.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: "code", client_id: tx.client, redirect_uri: redirect, state: tx.state,
        nonce: tx.nonce, code_challenge_method: "S256", code_challenge: await digest(tx.verifier),
        scope: hostedPlan ? "openid profile email resource.invoke chatgpt.tokens.use.direct" :
          registrationInfo ? "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" :
          id === "chatgpt" ? "openid profile email" : "openid",
        ...(hostedPlan ? { resource } : registrationInfo ? { resource, ext_agent_host_id: registrationInfo.data.host,
          ...(tx.client === "dynamic_agent_client" ? { agent_name_hint: "SMGen Assistant" } : {}) } : {})
      });
      return url.href;
    },
    async finish(tx, params) {
      const code = params.get("code");
      const issued = params.get("client_id");
      const clientId = plan && tx.client === "dynamic_agent_client" ? issued : tx.client;
      if (!code || !clientId || clientId === "dynamic_agent_client" || params.has("error")
          || params.getAll("code").length !== 1 || params.getAll("client_id").length > 1
          || (issued !== null && issued !== clientId)
          || ((id === "claude" || params.has("iss")) && params.get("iss") !== issuer)) throw new Error("Sign-in declined");
      const grant = {
        grant_type: "authorization_code", code, client_id: clientId, redirect_uri: redirect, code_verifier: tx.verifier,
        ...(clientSecret ? { client_secret: clientSecret } : {}), ...(plan ? { resource } : {})
      };
      const response = await checked(fetcher, metadata.token_endpoint, {
        method: "POST",
        ...(id === "claude"
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(grant) }
          : { body: new URLSearchParams(grant) })
      });
      const tokens = await response.json();
      const { payload } = await jwtVerify(tokens.id_token, keys, {
        algorithms: [id === "claude" ? "ES256" : "RS256"],
        issuer, audience: clientId, requiredClaims: ["sub", "iat", "exp", "nonce"], maxTokenAge: "10m"
      });
      if (!payload.sub || payload.nonce !== tx.nonce ||
          ((payload.azp || (Array.isArray(payload.aud) && payload.aud.length > 1)) && payload.azp !== clientId))
        throw new Error("Invalid identity");
      return plan ? { subject: payload.sub, clientId, tokens } : undefined;
    }
  };
}
