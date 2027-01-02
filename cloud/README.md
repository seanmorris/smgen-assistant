# Personal ChatGPT access

Static sites start with local models and Documentation. The model picker
offers ChatGPT when the personal launcher connects or a configured plan relay responds.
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

Unless the operator configures a separate relay or listener, ordinary
visits offer only local choices. Set `cloud: false` on a site you maintain
to disable both connections. Some browsing context isolation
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

## Hosted ChatGPT relay (experimental)

A site operator can run the Assistant Worker on their own Cloudflare account.
Readers then use the same model picker and popup without installing Node.
The GitHub editor keeps its own Worker and credentials.

**Provider access comes first.** [OpenAI's website flow](https://developers.openai.com/siwc/website)
provides identity. [Hosted plan usage](https://developers.openai.com/siwc/token-sharing-open-source)
requires separate access from OpenAI. Check the
[interest form](https://openai.com/form/sign-in-with-chatgpt-interest/) if
you need a hosted client. The public dynamic registration flow requires a
loopback callback. The Worker rejects that client ID.

This experimental adapter assumes a registered HTTPS client with
`resource.invoke` and `chatgpt.tokens.use.direct` for
`https://api.openai.com/v1`, the visible model catalog and the Responses API.
Confirm the contract of your issued client before enabling it. The hosted
flow has been tested with a simulated issuer and Cloudflare runtime. It
has not been verified against a real hosted grant. The Worker refuses
identity-only tokens. It has no fallback API key or third-party AI gateway.

### Configure the Worker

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

The default mode only verifies identity in the popup. It cannot answer
questions and remains hidden in the model picker. The Worker binds state,
nonce and the PKCE verifier to an encrypted HttpOnly cookie for five minutes.

### Enable plan requests

After confirming hosted access, set `CHATGPT_CLIENT_ID` and `OAUTH_ORIGIN`
in the generated Worker configuration. Register the exact HTTPS callback
`https://login.example.org/chatgpt/callback` with your own hostname.
The adapter supports public clients and confidential clients using
`client_secret_post`. Uncomment the following settings in the template.
Use the actual Assistant frame URL on each trusted site.

```toml
# Under [vars]
CHATGPT_PLAN = "direct"
ASSISTANT_FRAMES = [
  "https://docs.example.org/manual/__smgen-assistant/frame.html",
  "https://intranet.example.org/__smgen-assistant/frame.html"
]

[[durable_objects.bindings]]
name = "CHATGPT_SESSIONS"
class_name = "ChatGPTSession"

[[migrations]]
tag = "assistant-v1"
new_sqlite_classes = ["ChatGPTSession"]
```

The optional `CHATGPT_MODEL` variable selects a visible model slug. Otherwise
the first visible model is used. Deploy this configuration before changing
the site. Set only the relay origin in the site's `.smgen-assistant.yaml`.

```yaml
cloud:
  chatgpt:
    relay: https://login.example.org
```

The frame checks the configured Worker when opened. The picker shows ChatGPT
last if the Worker recognizes that frame and reports plan mode. This check
does not establish that OpenAI has approved a client or that a reader has
an eligible plan. The popup and model check establish access at sign-in.

One Worker can allow multiple trusted frames. It never needs to fetch the
site. An intranet reader must be able to reach the Worker and OpenAI, and
selected text leaves the intranet when the reader asks a question. Origin
checks isolate different origins. Treat all scripts sharing one origin as
trusted, including projects published under different paths.

The Worker checks the ID token, granted scopes and model list. A private
[Durable Object](https://developers.cloudflare.com/durable-objects/) holds
the encrypted access token for at most 30 minutes. The one-use ticket
expires in one minute. Sign-out deletes the session. The frame receives
only a scoped session handle and model label. No refresh token is requested.
Each session allows up to ten questions. Requests contain the current
question, instructions and retrieved excerpts, including source URLs.
The relay sends them only to OpenAI with `store: false`. It never saves
prompts or responses. Disable request logging that captures callback
queries, authorization headers, or request bodies.

### Test without credentials

Run `npm run check` for unit and package checks. To run the optional full
relay simulation on Node 22 or newer, install Miniflare in a development
checkout and run the bundled Worker test.

```sh
npm install --no-save --package-lock=false miniflare@4.20260730.0
node eval/hosted-relay.mjs
```

This exercises mocked provider endpoints, signed ID tokens, a real Durable
Object in Miniflare, concurrent ticket redemption, logout and scope denial.
