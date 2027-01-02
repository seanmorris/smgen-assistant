// @ts-check

/** @typedef {typeof import("../shared/cloud.mjs").providers[number]} Choice */
/** @typedef {Array<{role: "system" | "user" | "assistant", content: string}>} Messages */
/**
 * @typedef {object} CloudSession
 * @property {string} model
 * @property {"plan" | "site" | "openrouter"} billing
 * @property {string} manage
 * @property {(provider: Choice, messages: Messages, signal: AbortSignal) => Promise<string>} answer
 * @property {() => void} close
 */

const router = "https://openrouter.ai";
const cancelled = "Sign-in was cancelled or timed out. Allow pop-ups and try again.";

/**
 * Center a phone-sized sign-in window over the browser. Leave headroom for
 * browser chrome and clamp to the current display, including secondary screens.
 * @param {{screenX: number, screenY: number, outerWidth: number, outerHeight: number,
 *   screen: {availWidth: number, availHeight: number, availLeft?: number, availTop?: number}}} host
 */
export function popupFeatures(host) {
  const { availWidth, availHeight, availLeft, availTop } = host.screen;
  const height = Math.min(780, Math.max(320, availHeight - 96));
  const width = Math.min(390, Math.max(320, Math.round(height / 2)), availWidth);
  /** Center along one axis, leaving placement to the browser when display bounds are unavailable.
   * @param {number} start
   * @param {number} size
   * @param {number} extent
   * @param {number} available
   * @param {number | undefined} origin
   */
  function center(start, size, extent, available, origin) {
    const position = Math.round(start + ((size || available) - extent) / 2);
    if (origin === undefined) return position;
    return Math.max(origin, Math.min(position, origin + available - extent));
  }
  const left = center(host.screenX, host.outerWidth, width, availWidth, availLeft);
  const top = center(host.screenY, host.outerHeight, height, availHeight, availTop);
  return "popup=yes,noopener,noreferrer,resizable=yes,scrollbars=yes," +
    "width=" + width + ",height=" + height + ",left=" + left + ",top=" + top;
}

/** Return a one-use code or ticket to the original frame, even when the provider isolates its tab. */
export function finishSignIn() {
  if (window.parent !== window) return false;
  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  const channel = query.get("smgen-router") || hash.get("smgen-cloud");
  if (!channel) return false;
  history.replaceState(null, "", location.pathname);
  document.body.textContent = "Return to the assistant to finish signing in. You can close this tab.";
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  bus.postMessage(query.has("smgen-router")
    ? { code: query.has("error") ? null : query.get("code"), state: query.get("state") }
    : { ticket: hash.get("ticket") });
  bus.close();
  window.close();
  return true;
}

/**
 * Wait for one callback. The verifier and issued credential never travel over this channel.
 * @param {BroadcastChannel} bus
 * @param {AbortSignal} signal
 * @returns {Promise<{ticket?: string, code?: string, state?: string}>}
 */
