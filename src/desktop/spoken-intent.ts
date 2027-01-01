import {
  DEFAULT_TARGET_ALIASES_PATH,
  learnTargetAlias,
  loadTargetAliases,
  normalizeTargetText,
  toPhoneticKey,
  type TargetAliasEntry,
  type TargetAliasStore,
} from "./target-resolver.ts";

export const SPOKEN_INTENT_RULES_PROMPT = [
  "口语意图理解三条习惯：",
  "1. 结合当前活跃窗口、项目名与联系人候选，自动纠偏 ASR 错别字与音近谐音（如 PPT→QQ、反中立→反重力、口袋子→Codex、零息→灵犀），不死抠字面。",
  "2. 先抓核心目标与约束，跳过口语填充词、重复停顿与“我讲不清楚”等冗余表达，直接执行真实意图。",
  "3. 用户纠正过的错读/口癖/中英别名立即写入持久化别名表，后续同类表达自动命中 canonical 正名。",
  "4. 涉及发送消息或跨窗口执行时，仍死守前台窗口与 canonical 目标标题核验，未命中或多义直接停手，零误发。",
].join("\n");

export const DEFAULT_SPOKEN_PROJECT_NAMES: readonly string[] = [
  "灵犀",
  "反重力",
  "Codex",
  "Antigravity",
  "QQ",
  "MUSE",
];

export interface SpokenIntentContext {
  activeApps?: string[];
  activeWindowTitle?: string;
  candidates?: string[];
  projectNames?: string[];
  aliasStorePath?: string;
  aliases?: TargetAliasStore;
  autoLearnCorrections?: boolean;
}

export interface SpokenIntentRepair {
  from: string;
  to: string;
  source: "alias_store" | "context_rule" | "phonetic_context";
}

export interface SpokenIntentResult {
  rawPrompt: string;
  normalizedPrompt: string;
  repairs: SpokenIntentRepair[];
  strippedFillers: string[];
  learnedAlias?: TargetAliasEntry;
  isPureCorrection: boolean;
}

export interface ExtractedAliasCorrection {
  spoken: string;
  canonical: string;
  matchedText: string;
  isPureCorrection: boolean;
}

const PROTECTED_SPAN_RE =
  /([“"「『][^”"」』\n]*[”"」』]|https?:\/\/[^\s"'“”<>]+|[A-Za-z]:\\[^\s"'“”<>]+)/g;

function maskProtectedSpans(input: string): { masked: string; spans: string[] } {
  const spans: string[] = [];
  const masked = input.replace(PROTECTED_SPAN_RE, (match) => {
    const idx = spans.length;
    spans.push(match);
    return `\uE000${idx}\uE001`;
  });
  return { masked, spans };
}

function unmaskProtectedSpans(masked: string, spans: string[]): string {
  return masked.replace(/\uE000(\d+)\uE001/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && idx >= 0 && idx < spans.length ? spans[idx]! : _m;
  });
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trimEdgePunct(s: string): string {
  return s
    .replace(/^[\s,，。！？!?；;、:：]+/, "")
    .replace(/[\s,，；;、]+$/, "")
    .replace(/([,，。！？!?；;、])\1+/g, "$1")
    .trim();
}

const ALIAS_CORRECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:(?:记住|以后|下次)\s*)?(?:把|将)\s*[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,24})[”"」』]?\s*(?:记住为|记为|记成|当成|当作|映射为|映射到|对应到|对应|改成|改为|是指|就是)\s*[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,32})[”"」』]?/i,
  /(?:我说|刚才说|我讲|念成|识别成|听成)(?:的)?\s*[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,24}?)[”"」』]?\s*(?:其实)?(?:是指|就是|指的是|其实是|应该是|是)\s*[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,32})[”"」』]?/i,
  /[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,24}?)[”"」』]?\s*(?:不是[^，,。！？!?\n]{1,16}[，,]?\s*)?(?:其实是指|就是指|其实是|指的是)\s*[“"「『]?([^”"」』，,。！？!?\n；;\s]{1,32})[”"」』]?/i,
];

