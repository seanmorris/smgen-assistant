// Only the Node service imports this module. Keep provider credentials out of the site build.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const resource = "https://api.openai.com/v1";
const issuers = {
  chatgpt: "https://auth.openai.com",
  claude: "https://identity.anthropic.com/users",
  gemini: "https://accounts.google.com"
};

export const secret = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("base64url");

async function checked(fetcher, url, options = {}) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(15000), ...options, redirect: "error" });
  if (!response.ok) throw Object.assign(new Error("Provider request failed"), { status: response.status === 429 ? 429 : 502 });
  return response;
}

// Only store a host ID and the issued registration for a single-user ChatGPT installation.
// Provider tokens are deliberately discarded at logout, expiration or process exit.
async function registration(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "registration.json");
  let data;
  try {
    data = JSON.parse(await readFile(file, "utf8"));
    if (!data.host) throw new Error("Invalid host registration");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    data = { host: "urn:uuid:" + randomUUID() };
    await writeFile(file, JSON.stringify(data), { flag: "wx", mode: 0o600 });
  }
  return {
    data,
    async remember(id, sub) {
      if (data.client && (data.client !== id || data.subject !== digest(sub))) throw new Error("Different account");
      data.client = id;
      data.subject = digest(sub);
      await writeFile(file, JSON.stringify(data), { mode: 0o600 });
    }
  };
}

export async function makeProvider(id, origin, env, fetcher = fetch, keySet = createRemoteJWKSet) {
  const prefix = id.toUpperCase();
  const issuer = issuers[id];
  if (!issuer) throw new Error("Unknown provider");
  const plan = id === "chatgpt" && env.CHATGPT_PLAN_DIR;
  if (plan && !origin.startsWith("http://127.0.0.1:")) throw new Error("ChatGPT plan access requires a loopback listener");
  const client = env[prefix + "_CLIENT_ID"];
  const clientSecret = env[prefix + "_CLIENT_SECRET"];
  const apiKey = env[prefix + "_API_KEY"];
  const model = env[prefix + "_MODEL"];
  if (plan && (apiKey || client || clientSecret)) throw new Error("Configure either ChatGPT plan access or sponsored access");
  if (!plan && (!client || !apiKey || !/^[a-zA-Z0-9._-]+$/.test(model || "") || (id === "gemini" && !clientSecret)))
    throw new Error("Incomplete settings for " + id);
  const registrationInfo = plan ? await registration(plan) : null;
  const redirect = origin + "/" + id + "/callback";
  const discovery = await checked(fetcher, issuer + "/.well-known/openid-configuration");
  const metadata = await discovery.json();
  if (metadata.issuer !== issuer || ![metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]
    .every(url => new URL(url).protocol === "https:")) throw new Error("Invalid issuer metadata");
  const keys = keySet(new URL(metadata.jwks_uri));
  return {
    start(tx) {
      tx.client = registrationInfo?.data.client || client || "dynamic_agent_client";
      const url = new URL(metadata.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: "code", client_id: tx.client, redirect_uri: redirect, state: tx.state,
        nonce: tx.nonce, code_challenge_method: "S256", code_challenge: digest(tx.verifier),
        scope: plan ? "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" :
          id === "chatgpt" ? "openid profile email" : "openid",
        ...(plan ? { resource, ext_agent_host_id: registrationInfo.data.host,
          ...(tx.client === "dynamic_agent_client" ? { agent_name_hint: "SMGen Assistant" } : {}) } : {})
      });
      return url.href;
    },
    async finish(tx, params) {
      const code = params.get("code");
      const issued = params.get("client_id");
      const clientId = plan && tx.client === "dynamic_agent_client" ? issued : tx.client;
      if (!code || !clientId || params.has("error") || (issued && issued !== clientId)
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
      const who = digest(id + ":" + payload.sub);
      if (!plan) return { who, model };
      const scopes = new Set(String(tokens.scope).split(" "));
      if (!tokens.access_token || !scopes.has("chatgpt.tokens.use.direct") || !scopes.has("resource.invoke")
          || !(tokens.expires_in > 0)) throw new Error("Plan usage not authorized");
      await registrationInfo.remember(clientId, payload.sub);
      const catalog = await checked(fetcher, resource + "/models", {
        headers: { Authorization: "Bearer " + tokens.access_token }
      });
      const selected = (await catalog.json()).models.find(item => item.visibility === "list" && (!model || item.slug === model));
      if (!selected?.slug) throw new Error("No eligible ChatGPT model");
      return { who, plan: true, model: selected.slug, token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000 };
    },
    async answer(account, messages, signal) {
      const [{ content: system }, { content: question }] = messages;
      const headers = { "Content-Type": "application/json" };
      let url, body;
      if (id === "chatgpt") {
        headers.Authorization = "Bearer " + (plan ? account.token : apiKey);
        url = resource + "/responses";
        body = { model: account.model, instructions: system, input: [{ role: "user", content: question }],
          store: false, stream: true, ...(!plan ? { max_output_tokens: 1024 } : {}) };
      } else if (id === "claude") {
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
        url = "https://api.anthropic.com/v1/messages";
        body = { model, system, max_tokens: 768, messages: [{ role: "user", content: question }] };
      } else {
        headers["x-goog-api-key"] = apiKey;
        url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";
        body = { systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: question }] }], generationConfig: { maxOutputTokens: 1024 } };
      }
      const response = await checked(fetcher, url, { method: "POST", headers, body: JSON.stringify(body), signal });
      if (id === "chatgpt") return completedResponse(response);
      const result = await response.json();
      if (id === "claude" && result.stop_reason === "end_turn")
        return result.content.filter(item => item.type === "text").map(item => item.text).join("\n");
      const candidate = result.candidates?.[0];
      if (id === "gemini" && candidate?.finishReason === "STOP")
        return candidate.content.parts.filter(part => !part.thought).map(part => part.text).join("");
      throw new Error("Incomplete answer");
    }
  };
}

// Responses API streams may split JSON and UTF-8 sequences across transport chunks.
// Only complete text can enter the assistant's grounding checks.
async function completedResponse(response) {
  let buffer = "", answer = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    if (buffer.length > 1000000) throw new Error("Oversized stream event");
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const event = JSON.parse(line.slice(5));
      if (event.type === "response.output_text.delta") answer += event.delta;
      if (answer.length > 16000) throw new Error("Oversized answer");
      if (event.type === "response.completed") return answer;
      if (["response.failed", "response.incomplete", "error"].includes(event.type)) throw new Error("Incomplete response");
    }
  }
  throw new Error("Interrupted response");
}
