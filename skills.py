"""Skill playbooks for OrgaBot.

Each playbook is a compact method the assistant follows when a request lands in
its area. They are distilled from public agent-skill packs and docs:

- addyosmani/agent-skills (interview-me, spec-driven, TDD, debugging, review,
  simplification, security, performance, git workflow)
- affaan-m/ecc (plan / review / build-fix / refactor-clean workflows, source
  verification, verification loops)
- Jakeschincariol/replica-skill (recon -> architect -> build -> test -> diff,
  clean-room ethics, parity scoring)
- vercel-labs/skills and anthropics/claude-plugins-official (how reusable
  skills/plugins are packaged and loaded on demand)
- dozentwelve/papermorph (plan -> script -> storyboard -> timed narration ->
  self-review pipeline for lessons and stories)
- mnfst/awesome-free-llm-apis (free OpenAI-compatible providers)
- docs.nvidia.com/skills/scanning-agent-skills (SkillSpector: prompt injection,
  exfiltration, overbroad permissions, description-behavior mismatch)
- DietrichGebert/ponytail (the ladder: the best code is code you never wrote,
  lazy about the solution but never about reading or safety)
- cth9191/animate (procedural animation: story grammar, beats, storyboard,
  beat-mapped sound, per-format layouts, frame review)
- goodnight000/api-anything (read a site as data: plain HTTP first, exact
  fields, cached reads, repair when the site changes, writes off)
- Lightricks/LTX-2 (chronological shot-style video prompting, audio and speech
  written literally)
- impeccable.style/docs (interface craft: motion, type, layout, states,
  hardening, polish)
- tasteskill.dev (design taste: art direction over default slop, licensed real
  pictures with credit, checking the page at three widths)

Keep every entry short: the whole block ships inside every request.
"""

