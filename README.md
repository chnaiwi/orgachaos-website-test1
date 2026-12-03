# OrgaChaos

A single-file website (Arabic/English) with a Markdown blog, a video/card
section, and OrgaBot — an assistant that the site owner can ask to publish
articles, add cards and send notices.

## Run

```bash
cp .env.example .env      # optional: add keys, see "Assistant providers"
python3 server.py         # http://localhost:3000  (PORT=... to change)
```

No build step and no dependencies: `server.py` (Python 3, standard library
only) serves the pages, `/api/*` and the static files.

Content lives in `site.json`, the owner account verifier in `owner.json`, a key
saved from the owner console in `ai.json`, saved conversations in `chats.json`
and the notification feed in `activity.json` (all mode 0600, git-ignored).
Reads of `chats.json` and `activity.json` are owner-only and never served as
static files.

## Pages

| Path | What it is |
|---|---|
| `/` | Home page: hero, videos, blog, about |
| `/blog`, `/blog/<slug>` | Blog index and article pages |
| `/login` | Owner sign-in / first-time password setup |
| `/owner.html` | Owner console: content, AI key, password |
| `standalone/index.html` | The whole site in one file, no server |

### The whole site as one file

`standalone/index.html` carries its own styles, scripts, logo and both
languages, so a plain static server shows it with no `server.py` at all:

```bash
python3 -m http.server 8080 --directory standalone   # http://localhost:8080
```

Without the site server behind it, the page hides the sign-in and owner-console
links and leaves OrgaBot away, because only `server.py` answers those. Run
`python3 server.py` and open `/standalone/index.html` to get the owner console
and the assistant in that same file as well.

## Brand

The logo lives in `brand/` and is shared by every page:

| File | Used for |
|---|---|
| `orgachaos-mark.svg` | Header icon, favicon, sign-in page (crisp at 36–43px) |
| `orgachaos-logo.webp` | Full lockup in the hero and the About block |
| `orgachaos-logo-source.webp` | The original artwork both files were cut from |

`standalone/index.html` keeps them inline (the icon as an SVG data URI, the
lockup as a resized WebP data URI), so that one file still works on its own.

Only the owner may change the site or use the assistant. Ownership is decided
on the server (`owner_signed_in()`); in a preview frame, where the session
cookie is blocked, the sign-in page hands the browser a signed token that the
page forwards as `X-Owner-Token`.

## Assistant providers

`server.py` tries these in order and uses the first one that answers:

1. the keys saved in the owner console, newest first (Upstage / Groq / Gemini
   / OpenRouter, or any endpoint typed into the form),
2. `OPENLLM_API_KEY` + `OPENLLM_ENDPOINT`,
3. `GROQ_API_KEY`, then `GEMINI_API_KEY`, then `ZAI_API_KEY`,
   then `OPENROUTER_API_KEY`,
4. `AI_API_KEY` + `AI_BASE_URL` — any OpenAI-compatible endpoint,
5. the keyless public endpoint (`PUBLIC_AI_*`).

The console keeps up to `AI_KEYS_MAX` (8) keys in `ai.json` (0600, never served).
A pasted key is saved only when its provider answers; a refused key is reported
with the provider's own words and is not stored, so the chain never holds a key
that does not work. When the list is already full, a new provider is refused
with `409 {"error": "full"}` and nothing is dropped: the console says so and the
owner removes one provider first. Re-saving a key for a provider already in the
list replaces that entry and needs no free slot. A key whose prefix is not recognised — or any other
OpenAI-compatible endpoint — uses the endpoint and model typed next to it, e.g.
`https://api.openai.com/v1` with `gpt-4o`.

`GET /api/health` reports the chosen provider name, its model and the whole
chain as names only — never a key.

### OmniRoute as the provider

[OmniRoute](https://github.com/cheaper-inference/OmniRoute) is a self-hosted
router that exposes one OpenAI-compatible endpoint in front of many providers.
It fits the `AI_*` slot:

```bash
npm i -g omniroute && omniroute serve --no-open   # dashboard + API on :20128
```

```dotenv
AI_BASE_URL=http://localhost:20128/v1
AI_API_KEY=local            # must be non-empty; OmniRoute serves an anonymous
                            # /v1 unless REQUIRE_API_KEY=true
AI_MODEL=ddgw/gpt-4o-mini   # keyless free route
```

OmniRoute must run on the same machine as `server.py` — the server reaches it
over plain HTTP, so `localhost:20128` means that machine, and an OmniRoute on
your own laptop is not reachable from a hosted server.

`ddgw/gpt-4o-mini` is DuckDuckGo AI Chat reached through OmniRoute: free, with
no account and no key. **It is unofficial** — a reverse-engineered web chat,
not an API DuckDuckGo supports — so it rate-limits, throttles under load and
can stop answering without notice. Use it to try the setup, not for
production. For steady use, create a client key in the OmniRoute dashboard and
point `AI_MODEL` at a provider you have credentials for; `auto/best-free` also
works once OmniRoute's Playwright/Chromium runtime is installed.

If OmniRoute rejects `AI_MODEL`, the server logs the rejection and falls
through to the next provider, ending at the public endpoint, so the assistant
keeps answering. `/api/health` then shows the fallback (`"mode": "public"`).

## What the assistant can make

Only for the signed-in owner (decided on the server), OrgaBot can:

- draw pictures (`generate_image`) — keyless via Pollinations by default; override
  the endpoint with `IMAGE_AI_ENDPOINT`;
- render short silent videos (`generate_video`) — needs `ffmpeg` on the server
  (a system package, or `pip install imageio-ffmpeg`);
- save complete code files (`write_code`) for download.

Generated files live under `/uploads/` and are served and downloadable like any
uploaded file. The keyless image tier allows roughly one picture every 45
seconds and refuses extra ones with `402 FREE_LIMIT`, so the server waits for
its `Retry-After` and tries again instead of reporting a failure; video scenes
use the same path, which is why a 4-scene clip takes a couple of minutes.

A video job is bounded by `VIDEO_BUDGET_SECONDS` (240): when the free tier
keeps throttling it, the server stops, posts nothing and says why, instead of
holding the request open. The page has its own watchdog
(`CHAT_TIMEOUT_MS` in `agent.js`, six minutes): if a reply still has not
arrived it releases the composer and points at the videos/blog sections, so a
slow clip never leaves the conversation stuck on "working…".

For the owner, the prompt also carries the site's live list of articles,
videos and banner text (`owner_site_note()`), and `skills.py` ships its method
playbooks in every request, so the assistant answers about the site from real
content instead of guessing, and treats each task the way its playbook says.

## Conversations and notifications

OrgaBot keeps its conversations on the server, so the owner can come back to
them from any device: the newest one is restored when the assistant opens, and
the clock button in its header lists every saved chat (open one, delete one, or
start a new one). Only the owner can read them (`GET /api/owner/chats`).

The bell in the site header shows the owner's activity feed: every change the
assistant made through its actions, and every change the owner made in the
console (cards, banner, AI key). It polls while the page is open, offers
"Clear all", and can ask the browser for desktop notifications
(`POST /api/owner/notifications` marks the feed read or clears it).
