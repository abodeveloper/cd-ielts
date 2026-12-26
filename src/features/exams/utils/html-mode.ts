import api from "@/lib/axios";
import { cookieService } from "@/lib/cookieService";

export type HtmlAnswerMap = Record<string, string>;

export type HtmlWritingPartsMap = {
  1?: string;
  2?: string;
};

const getAuthToken = (): string | null =>
  cookieService.getToken() || localStorage.getItem("accessToken");

const resolveHtmlUrl = (htmlFile: string): string => {
  if (/^https?:\/\//i.test(htmlFile)) {
    return htmlFile;
  }
  const base = (
    api.defaults.baseURL ||
    import.meta.env.VITE_API_URL ||
    ""
  ).replace(/\/+$/, "");
  const path = htmlFile.startsWith("/") ? htmlFile : `/${htmlFile}`;
  return `${base}${path}`;
};

/** Fetch uploaded material HTML with Authorization (do not use bare iframe src). */
export const fetchMaterialHtmlFile = async (
  htmlFile: string
): Promise<string> => {
  const token = getAuthToken();
  const response = await fetch(resolveHtmlUrl(htmlFile), {
    method: "GET",
    headers: {
      ...(token ? { Authorization: `Token ${token}` } : {}),
      Accept: "text/html,text/plain,*/*",
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to load HTML file (${response.status})`);
  }

  return response.text();
};

/**
 * IMPORTANT: do NOT use `instanceof HTMLInputElement` on iframe nodes.
 * srcDoc / cross-realm elements fail instanceof against the parent window,
 * which made scrape return {} and we submitted empty fallback answers.
 */
const tagName = (el: Element) => el.tagName.toLowerCase();

const extractQuestionNumberFromString = (raw: string): string | null => {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return s;

  const patterns = [
    /^q(?:uestion)?[_\-\s]?(\d+)$/i,
    /^answer[_\-\s]?(\d+)$/i,
    /^ans[_\-\s]?(\d+)$/i,
    /^input[_\-\s]?(\d+)$/i,
    /(?:^|[_\-\s.\[])q(?:uestion)?[_\-\s.]?(\d+)(?:$|[_\-\s.\]])/i,
    /(?:^|[_\-\s.\[])(?:answer|ans)[_\-\s.]?(\d+)(?:$|[_\-\s.\]])/i,
    /(\d+)$/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m?.[1] && /^\d+$/.test(m[1])) return m[1];
  }
  return null;
};

const extractQuestionNumber = (el: Element): string | null => {
  const attrCandidates = [
    el.getAttribute("data-question-number"),
    el.getAttribute("data-question"),
    el.getAttribute("data-q"),
    el.getAttribute("data-qn"),
    el.getAttribute("data-number"),
  ];
  for (const attr of attrCandidates) {
    if (attr && /^\d+$/.test(attr.trim())) return attr.trim();
  }

  const nameOrId = (
    el.getAttribute("name") ||
    el.getAttribute("id") ||
    ""
  ).trim();
  const fromName = extractQuestionNumberFromString(nameOrId);
  if (fromName) return fromName;

  // Walk parents — many HTML quizzes put data-question-number on a wrapper
  let parent = el.parentElement;
  let depth = 0;
  while (parent && depth < 5) {
    const parentData =
      parent.getAttribute("data-question-number") ||
      parent.getAttribute("data-question") ||
      parent.getAttribute("data-q");
    if (parentData && /^\d+$/.test(parentData.trim())) {
      return parentData.trim();
    }
    parent = parent.parentElement;
    depth += 1;
  }

  return null;
};

const readFieldValue = (el: Element): string | null => {
  const tag = tagName(el);
  if (tag === "input") {
    const input = el as HTMLInputElement;
    const type = (input.getAttribute("type") || input.type || "text").toLowerCase();
    if (type === "radio") {
      return input.checked ? String(input.value ?? "") : null;
    }
    if (type === "checkbox") {
      return input.checked ? String(input.value || "true") : null;
    }
    if (type === "button" || type === "submit" || type === "reset" || type === "hidden") {
      // Still allow hidden if it carries an answer value with a question number
      if (type === "hidden") {
        return String(input.value ?? "");
      }
      return null;
    }
    return String(input.value ?? "");
  }
  if (tag === "select" || tag === "textarea") {
    return String((el as HTMLSelectElement | HTMLTextAreaElement).value ?? "");
  }
  return null;
};

/** Best-effort scrape of question_number → answer from iframe document. */
export const scrapeHtmlAnswerMap = (doc: Document): HtmlAnswerMap => {
  const answers: HtmlAnswerMap = {};
  const nodes = doc.querySelectorAll("input, select, textarea");

  nodes.forEach((el) => {
    const qn = extractQuestionNumber(el);
    if (!qn) return;

    const tag = tagName(el);
    if (tag === "input") {
      const input = el as HTMLInputElement;
      const type = (input.getAttribute("type") || input.type || "text").toLowerCase();
      if (type === "radio") {
        if (input.checked) {
          answers[qn] = String(input.value ?? "").trim();
        } else if (!(qn in answers)) {
          answers[qn] = "";
        }
        return;
      }
    }

    const value = readFieldValue(el);
    if (value === null) return;
    answers[qn] = String(value).trim();
  });

  // Fallback: ordered text-like inputs without detectable numbers (1..N)
  if (Object.keys(answers).length === 0) {
    const loose: Element[] = [];
    nodes.forEach((el) => {
      const tag = tagName(el);
      if (tag === "textarea" || tag === "select") {
        loose.push(el);
        return;
      }
      if (tag !== "input") return;
      const input = el as HTMLInputElement;
      const type = (input.getAttribute("type") || input.type || "text").toLowerCase();
      if (
        type === "text" ||
        type === "search" ||
        type === "email" ||
        type === "number" ||
        type === "" ||
        type === "tel"
      ) {
        loose.push(el);
      }
    });
    loose.forEach((el, idx) => {
      const value = readFieldValue(el);
      if (value === null) return;
      answers[String(idx + 1)] = String(value).trim();
    });
  }

  return answers;
};

/** Writing HTML helpers (e.g. writing3.html ta1/ta2). */
export const scrapeHtmlWritingParts = (doc: Document): HtmlWritingPartsMap => {
  const parts: HtmlWritingPartsMap = {};

  const ta1 =
    doc.getElementById("ta1") ||
    doc.querySelector('textarea[name="task1"], textarea[data-part="1"]');
  const ta2 =
    doc.getElementById("ta2") ||
    doc.querySelector('textarea[name="task2"], textarea[data-part="2"]');

  if (ta1 && tagName(ta1) === "textarea") {
    parts[1] = (ta1 as HTMLTextAreaElement).value ?? "";
  }
  if (ta2 && tagName(ta2) === "textarea") {
    parts[2] = (ta2 as HTMLTextAreaElement).value ?? "";
  }

  try {
    const win = doc.defaultView;
    if (win?.localStorage) {
      if (parts[1] === undefined || parts[1] === "") {
        parts[1] = win.localStorage.getItem("writing_part_1") || parts[1] || "";
      }
      if (parts[2] === undefined || parts[2] === "") {
        parts[2] = win.localStorage.getItem("writing_part_2") || parts[2] || "";
      }
    }
  } catch {
    // ignore cross-origin / blocked storage
  }

  return parts;
};

export const normalizeAnswerMap = (
  raw: unknown
): HtmlAnswerMap | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: HtmlAnswerMap = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, value]) => {
    const qn = String(key).trim();
    if (!/^\d+$/.test(qn)) return;
    out[qn] =
      value === null || value === undefined ? "" : String(value).trim();
  });
  return out;
};

export const normalizeWritingParts = (
  raw: unknown
): HtmlWritingPartsMap | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const parts: HtmlWritingPartsMap = {};
  if ("1" in obj || 1 in obj) {
    parts[1] = String(obj["1"] ?? obj[1] ?? "");
  }
  if ("2" in obj || 2 in obj) {
    parts[2] = String(obj["2"] ?? obj[2] ?? "");
  }
  if (typeof obj.task1_text === "string") parts[1] = obj.task1_text;
  if (typeof obj.task2_text === "string") parts[2] = obj.task2_text;
  return parts[1] !== undefined || parts[2] !== undefined ? parts : null;
};

export const buildReadingHtmlPayload = (
  readingId: number,
  answers: HtmlAnswerMap,
  fallbackQuestionNumbers?: number[]
) => {
  const keys = Object.keys(answers)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);

  const questionNumbers =
    keys.length > 0
      ? keys
      : (fallbackQuestionNumbers || []).filter((n) => n > 0).sort((a, b) => a - b);

  return questionNumbers.map((question_number) => ({
    reading_id: readingId,
    question_number,
    answer: answers[String(question_number)] ?? "",
  }));
};

export const buildListeningHtmlPayload = (
  listeningId: number,
  answers: HtmlAnswerMap,
  fallbackQuestionNumbers?: number[]
) => {
  const keys = Object.keys(answers)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);

  const questionNumbers =
    keys.length > 0
      ? keys
      : (fallbackQuestionNumbers || []).filter((n) => n > 0).sort((a, b) => a - b);

  return questionNumbers.map((question_number) => ({
    listening_id: listeningId,
    question_number,
    answer: answers[String(question_number)] ?? "",
  }));
};

export const buildWritingHtmlPayload = (
  writingParts: { id: number; writing_task: number }[],
  texts: HtmlWritingPartsMap
) => {
  return writingParts
    .slice()
    .sort((a, b) => a.writing_task - b.writing_task)
    .map((part) => {
      const task = part.writing_task as 1 | 2;
      const text =
        task === 1 || task === 2 ? texts[task] ?? "" : "";
      return {
        writing: part.id,
        question_number: 1,
        answer: text,
      };
    });
};

/**
 * Prefer stub question list for stable 1..N ordering; fill values from collected map.
 * (Avoids submitting empty stubs when scrape returned {} due to bugs.)
 */
export const buildReadingHtmlPayloadOrdered = (
  readingId: number,
  answers: HtmlAnswerMap,
  fallbackQuestionNumbers?: number[]
) => {
  const fromAnswers = Object.keys(answers)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);

  const questionNumbers =
    fallbackQuestionNumbers && fallbackQuestionNumbers.length > 0
      ? fallbackQuestionNumbers.filter((n) => n > 0).sort((a, b) => a - b)
      : fromAnswers;

  return questionNumbers.map((question_number) => ({
    reading_id: readingId,
    question_number,
    answer: answers[String(question_number)] ?? "",
  }));
};

export const buildListeningHtmlPayloadOrdered = (
  listeningId: number,
  answers: HtmlAnswerMap,
  fallbackQuestionNumbers?: number[]
) => {
  const fromAnswers = Object.keys(answers)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);

  const questionNumbers =
    fallbackQuestionNumbers && fallbackQuestionNumbers.length > 0
      ? fallbackQuestionNumbers.filter((n) => n > 0).sort((a, b) => a - b)
      : fromAnswers;

  return questionNumbers.map((question_number) => ({
    listening_id: listeningId,
    question_number,
    answer: answers[String(question_number)] ?? "",
  }));
};

/** Injected into srcDoc so collection runs inside the iframe realm (reliable). */
export const HTML_ANSWER_COLLECT_BRIDGE = `<script data-cd-html-bridge="1">
(function () {
  if (window.__CD_HTML_BRIDGE__) return;
  window.__CD_HTML_BRIDGE__ = true;

  function qnFrom(el) {
    var attrs = ["data-question-number", "data-question", "data-q", "data-qn", "data-number"];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute(attrs[i]);
      if (v && /^\\d+$/.test(String(v).trim())) return String(v).trim();
    }
    var nameOrId = String(el.getAttribute("name") || el.getAttribute("id") || "").trim();
    var patterns = [
      /^q(?:uestion)?[_\\-\\s]?(\\d+)$/i,
      /^answer[_\\-\\s]?(\\d+)$/i,
      /^ans[_\\-\\s]?(\\d+)$/i,
      /^input[_\\-\\s]?(\\d+)$/i,
      /(\\d+)$/
    ];
    for (var p = 0; p < patterns.length; p++) {
      var m = nameOrId.match(patterns[p]);
      if (m && m[1]) return m[1];
    }
    var parent = el.parentElement;
    var depth = 0;
    while (parent && depth < 5) {
      for (var j = 0; j < attrs.length; j++) {
        var pv = parent.getAttribute(attrs[j]);
        if (pv && /^\\d+$/.test(String(pv).trim())) return String(pv).trim();
      }
      parent = parent.parentElement;
      depth++;
    }
    return null;
  }

  function collectAnswers() {
    var out = {};
    var nodes = document.querySelectorAll("input, select, textarea");
    var loose = [];
    nodes.forEach(function (el) {
      var tag = el.tagName.toLowerCase();
      var qn = qnFrom(el);
      if (tag === "input") {
        var type = String(el.getAttribute("type") || el.type || "text").toLowerCase();
        if (type === "button" || type === "submit" || type === "reset") return;
        if (type === "radio") {
          if (qn) {
            if (el.checked) out[qn] = String(el.value || "").trim();
            else if (!(qn in out)) out[qn] = "";
          }
          return;
        }
        if (type === "checkbox") {
          if (qn) out[qn] = el.checked ? String(el.value || "true").trim() : (out[qn] || "");
          return;
        }
        if (qn) out[qn] = String(el.value || "").trim();
        else if (type === "text" || type === "search" || type === "number" || type === "" || type === "tel") loose.push(el);
        return;
      }
      if (qn) out[qn] = String(el.value || "").trim();
      else if (tag === "textarea" || tag === "select") loose.push(el);
    });
    if (Object.keys(out).length === 0) {
      loose.forEach(function (el, idx) {
        out[String(idx + 1)] = String(el.value || "").trim();
      });
    }
    return out;
  }

  function collectWriting() {
    var ta1 = document.getElementById("ta1");
    var ta2 = document.getElementById("ta2");
    var parts = {};
    if (ta1) parts["1"] = String(ta1.value || "");
    if (ta2) parts["2"] = String(ta2.value || "");
    try {
      if (!parts["1"]) parts["1"] = localStorage.getItem("writing_part_1") || "";
      if (!parts["2"]) parts["2"] = localStorage.getItem("writing_part_2") || "";
    } catch (e) {}
    return parts;
  }

  window.addEventListener("message", function (event) {
    if (!event.data || event.data.source !== "cd-html-host") return;
    if (event.data.type === "collect-answers") {
      window.parent.postMessage({ source: "cd-html-test", answers: collectAnswers() }, "*");
    }
    if (event.data.type === "collect-writing") {
      window.parent.postMessage({ source: "cd-html-test", parts: collectWriting() }, "*");
    }
  });
})();
</script>`;

export const withHtmlAnswerBridge = (rawHtml: string): string => {
  if (rawHtml.includes('data-cd-html-bridge="1"')) return rawHtml;
  if (/<\/body>/i.test(rawHtml)) {
    return rawHtml.replace(/<\/body>/i, `${HTML_ANSWER_COLLECT_BRIDGE}</body>`);
  }
  return `${rawHtml}${HTML_ANSWER_COLLECT_BRIDGE}`;
};

/** Must run before the HTML's own scripts so every play()/pause() goes through the gate. */
export const HTML_AUDIO_GATE_BRIDGE = `<script data-cd-audio-gate="1">
(function () {
  if (window.__cdAudioGate) return;
  window.__cdAudioGate = true;
  window.__cdAllowPlay = false;
  window.__cdLockPause = false;
  window.__cdActiveAudio = null;
  window.__cdAudioList = [];

  var proto = HTMLMediaElement.prototype;
  var origPlay = proto.play;
  var origPause = proto.pause;

  function track(el) {
    if (el && el.tagName === "AUDIO" && window.__cdAudioList.indexOf(el) === -1) {
      window.__cdAudioList.push(el);
    }
  }

  proto.play = function () {
    track(this);
    if (!window.__cdAllowPlay) {
      try { origPause.call(this); } catch (e) {}
      return Promise.resolve();
    }
    if (this.tagName === "AUDIO") window.__cdActiveAudio = this;
    return origPlay.apply(this, arguments);
  };

  proto.pause = function () {
    if (window.__cdLockPause && this === window.__cdActiveAudio && !this.ended) return;
    return origPause.apply(this, arguments);
  };

  document.addEventListener("play", function (event) {
    var el = event.target;
    if (!el || el.tagName !== "AUDIO") return;
    track(el);
    if (!window.__cdAllowPlay) {
      origPause.call(el);
      return;
    }
    window.__cdActiveAudio = el;
  }, true);
})();
</script>`;

export const withHtmlAudioGate = (rawHtml: string): string => {
  if (rawHtml.includes('data-cd-audio-gate="1"')) return rawHtml;
  const headOpen = /<head(\s[^>]*)?>/i;
  if (headOpen.test(rawHtml)) {
    return rawHtml.replace(headOpen, (tag) => `${tag}${HTML_AUDIO_GATE_BRIDGE}`);
  }
  const htmlOpen = /<html(\s[^>]*)?>/i;
  if (htmlOpen.test(rawHtml)) {
    return rawHtml.replace(htmlOpen, (tag) => `${tag}${HTML_AUDIO_GATE_BRIDGE}`);
  }
  return `${HTML_AUDIO_GATE_BRIDGE}${rawHtml}`;
};
