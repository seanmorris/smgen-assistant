// Only the Node service imports this module. Keep provider credentials out of the site build.
import { identity } from "./oidc.mjs";
import { planAccount, planAnswer } from "./chatgpt.mjs";
export { secret } from "./oidc.mjs";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Some Node builds expose Web Crypto only through node:crypto. Both the
// shared OIDC code and jose use the standard global in this process.
globalThis.crypto ??= webcrypto;

const digest = value => createHash("sha256").update(value).digest("base64url");

// Only store a host ID and the issued registration for a single-user ChatGPT installation.
// Provider tokens are deliberately discarded at logout, expiration or process exit.
async function registration(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "registration.json");
  let data;
  try {
    data = JSON.parse(await readFile(file, "utf8"));
    if (!data.host) throw new Error("Invalid host registration");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    data = { host: "urn:uuid:" + randomUUID() };
    await writeFile(file, JSON.stringify(data), { flag: "wx", mode: 0o600 });
  }
  return {
    data,
    async remember(id, sub) {
      if (data.client && (data.client !== id || data.subject !== digest(sub))) throw new Error("Different account");
      data.client = id;
      data.subject = digest(sub);
      await writeFile(file, JSON.stringify(data), { mode: 0o600 });
    }
  };
}

export async function makeProvider(id, origin, env, fetcher = fetch, keySet) {
  if (id !== "chatgpt" || !env.CHATGPT_PLAN_DIR || !origin.startsWith("http://127.0.0.1:"))
    throw new Error("ChatGPT plan access requires a loopback listener");
  const registrationInfo = await registration(env.CHATGPT_PLAN_DIR);
  // Start the loopback listener even if discovery is temporarily offline.
  let auth;
  const model = env.CHATGPT_MODEL;
  return {
    async start(tx) {
      auth ??= identity(id, origin, { registrationInfo }, fetcher, keySet).catch(error => {
        auth = undefined;
        throw error;
      });
      return (await auth).start(tx);
    },
    async finish(tx, params) {
      const { subject, clientId, tokens } = await (await auth).finish(tx, params);
      const who = digest(id + ":" + subject);
      const account = await planAccount(tokens, model, fetcher);
      await registrationInfo.remember(clientId, subject);
      return { who, ...account };
    },
    async answer(account, messages, signal) {
      return planAnswer(account, messages, signal, fetcher);
    }
  };
}
