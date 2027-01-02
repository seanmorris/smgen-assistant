// @ts-check

/** @typedef {typeof import("../shared/cloud.mjs").providers[number]} Choice */

/** WebKit may report the iframe dimensions as the entire screen. */
function popupHost() {
  try {
    if (window.parent.location.origin === location.origin) return window.parent;
  } catch { /* A cross-origin embed can only read its own screen. */ }
  return window;
}

/**
 * Center a sign-in window with room for consent controls over the browser. Leave headroom for
 * browser chrome and clamp to the current display, including secondary screens.
 * @param {{screenX: number, screenY: number, outerWidth: number, outerHeight: number,
 *   screen: {availWidth: number, availHeight: number, availLeft?: number, availTop?: number}}} [host]
 */
export function popupFeatures(host = popupHost()) {
  const { availWidth, availHeight, availLeft, availTop } = host.screen;
  const height = Math.min(940, Math.max(320, availHeight - 96), availHeight);
  const width = Math.min(720, availWidth);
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
      window.open(endpoint + "/login?channel=" + channel, "_blank", popupFeatures());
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
 * @param {(answer: string) => void} onReply
 */
export function reviewPrompt(provider, prompt, onReply) {
  const dialog = document.createElement("dialog");
  dialog.className = "cloud-review";
  dialog.setAttribute("aria-label", "Review prompt");
  dialog.innerHTML = `<header><strong>Review your prompt</strong>
    <button type="button" class="icon-button" aria-label="Close review">×</button></header>
    <p>Edit the excerpts, copy the prompt and paste it into the chat. You can bring the reply back here.</p>
    <textarea aria-label="Prompt and documentation excerpts" spellcheck="false"></textarea>
    <footer><button type="button">Copy prompt</button>
    <a target="_blank" rel="noopener noreferrer"></a></footer>
    <button type="button" class="text-button reply">Paste a reply</button><span role="status"></span>`;
  const area = /** @type {HTMLTextAreaElement} */ (dialog.querySelector("textarea"));
  area.value = prompt;
  const link = /** @type {HTMLAnchorElement} */ (dialog.querySelector("a"));
  link.href = provider.url;
  link.onclick = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.open(provider.url, "_blank", popupFeatures());
  };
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
  const reply = /** @type {HTMLButtonElement} */ (dialog.querySelector(".reply"));
  reply.onclick = () => {
    const draft = area.value;
    const title = /** @type {HTMLElement} */ (dialog.querySelector("strong"));
    const note = /** @type {HTMLElement} */ (dialog.querySelector("p"));
    const footer = /** @type {HTMLElement} */ (dialog.querySelector("footer"));
    const back = document.createElement("button");
    back.type = "button";
    back.className = "text-button";
    back.textContent = "Back to prompt";
    back.onclick = () => {
      dialog.close();
      reviewPrompt(provider, draft, onReply);
    };
    title.textContent = "Reply from " + provider.name;
    note.textContent = "Paste the reply below to add it to this tab’s conversation. Check it against the related documentation.";
    area.value = "";
    area.maxLength = 16000;
    area.setAttribute("aria-label", "Reply from " + provider.name);
    status.textContent = "";
    footer.hidden = true;
    reply.before(back);
    reply.textContent = "Add to conversation";
    reply.disabled = true;
    area.oninput = () => { reply.disabled = !area.value.trim(); };
    reply.onclick = () => {
      if (!area.value.trim()) return;
      dialog.close();
      onReply(area.value.trim());
    };
    area.focus();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
