// @ts-check

/** @typedef {{chatgpt?: string}} CloudOptions */

/**
 * Only a personal ChatGPT listener on this computer can use a plan.
 * Check the origin again in the browser in case the site serves an older config.
 * @param {CloudOptions | undefined} cloud
 */
export function personalProvider(cloud) {
  const service = cloud?.chatgpt;
  if (typeof service !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(service)
      || !URL.canParse(service) || new URL(service).origin !== service) return;
  return /** @type {const} */ ({ id: "chatgpt", name: "ChatGPT", endpoint: service + "/chatgpt" });
}
