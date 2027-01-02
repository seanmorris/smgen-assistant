---
title: Cloud sign-in
description: Choose ChatGPT, Claude or Gemini without downloading a local model.
weight: 5
llms: guides
menus:
  documentation:
    weight: 5
---

# Cloud sign-in

Open the model list beneath the question box. Models that run on this
device appear first. **Documentation** finds answers without a model.
**ChatGPT**, **Claude** and **Gemini** appear in the **Cloud · Sign in** group below
them. Choosing one never sends a question or downloads a local model.

## Ask in a provider’s chat

1. Choose a provider and select **Sign in to ChatGPT**, **Sign in to Claude**
   or **Sign in to Gemini**. Sign in on the provider’s own site. If you’re
   already signed in, you can skip this step.
2. Type a question. Select **Review** to inspect the
   question and related documentation. Edit or remove anything you want
   to keep private.
3. Select **Copy prompt** and **Open**. Paste the prompt and send it. If clipboard access is blocked,
   copy the selected text using your device’s Copy command.
4. To keep the response here, copy it from chat, return to **Review**,
   select **Paste a reply** and add it to the conversation. Check pasted
   replies against the linked documentation. **New chat** clears the
   conversation in this tab.

The arrow beside a name means the answer appears in a separate chat.
The assistant asks for a portrait popup up to 720 × 940 pixels. Browsers
can choose a different size or open a tab.

## Sign in from the Assistant

On sites with a registered sign-in app, the account button opens
**Sign in with ChatGPT**, **Sign in with Claude** or **Sign in with Google**
for Gemini. After sign-in the popup goes to the selected chat. You might
need to sign into the chat separately. Web sign-in verifies identity and
does not enable automatic replies from a consumer subscription.

## Configure a site

By default, sign-in and chat both open on the provider’s site. Set `cloud: false`
in `.smgen-assistant.yaml` to hide the group. A mapping shows only the
listed providers. This example uses the site's own sign-in Worker for
ChatGPT and Claude and a direct link for Gemini.

```yaml
cloud:
  chatgpt: https://login.example.org
  claude: https://login.example.org
  gemini: handoff
```

To generate a separate Worker workflow with `smgen-deploy`, run
`npx smgen-deploy cloudflare-worker main --from smgen-assistant`.
Register the exact callbacks and set Worker secrets as described in
`node_modules/smgen-assistant/cloud/README.md`. The Worker handles
sign-in only. It never receives prompts or replies.

The package also includes a separate personal option for [eligible
ChatGPT plans](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).
Only that option uses a listener on the reader’s own computer and can
return a cloud answer directly inside the panel. See the same setup guide.
