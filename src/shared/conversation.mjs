// @ts-check

/**
 * Select the newest contiguous messages within count and character budgets.
 *
 * @template {{content: string}} T
 * @param {T[]} messages
 * @param {number} maxMessages
 * @param {number} maxCharacters
 * @returns {T[]}
 */
export function recentMessages(messages, maxMessages, maxCharacters) {
  /** @type {T[]} */
  const selected = [];
  let characters = 0;
  for (let index = messages.length - 1; index >= 0 && selected.length < maxMessages; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (characters + message.content.length > maxCharacters) break;
    selected.unshift(message);
    characters += message.content.length;
  }
  return selected;
}

/**
 * Handle stand-alone social turns without sending a question to retrieval.
 * @param {string} question
 * @param {string} greeting
 */
export function socialReply(question, greeting) {
  const text = question.trim().replace(/[!.? ]+$/u, "");
  if (/^(?:hi|hello|hey)(?: there)?$|^(?:who are you|what can you (?:do|help me with))$/iu.test(text)) return greeting;
  if (/^(?:thanks|thank you)(?: so much)?(?:[, ]+that helped)?$/iu.test(text)) return "You’re welcome!";
  return "";
}

/**
 * Reuse the last topic when the reader only asks for a different explanation.
 * @param {string} question
 */
export function isRestatement(question) {
  return /^(?:(?:can|could|would) you |please )?(?:explain (?:it|that|this)(?: (?:more simply|again|in (?:plain|simple) (?:words|terms|english)))?|simplify (?:it|that|this)|say that again|tell me more)[!.? ]*$/iu.test(question.trim());
}
