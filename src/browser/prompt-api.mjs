// @ts-check
import { fitPrompt, MAX_OUTPUT_TOKENS } from "../shared/prompt.mjs";

/**
 * @typedef {(input: string, options: {signal: AbortSignal}) => Promise<number>} Measure
 * @typedef {object} BrowserSession
 * @property {(input: string, options: {signal: AbortSignal}) => Promise<string>} prompt
 * @property {() => void} destroy
 * @property {number} [contextWindow]
 * @property {number} [contextUsage]
 * @property {Measure} [measureContextUsage]
 * @property {number} [inputQuota]
 * @property {number} [inputUsage]
 * @property {Measure} [measureInputUsage]
 */

const text = [{ type: "text", languages: ["en"] }];
const options = { expectedInputs: text, expectedOutputs: text };
/**
 * @typedef {{addEventListener: (name: "downloadprogress", callback: (event:{loaded:number})=>void)=>void}} Monitor
 * @typedef {object} PromptAPI
 * @property {(configuration: typeof options) => Promise<string>} availability
 * @property {(configuration: typeof options & {signal: AbortSignal, monitor:(monitor:Monitor)=>void}) => Promise<BrowserSession>} create
 */

/** Access the optional browser implementation only in a secure context. */
function languageModel() {
  return globalThis.isSecureContext
    ? /** @type {typeof globalThis & {LanguageModel?: PromptAPI}} */ (globalThis).LanguageModel
    : undefined;
}

/** Check capability without allocating a session or initiating a download. */
export async function promptAvailability() {
  try {
    const api = languageModel();
    if (!api?.create) return null;
    const state = await api.availability(options);
    return ["available", "downloadable", "downloading"].includes(state) ? state : null;
  } catch {
    return null;
  }
}

/**
 * Create one isolated session within the Ask user gesture.
 * @param {AbortSignal} signal
 * @param {(fraction:number)=>void} progress
 */
export function createPromptSession(signal, progress) {
  const api = languageModel();
  if (!api) throw new Error("Browser AI unavailable.");
  return api.create({ ...options, signal, monitor(monitor) {
    monitor.addEventListener("downloadprogress", event => progress(event.loaded));
  } });
}

/**
 * Measure and submit exactly the same text, including reference context.
 * @param {{content:string}[]} messages
 */
export function promptText(messages) {
  return messages.map(message => message.content).join("\n\n");
}

/**
 * Reserve space for the answer using the browser's own tokenizer when available.
 * @param {BrowserSession} session
 * @param {string} question
 * @param {import("../shared/types.mjs").CorpusChunk[]} sources
 * @param {string} previous
 * @param {AbortSignal} signal
 */
export async function fitBrowserPrompt(session, question, sources, previous, signal) {
  const measure = session.measureContextUsage ?? session.measureInputUsage;
  const limit = session.contextWindow ?? session.inputQuota;
  const used = session.contextUsage ?? session.inputUsage ?? 0;
  if (!measure || !limit) {
    const fitted = await fitPrompt(question, sources, previous, async () => 0);
    return fitted && { ...fitted, promptTokens: null };
  }
  return fitPrompt(question, sources, previous, messages =>
    measure.call(session, promptText(messages), { signal }), limit - used - MAX_OUTPUT_TOKENS);
}