async function receive(bus, signal) {
  signal.throwIfAborted();
  const timeout = window.setTimeout(() => bus.dispatchEvent(new MessageEvent("message")), 180000);
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      bus.onmessage = (event) => resolve(event.data || {});
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Encode a proof key or its SHA-256 challenge as unpadded base64url.
 * @param {Uint8Array} bytes
 */
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

/** Prepare a one-use proof while enabling the button so Safari can open sign-in on the click itself. */
export async function prepareProof() {
  if (!window.isSecureContext || !["https:", "http:"].includes(location.protocol))
    throw new Error("Open the site over HTTPS or localhost to sign in.");
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

/** @typedef {Awaited<ReturnType<typeof prepareProof>>} Proof */

/**
 * Use the browser as a public OAuth client. The user's spending credential lives
 * only in this closure and can only be sent to the fixed OpenRouter API origin.
 * @param {Proof} proof
 * @param {AbortSignal} signal
 * @returns {Promise<CloudSession>}
 */
async function connectRouter(proof, signal) {
  const channel = crypto.randomUUID();
  const state = crypto.randomUUID();
  const callback = new URL(location.pathname, location.origin);
  callback.searchParams.set("smgen-router", channel);
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  try {
    signal.throwIfAborted();
    const params = new URLSearchParams({
      callback_url: callback.href, state, code_challenge_method: "S256",
      code_challenge: proof.challenge, limit: "1", expiration: "1-hour"
    });
    window.open(router + "/auth?" + params, "_blank", popupFeatures(window));
    const response = await receive(bus, signal);
    if (!response.code || typeof response.code !== "string" || response.state !== state)
      throw new Error(cancelled);
    const result = await postJson(router + "/api/v1/auth/keys", "", {
      code: response.code, code_verifier: proof.verifier, code_challenge_method: "S256"
    }, signal);
    if (typeof result.key !== "string" || !result.key) throw new Error("OpenRouter did not authorize this session.");
    let key = result.key;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    const keyId = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
    return {
      model: "", billing: "openrouter", manage: router + "/keys/" + keyId,
      close() { key = ""; },
      async answer(choice, messages, requestSignal) {
        if (!key) throw new DOMException("Connect OpenRouter again.", "NotAllowedError");
        const result = await postJson(router + "/api/v1/chat/completions", key, {
          model: choice.model, messages, max_tokens: 1024, stream: false, provider: { data_collection: "deny" }
        }, requestSignal);
        const first = result.choices?.[0];
        if (first?.finish_reason !== "stop" || typeof first.message?.content !== "string"
            || !first.message.content.trim() || first.message.content.length > 16000)
          throw new Error("No complete answer was returned. Try another model or select Documentation.");
        return first.message.content;
      }
    };
  } finally {
    bus.close();
  }
}

/**
 * The optional site service exchanges its own ticket for a restricted session handle.
 * @param {string} endpoint
 * @param {AbortSignal} signal
 * @param {Proof | null} proof
 * @returns {Promise<CloudSession>}
 */
export async function signIn(endpoint, signal, proof) {
  if (endpoint === "openrouter") {
    if (!proof) throw new Error("Sign-in is unavailable. Try again.");
    return connectRouter(proof, signal);
  }
  const channel = crypto.randomUUID();
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  try {
    window.open(endpoint + "/login?channel=" + channel, "_blank", popupFeatures(window));
    const { ticket } = await receive(bus, signal);
    if (typeof ticket !== "string" || !ticket) throw new Error(cancelled);
    const result = await postJson(endpoint + "/session", ticket, {}, signal);
    const handle = result.session;
    if (!handle) throw new Error("Sign-in expired. Try again.");
    return {
      model: result.model || "", billing: result.billing === "plan" ? "plan" : "site",
      manage: result.billing === "plan" ? "https://chatgpt.com/settings/usage" : "",
      close() { void postJson(endpoint + "/logout", handle, {}).catch(() => {}); },
      async answer(_choice, messages, requestSignal) {
        const response = await postJson(endpoint + "/answer", handle, { messages }, requestSignal);
        if (!response.answer) throw new Error("No complete answer was returned.");
        return response.answer;
      }
    };
  } finally {
    bus.close();
  }
}

/**
 * Bound cloud requests and never follow redirects or include cookies.
 * @param {string} url
 * @param {string} credential
 * @param {object} data
 * @param {AbortSignal} [signal]
 * @returns {Promise<{key?: string, choices?: Array<{finish_reason: string, message?: {content?: string}}>, session?: string, answer?: string, billing?: string, model?: string}>}
 */
async function postJson(url, credential, data, signal) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 90000);
  /** Forward cancellation to the HTTP request. */
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop);
  try {
    const response = await fetch(url, {
      method: "POST", body: JSON.stringify(data), credentials: "omit", cache: "no-store",
      referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(credential ? { Authorization: "Bearer " + credential } : {}) }
    });
    if (response.status === 401) throw new DOMException("Sign in again to continue.", "NotAllowedError");
    if (response.status === 402) throw new Error("Insufficient credits. Check your account or select Documentation.");
    if (response.status === 429) throw new Error("Usage limit reached. Try again later or select Documentation.");
    if (!response.ok) throw new Error("The cloud service is unavailable. Try again or select Documentation.");
    return await response.json();
  } catch (error) {
    if (!signal?.aborted && controller.signal.aborted) throw new Error("The cloud service timed out.");
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/**
 * On a purely static installation, let the reader inspect the prompt and paste it into
 * the provider's own chat. Keep the question and sources out of URLs and window names.
 * @param {Choice} provider
 * @param {string} prompt
 */
export function reviewPrompt(provider, prompt) {
  const dialog = document.createElement("dialog");
  dialog.className = "cloud-review";
  dialog.setAttribute("aria-label", "Review prompt");
  dialog.innerHTML = `<header><strong>Review your prompt</strong>
    <button type="button" class="icon-button" aria-label="Close review">×</button></header>
    <p>Edit or remove excerpts, then copy the prompt. Sign in on the provider’s site and paste it there.</p>
    <textarea aria-label="Prompt and documentation excerpts" spellcheck="false"></textarea>
    <footer><button type="button">Copy prompt</button>
    <a target="_blank" rel="noopener noreferrer"></a></footer><span role="status"></span>`;
  const area = /** @type {HTMLTextAreaElement} */ (dialog.querySelector("textarea"));
  area.value = prompt;
  const link = /** @type {HTMLAnchorElement} */ (dialog.querySelector("a"));
  link.href = provider.url;
  link.textContent = "Open " + provider.name + " ↗";
  const status = /** @type {HTMLElement} */ (dialog.querySelector("[role=status]"));
  area.oninput = () => { status.textContent = ""; };
  dialog.querySelector("header button")?.addEventListener("click", () => dialog.close());
  dialog.querySelector("footer button")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(area.value);
      status.textContent = "Copied. Paste into " + provider.name + " when ready.";
    } catch {
      area.focus();
      area.select();
      status.textContent = "Use your device’s Copy command for the selected text.";
    }
  });
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
