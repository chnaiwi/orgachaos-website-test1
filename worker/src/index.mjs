/**
 * OrgaChaos on Freebuff Sites.
 *
 * A Workers port of the owner-facing API in server.py: password sign-in with
 * PBKDF2, sessions, site content (notice, cards, articles), AI provider keys,
 * saved conversations, notifications, chat attachments in R2, and a chat
 * endpoint backed by the same provider chain.
 *
 * Everything owner-only is decided here, on the server, from the session
 * cookie (or the #oc= bearer token the console keeps after signing in).
 */

// The pages ship inside the Worker as text modules: Freebuff Sites' asset
// routing redirects *.html to the extensionless path, so reading them back
// from ASSETS would loop instead of answering.
import indexHtml from "./pages/index.html";
import loginHtml from "./pages/login.html";
import ownerHtml from "./pages/owner.html";
import { handleChat, searchConfigured } from "./assistant.mjs";

const OWNER_EMAIL = "slimaneha13@gmail.com";
const OWNER_COOKIE = "orcauser";
const OWNER_SESSION_SECONDS = 24 * 60 * 60;
const OWNER_HASH_ROUNDS = 100000;
const OWNER_PASSWORD_MIN = 8;
const OWNER_PASSWORD_MAX = 128;

const AI_KEYS_MAX = 8;
const CARD_LIMIT = 10;
const NOTICE_MAX = 400;
const ARTICLE_LIMIT = 50;
const ARTICLE_MEDIA_MAX = 6;
const MEDIA_POSITIONS = ["start", "middle", "end"];
const CHAT_LIMIT = 30;
const CHAT_MESSAGES_MAX = 60;
const CHAT_TEXT_MAX = 12000;
const CHAT_TITLE_MAX = 90;
const ACTIVITY_LIMIT = 100;
const COMMENT_LIMIT = 100;
const COMMENT_BODY_MAX = 1200;
const COMMENT_NAME_MAX = 60;
const COMMENT_EMAIL_MAX = 120;
const COMMENT_RATE_LIMIT = 6;
const COMMENT_RATE_WINDOW = 10 * 60;
// The host caps a request body at 100 MB, so that is the largest video the
// console can take from a phone without a link.
const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;
const UPLOAD_MAX_MB = 100;
const UPLOAD_NAME_MAX = 120;

const PUBLIC_ENDPOINT = "https://text.pollinations.ai/openai";
const PUBLIC_MODEL = "openai";

const EMPTY_SITE = {
  cards: { videos: [], blog: [] },
  notice: { ar: "", en: "" },
  articles: [],
};

const CARD_SECTIONS = ["videos", "blog"];
const CARD_ALIASES = { videos: "videos", blog: "blog", blogs: "blog" };
const LINK_RE = /^(?:https?:\/\/\S+|\/(?:uploads|blog)\/\S+)$/i;
const THUMB_RE = /^(?:https?:\/\/|\/uploads\/)\S+$/i;

/* ------------------------------------------------------------------ utils */

const enc = new TextEncoder();

function json(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function html(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      ...extraHeaders,
    },
  });
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clean(text, limit) {
  return String(text == null ? "" : text).trim().slice(0, limit);
}

function textPair(value, limit = 300) {
  if (value && typeof value === "object") {
    return { ar: clean(value.ar, limit), en: clean(value.en, limit) };
  }
  const both = clean(value, limit);
  return { ar: both, en: both };
}

/* ------------------------------------------------------------------ store */

let schemaReady = false;

async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS store (k TEXT PRIMARY KEY, v TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS sessions (t TEXT PRIMARY KEY, created INTEGER NOT NULL)"),
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS attempts (k TEXT PRIMARY KEY, c INTEGER NOT NULL, ts INTEGER NOT NULL)"
    ),
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, ip TEXT NOT NULL)"
    ),
  ]);
  schemaReady = true;
}

async function readStore(env, key, fallback) {
  const row = await env.DB.prepare("SELECT v FROM store WHERE k = ?").bind(key).first();
  if (!row) return fallback;
  try {
    return JSON.parse(row.v);
  } catch {
    return fallback;
  }
}

async function writeStore(env, key, value) {
  await env.DB.prepare(
    "INSERT INTO store (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v"
  )
    .bind(key, JSON.stringify(value))
    .run();
}

/* ------------------------------------------------------------------- owner */

async function passwordDigest(password, saltHex, rounds = OWNER_HASH_ROUNDS) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((byte) => parseInt(byte, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds },
    key,
    256
  );
  return toHex(bits);
}

async function ownerToken(record) {
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(record.salt.match(/../g).map((byte) => parseInt(byte, 16))),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(record.email)));
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function loadOwner(env) {
  const record = await readStore(env, "owner", null);
  if (!record || !record.email || !record.salt || !record.hash) return null;
  return record;
}

async function ownerRecord(email, password) {
  const salt = randomHex(16);
  return {
    email,
    salt,
    hash: await passwordDigest(password, salt),
    rounds: OWNER_HASH_ROUNDS,
    created: Math.floor(Date.now() / 1000),
  };
}

async function verifyPassword(record, password) {
  if (!record || !password) return false;
  const digest = await passwordDigest(password, record.salt, record.rounds || OWNER_HASH_ROUNDS);
  return safeEqual(digest, record.hash);
}

