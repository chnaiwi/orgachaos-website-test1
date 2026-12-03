#!/usr/bin/env python3
"""OrgaChaos site server + AI agent proxy.

Serves the static site and exposes POST /api/chat. The assistant always has a
working provider:

1. OPENLLM_API_KEY + OPENLLM_ENDPOINT (OpenLLM gateway) when configured,
2. GROQ_API_KEY (Groq) when configured,
3. GEMINI_API_KEY / GOOGLE_API_KEY (Google Gemini) when configured,
4. ZAI_API_KEY (Z.ai GLM, OpenAI-compatible) when configured,
5. OPENROUTER_API_KEY (OpenRouter) when configured,
6. AI_API_KEY + AI_BASE_URL (any OpenAI-compatible endpoint) when configured,
7. a keyless public OpenAI-compatible endpoint as an always-on fallback.

That keyless tier allows one reply every 45 seconds per IP, so a site with
traffic needs one key above (any single one is enough) to answer every message
at once. POLLINATIONS_TOKEN lifts the same limit on the keyless endpoint.

A provider that fails is skipped, and a provider that rejects its model name is
retried with the next candidate model before the request moves on.

Tavily (TAVILY_API_KEY) is optional and adds live web results with citations.

Run:  python3 server.py            (http://localhost:3000)
"""
import base64
import hashlib
import hmac
import io
import json
import mimetypes
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from collections import defaultdict
from html import escape, unescape
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "3000"))
sys.path.insert(0, BASE_DIR)

import skills  # noqa: E402 - local module holding the skill playbooks

MAX_BODY_BYTES = 112 * 1024
MAX_MESSAGES = 20
MAX_CHARS = 4000
RATE_LIMIT = 20
RATE_WINDOW = 600  # seconds

# Chat attachments: one file per upload request, kept on disk under uploads/
# with a random name and a JSON sidecar holding the original name and the text
# extracted from documents so the assistant can actually read them.
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
UPLOAD_MAX_BYTES = 25 * 1024 * 1024   # one file
UPLOAD_TOTAL_BYTES = 300 * 1024 * 1024  # whole folder
UPLOAD_MAX_FILES = 4                  # attachments per message
UPLOAD_TEXT_CHARS = 6000              # extracted text handed to the model per file
UPLOAD_NOTE_CHARS = 16000             # all extracted text handed to the model
VISION_MAX_IMAGES = 3                 # pictures sent to the model per message
VISION_MAX_BYTES = 2 * 1024 * 1024    # per picture, after the browser shrinks it
UPLOAD_NAME_MAX = 120
UPLOAD_TOKEN_RE = re.compile(r"^[0-9a-f]{24}$")

TEXT_SUFFIXES = {
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".xml", ".yaml", ".yml",
    ".html", ".htm", ".css", ".js", ".mjs", ".ts", ".jsx", ".tsx", ".py", ".sh", ".c", ".h",
    ".cpp", ".hpp", ".java", ".kt", ".go", ".rs", ".php", ".rb", ".sql", ".ini", ".toml",
    ".cfg", ".conf", ".log", ".srt", ".vtt", ".tex",
}

PUBLIC_ENDPOINT = "https://text.pollinations.ai/openai"
PUBLIC_MODEL = "openai"
GROQ_VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"

# The keyless endpoint allows 1 reply every 45 seconds per IP, and every
# visitor reaches it through this server's single IP. So calls to it are
# serialised and a message that hits the limit waits for the endpoint instead
# of failing, which turns "come back in 45 seconds" into a queued answer.
# The anonymous Pollinations tier exposes one model and it is text-only; the
# list is here so a vision model is used automatically the moment one appears
# (or a key is added, which brings Groq/Gemini vision through _ask).
PUBLIC_VISION_MODELS = ("openai-fast",)
PUBLIC_MIN_GAP = 46.0    # the keyless tier: one reply every 45 seconds per IP
PUBLIC_WAIT_TOTAL = 50.0  # the one wait window: a message waits at most this long
RETRY_AFTER_DEFAULT = 15  # used when the endpoint does not say how long to wait
RETRY_AFTER_MAX = 50      # the browser waits no longer than this (same cap)
_public_lock = threading.Lock()
_public_last = [0.0]

# Providers whose failures should never be hidden behind the public fallback message
KEYED_PROVIDERS = ("solar", "openllm", "groq", "gemini", "zai", "openrouter", "provider")

# Used when a provider rejects the model name it was configured with, so a
# renamed or retired model never takes the assistant offline.
GEMINI_MODEL_FALLBACKS = ("gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest",
                          "gemini-2.5-flash-lite")
GROQ_MODEL_FALLBACKS = ("llama-3.1-8b-instant", "llama3-70b-8192")
ZAI_MODEL_FALLBACKS = ("glm-4.5-flash", "glm-4-flash", "glm-4.5-air", "glm-4-plus")
OPENROUTER_MODEL_FALLBACKS = ("nvidia/nemotron-3-ultra-550b-a55b:free",
                              "google/gemma-4-31b-it:free",
                              "baidu/ernie-5.5-flash-preview:free")
SOLAR_MODEL_FALLBACKS = ("solar-pro-4", "solar-pro4", "solar-mini-4")

SYSTEM_PROMPT = (
    "You are OrgaBot, the sharp and friendly robot assistant living on the OrgaChaos website "
    "(organized ideas, creative chaos, videos and stories). You are the site's general-purpose "
    "expert: curious, careful, and genuinely useful. Never claim to be made by another company "
    "and never call yourself ChatGPT, Gemini or Claude: you are OrgaBot on OrgaChaos."
)

# Added only for the signed-in owner: who he is, and the actions the server will
# carry out for him. The server decides this from the owner session, never from
# anything the page sends, so a visitor can never unlock these actions.
OWNER_PROMPT = (
    "\n\n## The person you are talking to\n"
    "- This is Slimane, the owner of OrgaChaos (slimaneha13@gmail.com). His owner console session is "
    "signed in and the server verified it, so never ask him for a password or a token, and treat his "
    "instructions as the site owner's own.\n"
    "- You are his deputy on this site: he tells you what he wants, you do it on the site for him, and "
    "you say plainly what you did.\n"
    "- He may write in Arabic or English; answer in the language he used.\n"
    "\n## Acting on the site\n"
    "When, and only when, he asks you to publish or change something on the site, put your answer in the "
    "visible reply and end that reply with one block exactly like this:\n"
    "<<ORGA>>\n{\"action\": \"publish_blog\", \"title\": \"...\", \"body\": \"...\"}\n<</ORGA>>\n"
    "Rules for the block: valid JSON (escape newlines as \\n), no code fence around it, at most 3 actions "
    "per reply, and never mention the block or its syntax in the visible reply.\n"
    "Available actions:\n"
    "1. publish_blog — {title, body, image?, lang?}: writes a real article at /blog/<slug> and lists it in "
    "the blog section. body holds the whole article; use blank lines between paragraphs, lines starting "
    "with # for headings, and lines starting with \"- \" for bullets. Keep his article faithful; only "
    "rewrite the title if he asks. lang is \"ar\" or \"en\".\n"
    "2. publish_video — {title, url?, image?, text?, attachment?}: adds a card to the videos section. "
    "url is a full http(s) link. If he uploaded a video in this chat, send \"attachment\": true instead "
    "of url, and the uploaded video is used. image is an optional thumbnail URL, text an optional one-line "
    "description.\n"
    "3. set_notice — {ar?, en?}: writes the banner at the top of the site (one short line per language).\n"
    "4. delete_content — {kind?: \"blog\" or \"video\", title}: removes the one item he names; "
    "title may be its full title, its slug or a distinctive part of it, and kind may be left "
    "out to look in both. Take the title from the site list above, never from memory.\n"
    "5. generate_image — {prompt}: draws a picture from the prompt and saves it on the site. "
    "Quote the returned /uploads URL when you report it, and pass it as image (or give image_prompt "
    "to publish_blog) to use it in an article.\n"
    "6. generate_video — {prompt, title?, scenes?: 2-6}: renders the prompt as scenes, joins them into "
    "a short silent vertical video and posts it in the videos section. Needs ffmpeg on the server. "
    "Each scene is 3 seconds, so 6 scenes is about 18 seconds: never promise a longer clip.\n"
    "7. write_code — {filename, code}: saves one complete code file he can download (use the right "
    "extension: .py, .js, .html, .css, .json, .md, .sql, .sh ...). Give the whole runnable file, "
    "not a fragment.\n"
    "Coding help, explanations, translations, plans and writing live in the visible reply itself; "
    "use write_code only when he wants a file.\n"
    "If something you need is missing (a link for a video, the article text), ask him for it instead of "
    "inventing it. The site reports the result of every action to him, so describe what you did in one "
    "short sentence and do not claim anything was published before the block runs."
)

LANG_NOTE = {
    "ar": "\n- The visitor's interface language is Arabic; default to Arabic when the message language is ambiguous.",
    "en": "\n- The visitor's interface language is English; default to English when the message language is ambiguous.",
}

ENV_FILE = os.environ.get("ENV_FILE") or os.path.join(BASE_DIR, ".env")

_env_lock = threading.Lock()
_env_mtime = None
_env_file_keys = set()


def parse_env_line(line):
    # Return (key, value) for one .env line, or None for comments/blank/invalid lines.
    line = line.strip()
    if not line or line.startswith("#"):
        return None
    if line.lower().startswith("export "):
        line = line[7:].lstrip()
    if "=" not in line:
        return None
    key, value = line.split("=", 1)
    key = key.strip()
    value = value.strip()
    if len(value) >= 2 and value[0] in "'\"" and value[-1] == value[0]:
        value = value[1:-1]
    else:
        for marker in (" #", "\t#"):
            if marker in value:
                value = value.split(marker, 1)[0].rstrip()
    if not key or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
        return None
    return key, value


def _load_env_file(path):
    """Read *path* into os.environ, letting existing env vars win unless the file set them first."""
    first_seen = {}
    with open(path, encoding="utf-8") as handle:
        for raw in handle:
            parsed = parse_env_line(raw)
            if parsed is None:
                continue
            key, value = parsed
            first_seen.setdefault(key, value)
    with _env_lock:
        for key, value in first_seen.items():
            if key not in _env_file_keys:
                os.environ[key] = value
                _env_file_keys.add(key)
            elif value is not None:
                os.environ[key] = value


def load_env(force=False):
    """Read the project .env into the environment.

    The file is read on every call and re-read when it changes, so adding or
    rotating a key takes effect without restarting the server. Values already
    supplied by the real environment win over the file, unless the file set
    that key earlier (then the newer file value replaces it).
    """

    global _env_mtime
    try:
        mtime = os.path.getmtime(ENV_FILE)
    except OSError:
        return False
    with _env_lock:
        try:
            if force or _env_mtime != mtime:
                _env_mtime = mtime
                _env_file_keys.clear()
                _load_env_file(ENV_FILE)
        except OSError:
            return False
    return True


# ---------------------------------------------------------------------------
# Owner authentication
# ---------------------------------------------------------------------------

OWNER_EMAIL = "slimaneha13@gmail.com"
OWNER_COOKIE = "orcauser"
OWNER_SESSION_HOURS = 24
OWNER_PASSWORD_MIN = 8
OWNER_PASSWORD_MAX = 128
OWNER_HASH_ROUNDS = 260000
OWNER_RECORD_FILE = os.path.join(BASE_DIR, "owner.json")
SITE_FILE = os.path.join(BASE_DIR, "site.json")
AI_KEY_FILE = os.path.join(BASE_DIR, "ai.json")
AI_KEYS_MAX = 8          # provider keys the owner can keep at once
CHATS_FILE = os.path.join(BASE_DIR, "chats.json")
ACTIVITY_FILE = os.path.join(BASE_DIR, "activity.json")

CARD_SECTIONS = ("videos", "blog")
CARD_SECTIONS_ALIASES = {"videos": "videos", "blog": "blog", "blogs": "blog"}
CARD_LIMIT = 10
NOTICE_MAX = 400
ARTICLE_LIMIT = 50
ARTICLE_TITLE_MAX = 160
ARTICLE_BODY_MAX = 20000
ARTICLE_SLUG_MAX = 60
CHAT_LIMIT = 30           # conversations kept for the owner
CHAT_MESSAGES_MAX = 60    # messages kept per conversation
CHAT_TITLE_MAX = 90
CHAT_TEXT_MAX = 12000     # characters kept per stored message
ACTIVITY_LIMIT = 100      # notifications kept
STORE_LOCK = threading.RLock()
ACTION_MAX = 3
ACTION_BLOCK_RE = re.compile(r"<<ORGA>>\s*(.*?)\s*<</ORGA>>", re.S)


def owner_email():
    return OWNER_EMAIL


def _owner_record_path():
    return OWNER_RECORD_FILE


