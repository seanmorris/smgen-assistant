// @ts-check

import assert from "node:assert/strict";
import test from "node:test";
import { recentMessages, isRestatement, socialReply } from "../src/shared/conversation.mjs";

test("recent conversation stays within count and character budgets", () => {
  const messages = [
    { content: "old" },
    { content: "a".repeat(900) },
    { content: "b".repeat(700) },
    { content: "current" }
  ];
  assert.deepEqual(recentMessages(messages, 4, 1000), messages.slice(2));
  assert.deepEqual(recentMessages(messages, 1, 1000), messages.slice(3));
});

test("recent conversation rejects a newest message beyond the budget", () => {
  const messages = [{ content: "x".repeat(2000) }];
  assert.deepEqual(recentMessages(messages, 4, 1000), []);
});

test("short conversational replies never swallow a substantive question", () => {
  assert.equal(socialReply("Hello there!", "Welcome"), "Welcome");
  assert.equal(socialReply("Thank you, that helped.", "Welcome"), "You’re welcome!");
  assert.equal(socialReply("Thanks, how do I publish?", "Welcome"), "");
  assert(isRestatement("Can you explain that more simply?"));
  assert(!isRestatement("Can you explain that plugin configuration?"));
});