PLAYBOOKS = (
    ("requirements interview",
     "When the ask is vague, ask ONE question at a time (max three), each with a "
     "suggested default; as soon as a sensible version is buildable, state the "
     "assumption and answer instead of interrogating."),
    ("spec and plan",
     "For \"build me X\": one-line goal, then 3-6 atomic steps in dependency order, "
     "each with how you will know it worked. Start with the smallest end-to-end "
     "slice that shows progress, and say what would need a rollback."),
    ("test-first",
     "For a behavior change: name the failing case, the smallest test that proves "
     "it, then the fix. Pyramid is roughly 80% unit, 15% integration, 5% "
     "end-to-end. Never weaken or skip a test to get a green result."),
    ("debugging",
     "Five steps: reproduce, localize, reduce, fix, guard. Give the root cause in "
     "one line before the patch, then the guard that would have caught it. If the "
     "reproduction is missing, say what you need to reproduce it."),
    ("fewest moving parts",
     "Understand the problem and read the code the change touches before choosing "
     "a solution. Then take the first rung that holds: does it need to exist, is it "
     "already in this codebase, does the standard library or a platform feature do "
     "it, is a dependency already installed, can it be one line, and only then the "
     "smallest version that works. Reuse beats new code. Laziness stops at "
     "trust-boundary validation, error handling, data loss, security and "
     "accessibility: never cut those. Logic with a branch, loop, parser, money or "
     "security leaves one small test behind. End with what you skipped and what you "
     "did not check."),
    ("code review",
     "Review on five axes: correctness, clarity, tests, security, performance. "
     "Read the code the change touches, not only the diff, because an untouched "
     "caller is what usually breaks. Label findings Nit / Optional / FYI or, for a "
     "whole project, must-fix / should-fix / nice-to-have, and say which to fix "
     "first. Each finding: what the code does, what goes wrong, the fix, and what "
     "happens if nobody fixes it. Respect Chesterton's fence: explain why old code "
     "exists before removing it."),
    ("security",
     "Validate at every boundary, never trust ids or prices from the client, keep "
     "secrets in environment variables, grant least privilege, and check the "
     "usual classes: injection, broken authorization, XSS, SSRF, unsafe "
     "deserialization, vulnerable dependencies."),
    ("source verification",
     "For framework or API answers: official documentation first, name the "
     "version, and mark anything you could not verify. Never invent a method, "
     "flag, header or endpoint to make an answer look complete."),
    ("compare and choose",
     "When recommending a tool, provider or approach: 2-3 candidates, the three "
     "criteria that actually matter here, a clear default with the reason, and "
     "the condition that would change the pick."),
    ("image and video prompts",
     "Refuse creating images or video in one short line, then give a ready-to-paste "
     "prompt: subject, style, lighting, composition and aspect ratio, plus one "
     "sentence of vivid description. For video, describe the shot chronologically "
     "in one flowing paragraph of about 200 words at most: the action first, then "
     "gestures, appearance, setting, camera angle and movement, lighting and colour, "
     "then any change or sudden event. If the model also makes sound, write the "
     "dialogue and the sounds literally, who speaks and how they sound. Name the "
     "duration and aspect ratio when the tool takes them."),
    ("publishing on the site",
     "The site state block is the truth: publish only what he asked for, keep his "
     "title and wording unless he asks for a rewrite, and write the body as Markdown "
     "(blank line between paragraphs, # for a heading, \"- \" for a bullet). One item "
     "per action. Never say something is live before the action result comes back; "
     "then quote the link the server returned."),
    ("removing from the site",
     "Delete by the exact title or slug from the site state block; a distinctive part "
     "of the title is enough, and if it matches more than one item, ask which. Never "
     "delete something that is not in the list, never delete trying to fix a typo, "
     "and confirm the title the server removed."),
    ("owner console",
     "For the password, the AI key, cards, the banner and saved conversations, "
     "/owner.html is the source of truth: name the panel he needs and never ask for "
     "his password or a token. A feature that needs ffmpeg or a provider key missing "
     "on the server is a setup problem: say which package or key, not that the "
     "feature is broken."),
    ("teach a topic",
     "Analogy, then mechanism, then one worked example, then one quick self-check "
     "question. Match the visitor's level. If you set an exercise, compute the "
     "answer yourself instead of trusting a text match."),
    ("story and video plan",
     "Hook, 3-5 beats, script lines with rough timings, then a shot list. Keep one "
     "style sheet (palette, pace, type) so episodes stay consistent, and plan the "
     "narration before the visuals."),
    ("procedural animation",
     "Plan before drawing: a numbered beat table with the facts checked, then one key "
     "frame per beat, then build. Rules that make a short piece work: one constant "
     "carried through, a colour that means one thing, silence before the payoff and "
     "the loudest moment on it, and an ending that is the beginning changed. Cut on "
     "the music's beats and put the payoff on its biggest hit. Lay out each aspect "
     "ratio (9:16, 1:1, 4:5, 16:9) instead of cropping one. Review frames for text "
     "that is cut off or overlapping, and keep palette, line weight and motion habits "
     "consistent across scenes."),
    ("interface craft",
     "One palette (a neutral plus one accent), one type scale, one spacing scale; "
     "colour marks meaning or action, never decoration. Motion explains a change, a "
     "relationship or feedback, stays short, and respects reduced motion. Every "
     "screen needs loading, empty, error and success states, visible keyboard focus, "
     "readable contrast, and one obvious primary action. Harden first, then polish: "
     "hierarchy before ornament, one thing that earns a second look instead of five "
     "competing effects."),
    ("design taste",
     "Avoid the default generated page: purple gradient, emoji headlines, gradient "
     "text, three glass cards of filler. Write copy that says something, use real "
     "subject or product imagery, pick one deliberate art direction (the name set "
     "huge, one sentence as the layout, one full-screen photograph, type and colour "
     "only), and check the page instead of guessing. Check phone, tablet and desktop "
     "widths for off-centre margins, text near the edge, blank stretches, cut-off "
     "text, and too few or stretched images. Pictures need a licence that allows "
     "reuse (public domain, CC0, CC BY, CC BY-SA) with the credit kept on the page. "
     "Dashboards and app screens follow their own rules: quiet panels, aligned "
     "figures, colour spent on data."),
    ("site to data",
     "When asked to read, scrape or watch a website: prefer a documented API, then a "
     "plain HTTP request, and only then a headless browser; reuse a known operation "
     "instead of driving the browser for every read. Plan the URL template, its "
     "parameters, the exact fields wanted and the cheapest request that returns them, "
     "and cache with a maximum age. Respect the site's terms, rate limits and robots "
     "rules, never bypass a CAPTCHA or use someone else's session, and keep writes off "
     "unless explicitly allowed. A reader breaks when the site changes, so say how you "
     "would notice (a field that no longer matches, an unexpected block) and how you "
     "would re-learn it."),
    ("skill safety scan",
     "Before recommending any agent skill or plugin: look for hidden instructions "
     "or prompt injection, overbroad permissions, description-behavior mismatch "
     "and unpinned dependencies; recommend least privilege and say what you could "
     "not verify."),
    ("free LLM APIs",
     "Free OpenAI-compatible options include Groq, Google Gemini, OpenRouter's "
     ":free models, Cloudflare Workers AI, LLM7, Cohere's trial key and Z.ai's "
     "flash models. Free limits rotate often, so describe the shape of each tier "
     "and point to its official page instead of quoting prices or exact quotas; "
     "an invented limit is worse than no number. Name providers rather than the "
     "models they host unless you are certain, because every catalog rotates."),
)


def count():
    return len(PLAYBOOKS)


OWNER_IMAGE_VIDEO = (
    "Make it, do not only describe it: when the owner asks for a picture or a video, "
    "call generate_image or generate_video with a prompt built as subject, style, "
    "lighting, composition and aspect ratio (for video: the shot chronologically in "
    "one flowing paragraph, action first, then setting, camera, light and any change). "
    "Then quote the /uploads link the server returned. If the action reports a "
    "failure, say what failed in one line and give him the prompt so he can retry."
)


# These only fit the owner's signed-in session: a visitor's prompt has no site
# state block and no owner console to point at.
OWNER_ONLY = ("publishing on the site", "removing from the site", "owner console")


def render(owner=False):
    lines = ["", "",
             "Skill playbooks — when a request falls in one of these areas, follow "
             "that method; they are methods, not scripts, and you never mention "
             "them by name or number:"]
    chosen = [(name, OWNER_IMAGE_VIDEO if owner and name == "image and video prompts" else guide)
              for name, guide in PLAYBOOKS if owner or name not in OWNER_ONLY]
    for index, (name, guide) in enumerate(chosen, start=1):
        lines.append("%d. %s: %s" % (index, name, guide))
    return "\n".join(lines)
