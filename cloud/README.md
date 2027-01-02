# Personal ChatGPT access

Static sites start with local models and Documentation. The model picker
only offers ChatGPT when a personal inference connection is configured.
A website login by itself grants no plan usage. Older sign-in URLs and
`handoff` entries are ignored. Remove them when updating a site.

## Connect independent documentation sites

From this checkout with Node.js 20 or newer, run `npm ci` and then
`npm run chatgpt`. If this version is already installed in another project,
run `npx --no-install smgen-assistant chatgpt` there instead.

Open http://127.0.0.1:8790/ in your browser. Leave this local tab open.
Choose a demo or enter the base URL of a site built with this version of the
plugin. The launcher opens that site and adds ChatGPT below the local choices.
Choose ChatGPT, sign in through the popup, approve plan use and press **Ask**.
Each site gets its own limited session. You can use sites on private
networks without publishing the documentation or registering them with OpenAI.

Only the launcher's own tab can enroll a site. The browser connects it to
the site's Assistant through a message channel. The local app accepts its
own session, answer and logout requests for that frame. It verifies the
OpenAI credentials and sends the question and relevant documentation to
OpenAI. Quit the launcher with Ctrl+C to end all sessions.

Open the site normally to use only local choices. On a site you maintain,
set `cloud: false` to disable the launcher. Some browsing context isolation
policies prevent a launcher tab from retaining a connection. Sites that
already set a listener URL use their existing single-site connection.

## Single-site setup

[OpenAI's open-source flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
uses a browser callback to a service on the reader's own computer. It needs
no local model or GPU. Use only on a device you control with a trusted site.
The site's scripts could use the active session. A browser may ask for
permission to connect to the local network. Keep the listener on loopback.

For a trusted local build, set this in `.smgen-assistant.yaml` and rebuild.

```yaml
cloud:
  chatgpt: http://127.0.0.1:8790
```

In a separate service environment without ChatGPT client credentials or an API
key, start the service on that same computer.

```sh
export CLOUD_ORIGIN=http://127.0.0.1:8790
export ASSISTANT_FRAME=http://127.0.0.1:8100/__smgen-assistant/frame.html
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

## Hosted applications

OpenAI's [website OAuth flow](https://developers.openai.com/siwc/website)
verifies identity. For hosted inference, the application operator needs
[ChatGPT plan access](https://openai.com/form/sign-in-with-chatgpt-interest/).
A website OAuth client or plugin install alone cannot enable it. No such
client is bundled with the package.

The optional Worker in this directory can test an identity handshake.
It has no model access and the Assistant does not use it to answer
questions. Use the public client IDs and callback paths in the table below.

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
