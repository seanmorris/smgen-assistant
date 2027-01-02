// A port connects one reader-opened tab to this local app. Only this local
// document can call the listener. It never accepts a URL from an RPC message.
const tabs = new Map();
const notice = document.querySelector("[role=status]");

function connect(port, frame) {
  port.onmessage = async event => {
    const reply = event.ports[0];
    const { action, credential, body } = event.data || {};
    if (!reply || !["session", "answer", "logout"].includes(action) ||
        typeof credential !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(credential)) return;
    const controller = new AbortController();
    reply.onmessage = () => controller.abort();
    try {
      const response = await fetch("/chatgpt/" + action, {
        method: "POST", body, signal: controller.signal, redirect: "error", credentials: "omit",
        headers: { Authorization: "Bearer " + credential, "Content-Type": "application/json", "X-SMGen-Frame": frame }
      });
      reply.postMessage({ status: response.status, body: await response.text() });
    } catch {
      reply.postMessage({ status: 503, body: "{}" });
    } finally {
      reply.close();
    }
  };
}

window.addEventListener("message", event => {
  const tab = tabs.get(event.source);
  if (!tab || event.origin !== tab.origin || event.data?.type !== "smgen-assistant:connect" ||
      event.data.frame !== tab.frame || !event.ports[0]) return;
  tab.port?.close();
  tab.port = event.ports[0];
  connect(tab.port, tab.frame);
  notice.textContent = "Connected to " + tab.site + ". Keep this tab open.";
});

document.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target;
  const site = event.submitter?.value || form.elements.site?.value;
  const child = window.open("about:blank", "_blank");
  if (!child) {
    notice.textContent = "Allow popups for this launcher and try again.";
    return;
  }
  child.opener = null;
  try {
    const response = await fetch("/open", {
      method: "POST", body: new URLSearchParams({ site }), redirect: "error"
    });
    if (!response.ok) throw new Error("Enter the root URL of an HTTPS documentation site.");
    const tab = await response.json();
    tabs.set(child, tab);
    notice.textContent = "Connecting to " + tab.site + "…";
    child.location.replace(tab.site);
    let attempts = 0;
    function offer() {
      if (child.closed) {
        tab.port?.close();
        tabs.delete(child);
        if (!tabs.size) notice.textContent = "Ready to open a site.";
        return;
      }
      child.postMessage({ type: "smgen-assistant:offer", frame: tab.frame }, tab.origin);
      if (++attempts === 40 && !tab.port) {
        notice.textContent = "No connection yet. Check the site URL and whether it supports personal ChatGPT.";
      }
      setTimeout(offer, tab.port || attempts > 40 ? 2000 : 300);
    }
    setTimeout(offer, 250);
  } catch (error) {
    child.close();
    tabs.delete(child);
    notice.textContent = error.message;
  }
});