function cookieHeader(request, token, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${OWNER_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function tokensFrom(request) {
  const header = request.headers.get("Cookie") || "";
  const cookie = header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${OWNER_COOKIE}=`));
  return {
    cookie: cookie ? cookie.slice(OWNER_COOKIE.length + 1) : "",
    bearer: (request.headers.get("X-Owner-Token") || "").trim(),
  };
}

async function signedIn(env, request) {
  const record = await loadOwner(env);
  if (!record) return false;
  const wanted = await ownerToken(record);
  const { cookie, bearer } = tokensFrom(request);
  if (safeEqual(bearer, wanted)) return true;
  if (!cookie) return false;
  const row = await env.DB.prepare("SELECT created FROM sessions WHERE t = ?").bind(cookie).first();
  if (!row) return false;
  if (Math.floor(Date.now() / 1000) - Number(row.created) > OWNER_SESSION_SECONDS) {
    await env.DB.prepare("DELETE FROM sessions WHERE t = ?").bind(cookie).run();
    return false;
  }
  return true;
}

async function newSession(env) {
  const token = randomHex(32);
  await env.DB.prepare("INSERT INTO sessions (t, created) VALUES (?, ?)")
    .bind(token, Math.floor(Date.now() / 1000))
    .run();
  return token;
}

function sameOrigin(request) {
  const site = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (site) return site === "same-origin" || site === "none";
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function throttled(env, key, limit = 10, windowSeconds = 600) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT c, ts FROM attempts WHERE k = ?").bind(key).first();
  if (!row || now - Number(row.ts) > windowSeconds) return false;
  return Number(row.c) >= limit;
}

async function hitAttempt(env, key, windowSeconds = 600) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT c, ts FROM attempts WHERE k = ?").bind(key).first();
  if (!row || now - Number(row.ts) > windowSeconds) {
    await env.DB.prepare(
      "INSERT INTO attempts (k, c, ts) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET c = 1, ts = excluded.ts"
    )
      .bind(key, now)
      .run();
    return;
  }
  await env.DB.prepare("UPDATE attempts SET c = c + 1 WHERE k = ?").bind(key).run();
}

async function clearAttempts(env, key) {
  await env.DB.prepare("DELETE FROM attempts WHERE k = ?").bind(key).run();
}

/* -------------------------------------------------------------------- site */

function normalizeCard(card) {
  if (!card || typeof card !== "object") return null;
  const href = clean(card.href || card.link, 500);
  const title = textPair(card.title, 200);
  if (!(title.ar || title.en) || !LINK_RE.test(href)) return null;
  const thumb = clean(card.thumb || card.image, 500);
  return {
    id: clean(card.id, 24) || randomHex(6),
    href,
    thumb: THUMB_RE.test(thumb) ? thumb : "",
    title,
    tag: textPair(card.tag, 60),
    text: textPair(card.text, 400),
  };
}

function articleSlug(title) {
  const slug = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
  return slug || randomHex(4);
}

// Pictures and clips placed inside an article: the owner picks whether each
// one sits before the text, between its paragraphs, or after it.
function normalizeMedia(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const url = clean(item.url, 500);
    if (!THUMB_RE.test(url)) continue;
    const position = clean(item.position, 10).toLowerCase();
    out.push({
      url,
      type: clean(item.type, 10).toLowerCase() === "video" ? "video" : "image",
      position: MEDIA_POSITIONS.includes(position) ? position : "end",
      caption: clean(item.caption, 200),
    });
    if (out.length >= ARTICLE_MEDIA_MAX) break;
  }
  return out;
}

function normalizeArticle(post) {
  if (!post || typeof post !== "object") return null;
  const title = clean(post.title, 160);
  const body = String(post.body || post.content || "").trim().slice(0, 20000);
  const image = clean(post.image, 500);
  const media = normalizeMedia(post.media);
  // A photo post is an article whose text can be empty: the picture is the post.
  if (!title || (!body && !THUMB_RE.test(image) && !media.length)) return null;
  return {
    id: clean(post.id, 24) || randomHex(6),
    slug: articleSlug(clean(post.slug, 60) || title),
    title,
    body,
    image: THUMB_RE.test(image) ? image : "",
    media,
    lang: post.lang === "ar" || post.lang === "en" ? post.lang : "",
    created: Number(post.created) || Math.floor(Date.now() / 1000),
    tag: textPair(post.tag, 60),
    // Translations shown to English visitors on the home page card: the
    // article itself keeps its original language and body untouched.
    titleEn: clean(post.titleEn, 160),
    excerpt: clean(post.excerpt, 300),
    excerptEn: clean(post.excerptEn, 300),
  };
}

// Faithful English title and excerpt for articles published before the site
// had translation fields. The text comes from the article's own English
// summary, so nothing new is invented and the Arabic original stays as it is.
const ARTICLE_EN = {
  orgachaos: {
    title: "What OrgaChaos Means",
    excerpt:
      "OrgaChaos (\"Organized Chaos\") is a space where scattered interests come together instead of competing: handmade crafts, device repair, sport and movement, books and knowledge, and useful apps and games — a reminder that many passions are a source of creativity, learning and enjoyment when that beautiful chaos is organized with curiosity and care.",
  },
};

function withArticleTranslations(articles) {
  return articles.map((post) => {
    const known = ARTICLE_EN[post.slug];
    if (!known) return post;
    return {
      ...post,
      titleEn: post.titleEn || known.title,
      excerptEn: post.excerptEn || known.excerpt,
      excerpt: post.excerpt || post.body.replace(/\s+/g, " ").replace(/^#+\s*/gm, "").trim().slice(0, 300),
    };
  });
}

function cleanSite(raw) {
  const data = raw && typeof raw === "object" ? raw : {};
  const rawCards = data.cards && typeof data.cards === "object" ? data.cards : {};
  const cards = {};
  for (const section of CARD_SECTIONS) {
    const items = Array.isArray(rawCards[section]) ? rawCards[section] : [];
    cards[section] = items.map(normalizeCard).filter(Boolean);
  }
  const notice = data.notice && typeof data.notice === "object" ? data.notice : {};
  const articles = withArticleTranslations(
    (Array.isArray(data.articles) ? data.articles : [])
      .map(normalizeArticle)
      .filter(Boolean)
      .slice(0, ARTICLE_LIMIT)
  );
  return { cards, notice, articles };
}

async function loadSite(env) {
  const raw = await readStore(env, "site", EMPTY_SITE);
  const site = cleanSite(raw);
  // Store the filled translations once, so the article keeps them even when
  // the fallback table above changes later.
  const stored = Array.isArray(raw.articles) ? raw.articles : [];
  if (JSON.stringify(site.articles) !== JSON.stringify(stored)) {
    await saveSite(env, site);
  }
  return site;
}

async function saveSite(env, settings) {
  await writeStore(env, "site", settings);
  return settings;
}

async function notify(env, titleAr, titleEn, body = "", kind = "site", url = "") {
  const store = await readStore(env, "activity", { items: [], lastSeen: 0 });
  const items = Array.isArray(store.items) ? store.items : [];
  items.unshift({
    id: randomHex(6),
    title: { ar: clean(titleAr, 120), en: clean(titleEn, 120) },
    body: clean(body, 300),
    kind: clean(kind, 24),
    url: clean(url, 500),
    ts: Math.floor(Date.now() / 1000),
  });
  await writeStore(env, "activity", { items: items.slice(0, ACTIVITY_LIMIT), lastSeen: store.lastSeen || 0 });
}

/* ---------------------------------------------------------------- comments */

// Only the fields a visitor may see: the email a commenter types stays private
// on the server and is never returned, not even to the owner.
function publicComment(row) {
  return {
    id: String(row.id || ""),
    name: String(row.name || ""),
    body: String(row.body || ""),
    at: Number(row.created) || 0,
  };
}

async function approvedComments(env, slug) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, body, created FROM comments WHERE slug = ? AND status = 'approved' ORDER BY created ASC LIMIT ?"
  )
    .bind(slug, COMMENT_LIMIT)
    .all();
  return (Array.isArray(results) ? results : []).map(publicComment);
}

async function commentRoutes(request, env, url) {
  if (request.method === "GET") {
    const slug = clean(url.searchParams.get("slug"), 80);
    if (!slug) return json({ error: "slug" }, 400);
    return json({ comments: await approvedComments(env, slug) });
  }

  if (!sameOrigin(request)) return json({ error: "origin" }, 403);
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > 8000) return json({ error: "long" }, 413);
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== "object") return json({ error: "invalid" }, 400);

  // A hidden field no visitor can fill: a filled one is a bot, and the answer
  // is the same success response so the bot learns nothing.
  if (clean(data.website, 200)) return json({ ok: true, comment: null });

  const rawBody = String(data.body == null ? "" : data.body).trim();
  if (rawBody.length < 2) return json({ error: "short" }, 400);
  if (rawBody.length > COMMENT_BODY_MAX) return json({ error: "long" }, 400);
  const body = clean(rawBody, COMMENT_BODY_MAX);

  const email = clean(data.email, COMMENT_EMAIL_MAX);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return json({ error: "email" }, 400);
  }
  const slug = clean(data.slug, 80);
  const site = await loadSite(env);
  if (!slug || !site.articles.some((post) => post.slug === slug)) {
    return json({ error: "slug" }, 404);
  }

  const ip = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "";
  if (await throttled(env, "comment:" + ip, COMMENT_RATE_LIMIT, COMMENT_RATE_WINDOW)) {
    return json({ error: "rate" }, 429);
  }
  await hitAttempt(env, "comment:" + ip, COMMENT_RATE_WINDOW);

  const fallbackName = data.lang === "ar" ? "زائر" : "Guest";
  const name = clean(data.name, COMMENT_NAME_MAX) || fallbackName;
  const id = randomHex(8);
  const created = Math.floor(Date.now() / 1000);
  let ipHash = "";
  try {
    ipHash = toHex(await crypto.subtle.digest("SHA-256", enc.encode(ip + "|orgachaos")));
  } catch {
    ipHash = "";
  }
  await env.DB.prepare(
    "INSERT INTO comments (id, slug, name, email, body, status, created, ip) VALUES (?, ?, ?, ?, ?, 'approved', ?, ?)"
  )
    .bind(id, slug, name, email, body, created, ipHash)
    .run();
  return json({ ok: true, comment: { id, name, body, at: created } });
}

/* ------------------------------------------------------------------- chats */

function cleanChatMessages(messages) {
  const out = [];
  if (!Array.isArray(messages)) return out;
  for (const item of messages) {
    if (!item || typeof item !== "object") continue;
    const role = String(item.role || "");
    const content = clean(item.content, CHAT_TEXT_MAX);
    if (!["user", "assistant"].includes(role) || !content) continue;
    out.push({ role, content, at: Number(item.at) || Math.floor(Date.now() / 1000) });
  }
  return out.slice(-CHAT_MESSAGES_MAX);
}

async function loadChats(env) {
  const store = await readStore(env, "chats", { conversations: [] });
  return (Array.isArray(store.conversations) ? store.conversations : []).slice(0, CHAT_LIMIT);
}

async function saveChats(env, chats) {
  await writeStore(env, "chats", { conversations: chats.slice(0, CHAT_LIMIT) });
}

/* --------------------------------------------------------------- providers */

function providerForKey(key, base, model) {
  const typed = clean(base, 300).replace(/\/+$/, "");
  if (typed) {
    let name = "provider";
    if (/openrouter\.ai/i.test(typed)) name = "openrouter";
    else if (/groq\.com/i.test(typed)) name = "groq";
    else if (/generativelanguage\.googleapis\.com/i.test(typed)) name = "gemini";
    else if (/upstage\.ai/i.test(typed)) name = "solar";
    else if (/z\.ai/i.test(typed)) name = "zai";
    return { name, base: typed, model: clean(model, 100) || "gpt-4o", key };
  }
  if (key.startsWith("gsk_")) {
    return {
      name: "groq",
      base: "https://api.groq.com/openai/v1",
      model: clean(model, 100) || "llama-3.3-70b-versatile",
      key,
    };
  }
  if (key.startsWith("AIza")) {
    return {
      name: "gemini",
      base: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: clean(model, 100) || "gemini-2.5-flash",
      key,
    };
  }
  if (key.startsWith("sk-or-")) {
    return {
      name: "openrouter",
      base: "https://openrouter.ai/api/v1",
      model: clean(model, 100) || "upstage/solar-pro4",
      key,
    };
  }
  return {
    name: "solar",
    base: "https://api.upstage.ai/v1",
    model: clean(model, 100) || "solar-pro-4",
    key,
  };
}

async function loadKeys(env) {
  const keys = await readStore(env, "ai", { keys: [] });
  return Array.isArray(keys.keys) ? keys.keys.filter((item) => item && item.key) : [];
}

async function saveKeys(env, keys) {
  await writeStore(env, "ai", { keys });
}

function keyEntries(keys) {
  return keys.map((item) => {
    const provider = providerForKey(item.key, item.base, item.model);
    return { provider: provider.name, model: provider.model, hint: "…" + item.key.slice(-4) };
  });
}

function providerChain(keys) {
  const chain = keys.map((item) => providerForKey(item.key, item.base, item.model));
  chain.push({ name: "public", base: PUBLIC_ENDPOINT, model: PUBLIC_MODEL, key: "" });
  return chain;
}

async function verifyProvider(provider) {
  const headers = { "Content-Type": "application/json" };
  if (provider.key) headers.Authorization = `Bearer ${provider.key}`;
  try {
    const response = await fetch(`${provider.base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
      }),
    });
    if (response.ok) return "";
    const detail = (await response.text()).slice(0, 200).replace(/\s+/g, " ").trim();
    return `HTTP ${response.status}${detail ? ": " + detail : ""}`;
  } catch (error) {
    return String(error && error.message ? error.message : error).slice(0, 200);
  }
}

