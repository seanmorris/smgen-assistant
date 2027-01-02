# Cloud sign-in for SMGen Assistant

The picker lists local models first. Documentation answers work without a
GPU. ChatGPT, Claude and Gemini follow. Selecting a provider sends nothing.

## Static sites

By default, **Sign in to** opens a first-party sign-in page for the selected
chat. Readers can also open their chat directly from the prompt review. **Review** prepares an editable prompt on the
device. Readers can copy it, paste it into chat and use **Paste a reply**
to add the response to the Assistant with relevant documentation links.
The Assistant never reads the clipboard or the provider's page. Pasted
answers are labelled and kept with the conversation in this tab.

Set `cloud: false` in `.smgen-assistant.yaml` to remove cloud choices.
A mapping shows only the named providers. Leave `handoff` for a normal
direct chat link. Use an HTTPS origin only for a sign-in Worker you own.

```yaml
cloud:
  chatgpt: https://login.example.org
  claude: https://login.example.org
  gemini: handoff
```

## Add a sign-in popup

Use this option if you have registered a web sign-in app. It needs no
running Node server. A click opens the Worker, which sends the reader to
the official authorization page. After verifying identity it discards
the tokens and sends the same window to the official chat. This does not
give the site a model API credential or grant access to a subscription.
The provider may still require a separate chat login. A direct chat link
in the review dialog remains available to readers without OAuth.

1. From your SMGen site, install `smgen-deploy` and `smgen-assistant` as
   development dependencies. Run `npx smgen-deploy cloudflare-worker main
   --from smgen-assistant`. The generated workflow reads the Worker
   from the locked npm package. A site deployed to any static host can
   use it. See [Cloudflare deployment](https://seanmorris.github.io/smgen-extras/cloudflare.html).
2. Set a unique Worker name and the exact public HTTPS `OAUTH_ORIGIN` in
   `cloudflare/smgen-assistant/wrangler.toml`. Choose a dedicated,
   trusted origin without a path or trailing slash. Register each enabled
   provider with the matching callback below. Set only its public client
   ID in TOML. Some providers require approval.
3. Set `CLOUDFLARE_ACCOUNT_ID` as a GitHub Actions variable and
   `CLOUDFLARE_WORKERS_API_TOKEN` as a repository secret for publishing.
   Review and commit the workflow, TOML and npm manifests. The Worker
   refuses sign-in until its runtime secrets are present.
4. Store `OAUTH_COOKIE_KEY` as a Worker secret. Generate 32 random bytes
   in unpadded base64url format, for example using the pipeline below
   in your own trusted terminal. Use Wrangler's secret prompt for each
   confidential client. Google requires `GEMINI_CLIENT_SECRET`. Set
   `CHATGPT_CLIENT_SECRET` and `CLAUDE_CLIENT_SECRET` for confidential
   clients using secret POST. Leave those unset for registered public
   clients. Use ES256 for Claude ID tokens.
5. Set the selected entries in `.smgen-assistant.yaml` to the Worker
   origin, rebuild and test with a registered account. Leave providers
   without registration on `handoff`.

```sh
config=cloudflare/smgen-assistant/wrangler.toml
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' |
  npx wrangler secret put OAUTH_COOKIE_KEY --config "$config"
npx wrangler secret put GEMINI_CLIENT_SECRET --config "$config"
```

| Sign-in app | Public setting | Callback on OAUTH_ORIGIN |
| --- | --- | --- |
| [ChatGPT](https://developers.openai.com/siwc/website) | `CHATGPT_CLIENT_ID` | `/chatgpt/callback` |
| [Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude) | `CLAUDE_CLIENT_ID` | `/claude/callback` |
| [Google](https://developers.google.com/identity/openid-connect/openid-connect) | `GEMINI_CLIENT_ID` | `/gemini/callback` |

The Worker accepts only login and callback navigations. It binds the
authorization request to a five-minute encrypted, HttpOnly browser cookie.
It checks state, PKCE, the ID token signature, issuer, audience, nonce and
expiry. Keep callback query strings out of logs. The Worker stores no
accounts, accepts no prompt and holds no model API key. The GitHub editor
uses its own Worker and credentials.

## Use an eligible ChatGPT plan on your own device

[OpenAI's open-source flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
uses a browser callback to a service on the reader's own computer. It needs
no local model or GPU. Use only on a device you control with a trusted site.
The site's scripts could use the active session. A browser may ask for
permission to connect to the local network. Keep the listener on loopback.

Configure the ChatGPT entry as `chatgpt: http://127.0.0.1:8790`. In a
separate service environment without ChatGPT client credentials or an API
key, start the service on that same computer.

```sh
export CLOUD_ORIGIN=http://127.0.0.1:8790
export ASSISTANT_FRAME=https://docs.example.org/manual/__smgen-assistant/frame.html
export CHATGPT_PLAN_DIR="$HOME/.config/smgen-assistant"
node node_modules/smgen-assistant/cloud/server.mjs
```

Approve ChatGPT plan usage during sign-in. The service checks the granted
scopes and chooses the first visible model for that account, or the model
in `CHATGPT_MODEL` if set and available. The registration directory must be
private and outside the site. It holds a stable host ID and one client
registration with a hashed account identifier. Use a separate directory
for another account. Tokens stay in memory and are never refreshed. Use
[ChatGPT usage settings](https://chatgpt.com/settings/usage) to manage access.
Never proxy or expose the personal listener as a public service.
