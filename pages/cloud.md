---
title: Personal ChatGPT access
description: Use an eligible ChatGPT plan in a local installation of SMGen Assistant.
weight: 5
llms: guides
menus:
  documentation:
    weight: 5
---

# Personal ChatGPT access

Local models and **Documentation** are available on ordinary visits.
The experimental ChatGPT launcher runs on your own computer and uses
[OpenAI's personal sign-in flow](https://developers.openai.com/siwc/token-sharing-open-source).
An eligible ChatGPT plan and Node.js 20 or newer are required.

## Start the launcher

From an up-to-date smgen-assistant checkout, run `npm ci` once.
Then start the launcher on the same computer as the browser.

```sh
npm run chatgpt
```

Open [the local launcher](http://127.0.0.1:8790/) and leave its tab open.
Choose a demo or enter the root URL of a trusted site running this version
of the plugin, such as `https://example.org/docs/`. The site opens in
a new tab. The launcher can connect several sites at once.
Each has a separate Assistant session.

## Ask in the Assistant

1. Open the model picker and choose **ChatGPT** below **Documentation**.
2. Select **Sign in with ChatGPT**. In the OpenAI popup, choose your account
   and approve plan use. The Assistant checks that the account has access
   to a model before enabling **Ask**.
3. Type your question and press **Ask**. OpenAI receives the question and
   relevant passages. The Assistant checks the reply sentence by sentence and
   links to the relevant documentation. If it cannot verify the answer, it
   labels the matching excerpts so you can read the source directly.
4. Select **Sign out** to end the session or switch back to a local option.

Stop the launcher with Ctrl+C when you finish. This ends all sessions.

## For site owners

Build with this version of SMGen Assistant. The launcher works with HTTPS
sites, including private networks, and local previews on `http://127.0.0.1`.
Only the reader's browser needs access to your site. OpenAI credentials
stay in the personal application. No per-site OAuth client, API key or
Worker is required. Set `cloud: false` in `.smgen-assistant.yaml` to turn
off personal connections.

The launcher uses a browser message channel between the tabs. A site that
isolates browsing contexts with `Cross-Origin-Opener-Policy: same-origin`
may block this connection. See the [setup guide](https://github.com/seanmorris/smgen-assistant/blob/master/cloud/README.md)
for a single-site configuration.

OpenAI requires a [loopback callback](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
for this flow. A hosted service that offers plan access without a reader's
local application has a [separate application process](https://openai.com/form/sign-in-with-chatgpt-interest/).


## Hosted sites

The experimental [Cloudflare Worker relay](https://github.com/seanmorris/smgen-assistant/blob/master/cloud/README.md#hosted-chatgpt-relay-experimental)
lets a site operator with approved hosted ChatGPT plan access offer the
same popup and in-panel answers without a local launcher. Ordinary website
sign-in alone cannot enable this. The hosted integration has been tested
with a simulated provider. Check the terms of your hosted client before
enabling it.

The panel names the relay before you sign in. Asking a question sends the
question and matching excerpts through that relay to OpenAI. This includes
content from private documentation, so check what you can share.