/* ------------------------------------------------------------------ uploads */

function uploadKind(contentType, suffix) {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  if (contentType === "application/pdf" || suffix === ".pdf") return "pdf";
  if (contentType.startsWith("text/") || [".txt", ".md", ".csv", ".json"].includes(suffix)) {
    return "text";
  }
  return "file";
}

function guessType(suffix) {
  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".json": "application/json; charset=utf-8",
  };
  return map[suffix] || "application/octet-stream";
}

/* -------------------------------------------------------------------- API */

async function handleOwner(request, env, path) {
  if (!sameOrigin(request)) {
    return json({ error: "cross-origin", message: "Request blocked." }, 403);
  }
  const record = await loadOwner(env);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";

  if (path === "/api/owner/setup" || path === "/api/owner/login") {
    if (await throttled(env, "login:" + ip)) {
      return json(
        { error: "too-many", message: "Too many attempts. Please wait a few minutes." },
        429
      );
    }
  }

  if (path === "/api/owner/setup") {
    if (record) {
      return json(
        { error: "already", message: "An owner password already exists. Sign in instead." },
        409
      );
    }
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const email = clean(data.email, 200).toLowerCase();
    const password = String(data.password || "");
    const confirm = String(data.confirm || "");
    if (email !== OWNER_EMAIL) {
      await hitAttempt(env, "login:" + ip);
      return json({ error: "email", message: "This email is not the owner email." }, 403);
    }
    if (password.length < OWNER_PASSWORD_MIN) {
      return json(
        { error: "short", message: `Use at least ${OWNER_PASSWORD_MIN} characters.` },
        400
      );
    }
    if (password.length > OWNER_PASSWORD_MAX) {
      return json({ error: "long", message: "That password is too long." }, 400);
    }
    if (password !== confirm) {
      return json({ error: "mismatch", message: "The two passwords are different." }, 400);
    }
    const fresh = await ownerRecord(email, password);
    await writeStore(env, "owner", fresh);
    await clearAttempts(env, "login:" + ip);
    const session = await newSession(env);
    return json(
      { ok: true, email, token: await ownerToken(fresh) },
      200,
      { "Set-Cookie": cookieHeader(request, session, OWNER_SESSION_SECONDS) }
    );
  }

  if (path === "/api/owner/login") {
    if (!record) {
      return json(
        { error: "setup", message: "No owner password yet. Set it on this page first." },
        409
      );
    }
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const email = clean(data.email, 200).toLowerCase();
    const password = String(data.password || "");
    const ok = email === record.email && (await verifyPassword(record, password));
    if (!ok) {
      await hitAttempt(env, "login:" + ip);
      return json({ error: "denied", message: "Wrong email or password." }, 401);
    }
    await clearAttempts(env, "login:" + ip);
    const session = await newSession(env);
    return json(
      { ok: true, email: record.email, token: await ownerToken(record) },
      200,
      { "Set-Cookie": cookieHeader(request, session, OWNER_SESSION_SECONDS) }
    );
  }

  if (path === "/api/owner/logout") {
    const { cookie } = tokensFrom(request);
    if (cookie) {
      await env.DB.prepare("DELETE FROM sessions WHERE t = ?").bind(cookie).run();
    }
    return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(request, "", 0) });
  }

  // Everything below needs the owner's session.
  if (!(await signedIn(env, request))) {
    return json({ error: "locked", message: "The owner session has ended." }, 401);
  }

  if (path === "/api/owner/password") {
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    if (!record || !(await verifyPassword(record, String(data.current || "")))) {
      return json({ error: "wrong", message: "The current password is wrong." }, 403);
    }
    const password = String(data.password || "");
    if (password.length < OWNER_PASSWORD_MIN) {
      return json({ error: "short", message: `Use at least ${OWNER_PASSWORD_MIN} characters.` }, 400);
    }
    if (password.length > OWNER_PASSWORD_MAX) {
      return json({ error: "long", message: "That password is too long." }, 400);
    }
    if (password !== String(data.confirm || "")) {
      return json({ error: "mismatch", message: "The two passwords are different." }, 400);
    }
    const fresh = await ownerRecord(record.email, password);
    await writeStore(env, "owner", fresh);
    const session = await newSession(env);
    return json(
      { ok: true, token: await ownerToken(fresh) },
      200,
      { "Set-Cookie": cookieHeader(request, session, OWNER_SESSION_SECONDS) }
    );
  }

  if (path === "/api/owner/site") {
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const settings = await loadSite(env);
    const notice = data.notice && typeof data.notice === "object" ? data.notice : {};
    settings.notice = { ar: clean(notice.ar, NOTICE_MAX), en: clean(notice.en, NOTICE_MAX) };
    await saveSite(env, settings);
    await notify(
      env,
      "تحديث الشريط العلوي",
      "Banner updated",
      (settings.notice.ar || settings.notice.en || "").slice(0, 200),
      "site"
    );
    return json(settings);
  }

  // Publishing straight from the console: the file is already in R2 through
  // /api/upload, so nothing here needs a link typed by the owner.
  if (path === "/api/owner/publish") {
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const kind = clean(data.kind, 20).toLowerCase();
    const title = clean(data.title, 160);
    const media = clean(data.image, 500);
    const text = String(data.body || data.text || "").trim();
    const lang =
      data.lang === "ar" || data.lang === "en"
        ? data.lang
        : /[\u0600-\u06FF]/.test(title + text)
          ? "ar"
          : "en";
    const settings = await loadSite(env);

    if (["article", "blog", "post", "text"].includes(kind)) {
      if (!title || !text) {
        return json(
          { error: "empty", message: "An article needs a title and a body." },
          400
        );
      }
      if (settings.articles.length >= ARTICLE_LIMIT) {
        return json(
          { error: "limit", message: "The blog already holds the most articles it can." },
          400
        );
      }
      const base = articleSlug(title);
      let slug = base;
      let suffix = 2;
      while (settings.articles.some((post) => post.slug === slug)) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      const article = normalizeArticle({ title, body: text, image: media, media: data.media, lang, slug });
      if (!article) return json({ error: "invalid" }, 400);
      settings.articles.unshift(article);
      await saveSite(env, settings);
      await notify(env, "نشر مقال جديد", "New article published", article.title, "blog", `/blog/${article.slug}`);
      return json({ ok: true, kind: "article", title: article.title, url: `/blog/${article.slug}` });
    }

    if (["photo", "image", "picture", "gallery"].includes(kind)) {
      if (!title) return json({ error: "title", message: "Add a title first." }, 400);
      if (!THUMB_RE.test(media)) {
        return json({ error: "file", message: "Upload the picture first." }, 400);
      }
      if (settings.articles.length >= ARTICLE_LIMIT) {
        return json(
          { error: "limit", message: "The blog already holds the most posts it can." },
          400
        );
      }
      const base = articleSlug(title);
      let slug = base;
      let suffix = 2;
      while (settings.articles.some((post) => post.slug === slug)) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      const article = normalizeArticle({
        title,
        body: text,
        image: media,
        media: data.media,
        lang,
        slug,
        tag: lang === "ar" ? "صورة" : "Photo",
      });
      if (!article) return json({ error: "invalid" }, 400);
      settings.articles.unshift(article);
      await saveSite(env, settings);
      await notify(env, "نشر صورة جديدة", "New picture published", article.title, "blog", `/blog/${article.slug}`);
      return json({ ok: true, kind: "photo", title: article.title, url: `/blog/${article.slug}` });
    }

    if (["video", "videos", "clip"].includes(kind)) {
      const url = clean(data.url || data.video, 500);
      if (!title) return json({ error: "title", message: "Add a title first." }, 400);
      if (!LINK_RE.test(url)) {
        return json({ error: "file", message: "Upload the video first." }, 400);
      }
      if (settings.cards.videos.length >= CARD_LIMIT) {
        return json(
          { error: "limit", message: "The videos section already holds the most cards it can." },
          400
        );
      }
      const card = normalizeCard({
        href: url,
        thumb: THUMB_RE.test(media) ? media : "",
        title: { ar: title, en: title },
        tag: { ar: "فيديو", en: "Video" },
        text: text ? { ar: text, en: text } : { ar: "", en: "" },
      });
      if (!card) return json({ error: "invalid" }, 400);
      settings.cards.videos.unshift(card);
      await saveSite(env, settings);
      await notify(env, "فيديو جديد على الموقع", "New video on the site", title, "video", url);
      return json({ ok: true, kind: "video", title, url });
    }

    return json({ error: "kind", message: "Unknown post type." }, 400);
  }

  // The published posts list. The console edits and deletes exactly the record
  // the public pages render, so both can never disagree.
  if (path === "/api/owner/posts") {
    const settings = await loadSite(env);
    const listed = () => ({ articles: settings.articles, videos: settings.cards.videos });
    if (request.method === "GET") return json(listed());

    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const kind = clean(data.kind, 20).toLowerCase();
    const action = clean(data.action, 20).toLowerCase();
    const id = clean(data.id, 24);

    if (kind === "article") {
      const position = settings.articles.findIndex((post) => post.id === id);
      if (position < 0) {
        return json({ error: "missing", message: "That post no longer exists." }, 404);
      }
      const current = settings.articles[position];
      if (action === "delete") {
        settings.articles.splice(position, 1);
        await saveSite(env, settings);
        await notify(env, "حذف مقال", "Article deleted", current.title, "blog");
        return json({ ok: true, ...listed() });
      }
      if (action !== "update") return json({ error: "action" }, 400);
      const article = normalizeArticle({
        ...current,
        title: data.title === undefined ? current.title : clean(data.title, 160),
        body: data.body === undefined ? current.body : String(data.body || ""),
        tag: data.tag === undefined ? current.tag : data.tag,
        media: data.media === undefined ? current.media : data.media,
        lang: data.lang === "ar" || data.lang === "en" ? data.lang : current.lang,
        slug: current.slug,
        created: current.created,
      });
      if (!article) {
        return json({ error: "invalid", message: "The post needs a title and some text." }, 400);
      }
      settings.articles[position] = article;
      await saveSite(env, settings);
      await notify(env, "تعديل مقال", "Article updated", article.title, "blog", `/blog/${article.slug}`);
      return json({ ok: true, article, ...listed() });
    }

    if (kind === "video") {
      const items = settings.cards.videos;
      const position = items.findIndex((card) => card.id === id);
      if (position < 0) {
        return json({ error: "missing", message: "That video no longer exists." }, 404);
      }
      const current = items[position];
      if (action === "delete") {
        items.splice(position, 1);
        await saveSite(env, settings);
        await notify(env, "حذف فيديو", "Video removed", current.title.ar || current.title.en, "video");
        return json({ ok: true, ...listed() });
      }
      if (action !== "update") return json({ error: "action" }, 400);
      const title = textPair(current.title, 200);
      const typed = clean(data.title, 160);
      if (typed) {
        // A single title field updates the language being edited and keeps the
        // other translation, so a card can stay bilingual.
        if (data.lang === "ar") title.ar = typed;
        else if (data.lang === "en") title.en = typed;
        else { title.ar = typed; title.en = typed; }
      }
      if (!title.ar) title.ar = title.en;
      if (!title.en) title.en = title.ar;
      const card = normalizeCard({
        ...current,
        href: data.href === undefined ? current.href : data.href,
        thumb: data.thumb === undefined ? current.thumb : data.thumb,
        text: data.text === undefined ? current.text : textPair(data.text, 400),
        tag: data.tag === undefined ? current.tag : data.tag,
        title,
      });
      if (!card) {
        return json({ error: "invalid", message: "The video needs a title and a full link." }, 400);
      }
      items[position] = card;
      await saveSite(env, settings);
      await notify(env, "تعديل فيديو", "Video updated", card.title.ar || card.title.en, "video", card.href);
      return json({ ok: true, video: card, ...listed() });
    }

    return json({ error: "kind", message: "Unknown post type." }, 400);
  }

  if (path === "/api/owner/comments") {
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, slug, name, body, status, created FROM comments ORDER BY created DESC LIMIT 200"
      ).all();
      return json({ items: Array.isArray(results) ? results : [] });
    }
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const id = clean(data.id, 24);
    const action = clean(data.action, 20).toLowerCase();
    if (!id) return json({ error: "id" }, 400);
    const row = await env.DB.prepare("SELECT slug, status FROM comments WHERE id = ?")
      .bind(id)
      .first();
    if (!row) return json({ error: "missing" }, 404);
    if (action === "delete") {
      await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
      return json({ ok: true, id });
    }
    if (action !== "hide" && action !== "approve") return json({ error: "action" }, 400);
    const status = action === "hide" ? "hidden" : "approved";
    await env.DB.prepare("UPDATE comments SET status = ? WHERE id = ?").bind(status, id).run();
    return json({ ok: true, id, status });
  }

  if (path === "/api/owner/cards") {
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    const section = CARD_ALIASES[clean(data.section, 20).toLowerCase()];
    if (!section) return json({ error: "section" }, 400);
    const action = String(data.action || "");
    const cardId = String(data.id || "");
    const settings = await loadSite(env);
    const items = settings.cards[section];
    const indexOf = (id) => items.findIndex((card) => card.id === id);
    let label = "";

    if (action === "add" || action === "update") {
      const card = normalizeCard(data.card);
      if (!card) {
        return json(
          { error: "title", message: "The card needs a title and a full http(s) link." },
          400
        );
      }
      if (action === "add") {
        if (items.length >= CARD_LIMIT) {
          return json(
            { error: "limit", message: "This section already holds the most cards it can." },
            400
          );
        }
        items.push(card);
        label = card.title.ar || card.title.en;
      } else {
        const position = indexOf(cardId);
        if (position < 0) {
          return json({ error: "missing", message: "That card no longer exists." }, 404);
        }
        card.id = items[position].id;
        items[position] = card;
        label = card.title.ar || card.title.en;
      }
    } else if (action === "delete") {
      const position = indexOf(cardId);
      if (position < 0) return json({ error: "missing" }, 404);
      label = items[position].title.ar || items[position].title.en;
      items.splice(position, 1);
    } else if (action === "move") {
      const direction = String(data.direction || "");
      if (!["up", "down"].includes(direction)) return json({ error: "direction" }, 400);
      const position = indexOf(cardId);
      if (position < 0) return json({ error: "missing" }, 404);
      label = items[position].title.ar || items[position].title.en;
      const target = direction === "up" ? position - 1 : position + 1;
      if (target >= 0 && target < items.length) {
        [items[position], items[target]] = [items[target], items[position]];
      }
    } else {
      return json({ error: "action" }, 400);
    }

    await saveSite(env, settings);
    const titles = {
      add: ["بطاقة جديدة", "New card"],
      update: ["تعديل بطاقة", "Card updated"],
      delete: ["حذف بطاقة", "Card removed"],
      move: ["ترتيب البطاقات", "Cards reordered"],
    }[action];
    await notify(env, titles[0], titles[1], label, "card");
    return json({ ok: true, cards: settings.cards });
  }

  if (path === "/api/owner/ai") {
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    let keys = await loadKeys(env);

    if (data.clear) {
      await saveKeys(env, []);
      await notify(env, "إزالة مفاتيح الذكاء الاصطناعي", "AI keys removed", "", "settings");
      return json({ ok: true, configured: false, entries: [] });
    }

    if (data.remove) {
      const hint = clean(data.hint, 20);
      const name = clean(data.provider, 40);
      const before = keys.length;
      keys = keys.filter((item) => {
        if (!hint || !item.key.endsWith(hint.replace(/^…/, ""))) return true;
        return !!name && providerForKey(item.key, item.base, item.model).name !== name;
      });
      if (keys.length === before) return json({ error: "missing" }, 404);
      await saveKeys(env, keys);
      await notify(env, "إزالة مزوّد ذكاء اصطناعي", "AI provider removed", name, "settings");
      return json({ ok: true, configured: keys.length > 0, entries: keyEntries(keys) });
    }

    const key = clean(data.key, 400);
    if (!/^[A-Za-z0-9._:-]{8,400}$/.test(key)) {
      return json({ error: "key", message: "That does not look like an API key." }, 400);
    }
    const base = clean(data.base, 300);
    if (base) {
      try {
        const parsed = new URL(base);
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("scheme");
      } catch {
        return json(
          { error: "base", message: "The endpoint must be a full http(s) link." },
          400
        );
      }
    }
    const model = clean(data.model, 100);
    if (model && !/^[A-Za-z0-9._:/@+-]{1,100}$/.test(model)) {
      return json({ error: "model", message: "That model name is not valid." }, 400);
    }

    const provider = providerForKey(key, base, model);
    const remaining = keys.filter(
      (item) =>
        item.key !== key && providerForKey(item.key, item.base, item.model).name !== provider.name
    );
    if (remaining.length >= AI_KEYS_MAX) {
      return json(
        {
          error: "full",
          limit: AI_KEYS_MAX,
          message: "The key list is full: remove one provider first.",
          entries: keyEntries(keys),
        },
        409
      );
    }
    const problem = await verifyProvider(provider);
    if (problem) {
      return json(
        {
          error: "unverified",
          problem,
          message: "The provider did not accept that key.",
        },
        400
      );
    }
    const saved = [{ key, base, model, added: Math.floor(Date.now() / 1000) }, ...remaining];
    await saveKeys(env, saved);
    await notify(
      env,
      "مزوّد ذكاء اصطناعي جديد",
      "New AI provider",
      `${provider.name} · ${provider.model}`,
      "settings"
    );
    return json({
      ok: true,
      configured: true,
      verified: true,
      provider: provider.name,
      model: provider.model,
      hint: "…" + key.slice(-4),
      entries: keyEntries(saved),
    });
  }

  if (path === "/api/owner/chats") {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const chats = await loadChats(env);
      const wanted = url.searchParams.get("id") || "";
      if (wanted) {
        const chat = chats.find((item) => item.id === wanted);
        if (!chat) return json({ error: "missing" }, 404);
        return json({ conversation: chat });
      }
      return json({
        conversations: chats.map((chat) => ({
          id: chat.id,
          title: chat.title,
          updated: chat.updated,
          count: (chat.messages || []).length,
        })),
      });
    }
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "invalid" }, 400);
    let chats = await loadChats(env);
    const drop = clean(data.delete, 40);
    if (drop) {
      chats = chats.filter((chat) => chat.id !== drop);
      await saveChats(env, chats);
      return json({
        ok: true,
        conversations: chats.map((chat) => ({
          id: chat.id,
          title: chat.title,
          updated: chat.updated,
          count: (chat.messages || []).length,
        })),
      });
    }
    const messages = cleanChatMessages(data.messages);
    if (!messages.length) {
      return json({ error: "empty", message: "Nothing to save yet." }, 400);
    }
    let chatId = clean(data.id, 32);
    if (!/^[0-9a-f]{16}$/.test(chatId)) chatId = randomHex(8);
    let title = clean(data.title, CHAT_TITLE_MAX).replace(/\s+/g, " ");
    if (!title) {
      const first = messages.find((item) => item.role === "user");
      title = clean(first ? first.content : "", CHAT_TITLE_MAX).replace(/\s+/g, " ");
    }
    chats = chats.filter((chat) => chat.id !== chatId);
    chats.unshift({
      id: chatId,
      title,
      updated: Math.floor(Date.now() / 1000),
      messages,
    });
    await saveChats(env, chats);
    return json({
      ok: true,
      id: chatId,
      title,
      conversations: chats.map((chat) => ({
        id: chat.id,
        title: chat.title,
        updated: chat.updated,
        count: (chat.messages || []).length,
      })),
    });
  }

  if (path === "/api/owner/notifications") {
    if (request.method === "GET") {
      const store = await readStore(env, "activity", { items: [], lastSeen: 0 });
      const items = Array.isArray(store.items) ? store.items.slice(0, ACTIVITY_LIMIT) : [];
      const seen = Number(store.lastSeen) || 0;
      return json({
        items,
        unread: items.filter((item) => Number(item.ts || 0) > seen).length,
      });
    }
    const data = await request.json().catch(() => ({}));
    const store = await readStore(env, "activity", { items: [], lastSeen: 0 });
    let items = Array.isArray(store.items) ? store.items.slice(0, ACTIVITY_LIMIT) : [];
    if (data && data.clear) items = [];
    await writeStore(env, "activity", { items, lastSeen: Math.floor(Date.now() / 1000) });
    return json({ ok: true, unread: 0, items });
  }

  return json({ error: "Not found" }, 404);
}

