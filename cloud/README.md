# Cloud sign-in for SMGen Assistant

Local models appear first, followed by Documentation and the three cloud
models. A static site can provide in-panel answers on devices without a GPU.

## Browser sign-in on a static site

Serve the generated site over HTTPS or localhost. The defaults below need
no server process or registration with an identity provider. The reader
authorizes [OpenRouter](https://openrouter.ai/docs/guides/overview/auth/oauth)
in a separate portrait popup. The assistant requests 390 × 780 pixels where
space permits. Some browsers choose their own dimensions or open a tab.

```yaml
cloud:
  chatgpt: openrouter
  claude: openrouter
  gemini: openrouter
```

These choices route to GPT-5.4 mini, Claude Haiku 4.5 and Gemini 3.1 Flash
Lite. OpenRouter charges the reader’s OpenRouter account. The consent page
prefills a $1 cap and one-hour expiration. The reader can edit both before
approving. Chat subscriptions are separate.

- Keep the launcher, frame and callback on the same trusted origin.
  The existing `__smgen-assistant/frame.html` handles the return. Preserve
  its query string through redirects and exclude callback parameters from
  access logs. Use trusted scripts only. Scripts running on your origin
  could intercept a credential or use it to spend the reader’s credits.
- Allow `https://openrouter.ai` in the frame’s `connect-src` if you use CSP.
  Sign-in uses a popup, Web Crypto, PKCE with S256 and BroadcastChannel.
  The assistant holds the key only in memory. It sends the key exclusively
  to OpenRouter. Refreshing, disconnecting or selecting a local mode drops
  the key. Revoke it with **Manage key** or in [key settings](https://openrouter.ai/keys).
- **Ask** sends only the current question, instructions and matching
  passages to OpenRouter and the model provider. Requests use
  [data_collection set to deny](https://openrouter.ai/docs/guides/routing/provider-selection)
  for provider routing. If a request fails, the user chooses whether to retry.
  The assistant never silently sends a local question to a cloud provider.

Use `cloud: false` to hide the group. A mapping enables only the named
entries. Set an entry to `handoff` for copy and paste only. Readers can also
use **Review prompt** before connecting to OpenRouter.

## Optional direct provider sign-in

For a deployment with its own provider registrations, substitute an HTTPS
service origin for the relevant entries, for example
`claude: https://assistant-api.example.org`. The following instructions
apply only to this optional setup.

The package includes a small Node service. Run it separately from the static
site. An OAuth login proves identity. The server uses a site-funded API key
for the matching provider unless explicitly configured for the single-user
ChatGPT plan flow below. Ordinary consumer subscriptions do not supply a
website with API keys.

1. Use a dedicated HTTPS service origin and a site origin you trust. Set
   `CLOUD_ORIGIN` to the public origin of the service. Set `ASSISTANT_FRAME`
   to the exact HTTPS URL of the existing `__smgen-assistant/frame.html`
   including any site prefix. Keep the frame and embedding pages on the
   same origin. Omit query strings and fragments.
2. Register each web app and its exact callback below. Enable the authorization
   code flow with PKCE. Configure client secret POST for a confidential client.
   Keep all credentials in the service's secret store. Put only the public
   service origin in the YAML. Do not use a build-time environment file
   underneath the site's pages, static files or output directory.
3. Run the service from a project with the installed package. Use Node 22
   or a current Node 20 release. Proxy HTTPS to its loopback listener, preserving
   the public Host header. The default port is 8790. Suppress callback query
   strings, authorization headers and request bodies in logs.
4. Rebuild the static site. If using a Content Security Policy, allow the
   configured service in the frame's `connect-src`. Allow the sign-in tab.
   The provider redirects to the service, which returns a one-use ticket to
   the existing frame in the new tab. Only a reader who then clicks **Ask**
   sends the current question and retrieved excerpts to the service and model.

```sh
export CLOUD_ORIGIN=https://assistant-api.example.org
export ASSISTANT_FRAME=https://docs.example.org/manual/__smgen-assistant/frame.html
node node_modules/smgen-assistant/cloud/server.mjs
```

For each enabled provider, set all four environment variables using the given
prefix. For example, Gemini uses `GEMINI_CLIENT_ID`, `GEMINI_CLIENT_SECRET`,
`GEMINI_API_KEY` and `GEMINI_MODEL`. Choose a text model available to the API
account. Clients cannot override it. Omit the secret only for registered
public ChatGPT or Claude clients.

| Sign-in registration | Prefix | Callback path on CLOUD_ORIGIN | Inference |
| --- | --- | --- | --- |
| [Sign in with ChatGPT](https://developers.openai.com/siwc/website) | CHATGPT | `/chatgpt/callback` | OpenAI Responses API |
| [Sign in with Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude) | CLAUDE | `/claude/callback` | Anthropic Messages API |
| [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) | GEMINI | `/gemini/callback` | Gemini generateContent |

ChatGPT web sign-in and Claude sign-in may require provider approval.
Keep Claude on the default ES256 signing algorithm. Set up the Google OAuth
consent screen and enable the Gemini API for the billing project. Provider
API billing is separate from ChatGPT, Claude and Gemini chat subscriptions.

### Operating limits

This is a single-process reference service. Anyone allowed to sign in to the
configured OAuth app can use its model. Set provider budgets and edge rate
limits before exposing a funded endpoint. Authenticated visitors can make
custom requests within the limits. Do not rely on browser prompt formatting
for access control. The example allows 10 requests per identity and 100
across the process per hour. The counters reset on restart. Use shared
storage and enforce spending limits separately for multiple instances.

The server validates state, a browser cookie, PKCE, the ID-token signature,
issuer, audience, expiration and nonce. It stores short-lived sessions in
memory. The frame holds only an opaque service handle. It drops the handle
on reload, sign-out or a switch to another mode. Sign-out and mode switches
also attempt to end the server session, which expires within 30 minutes.
Provider logins and previously saved messages in this tab are independent.
Choose **New chat** to clear the conversation.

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