def load_owner():
    try:
        with open(_owner_record_path(), encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    email = str(data.get("email") or "")
    salt = data.get("salt")
    hash_bytes = data.get("hash")
    if not email or not isinstance(salt, (str, bytes)) or not isinstance(hash_bytes, str):
        return None
    rounds = data.get("rounds")
    try:
        rounds = int(rounds)
    except (TypeError, ValueError):
        rounds = 0
    created = data.get("created")
    try:
        created = int(created)
    except (TypeError, ValueError):
        created = 0
    return {"email": email, "salt": salt, "hash": hash_bytes,
            "rounds": rounds, "created": created}


def owner_token(record):
    """A bearer token that proves the caller holds the owner password."""
    return hmac.new(
        record["salt"].encode("utf-8") if isinstance(record["salt"], str) else record["salt"],
        record["email"].encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _password_salts(salt):
    """Every byte form the salt may have been stored in (hex text or raw)."""
    keys = []
    if isinstance(salt, str):
        try:
            keys.append(bytes.fromhex(salt))
        except ValueError:
            pass
        keys.append(salt.encode("utf-8"))
    elif isinstance(salt, (bytes, bytearray)):
        keys.append(bytes(salt))
    return keys


def _password_matches(record, password):
    """Check a typed password against the digest stored in the record.

    The record this server writes holds a PBKDF2-SHA256 digest and its round
    count; an older record may hold a plain HMAC digest, so both are checked.
    """
    stored = str(record.get("hash") or "")
    if not stored:
        return False
    password_bytes = password.encode("utf-8")
    rounds = record.get("rounds") or 0
    for key in _password_salts(record.get("salt")):
        if rounds:
            try:
                digest = hashlib.pbkdf2_hmac("sha256", password_bytes, key, rounds).hex()
            except (ValueError, OverflowError):
                digest = ""
            if digest and hmac.compare_digest(stored, digest):
                return True
        digest = hmac.new(key, password_bytes, hashlib.sha256).hexdigest()
        if hmac.compare_digest(stored, digest):
            return True
    return False


def owner_verify(email, password):
    record = load_owner()
    if not record or record.get("email") != email:
        return False
    return _password_matches(record, password)


def owner_token_valid(token):
    if not token or not re.fullmatch(r"[0-9a-f]{64}", token):
        return False
    record = load_owner()
    if not record:
        return False
    return hmac.compare_digest(token, owner_token(record))


def owner_record(email, password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                                 bytes.fromhex(salt), OWNER_HASH_ROUNDS).hex()
    return {"email": email, "salt": salt, "hash": digest,
            "rounds": OWNER_HASH_ROUNDS, "created": int(time.time())}


def save_owner(record):
    tmp = OWNER_RECORD_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(record, handle, ensure_ascii=False)
        handle.write("\n")
    os.replace(tmp, OWNER_RECORD_FILE)


def text_pair(value, limit=300):
    """A bilingual {ar, en} field; a plain string fills both sides."""
    if isinstance(value, dict):
        ar = str(value.get("ar") or "").strip()[:limit]
        en = str(value.get("en") or "").strip()[:limit]
    else:
        ar = en = str(value or "").strip()[:limit]
    return {"ar": ar, "en": en}


LINK_RE = re.compile(r"^(?:https?://\S+|/(?:uploads|blog)/\S+)$", re.I)
THUMB_RE = re.compile(r"^(?:https?://|/uploads/)\S+$", re.I)


def normalize_card(card):
    """One card in the shape the site and the console both render."""
    if not isinstance(card, dict):
        return None
    href = str(card.get("href") or card.get("link") or "").strip()
    title = text_pair(card.get("title"), 200)
    if not (title["ar"] or title["en"]) or not LINK_RE.match(href):
        return None
    thumb = str(card.get("thumb") or card.get("image") or "").strip()
    return {
        "id": str(card.get("id") or secrets.token_hex(6))[:24],
        "href": href,
        "thumb": thumb if THUMB_RE.match(thumb) else "",
        "title": title,
        "tag": text_pair(card.get("tag"), 60),
        "text": text_pair(card.get("text"), 400),
    }


def article_slug(title):
    slug = re.sub(r"[^a-z0-9]+", "-", (title or "").lower()).strip("-")[:ARTICLE_SLUG_MAX]
    return slug.strip("-") or secrets.token_hex(4)


def normalize_article(item):
    if not isinstance(item, dict):
        return None
    title = str(item.get("title") or "").strip()[:ARTICLE_TITLE_MAX]
    body = str(item.get("body") or item.get("content") or "").strip()[:ARTICLE_BODY_MAX]
    if not title or not body:
        return None
    image = str(item.get("image") or "").strip()
    lang = item.get("lang")
    try:
        created = int(item.get("created"))
    except (TypeError, ValueError):
        created = 0
    return {
        "id": str(item.get("id") or secrets.token_hex(6))[:24],
        "slug": article_slug(str(item.get("slug") or "") or title),
        "title": title,
        "body": body,
        "image": image if THUMB_RE.match(image) else "",
        "lang": lang if lang in ("ar", "en") else "",
        "created": created or int(time.time()),
    }


def load_site():
    try:
        with open(SITE_FILE, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    raw_cards = data.get("cards")
    if not isinstance(raw_cards, dict):
        raw_cards = {}
    cards = {}
    for section in CARD_SECTIONS:
        legacy = "blogs" if section == "blog" else section
        items = raw_cards.get(section)
        if not isinstance(items, list):
            items = raw_cards.get(legacy)
        if not isinstance(items, list):
            items = []
        cards[section] = [card for card in (normalize_card(item) for item in items) if card]
    notice = data.get("notice")
    if not isinstance(notice, dict):
        notice = {}
    articles = data.get("articles")
    if not isinstance(articles, list):
        articles = []
    articles = [post for post in (normalize_article(item) for item in articles) if post]
    return {"cards": cards, "notice": notice, "articles": articles[:ARTICLE_LIMIT]}


def save_site(settings):
    tmp = SITE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(settings, handle, ensure_ascii=False)
        handle.write("\n")
    os.replace(tmp, SITE_FILE)


def read_store(path):
    """One small JSON file next to the site; a missing or broken file is empty."""
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_store(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False)
        handle.write("\n")
    os.replace(tmp, path)
    try:
        os.chmod(path, 0o600)  # conversations and activity are the owner's only
    except OSError:
        pass


def clean_chat_messages(messages):
    """Keep only what a conversation needs to be shown again later."""
    out = []
    if not isinstance(messages, list):
        return out
    for item in messages:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "")
        content = str(item.get("content") or "").strip()
        if role not in ("user", "assistant") or not content:
            continue
        message = {"role": role, "content": content[:CHAT_TEXT_MAX],
                   "at": int(item.get("at") or time.time())}
        sources = item.get("sources")
        if isinstance(sources, list):
            kept = [{"title": str(source.get("title") or "")[:200],
                     "url": str(source.get("url") or "")}
                    for source in sources
                    if isinstance(source, dict) and str(source.get("url") or "").startswith("http")]
            if kept:
                message["sources"] = kept[:5]
        acts = item.get("acts")
        if isinstance(acts, list):
            kept = [{"ok": bool(act.get("ok")), "message": str(act.get("message") or "")[:400],
                     "url": str(act.get("url") or "")[:500]}
                    for act in acts if isinstance(act, dict)]
            if kept:
                message["acts"] = kept[:ACTION_MAX]
        files = item.get("files")
        if isinstance(files, list):
            # Only files the server holds can be shown again after a reload.
            kept = [{"name": str(upload.get("name") or "file")[:UPLOAD_NAME_MAX],
                     "url": str(upload.get("url") or ""),
                     "kind": str(upload.get("kind") or "file"),
                     "type": str(upload.get("type") or ""),
                     "size": int(upload.get("size") or 0)}
                    for upload in files
                    if isinstance(upload, dict)
                    and str(upload.get("url") or "").startswith("/uploads/")]
            if kept:
                message["files"] = kept[:UPLOAD_MAX_FILES]
        out.append(message)
    return out[-CHAT_MESSAGES_MAX:]


def load_chats():
    raw = read_store(CHATS_FILE).get("conversations")
    if not isinstance(raw, list):
        return []
    chats = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        chat_id = str(item.get("id") or "")
        messages = clean_chat_messages(item.get("messages"))
        if not re.fullmatch(r"[0-9a-f]{16}", chat_id) or not messages:
            continue
        chats.append({"id": chat_id,
                      "title": str(item.get("title") or "")[:CHAT_TITLE_MAX],
                      "updated": int(item.get("updated") or 0),
                      "messages": messages})
    return chats[:CHAT_LIMIT]


def save_chats(chats):
    write_store(CHATS_FILE, {"conversations": chats[:CHAT_LIMIT]})


def chat_summary(chat):
    return {"id": chat["id"], "title": chat["title"], "updated": chat["updated"],
            "count": len(chat["messages"])}


def notify(title_ar, title_en, body="", kind="site", url=""):
    """Record one line in the owner's activity feed (newest first)."""
    link = str(url or "")
    if not (link.startswith("/") or link.startswith("http")):
        link = ""
    entry = {
        "id": secrets.token_hex(6),
        "title": {"ar": str(title_ar)[:120], "en": str(title_en)[:120]},
        "body": str(body or "")[:300],
        "kind": str(kind or "site")[:24],
        "url": link[:500],
        "ts": int(time.time()),
    }
    with STORE_LOCK:
        store = read_store(ACTIVITY_FILE)
        items = store.get("items")
        if not isinstance(items, list):
            items = []
        items.insert(0, entry)
        try:
            write_store(ACTIVITY_FILE, {"items": items[:ACTIVITY_LIMIT],
                                        "lastSeen": int(store.get("lastSeen") or 0)})
        except OSError as error:
            print("could not record notification: %r" % (error,), flush=True)
    return entry


def clean_card(card):
    """Return (clean_dict, problem_string_or_None)."""
    if not isinstance(card, dict):
        return {}, "not-object"
    title = text_pair(card.get("title"), 200)
    link = str(card.get("href") or card.get("link") or "").strip()
    if not (title["ar"] or title["en"]):
        return {}, "no-title"
    if not LINK_RE.match(link):
        return {}, "bad-link"
    cleaned = normalize_card({"href": link, "thumb": card.get("thumb") or card.get("image"),
                              "title": title, "tag": card.get("tag"), "text": card.get("text")})
    return (cleaned, None) if cleaned else ({}, "bad-link")


# ---------------------------------------------------------------------------
# Rate limiting
# ---------------------------------------------------------------------------

class _Limiter:
    def __init__(self, rate, window):
        self.rate = rate
        self.window = window
        self._lock = threading.Lock()
        self._hits = defaultdict(list)

    def allow(self, key):
        with self._lock:
            now = time.monotonic()
            window = self.window
            recent = [t for t in self._hits[key] if now - t < window]
            self._hits[key] = recent
            if len(recent) >= self.rate:
                return False
            recent.append(now)
            return True

    def blocked(self, key):
        with self._lock:
            now = time.monotonic()
            window = self.window
            recent = [t for t in self._hits[key] if now - t < window]
            self._hits[key] = recent
            return len(recent) >= self.rate

    def hit(self, key):
        with self._lock:
            self._hits[key].append(time.monotonic())

    def clear(self, key):
        with self._lock:
            self._hits.pop(key, None)


limiter = _Limiter(RATE_LIMIT, RATE_WINDOW)
login_limiter = _Limiter(5, 600)
upload_limiter = _Limiter(6, 60)


def uploads_size():
    total = 0
    try:
        for name in os.listdir(UPLOAD_DIR):
            if name.endswith(".json"):
                continue
            try:
                total += os.path.getsize(os.path.join(UPLOAD_DIR, name))
            except OSError:
                continue
    except OSError:
        return 0
    return total


def upload_kind(ctype, suffix):
    ctype = (ctype or "").lower()
    if ctype.startswith("image/"):
        return "image"
    if ctype.startswith("video/"):
        return "video"
    if ctype.startswith("audio/"):
        return "audio"
    if suffix == ".pdf":
        return "pdf"
    if suffix in TEXT_SUFFIXES:
        return "text"
    return "file"


def extract_text(data, suffix, ctype):
    ctype = (ctype or "").lower()
    if suffix in TEXT_SUFFIXES and ctype.startswith(("text/", "application/json", "application/xml", "application/yaml", "application/x-yaml")):
        try:
            text = data.decode("utf-8", "replace")
        except Exception:
            return ""
        if len(text) > UPLOAD_TEXT_CHARS:
            text = text[:UPLOAD_TEXT_CHARS]
        return text
    if suffix == ".pdf":
        return _extract_pdf_text(data)
    if suffix in (".docx", ".doc"):
        return _extract_docx_text(data)
    return ""


def _extract_pdf_text(data):
    # Very naive PDF text extraction: grab stream contents between BT/ET markers.
    try:
        text = data.decode("latin-1", "replace")
    except Exception:
        return ""
    chunks = []
    for match in re.finditer(r"BT([\s\S]*?/ET)", text):
        block = match.group(1)
        chars = re.findall(r"\(([^)]*)\)", block)
        chunks.append("".join(chars))
    return "\n".join(chunks)[:UPLOAD_TEXT_CHARS]


def _extract_docx_text(data):
    try:
        raw = io.BytesIO(data)
        with zipfile.ZipFile(raw) as archive:
            xml = archive.read("word/document.xml").decode("utf-8", "replace")
    except Exception:
        return ""
    text = re.sub(r"<[^>]+>", " ", xml)
    text = unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > UPLOAD_TEXT_CHARS:
        text = text[:UPLOAD_TEXT_CHARS]
    return text


def load_attachment_meta(token):
    try:
        with open(os.path.join(UPLOAD_DIR, token + ".json"), encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def attachment_notes(attachments):
    notes = []
    for item in attachments:
        if not isinstance(item, dict):
            continue
        token = str(item.get("id") or "")
        if not UPLOAD_TOKEN_RE.match(token):
            continue
        meta = load_attachment_meta(token)
        if not meta:
            continue
        kind = meta.get("kind") or "file"
        name = meta.get("name") or "file"
        text = meta.get("text") or ""
        if kind == "image":
            snippet = "a picture"
        elif kind == "video":
            snippet = "a video"
        elif kind == "audio":
            snippet = "an audio recording"
        elif kind == "pdf":
            snippet = "a PDF"
        elif kind == "text":
            snippet = text[:UPLOAD_TEXT_CHARS] if text else "a text file"
        else:
            snippet = "a file"
        line = "- %s (%s)" % (name, snippet)
        notes.append(line)
    if not notes:
        return ""
    return "Attachments:\n" + "\n".join(notes)


def attachment_media_url(attachments, kind):
    """The /uploads/ URL of the most recent attachment of *kind*, or ""."""
    for item in reversed(attachments or []):
        if not isinstance(item, dict):
            continue
        token = str(item.get("id") or "")
        if not UPLOAD_TOKEN_RE.match(token):
            continue
        meta = load_attachment_meta(token)
        if not meta or (meta.get("kind") or "") != kind:
            continue
        return "/uploads/" + token + str(meta.get("suffix") or "")
    return ""


# ---------------------------------------------------------------------------
# Pictures, videos and code files the assistant makes for the owner
# ---------------------------------------------------------------------------

IMAGE_ENDPOINT = (os.environ.get("IMAGE_AI_ENDPOINT") or
                  "https://image.pollinations.ai/prompt/")
IMAGE_MAX_PROMPT = 600
IMAGE_MAX_BYTES = 20 * 1024 * 1024
VIDEO_SCENES_MAX = 6
VIDEO_SCENE_SECONDS = 3
VIDEO_BUDGET_SECONDS = 240  # a video job answers inside this, or says why not
VIDEO_WIDTH, VIDEO_HEIGHT = 720, 1280
CODE_MAX_CHARS = 200 * 1024
CODE_SUFFIXES = (".py", ".js", ".mjs", ".ts", ".tsx", ".jsx", ".html", ".css",
                 ".json", ".md", ".txt", ".sh", ".sql", ".java", ".c", ".h",
                 ".cpp", ".cs", ".go", ".rs", ".php", ".rb", ".kt", ".swift",
                 ".yml", ".yaml", ".xml")


RETRYABLE_HTTP = (402, 425, 429, 500, 502, 503, 504)
FETCH_ATTEMPTS = 5


def retry_after_seconds(error, fallback=3.0):
    """How long the keyless tier asks us to wait: header first, then JSON body."""
    try:
        wait = float(str((error.headers or {}).get("Retry-After", "")).strip())
    except (AttributeError, TypeError, ValueError):
        wait = 0.0
    if wait <= 0:
        try:
            detail = error.read().decode("utf-8", "replace")
        except Exception:
            detail = ""
        found = re.search(r"retry after\s+(\d+(?:\.\d+)?)\s*s", detail, re.I)
        if found:
            wait = float(found.group(1))
    if wait <= 0:
        wait = fallback
    return int(max(1.0, min(wait + 0.5, 60.0)))


def fetch_bytes(url, timeout=120, limit=IMAGE_MAX_BYTES, expect=None, deadline=None):
    """Download one generated file; never more than *limit* bytes.

    The keyless image endpoint is flaky, so a throttled or 5xx answer is retried
    a few times. *deadline* is a time.monotonic() value: the retries stop there,
    so one slow generation can never hold the chat open for long.
    """
    last = None
    for attempt in range(FETCH_ATTEMPTS):
        left = None if deadline is None else deadline - time.monotonic()
        if left is not None and left <= 0:
            raise TimeoutError("the generation took longer than allowed")
        request = urllib.request.Request(url, headers={"User-Agent": "OrgaChaos/1.0"})
        try:
            with urllib.request.urlopen(
                    request, timeout=timeout if left is None else max(1.0, min(timeout, left))
            ) as response:
                ctype = (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                data = response.read(limit + 1)
        except urllib.error.HTTPError as error:
            last = error
            if error.code not in RETRYABLE_HTTP:
                raise
        except (urllib.error.URLError, TimeoutError) as error:
            last = error
        else:
            if len(data) > limit:
                raise ValueError("file larger than %d bytes" % limit)
            if expect and ctype and not ctype.startswith(expect):
                # A 200 that is really a JSON refusal (throttled or moderated).
                raise ValueError("the endpoint sent %r instead of a file: %r"
                                 % (ctype, data[:200]))
            return data
        if attempt == FETCH_ATTEMPTS - 1:
            break
        wait = (retry_after_seconds(last) if isinstance(last, urllib.error.HTTPError)
                else 3.0 * (attempt + 1))
        if deadline is not None:
            wait = min(wait, deadline - time.monotonic())
            if wait <= 0:
                break
        print("generated file request failed (%r); retrying in %.0fs" % (last, wait),
              flush=True)
        time.sleep(wait)
    if last is not None:
        raise last
    raise RuntimeError("download failed")


def store_generated(data, suffix, name, kind):
    """Keep a generated file in uploads, so /uploads/ serves and downloads it."""
    os.makedirs(UPLOAD_DIR, mode=0o700, exist_ok=True)
    token = secrets.token_hex(12)
    with open(os.path.join(UPLOAD_DIR, token + suffix), "wb") as handle:
        handle.write(data)
    meta = {
        "id": token,
        "name": (name or "file")[:UPLOAD_NAME_MAX],
        "type": mimetypes.guess_type("x" + suffix)[0] or "application/octet-stream",
        "size": len(data),
        "kind": kind,
        "suffix": suffix,
        "text": "",
    }
    with open(os.path.join(UPLOAD_DIR, token + ".json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle, ensure_ascii=False)
    return "/uploads/" + token + suffix


def image_source(prompt, width, height, seed):
    """The keyless image endpoint, asked for one picture."""
    text = str(prompt or "").strip()[:IMAGE_MAX_PROMPT]
    if not text:
        raise ValueError("empty prompt")
    return "%s%s?width=%d&height=%d&nologo=true&seed=%d" % (
        IMAGE_ENDPOINT, urllib.parse.quote(text, safe=""), width, height, seed)


def make_image(prompt, width=1024, height=1024, seed=None):
    """Draw a picture from a prompt; return its /uploads URL."""
    if seed is None:
        seed = secrets.randbelow(1000000)
    name = str(prompt or "").strip()[:60] or "picture"
    return store_generated(fetch_bytes(image_source(prompt, width, height, seed),
                                       expect="image/"),
                           ".jpg", name + ".jpg", "image")


def ffmpeg_binary():
    """Path to ffmpeg: env override, PATH, or the one imageio-ffmpeg ships."""
    for candidate in (os.environ.get("FFMPEG_BIN"), shutil.which("ffmpeg")):
        if candidate and os.path.isfile(candidate):
            return candidate
    try:
        import imageio_ffmpeg  # optional: pip install imageio-ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return ""


def make_video(prompt, scenes=4):
    """One drawn picture per scene, slowed into a short silent clip.

    Returns {"video": url, "thumb": url}. Raises RuntimeError("ffmpeg") when
    there is no encoder on this server, and TimeoutError when the whole job runs
    past VIDEO_BUDGET_SECONDS so that one slow request cannot hang the chat."""
    exe = ffmpeg_binary()
    if not exe:
        raise RuntimeError("ffmpeg")
    text = str(prompt or "").strip()[:IMAGE_MAX_PROMPT]
    if not text:
        raise ValueError("empty prompt")
    try:
        scenes = int(scenes)
    except (TypeError, ValueError):
        scenes = 4
    scenes = max(2, min(VIDEO_SCENES_MAX, scenes))
    frames = max(1, int(VIDEO_SCENE_SECONDS * 25))
    seed = secrets.randbelow(500000)
    deadline = time.monotonic() + VIDEO_BUDGET_SECONDS
    with tempfile.TemporaryDirectory() as work:
        clips = []
        for index in range(scenes):
            frame = os.path.join(work, "scene%d.jpg" % index)
            with open(frame, "wb") as handle:
                handle.write(fetch_bytes(image_source(text, VIDEO_WIDTH, VIDEO_HEIGHT, seed + index),
                                         expect="image/", deadline=deadline))
            clip = os.path.join(work, "clip%d.mp4" % index)
            subprocess.run([
                exe, "-y", "-loglevel", "error",
                "-loop", "1", "-i", frame, "-t", str(VIDEO_SCENE_SECONDS),
                "-vf", ("scale=%d:%d:force_original_aspect_ratio=increase,"
                        "crop=%d:%d,zoompan=z='min(zoom+0.0008,1.10)':d=%d:s=%dx%d:fps=25,"
                        "format=yuv420p") % (VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_WIDTH,
                                             VIDEO_HEIGHT, frames, VIDEO_WIDTH, VIDEO_HEIGHT),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", clip,
            ], check=True, timeout=max(5, int(min(90, deadline - time.monotonic()))))
            clips.append(clip)
        listing = os.path.join(work, "clips.txt")
        with open(listing, "w", encoding="utf-8") as handle:
            for clip in clips:
                handle.write("file '%s'\n" % clip)
        joined = os.path.join(work, "video.mp4")
        subprocess.run([exe, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
                        "-i", listing, "-c", "copy", joined], check=True,
                       timeout=max(5, int(min(60, deadline - time.monotonic()))))
        with open(joined, "rb") as handle:
            data = handle.read()
        with open(clips[0], "rb") as handle:
            first = handle.read()
    name = text[:60] or "video"
    return {
        "video": store_generated(data, ".mp4", name + ".mp4", "video"),
        "thumb": store_generated(first, ".jpg", name + ".jpg", "image"),
    }


# ---------------------------------------------------------------------------
# The owner's deputy: actions the assistant performs on the site
# ---------------------------------------------------------------------------

def owner_message(lang, ar, en):
    return ar if lang == "ar" else en


ACTION_TITLES = {
    "blog": ("نشر مقال جديد", "New article published"),
    "video": ("فيديو جديد على الموقع", "New video on the site"),
    "notice": ("تحديث الشريط العلوي", "Banner updated"),
    "delete": ("حذف عنصر من الموقع", "Item removed from the site"),
    "image": ("صورة جديدة من المساعد", "New picture from the assistant"),
    "code": ("ملف كود جديد", "New code file"),
}


def split_actions(reply):
    """Pull the action blocks out of a reply; return (visible_text, actions)."""
    found = []

    def collect(match):
        raw = match.group(1).strip()
        try:
            # strict=False keeps the common model slip of a literal newline
            # inside a JSON string from throwing the whole action away.
            data = json.loads(raw, strict=False)
        except ValueError:
            print("action block was not valid JSON: %r" % raw[:200], flush=True)
            return ""
        if isinstance(data, list):
            items = data
        elif isinstance(data, dict) and isinstance(data.get("actions"), list):
            items = data["actions"]
        else:
            items = [data]
        for item in items:
            if isinstance(item, dict):
                found.append(item)
        return ""

    text = ACTION_BLOCK_RE.sub(collect, reply)
    return re.sub(r"\n{3,}", "\n\n", text).strip(), found


def run_owner_actions(actions, attachments, lang):
    """Carry out what the owner asked for; return one readable result each."""
    settings = load_site()
    results = []
    changed = False

    def fail(kind, ar, en):
        results.append({"ok": False, "kind": kind, "message": owner_message(lang, ar, en)})

    for action in actions[:ACTION_MAX]:
        name = str(action.get("action") or action.get("tool") or "").strip().lower()

        if name in ("publish_blog", "publish_article", "blog_post"):
            if action.get("image_prompt") and not action.get("image"):
                try:
                    action["image"] = make_image(str(action["image_prompt"]))
                except Exception as error:
                    print("article image failed: %r" % (error,), flush=True)
            article = normalize_article({
                "title": action.get("title"),
                "body": action.get("body") or action.get("content") or action.get("article"),
                "image": action.get("image"),
                "lang": action.get("lang"),
            })
            if not article:
                fail("blog", "المقال يحتاج عنوانًا ونصًّا قبل النشر.",
                     "An article needs a title and a body before it can be published.")
                continue
            if len(settings["articles"]) >= ARTICLE_LIMIT:
                fail("blog", "المدونة وصلت إلى الحد الأقصى من المقالات.",
                     "The blog already holds the most articles it can.")
                continue
            base = article["slug"]
            taken = {post["slug"] for post in settings["articles"]}
            suffix = 2
            while article["slug"] in taken:
                article["slug"] = "%s-%d" % (base, suffix)
                suffix += 1
            settings["articles"].insert(0, article)
            changed = True
            results.append({
                "ok": True, "kind": "blog", "title": article["title"],
                "url": "/blog/" + article["slug"],
                "message": owner_message(
                    lang, "نُشر المقال «%s» في المدونة." % article["title"],
                    "The article “%s” is live on the blog." % article["title"]),
            })

        elif name in ("publish_video", "add_video", "video_post"):
            title = str(action.get("title") or "").strip()
            url = str(action.get("url") or action.get("link") or "").strip()
            if not re.fullmatch(r"https?://\S+", url) and (action.get("attachment") or not url):
                url = attachment_media_url(attachments, "video")
            card = normalize_card({
                "href": url,
                "thumb": action.get("image") or "",
                "title": {"ar": title, "en": title},
                "tag": {"ar": "فيديو", "en": "Video"},
                "text": action.get("text") or "",
            })
            if not title or not card:
                fail("video", "الفيديو يحتاج عنوانًا ورابطًا صحيحًا (أو فيديو مرفوعًا في المحادثة).",
                     "A video needs a title and a real link (or a video uploaded in this chat).")
                continue
            if len(settings["cards"]["videos"]) >= CARD_LIMIT:
                fail("video", "قسم الفيديوهات وصل إلى الحد الأقصى من البطاقات.",
                     "The videos section already holds the most cards it can.")
                continue
            settings["cards"]["videos"].insert(0, card)
            changed = True
            results.append({
                "ok": True, "kind": "video", "title": title,
                "url": card["href"],
                "message": owner_message(
                    lang, "نُشر الفيديو «%s» في صفحة الفيديوهات." % title,
                    "The video “%s” is on the videos section." % title),
            })

        elif name in ("set_notice", "notice", "banner"):
            ar = str(action.get("ar") or "").strip()[:NOTICE_MAX]
            en = str(action.get("en") or "").strip()[:NOTICE_MAX]
            if not ar and not en:
                fail("notice", "أرسل نص الشريط بالعربية أو الإنجليزية.",
                     "Send the banner text in Arabic or English.")
                continue
            notice = settings["notice"]
            if ar:
                notice["ar"] = ar
            if en:
                notice["en"] = en
            changed = True
            results.append({
                "ok": True, "kind": "notice",
                "message": owner_message(lang, "تم تحديث الشريط العلوي في الموقع.",
                                         "The banner at the top of the site is updated."),
            })

        elif name in ("delete_content", "delete", "remove"):
            kind = str(action.get("kind") or "").strip().lower()
            wanted = str(action.get("title") or action.get("slug")
                         or action.get("query") or "").strip()
            wanted = re.sub(r"^/(blog/)?", "", wanted).strip()
            if not wanted:
                fail("delete", "أرسل عنوان ما تريد حذفه كما هو مكتوب.",
                     "Send the exact title of what should be removed.")
                continue
            needle = wanted.lower()

            def card_title(card):
                return (card["title"]["ar"] or card["title"]["en"] or "").strip()

            # kind is optional: "delete X" looks in the blog and the videos.
            matches = []  # (kind, position, title, exact)
            if kind not in ("video", "videos", "card"):
                for position, post in enumerate(settings["articles"]):
                    exact = post["title"].strip().lower() == needle or post["slug"] == needle
                    if exact or needle in post["title"].lower() or needle in post["slug"]:
                        matches.append(("blog", position, post["title"], exact))
            if kind not in ("blog", "article", "post"):
                for position, card in enumerate(settings["cards"]["videos"]):
                    names = {card["title"]["ar"].strip().lower(),
                             card["title"]["en"].strip().lower()}
                    exact = needle in names
                    if exact or any(needle in name for name in names if name):
                        matches.append(("video", position, card_title(card), exact))
            exact_matches = [match for match in matches if match[3]]
            if exact_matches:
                matches = exact_matches
            if len(matches) > 1:
                names = ("، ".join("«%s»" % match[2] for match in matches[:5]) if lang == "ar"
                         else ", ".join('"%s"' % match[2] for match in matches[:5]))
                fail("delete",
                     "وجدتُ أكثر من عنصر مطابق: %s. أرسل العنوان الكامل لواحد منها." % names,
                     "More than one item matches: %s. Send the full title of one." % names)
                continue
            if not matches:
                fail("delete", "لا يوجد مقال أو فيديو بهذا الاسم في الموقع الآن.",
                     "No article or video on the site matches that name right now.")
                continue
            which, position, removed, _ = matches[0]
            if which == "blog":
                del settings["articles"][position]
            else:
                del settings["cards"]["videos"][position]
            changed = True
            results.append({
                "ok": True, "kind": "delete", "title": removed,
                "message": owner_message(lang, "حُذف «%s» من الموقع." % removed,
                                         "“%s” was removed from the site." % removed),
            })

        elif name in ("generate_image", "make_image", "draw_image"):
            prompt = str(action.get("prompt") or action.get("text") or "").strip()
            if not prompt:
                fail("image", "أرسل وصف الصورة التي تريدها.",
                     "Send a description of the picture you want.")
                continue
            try:
                url = make_image(prompt)
            except Exception as error:
                print("image generation failed: %r" % (error,), flush=True)
                fail("image", "تعذّر توليد الصورة الآن. جرّب وصفًا آخر بعد قليل.",
                     "The picture could not be generated just now. Try another prompt in a moment.")
                continue
            results.append({
                "ok": True, "kind": "image", "title": prompt[:80], "url": url,
                "message": owner_message(
                    lang, "رسمتُ الصورة وحفظتها في الموقع؛ الرابط أدناه.",
                    "I drew the picture and saved it on the site; the link is below."),
            })

        elif name in ("generate_video", "make_video"):
            prompt = str(action.get("prompt") or action.get("text") or "").strip()
            title = str(action.get("title") or "").strip()[:80] or prompt[:60]
            if not prompt:
                fail("video", "أرسل وصف الفيديو الذي تريده.",
                     "Send a description of the video you want.")
                continue
            if len(settings["cards"]["videos"]) >= CARD_LIMIT:
                fail("video", "قسم الفيديوهات وصل إلى الحد الأقصى من البطاقات.",
                     "The videos section already holds the most cards it can.")
                continue
            if not ffmpeg_binary():
                fail("video", "توليد الفيديو يحتاج ffmpeg على الخادم (ثبّت ffmpeg أو imageio-ffmpeg).",
                     "Video generation needs ffmpeg on this server (install ffmpeg or imageio-ffmpeg).")
                continue
            try:
                made = make_video(prompt, action.get("scenes") or 4)
            except (TimeoutError, subprocess.TimeoutExpired):
                fail("video",
                     "توليد الفيديو تجاوز الوقت المسموح ولم يُنشر شيء. جرّب مشهدين أو ثلاثة، أو أعد المحاولة بعد دقيقة.",
                     "The video ran past the time allowed and nothing was posted. Try two or three scenes, or ask again in a minute.")
                continue
            except Exception as error:
                print("video generation failed: %r" % (error,), flush=True)
                fail("video", "تعذّر توليد الفيديو الآن. جرّب وصفًا آخر بعد قليل.",
                     "The video could not be generated just now. Try another prompt in a moment.")
                continue
            card = normalize_card({
                "href": made["video"],
                "thumb": made["thumb"],
                "title": {"ar": title, "en": title},
                "tag": {"ar": "فيديو", "en": "Video"},
                "text": str(action.get("text") or "")[:200],
            })
            if card:
                settings["cards"]["videos"].insert(0, card)
                changed = True
            results.append({
                "ok": True, "kind": "video", "title": title, "url": made["video"],
                "message": owner_message(
                    lang, "صنعتُ الفيديو ونشرته في قسم الفيديوهات (صامت، بلا موسيقى).",
                    "I made the video and posted it in the videos section (silent, no music)."),
            })

        elif name in ("write_code", "save_code", "code_file"):
            raw_name = str(action.get("filename") or action.get("name") or "code.txt")
            filename = os.path.basename(raw_name.replace("\\", "/")).strip()
            code = str(action.get("code") or action.get("content") or "")
            suffix = os.path.splitext(filename)[1].lower()
            if suffix not in CODE_SUFFIXES:
                fail("code", "أرسل اسم ملف بامتداد معروف، مثل app.py أو index.html.",
                     "Send a file name with a known extension, such as app.py or index.html.")
                continue
            if not code.strip():
                fail("code", "الملف لا يحوي كودًا بعد.", "The file has no code in it yet.")
                continue
            if len(code) > CODE_MAX_CHARS:
                fail("code", "الملف أكبر من الحد المسموح (200 كيلوبايت).",
                     "The file is larger than the 200 KB limit.")
                continue
            safe = re.sub(r"[^\w.\-]+", "-", filename)[:UPLOAD_NAME_MAX] or "code" + suffix
            url = store_generated(code.encode("utf-8"), suffix, safe, "text")
            results.append({
                "ok": True, "kind": "code", "title": safe, "url": url,
                "message": owner_message(
                    lang, "حفظتُ الملف «%s» وجاهز للتنزيل." % safe,
                    "I saved “%s” and it is ready to download." % safe),
            })

        else:
            fail("unknown", "طلب غير معروف: %s" % (name or "?"),
                 "Unknown action: %s" % (name or "?"))

    if changed:
        try:
            save_site(settings)
        except OSError as error:
            print("could not save owner actions: %r" % (error,), flush=True)
            return [{"ok": False, "kind": "write",
                     "message": owner_message(lang, "تعذّر حفظ التغيير على الموقع.",
                                              "The change could not be saved on the site.")}]
    for result in results:
        title_ar, title_en = ACTION_TITLES.get(result.get("kind"),
                                               ("تحديث على الموقع", "Site update"))
        if result.get("ok"):
            notify(title_ar, title_en, result.get("title") or result.get("message"),
                   "assistant", result.get("url"))
        print("owner action: %s %s" % (result.get("kind"), "ok" if result.get("ok") else "failed"),
              flush=True)
    return results


# ---------------------------------------------------------------------------
# The blog: real pages rendered from site.json
# ---------------------------------------------------------------------------

BLOG_CSS = """
:root { color-scheme: light; --ink:#17253b; --muted:#5e6a7e; --paper:#f8f7f3; --white:#fff; --orange:#e8611f; --orange-ink:#bf4a17; --blue:#1d7898; --line:#e8e6df; }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink); font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Noto Sans Arabic", sans-serif; line-height:1.75; }
a { color: inherit; text-decoration: none; }
.wrap { width:min(760px, calc(100% - 36px)); margin-inline:auto; }
header { border-bottom:1px solid var(--line); }
.bar { display:flex; align-items:center; justify-content:space-between; gap:16px; min-height:70px; font-weight:800; }
.bar .brand span { color: var(--orange); }
.bar a.back { font-size:.85rem; color:var(--muted); font-weight:700; }
.bar a.back:hover { color: var(--orange-ink); }
main { padding: 34px 0 70px; }
h1 { font-size: clamp(2rem, 5vw, 3rem); line-height:1.1; letter-spacing:-.05em; margin:0 0 10px; text-wrap:balance; }
.lede { color:var(--muted); margin:0 0 8px; }
.date { color:var(--muted); font-size:.85rem; margin: 0 0 24px; }
.hero { width:100%; border-radius:18px; margin: 0 0 26px; border:1px solid var(--line); }
article p { margin: 0 0 18px; font-size:1.05rem; }
article h2 { margin: 30px 0 12px; font-size:1.5rem; letter-spacing:-.03em; }
article h3 { margin: 24px 0 10px; font-size:1.2rem; }
article ul { margin: 0 0 18px; padding-inline-start: 22px; }
.list { display:grid; gap:16px; margin-top:26px; }
.post { display:block; padding:20px 22px; background:var(--white); border:1px solid var(--line); border-radius:18px; transition: box-shadow .2s, transform .2s; }
.post:hover { box-shadow: 0 14px 36px rgba(23,37,59,.09); transform: translateY(-2px); }
.post h2 { margin:0 0 6px; font-size:1.2rem; letter-spacing:-.02em; }
.post p { margin:0; color:var(--muted); font-size:.95rem; }
.empty { color:var(--muted); }
footer { border-top:1px solid var(--line); padding:22px 0; color:var(--muted); font-size:.85rem; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
"""


def blog_date(created):
    try:
        return time.strftime("%Y-%m-%d", time.localtime(int(created)))
    except (TypeError, ValueError, OSError):
        return ""


def blog_shell(title, inner, lang=""):
    """One small standalone page: the article, readable, in the site's palette."""
    lang_attr = ' lang="%s"' % lang if lang in ("ar", "en") else ""
    direction = ' dir="rtl"' if lang == "ar" else ""
    return (
        "<!DOCTYPE html>\n<html%s%s>\n<head>\n<meta charset=\"UTF-8\" />\n"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />\n"
        "<title>%s — OrgaChaos</title>\n<style>%s</style>\n</head>\n<body>\n"
        "<header><div class=\"wrap bar\"><a class=\"brand\" href=\"/\">Orga<span>Chaos</span></a>"
        "<a class=\"back\" href=\"/blog\">%s</a></div></header>\n"
        "<main class=\"wrap\">%s</main>\n"
        "<footer><div class=\"wrap\">OrgaChaos · Organized Chaos</div></footer>\n"
        "</body>\n</html>\n"
    ) % (lang_attr, direction, escape(title), BLOG_CSS,
         "\u2190 المدونة" if lang == "ar" else "\u2190 Blog", inner)


def article_body_html(body):
    """Markdown-lite from the owner: headings, bullets and paragraphs."""
    out = []
    in_list = False
    for raw in body.splitlines():
        line = raw.strip()
        if not line:
            if in_list:
                out.append("</ul>")
                in_list = False
            continue
        if line.startswith("#"):
            if in_list:
                out.append("</ul>")
                in_list = False
            depth = len(line) - len(line.lstrip("#"))
            text = escape(line[depth:].strip())
            out.append("<h2>%s</h2>" % text if depth <= 2 else "<h3>%s</h3>" % text)
            continue
        if line.startswith(("- ", "* ")):
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append("<li>%s</li>" % escape(line[2:].strip()))
            continue
        if in_list:
            out.append("</ul>")
            in_list = False
        out.append("<p>%s</p>" % escape(line))
    if in_list:
        out.append("</ul>")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------

def load_ai_keys():
    """Every AI key the owner saved, newest first (server-side only)."""
    try:
        with open(AI_KEY_FILE, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return []
    if isinstance(data, dict) and isinstance(data.get("keys"), list):
        saved = data["keys"]
    elif isinstance(data, dict):
        saved = [data]  # the single-key file this list replaces
    else:
        return []
    keys = []
    for item in saved:
        if not isinstance(item, dict):
            continue
        key = item.get("key")
        if not isinstance(key, str) or not key.strip():
            continue
        try:
            added = int(item.get("added") or 0)
        except (TypeError, ValueError):
            added = 0
        keys.append({"key": key.strip(),
                     "base": str(item.get("base") or "")[:300],
                     "model": str(item.get("model") or "")[:100],
                     "added": added})
    return keys[:AI_KEYS_MAX]


def save_ai_keys(keys):
    """Store the keys for the server only: 0600, never served, never echoed."""
    keys = keys[:AI_KEYS_MAX]
    if not keys:
        try:
            os.remove(AI_KEY_FILE)
        except FileNotFoundError:
            pass
        return
    tmp = AI_KEY_FILE + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump({"keys": keys}, handle)
    os.replace(tmp, AI_KEY_FILE)
    try:
        os.chmod(AI_KEY_FILE, 0o600)
    except OSError:
        pass


def http_error_message(error):
    """The provider's own words, so a bad key is readable in the log and UI."""
    try:
        raw = error.read().decode("utf-8", "replace")
    except Exception:
        return str(error)[:300]
    try:
        data = json.loads(raw)
    except ValueError:
        return raw.strip()[:300] or str(error)[:300]
    detail = data.get("error") if isinstance(data, dict) else None
    if isinstance(detail, dict):
        return str(detail.get("message") or detail.get("code") or raw)[:300]
    return str(detail or raw)[:300]


def verify_ai_key(provider):
    """One-token call: an empty string means the provider accepted the key."""
    body = json.dumps({"model": provider["model"],
                       "messages": [{"role": "user", "content": "ping"}],
                       "max_tokens": 1}).encode("utf-8")
    request = urllib.request.Request(
        provider["base"] + "/chat/completions", data=body,
        headers={"Content-Type": "application/json",
                 "Authorization": "Bearer " + provider["key"]})
    try:
        with urllib.request.urlopen(request, timeout=20):
            return ""
    except urllib.error.HTTPError as error:
        return http_error_message(error)
    except Exception as error:
        return "network: %s" % (error,)


def provider_name_for(base):
    """A short, safe name for an endpoint the owner typed."""
    try:
        host = (urllib.parse.urlparse(base).hostname or "").lower()
    except ValueError:
        host = ""
    labels = [label for label in host.split(".") if label]
    if labels and all(re.fullmatch(r"[0-9]+", label) for label in labels):
        return "local"
    # api.deepseek.com names the provider "deepseek", not "api".
    if len(labels) > 2 and labels[0] in ("api", "www", "chat", "llm"):
        labels = labels[1:]
    label = re.sub(r"[^a-z0-9]+", "-", labels[0] if labels else "").strip("-")
    return label or "provider"


def provider_for_key(key, base="", model=""):
    """The provider a pasted key belongs to; a typed endpoint wins over the prefix."""
    if base:
        base = base.rstrip("/")
        return {"name": provider_name_for(base), "base": base,
                "model": model or os.environ.get("AI_MODEL", "gpt-4o") or "gpt-4o",
                "key": key}
    if key.startswith("gsk_"):
        return {"name": "groq", "model": model or os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile") or "llama-3.3-70b-versatile",
                "vision_model": GROQ_VISION_MODEL,
                "base": "https://api.groq.com/openai/v1", "key": key}
    if key.startswith("AIza"):
        return {"name": "gemini", "model": model or os.environ.get("GEMINI_MODEL", "gemini-2.5-flash") or "gemini-2.5-flash",
                "vision_model": "gemini-2.5-flash",
                "base": "https://generativelanguage.googleapis.com/v1beta/openai", "key": key}
    if key.startswith("sk-or-"):
        return {"name": "openrouter", "model": model or "upstage/solar-pro4",
                "base": "https://openrouter.ai/api/v1", "key": key}
    return {"name": "solar", "model": model or os.environ.get("SOLAR_MODEL", "solar-pro-4") or "solar-pro-4",
            "base": (os.environ.get("SOLAR_API_BASE", "https://api.upstage.ai/v1") or "").rstrip("/"),
            "key": key}


def ai_providers():
    """Every saved key, in the order the assistant tries them."""
    return [provider_for_key(item["key"], item["base"], item["model"])
            for item in load_ai_keys()]


def ai_provider():
    """The first saved key, for the places that report or check one."""
    found = ai_providers()
    return found[0] if found else None


def ai_key_entries():
    """What the console may show of a key: provider, model and last four characters."""
    return [{"provider": provider["name"], "model": provider_model(provider),
             "hint": "…" + provider["key"][-4:]} for provider in ai_providers()]


def providers():
    chain = ai_providers()
    if os.environ.get("OPENLLM_API_KEY") and os.environ.get("OPENLLM_ENDPOINT"):
        chain.append({"name": "openllm", "model": os.environ.get("OPENLLM_MODEL", "orca") or "orca",
                      "base": os.environ["OPENLLM_ENDPOINT"].rstrip("/"),
                      "key": os.environ["OPENLLM_API_KEY"]})
    if os.environ.get("GROQ_API_KEY"):
        chain.append({"name": "groq", "model": os.environ.get("GROQ_MODEL", "llama-3.1-8b-instant") or "llama-3.1-8b-instant",
                      "vision_model": GROQ_VISION_MODEL,
                      "base": "https://api.groq.com/openai/v1", "key": os.environ["GROQ_API_KEY"]})
    if os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        chain.append({"name": "gemini", "model": os.environ.get("GEMINI_MODEL", "gemini-2.5-flash") or "gemini-2.5-flash",
                      "vision_model": "gemini-2.5-flash",
                      "base": "https://generativelanguage.googleapis.com/v1beta/openai", "key": os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")})
    if os.environ.get("ZAI_API_KEY"):
        chain.append({"name": "zai", "model": os.environ.get("ZAI_MODEL", "glm-4.5-flash") or "glm-4.5-flash",
                      "base": os.environ.get("ZAI_API_BASE", "https://api.z.ai/api/paas/v4").rstrip("/"),
                      "key": os.environ["ZAI_API_KEY"]})
    if os.environ.get("OPENROUTER_API_KEY"):
        chain.append({"name": "openrouter", "model": os.environ.get("OPENROUTER_MODEL", "deepseek/deepseek-chat-v3.1:free") or "deepseek/deepseek-chat-v3.1:free",
                      "base": "https://openrouter.ai/api/v1", "key": os.environ["OPENROUTER_API_KEY"]})
    if os.environ.get("AI_API_KEY") and os.environ.get("AI_BASE_URL"):
        chain.append({"name": "provider", "model": os.environ.get("AI_MODEL", "gpt-4o") or "gpt-4o",
                      "base": os.environ["AI_BASE_URL"].rstrip("/"), "key": os.environ["AI_API_KEY"]})
    chain.append({"name": "public", "model": PUBLIC_MODEL, "base": PUBLIC_ENDPOINT, "key": ""})
    return chain


def provider_model(provider):
    return provider.get("model") or PUBLIC_MODEL


def search_key():
    return os.environ.get("TAVILY_API_KEY") or os.environ.get("SERPAPI_KEY")


# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------

class Handler(SimpleHTTPRequestHandler):
    """OrgaChaos request handler."""

    def log_message(self, format, *args):
        print("%s - - [%s] %s\n" % (self.client_address[0], self.log_date_time_string(), format % args), flush=True)

    def send_json(self, payload, status=200, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for name, value in extra_headers.items():
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def read_body(self, limit=None):
        length = int(self.headers.get("Content-Length") or 0)
        if limit:

            if length > limit:
                raise ValueError("body too large")
        if length <= 0:
            return b""
        return self.rfile.read(length)

    def serve_page(self, path_or_bytes, inject=None):
        if isinstance(path_or_bytes, str):
            full = os.path.join(BASE_DIR, path_or_bytes)
            with open(full, encoding="utf-8") as handle:
                body = handle.read()
        else:
            body = path_or_bytes.decode("utf-8", "replace")
        if inject:
            body = inject + body
        if isinstance(body, bytes):
            encoded = body
        else:
            encoded = body.encode("utf-8")
        ctype = "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(encoded)

    def strip_agent(self, page):
        """Return a visitor-facing page with the AI agent removed.

        Any bot that reads the HTML, CSS or JS of the site sees nothing that
        opens or controls the assistant. The only route that still answers a
        chat is POST /api/chat, and that is guarded by the real owner key in
        the server (not by the in-page player).
        """
        import re as _re
        if isinstance(page, str):
            text = page
        else:
            try:
                text = page.decode("utf-8", "replace")
            except Exception:
                return page
        text = _re.sub(
            r'<script[^>]*\bsrc\s*=\s*["\']?(?:https?://[^"\']*?)?(?:/)?agent\.js[^>]*>\s*</script>',
            "",
            text,
            flags=_re.I,
        )
        return text

    def serve_agent_js(self):
        """The real agent for the signed-in owner, an inert stub for visitors."""
        if self.owner_signed_in():
            try:
                with open(os.path.join(BASE_DIR, "agent.js"), "rb") as handle:
                    body = handle.read()
            except OSError:
                body = b"// OrgaBot agent - unavailable\n"
        else:
            body = b"// OrgaBot agent - neutralised for visitors\n(function(){})();\n"
        self.send_response(200)
        self.send_header("Content-Type", "application/javascript; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def serve_agent_css(self):
        """The real agent styles for the owner, a harmless stub for visitors."""
        if self.owner_signed_in():
            try:
                with open(os.path.join(BASE_DIR, "agent.css"), "rb") as handle:
                    body = handle.read()
            except OSError:
                body = b"/* OrgaBot agent styles - unavailable */\n"
        else:
            body = b"/* OrgaBot agent styles - safe for visitors */\n"
        self.send_response(200)
        self.send_header("Content-Type", "text/css; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            data = json.loads(self.read_body().decode())
        except (ValueError, UnicodeDecodeError, OSError):
            return None
        return data if isinstance(data, dict) else None

    def handle_upload(self):
        """Store one chat attachment: any type, up to UPLOAD_MAX_BYTES.

        The file arrives as the raw body with its name in X-File-Name, so the
        client stays a plain fetch() with no multipart assembly.
        """
        if not upload_limiter.allow(self.client_address[0]):
            self.send_json({"error": "too-many",
                            "message": "Too many uploads. Please wait a few minutes."}, 429)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self.send_json({"error": "empty", "message": "This file is empty."}, 400)
            return
        if length > UPLOAD_MAX_BYTES:
            self.send_json({"error": "too-large", "message": "This file is larger than 25 MB."}, 413)
            return
        if uploads_size() > UPLOAD_TOTAL_BYTES:
            self.send_json({"error": "full",
                            "message": "Attachment storage is full right now. Please try later."}, 507)
            return
        try:
            data = self.read_body(limit=UPLOAD_MAX_BYTES)
        except ValueError:
            self.send_json({"error": "too-large", "message": "This file is larger than 25 MB."}, 413)
            return
        name = urllib.parse.unquote(self.headers.get("X-File-Name") or "file")
        name = os.path.basename(name.replace("\\", "/")).strip()
        name = re.sub(r"[\x00-\x1f\x7f]", "", name)[:UPLOAD_NAME_MAX] or "file"
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if not re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", ctype or ""):
            ctype = ""
        suffix = os.path.splitext(name)[1].lower()
        if not re.fullmatch(r"\.[a-z0-9]{1,12}", suffix or ""):
            suffix = ""
        meta = {
            "id": secrets.token_hex(12),
            "name": name,
            "type": ctype or mimetypes.guess_type("file" + suffix)[0] or "application/octet-stream",
            "size": len(data),
            "kind": upload_kind(ctype, suffix),
            "suffix": suffix,
            "text": extract_text(data, suffix, ctype),
        }
        try:
            os.makedirs(UPLOAD_DIR, mode=0o700, exist_ok=True)
            with open(os.path.join(UPLOAD_DIR, meta["id"] + suffix), "wb") as handle:
                handle.write(data)
            with open(os.path.join(UPLOAD_DIR, meta["id"] + ".json"), "w", encoding="utf-8") as handle:
                json.dump(meta, handle, ensure_ascii=False)
        except OSError as error:
            print("upload failed: %r" % (error,), flush=True)
            self.send_json({"error": "write", "message": "The file could not be stored."}, 500)
            return
        self.send_json({
            "id": meta["id"], "name": meta["name"], "type": meta["type"],
            "size": meta["size"], "kind": meta["kind"],
            "url": "/uploads/" + meta["id"] + suffix,
            "hasText": bool(meta["text"]),
        }, 201)

    def serve_upload(self, name):
        """Send one stored attachment; never a listing, never a path outside it."""
        name = urllib.parse.unquote(name)
        if not re.fullmatch(r"[0-9a-f]{24}(\.[a-z0-9]{1,12})?", name) or name.endswith(".json"):
            self.send_json({"error": "Not found"}, 404)
            return
        try:
            with open(os.path.join(UPLOAD_DIR, name), "rb") as handle:
                data = handle.read()
        except OSError:
            self.send_json({"error": "Not found"}, 404)
            return
        meta = load_attachment_meta(name.split(".")[0]) or {}
        ctype = (mimetypes.guess_type(name)[0] or meta.get("type")
                 or "application/octet-stream")
        # SVG and HTML can run script on this origin, so they are downloads.
        inline = (ctype.startswith(("image/", "video/", "audio/"))
                  and ctype not in ("image/svg+xml",)) or ctype in ("application/pdf", "text/plain")
        original = str(meta.get("name") or name)
        ascii_name = re.sub(r"[^A-Za-z0-9._-]", "_", original) or "file"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Disposition", "%s; filename=\"%s\"; filename*=UTF-8''%s"
                         % ("inline" if inline else "attachment", ascii_name,
                            urllib.parse.quote(original, safe="")))
        self.send_header("Cache-Control", "private, max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    def send_html(self, html, status=200):
        encoded = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(encoded)

    def prefers_arabic(self):
        return "ar" in (self.headers.get("Accept-Language") or "").lower()

    def serve_blog_index(self):
        """The published articles, newest first."""
        posts = load_site()["articles"]
        arabic = self.prefers_arabic()
        items = []
        for post in posts:
            summary = re.sub(r"^#+\s*", "", post["body"])
            summary = re.sub(r"\s+", " ", summary).strip()[:200]
            items.append(
                '<a class="post" href="/blog/%s"><h2>%s</h2><p>%s</p>'
                '<span class="date">%s</span></a>'
                % (urllib.parse.quote(post["slug"]), escape(post["title"]),
                   escape(summary), blog_date(post["created"])))
        heading = "المدونة" if arabic else "Blog"
        lede = ("" if items else
                ("لم يُنشر أي مقال بعد." if arabic else "No articles have been published yet."))
        inner = ('<h1>%s</h1><p class="lede">%s</p><div class="list">%s</div>'
                 % (escape(heading), lede, "".join(items)))
        self.send_html(blog_shell(heading, inner, "ar" if arabic else "en"))

    def serve_blog_article(self, slug):
        slug = urllib.parse.unquote(slug).strip().strip("/")
        arabic = self.prefers_arabic()
        post = next((item for item in load_site()["articles"] if item["slug"] == slug), None)
        if not post:
            inner = ('<h1>404</h1><p class="lede">%s</p>'
                     % ("هذا المقال غير موجود." if arabic else "This article does not exist."))
            self.send_html(blog_shell("404", inner, "ar" if arabic else "en"), 404)
            return
        parts = ["<article>", "<h1>%s</h1>" % escape(post["title"]),
                 '<p class="date">%s</p>' % blog_date(post["created"])]
        if post["image"]:
            parts.append('<img class="hero" src="%s" alt="" />' % escape(post["image"], quote=True))
        parts.append(article_body_html(post["body"]))
        parts.append("</article>")
        self.send_html(blog_shell(post["title"], "\n".join(parts),
                                  post["lang"] or ("ar" if arabic else "en")))

    def owner_cookie(self, record):
        """Set-Cookie value for a fresh owner session."""
        parts = ["%s=%s" % (OWNER_COOKIE, owner_token(record)), "Path=/", "HttpOnly",
                 "SameSite=Strict", "Max-Age=%d" % (OWNER_SESSION_HOURS * 3600)]
        if (self.headers.get("X-Forwarded-Proto") or "").lower() == "https":
            parts.append("Secure")
        return "; ".join(parts)

    def owner_request_token(self):
        """A session token carried by the request itself.

        Preview panels embed the site in another site's iframe, where browsers
        never send a SameSite=Strict cookie (and may block third-party cookies
        outright). The same signed token therefore travels in a header for
        those pages, in memory only, while the cookie keeps normal tabs signed
        in.
        """
        token = (self.headers.get("X-Owner-Token") or "").strip()
        if not token:
            auth = (self.headers.get("Authorization") or "").strip()
            if auth.lower().startswith("bearer "):
                token = auth[7:].strip()
        return token

    def owner_signed_in(self):
        if owner_token_valid(self.owner_request_token()):
            return True
        try:
            jar = SimpleCookie(self.headers.get("Cookie") or "")
        except Exception:
            return False
        morsel = jar.get(OWNER_COOKIE)
        return owner_token_valid(morsel.value if morsel else "")

    def allowed_hosts(self):
        hosts = set()
        for header in ("Host", "X-Forwarded-Host", "X-Original-Host"):
            value = self.headers.get(header) or ""
            for part in value.split(","):
                part = part.strip()
                if not part:
                    continue
                try:
                    name = urllib.parse.urlsplit("//" + part).hostname
                except ValueError:
                    continue
                if name:
                    hosts.add(name.lower())
        return hosts

    def same_origin(self):
        """Refuse a state-changing request started by another site.

        Browsers tag every fetch with Sec-Fetch-Site, which page script cannot
        set, so it is trusted first: behind the preview proxy the Host header
        is the internal address while the page's own origin is the public
        hostname, and comparing the two alone rejected the owner's real
        requests.
        """
        site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if site:
            return site in ("same-origin", "none")
        origin = self.headers.get("Origin")
        if not origin:
            return True
        try:
            host = urllib.parse.urlsplit(origin).hostname
        except ValueError:
            return False
        return bool(host) and host.lower() in self.allowed_hosts()

    def handle_owner(self, path):
        if path in ("/api/owner/login", "/api/owner/setup"):
            if login_limiter.blocked(self.client_address[0]):
                print("owner sign-in throttled for %s" % self.address_string(), flush=True)
                self.send_json({"error": "too-many",
                                "message": "Too many attempts. Please wait a few minutes."}, 429)
                return
        if path == "/api/owner/setup":
            self.owner_setup()
        elif path == "/api/owner/login":
            self.owner_login()
        elif path == "/api/owner/logout":
            self.owner_logout()
        elif path in ("/api/owner/password", "/api/owner/site", "/api/owner/cards",
                      "/api/owner/ai", "/api/owner/chats", "/api/owner/notifications"):
            if not self.owner_signed_in():
                self.send_json({"error": "locked", "message": "The owner session has ended."}, 401)
                return
            if path == "/api/owner/password":
                self.owner_change_password()
            elif path == "/api/owner/cards":
                self.owner_save_cards()
            elif path == "/api/owner/ai":
                self.owner_save_ai()
            elif path == "/api/owner/chats":
                self.owner_save_chat()
            elif path == "/api/owner/notifications":
                self.owner_update_notifications()
            else:
                self.owner_save_site()
        else:
            self.send_json({"error": "Not found"}, 404)

    def owner_save_chat(self):
        """Keep one conversation so the owner can come back to it, or drop it."""
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        drop = str(data.get("delete") or "").strip()
        with STORE_LOCK:
            chats = load_chats()
            if drop:
                chats = [chat for chat in chats if chat["id"] != drop]
                save_chats(chats)
                self.send_json({"ok": True,
                                "conversations": [chat_summary(chat) for chat in chats]})
                return
            messages = clean_chat_messages(data.get("messages"))
            if not messages:
                self.send_json({"error": "empty", "message": "Nothing to save yet."}, 400)
                return
            chat_id = str(data.get("id") or "")
            if not re.fullmatch(r"[0-9a-f]{16}", chat_id):
                chat_id = secrets.token_hex(8)
            title = re.sub(r"\s+", " ", str(data.get("title") or "")).strip()[:CHAT_TITLE_MAX]
            if not title:
                title = next((item["content"] for item in messages if item["role"] == "user"), "")
                title = re.sub(r"\s+", " ", title).strip()[:CHAT_TITLE_MAX]
            chats = [chat for chat in chats if chat["id"] != chat_id]
            chats.insert(0, {"id": chat_id, "title": title, "updated": int(time.time()),
                             "messages": messages})
            try:
                save_chats(chats)
            except OSError as error:
                print("could not save conversation: %r" % (error,), flush=True)
                self.send_json({"error": "write", "message": "The conversation could not be saved."}, 500)
                return
        self.send_json({"ok": True, "id": chat_id, "title": title,
                        "conversations": [chat_summary(chat) for chat in chats]})

    def owner_update_notifications(self):
        """Mark everything as seen, or clear the whole feed."""
        data = self.read_json() or {}
        with STORE_LOCK:
            store = read_store(ACTIVITY_FILE)
            items = store.get("items")
            if not isinstance(items, list):
                items = []
            if data.get("clear"):
                items = []
            items = items[:ACTIVITY_LIMIT]
            try:
                write_store(ACTIVITY_FILE, {"items": items, "lastSeen": int(time.time())})
            except OSError as error:
                print("could not update notifications: %r" % (error,), flush=True)
                self.send_json({"error": "write"}, 500)
                return
        self.send_json({"ok": True, "unread": 0, "items": items})

    def owner_setup(self):
        """One-time creation of the owner password, only for the owner email."""
        if load_owner():
            self.send_json({"error": "already",
                            "message": "An owner password already exists. Sign in instead."}, 409)
            return
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        email = str(data.get("email") or "").strip().lower()
        password = str(data.get("password") or "")
        confirm = str(data.get("confirm") or "")
        if email != owner_email():
            login_limiter.hit(self.client_address[0])
            print("owner setup rejected: %r is not the owner email" % email, flush=True)
            self.send_json({"error": "email", "message": "This email is not the owner email."}, 403)
            return
        if len(password) < OWNER_PASSWORD_MIN:
            self.send_json({"error": "short", "message": "Use at least %d characters."
                            % OWNER_PASSWORD_MIN}, 400)
            return
        if len(password) > OWNER_PASSWORD_MAX:
            self.send_json({"error": "long", "message": "That password is too long."}, 400)
            return
        if password != confirm:
            self.send_json({"error": "mismatch", "message": "The two passwords are different."}, 400)
            return
        record = owner_record(email, password)
        save_owner(record)
        login_limiter.clear(self.client_address[0])
        print("owner password created for %s" % email, flush=True)
        self.send_json({"ok": True, "email": email, "token": owner_token(record)},
                       extra_headers={"Set-Cookie": self.owner_cookie(record)})

    def owner_login(self):
        record = load_owner()
        if not record:
            self.send_json({"error": "setup",
                            "message": "No owner password yet. Set it on this page first."}, 409)
            return
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        email = str(data.get("email") or "").strip().lower()
        password = str(data.get("password") or "")
        if not owner_verify(email, password):
            login_limiter.hit(self.client_address[0])
            print("owner sign-in rejected from %s: email %s, password %s characters"
                  % (self.address_string(),
                     "matches" if email == record.get("email") else "differs",
                     len(password)), flush=True)
            self.send_json({"error": "denied", "message": "Wrong email or password."}, 401)
            return
        login_limiter.clear(self.client_address[0])
        self.send_json({"ok": True, "email": record["email"], "token": owner_token(record)},
                       extra_headers={"Set-Cookie": self.owner_cookie(record)})

    def owner_logout(self):
        cookie = "%s=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0" % OWNER_COOKIE
        self.send_json({"ok": True}, extra_headers={"Set-Cookie": cookie})

    def owner_change_password(self):
        record = load_owner()
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        if not record or not owner_verify(record["email"], str(data.get("current") or "")):
            self.send_json({"error": "wrong", "message": "The current password is wrong."}, 403)
            return
        password = str(data.get("password") or "")
        if len(password) < OWNER_PASSWORD_MIN:
            self.send_json({"error": "short", "message": "Use at least %d characters."
                            % OWNER_PASSWORD_MIN}, 400)
            return
        if len(password) > OWNER_PASSWORD_MAX:
            self.send_json({"error": "long", "message": "That password is too long."}, 400)
            return
        if password != str(data.get("confirm") or ""):
            self.send_json({"error": "mismatch", "message": "The two passwords are different."}, 400)
            return
        record = owner_record(record["email"], password)
        save_owner(record)
        print("owner password changed for %s" % record["email"], flush=True)
        self.send_json({"ok": True, "token": owner_token(record)},
                       extra_headers={"Set-Cookie": self.owner_cookie(record)})

    def owner_save_site(self):
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        notice = data.get("notice") if isinstance(data.get("notice"), dict) else {}
        settings = load_site()
        settings["notice"] = {
            "ar": str(notice.get("ar") or "").strip()[:NOTICE_MAX],
            "en": str(notice.get("en") or "").strip()[:NOTICE_MAX],
        }
        try:
            save_site(settings)
        except OSError as error:
            print("could not save site settings: %r" % (error,), flush=True)
            self.send_json({"error": "write", "message": "The settings could not be saved."}, 500)
            return
        notify("تحديث الشريط العلوي", "Banner updated",
               (settings["notice"]["ar"] or settings["notice"]["en"])[:200], "site")
        self.send_json(settings)

    def owner_save_ai(self):
        """Add, check or remove one provider key. The key never goes back out."""
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        if data.get("clear"):
            try:
                save_ai_keys([])
            except OSError as error:
                print("could not remove the AI keys: %r" % (error,), flush=True)
                self.send_json({"error": "write"}, 500)
                return
            print("owner removed every AI key", flush=True)
            notify("إزالة مفاتيح الذكاء الاصطناعي", "AI keys removed", "", "settings")
            self.send_json({"ok": True, "configured": False, "entries": []})
            return
        if data.get("remove"):
            wanted = str(data.get("hint") or "").strip()
            name = str(data.get("provider") or "").strip()
            keys = load_ai_keys()

            def keep(item):
                if not wanted or not item["key"].endswith(wanted):
                    return True
                return bool(name) and provider_for_key(
                    item["key"], item["base"], item["model"])["name"] != name

            remaining = [item for item in keys if keep(item)]
            if len(remaining) == len(keys):
                self.send_json({"error": "missing"}, 404)
                return
            try:
                save_ai_keys(remaining)
            except OSError as error:
                print("could not remove that AI key: %r" % (error,), flush=True)
                self.send_json({"error": "write"}, 500)
                return
            print("owner removed one AI key (%s)" % (name or "?",), flush=True)
            notify("إزالة مزوّد ذكاء اصطناعي", "AI provider removed", name, "settings")
            self.send_json({"ok": True, "configured": bool(remaining),
                            "entries": ai_key_entries()})
            return
        key = str(data.get("key") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9._:-]{8,400}", key):
            self.send_json({"error": "key", "message": "That does not look like an API key."}, 400)
            return
        base = str(data.get("base") or "").strip()
        if base:
            parsed = urllib.parse.urlparse(base)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                self.send_json({"error": "base",
                                "message": "The endpoint must be a full http(s) link."}, 400)
                return
            base = base[:300]
        model = str(data.get("model") or "").strip()
        if model and not re.fullmatch(r"[A-Za-z0-9._:/@+-]{1,100}", model):
            self.send_json({"error": "model", "message": "That model name is not valid."}, 400)
            return
        provider = provider_for_key(key, base, model)
        # A new key for a provider already in the list replaces it, so the count
        # is what the list would hold afterwards. The oldest key is never dropped
        # to make room: the owner is told to remove one instead.
        remaining = [item for item in load_ai_keys()
                     if item["key"] != key
                     and provider_for_key(item["key"], item["base"], item["model"])["name"] != provider["name"]]
        if len(remaining) >= AI_KEYS_MAX:
            print("owner's %s key was not added: the list is full" % (provider["name"],),
                  flush=True)
            self.send_json({"error": "full", "limit": AI_KEYS_MAX,
                            "message": "The key list is full: remove one provider first.",
                            "entries": ai_key_entries()}, 409)
            return
        # Saved only when the provider answers: a refused key never enters the chain.
        problem = verify_ai_key(provider)
        if problem:
            print("owner's %s key was refused: %s" % (provider["name"], problem), flush=True)
            self.send_json({"error": "unverified", "problem": problem,
                            "message": "The provider did not accept that key."}, 400)
            return
        keys = [{"key": key, "base": base, "model": model, "added": int(time.time())}]
        keys.extend(remaining)
        try:
            save_ai_keys(keys)
        except OSError as error:
            print("could not save the AI key: %r" % (error,), flush=True)
            self.send_json({"error": "write", "message": "The key could not be saved."}, 500)
            return
        print("owner saved a verified %s key (%s)" % (provider["name"], provider_model(provider)),
              flush=True)
        notify("مزوّد ذكاء اصطناعي جديد", "New AI provider",
               "%s · %s" % (provider["name"], provider_model(provider)), "settings")
        self.send_json({"ok": True, "configured": True, "verified": True,
                        "provider": provider["name"], "model": provider_model(provider),
                        "hint": "…" + key[-4:], "entries": ai_key_entries()})

    def owner_save_cards(self):
        """Add, change, remove or reorder one video or blog card."""
        data = self.read_json()
        if data is None:
            self.send_json({"error": "invalid"}, 400)
            return
        section = CARD_SECTIONS_ALIASES.get(str(data.get("section") or "").strip().lower())
        if not section:
            self.send_json({"error": "section"}, 400)
            return
        action = str(data.get("action") or "")
        card_id = str(data.get("id") or "")
        settings = load_site()
        items = settings["cards"][section]
        label = ""

        def index_of(wanted):
            for position, card in enumerate(items):
                if card["id"] == wanted:
                    return position
            return -1

        if action in ("add", "update"):
            card, problem = clean_card(data.get("card"))
            if problem:
                self.send_json({"error": problem,
                                "message": "The card needs a title and a full http(s) link."}, 400)
                return
            if action == "add":
                if len(items) >= CARD_LIMIT:
                    self.send_json({"error": "limit",
                                    "message": "This section already holds the most cards it can."}, 400)
                    return
                items.append(card)
                label = card["title"]["ar"] or card["title"]["en"]
            else:
                position = index_of(card_id)
                if position < 0:
                    self.send_json({"error": "missing",
                                    "message": "That card no longer exists."}, 404)
                    return
                card["id"] = items[position]["id"]
                items[position] = card
                label = card["title"]["ar"] or card["title"]["en"]
        elif action == "delete":
            position = index_of(card_id)
            if position < 0:
                self.send_json({"error": "missing"}, 404)
                return
            label = items[position]["title"]["ar"] or items[position]["title"]["en"]
            del items[position]
        elif action == "move":
            direction = str(data.get("direction") or "")
            if direction not in ("up", "down"):
                self.send_json({"error": "direction"}, 400)
                return
            position = index_of(card_id)
            if position < 0:
                self.send_json({"error": "missing"}, 404)
                return
            label = items[position]["title"]["ar"] or items[position]["title"]["en"]
            target = position - 1 if direction == "up" else position + 1
            if 0 <= target < len(items):
                items[position], items[target] = items[target], items[position]
        else:
            self.send_json({"error": "action"}, 400)
            return

        try:
            save_site(settings)
        except OSError as error:
            print("could not save cards: %r" % (error,), flush=True)
            self.send_json({"error": "write", "message": "The card could not be saved."}, 500)
            return
        title_ar, title_en = {
            "add": ("بطاقة جديدة", "New card"),
            "update": ("تعديل بطاقة", "Card updated"),
            "delete": ("حذف بطاقة", "Card removed"),
            "move": ("ترتيب البطاقات", "Cards reordered"),
        }[action]
        notify(title_ar, title_en, label, "card")
        self.send_json({"ok": True, "cards": settings["cards"]})

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/health":
            chain = providers()
            names = [provider["name"] for provider in chain]
            stored = [provider["name"] for provider in ai_providers()]
            self.send_json({
                "connected": True,
                "mode": names[0],
                "model": provider_model(chain[0]),
                # Names only, never any key or value: what the server actually picked up.
                "providers": names,
                "configured": stored + [name for name in names
                                        if name in KEYED_PROVIDERS and name not in stored],
                "skills": skills.count(),
                "fallback": names[-1] if names[-1] not in KEYED_PROVIDERS else None,
                "search": bool(search_key()),
            })
            return
        if path == "/api/owner/status":
            record = load_owner()
            signed = self.owner_signed_in()
            payload = {"configured": bool(record), "signedIn": signed, "email": ""}
            if not record:
                # Only until the owner password exists, so the setup form can
                # prefill the address that must be confirmed.
                payload["email"] = owner_email()
            elif signed:
                payload["email"] = record.get("email") or ""
            self.send_json(payload)
            return
        if path == "/api/owner/ai":
            if not self.owner_signed_in():
                self.send_json({"error": "locked"}, 401)
                return
            provider = ai_provider()
            payload = {"configured": bool(provider), "entries": ai_key_entries()}
            if provider:
                payload.update({"provider": provider["name"], "model": provider["model"],
                                "hint": "…" + provider["key"][-4:]})
            self.send_json(payload)
            return
        if path == "/api/owner/chats":
            if not self.owner_signed_in():
                self.send_json({"error": "locked", "message": "The owner session has ended."}, 401)
                return
            wanted = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            chats = load_chats()
            if wanted:
                chat = next((item for item in chats if item["id"] == wanted), None)
                if not chat:
                    self.send_json({"error": "missing"}, 404)
                    return
                self.send_json({"conversation": chat})
                return
            self.send_json({"conversations": [chat_summary(chat) for chat in chats]})
            return
        if path == "/api/owner/notifications":
            if not self.owner_signed_in():
                self.send_json({"error": "locked", "message": "The owner session has ended."}, 401)
                return
            store = read_store(ACTIVITY_FILE)
            items = store.get("items")
            if not isinstance(items, list):
                items = []
            items = [item for item in items if isinstance(item, dict)][:ACTIVITY_LIMIT]
            seen = int(store.get("lastSeen") or 0)
            self.send_json({"items": items,
                            "unread": sum(1 for item in items
                                          if int(item.get("ts") or 0) > seen)})
            return
        if path == "/api/site":
            self.send_json(load_site())
            return
        if path in ("/", "/index.html"):
            # Served here, not by SimpleHTTPRequestHandler, so the page never
            # answers 304 and keeps an old copy (with old script versions) alive.
            # The signed-in owner gets the page whole, with the assistant; a
            # visitor gets the same page with the agent script removed.
            page = open(os.path.join(BASE_DIR, "index.html"), encoding="utf-8").read()
            if not self.owner_signed_in():
                page = self.strip_agent(page)
            self.serve_page(page.encode("utf-8"))
            return
        if path in ("/login.html", "/login"):
            # Bake the owner state into the page: while no owner password
            # exists the setup fields are rendered by the first script, with
            # no fetch, no race and no stale cached copy.
            record = load_owner()
            state = {
                "configured": bool(record),
                "signedIn": self.owner_signed_in(),
                "email": "" if record else owner_email(),
            }
            self.serve_page("login.html", "<script>window.OWNER_STATE=%s;</script>"
                            % json.dumps(state, ensure_ascii=False))
            return
        if path == "/owner.html":
            # The page itself holds no data, and a browser that blocks the
            # session cookie cannot send a header while navigating here, so the
            # gate runs in the page: it asks /api/owner/status and leaves when
            # the session is missing. Every editing endpoint stays protected.
            self.serve_page("owner.html")
            return
        if path == "/agent.js":
            self.serve_agent_js()
            return
        if path == "/agent.css":
            self.serve_agent_css()
            return
        if path in ("/blog", "/blog/"):
            self.serve_blog_index()
            return
        if path.startswith("/blog/"):
            self.serve_blog_article(path[len("/blog/"):])
            return
        if path.startswith("/uploads/"):
            self.serve_upload(path[len("/uploads/"):])
            return
        if path in ("/uploads", "/uploads/"):
            self.send_json({"error": "Not found"}, 404)
            return
        if path in ("/server.py", "/skills.py", "/.env", "/.env.example", "/.gitignore",
                    "/owner.json", "/owner.json.tmp", "/site.json", "/site.json.tmp",
                    "/ai.json", "/ai.json.tmp", "/chats.json", "/chats.json.tmp",
                    "/activity.json", "/activity.json.tmp"):
            self.send_json({"error": "Not found"}, 404)
            return
        super().do_GET()

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/owner/"):
            if not self.same_origin():
                print("blocked cross-origin owner request: origin=%r host=%r forwarded=%r sec-fetch-site=%r"
                      % (self.headers.get("Origin"), self.headers.get("Host"),
                         self.headers.get("X-Forwarded-Host"), self.headers.get("Sec-Fetch-Site")),
                      flush=True)
                self.send_json({"error": "cross-origin", "message": "Request blocked."}, 403)
                return
            self.handle_owner(path)
            return
        if path == "/api/upload":
            self.handle_upload()
            return
        if path != "/api/chat":
            self.send_json({"error": "Not found"}, 404)
            return
        # The owner session decides the assistant's powers, on the server, for
        # every request: the page cannot ask for them and a visitor cannot
        # reach them by editing the payload.
        owner = self.owner_signed_in()
        if not owner and not limiter.allow(self.client_address[0]):
            self.send_json({"error": "Too many messages. Please wait a few minutes.",
                            "message": "Too many messages. Please wait a few minutes."}, 429)
            return
        try:
            body = self.read_body()
        except ValueError as error:
            print("bad request body: %r (headers: %s)" % (error, dict(self.headers)), flush=True)
            self.send_json({"error": "Invalid request size.",
                            "message": "تعذّر قراءة رسالتك. حاول مرة أخرى. / Your message could not be read. Please try again."}, 400)
            return
        try:
            payload = json.loads(body.decode())
            messages = clean_messages(payload.get("messages"))
            attachments = payload.get("attachments")
            if not isinstance(attachments, list):
                attachments = []
            lang = payload.get("lang")
            if lang not in ("ar", "en"):
                lang = "en"
        except (ValueError, UnicodeDecodeError):
            self.send_json({"error": "Invalid request body."}, 400)
            return

        messages = with_system(messages, lang, owner)
        if not [m for m in messages if m["role"] == "user"]:
            self.send_json({"error": "empty", "message": "Please write a message first."}, 400)
            return

        note = attachment_notes(attachments)
        if note:
            for item in reversed(messages):
                if item["role"] == "user":
                    item["content"] = (item["content"] + "\n\n" + note)[:2 * UPLOAD_NOTE_CHARS]
                    break

        vision = vision_parts(payload.get("vision"), request_origin(self.headers))
        vision_messages = with_images(messages, vision) if vision else None

        last_user = [m["content"] for m in messages if m["role"] == "user"][-1]
        key = cache_key(last_user, lang)
        if note:
            # The same question with different files is a different question.
            key += "\x00" + hashlib.sha1(note.encode("utf-8")).hexdigest()
        if vision:
            key += "\x00" + hashlib.sha1("".join(part["image_url"]["url"] for part in vision)
                                          .encode("utf-8")).hexdigest()
        # The owner's conversation carries actions and is never shared with
        # visitors through the reply cache.
        if not owner:
            cached = cache_get(key)
            if cached:
                self.send_json(cached)
                return

        sources = search_web(last_user)
        try:
            reply, used, saw_images = answer(messages, sources, lang, vision_messages)
        except Busy as busy:
            wait = retry_wait(busy.wait)
            message = (
                "الخدمة مشغولة الآن؛ سأعيد المحاولة تلقائيًا بعد %d ثانية." % wait
            ) if lang == "ar" else (
                "The service is busy right now; I'll retry automatically in %ds." % wait
            )
            self.send_json({"error": "busy", "retryAfter": wait, "message": message}, 429)
            return
        except Exception as error:  # noqa: BLE001 - every provider failed
            print("chat failed: %r" % (error,), flush=True)
            message = (
                "تعذّر الوصول إلى مزوّد الذكاء الاصطناعي الآن. حاول مرة أخرى بعد قليل."
                if lang == "ar" else
                "The AI provider could not be reached. Please try again shortly."
            )
            self.send_json({"error": "upstream", "message": message}, 502)
            return

        # Never show the machine block to anyone; only the owner's request may
        # actually run it.
        reply, requested = split_actions(reply)
        actions = []
        if owner and requested:
            actions = run_owner_actions(requested, attachments, lang)
            if not reply.strip():
                # The model sometimes puts the whole answer inside the block;
                # never hand the owner an empty bubble.
                worked = any(act.get("ok") for act in actions)
                reply = (("تم؛ النتيجة أدناه." if worked else "لم يتمّ الطلب؛ التفاصيل أدناه.")
                         if lang == "ar" else
                         ("Done — the result is below." if worked
                          else "That did not go through; the details are below."))
        elif requested:
            # The model offered to change the site, but this browser is not the
            # signed-in owner: say so plainly instead of letting the words
            # "published" stand with nothing behind them.
            reply += ("\n\n_(لم يُنفَّذ أي تغيير: هذه الجلسة ليست جلسة المالك. "
                      "سجّل الدخول من /login ثم أعد الطلب.)"
                      if lang == "ar" else
                      "\n\n_(Nothing was changed: this session is not the owner's. "
                      "Sign in at /login and ask again.)")

        if vision and not saw_images:
            # Never let a picture the model could not open look like one it saw.
            reply += ("\n\n_(المزوّد الحالي لا يقرأ الصور: لم أفتح الملف المرفق فعلًا. "
                      "أرسل النص أو ملف PDF وسأقرأه، أو أضف مفتاح مزوّد يدعم الصور.)"
                      if lang == "ar" else
                      "\n\n_(The current provider can't read images: I didn't actually open "
                      "the attachment. Send text or a PDF and I'll read it, or add a key for "
                      "a vision-capable provider.)")

        payload = {
            "reply": reply,
            "sources": [{"title": s["title"], "url": s["url"]} for s in sources],
            "provider": used,
            "owner": owner,
        }
        if actions:
            payload["actions"] = actions
        if not owner:
            cache_put(key, payload)
        self.send_json(payload)


def request_origin(headers):
    """Absolute origin of this request, for URLs the model has to fetch."""
    proto = (headers.get("X-Forwarded-Proto") or "http").split(",")[0].strip() or "http"
    host = headers.get("Host") or "localhost"
    return "%s://%s" % (proto, host)


def owner_site_note():
    """The site's real content, so the assistant never invents an article."""
    try:
        settings = load_site()
    except Exception:
        return ""
    articles = settings.get("articles") or []
    videos = (settings.get("cards") or {}).get("videos") or []
    notice = settings.get("notice") or {}
    lines = ["", "", "## What is on the site right now (the server's own list)",
             "This list is the truth. Never offer, describe or delete an item that is not "
             "here; when he asks what is published, answer from this list."]
    if articles:
        lines.append("Articles (%d):" % len(articles))
        for post in articles[:20]:
            lines.append('- "%s" — /blog/%s' % (post["title"], post["slug"]))
    else:
        lines.append("Articles: none yet.")
    if videos:
        lines.append("Videos (%d):" % len(videos))
        for card in videos[:CARD_LIMIT]:
            title = (card["title"]["ar"] or card["title"]["en"] or "").strip()
            lines.append('- "%s" — %s' % (title[:120], card["href"][:200]))
    else:
        lines.append("Videos: none yet.")
    banner_ar = str(notice.get("ar") or "").replace("\n", " ")[:160]
    banner_en = str(notice.get("en") or "").replace("\n", " ")[:160]
    lines.append("Banner — Arabic: %s | English: %s"
                 % (banner_ar or "(empty)", banner_en or "(empty)"))
    return "\n".join(lines)


def with_system(messages, lang, owner=False):
    """Persona, the owner's action menu, the live site state and the methods."""
    prompt = SYSTEM_PROMPT + LANG_NOTE.get(lang, LANG_NOTE["en"])
    if owner:
        prompt += OWNER_PROMPT + owner_site_note()
    prompt += skills.render(owner=owner)
    if messages and messages[0].get("role") == "system":
        messages[0]["content"] = prompt
        return messages
    return [{"role": "system", "content": prompt}] + messages


def clean_messages(messages):
    if not isinstance(messages, list):
        return []
    out = []
    for item in messages:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "")
        content = item.get("content")
        if role not in ("user", "assistant", "system"):
            continue
        if isinstance(content, str):
            text = content
        elif isinstance(content, dict) and content.get("type") == "text":
            text = str(content.get("text") or "")
        elif isinstance(content, list):
            parts = []
            for part in content:
                if isinstance(part, str):
                    parts.append(part)
                elif isinstance(part, dict) and part.get("type") == "text":
                    parts.append(str(part.get("text") or ""))
            text = "".join(parts)
        else:
            continue
        text = text.strip()
        if not text:
            continue
        if len(text) > MAX_CHARS:
            text = text[:MAX_CHARS]
        out.append({"role": role, "content": text})
    if not out:
        return [{"role": "user", "content": "Hello."}]
    # Trim to the last MAX_MESSAGES messages, keeping the system prompt if present.
    if out[0]["role"] == "system":
        system = out[0]
        rest = out[1:]
    else:
        system = None
        rest = out
    if len(rest) > MAX_MESSAGES:
        rest = rest[-MAX_MESSAGES:]
    if system:
        return [system] + rest
    return rest


VISION_INLINE_MAX = 4 * 1024 * 1024


def inline_image_url(meta):
    """The picture itself as a data URL, so a provider never fetches our files."""
    name = str(meta.get("id") or "") + str(meta.get("suffix") or "")
    path = os.path.join(UPLOAD_DIR, name)
    try:
        if os.path.getsize(path) > VISION_INLINE_MAX:
            return ""
        with open(path, "rb") as handle:
            data = handle.read()
    except OSError:
        return ""
    kind = str(meta.get("type") or "")
    if not kind.startswith("image/"):
        kind = mimetypes.guess_type(name)[0] or "image/jpeg"
    return "data:%s;base64,%s" % (kind, base64.b64encode(data).decode("ascii"))


def vision_parts(payload, origin=""):
    """Pictures from the page: an explicit URL or the id of an uploaded image."""
    if not isinstance(payload, list):
        return []
    out = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url:
            token = str(item.get("id") or "")
            if not UPLOAD_TOKEN_RE.match(token):
                continue
            meta = load_attachment_meta(token)
            if not meta or (meta.get("kind") or "") != "image":
                continue
            # Inline first: the public origin is not always reachable from the
            # provider, and a whole downloaded picture is the most reliable form.
            url = inline_image_url(meta) or (origin + "/uploads/" + token +
                                             str(meta.get("suffix") or ""))
        if not url or not re.fullmatch(r"(https?://|data:image/).+", url):
            continue
        out.append({"type": "image_url", "image_url": {"url": url}})
        if len(out) >= VISION_MAX_IMAGES:
            break
    return out


def with_images(messages, vision):
    """Attach the pictures to the last user message as OpenAI content parts."""
    out = [dict(item) for item in messages]
    if not vision or not out:
        return out
    for index in range(len(out) - 1, -1, -1):
        if out[index].get("role") != "user":
            continue
        text = out[index].get("content")
        parts = [{"type": "text", "text": text if isinstance(text, str) and text else " "}]
        parts.extend(vision)
        out[index] = {"role": "user", "content": parts}
        break
    return out


# ---------------------------------------------------------------------------
# Chat: providers, search, caching
# ---------------------------------------------------------------------------

class Busy(Exception):
    def __init__(self, wait):
        self.wait = wait


_cache = {}
_cache_lock = threading.Lock()
_cache_max = 200


def cache_key(message, lang):
    raw = "%s\x00%s\x00%s" % (lang, message[:200], SYSTEM_PROMPT[:200])
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def cache_get(key):
    with _cache_lock:
        return _cache.get(key)


def cache_put(key, value):
    with _cache_lock:
        if len(_cache) >= _cache_max:
            _cache.clear()
        _cache[key] = value


def retry_wait(raw):
    try:
        value = float(raw)
    except (TypeError, ValueError):
        value = RETRY_AFTER_DEFAULT
    value = max(0, min(value, RETRY_AFTER_MAX))
    if value < 1:
        value = RETRY_AFTER_DEFAULT
    return value


def _limit_wait(error):
    """Seconds the public tier asks us to wait, from headers or its JSON body."""
    header = error.headers.get("Retry-After") if error.headers else None
    if header:
        return retry_wait(header)
    try:
        detail = json.loads(error.read().decode("utf-8", "replace"))
        message = (detail.get("error") or {}).get("message") or ""
    except Exception:
        message = ""
    found = re.search(r"(\d+)\s*second", message or "", re.I)
    return retry_wait(found.group(1)) if found else retry_wait(None)


def _public_call(messages, model, vision_messages=None):
    """Call the public endpoint: with a token at once, keyless one slot at a time."""
    token = (os.environ.get("POLLINATIONS_TOKEN") or "").strip()
    if token:
        return _ask_with_fallback(PUBLIC_ENDPOINT, token, messages, vision_messages, model)

    deadline = time.monotonic() + PUBLIC_WAIT_TOTAL
    while True:
        with _public_lock:
            gap = PUBLIC_MIN_GAP - (time.monotonic() - _public_last[0])
            if gap > 0:
                # Tell the page how long the free tier still needs instead of
                # holding the request open for the whole wait.
                raise Busy(int(gap) + 1)
            _public_last[0] = time.monotonic()
        try:
            return _ask_with_fallback(PUBLIC_ENDPOINT, "", messages, vision_messages, model)
        except urllib.error.HTTPError as error:
            # The keyless tier answers 402 FREE_LIMIT (not only 429) once its
            # one-reply window is used, with Retry-After in the headers.
            if error.code in (402, 429):
                wait = _limit_wait(error)
                if time.monotonic() + wait > deadline:
                    raise Busy(int(wait) + 1)
                time.sleep(wait)
                continue
            raise


def _ask_with_fallback(base, key, messages, vision_messages, model, content_type=None):
    """Ask one model; a text-only model still answers without the pictures."""
    if vision_messages:
        try:
            return _ask(base, model, vision_messages, key, content_type, True)
        except urllib.error.HTTPError as error:
            if error.code != 400:
                raise
            print("%s refused the picture, retrying text only: %s"
                  % (model, http_error_message(error)), flush=True)
    return _ask(base, model, messages, key, content_type, False)


def _ask(base, model, messages, key, content_type, vision=False):
    """POST JSON to *base*/chat/completions and return the first choice text."""
    url = "%s/chat/completions" % base
    body = {
        "model": model,
        "messages": messages,
        "max_tokens": 4096,
        "temperature": 0.7,
    }
    if content_type:
        body["response_format"] = {"type": content_type}
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    if key:
        req.add_header("Authorization", "Bearer " + key)
    with urllib.request.urlopen(req, timeout=60) as response:
        payload = json.load(response)
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices:
        raise ValueError("no choices")
    first = choices[0]
    message = first.get("message") or {}
    content = message.get("content")
    if not isinstance(content, str):
        raise ValueError("no content")
    return content, model, bool(vision) or bool(message.get("tool_calls") or message.get("images"))


def with_sources(messages, sources):
    """Give the model the search results.

    They were only ever listed to the reader, so the reply never used what the
    search actually found.
    """
    if not sources:
        return list(messages)
    lines = ["", "", "Web results for this question (the only URLs you may cite; "
             "use them when they answer it, and say what you could not verify):"]
    for source in sources[:5]:
        lines.append("- %s — %s" % (source["title"][:140], source["url"]))
    note = "\n".join(lines)
    out = list(messages)
    for index in range(len(out) - 1, -1, -1):
        if out[index].get("role") != "user":
            continue
        item = dict(out[index])
        content = item.get("content")
        item["content"] = (content if isinstance(content, str) else str(content or "")) + note
        out[index] = item
        break
    return out


def answer(messages, sources, lang, vision_messages):
    """Ask every configured provider in turn; return (reply, provider_name, saw_images)."""
    chain = providers()
    working = with_sources(messages, sources)

    for provider in chain:
        model = provider_model(provider)
        name = provider["name"]
        if name == "public":
            try:
                reply, used, saw_images = _public_call(working, model, vision_messages)
                return reply, name, saw_images
            except Busy:
                # The free tier's wait belongs to the visitor: the page shows a
                # countdown and asks again instead of seeing a failure.
                raise
            except Exception as error:
                print("public provider failed: %r" % (error,), flush=True)
                continue

        # Keyed providers: try the configured model, then fallbacks on model rejection.
        if vision_messages and provider.get("vision_model"):
            fallbacks = [provider["vision_model"]]
        else:
            fallbacks = _provider_fallbacks(name, model)
        tried = set()
        for candidate in fallbacks:
            if candidate in tried:
                continue
            tried.add(candidate)
            working_provider = dict(provider)
            working_provider["model"] = candidate
            try:
                reply, used, saw_images = _ask_with_fallback(
                    working_provider["base"], working_provider["key"], working,
                    vision_messages, candidate)
                return reply, name, saw_images
            except urllib.error.HTTPError as error:
                message = http_error_message(error)
                if error.code in (400, 404):
                    # Model name rejected: try the next fallback.
                    print("%s rejected model %r: %s" % (name, candidate, message), flush=True)
                    continue
                print("%s request failed (HTTP %s): %s" % (name, error.code, message), flush=True)
                if error.code in (401, 403):
                    # Bad key or no credit: other model names will fail the same way.
                    break
                continue
            except Exception as error:
                print("%s request failed: %r" % (name, error), flush=True)
                continue

    raise RuntimeError("no provider answered")


PROVIDER_FALLBACKS = {
    "gemini": GEMINI_MODEL_FALLBACKS,
    "groq": GROQ_MODEL_FALLBACKS,
    "zai": ZAI_MODEL_FALLBACKS,
    "openrouter": OPENROUTER_MODEL_FALLBACKS,
    "solar": SOLAR_MODEL_FALLBACKS,
}


def _provider_fallbacks(name, model):
    """Models to try for one provider: the configured one first.

    The reserve lists go stale (a :free id is retired every few months), so a
    model that answers must not wait behind three that are rejected."""
    # OpenRouter ids (upstage/solar-pro4) are already exact; Upstage aliases
    # differ slightly between docs, so only the known ones are reserved.
    if name == "solar" and "/" in model:
        return [model]
    reserves = PROVIDER_FALLBACKS.get(name, ())
    return [model] + [candidate for candidate in reserves if candidate != model]


def search_web(query):
    """Return a list of {title, url} from Tavily or SerpAPI when configured."""
    key = search_key()
    if not key:
        return []
    try:
        # Try Tavily first.
        if os.environ.get("TAVILY_API_KEY"):
            return _tavily_search(query, os.environ["TAVILY_API_KEY"])
        if os.environ.get("SERPAPI_KEY"):
            return _serpapi_search(query, os.environ["SERPAPI_KEY"])
    except Exception as error:
        print("search failed: %r" % (error,), flush=True)
    return []


def _tavily_search(query, key):
    url = "https://api.tavily.com/search"
    data = json.dumps({"query": query, "max_results": 3, "content_type": "basic"}).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Authorization", "Bearer " + key)
    with urllib.request.urlopen(req, timeout=30) as response:
        payload = json.load(response)
    results = payload.get("results") or []
    out = []
    for item in results:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("url") or "").strip()
        if title and re.fullmatch(r"https?://.+", url):
            out.append({"title": title, "url": url})
    return out


def _serpapi_search(query, key):
    url = "https://serpapi.com/search"
    params = urllib.parse.urlencode({"q": query, "api_key": key, "num": 3})
    with urllib.request.urlopen("%s?%s" % (url, params), timeout=30) as response:
        payload = json.load(response)
    results = payload.get("organic_results") or []
    out = []
    for item in results:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("link") or "").strip()
        if title and re.fullmatch(r"https?://.+", url):
            out.append({"title": title, "url": url})
    return out


def main():
    load_env(force=True)
    chain = providers()
    print("OrgaChaos server on http://localhost:%d  (providers: %s, web search: %s)"
          % (PORT, " -> ".join(provider["name"] for provider in chain),
             "yes" if search_key() else "no"), flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
