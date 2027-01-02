// Only the Node service imports this module. Keep provider credentials out of the site build.
import { checked, identity } from "./oidc.mjs";
export { secret } from "./oidc.mjs";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Some Node builds expose Web Crypto only through node:crypto. Both the
// shared OIDC code and jose use the standard global in this process.
globalThis.crypto ??= webcrypto;

const resource = "https://api.openai.com/v1";
const digest = value => createHash("sha256").update(value).digest("base64url");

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

export async function makeProvider(id, origin, env, fetcher = fetch, keySet) {
  if (id !== "chatgpt" || !env.CHATGPT_PLAN_DIR || !origin.startsWith("http://127.0.0.1:"))
    throw new Error("ChatGPT plan access requires a loopback listener");
  const registrationInfo = await registration(env.CHATGPT_PLAN_DIR);
  // Start the loopback listener even if discovery is temporarily offline.
  let auth;
  const model = env.CHATGPT_MODEL;
  return {
    async start(tx) {
      auth ??= identity(id, origin, { registrationInfo }, fetcher, keySet).catch(error => {
        auth = undefined;
        throw error;
      });
      return (await auth).start(tx);
    },
    async finish(tx, params) {
      const { subject, clientId, tokens } = await (await auth).finish(tx, params);
      const who = digest(id + ":" + subject);
      const scopes = new Set(String(tokens.scope).split(" "));
      if (!tokens.access_token || !scopes.has("chatgpt.tokens.use.direct") || !scopes.has("resource.invoke")
          || !(tokens.expires_in > 0)) throw Object.assign(new Error("Plan usage not authorized"), { reason: "plan" });
      await registrationInfo.remember(clientId, subject);
      const catalog = await checked(fetcher, resource + "/models", {
        headers: { Authorization: "Bearer " + tokens.access_token }
      });
      const selected = (await catalog.json()).models.find(item =>
        item.visibility === "list" && typeof item.slug === "string" && item.slug && (!model || item.slug === model));
      if (!selected?.slug) throw Object.assign(new Error("No eligible ChatGPT model"), { reason: "model" });
      return { who, plan: true, model: selected.slug, displayName: selected.display_name || selected.slug, token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000 };
    },
    async answer(account, messages, signal) {
      const [{ content: system }, { content: question }] = messages;
      const headers = { "Content-Type": "application/json", Authorization: "Bearer " + account.token };
      const body = { model: account.model, instructions: system, input: [{ role: "user", content: question }],
        store: false, stream: true };
      const response = await checked(fetcher, resource + "/responses", { method: "POST", headers, body: JSON.stringify(body), signal });
      return completedResponse(response);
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
      if (["response.failed", "response.incomplete", "error"].includes(event.type)) {
        const code = event.response?.error?.code ?? event.code;
        if (code === "subscription_sharing_usage_limit_exceeded") {
          throw Object.assign(new Error("Plan limit reached"), { status: 429 });
        }
        throw new Error("Incomplete response");
      }
    }
  }
  throw new Error("Interrupted response");
}
