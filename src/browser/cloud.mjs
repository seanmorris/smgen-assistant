// @ts-check

/** @type {MessagePort | undefined} */
let launcher;

/**
 * Keep the personal connection in this frame for its lifetime.
 * @param {MessagePort} port
 */
export function connectLauncher(port) {
  launcher = port;
}

/**
 * A separate reply channel lets Stop cancel a single request.
 * @param {MessagePort} port
 * @param {string} action
 * @param {string} credential
 * @param {object} data
 * @param {AbortSignal} signal
 * @returns {Promise<Response>}
 */
async function requestViaLauncher(port, action, credential, data, signal) {
  const { port1, port2 } = new MessageChannel();
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        port1.postMessage("cancel");
        reject(signal.reason);
      }, { once: true });
      port1.onmessage = event => resolve(new Response(event.data.body, { status: event.data.status }));
      port.postMessage({ action, credential, body: JSON.stringify(data) }, [port2]);
    });
  } finally {
    port1.close();
  }
}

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
  bus.postMessage(params.get("ticket") || { reason: params.get("reason") });
  bus.close();
  window.close();
  return true;
}

/**
 * Start an interactive login. Provider credentials never enter the assistant frame.
 * @param {string} endpoint
 * @param {AbortSignal} signal
 * @returns {Promise<{session: string, model: string}>}
 */
export async function signIn(endpoint, signal) {
  const channel = crypto.randomUUID();
  const bus = new BroadcastChannel("smgen-assistant:" + channel);
  const timeout = window.setTimeout(() => bus.dispatchEvent(new MessageEvent("message")), 180000);
  try {
    const ticket = await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      bus.onmessage = (event) => resolve(event.data);
      const request = new URL(endpoint + "/login");
      request.searchParams.set("channel", channel);
      request.searchParams.set("frame", location.origin + location.pathname);
      window.open(request.href, "_blank", popupFeatures());
    });
    if (ticket?.reason === "unavailable") throw new Error("The site’s ChatGPT relay could not complete sign-in. Try again or select Documentation.");
    if (ticket?.reason === "plan") throw new Error("Allow ChatGPT plan use when signing in or choose Documentation.");
    if (ticket?.reason === "model") throw new Error("No eligible model is available for this account. Choose Documentation.");
    if (typeof ticket !== "string" || !ticket) throw new Error("Sign-in was cancelled or timed out. Allow pop-ups and try again.");
    const result = await callService(endpoint + "/session", ticket, {}, signal);
    if (!result.session) throw new Error("Sign-in expired. Try again.");
    if (result.billing !== "plan" || !result.model) {
      void callService(endpoint + "/logout", result.session, {}).catch(() => {});
      throw new Error("ChatGPT plan access and an eligible model are required. Sign in again or select Documentation.");
    }
    return { session: result.session, model: result.model };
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
    const response = launcher
      ? await requestViaLauncher(launcher, url.slice(url.lastIndexOf("/") + 1), credential, data, controller.signal)
      : await fetch(serviceURL(url), {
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
 * Bind hosted requests to the same frame used in the sign-in transaction.
 * @param {string} value
 */
function serviceURL(value) {
  const url = new URL(value);
  if (url.protocol === "https:") url.searchParams.set("frame", location.origin + location.pathname);
  return url;
}

/**
 * Test only the configured relay, without delaying local models or sending
 * questions, cookies, the reading URL or any conversation history.
 * @param {string} origin
 */
export async function relayAvailable(origin) {
  try {
    const response = await fetch(serviceURL(origin + "/chatgpt/ready"), {
      method: "GET", redirect: "error", referrerPolicy: "no-referrer", credentials: "omit",
      cache: "no-store", signal: AbortSignal.timeout(5000)
    });
    return response.ok && (await response.json()).chatgpt === "plan";
  } catch { return false; }
}