async function chatRoute(request, env) {
  const owner = await signedIn(env, request);
  return handleChat(request, env, owner);
}

async function handleUpload(request, env) {
  if (!(await signedIn(env, request))) {
    return json({ error: "locked", message: "The owner session has ended." }, 401);
  }
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > UPLOAD_MAX_BYTES) {
    return json(
      { error: "too-large", message: `This file is larger than ${UPLOAD_MAX_MB} MB.` },
      413
    );
  }
  if (!request.body) {
    return json({ error: "empty", message: "This file is empty." }, 400);
  }
  const rawName = decodeURIComponent(request.headers.get("X-File-Name") || "file");
  const name =
    clean(rawName.split("/").pop().split("\\").pop().replace(/[\x00-\x1f\x7f]/g, ""), UPLOAD_NAME_MAX) ||
    "file";
  let contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(contentType)) contentType = "";
  const suffixMatch = /\.[a-z0-9]{1,12}$/i.exec(name);
  const suffix = suffixMatch ? suffixMatch[0].toLowerCase() : "";
  const id = randomHex(12);
  const type = contentType || guessType(suffix);
  const meta = { id, name, type, size: length, kind: uploadKind(type, suffix), suffix };
  // Stream the file straight into R2: a phone video can be much larger than the
  // worker's memory, so it is never held in one buffer. The stream is counted on
  // the way through, which also catches an empty file without a length header.
  let size = 0;
  const counted = request.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        size += chunk.byteLength;
        controller.enqueue(chunk);
      },
    })
  );
  await env.FILES.put(`${id}${suffix}`, counted, { httpMetadata: { contentType: type } });
  if (!size) {
    await env.FILES.delete(`${id}${suffix}`);
    return json({ error: "empty", message: "This file is empty." }, 400);
  }
  meta.size = size;
  await env.FILES.put(`${id}.json`, JSON.stringify(meta), {
    httpMetadata: { contentType: "application/json" },
  });
  return json({ id, name, type, size: meta.size, kind: meta.kind, url: `/uploads/${id}${suffix}` });
}

