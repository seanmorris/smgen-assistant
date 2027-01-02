// @ts-check

/** @typedef {"chatgpt" | "claude" | "gemini"} Provider */
/** @typedef {Partial<Record<Provider, string>>} CloudOptions */

// Keep the destination of an external conversation independent of site content.
export const providers = /** @type {const} */ ([
  { id: "chatgpt", name: "ChatGPT", login: "https://chatgpt.com/auth/login", url: "https://chatgpt.com/" },
  { id: "claude", name: "Claude", login: "https://claude.ai/login", url: "https://claude.ai/new" },
  { id: "gemini", name: "Gemini", login: "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fgemini.google.com%2Fapp", url: "https://gemini.google.com/app" }
]);

export const defaultCloud = { chatgpt: "handoff", claude: "handoff", gemini: "handoff" };

/**
 * Only the personal ChatGPT listener on this computer can receive a prompt.
 * Hosted origins handle sign-in via top-level navigation only.
 * @param {string} id
 * @param {string | undefined} service
 */
export function personalEndpoint(id, service) {
  return id === "chatgpt" && service && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(service)
    && URL.canParse(service) && new URL(service).origin === service ? service + "/chatgpt" : "";
}
