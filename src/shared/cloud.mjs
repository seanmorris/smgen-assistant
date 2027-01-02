// @ts-check

/** @typedef {"chatgpt" | "claude" | "gemini"} Provider */
/** @typedef {Partial<Record<Provider, string>>} CloudOptions */

// Keep the destination of an external conversation independent of site content.
export const providers = /** @type {const} */ ([
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "claude", name: "Claude", url: "https://claude.ai/new" },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com/app" }
]);

export const defaultCloud = { chatgpt: "handoff", claude: "handoff", gemini: "handoff" };
