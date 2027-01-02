// Shared by the loopback listener and the opt-in Worker. Only the provider's
// OAuth grant supplies the bearer credential, model and expiry.
import { checked } from "./oidc.mjs";

const resource = "https://api.openai.com/v1";

export async function readPrompt(request) {
  let size = 0;
  const bytes = [];
  for await (const chunk of request) {
    size += chunk.byteLength;
    if (size > 48000) throw new Error("Prompt too large");
    bytes.push(chunk);
  }
  const { messages } = JSON.parse(await new Blob(bytes).text());
  if (!Array.isArray(messages) || messages.length !== 2 || messages[0]?.role !== "system" || messages[1]?.role !== "user"
      || messages.some(item => typeof item.content !== "string" || !item.content.trim())
      || messages[0].content.length > 12000 || messages[1].content.length > 4000) throw new Error("Invalid prompt");
  return messages.map(({ role, content }) => ({ role, content }));
}

export function requirePlan(tokens) {
  const scopes = new Set(String(tokens.scope).split(" "));
  if (typeof tokens.access_token !== "string" || !tokens.access_token || !scopes.has("chatgpt.tokens.use.direct") || !scopes.has("resource.invoke")
      || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw Object.assign(new Error("Plan usage not authorized"), { reason: "plan" });
}

export async function planAccount(tokens, model, fetcher = fetch) {
  requirePlan(tokens);
  const expires = Date.now() + tokens.expires_in * 1000;
  const catalog = await checked(fetcher, resource + "/models", {
    headers: { Authorization: "Bearer " + tokens.access_token }
  });
  const selected = (await catalog.json()).models.find(item =>
    item.visibility === "list" && typeof item.slug === "string" && item.slug && (!model || item.slug === model));
  if (!selected?.slug) throw Object.assign(new Error("No eligible ChatGPT model"), { reason: "model" });
  return { plan: true, model: selected.slug, displayName: selected.display_name || selected.slug, token: tokens.access_token, expires };
}

export async function planAnswer(account, messages, signal, fetcher = fetch) {
  const [{ content: system }, { content: question }] = messages;
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + account.token };
  const body = { model: account.model, instructions: system, input: [{ role: "user", content: question }],
    store: false, stream: true };
  const response = await checked(fetcher, resource + "/responses", { method: "POST", headers, body: JSON.stringify(body), signal });
  return completedResponse(response);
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
