/* OrgaChaos bilingual UI — Arabic / English with RTL support. */
(function () {
  "use strict";

  var STORAGE_KEY = "orgachaos.lang";

  var DICT = {
    en: {
      "meta.home.title": "OrgaChaos — Organized Chaos",
      "meta.home.desc": "OrgaChaos — organized ideas, creative chaos. Watch videos and read the latest stories.",
      "meta.login.title": "Sign in — OrgaChaos",
      "meta.login.desc": "Sign in to OrgaChaos to use the site's components, videos, and stories.",
      "skip": "Skip to content",
      "brand.home": "OrgaChaos home",
      "brand.logoAlt": "OrgaChaos logo",
      "brand.heroAlt": "OrgaChaos — Organized Chaos logo",
      "nav.label": "Main navigation",
      "nav.videos": "Videos",
      "nav.blog": "Blog",
      "nav.about": "About",
      "nav.signin": "Sign in",
      "nav.console": "Owner console",
      "nav.follow": "Follow along ↗",
      "lang.switch": "التبديل إلى العربية",
      "lang.other": "العربية",

      "hero.eyebrow": "Ideas, stories & a little chaos",
      "hero.title": "Make sense<br />of the <em>mess.</em>",
      "hero.copy": "Welcome to OrgaChaos — a home for curious minds, creative experiments, useful ideas, and the videos and stories that bring them to life.",
      "hero.ctaVideos": "Explore videos",
      "hero.ctaBlog": "Read the blog",
      "hero.askBot": "Ask OrgaBot",
      "hero.sticker1": "Creativity in motion",
      "hero.sticker2": "Curiosity welcome ✦",

      "videos.eyebrow": "Watch & discover",
      "videos.title": "Latest videos",
      "videos.desc": "Fresh ideas, practical takeaways, and unexpected rabbit holes—all in one place.",
      "videos.watchNow": "Watch now",

      "blog.eyebrow": "Notes from the chaos",
      "blog.title": "Recent stories",
      "blog.desc": "Thoughts, guides, and discoveries worth slowing down for.",
      "blog.readStory": "Read story",
      "blog.filterLabel": "Filter posts by category",
      "blog.searchLabel": "Search the blog",
      "blog.searchPlaceholder": "Search posts…",
      "blog.showing": "Showing",
      "blog.empty": "Nothing has been published here yet. The first story is on its way.",
      "blog.noMatch": "Nothing matches this filter yet. Try another category or clear the search.",

      "cats.eyebrow": "Pick a corner",
      "cats.title": "Five corners of one chaos",
      "cats.desc": "Jump straight to what you came for: making something by hand, fixing a device, moving your body, opening a book, or finding an app worth your time.",
      "cats.label": "Content categories",
      "cat.all": "All",
      "cat.crafts": "Crafts",
      "cat.craftsNote": "Handmade projects, recycling and slow making.",
      "cat.repair": "Device repair",
      "cat.repairNote": "Fix it yourself, step by step.",
      "cat.sport": "Sport & movement",
      "cat.sportNote": "Practical training and everyday energy.",
      "cat.books": "Books & knowledge",
      "cat.booksNote": "Ideas worth slowing down for.",
      "cat.apps": "Apps & games",
      "cat.appsNote": "Useful apps and games worth your time.",

      "about.eyebrow": "A bit about OrgaChaos",
      "about.title": "Organized enough<br />to make room for wonder.",
      "about.text": "OrgaChaos is where ideas meet curiosity. Follow along for videos, articles, and creative projects that turn everyday tangles into something interesting, useful, or simply fun.",
      "about.youtube": "OrgaChaos on YouTube",
      "about.instagram": "OrgaChaos on Instagram",
      "about.tiktok": "OrgaChaos on TikTok",
      "about.youtubeLabel": "YouTube ↗",
      "about.instagramLabel": "Instagram ↗",
      "about.tiktokLabel": "TikTok ↗",
      "follow.eyebrow": "Stay close",
      "follow.title": "Watch the chaos come to life.",
      "follow.desc": "The videos are where the projects actually happen. The only channel we can confirm today is YouTube, so that is the one link here — no invented profiles.",
      "follow.youtube": "Watch on YouTube ↗",
      "footer.rights": "OrgaChaos. All rights reserved.",
      "footer.tag": "Organized Chaos ✦",
      "footer.owner": "Owner console",
      "footer.youtube": "YouTube ↗",
      "footer.label": "Footer links",
      "nav.categories": "Categories",

      "login.back": "Back to site",
      "login.welcome": "Welcome",
      "login.subtitle": "Login to continue your journey",
      "login.email": "Email Address",
      "login.password": "Password",
      "login.newPassword": "New password",
      "login.submit": "Login",
      "login.confirm": "Confirm Password",
      "login.showPassword": "Show password",
      "login.hidePassword": "Hide password",
      "login.footer": "OrgaChaos. Organized Chaos ✦",
      "meta.owner.title": "Owner console — OrgaChaos",
      "owner.badge": "Owner",
      "owner.title": "Site control",
      "owner.subtitle": "Only the owner account can change anything here.",
      "owner.signedAs": "Signed in as",
      "owner.setupTitle": "Set the owner password",
      "owner.setupSubtitle": "This password is the only key to the owner console",
      "owner.setupSubmit": "Create the owner password",
      "owner.setupHint": "No owner password exists yet. Type the password you want in the two fields below, then create it.",
      "owner.noticeTitle": "Announcement banner",
      "owner.noticeHint": "Shown at the top of every page. Leave both fields empty to hide it.",
      "owner.noticeAr": "Text in Arabic",
      "owner.noticeEn": "Text in English",
      "owner.save": "Save",
      "owner.saved": "Saved.",
      "owner.failed": "Could not save. Please try again.",
      "owner.aiTitle": "AI provider keys",
      "owner.aiHint": "Paste any provider key and press save: Upstage Solar (up_…), Groq (gsk_…, free and reads pictures), Gemini (AIza…) or OpenRouter (sk-or-…). If the key is not recognised, type the provider's endpoint and model as well. A key is saved only after the provider answers, and you can keep several.",
      "owner.aiLabel": "API key",
      "owner.aiEndpoint": "Endpoint (optional)",
      "owner.aiModel": "Model (optional)",
      "owner.aiSave": "Save and check",
      "owner.aiClearAll": "Remove all keys",
      "owner.aiSaved": "Saved and checked. The assistant tries it first.",
      "owner.aiNone": "No provider key yet: the assistant uses the free tier (one reply every 45 seconds).",
      "owner.aiChecking": "Checking the connection…",
      "owner.aiRemove": "Remove",
      "owner.aiRemoved": "Provider removed.",
      "owner.aiBad": "That does not look like a valid key.",
      "owner.aiCleared": "Every key removed.",
      "owner.aiRejected": "Not saved: the provider refused the key:",
      "owner.aiFull": "Not saved: the list is full (8 keys at most). Remove one provider first, then save this key.",
      "owner.passwordTitle": "Owner password",
      "owner.current": "Current password",
      "owner.new": "New password",
      "owner.confirm": "Confirm new password",
      "owner.change": "Change password",
      "owner.changed": "Password changed. Other sessions are signed out.",
      "owner.wrong": "The current password is wrong.",
      "owner.short": "Use at least 8 characters.",
      "owner.mismatch": "The two passwords are different.",
      "owner.cardsTitle": "Videos and blog cards",
      "owner.cardsHint": "Add, edit, remove and reorder the cards on the site. A card needs a link or an uploaded file to appear.",
      "owner.cardsVideos": "Videos",
      "owner.cardsBlog": "Blog",
      "owner.cardsEmpty": "No cards here yet. Add the first one below.",
      "owner.cardsAdd": "Add a card",
      "owner.cardsEdit": "Edit card",
      "owner.cardsSave": "Save card",
      "owner.cardsCancel": "Cancel",
      "owner.cardsDelete": "Delete",
      "owner.cardsEditAction": "Edit",
      "owner.cardsUp": "Move up",
      "owner.cardsDown": "Move down",
      "owner.cardsLink": "Link (or upload a video below)",
      "owner.cardsThumb": "Thumbnail image (optional)",
      "owner.cardsUpload": "Upload image",
      "owner.cardsTitleAr": "Title in Arabic",
      "owner.cardsTitleEn": "Title in English",
      "owner.cardsTagAr": "Small label in Arabic (optional)",
      "owner.cardsTagEn": "Small label in English (optional)",
      "owner.cardsTextAr": "Description in Arabic (optional)",
      "owner.cardsTextEn": "Description in English (optional)",
      "owner.cardsAdded": "Card added.",
      "owner.cardsSaved": "Card saved.",
      "owner.cardsDeleted": "Card deleted.",
      "owner.cardsMoved": "Order saved.",
      "owner.cardsUploaded": "Image uploaded.",
      "owner.cardsNeedTitle": "Add a title in Arabic or English.",
      "owner.cardsNeedLink": "Add a full link starting with http:// or https://.",
      "owner.cardsNeedThumb": "Use a web link or upload an image for the thumbnail.",
      "owner.cardsLimit": "This section already holds the most cards it can.",
      "owner.cardsMissing": "That card no longer exists. Reload the page.",
      "owner.cardsConfirm": "Delete this card?",
      "owner.cardsUploadVideo": "Upload video",
      "owner.cardsVideoUploaded": "Video uploaded: the link is filled in.",
      "owner.cardsNeedVideo": "Choose a video file.",
      "owner.publishTitle": "Publish a post",
      "owner.publishHint": "Write the article, or pick a picture or a video from your device, then press publish. No link needed: the file is uploaded to the site.",
      "owner.publishArticle": "Article",
      "owner.publishPhoto": "Picture",
      "owner.publishVideo": "Video",
      "owner.publishTitleField": "Title",
      "owner.publishBody": "Article text (a blank line between paragraphs, # for a heading, - for a bullet)",
      "owner.publishCaption": "Caption (optional)",
      "owner.publishPhotoFile": "Picture file",
      "owner.publishVideoFile": "Video file (100 MB at most)",
      "owner.publishThumb": "Cover picture (optional)",
      "owner.publishDesc": "One-line description (optional)",
      "owner.publishSubmit": "Publish now",
      "owner.publishWorking": "Uploading and publishing…",
      "owner.publishDoneArticle": "Published on the blog.",
      "owner.publishDonePhoto": "The picture is published.",
      "owner.publishDoneVideo": "The video is published on the home page.",
      "owner.publishOpen": "Open it",
      "owner.publishNeedTitle": "Add a title first.",
      "owner.publishNeedBody": "Write the article text first.",
      "owner.publishNeedPhoto": "Choose a picture file first.",
      "owner.publishNeedVideo": "Choose a video file first.",
      "owner.publishFailed": "Could not publish. Please try again.",
      "owner.publishLimit": "The site already holds the most posts it can. Remove one first.",
      "owner.postsTitle": "Published posts",
      "owner.postsHint": "Everything that is already on the site. Edit or delete a post, including the pictures and clips inside an article.",
      "owner.postsArticles": "Articles",
      "owner.postsVideos": "Videos",
      "owner.postsEmpty": "Nothing has been published here yet. Publish something above and it will appear here.",
      "owner.commentsTitle": "Visitor comments",
      "owner.commentsHint": "Approve, hide or delete what visitors wrote under an article. Emails are never shown, not even here.",
      "owner.commentsEmpty": "No comments yet.",
      "owner.commentsApprove": "Approve",
      "owner.commentsHide": "Hide",
      "owner.commentsDelete": "Delete",
      "owner.commentsHidden": "Hidden",
      "owner.commentsApproved": "Visible",
      "owner.postsEdit": "Edit post",
      "owner.postsCategory": "Category",
      "owner.postsNoCategory": "No category",
      "owner.postsMedia": "Pictures and clips inside the article",
      "owner.postsAddMedia": "Add a picture or clip",
      "owner.postsPosition": "Where it sits in the article",
      "owner.postsStart": "At the start",
      "owner.postsMiddle": "In the middle",
      "owner.postsEnd": "At the end",
      "owner.postsSave": "Save changes",
      "owner.postsOpen": "Open",
      "owner.postsSaved": "Post updated. The site shows the change now.",
      "owner.postsDeleted": "Post deleted.",
      "owner.postsConfirm": "Delete this post? The file stays in storage, only the post is removed.",
      "owner.postsInvalid": "The post needs a title and some text.",
      "owner.postsMediaAdded": "File uploaded. Press Save changes to put it in the article.",
      "owner.signOut": "Sign out",
      "owner.back": "Back to site",

      "agent.title": "OrgaBot",
      "agent.close": "Close assistant",
      "agent.open": "Ask OrgaBot, the AI assistant",
      "agent.status.connecting": "Connecting…",
      "agent.status.online": "Online · web search on",
      "agent.status.onlinePlain": "Online",
      "agent.status.direct": "Online · direct mode",
      "agent.greeting": "Hey, I'm OrgaBot — the little robot around here. Ask me anything, or tell me what you need and I'll help you sort it out.",
      "agent.visitorGreeting": "I'm OrgaBot, the visitor assistant for OrgaChaos. I answer questions about the site's videos, articles and categories, and general factual questions with sources.",
      "agent.visitorChip1": "What can I find on this site?",
      "agent.visitorChip2": "What are the five categories?",
      "agent.visitorChip3": "Summarize today's tech news",
      "agent.placeholder": "Ask anything…",
      "agent.send": "Send message",
      "agent.attach": "Attach a file",
      "agent.removeFile": "Remove file",
      "agent.uploading": "Uploading…",
      "agent.uploadFailed": "That file could not be uploaded. Try again.",
      "agent.fileTooLarge": "Each file must be 25 MB or smaller.",
      "agent.tooManyFiles": "You can attach up to 4 files per message.",
      "agent.uploadTooMany": "Too many uploads just now. Wait a few minutes.",
      "agent.attachPrompt": "Here are the files I attached.",
      "agent.foot": "AI answers can be wrong — check anything important.",
      "agent.visitorOpen": "Ask OrgaBot — the visitor assistant for site content and general questions",
      "agent.visitorNote": "OrgaBot can answer questions about this site and general questions. Changing the site — publishing, editing, deleting, moderation or settings — is reserved for the owner.",
      "agent.sources": "Sources",
      "agent.typing": "OrgaBot is typing",
      "agent.preparing": "Uploading the attachments…",
      "agent.copy": "Copy",
      "agent.copied": "Copied",
      "agent.share": "Share",
      "agent.chip1": "What is OrgaChaos?",
      "agent.chip2": "Give me a video idea",
      "agent.chip3": "Summarize today's tech news",
      "agent.busy.queueing": "Working on it — {s}s so far. No need to resend.",
      "agent.busy.wait": "The service is briefly busy — retrying automatically in {s}s. You don't need to resend.",
      "agent.busy.failed": "The assistant is busy right now. Please try again in about a minute.",
      "agent.error.network": "I couldn't reach the assistant. Check your connection and try again.",
      "agent.error.timeout": "This is taking longer than the chat can wait. The work may still finish on the site — check the videos or blog section, or ask again.",
      "agent.error.generic": "Something went wrong. Please try again.",
      "agent.history": "Previous chats",
      "agent.newChat": "New chat",
      "agent.historyEmpty": "No saved conversations yet.",
      "agent.deleteChat": "Delete this conversation",
      "agent.untitled": "Untitled chat",

      "notify.title": "Notifications",
      "notify.label": "Notifications",
      "notify.clear": "Clear all",
      "notify.empty": "Nothing has happened yet.",
      "notify.desktop": "Enable browser alerts"
    },

    ar: {
      "meta.home.title": "OrgaChaos — فوضى منظمة",
      "meta.home.desc": "OrgaChaos — أفكار منظمة وفوضى إبداعية. شاهد الفيديوهات واقرأ أحدث الحكايات.",
      "meta.login.title": "تسجيل الدخول — OrgaChaos",
      "meta.login.desc": "سجّل الدخول إلى OrgaChaos لاستخدام مكونات الموقع والفيديوهات والحكايات.",
      "skip": "انتقل إلى المحتوى",
      "brand.home": "الصفحة الرئيسية لـ OrgaChaos",
      "brand.logoAlt": "شعار OrgaChaos",
      "brand.heroAlt": "شعار OrgaChaos — فوضى منظمة",
      "nav.label": "التنقل الرئيسي",
      "nav.videos": "الفيديوهات",
      "nav.blog": "المدونة",
      "nav.about": "من نحن",
      "nav.signin": "تسجيل الدخول",
      "nav.console": "لوحة التحكم",
      "nav.follow": "تابعنا ↗",
      "lang.switch": "Switch to English",
      "lang.other": "English",

      "hero.eyebrow": "أفكار وحكايات وقليل من الفوضى",
      "hero.title": "امنح الفوضى<br /><em>معنى.</em>",
      "hero.copy": "أهلًا بك في OrgaChaos — بيت للعقول الفضولية والتجارب الإبداعية والأفكار المفيدة، وللفيديوهات والحكايات التي تبعث فيها الحياة.",
      "hero.ctaVideos": "استكشف الفيديوهات",
      "hero.ctaBlog": "اقرأ المدونة",
      "hero.askBot": "اسأل OrgaBot",
      "hero.sticker1": "الإبداع في حركة",
      "hero.sticker2": "الفضول مرحّب به ✦",

      "videos.eyebrow": "شاهد واكتشف",
      "videos.title": "أحدث الفيديوهات",
      "videos.desc": "أفكار جديدة، وخلاصات عملية، وطرق غير متوقعة — كلها في مكان واحد.",
      "videos.watchNow": "شاهد الآن",

      "blog.eyebrow": "ملاحظات من الفوضى",
      "blog.title": "أحدث الحكايات",
      "blog.desc": "أفكار وأدلة واكتشافات تستحق أن تتوقف عندها.",
      "blog.readStory": "اقرأ الحكاية",
      "blog.filterLabel": "تصفية المنشورات حسب التصنيف",
      "blog.searchLabel": "ابحث في المدونة",
      "blog.searchPlaceholder": "ابحث في المنشورات…",
      "blog.showing": "المعروض",
      "blog.empty": "لم يُنشر شيء هنا بعد. أول حكاية في الطريق.",
      "blog.noMatch": "لا شيء يطابق هذا التصنيف بعد. جرّب تصنيفًا آخر أو امسح البحث.",

      "cats.eyebrow": "اختر زاويتك",
      "cats.title": "خمس زوايا لفوضى واحدة",
      "cats.desc": "اذهب مباشرة إلى ما جئت من أجله: صناعة شيء بيدك، أو إصلاح جهاز، أو تحريك جسدك، أو فتح كتاب، أو تطبيق يستحق وقتك.",
      "cats.label": "تصنيفات المحتوى",
      "cat.all": "الكل",
      "cat.crafts": "الحرف اليدوية",
      "cat.craftsNote": "مشاريع يدوية وإعادة تدوير وصناعة على مهل.",
      "cat.repair": "صيانة الأجهزة",
      "cat.repairNote": "أصلحها بنفسك، خطوة بخطوة.",
      "cat.sport": "الرياضة والحركة",
      "cat.sportNote": "تمارين عملية وطاقة يومية.",
      "cat.books": "الكتب والمعرفة",
      "cat.booksNote": "أفكار تستحق أن تتوقف عندها.",
      "cat.apps": "التطبيقات والألعاب",
      "cat.appsNote": "تطبيقات مفيدة وألعاب تستحق وقتك.",

      "about.eyebrow": "قليل عن OrgaChaos",
      "about.title": "نظام كافٍ<br />ليصنع مساحة للدهشة.",
      "about.text": "OrgaChaos هو المكان الذي تلتقي فيه الأفكار بالفضول. تابعنا للفيديوهات والمقالات والمشاريع الإبداعية التي تحوّل تشابكات الحياة اليومية إلى شيء ممتع أو مفيد أو جميل ببساطة.",
      "about.youtube": "OrgaChaos على يوتيوب",
      "about.instagram": "OrgaChaos على إنستغرام",
      "about.tiktok": "OrgaChaos على تيك توك",
      "about.youtubeLabel": "يوتيوب ↗",
      "about.instagramLabel": "إنستغرام ↗",
      "about.tiktokLabel": "تيك توك ↗",
      "follow.eyebrow": "ابقَ قريبًا",
      "follow.title": "شاهد الفوضى وهي تنبض بالحياة.",
      "follow.desc": "الفيديوهات هي المكان الذي تحدث فيه المشاريع فعلًا. القناة الوحيدة المؤكدة اليوم هي يوتيوب، لذا هذا هو الرابط الوحيد هنا — بلا حسابات مُختلقة.",
      "follow.youtube": "شاهد على يوتيوب ↗",
      "footer.rights": "OrgaChaos. جميع الحقوق محفوظة.",
      "footer.tag": "فوضى منظمة ✦",
      "footer.owner": "لوحة المالك",
      "footer.youtube": "يوتيوب ↗",
      "footer.label": "روابط التذييل",
      "nav.categories": "التصنيفات",

      "login.back": "العودة إلى الموقع",
      "login.welcome": "أهلًا بك",
      "login.subtitle": "سجّل الدخول لمتابعة رحلتك",
      "login.email": "البريد الإلكتروني",
      "login.password": "كلمة المرور",
      "login.newPassword": "كلمة السر الجديدة",
      "login.submit": "تسجيل الدخول",
      "login.confirm": "تأكيد كلمة المرور",
      "login.showPassword": "إظهار كلمة المرور",
      "login.hidePassword": "إخفاء كلمة المرور",
      "login.footer": "OrgaChaos. فوضى منظمة ✦",
      "meta.owner.title": "لوحة المالك — OrgaChaos",
      "owner.badge": "المالك",
      "owner.title": "التحكم في الموقع",
      "owner.subtitle": "حساب المالك وحده يستطيع تغيير أي شيء هنا.",
      "owner.signedAs": "مسجّل الدخول باسم",
      "owner.setupTitle": "أنشئ كلمة سر المالك",
      "owner.setupSubtitle": "كلمة السر هذه هي المفتاح الوحيد للوحة المالك",
      "owner.setupSubmit": "إنشاء كلمة سر المالك",
      "owner.setupHint": "لم تُضبط كلمة سر المالك بعد. اكتب كلمة السر التي تريدها في الحقلين أدناه ثم أنشئها.",
      "owner.noticeTitle": "شريط الإعلان",
      "owner.noticeHint": "يظهر أعلى كل صفحة. اترك الحقلين فارغين لإخفائه.",
      "owner.noticeAr": "النص بالعربية",
      "owner.noticeEn": "النص بالإنجليزية",
      "owner.save": "حفظ",
      "owner.saved": "تم الحفظ.",
      "owner.failed": "تعذّر الحفظ. حاول مرة أخرى.",
      "owner.aiTitle": "مفاتيح مزوّدي الذكاء الاصطناعي",
      "owner.aiHint": "الصق مفتاح أي مزوّد واحفظ: Upstage Solar (up_…)، أو Groq (gsk_…، مجاني ويقرأ الصور)، أو Gemini (AIza…)، أو OpenRouter (sk-or-…). إن لم يُعرَف المفتاح، اكتب عنوان المزوّد والنموذج أيضًا. لا يُحفظ المفتاح إلا بعد أن يردّ المزوّد، ويمكنك الاحتفاظ بعدة مفاتيح.",
      "owner.aiLabel": "مفتاح API",
      "owner.aiEndpoint": "عنوان المزوّد (اختياري)",
      "owner.aiModel": "النموذج (اختياري)",
      "owner.aiSave": "حفظ وتحقق",
      "owner.aiClearAll": "حذف كل المفاتيح",
      "owner.aiSaved": "تم الحفظ والتحقق، والمساعد يجرّبه أولًا.",
      "owner.aiNone": "لا يوجد مفتاح بعد: المساعد يستخدم الطبقة المجانية (رد واحد كل 45 ثانية).",
      "owner.aiChecking": "جارٍ التحقق من الاتصال…",
      "owner.aiRemove": "إزالة",
      "owner.aiRemoved": "تم حذف المزوّد.",
      "owner.aiBad": "هذا لا يبدو مفتاحًا صالحًا.",
      "owner.aiCleared": "تم حذف كل المفاتيح.",
      "owner.aiRejected": "لم يُحفظ: رفض المزوّد المفتاح:",
      "owner.aiFull": "لم يُحفظ: بلغت القائمة حدّها الأقصى (8 مفاتيح). أزل أحد المزوّدين أولًا ثم احفظ هذا المفتاح.",
      "owner.passwordTitle": "كلمة سر المالك",
      "owner.current": "كلمة السر الحالية",
      "owner.new": "كلمة السر الجديدة",
      "owner.confirm": "تأكيد كلمة السر الجديدة",
      "owner.change": "تغيير كلمة السر",
      "owner.changed": "تم تغيير كلمة السر، وسُجّلت خروج الجلسات الأخرى.",
      "owner.wrong": "كلمة السر الحالية غير صحيحة.",
      "owner.short": "استخدم 8 أحرف على الأقل.",
      "owner.mismatch": "كلمتا السر مختلفتان.",
      "owner.cardsTitle": "بطاقات الفيديو والمدونة",
      "owner.cardsHint": "أضف البطاقات وعدّلها واحذفها ورتّبها. تظهر البطاقة برابط أو بملف مرفوع.",
      "owner.cardsVideos": "الفيديو",
      "owner.cardsBlog": "المدونة",
      "owner.cardsEmpty": "لا توجد بطاقات بعد. أضف الأولى من الأسفل.",
      "owner.cardsAdd": "أضف بطاقة",
      "owner.cardsEdit": "عدّل البطاقة",
      "owner.cardsSave": "احفظ البطاقة",
      "owner.cardsCancel": "إلغاء",
      "owner.cardsDelete": "حذف",
      "owner.cardsEditAction": "تعديل",
      "owner.cardsUp": "أعلى",
      "owner.cardsDown": "أسفل",
      "owner.cardsLink": "الرابط (أو ارفع فيديو من الأسفل)",
      "owner.cardsThumb": "الصورة المصغّرة (اختيارية)",
      "owner.cardsUpload": "رفع صورة",
      "owner.cardsTitleAr": "العنوان بالعربية",
      "owner.cardsTitleEn": "العنوان بالإنجليزية",
      "owner.cardsTagAr": "وسم صغير بالعربية (اختياري)",
      "owner.cardsTagEn": "وسم صغير بالإنجليزية (اختياري)",
      "owner.cardsTextAr": "وصف بالعربية (اختياري)",
      "owner.cardsTextEn": "وصف بالإنجليزية (اختياري)",
      "owner.cardsAdded": "تمت إضافة البطاقة.",
      "owner.cardsSaved": "تم حفظ البطاقة.",
      "owner.cardsDeleted": "تم حذف البطاقة.",
      "owner.cardsMoved": "تم حفظ الترتيب.",
      "owner.cardsUploaded": "تم رفع الصورة.",
      "owner.cardsNeedTitle": "أضف عنوانًا بالعربية أو الإنجليزية.",
      "owner.cardsNeedLink": "أضف رابطًا كاملًا يبدأ بـhttp:// أو https://",
      "owner.cardsNeedThumb": "استخدم رابط صورة أو ارفع صورة للمصغّرة.",
      "owner.cardsLimit": "هذا القسم وصل إلى أقصى عدد من البطاقات.",
      "owner.cardsMissing": "هذه البطاقة لم تعد موجودة. أعد تحميل الصفحة.",
      "owner.cardsConfirm": "هل تريد حذف هذه البطاقة؟",
      "owner.cardsUploadVideo": "رفع فيديو",
      "owner.cardsVideoUploaded": "تم رفع الفيديو، ومُلئ الرابط.",
      "owner.cardsNeedVideo": "اختر ملف فيديو.",
      "owner.publishTitle": "نشر جديد",
      "owner.publishHint": "اكتب المقال، أو اختر صورة أو فيديو من جهازك، ثم اضغط نشر. لا حاجة لأي رابط: الملف يُرفع إلى الموقع.",
      "owner.publishArticle": "مقال",
      "owner.publishPhoto": "صورة",
      "owner.publishVideo": "فيديو",
      "owner.publishTitleField": "العنوان",
      "owner.publishBody": "نص المقال (سطر فارغ بين الفقرات، # للعنوان، - للقائمة)",
      "owner.publishCaption": "تعليق (اختياري)",
      "owner.publishPhotoFile": "ملف الصورة",
      "owner.publishVideoFile": "ملف الفيديو (100 ميغابايت كحد أقصى)",
      "owner.publishThumb": "صورة الغلاف (اختيارية)",
      "owner.publishDesc": "وصف في سطر (اختياري)",
      "owner.publishSubmit": "انشر الآن",
      "owner.publishWorking": "جارٍ الرفع والنشر…",
      "owner.publishDoneArticle": "نُشر المقال في المدونة.",
      "owner.publishDonePhoto": "نُشرت الصورة.",
      "owner.publishDoneVideo": "نُشر الفيديو في الصفحة الرئيسية.",
      "owner.publishOpen": "افتحه",
      "owner.publishNeedTitle": "أضف عنوانًا أولًا.",
      "owner.publishNeedBody": "اكتب نص المقال أولًا.",
      "owner.publishNeedPhoto": "اختر ملف صورة أولًا.",
      "owner.publishNeedVideo": "اختر ملف فيديو أولًا.",
      "owner.publishFailed": "تعذّر النشر. حاول مرة أخرى.",
      "owner.publishLimit": "الموقع وصل إلى أقصى عدد من المنشورات. احذف واحدًا أولًا.",
      "owner.postsTitle": "المنشورات المنشورة",
      "owner.postsHint": "كل ما هو منشور على الموقع الآن. عدّل المنشور أو احذفه، بما في ذلك الصور والمقاطع داخل المقال.",
      "owner.postsArticles": "المقالات",
      "owner.postsVideos": "الفيديوهات",
      "owner.postsEmpty": "لم يُنشر شيء هنا بعد. انشر من الأعلى وسيظهر هنا.",
      "owner.commentsTitle": "تعليقات الزوار",
      "owner.commentsHint": "اعتمد أو أخفِ أو احذف ما كتبه الزوار تحت المقالات. البريد الإلكتروني لا يظهر أبدًا، ولا هنا.",
      "owner.commentsEmpty": "لا تعليقات بعد.",
      "owner.commentsApprove": "اعتماد",
      "owner.commentsHide": "إخفاء",
      "owner.commentsDelete": "حذف",
      "owner.commentsHidden": "مخفي",
      "owner.commentsApproved": "ظاهر",
      "owner.postsEdit": "تعديل المنشور",
      "owner.postsCategory": "التصنيف",
      "owner.postsNoCategory": "بلا تصنيف",
      "owner.postsMedia": "الصور والمقاطع داخل المقال",
      "owner.postsAddMedia": "أضف صورة أو مقطعًا",
      "owner.postsPosition": "موضعه في المقال",
      "owner.postsStart": "في البداية",
      "owner.postsMiddle": "في الوسط",
      "owner.postsEnd": "في النهاية",
      "owner.postsSave": "حفظ التعديلات",
      "owner.postsOpen": "فتح",
      "owner.postsSaved": "تم تحديث المنشور، والموقع يعرض التغيير الآن.",
      "owner.postsDeleted": "تم حذف المنشور.",
      "owner.postsConfirm": "هل تريد حذف هذا المنشور؟ يبقى الملف في التخزين، ويُحذف المنشور وحده.",
      "owner.postsInvalid": "يحتاج المنشور إلى عنوان ونص.",
      "owner.postsMediaAdded": "تم رفع الملف. اضغط حفظ التعديلات لإضافته إلى المقال.",
      "owner.signOut": "تسجيل الخروج",
      "owner.back": "العودة إلى الموقع",

      "agent.title": "OrgaBot",
      "agent.close": "إغلاق المساعد",
      "agent.open": "اسأل OrgaBot، مساعد الذكاء الاصطناعي",
      "agent.status.connecting": "جارٍ الاتصال…",
      "agent.status.online": "متصل · بحث الويب مفعّل",
      "agent.status.onlinePlain": "متصل",
      "agent.status.direct": "متصل · وضع مباشر",
      "agent.greeting": "أهلًا، أنا OrgaBot — الروبوت الصغير هنا. اسألني عن أي شيء، أو أخبرني بما تحتاجه وسأساعدك في ترتيبه.",
      "agent.visitorGreeting": "أنا OrgaBot، مساعد الزوار في OrgaChaos. أجيب عن أسئلة فيديوهات الموقع ومقالاته وفئاته، والأسئلة العامة الواقعية بمصادر.",
      "agent.visitorChip1": "ماذا يوجد في هذا الموقع؟",
      "agent.visitorChip2": "ما هي الفئات الخمس؟",
      "agent.visitorChip3": "لخّص أخبار التقنية اليوم",
      "agent.placeholder": "اسأل عن أي شيء…",
      "agent.send": "إرسال الرسالة",
      "agent.attach": "إرفاق ملف",
      "agent.removeFile": "إزالة الملف",
      "agent.uploading": "جارٍ الرفع…",
      "agent.uploadFailed": "تعذّر رفع هذا الملف. حاول مرة أخرى.",
      "agent.fileTooLarge": "حجم كل ملف يجب أن يكون 25 ميغابايت أو أقل.",
      "agent.tooManyFiles": "يمكنك إرفاق 4 ملفات كحد أقصى في الرسالة الواحدة.",
      "agent.uploadTooMany": "عدد الرفع كبير الآن. انتظر بضع دقائق.",
      "agent.attachPrompt": "هذه هي الملفات التي أرفقتها.",
      "agent.foot": "قد تكون إجابات الذكاء الاصطناعي خاطئة — تحقق من كل ما هو مهم.",
      "agent.visitorOpen": "اسأل OrgaBot — مساعد الزوار لمحتوى الموقع والأسئلة العامة",
      "agent.visitorNote": "يجيب OrgaBot عن أسئلة محتوى الموقع والأسئلة العامة. تعديل الموقع — النشر أو التحرير أو الحذف أو الإشراف أو الإعدادات — متاح للمالك فقط.",
      "agent.sources": "المصادر",
      "agent.typing": "OrgaBot يكتب",
      "agent.preparing": "جارٍ رفع المرفقات…",
      "agent.copy": "نسخ",
      "agent.copied": "تم النسخ",
      "agent.share": "مشاركة",
      "agent.chip1": "ما هو OrgaChaos؟",
      "agent.chip2": "أعطني فكرة فيديو",
      "agent.chip3": "لخّص أخبار التقنية اليوم",
      "agent.busy.queueing": "أعمل على رسالتك… ({s} ثانية حتى الآن). لا حاجة لإرسالها مرة أخرى.",
      "agent.busy.wait": "الخدمة مشغولة لحظيًا — سأعيد المحاولة تلقائيًا بعد {s} ثانية. لا حاجة لإرسال رسالتك مرة أخرى.",
      "agent.busy.failed": "المساعد مشغول الآن. أعد المحاولة بعد دقيقة تقريبًا.",
      "agent.error.network": "تعذّر الوصول إلى المساعد. تحقق من اتصالك وحاول مرة أخرى.",
      "agent.error.timeout": "استغرق الطلب وقتًا أطول مما تنتظره المحادثة. قد يكتمل العمل على الموقع — تحقق من قسم الفيديوهات أو المدونة، أو أعد الطلب.",
      "agent.error.generic": "حدث خطأ ما. حاول مرة أخرى.",
      "agent.history": "المحادثات السابقة",
      "agent.newChat": "محادثة جديدة",
      "agent.historyEmpty": "لا توجد محادثات محفوظة بعد.",
      "agent.deleteChat": "حذف هذه المحادثة",
      "agent.untitled": "محادثة بلا عنوان",

      "notify.title": "الإشعارات",
      "notify.label": "الإشعارات",
      "notify.clear": "مسح الكل",
      "notify.empty": "لا شيء حدث بعد.",
      "notify.desktop": "تفعيل إشعارات المتصفح"
    }
  };

  function detect() {
    var saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (error) { /* private mode */ }
    if (saved === "ar" || saved === "en") return saved;
    var nav = (navigator.language || navigator.userLanguage || "").toLowerCase();
    return nav.indexOf("ar") === 0 ? "ar" : "en";
  }

  var lang = detect();

  function t(key) {
    var table = DICT[lang] || DICT.en;
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
    if (Object.prototype.hasOwnProperty.call(DICT.en, key)) return DICT.en[key];
    return null;
  }

  function each(list, fn) {
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }

  function setText(el, key) {
    var value = t(key);
    if (value !== null && el.textContent !== value) el.textContent = value;
  }

  function setHtml(el, key) {
    var value = t(key);
    if (value !== null) el.innerHTML = value;
  }

  function applyAttrs(el) {
    var spec = el.getAttribute("data-i18n-attr") || "";
    spec.split(";").forEach(function (pair) {
      var split = pair.indexOf(":");
      if (split < 0) return;
      var attr = pair.slice(0, split).trim();
      var value = t(pair.slice(split + 1).trim());
      if (attr && value !== null) el.setAttribute(attr, value);
    });
  }

  function apply(root) {
    root = root || document;
    each(root.querySelectorAll("[data-i18n]"), function (el) {
      setText(el, el.getAttribute("data-i18n"));
    });
    each(root.querySelectorAll("[data-i18n-html]"), function (el) {
      setHtml(el, el.getAttribute("data-i18n-html"));
    });
    each(root.querySelectorAll("[data-i18n-attr]"), applyAttrs);
    each(root.querySelectorAll("[data-i18n-content]"), function (el) {
      var value = t(el.getAttribute("data-i18n-content"));
      if (value !== null) el.setAttribute("content", value);
    });
    each(root.querySelectorAll("[data-i18n-alt]"), function (el) {
      var value = t(el.getAttribute("data-i18n-alt"));
      if (value !== null) el.setAttribute("alt", value);
    });
    updateToggles(root);
    updatePasswordToggles(root);
  }

  function updateToggles(root) {
    each((root || document).querySelectorAll("[data-lang-toggle]"), function (button) {
      var label = button.querySelector("[data-lang-label]");
      var other = t("lang.other");
      if (label && other !== null) {
        label.textContent = other;
        label.setAttribute("lang", lang === "ar" ? "en" : "ar");
      }
      var title = t("lang.switch");
      if (title !== null) {
        button.setAttribute("aria-label", title);
        button.setAttribute("title", title);
      }
    });
  }

  function updatePasswordToggles(root) {
    each((root || document).querySelectorAll("[data-toggle-password]"), function (button) {
      var showing = button.getAttribute("aria-pressed") === "true";
      var label = t(showing ? "login.hidePassword" : "login.showPassword");
      if (label !== null) button.setAttribute("aria-label", label);
    });
  }

  function setLang(next) {
    lang = next === "ar" ? "ar" : "en";
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (error) { /* ignore */ }
    var html = document.documentElement;
    html.lang = lang;
    html.dir = lang === "ar" ? "rtl" : "ltr";
    apply(document);
    document.dispatchEvent(new CustomEvent("orga:lang", { detail: { lang: lang } }));
  }

  document.addEventListener("click", function (event) {
    var button = event.target.closest ? event.target.closest("[data-lang-toggle]") : null;
    if (!button) return;
    event.preventDefault();
    setLang(lang === "ar" ? "en" : "ar");
  });

  function init() {
    var html = document.documentElement;
    html.lang = lang;
    html.dir = lang === "ar" ? "rtl" : "ltr";
    apply(document);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.OrgaI18n = {
    t: t,
    apply: apply,
    setLang: setLang,
    get lang() { return lang; }
  };
})();