export function extractAliasCorrection(rawPrompt: string): ExtractedAliasCorrection | null {
  const trimmed = String(rawPrompt ?? "").trim();
  if (!trimmed) return null;

  for (const re of ALIAS_CORRECTION_PATTERNS) {
    const m = re.exec(trimmed);
    if (!m?.[1] || !m[2]) continue;
    const spoken = m[1].trim();
    const canonical = m[2].trim();
    const normSpoken = normalizeTargetText(spoken);
    const normCanon = normalizeTargetText(canonical);
    if (!normSpoken || !normCanon || normSpoken === normCanon) continue;
    // Avoid matching generic instructions like "把这句话改成英文"
    if (/^(?:这|那|它|他|她|该|当前|上面|下面)/.test(spoken)) continue;
    const matchedText = m[0];
    const leftover = trimEdgePunct(
      `${trimmed.slice(0, m.index)} ${trimmed.slice(m.index + matchedText.length)}`.replace(
        /^(?:记住|以后|下次|好|嗯|呃|那个)\s*/,
        "",
      ),
    );
    return {
      spoken,
      canonical,
      matchedText,
      isPureCorrection: leftover.length === 0,
    };
  }
  return null;
}

export function detectAndLearnAliasCorrection(
  rawPrompt: string,
  options?: { storePath?: string; app?: string },
): TargetAliasEntry | null {
  const extracted = extractAliasCorrection(rawPrompt);
  if (!extracted) return null;
  const storePath = options?.storePath ?? DEFAULT_TARGET_ALIASES_PATH;
  return learnTargetAlias(extracted.spoken, extracted.canonical, {
    storePath,
    ...(options?.app ? { app: options.app } : {}),
  });
}

const META_FILLER_PHRASES: readonly string[] = [
  "其实我想说的是",
  "我的意思是说",
  "你明白我意思吧",
  "你懂我意思吧",
  "我讲不清楚",
  "我说不清楚",
  "我也说不清",
  "不太会表达",
  "不知道怎么说",
  "意思你懂的",
  "我的意思是",
  "怎么说呢",
  "怎么讲呢",
  "反正就是",
  "就是那个",
  "那个啥",
  "就是说",
  "然后呢",
];

function stripSpokenFillers(maskedText: string): { text: string; stripped: string[] } {
  let text = maskedText;
  const stripped: string[] = [];

  for (const phrase of META_FILLER_PHRASES) {
    const re = new RegExp(escapeRegExp(phrase), "g");
    if (re.test(text)) {
      stripped.push(phrase);
      text = text.replace(re, "");
    }
  }

  // Strip pause interjections only at start/after punctuation or before punctuation
  const interjectionRe = /(^|[\s,，。！？!?；;、])(?:嗯+|呃+|额+|啊+|哎+|唉+|诶+)(?=[\s,，。！？!?；;、]|$)/g;
  text = text.replace(interjectionRe, (full, lead: string) => {
    const tok = full.slice(lead.length);
    if (tok) stripped.push(tok);
    return lead;
  });

  // Strip standalone filler "那个" / "这个" ONLY when paused by punctuation or followed by whitespace/filler (keep "这个网页", "那个窗口")
  const pausedDemRe = /(^|[\s,，。！？!?；;、])(那个|这个)(?=\s*[,，。！？!?；;、]|\s+(?:嗯|呃|额|那个|这个|就是|帮我|让|把|打开|发给))/g;
  text = text.replace(pausedDemRe, (_full, lead: string, tok: string) => {
    stripped.push(tok);
    return lead;
  });

  // Collapse repeated short clauses/phrases like "打开记事本，打开记事本" or "帮我发给帮我发给"
  const repeatedClauseRe = /([\u4e00-\u9fffA-Za-z0-9]{2,12})(?:[\s,，、]+)\1(?=$|[\s,，。！？!?；;、])/g;
  text = text.replace(repeatedClauseRe, (_m, phrase: string) => {
    stripped.push(phrase);
    return phrase;
  });
  const repeatedAdjacentRe = /([\u4e00-\u9fff]{2,8})\1/g;
  text = text.replace(repeatedAdjacentRe, (_m, phrase: string) => {
    stripped.push(phrase);
    return phrase;
  });

  text = text
    .replace(/\s{2,}/g, " ")
    .replace(/([,，、])\s*(?=[,，。！？!?；;、])/g, "")
    .replace(/^[\s,，、]+/, "")
    .trim();

  return { text, stripped };
}