async function serveUpload(env, name) {
  if (!/^[0-9a-f]{24}(\.[a-z0-9]{1,12})?$/.test(name) || name.endsWith(".json")) {
    return json({ error: "Not found" }, 404);
  }
  const object = await env.FILES.get(name);
  if (!object) return json({ error: "Not found" }, 404);
  const metaObject = await env.FILES.get(`${name.split(".")[0]}.json`);
  let meta = {};
  if (metaObject) {
    try {
      meta = JSON.parse(await metaObject.text());
    } catch {
      meta = {};
    }
  }
  const type = object.httpMetadata?.contentType || meta.type || guessType("." + name.split(".").pop());
  const inline =
    (type.startsWith("image/") && type !== "image/svg+xml") ||
    type.startsWith("video/") ||
    type.startsWith("audio/") ||
    type === "application/pdf" ||
    type.startsWith("text/plain");
  const original = String(meta.name || name);
  const ascii = original.replace(/[^A-Za-z0-9._-]/g, "_") || "file";
  return new Response(object.body, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(original)}`,
      "Cache-Control": "private, max-age=86400",
    },
  });
}

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const BLOG_CSS = `
:root { color-scheme: light; --ink:#17253b; --muted:#5e6a7e; --paper:#f8f7f3; --white:#fff; --orange:#e8611f; --orange-ink:#bf4a17; --blue:#1d7898; --line:#e8e6df; }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink); font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Noto Sans Arabic", sans-serif; line-height:1.75; }
a { color: inherit; text-decoration: none; }
.wrap { width:min(760px, calc(100% - 36px)); margin-inline:auto; }
header { border-bottom:1px solid var(--line); }
.bar { display:flex; align-items:center; justify-content:space-between; gap:16px; min-height:70px; font-weight:800; }
.bar .brand span { color: var(--orange); }
.bar .crumbs { display:flex; gap:14px; font-size:.85rem; font-weight:700; color:var(--muted); }
.bar .crumbs a:hover { color: var(--orange-ink); }
.lead { margin: 0 0 8px; color: var(--muted); font-size: 1rem; }
.tag { display:inline-block; margin: 0 0 10px; color: var(--orange-ink); font-size:.78rem; font-weight:800; letter-spacing:.08em; text-transform:uppercase; }
.when { margin: 8px 0 0; color: var(--muted); font-size:.8rem; }
main { padding: 34px 0 70px; }
h1 { font-size: clamp(2rem, 5vw, 3rem); line-height:1.1; letter-spacing:-.05em; margin:0 0 10px; text-wrap:balance; }
.date { color:var(--muted); font-size:.85rem; margin: 0 0 24px; }
.hero { width:100%; border-radius:18px; margin: 0 0 26px; border:1px solid var(--line); }
article p { margin: 0 0 18px; font-size:1.05rem; }
article h2 { margin: 30px 0 12px; font-size:1.5rem; letter-spacing:-.03em; }
article h3 { margin: 24px 0 10px; font-size: 1.2rem; }
article ul { margin: 0 0 18px; padding-inline-start: 22px; }
.media { margin: 26px 0; }
.media img, .media video { width: 100%; border-radius: 14px; border: 1px solid var(--line); display: block; background: #000; }
.media figcaption { color: var(--muted); font-size: .85rem; margin-top: 8px; }
.media .file { margin: 0; font-size: .9rem; }
.list { display:grid; gap:16px; margin-top:26px; }
.post { display:block; padding:20px 22px; background:var(--white); border:1px solid var(--line); border-radius:18px; }
.post h2 { margin:0 0 6px; font-size:1.2rem; letter-spacing:-.02em; }
.post p { margin:0; color:var(--muted); font-size:.95rem; }
.empty { color:var(--muted); }
footer { border-top:1px solid var(--line); padding:22px 0; color:var(--muted); font-size:.85rem; }
.comments { margin-top: 46px; padding-top: 28px; border-top: 1px solid var(--line); }
.comments h2 { margin: 0 0 6px; font-size: 1.5rem; letter-spacing: -.03em; }
.comments-intro { margin: 0 0 20px; color: var(--muted); font-size: .92rem; }
.comment-list { display: grid; gap: 14px; }
.comment { padding: 16px 18px; background: var(--white); border: 1px solid var(--line); border-radius: 14px; }
.comment-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.comment-head strong { font-size: .95rem; }
.comment-head time { color: var(--muted); font-size: .78rem; }
.comment p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.comment-form { margin-top: 26px; display: grid; gap: 10px; }
.comment-form h3 { margin: 0; font-size: 1.1rem; }
.comment-form label { font-size: .88rem; font-weight: 700; }
.comment-form label span { color: var(--muted); font-weight: 500; }
.comment-form input, .comment-form textarea { width: 100%; padding: 11px 13px; border: 1px solid var(--line); border-radius: 12px; background: var(--white); color: var(--ink); font: inherit; }
.comment-form textarea { min-height: 120px; resize: vertical; }
.comment-form input:focus, .comment-form textarea:focus { outline: 2px solid var(--blue); outline-offset: 1px; }
.comment-form button { justify-self: start; padding: 11px 20px; border: 0; border-radius: 999px; background: var(--orange); color: #fff; font: inherit; font-weight: 800; cursor: pointer; }
.comment-form button:disabled { opacity: .6; cursor: progress; }
.comment-status { margin: 2px 0 0; font-size: .88rem; min-height: 1.2em; }
.comment-status.is-ok { color: #1a7f4b; }
.comment-status.is-error { color: #b3261e; }
.comment-form .hp { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); opacity: 0; }
`;

const COMMENT_STRINGS = {
  ar: {
    title: "التعليقات والآراء",
    intro: "شارك رأيك في هذه الحكاية. الاسم والبريد اختياريان، ويمكنك النشر مجهولًا. لا يظهر البريد الإلكتروني أبدًا.",
    formTitle: "أضف تعليقك",
    name: "الاسم",
    optional: "(اختياري)",
    email: "البريد الإلكتروني",
    emailHint: "(اختياري، لا يُنشر)",
    body: "التعليق",
    submit: "انشر التعليق",
    sending: "جارٍ الإرسال…",
    success: "نُشر تعليقك، شكرًا لك.",
    short: "اكتب تعليقًا من حرفين على الأقل.",
    long: "التعليق أطول من الحد المسموح (1200 حرف).",
    emailBad: "تحقق من صيغة البريد الإلكتروني.",
    rate: "وصلت إلى حد التعليقات الآن؛ حاول بعد قليل.",
    generic: "تعذّر نشر التعليق الآن. حاول مرة أخرى.",
    empty: "لا تعليقات بعد. كن أول من يشارك رأيه.",
    loadError: "تعذّر تحميل التعليقات الآن.",
    guest: "زائر",
    locale: "ar-DZ",
  },
  en: {
    title: "Comments & opinions",
    intro: "Share your thoughts on this story. Name and email are optional, and you can post anonymously. Your email is never shown.",
    formTitle: "Add your comment",
    name: "Name",
    optional: "(optional)",
    email: "Email",
    emailHint: "(optional, never published)",
    body: "Comment",
    submit: "Post comment",
    sending: "Posting…",
    success: "Your comment is published. Thank you.",
    short: "Write at least two characters.",
    long: "The comment is longer than the limit (1200 characters).",
    emailBad: "Check the email address format.",
    rate: "You have reached the comment limit for now; try again shortly.",
    generic: "The comment could not be posted. Please try again.",
    empty: "No comments yet. Be the first to share a view.",
    loadError: "The comments could not be loaded right now.",
    guest: "Guest",
    locale: "en-GB",
  },
};

function commentsBlock(slug, arabic) {
  const s = COMMENT_STRINGS[arabic ? "ar" : "en"];
  const messages = JSON.stringify(s).replace(/</g, "\\u003c");
  const script =
    "(function(){" +
    "var section=document.getElementById('comments');if(!section)return;" +
    "var slug=section.getAttribute('data-slug')||'';var M=" + messages + ";" +
    "var list=document.getElementById('commentList');var form=document.getElementById('commentForm');" +
    "var status=document.getElementById('commentStatus');var button=form.querySelector('button');" +
    "function when(ts){try{return new Date(ts*1000).toLocaleDateString(M.locale,{year:'numeric',month:'long',day:'numeric',timeZone:'Africa/Algiers'});}catch(e){return '';}}" +
    "function note(text,ok){status.textContent=text;status.className='comment-status '+(ok?'is-ok':'is-error');}" +
    "function render(items){list.textContent='';if(!items.length){var p=document.createElement('p');p.className='empty';p.textContent=M.empty;list.appendChild(p);return;}" +
    "items.forEach(function(c){var art=document.createElement('article');art.className='comment';var head=document.createElement('div');head.className='comment-head';var name=document.createElement('strong');name.textContent=c.name||M.guest;head.appendChild(name);" +
    "if(c.at){var time=document.createElement('time');time.dateTime=new Date(c.at*1000).toISOString();time.textContent=when(c.at);head.appendChild(time);}art.appendChild(head);" +
    "var body=document.createElement('p');body.textContent=c.body;art.appendChild(body);list.appendChild(art);});}" +
    "function load(){fetch('/api/comments?slug='+encodeURIComponent(slug),{headers:{Accept:'application/json'},cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).then(function(d){render(d&&Array.isArray(d.comments)?d.comments:[]);}).catch(function(){list.textContent='';var p=document.createElement('p');p.className='empty';p.textContent=M.loadError;list.appendChild(p);});}" +
    "form.addEventListener('submit',function(e){e.preventDefault();" +
    "var body=form.elements.body.value.trim();var email=form.elements.email.value.trim();" +
    "if(body.length<2){note(M.short,false);return;}if(body.length>1200){note(M.long,false);return;}" +
    "if(email&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email)){note(M.emailBad,false);return;}" +
    "note(M.sending,true);button.disabled=true;" +
    "fetch('/api/comments',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({slug:slug,name:form.elements.name.value.trim(),email:email,body:body,website:form.elements.website.value,lang:M.locale.indexOf('ar')===0?'ar':'en'})})" +
    ".then(function(r){return r.json().catch(function(){return {};}).then(function(d){return {ok:r.ok,d:d};});})" +
    ".then(function(res){button.disabled=false;if(!res.ok){var code=res.d&&res.d.error;note(code==='long'?M.long:code==='rate'?M.rate:code==='email'?M.emailBad:M.generic,false);return;}" +
    "form.elements.body.value='';note(M.success,true);load();" +
    "}).catch(function(){button.disabled=false;note(M.generic,false);});});load();})();";
  return (
    `<section class="comments" id="comments" data-slug="${escapeHtml(slug)}">` +
    `<h2>${escapeHtml(s.title)}</h2><p class="comments-intro">${escapeHtml(s.intro)}</p>` +
    `<div class="comment-list" id="commentList" aria-live="polite"><p class="empty">${escapeHtml(s.empty)}</p></div>` +
    `<form class="comment-form" id="commentForm" novalidate>` +
    `<h3>${escapeHtml(s.formTitle)}</h3>` +
    `<label for="commentName">${escapeHtml(s.name)} <span>${escapeHtml(s.optional)}</span></label>` +
    `<input id="commentName" name="name" maxlength="60" autocomplete="name">` +
    `<label for="commentEmail">${escapeHtml(s.email)} <span>${escapeHtml(s.emailHint)}</span></label>` +
    `<input id="commentEmail" name="email" type="email" maxlength="120" autocomplete="email">` +
    `<label for="commentBody">${escapeHtml(s.body)}</label>` +
    `<textarea id="commentBody" name="body" maxlength="1200" required></textarea>` +
    `<div class="hp" aria-hidden="true"><label>Website<input id="commentWebsite" name="website" tabindex="-1" autocomplete="off"></label></div>` +
    `<button type="submit">${escapeHtml(s.submit)}</button>` +
    `<p class="comment-status" id="commentStatus" role="status" aria-live="polite"></p>` +
    `</form><script>${script.replace(/<\//g, "<\\/")}</script></section>`
  );
}

function postDate(post, lang = "") {
  if (!post.created) return "";
  try {
    return new Date(post.created * 1000).toLocaleDateString(lang === "ar" ? "ar-DZ" : "en-GB", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "Africa/Algiers",
    });
  } catch {
    return "";
  }
}

function blogShell(title, inner, lang = "", options = {}) {
  const langAttr = lang === "ar" || lang === "en" ? ` lang="${lang}"` : "";
  const direction = lang === "ar" ? ' dir="rtl"' : "";
  const arabic = lang === "ar";
  const origin = String(options.origin || "").replace(/\/+$/, "");
  const canonical = origin ? origin + (options.path || "/blog") : "";
  const description = clean(options.description, 300) || (arabic
    ? "مدونة OrgaChaos: أفكار وأدلة وتجارب في الحرف اليدوية وصيانة الأجهزة والرياضة والكتب والتطبيقات."
    : "The OrgaChaos blog: ideas, guides and experiments about crafts, device repair, movement, books, apps and games.");
  const image = /^https?:\/\//i.test(options.image || "")
    ? options.image
    : origin + (options.image || "/brand/orgachaos-logo.webp");
  const metaTitle = `${title} — OrgaChaos`;
  const home = arabic ? "الرئيسية" : "Home";
  const blog = arabic ? "المدونة" : "Blog";
  const meta = [
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta name="theme-color" content="#f8f7f3">',
    `<title>${escapeHtml(metaTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta name="robots" content="${options.noindex ? "noindex, follow" : "index, follow, max-image-preview:large"}">`,
    '<link rel="icon" href="/brand/orgachaos-mark.svg" type="image/svg+xml">',
    canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : "",
    `<meta property="og:type" content="${options.type === "article" ? "article" : "website"}">`,
    '<meta property="og:site_name" content="OrgaChaos">',
    `<meta property="og:title" content="${escapeHtml(metaTitle)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : "",
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta property="og:locale" content="${arabic ? "ar_AR" : "en_US"}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(metaTitle)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    `<meta name="twitter:image" content="${escapeHtml(image)}">`,
    options.published ? `<meta property="article:published_time" content="${escapeHtml(options.published)}">` : "",
  ].filter(Boolean).join("");
  const schema = options.schema
    ? `<script type="application/ld+json">${JSON.stringify(options.schema).replace(/</g, "\\u003c")}</script>`
    : "";
  return (
    `<!DOCTYPE html><html${langAttr}${direction}><head>${meta}${schema}<style>${BLOG_CSS}</style></head><body>` +
    `<header><div class="wrap bar"><a class="brand" href="/">Orga<span>Chaos</span></a>` +
    `<nav class="crumbs"><a href="/">${home}</a><a href="/blog">${blog}</a></nav></div></header>` +
    `<main class="wrap">${inner}${options.commentSlug ? commentsBlock(options.commentSlug, arabic) : ""}</main>` +
    `<footer><div class="wrap">OrgaChaos · Organized Chaos</div></footer></body></html>`
  );
}

function mediaFigure(item) {
  const url = escapeHtml(item.url);
  const caption = item.caption ? `<figcaption>${escapeHtml(item.caption)}</figcaption>` : "";
  let inner;
  if (item.type === "video") {
    inner = /^\/uploads\//i.test(item.url)
      ? `<video controls preload="metadata" playsinline src="${url}"></video>`
      : `<p class="file"><a href="${url}" target="_blank" rel="noopener">▶ ${url}</a></p>`;
  } else {
    inner = `<img src="${url}" alt="${escapeHtml(item.caption || "")}" loading="lazy">`;
  }
  return `<figure class="media">${inner}${caption}</figure>`;
}

function articleBodyHtml(body, media) {
  const blocks = Array.isArray(media) ? media : [];
  const pick = (where) => blocks.filter((item) => item.position === where).map(mediaFigure).join("\n");
  const lines = String(body || "").split(/\r?\n/);
  const content = lines.filter((line) => line.trim());
  const middleAt = Math.ceil(content.length / 2);
  const out = [];
  let inList = false;
  let index = 0;
  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeList();
      continue;
    }
    index += 1;
    if (line.startsWith("#")) {
      closeList();
      const depth = line.length - line.replace(/^#+/, "").length;
      const text = escapeHtml(line.slice(depth).trim());
      out.push(depth <= 2 ? `<h2>${text}</h2>` : `<h3>${text}</h3>`);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${escapeHtml(line.slice(2).trim())}</li>`);
    } else {
      closeList();
      out.push(`<p>${escapeHtml(line)}</p>`);
    }
    // "middle" lands between the paragraphs, at the halfway line.
    if (index === middleAt) {
      closeList();
      const middle = pick("middle");
      if (middle) out.push(middle);
    }
  }
  closeList();
  const start = pick("start");
  const end = pick("end");
  return [start, out.join("\n"), end].filter(Boolean).join("\n");
}

/* ---------------------------------------------------------------- routing */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      await ensureSchema(env);

      // Read-only owner routes answer before the writing router, which owns
      // the rest of /api/owner/*.
      if (path === "/api/owner/status" && request.method === "GET") {
        const record = await loadOwner(env);
        const signed = await signedIn(env, request);
        const payload = { configured: !!record, signedIn: signed, email: "" };
        if (!record) payload.email = OWNER_EMAIL;
        else if (signed) payload.email = record.email;
        return json(payload);
      }

      if (path === "/api/owner/ai" && request.method === "GET") {
        if (!(await signedIn(env, request))) return json({ error: "locked" }, 401);
        const keys = await loadKeys(env);
        const first = keys[0] ? providerForKey(keys[0].key, keys[0].base, keys[0].model) : null;
        const payload = { configured: !!first, entries: keyEntries(keys) };
        if (first) {
          payload.provider = first.name;
          payload.model = first.model;
          payload.hint = "…" + first.key.slice(-4);
        }
        return json(payload);
      }

      if (path === "/api/owner/chats" && request.method === "GET") {
        return await handleOwner(request, env, path);
      }

      if (path === "/api/owner/notifications" && request.method === "GET") {
        return await handleOwner(request, env, path);
      }

      if (path.startsWith("/api/owner/")) {
        return await handleOwner(request, env, path);
      }

      if (path === "/api/site" && request.method === "GET") {
        return json(await loadSite(env));
      }

      if (path === "/api/comments" && (request.method === "GET" || request.method === "POST")) {
        return await commentRoutes(request, env, url);
      }

      if (path === "/api/health" && request.method === "GET") {
        const keys = await loadKeys(env);
        const chain = providerChain(keys);
        return json({
          connected: true,
          mode: chain[0].name,
          model: chain[0].model,
          providers: chain.map((provider) => provider.name),
          configured: keyEntries(keys).map((entry) => entry.provider),
          search: searchConfigured(env),
        });
      }

      if (path === "/sitemap.xml" && request.method === "GET") {
        const site = await loadSite(env);
        const origin = url.origin;
        const entry = (loc, lastmod, changefreq, priority) =>
          `<url><loc>${escapeHtml(loc)}</loc>` +
          (lastmod ? `<lastmod>${lastmod}</lastmod>` : "") +
          `<changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
        const posts = site.articles
          .map((post) =>
            entry(
              `${origin}/blog/${encodeURIComponent(post.slug)}`,
              post.created ? new Date(post.created * 1000).toISOString().slice(0, 10) : "",
              "monthly",
              "0.7"
            )
          )
          .join("");
        const xml =
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          entry(`${origin}/`, "", "weekly", "1.0") +
          entry(`${origin}/blog`, "", "weekly", "0.8") +
          posts +
          "</urlset>";
        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (path === "/favicon.ico") {
        return new Response(null, { status: 301, headers: { Location: "/brand/orgachaos-mark.svg" } });
      }

      if (path === "/api/upload" && request.method === "POST") {
        return await handleUpload(request, env);
      }

      if (path === "/api/chat" && request.method === "POST") {
        return await chatRoute(request, env);
      }

      if (path.startsWith("/api/")) {
        return json({ error: "Not found" }, 404);
      }

      if (path.startsWith("/uploads/")) {
        return await serveUpload(env, decodeURIComponent(path.slice("/uploads/".length)));
      }

      const owner = await signedIn(env, request);

      // One canonical address for the home page: the extensionless root.
      if (path === "/index.html") {
        return new Response(null, { status: 301, headers: { Location: "/" + url.search } });
      }

      if (path === "/") {
        return html(indexHtml);
      }

      if (path === "/login.html" || path === "/login") {
        const record = await loadOwner(env);
        const state = {
          configured: !!record,
          signedIn: owner,
          email: record ? "" : OWNER_EMAIL,
        };
        const injected = loginHtml.replace(
          "</head>",
          `<script>window.OWNER_STATE=${JSON.stringify(state)};</script></head>`
        );
        return html(injected);
      }

      if (path === "/owner.html" || path === "/owner") {
        return html(ownerHtml);
      }

      if (path === "/agent.js") {
        // Every visitor gets the same read-only assistant; the server still
        // decides ownership for every request it sends.
        return env.ASSETS.fetch(new Request(new URL("/agent.js", url), request));
      }

      if (path === "/blog" || path === "/blog/") {
        const posts = (await loadSite(env)).articles;
        const lang = posts.length && posts.every((post) => post.lang === "ar") ? "ar" : "";
        const arabic = lang === "ar";
        const items = posts
          .map((post) => {
            const when = postDate(post, lang);
            const iso = post.created ? new Date(post.created * 1000).toISOString().slice(0, 10) : "";
            return (
              `<a class="post" href="/blog/${encodeURIComponent(post.slug)}"` +
              (post.lang === "ar" ? ' lang="ar" dir="rtl"' : "") +
              `>` +
              `<h2>${escapeHtml(post.title)}</h2>` +
              `<p>${escapeHtml(post.body.replace(/\s+/g, " ").slice(0, 180))}…</p>` +
              (when ? `<p class="when"><time datetime="${iso}">${escapeHtml(when)}</time></p>` : "") +
              `</a>`
            );
          })
          .join("");
        const empty = arabic
          ? "لم يُنشر أي مقال بعد. عُد قريبًا."
          : "No articles have been published yet. Check back soon.";
        return html(
          blogShell(
            arabic ? "المدونة" : "Blog",
            `<h1>${arabic ? "المدونة" : "Blog"}</h1>` +
              `<p class="lead">${arabic
                ? "أفكار وأدلة وتجارب في الحرف والصيانة والحركة والكتب والتطبيقات."
                : "Ideas, guides and experiments about crafts, repairs, movement, books, apps and games."}</p>` +
              `<div class="list">${items || `<p class="empty">${empty}</p>`}</div>`,
            lang,
            { origin: url.origin, path: "/blog" }
          )
        );
      }

      if (path.startsWith("/blog/")) {
        const slug = decodeURIComponent(path.slice("/blog/".length));
        const post = (await loadSite(env)).articles.find((item) => item.slug === slug);
        if (!post) {
          return html(
            blogShell("Not found", "<h1>Not found.</h1>", "", { origin: url.origin, path: path, noindex: true }),
            404
          );
        }
        const origin = url.origin;
        const iso = post.created ? new Date(post.created * 1000).toISOString() : "";
        const when = postDate(post, post.lang);
        const description = post.body.replace(/\s+/g, " ").trim().slice(0, 200);
        const tagText = post.tag ? post.tag[post.lang] || post.tag.en || post.tag.ar : "";
        const hero = post.image
          ? `<img class="hero" src="${escapeHtml(post.image)}" alt="${escapeHtml(post.title)}" loading="eager" decoding="async">`
          : "";
        const schema = {
          "@context": "https://schema.org",
          "@type": "BlogPosting",
          headline: post.title,
          description,
          inLanguage: post.lang || undefined,
          image: /^https?:\/\//i.test(post.image || "")
            ? post.image
            : origin + (post.image || "/brand/orgachaos-logo.webp"),
          datePublished: iso || undefined,
          dateModified: iso || undefined,
          mainEntityOfPage: `${origin}/blog/${encodeURIComponent(post.slug)}`,
          publisher: {
            "@type": "Organization",
            name: "OrgaChaos",
            logo: { "@type": "ImageObject", url: `${origin}/brand/orgachaos-logo.webp` },
          },
        };
        return html(
          blogShell(
            post.title,
            `${hero}<h1 dir="auto">${escapeHtml(post.title)}</h1>` +
              (tagText ? `<p class="tag">${escapeHtml(tagText)}</p>` : "") +
              (when ? `<p class="date"><time datetime="${iso}">${escapeHtml(when)}</time></p>` : "") +
              `<article>${articleBodyHtml(post.body, post.media)}</article>`,
            post.lang,
            {
              origin,
              path: `/blog/${encodeURIComponent(post.slug)}`,
              description,
              image: post.image || "",
              published: iso,
              type: "article",
              schema,
              commentSlug: post.slug,
            }
          )
        );
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      console.log("request failed:", path, error && error.stack ? error.stack : error);
      if (path.startsWith("/api/")) {
        return json({ error: "server", message: "Something went wrong. Please try again." }, 500);
      }
      return new Response("Something went wrong.", { status: 500 });
    }
  },
};
