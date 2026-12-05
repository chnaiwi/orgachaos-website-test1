/* OrgaBot — floating robot assistant. Always available: the input is never
   disabled, and a keyless public endpoint answers when the site server is out. */
(function () {
  "use strict";

  var MAX_HISTORY = 20;
  var MAX_FILES = 4;
  var MAX_FILE_BYTES = 25 * 1024 * 1024;
  var DIRECT_ENDPOINT = "// blocked by server: agent.js";
  var DIRECT_MODEL = "openai";

  /* The page decides who the owner is (cookie, sign-in token, this tab's
     memory) and hands the token over once. Inside the preview frame the session
     cookie is never sent, so this header is the only proof of ownership.
     Forward it with every request that can act on the site. */
  function ownerToken() {
    return typeof window.OrgaOwnerToken === "string" ? window.OrgaOwnerToken : "";
  }

  function ownerHeaders(headers) {
    var token = ownerToken();
    if (token) headers["X-Owner-Token"] = token;
    return headers;
  }

  var FALLBACK_STRINGS = {
    en: {
      title: "OrgaBot",
      close: "Close assistant",
      open: "Ask OrgaBot, the AI assistant",
      connecting: "Connecting…",
      online: "Online",
      greeting: "Hey, I'm OrgaBot — the little robot around here. Ask me anything.",
      placeholder: "Ask anything…",
      send: "Send message",
      attach: "Attach a file",
      removeFile: "Remove file",
      uploading: "Uploading…",
      uploadFailed: "That file could not be uploaded. Try again.",
      fileTooLarge: "Each file must be 25 MB or smaller.",
      tooManyFiles: "You can attach up to 4 files per message.",
      uploadTooMany: "Too many uploads just now. Wait a few minutes.",
      attachPrompt: "Here are the files I attached.",
      foot: "AI answers can be wrong — check anything important.",
      sources: "Sources",
      typing: "OrgaBot is typing",
      preparing: "Uploading the attachments…",
      copy: "Copy",
      copied: "Copied",
      share: "Share",
      chips: ["What is OrgaChaos?", "Give me a video idea", "Summarize today's tech news"],
      "agent.busy.queueing": "Working on it — {s}s so far. No need to resend.",
      "agent.busy.wait": "The service is briefly busy — retrying automatically in {s}s. You don't need to resend.",
      "agent.busy.failed": "The assistant is busy right now. Please try again in about a minute.",
      "agent.error.timeout": "This is taking longer than the chat can wait. The work may still finish on the site — check the videos or blog section, or ask again.",
      "agent.history": "Previous chats",
      "agent.newChat": "New chat",
      "agent.historyEmpty": "No saved conversations yet.",
      "agent.deleteChat": "Delete this conversation",
      "agent.untitled": "Untitled chat",
      network: "I couldn't reach the assistant. Check your connection and try again."
    },
    ar: {
      title: "OrgaBot",
      close: "إغلاق المساعد",
      open: "اسأل OrgaBot، مساعد الذكاء الاصطناعي",
      connecting: "جارٍ الاتصال…",
      online: "متصل",
      greeting: "أهلًا، أنا OrgaBot — الروبوت الصغير هنا. اسألني عن أي شيء.",
      placeholder: "اسأل عن أي شيء…",
      send: "إرسال الرسالة",
      attach: "إرفاق ملف",
      removeFile: "إزالة الملف",
      uploading: "جارٍ الرفع…",
      uploadFailed: "تعذّر رفع هذا الملف. حاول مرة أخرى.",
      fileTooLarge: "حجم كل ملف يجب أن يكون 25 ميغابايت أو أقل.",
      tooManyFiles: "يمكنك إرفاق 4 ملفات كحد أقصى في الرسالة الواحدة.",
      uploadTooMany: "عدد الرفع كبير الآن. انتظر بضع دقائق.",
      attachPrompt: "هذه هي الملفات التي أرفقتها.",
      foot: "قد تكون إجابات الذكاء الاصطناعي خاطئة — تحقق من كل ما هو مهم.",
      sources: "المصادر",
      typing: "OrgaBot يكتب",
      preparing: "جارٍ رفع المرفقات…",
      copy: "نسخ",
      copied: "تم النسخ",
      share: "مشاركة",
      chips: ["ما هو OrgaChaos؟", "أعطني فكرة فيديو", "لخّص أخبار التقنية اليوم"],
      "agent.busy.queueing": "أعمل على رسالتك… ({s} ثانية حتى الآن). لا حاجة لإرسالها مرة أخرى.",
      "agent.busy.wait": "الخدمة مشغولة لحظيًا — سأعيد المحاولة تلقائيًا بعد {s} ثانية. لا حاجة لإرسال رسالتك مرة أخرى.",
      "agent.busy.failed": "المساعد مشغول الآن. أعد المحاولة بعد دقيقة تقريبًا.",
      "agent.error.timeout": "استغرق الطلب وقتًا أطول مما تنتظره المحادثة. قد يكتمل العمل على الموقع — تحقق من قسم الفيديوهات أو المدونة، أو أعد الطلب.",
      "agent.history": "المحادثات السابقة",
      "agent.newChat": "محادثة جديدة",
      "agent.historyEmpty": "لا توجد محادثات محفوظة بعد.",
      "agent.deleteChat": "حذف هذه المحادثة",
      "agent.untitled": "محادثة بلا عنوان",
      network: "تعذّر الوصول إلى المساعد. تحقق من اتصالك وحاول مرة أخرى."
    }
  };

  var DIRECT_PROMPTS = {
    en: "You are OrgaBot, the sharp friendly robot assistant on the OrgaChaos website. You are a general-purpose expert: explain clearly, write and edit, translate Arabic and English, solve math and code problems step by step, plan, brainstorm and advise. Lead with the answer, match the depth to the question, use the conversation above for follow-ups, use short plain-text lists and a code block only for code. Never invent facts, links, statistics or sources. This offline fallback cannot make files, pictures or videos: say so in one sentence and offer a ready-to-paste prompt instead; on the site itself the signed-in owner can ask OrgaBot to make them. Refuse harmful requests briefly and offer a safe alternative. Reply in the language the user writes in.",
    ar: "أنت OrgaBot، الروبوت المساعد الذكي والودود على موقع OrgaChaos. أنت خبير عام: اشرح بوضوح، اكتب وحرّر، ترجم بين العربية والإنجليزية، حل مسائل الرياضيات والبرمجة خطوة بخطوة، خطّط، اقترح أفكارًا، وقدّم نصائح عملية. ابدأ بالإجابة نفسها، واجعل العمق بحسب السؤال، واستفد من المحادثة السابقة في الأسئلة التابعة، واستخدم قوائم نصية قصيرة وكتلة كود عند البرمجة فقط. لا تخترع حقائق أو روابط أو إحصاءات أو مصادر. لا يمكنك إنشاء الصور أو رسمها أو إرسالها: قل ذلك في جملة واحدة واعرض وصفًا حيًا أو وصفًا جاهزًا للصق في أداة صور. ارفض الطلبات الضارة بإيجاز واقترح بديلًا آمنًا. أجب بلغة المستخدم."
  };

  function currentLang() {
    return window.OrgaI18n && window.OrgaI18n.lang === "ar" ? "ar" : "en";
  }

  function t(key) {
    if (window.OrgaI18n) {
      var value = window.OrgaI18n.t(key);
      if (value !== null) return value;
    }
    var table = FALLBACK_STRINGS[currentLang()];
    return table[key];
  }

  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (match, name) {
      return values[name] === undefined ? match : values[name];
    });
  }

  function chips() {
    if (window.OrgaI18n) {
      // Visitors never see the owner's creation prompts ("give me a video
      // idea"): their shortcuts stay inside site content and general facts.
      var keys = visitorMode
        ? ["agent.visitorChip1", "agent.visitorChip2", "agent.visitorChip3"]
        : ["agent.chip1", "agent.chip2", "agent.chip3"];
      var values = keys.map(function (key) { return window.OrgaI18n.t(key); });
      if (values.every(function (value) { return value !== null; })) return values;
    }
    return FALLBACK_STRINGS[currentLang()].chips;
  }

  function greetingText() {
    var key = visitorMode ? "agent.visitorGreeting" : "agent.greeting";
    return t(key) || t("agent.greeting");
  }

  var BOT_SVG =
    '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
    '<circle class="oc-antenna-dot" cx="16" cy="4.5" r="2.4"/>' +
    '<path d="M16 6.9v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '<rect x="5" y="10" width="22" height="16" rx="6" stroke="currentColor" stroke-width="1.9"/>' +
    '<circle cx="12" cy="17" r="1.8" fill="currentColor"/>' +
    '<circle cx="20" cy="17" r="1.8" fill="currentColor"/>' +
    '<path d="M12.6 21.4h6.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
    '<path d="M2.6 16v4M29.4 16v4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    "</svg>";

  var root = document.createElement("div");
  root.className = "oc-agent";
  root.innerHTML =
    '<div class="oc-agent-panel" id="ocAgentPanel" role="dialog" aria-modal="false" aria-labelledby="ocAgentTitle">' +
    '  <div class="oc-agent-head">' +
    '    <span class="oc-agent-avatar">' + BOT_SVG + "</span>" +
    '    <span class="oc-agent-titles">' +
    '      <span class="oc-agent-title" id="ocAgentTitle">OrgaBot</span>' +
    '      <span class="oc-agent-status" id="ocAgentStatus" data-state="connecting">Connecting…</span>' +
    "    </span>" +
    '    <button type="button" class="oc-agent-history" id="ocAgentHistory" aria-expanded="false" aria-controls="ocAgentDrawer" aria-label="Previous chats" title="Previous chats">' +
    '      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 12a8.8 8.8 0 1 0 2.6-6.3"/><path d="M3 4.2V9h4.8"/><path d="M12 7.6V12l3.2 1.9"/></svg>' +
    "    </button>" +
    '    <button type="button" class="oc-agent-close" id="ocAgentClose" aria-label="Close assistant">' +
    '      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
    "    </button>" +
    "  </div>" +
    '  <div class="oc-agent-drawer" id="ocAgentDrawer" hidden>' +
    '    <div class="oc-agent-drawer-head">' +
    '      <strong id="ocAgentDrawerTitle">Previous chats</strong>' +
    '      <button type="button" class="oc-agent-new" id="ocAgentNew">New chat</button>' +
    "    </div>" +
    '    <div class="oc-agent-drawer-list" id="ocAgentDrawerList"></div>' +
    "  </div>" +
    '  <div class="oc-agent-log" id="ocAgentLog" role="log" aria-live="polite" aria-relevant="additions text"></div>' +
    '  <form class="oc-agent-form" id="ocAgentForm">' +
    '    <div class="oc-agent-files" id="ocAgentFiles" hidden></div>' +
    '    <div class="oc-agent-input-row">' +
    '      <button type="button" class="oc-agent-attach" id="ocAgentAttach" aria-label="Attach a file" title="Attach a file">' +
    '        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 11.6l-8 8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.8 1.8 0 0 1-2.5-2.5l7.6-7.6"/></svg>' +
    "      </button>" +
    '      <textarea class="oc-agent-input" id="ocAgentInput" rows="1" placeholder="Ask anything…" aria-label="Message OrgaBot" autocomplete="off"></textarea>' +
    '      <button type="submit" class="oc-agent-send" id="ocAgentSend" aria-label="Send message">' +
    '        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l16-8-6 8 6 8-16-8Z"/></svg>' +
    "      </button>" +
    "    </div>" +
    '    <input type="file" id="ocAgentFile" class="oc-agent-file" multiple hidden>' +
    '    <p class="oc-agent-foot" id="ocAgentFoot">AI answers can be wrong — check anything important.</p>' +
    "  </form>" +
    "</div>" +
    '<button type="button" class="oc-agent-btn" id="ocAgentBtn" aria-expanded="false" aria-controls="ocAgentPanel" aria-label="Ask OrgaBot, the AI assistant" title="Ask OrgaBot">' +
    BOT_SVG +
    "</button>";

  document.body.appendChild(root);

  var panel = root.querySelector("#ocAgentPanel");
  var log = root.querySelector("#ocAgentLog");
  var form = root.querySelector("#ocAgentForm");
  var input = root.querySelector("#ocAgentInput");
  var sendBtn = root.querySelector("#ocAgentSend");
  var toggleBtn = root.querySelector("#ocAgentBtn");
  var closeBtn = root.querySelector("#ocAgentClose");
  var statusEl = root.querySelector("#ocAgentStatus");
  var footEl = root.querySelector("#ocAgentFoot");
  var attachBtn = root.querySelector("#ocAgentAttach");
  var fileInput = root.querySelector("#ocAgentFile");
  var filesTray = root.querySelector("#ocAgentFiles");
  var historyBtn = root.querySelector("#ocAgentHistory");
  var drawer = root.querySelector("#ocAgentDrawer");
  var drawerTitle = root.querySelector("#ocAgentDrawerTitle");
  var drawerList = root.querySelector("#ocAgentDrawerList");
  var newChatBtn = root.querySelector("#ocAgentNew");

  var MAX_TURNS = 60; // what the server keeps per conversation
  var turns = [];
  var chatId = "";
  var chats = [];
  var busy = false;
  var greeted = false;
  var greetingBubble = null;
  var chipsWrap = null;
  var statusKey = "agent.status.connecting";
  var pendingFiles = [];
  // Visitors get the same assistant read-only: no file upload (owner-only on
  // the server), no saved conversation drawer, and a note saying so. The
  // server still decides ownership for every action it receives.
  var visitorMode = true;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fileKindOf(file) {
    var type = (file && file.type) || "";
    if (type.indexOf("image/") === 0) return "image";
    if (type.indexOf("video/") === 0) return "video";
    if (type.indexOf("audio/") === 0) return "audio";
    return "file";
  }

  function humanSize(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + " B";
    if (value < 1024 * 1024) return Math.max(1, Math.round(value / 1024)) + " KB";
    return (value / (1024 * 1024)).toFixed(1) + " MB";
  }

  function fileNote(text) {
    addMessage("bot", text, { error: true });
  }

  function renderPending() {
    filesTray.innerHTML = "";
    filesTray.hidden = !pendingFiles.length;
    pendingFiles.forEach(function (entry, index) {
      var chip = document.createElement("div");
      chip.className = "oc-file-chip" + (entry.status === "error" ? " is-error" : "");
      if (entry.kind === "image" && entry.preview) {
        var thumb = document.createElement("img");
        thumb.src = entry.preview;
        thumb.alt = "";
        chip.appendChild(thumb);
      }
      var label = document.createElement("span");
      label.className = "oc-file-name";
      label.textContent = entry.file.name || "file";
      var state = document.createElement("span");
      state.className = "oc-file-state";
      state.textContent = entry.status === "uploading"
        ? String(t("agent.uploading"))
        : humanSize(entry.file.size);
      label.appendChild(state);
      chip.appendChild(label);
      var remove = document.createElement("button");
      remove.type = "button";
      remove.className = "oc-file-remove";
      remove.textContent = "\u00d7";
      remove.title = String(t("agent.removeFile"));
      remove.setAttribute("aria-label", String(t("agent.removeFile")));
      remove.addEventListener("click", function () {
        if (entry.preview) URL.revokeObjectURL(entry.preview);
        pendingFiles.splice(index, 1);
        renderPending();
        input.focus();
      });
      chip.appendChild(remove);
      filesTray.appendChild(chip);
    });
  }

  function addFiles(list) {
    var files = Array.prototype.slice.call(list || []);
    for (var index = 0; index < files.length; index += 1) {
      var file = files[index];
      if (pendingFiles.length >= MAX_FILES) {
        fileNote(String(t("agent.tooManyFiles")));
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        fileNote(String(t("agent.fileTooLarge")));
        continue;
      }
      var kind = fileKindOf(file);
      pendingFiles.push({
        file: file,
        kind: kind,
        status: "idle",
        meta: null,
        preview: kind === "image" ? URL.createObjectURL(file) : ""
      });
    }
    renderPending();
    if (pendingFiles.length) input.focus();
  }

  function clearPending() {
    pendingFiles.forEach(function (entry) {
      if (entry.preview) URL.revokeObjectURL(entry.preview);
    });
    pendingFiles = [];
    renderPending();
  }

  function uploadFailure(status, code) {
    var error = new Error("upload");
    if (status === 413 || code === "too-large") error.code = t("agent.fileTooLarge");
    else if (status === 429 || status === 507 || code === "too-many" || code === "full") {
      error.code = t("agent.uploadTooMany");
    } else {
      error.code = t("agent.uploadFailed");
    }
    return error;
  }

  /* One request per file, raw body, name in X-File-Name: the server stores it
     and answers with an id the chat request refers to. */
  function postFile(file, fileName) {
    return fetch("/api/upload", {
      method: "POST",
      headers: ownerHeaders({
        "Content-Type": file.type || "application/octet-stream",
        "X-File-Name": encodeURIComponent(fileName || file.name || "file")
      }),
      body: file
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (response.ok && data.id) return data;
        throw uploadFailure(response.status, data.error);
      });
    });
  }

  function uploadOne(entry) {
    if (entry.meta) return Promise.resolve(entry.meta);
    entry.status = "uploading";
    renderPending();
    return postFile(entry.file, entry.file.name || "file")
      .then(function (data) {
        entry.status = "done";
        entry.meta = data;
        renderPending();
        return data;
      })
      .catch(function (error) {
        entry.status = "error";
        renderPending();
        throw error.code ? error : uploadFailure(0, "");
      });
  }

  var VISION_MAX_SIDE = 1024;

  /* Pictures are shrunk in the browser before they go up, so the model gets a
     small JPEG it can actually read and the request stays quick. */
  function frameToFile(source, width, height, draw) {
    if (!width || !height) return Promise.resolve(null);
    var scale = Math.min(1, VISION_MAX_SIDE / Math.max(width, height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var context = canvas.getContext("2d");
    if (!context) return Promise.resolve(null);
    try {
      draw(context, canvas);
    } catch (error) {
      return Promise.resolve(null);
    }
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        resolve(blob ? new File([blob], "frame.jpg", { type: "image/jpeg" }) : null);
      }, "image/jpeg", 0.82);
    });
  }

  /* A JPEG of an image, or one frame of a video, for the assistant to look at. */
  function visionFrame(entry) {
    if (entry.kind === "image") {
      return new Promise(function (resolve) {
        var image = new Image();
        var objectUrl = URL.createObjectURL(entry.file);
        image.onload = function () {
          frameToFile(image, image.naturalWidth, image.naturalHeight, function (context, canvas) {
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
          }).then(function (file) {
            URL.revokeObjectURL(objectUrl);
            resolve(file);
          }, function () {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
          });
        };
        image.onerror = function () { URL.revokeObjectURL(objectUrl); resolve(null); };
        image.src = objectUrl;
      });
    }
    if (entry.kind !== "video") return Promise.resolve(null);
    return new Promise(function (resolve) {
      var video = document.createElement("video");
      var objectUrl = URL.createObjectURL(entry.file);
      var settled = false;
      var finish = function (file) {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.onloadeddata = function () {
        var target = video.duration && isFinite(video.duration) ? Math.min(1, video.duration / 3) : 0;
        try { video.currentTime = target; } catch (error) { finish(null); }
      };
      video.onseeked = function () {
        frameToFile(video, video.videoWidth, video.videoHeight, function (context, canvas) {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
        }).then(finish, function () { finish(null); });
      };
      video.onerror = function () { finish(null); };
      setTimeout(function () { finish(null); }, 8000);
      video.src = objectUrl;
    });
  }

  var FILE_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/>' +
    '<path d="M14 3v5h5"/></svg>';

  function attachmentNode(item) {
    if (item.kind === "image" && item.url) {
      var frame = document.createElement("a");
      frame.className = "oc-attach-image";
      frame.href = item.url;
      frame.target = "_blank";
      frame.rel = "noopener noreferrer";
      var picture = document.createElement("img");
      picture.src = item.url;
      picture.alt = item.name || "";
      picture.loading = "lazy";
      frame.appendChild(picture);
      return frame;
    }
    if (item.kind === "video" && item.url) {
      var video = document.createElement("video");
      video.className = "oc-attach-video";
      video.src = item.url;
      video.controls = true;
      video.preload = "metadata";
      return video;
    }
    var card = document.createElement(item.url ? "a" : "span");
    card.className = "oc-attach-file";
    if (item.url) {
      card.href = item.url;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
      card.setAttribute("download", item.name || "");
    }
    var icon = document.createElement("span");
    icon.className = "oc-attach-icon";
    icon.innerHTML = FILE_SVG;
    var label = document.createElement("span");
    label.className = "oc-attach-label";
    var name = document.createElement("b");
    name.textContent = item.name || "file";
    var details = document.createElement("small");
    details.textContent = [item.type, item.size ? humanSize(item.size) : ""]
      .filter(Boolean).join(" · ") || humanSize(item.size);
    label.appendChild(name);
    label.appendChild(details);
    card.appendChild(icon);
    card.appendChild(label);
    return card;
  }

  function formatText(text) {
    return escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\n/g, "<br>");
  }

  function scrollToEnd() {
    log.scrollTop = log.scrollHeight;
  }

  function fallbackCopy(text, done) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); } catch (error) { /* nothing else to try */ }
    area.remove();
    done();
  }

  function copyText(text, button) {
    var done = function () {
      var label = button.textContent;
      button.textContent = String(t("agent.copied"));
      button.classList.add("is-done");
      setTimeout(function () {
        button.textContent = label;
        button.classList.remove("is-done");
      }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
      return;
    }
    fallbackCopy(text, done);
  }

  function shareText(text, button) {
    if (navigator.share) {
      navigator.share({ title: String(t("agent.title")), text: text })
        .catch(function () { /* the visitor closed the share sheet */ });
      return;
    }
    copyText(text, button);
  }

  function addMessage(role, text, options) {
    options = options || {};
    var row = document.createElement("div");
    row.className = "oc-msg " + (role === "user" ? "oc-msg-user" : "oc-msg-bot");
    var bubble = document.createElement("div");
    bubble.className = "oc-msg-bubble" + (options.error ? " is-error" : "");
    bubble.innerHTML = formatText(text);

    if (options.files && options.files.length) {
      var gallery = document.createElement("div");
      gallery.className = "oc-msg-files";
      options.files.forEach(function (item) {
        gallery.appendChild(attachmentNode(item));
      });
      bubble.appendChild(gallery);
    }

    if (options.sources && options.sources.length) {
      var list = document.createElement("ul");
      list.className = "oc-sources";
      var heading = document.createElement("li");
      heading.innerHTML = "<span>" + escapeHtml(t("agent.sources")) + "</span>";
      list.appendChild(heading);
      options.sources.forEach(function (source) {
        var item = document.createElement("li");
        var link = document.createElement("a");
        link.href = source.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = source.title || source.url;
        item.appendChild(link);
        list.appendChild(item);
      });
      bubble.appendChild(list);
    }

    if (options.acts && options.acts.length) {
      // What the assistant actually did on the site for the owner.
      var results = document.createElement("div");
      results.className = "oc-msg-results";
      options.acts.forEach(function (act) {
        var line = document.createElement("div");
        line.className = "oc-msg-result" + (act.ok ? " is-ok" : " is-fail");
        line.textContent = (act.ok ? "✓ " : "! ") + (act.message || "");
        if (act.ok && act.url) {
          var link = document.createElement("a");
          link.href = act.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = act.url;
          line.appendChild(document.createTextNode(" "));
          line.appendChild(link);
        }
        results.appendChild(line);
      });
      bubble.appendChild(results);
    }

    var actions = document.createElement("div");
    actions.className = "oc-msg-actions";
    var copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "oc-msg-action";
    copyBtn.textContent = String(t("agent.copy"));
    copyBtn.addEventListener("click", function () { copyText(text, copyBtn); });
    actions.appendChild(copyBtn);
    var shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "oc-msg-action";
    shareBtn.textContent = String(t("agent.share"));
    shareBtn.addEventListener("click", function () { shareText(text, shareBtn); });
    actions.appendChild(shareBtn);
    bubble.appendChild(actions);

    row.appendChild(bubble);
    log.appendChild(row);
    scrollToEnd();
    return bubble;
  }

  function renderChips() {
    if (chipsWrap) chipsWrap.remove();
    chipsWrap = document.createElement("div");
    chipsWrap.className = "oc-chips";
    chips().forEach(function (text) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "oc-chip";
      chip.textContent = text;
      chip.addEventListener("click", function () {
        input.value = text;
        form.requestSubmit();
      });
      chipsWrap.appendChild(chip);
    });
    log.appendChild(chipsWrap);
    scrollToEnd();
  }

  /* The owner's conversations live on the server, so the same chat comes back
     on any device: the newest one is restored, the rest wait in the drawer. */
  function nowSeconds() {
    return Math.floor(Date.now() / 1000);
  }

  function titleOf(value) {
    if (!value) return "";
    if (typeof value === "string") return value;
    return String(value[currentLang()] || value.en || value.ar || "");
  }

  function agoLabel(seconds) {
    var gap = Math.max(0, nowSeconds() - (Number(seconds) || 0));
    var arabic = currentLang() === "ar";
    if (gap < 60) return arabic ? "الآن" : "just now";
    var minutes = Math.floor(gap / 60);
    if (minutes < 60) return arabic ? "قبل " + minutes + " د" : minutes + "m ago";
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return arabic ? "قبل " + hours + " س" : hours + "h ago";
    var days = Math.floor(hours / 24);
    if (days === 1) return arabic ? "أمس" : "yesterday";
    if (days < 7) return arabic ? "قبل " + days + " أيام" : days + "d ago";
    var date = new Date((Number(seconds) || 0) * 1000);
    return date.toLocaleDateString(arabic ? "ar" : "en", { day: "numeric", month: "short" });
  }

  function ownerFetch(path, options) {
    options = options || {};
    var headers = ownerHeaders({ Accept: "application/json" });
    if (options.body) headers["Content-Type"] = "application/json";
    return fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store"
    }).then(function (response) {
      if (!response.ok) throw new Error("chats " + response.status);
      return response.json();
    });
  }

  function refreshChats() {
    return ownerFetch("/api/owner/chats")
      .then(function (data) {
        chats = Array.isArray(data.conversations) ? data.conversations : [];
        renderDrawer();
        return chats;
      })
      .catch(function () { return chats; });
  }

  function saveChat() {
    var first = turns.filter(function (item) { return item.role === "user"; })[0];
    if (!first) return;
    var title = String(first.content).replace(/\s+/g, " ").trim().slice(0, 80);
    ownerFetch("/api/owner/chats", {
      method: "POST",
      body: { id: chatId, title: title, messages: turns.slice(-MAX_TURNS) }
    })
      .then(function (data) {
        if (data.id) chatId = data.id;
        if (Array.isArray(data.conversations)) {
          chats = data.conversations;
          renderDrawer();
        }
      })
      .catch(function () { /* the conversation stays on screen regardless */ });
  }

  function renderDrawer() {
    drawerTitle.textContent = String(t("agent.history"));
    newChatBtn.textContent = String(t("agent.newChat"));
    historyBtn.setAttribute("aria-label", String(t("agent.history")));
    historyBtn.setAttribute("title", String(t("agent.history")));
    while (drawerList.firstChild) drawerList.removeChild(drawerList.firstChild);
    if (!chats.length) {
      var empty = document.createElement("p");
      empty.className = "oc-agent-drawer-empty";
      empty.textContent = String(t("agent.historyEmpty"));
      drawerList.appendChild(empty);
      return;
    }
    chats.forEach(function (chat) {
      var row = document.createElement("div");
      row.className = "oc-agent-chat" + (chat.id === chatId ? " is-active" : "");
      var open = document.createElement("button");
      open.type = "button";
      open.className = "oc-agent-chat-open";
      var name = document.createElement("b");
      name.textContent = titleOf(chat.title) || String(t("agent.untitled"));
      var when = document.createElement("small");
      when.textContent = agoLabel(chat.updated) + (chat.count ? " · " + chat.count : "");
      open.appendChild(name);
      open.appendChild(when);
      open.addEventListener("click", function () { openChat(chat.id); });
      var remove = document.createElement("button");
      remove.type = "button";
      remove.className = "oc-agent-chat-del";
      remove.textContent = "\u00d7";
      remove.setAttribute("aria-label", String(t("agent.deleteChat")));
      remove.title = String(t("agent.deleteChat"));
      remove.addEventListener("click", function (event) {
        event.stopPropagation();
        dropChat(chat.id);
      });
      row.appendChild(open);
      row.appendChild(remove);
      drawerList.appendChild(row);
    });
  }

  function showConversation(messages) {
    while (log.firstChild) log.removeChild(log.firstChild);
    turns = [];
    greeted = true;
    greetingBubble = null;
    chipsWrap = null;
    messages.forEach(function (item) {
      if (!item || (item.role !== "user" && item.role !== "assistant")) return;
      var files = Array.isArray(item.files) ? item.files : [];
      var sources = Array.isArray(item.sources) ? item.sources : [];
      var acts = Array.isArray(item.acts) ? item.acts : [];
      turns.push({ role: item.role, content: String(item.content || ""),
                   sources: sources, acts: acts, files: files });
      addMessage(item.role === "user" ? "user" : "bot", item.content,
                 { files: files, sources: sources, acts: acts });
    });
    scrollToEnd();
  }

  function openChat(id) {
    return ownerFetch("/api/owner/chats?id=" + encodeURIComponent(id))
      .then(function (data) {
        var chat = data && data.conversation;
        if (!chat || !Array.isArray(chat.messages)) return;
        chatId = chat.id;
        showConversation(chat.messages);
        renderDrawer();
        closeDrawer();
      })
      .catch(function () { /* the current conversation stays as it is */ });
  }

  function dropChat(id) {
    ownerFetch("/api/owner/chats", { method: "POST", body: { delete: id } })
      .then(function (data) {
        if (Array.isArray(data.conversations)) chats = data.conversations;
        if (id === chatId) chatId = "";
        renderDrawer();
      })
      .catch(function () { /* nothing changed on the server */ });
  }

  function newChat() {
    chatId = "";
    turns = [];
    greeted = false;
    greetingBubble = null;
    chipsWrap = null;
    while (log.firstChild) log.removeChild(log.firstChild);
    greet();
    closeDrawer();
    input.focus();
  }

  function openDrawer() {
    drawer.hidden = false;
    historyBtn.setAttribute("aria-expanded", "true");
    renderDrawer();
    refreshChats();
  }

  function closeDrawer() {
    drawer.hidden = true;
    historyBtn.setAttribute("aria-expanded", "false");
  }

  function greet() {
    if (greeted) return;
    greeted = true;
    greetingBubble = addMessage("bot", greetingText());
    renderChips();
  }

  function setStatus(key) {
    statusKey = key;
    var label = t(key);
    statusEl.textContent = label === null ? t("agent.status.onlinePlain") : label;
    statusEl.classList.remove("is-off");
  }

  function setBusy(value) {
    busy = value;
    sendBtn.disabled = value;
    attachBtn.disabled = value;
    input.setAttribute("aria-busy", String(value));
  }

  function showTyping() {
    var row = document.createElement("div");
    row.className = "oc-msg oc-msg-bot";
    row.id = "ocTyping";
    row.innerHTML = '<div class="oc-msg-bubble"><span class="oc-typing" aria-label="' +
      escapeHtml(String(t("agent.typing"))) + '"><i></i><i></i><i></i></span></div>';
    log.appendChild(row);
    scrollToEnd();
  }

  function removeTyping() {
    var typing = document.getElementById("ocTyping");
    if (typing) typing.remove();
  }

  function directAsk(messages) {
    var lang = currentLang();
    var body = {
      model: DIRECT_MODEL,
      messages: [{ role: "system", content: DIRECT_PROMPTS[lang] || DIRECT_PROMPTS.en }].concat(messages),
      temperature: 0.5,
      max_tokens: 800
    };
    return fetch(DIRECT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
      .then(function (response) {
        if (response.status === 429) return { busy: true, retryAfter: RETRY_AFTER_DEFAULT };
        if (!response.ok) throw new Error("direct " + response.status);
        return response.json();
      })
      .then(function (data) {
        if (data && data.busy) return data;
        var choice = (data.choices && data.choices[0]) || {};
        var content = ((choice.message || {}).content || "").trim();
        if (!content) throw new Error("empty direct reply");
        return { reply: content, sources: [] };
      });
  }

  /* A video is drawn scene by scene, so one reply can take minutes. After this
     the page stops waiting and says so instead of leaving the chat hanging. */
  var CHAT_TIMEOUT_MS = 360000;

  /* Server first; on network/5xx failure the public endpoint answers directly. */
  function ask(messages, attachments, vision) {
    var payload = { messages: messages, lang: currentLang() };
    if (attachments && attachments.length) payload.attachments = attachments;
    if (vision && vision.length) payload.vision = vision.map(function (id) { return { id: id }; });
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, CHAT_TIMEOUT_MS) : 0;
    function done(result) {
      if (timer) clearTimeout(timer);
      return result;
    }
    return fetch("/api/chat", {
      method: "POST",
      headers: ownerHeaders({ "Content-Type": "application/json", Accept: "application/json" }),
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    })
      .then(function (response) {
        return response.json()
          .catch(function () { return {}; })
          .then(function (data) {
            if (response.ok && data.reply) {
              return {
                reply: data.reply,
                sources: data.sources || [],
                actions: Array.isArray(data.actions) ? data.actions : []
              };
            }
            if (response.status === 429 && data.retryAfter) {
              return { busy: true, retryAfter: Number(data.retryAfter) || RETRY_AFTER_DEFAULT };
            }
            if (response.status === 429 || response.status === 400) {
              return { error: data.message || data.error || t("agent.error.generic") };
            }
            // Only a missing backend means "ask the provider directly"; any
            // other refusal carries the server's own explanation, which is far
            // more useful than "check your connection".
            if (response.status === 404) return directAsk(messages);
            return { error: data.message || data.error || t("agent.error.generic") };
          });
      })
      .catch(function (error) {
        // An aborted request must not fall back to the direct endpoint: the
        // server may still be drawing the video or article image.
        if (error && error.name === "AbortError") return { error: t("agent.error.timeout") };
        return directAsk(messages);
      })
      .catch(function () {
        return { error: t("agent.error.network") };
      })
      .then(done);
  }

  var NOTE_AFTER = 5;
  var RETRY_AFTER_DEFAULT = 15;
  var RETRY_AFTER_MAX = 50; // same cap as the server's RETRY_AFTER_MAX

  function clampWait(seconds) {
    return Math.max(3, Math.min(RETRY_AFTER_MAX, seconds || RETRY_AFTER_DEFAULT));
  }

  function removeWaiting() {
    var waiting = document.getElementById("ocWaiting");
    if (waiting) waiting.remove();
  }

  /* While the server holds the request, say so after a few seconds instead of
     leaving only typing dots on screen for the whole wait. */
  function pendingNote() {
    var seconds = 0;
    var row = null;
    var bubble = null;
    var timer = setInterval(function () {
      seconds += 1;
      if (!row) {
        if (seconds < NOTE_AFTER) return;
        removeWaiting();
        row = document.createElement("div");
        row.className = "oc-msg oc-msg-bot";
        row.id = "ocWaiting";
        bubble = document.createElement("div");
        bubble.className = "oc-msg-bubble is-waiting";
        row.appendChild(bubble);
        log.appendChild(row);
      }
      bubble.textContent = fmt(t("agent.busy.queueing"), { s: seconds });
      scrollToEnd();
    }, 1000);
    return function stop() {
      clearInterval(timer);
      if (row) removeWaiting();
    };
  }

  /* One calm line while attachments upload, before the typing dots appear. */
  function showWorking(key) {
    removeWaiting();
    var row = document.createElement("div");
    row.className = "oc-msg oc-msg-bot";
    row.id = "ocWaiting";
    var bubble = document.createElement("div");
    bubble.className = "oc-msg-bubble is-waiting";
    bubble.textContent = String(t(key));
    row.appendChild(bubble);
    log.appendChild(row);
    scrollToEnd();
  }

  /* A live countdown in the chat log; resolves when it reaches zero. */
  function countdown(seconds) {
    return new Promise(function (resolve) {
      removeWaiting();
      var row = document.createElement("div");
      row.className = "oc-msg oc-msg-bot";
      row.id = "ocWaiting";
      var bubble = document.createElement("div");
      bubble.className = "oc-msg-bubble is-waiting";
      row.appendChild(bubble);
      log.appendChild(row);
      scrollToEnd();

      var left = seconds;
      function paint() {
        bubble.textContent = fmt(t("agent.busy.wait"), { s: left });
      }
      paint();
      var timer = setInterval(function () {
        left -= 1;
        if (left <= 0) {
          clearInterval(timer);
          removeWaiting();
          resolve();
          return;
        }
        paint();
        scrollToEnd();
      }, 1000);
    });
  }

  /* When the free provider is rate limited, wait once and ask again instead of
     handing the visitor an error to retry by hand. */
  function askWithRetry(messages, attachments, vision) {
    return ask(messages, attachments, vision)
      .then(function (result) {
        if (!result.busy) return result;
        return countdown(clampWait(result.retryAfter)).then(function () {
          return ask(messages, attachments, vision);
        });
      })
      .then(function (result) {
        if (result.busy) return { error: t("agent.busy.failed") };
        return result;
      });
  }

  function checkHealth() {
    fetch("/api/health", { headers: { Accept: "application/json" } })
      .then(function (response) {
        if (!response.ok) throw new Error("health");
        return response.json();
      })
      .then(function (data) {
        setStatus(data.search ? "agent.status.online" : "agent.status.onlinePlain");
      })
      .catch(function () {
        setStatus("agent.status.direct");
      });
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var text = input.value.trim();
    var entries = pendingFiles.slice();
    if ((!text && !entries.length) || busy) return;

    var shown = entries.map(function (entry) {
      return {
        name: entry.file.name || "file",
        url: entry.preview,
        kind: entry.kind,
        type: entry.file.type || "",
        size: entry.file.size
      };
    });
    var turn = { role: "user", content: text || String(t("agent.attachPrompt")), at: nowSeconds() };
    turns.push(turn);
    input.value = "";
    input.style.height = "auto";
    setBusy(true);
    // Nothing leaves the page until every attachment is on the server: while
    // the files upload, the log says so instead of showing typing dots.
    if (entries.length) showWorking("agent.preparing");
    var stopNote = pendingNote();

    Promise.all(entries.map(uploadOne))
      .then(function (uploaded) {
        if (entries.length) clearPending();
        var media = entries.filter(function (entry) {
          return entry.kind === "image" || entry.kind === "video";
        });
        return Promise.all(media.map(function (entry) {
          return visionFrame(entry).then(function (frame) {
            if (!frame) return null;
            return postFile(frame, "frame.jpg")
              .then(function (meta) { return meta.id; })
              .catch(function () { return null; });
          });
        })).then(function (frames) {
          return { uploaded: uploaded, vision: frames.filter(Boolean) };
        });
      })
      .then(function (batch) {
        var uploaded = batch.uploaded;
        turn.files = uploaded.map(function (meta) {
          return { name: meta.name, url: meta.url, kind: meta.kind, type: meta.type, size: meta.size };
        });
        removeWaiting();
        showTyping();
        addMessage("user", text, {
          files: uploaded.length ? uploaded.map(function (meta) {
            return { name: meta.name, url: meta.url, kind: meta.kind, type: meta.type, size: meta.size };
          }) : shown
        });
        return askWithRetry(turns.slice(-MAX_HISTORY).map(function (item) {
          return { role: item.role, content: item.content };
        }), uploaded.map(function (meta) {
          return { id: meta.id };
        }), batch.vision);
      })
      .then(function (result) {
        stopNote();
        removeTyping();
        removeWaiting();
        if (result.error) {
          addMessage("bot", result.error, { error: true });
          turns.pop();
          return;
        }
        turns.push({ role: "assistant", content: result.reply, sources: result.sources,
                     acts: result.actions, at: nowSeconds() });
        addMessage("bot", result.reply, { sources: result.sources, acts: result.actions });
        var done = (result.actions || []).some(function (act) { return act.ok; });
        if (done) document.dispatchEvent(new CustomEvent("orga:content"));
        saveChat();
      })
      .then(function () {
        setBusy(false);
        if (!busy) input.focus();
      })
      .catch(function (error) {
        stopNote();
        removeTyping();
        removeWaiting();
        turns.pop();
        addMessage("bot", (error && error.code) || String(t("agent.uploadFailed")), { error: true });
        setBusy(false);
      });
  });

  attachBtn.addEventListener("click", function () {
    fileInput.click();
  });

  fileInput.addEventListener("change", function () {
    addFiles(fileInput.files);
    fileInput.value = "";
  });

  input.addEventListener("input", function () {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  });

  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  function openPanel() {
    root.classList.add("is-open");
    panel.classList.add("is-open");
    toggleBtn.setAttribute("aria-expanded", "true");
    toggleBtn.setAttribute("aria-label", String(t("agent.close")));
    greet();
    input.focus();
    scrollToEnd();
  }

  function closePanel() {
    closeDrawer();
    root.classList.remove("is-open");
    panel.classList.remove("is-open");
    panel.style.bottom = "";
    panel.style.maxHeight = "";
    toggleBtn.setAttribute("aria-expanded", "false");
    toggleBtn.setAttribute("aria-label", String(t("agent.open")));
    toggleBtn.focus();
  }

  function applyStrings() {
    input.placeholder = String(t("agent.placeholder"));
    input.setAttribute("aria-label", String(t("agent.placeholder")));
    sendBtn.setAttribute("aria-label", String(t("agent.send")));
    closeBtn.setAttribute("aria-label", String(t("agent.close")));
    footEl.textContent = String(visitorMode
      ? (t("agent.visitorNote") || t("agent.foot"))
      : t("agent.foot"));
    attachBtn.hidden = visitorMode;
    historyBtn.hidden = visitorMode;
    attachBtn.setAttribute("aria-label", String(t("agent.attach")));
    attachBtn.title = String(t("agent.attach"));
    renderPending();
    var openLabel = visitorMode ? (t("agent.visitorOpen") || t("agent.open")) : t("agent.open");
    toggleBtn.setAttribute("title", String(openLabel));
    toggleBtn.setAttribute(
      "aria-label",
      panel.classList.contains("is-open") ? String(t("agent.close")) : String(openLabel)
    );
    setStatus(statusKey);
    renderDrawer();
    if (greetingBubble && !turns.some(function (item) { return item.role === "user"; })) {
      greetingBubble.innerHTML = formatText(String(greetingText()));
      renderChips();
    }
  }

  toggleBtn.addEventListener("click", function () {
    if (panel.classList.contains("is-open")) closePanel();
    else openPanel();
  });

  closeBtn.addEventListener("click", closePanel);

  historyBtn.addEventListener("click", function () {
    if (drawer.hidden) openDrawer();
    else closeDrawer();
  });

  newChatBtn.addEventListener("click", newChat);

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    if (!drawer.hidden) { closeDrawer(); return; }
    if (panel.classList.contains("is-open")) closePanel();
  });

  /* A phone keyboard shrinks the visual viewport: lift the panel and keep the
     conversation scrollable instead of letting the keyboard cover it. */
  function fitViewport() {
    var viewport = window.visualViewport;
    if (!viewport) return;
    var hidden = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    var narrow = window.matchMedia && window.matchMedia("(max-width: 520px)").matches;
    var base = narrow ? 86 : 76;
    if (hidden > 1) {
      panel.style.bottom = Math.round(base + hidden) + "px";
      panel.style.maxHeight = Math.max(220, Math.round(viewport.height - 16)) + "px";
    } else {
      panel.style.bottom = "";
      panel.style.maxHeight = "";
    }
    scrollToEnd();
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitViewport);
    window.visualViewport.addEventListener("scroll", fitViewport);
  }
  window.addEventListener("orientationchange", fitViewport);
  input.addEventListener("focus", function () { setTimeout(fitViewport, 250); });

  document.addEventListener("orga:lang", applyStrings);

  applyStrings();
  greet();
  checkHealth();

  fetch("/api/owner/status", { headers: ownerHeaders({ Accept: "application/json" }), cache: "no-store" })
    .then(function (response) { return response.ok ? response.json() : null; })
    .then(function (data) {
      visitorMode = !(data && data.signedIn);
      applyStrings();
      if (visitorMode) return;
      // Come back to the last conversation the owner had here.
      refreshChats().then(function (list) {
        if (!list.length || turns.length) return;
        openChat(list[0].id);
      });
    })
    .catch(function () {
      visitorMode = !ownerToken();
      applyStrings();
    });
})();