const MESSAGING_CUE_RE = /发给|发送到|发到|发消息|聊天|好友|联系人|我的手机|私聊|消息/i;
const PRESENTATION_CONTEXT_RE = /powerpoint|wps\s*演示|\.pptx?|幻灯片|演示文稿|大纲/i;
const CODING_AGENT_CUE_RE = /让|叫|交给|派给|用|打开|切到|问|修|写|查|改|跑|启动|看|审查|测试/i;
const FINANCE_CONTEXT_RE = /贷款|分期|免息|利率|银行|信用卡|利息|月供/i;

const CJK_STOPWORDS = new Set([
  "打开", "关闭", "关掉", "发送", "发给", "发到", "输入", "点击", "双击", "右键",
  "保存", "翻译", "然后", "我的", "你的", "他的", "一下", "帮我", "这里", "那里",
  "这个", "那个", "里面", "出来", "进去", "看看", "一下", "消息", "窗口", "桌面",
  "文件", "记事", "本里", "什么", "怎么", "可以", "不要", "不保", "存在", "现在",
  "如果", "弹出", "是否", "修改", "完整", "意思", "告诉", "请它", "让它", "让他",
]);

function applyAliasStoreReplacements(
  maskedText: string,
  aliases: TargetAliasStore,
  repairs: SpokenIntentRepair[],
): string {
  const entries = Object.values(aliases.entries)
    .filter((e) => e && e.alias && e.canonical)
    .sort((a, b) => b.alias.length - a.alias.length);
  let text = maskedText;
  for (const entry of entries) {
    const alias = entry.alias.trim();
    const canonical = entry.canonical.trim();
    if (!alias || !canonical) continue;
    if (normalizeTargetText(alias) === normalizeTargetText(canonical)) continue;
    const isAscii = /^[A-Za-z0-9_.\-\s]+$/.test(alias);
    const re = isAscii
      ? new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(alias)}(?![A-Za-z0-9])`, "gi")
      : new RegExp(escapeRegExp(alias), "g");
    if (re.test(text)) {
      text = text.replace(re, canonical);
      repairs.push({ from: alias, to: canonical, source: "alias_store" });
    }
  }
  return text;
}

function applyContextAsrRules(
  maskedText: string,
  contextText: string,
  rawPrompt: string,
  repairs: SpokenIntentRepair[],
): string {
  let text = maskedText;

  // PPT -> QQ only in messaging/chat context or when QQ is active without PowerPoint context
  const hasMsgCue = MESSAGING_CUE_RE.test(text) || MESSAGING_CUE_RE.test(rawPrompt);
  const hasQqContext = /\bqq\b/i.test(contextText);
  const hasPptContext = PRESENTATION_CONTEXT_RE.test(text) || PRESENTATION_CONTEXT_RE.test(contextText);
  if (/(?<![A-Za-z0-9])PPT(?![A-Za-z0-9])/i.test(text) && !hasPptContext && (hasMsgCue || hasQqContext)) {
    text = text.replace(/(?<![A-Za-z0-9])PPT(?![A-Za-z0-9])/gi, (matched) => {
      repairs.push({ from: matched, to: "QQ", source: "context_rule" });
      return "QQ";
    });
  }

  // 反中立 / 反重里 / 泛重力 -> 反重力
  text = text.replace(/反中立|反重里|泛重力/g, (matched) => {
    repairs.push({ from: matched, to: "反重力", source: "context_rule" });
    return "反重力";
  });

  // 口袋子 / 口代子 / 扣代子 -> Codex
  const hasCodexContext = /\bcodex\b/i.test(contextText) || CODING_AGENT_CUE_RE.test(text);
  if (hasCodexContext) {
    text = text.replace(/口袋子|口代子|扣代子/g, (matched) => {
      repairs.push({ from: matched, to: "Codex", source: "context_rule" });
      return "Codex";
    });
  }

  // 零息 / 凌犀 / 灵西 -> 灵犀 (skip finance phrases like 零息分期)
  if (!FINANCE_CONTEXT_RE.test(text) && !FINANCE_CONTEXT_RE.test(rawPrompt)) {
    text = text.replace(/零息|凌犀|灵西/g, (matched) => {
      repairs.push({ from: matched, to: "灵犀", source: "context_rule" });
      return "灵犀";
    });
  }

  return text;
}

function applyPhoneticContextRepair(
  maskedText: string,
  canonicalPool: string[],
  repairs: SpokenIntentRepair[],
): string {
  const byPhonetic = new Map<string, Set<string>>();
  for (const rawCanon of canonicalPool) {
    const canon = rawCanon.trim();
    if (canon.length < 2 || canon.length > 12) continue;
    if (!/[\u4e00-\u9fff]/.test(canon)) continue;
    const pk = toPhoneticKey(canon);
    if (!pk) continue;
    let set = byPhonetic.get(pk);
    if (!set) {
      set = new Set<string>();
      byPhonetic.set(pk, set);
    }
    set.add(canon);
  }
  if (byPhonetic.size === 0) return maskedText;

  // Keep only unambiguous phonetic keys
  const uniqueByPhonetic = new Map<string, string>();
  const lengths = new Set<number>();
  for (const [pk, set] of byPhonetic.entries()) {
    if (set.size !== 1) continue;
    const canon = [...set][0]!;
    uniqueByPhonetic.set(pk, canon);
    if (canon.length >= 2 && canon.length <= 6) lengths.add(canon.length);
  }
  if (uniqueByPhonetic.size === 0) return maskedText;

  let text = maskedText;
  const sortedLens = [...lengths].sort((a, b) => b - a);
  for (const len of sortedLens) {
    const re = new RegExp(`[\\u4e00-\\u9fff]{${len}}`, "g");
    text = text.replace(re, (span) => {
      if (CJK_STOPWORDS.has(span)) return span;
      const pk = toPhoneticKey(span);
      const canon = uniqueByPhonetic.get(pk);
      if (!canon) return span;
      if (normalizeTargetText(span) === normalizeTargetText(canon)) return span;
      repairs.push({ from: span, to: canon, source: "phonetic_context" });
      return canon;
    });
  }
  return text;
}

export function normalizeSpokenIntent(
  rawPrompt: string,
  context?: SpokenIntentContext,
): SpokenIntentResult {
  const raw = String(rawPrompt ?? "").trim();
  if (!raw) {
    return {
      rawPrompt: raw,
      normalizedPrompt: "",
      repairs: [],
      strippedFillers: [],
      isPureCorrection: false,
    };
  }

  let learnedAlias: TargetAliasEntry | undefined;
  let working = raw;
  let isPureCorrection = false;

  const correction = extractAliasCorrection(raw);
  if (correction) {
    isPureCorrection = correction.isPureCorrection;
    if (context?.autoLearnCorrections) {
      learnedAlias = learnTargetAlias(correction.spoken, correction.canonical, {
        storePath: context.aliasStorePath ?? DEFAULT_TARGET_ALIASES_PATH,
      });
    }
    if (!correction.isPureCorrection) {
      const idx = raw.indexOf(correction.matchedText);
      if (idx >= 0) {
        working = trimEdgePunct(
          `${raw.slice(0, idx)} ${raw.slice(idx + correction.matchedText.length)}`.replace(
            /^(?:记住|以后|下次)\s*/,
            "",
          ),
        );
      }
    }
  }

  const aliases: TargetAliasStore | undefined =
    context?.aliasStorePath && learnedAlias
      ? loadTargetAliases(context.aliasStorePath)
      : context?.aliases ?? (context?.aliasStorePath ? loadTargetAliases(context.aliasStorePath) : undefined);

  const { masked, spans } = maskProtectedSpans(working);
  const { text: fillerStripped, stripped: strippedFillers } = stripSpokenFillers(masked);
  const repairs: SpokenIntentRepair[] = [];

  let repaired = fillerStripped;
  if (aliases && Object.keys(aliases.entries).length > 0) {
    repaired = applyAliasStoreReplacements(repaired, aliases, repairs);
  }

  const contextText = [
    context?.activeWindowTitle ?? "",
    ...(context?.activeApps ?? []),
    ...(context?.candidates ?? []),
    ...(context?.projectNames ?? []),
  ].join(" ");
  repaired = applyContextAsrRules(repaired, contextText, raw, repairs);

  const canonicalPool = [
    ...(context?.projectNames ?? DEFAULT_SPOKEN_PROJECT_NAMES),
    ...(context?.activeApps ?? []),
    ...(context?.candidates ?? []),
  ];
  repaired = applyPhoneticContextRepair(repaired, canonicalPool, repairs);

  const unmasked = unmaskProtectedSpans(repaired, spans).trim();
  const normalizedPrompt = unmasked || raw;

  return {
    rawPrompt: raw,
    normalizedPrompt,
    repairs,
    strippedFillers,
    ...(learnedAlias ? { learnedAlias } : {}),
    isPureCorrection,
  };
}
