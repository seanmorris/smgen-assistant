// @ts-check

/** @typedef {typeof import("../shared/cloud.mjs").providers[number]} Choice */

/** Return the one-use sign-in result to the frame even when the provider isolates its window. */
export function finishSignIn() {
  const params = new URLSearchParams(location.hash.slice(1));
  const channel = params.get("smgen-cloud");
  if (!channel || window.parent !== window) return false;
  history.replaceState(null, "", location.pathname);
  document.body.textContent = "Sign-in finished. You can close this tab and return to the assistant.";
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  bus.postMessage(params.get("ticket"));
  bus.close();
  window.close();
  return true;
}

/**
 * Start an interactive login. Provider credentials never enter the assistant frame.
 * @param {string} endpoint
 * @param {AbortSignal} signal
 * @returns {Promise<{session: string, plan: boolean, model: string}>}
 */
export async function signIn(endpoint, signal) {
  const channel = crypto.randomUUID();
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  const timeout = window.setTimeout(() => bus.dispatchEvent(new MessageEvent("message")), 180000);
  try {
    const ticket = await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      bus.onmessage = (event) => resolve(event.data);
      window.open(endpoint + "/login?channel=" + channel, "_blank", "noopener,noreferrer");
    });
    if (typeof ticket !== "string" || !ticket) throw new Error("Sign-in was cancelled or timed out. Allow pop-ups and try again.");
    const result = await callService(endpoint + "/session", ticket, {}, signal);
    if (!result.session) throw new Error("Sign-in expired. Try again.");
    return { session: result.session, plan: result.billing === "plan", model: result.model || "" };
  } finally {
    window.clearTimeout(timeout);
    bus.close();
  }
}

/**
 * Send a limited assistant credential to the configured service, without cookies or redirects.
 * @param {string} url
 * @param {string} credential
 * @param {object} data
 * @param {AbortSignal} [signal]
 * @returns {Promise<{session?: string, answer?: string, billing?: string, model?: string}>}
 */
export async function callService(url, credential, data, signal) {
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
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + credential }
    });
    if (response.status === 401) throw new DOMException("Sign in again to continue.", "NotAllowedError");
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
