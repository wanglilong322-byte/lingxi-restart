import fs from "node:fs";
import path from "node:path";

export interface TargetAliasEntry {
  alias: string;
  canonical: string;
  app?: string;
  updatedAt: string;
}

export interface TargetAliasStore {
  version: 1;
  entries: Record<string, TargetAliasEntry>;
}

export interface TargetResolutionResult {
  status: "resolved" | "ambiguous" | "not_found";
  rawQuery: string;
  canonical?: string;
  source?: "exact" | "alias_store" | "phonetic";
  confidence?: number;
  candidates: string[];
  reason?: string;
}

export const DEFAULT_TARGET_ALIASES_PATH = path.join(process.cwd(), "data", "target-aliases.json");

const zhPinyinCollator = new Intl.Collator("zh-CN-u-co-pinyin");

// Standard GB2312/ICU Pinyin boundary table: [firstCharInCollatorOrder, syllable]
// Used strictly with Node 24's built-in ICU zh-CN-u-co-pinyin collator (zero external deps).
const PINYIN_BOUNDARIES: ReadonlyArray<readonly [string, string]> = [
  ["阿", "a"], ["哎", "ai"], ["安", "an"], ["昂", "ang"], ["凹", "ao"],
  ["八", "ba"], ["白", "bai"], ["班", "ban"], ["帮", "bang"], ["包", "bao"], ["杯", "bei"], ["奔", "ben"], ["崩", "beng"], ["逼", "bi"], ["边", "bian"], ["标", "biao"], ["憋", "bie"], ["宾", "bin"], ["冰", "bing"], ["拨", "bo"], ["不", "bu"],
  ["擦", "ca"], ["猜", "cai"], ["参", "can"], ["仓", "cang"], ["操", "cao"], ["册", "ce"], ["层", "ceng"], ["叉", "cha"], ["拆", "chai"], ["搀", "chan"], ["昌", "chang"], ["抄", "chao"], ["车", "che"], ["抻", "chen"], ["撑", "cheng"], ["吃", "chi"], ["充", "chong"], ["抽", "chou"], ["出", "chu"], ["揣", "chuai"], ["川", "chuan"], ["窗", "chuang"], ["吹", "chui"], ["春", "chun"], ["戳", "chuo"], ["疵", "ci"], ["从", "cong"], ["凑", "cou"], ["粗", "cu"], ["窜", "cuan"], ["催", "cui"], ["村", "cun"], ["撮", "cuo"],
  ["搭", "da"], ["呆", "dai"], ["丹", "dan"], ["当", "dang"], ["刀", "dao"], ["得", "de"], ["灯", "deng"], ["低", "di"], ["掂", "dian"], ["雕", "diao"], ["爹", "die"], ["丁", "ding"], ["丢", "diu"], ["东", "dong"], ["兜", "dou"], ["督", "du"], ["端", "duan"], ["堆", "dui"], ["蹲", "dun"], ["多", "duo"],
  ["鹅", "e"], ["恩", "en"], ["儿", "er"],
  ["发", "fa"], ["帆", "fan"], ["方", "fang"], ["飞", "fei"], ["分", "fen"], ["风", "feng"], ["佛", "fo"], ["否", "fou"], ["夫", "fu"],
  ["噶", "ga"], ["该", "gai"], ["干", "gan"], ["冈", "gang"], ["高", "gao"], ["戈", "ge"], ["给", "gei"], ["根", "gen"], ["更", "geng"], ["工", "gong"], ["沟", "gou"], ["孤", "gu"], ["瓜", "gua"], ["乖", "guai"], ["关", "guan"], ["光", "guang"], ["归", "gui"], ["滚", "gun"], ["锅", "guo"],
  ["哈", "ha"], ["骸", "hai"], ["酣", "han"], ["夯", "hang"], ["蒿", "hao"], ["呵", "he"], ["黑", "hei"], ["痕", "hen"], ["亨", "heng"], ["轰", "hong"], ["侯", "hou"], ["呼", "hu"], ["花", "hua"], ["怀", "huai"], ["欢", "huan"], ["荒", "huang"], ["灰", "hui"], ["昏", "hun"], ["豁", "huo"],
  ["机", "ji"], ["家", "jia"], ["尖", "jian"], ["江", "jiang"], ["交", "jiao"], ["阶", "jie"], ["巾", "jin"], ["京", "jing"], ["炯", "jiong"], ["揪", "jiu"], ["居", "ju"], ["娟", "juan"], ["决", "jue"], ["军", "jun"],
  ["喀", "ka"], ["开", "kai"], ["刊", "kan"], ["康", "kang"], ["考", "kao"], ["苛", "ke"], ["肯", "ken"], ["坑", "keng"], ["空", "kong"], ["抠", "kou"], ["枯", "ku"], ["夸", "kua"], ["快", "kuai"], ["宽", "kuan"], ["筐", "kuang"], ["亏", "kui"], ["坤", "kun"], ["扩", "kuo"],
  ["垃", "la"], ["来", "lai"], ["兰", "lan"], ["郎", "lang"], ["捞", "lao"], ["勒", "le"], ["雷", "lei"], ["楞", "leng"], ["哩", "li"], ["连", "lian"], ["凉", "liang"], ["辽", "liao"], ["列", "lie"], ["邻", "lin"], ["灵", "ling"], ["溜", "liu"], ["龙", "long"], ["娄", "lou"], ["卢", "lu"], ["驴", "lv"], ["峦", "luan"], ["掠", "lve"], ["抡", "lun"], ["罗", "luo"],
  ["妈", "ma"], ["埋", "mai"], ["慢", "man"], ["忙", "mang"], ["猫", "mao"], ["枚", "mei"], ["门", "men"], ["蒙", "meng"], ["眯", "mi"], ["棉", "mian"], ["喵", "miao"], ["灭", "mie"], ["民", "min"], ["名", "ming"], ["谬", "miu"], ["摸", "mo"], ["谋", "mou"], ["母", "mu"],
  ["拿", "na"], ["乃", "nai"], ["男", "nan"], ["囊", "nang"], ["挠", "nao"], ["呢", "ne"], ["内", "nei"], ["嫩", "nen"], ["能", "neng"], ["妮", "ni"], ["年", "nian"], ["娘", "niang"], ["鸟", "niao"], ["捏", "nie"], ["您", "nin"], ["宁", "ning"], ["牛", "niu"], ["农", "nong"], ["奴", "nu"], ["女", "nv"], ["暖", "nuan"], ["虐", "nve"], ["挪", "nuo"],
  ["哦", "o"], ["欧", "ou"],
  ["啪", "pa"], ["拍", "pai"], ["潘", "pan"], ["乓", "pang"], ["抛", "pao"], ["呸", "pei"], ["喷", "pen"], ["烹", "peng"], ["批", "pi"], ["偏", "pian"], ["飘", "piao"], ["瞥", "pie"], ["拼", "pin"], ["乒", "ping"], ["坡", "po"], ["剖", "pou"], ["扑", "pu"],
  ["期", "qi"], ["掐", "qia"], ["千", "qian"], ["枪", "qiang"], ["悄", "qiao"], ["切", "qie"], ["钦", "qin"], ["青", "qing"], ["穷", "qiong"], ["丘", "qiu"], ["区", "qu"], ["圈", "quan"], ["缺", "que"], ["群", "qun"],
  ["然", "ran"], ["瓤", "rang"], ["饶", "rao"], ["惹", "re"], ["人", "ren"], ["扔", "reng"], ["日", "ri"], ["荣", "rong"], ["揉", "rou"], ["如", "ru"], ["软", "ruan"], ["蕊", "rui"], ["润", "run"], ["若", "ruo"],
  ["撒", "sa"], ["腮", "sai"], ["三", "san"], ["桑", "sang"], ["搔", "sao"], ["色", "se"], ["森", "sen"], ["僧", "seng"], ["杀", "sha"], ["筛", "shai"], ["山", "shan"], ["伤", "shang"], ["梢", "shao"], ["奢", "she"], ["申", "shen"], ["升", "sheng"], ["尸", "shi"], ["收", "shou"], ["书", "shu"], ["刷", "shua"], ["衰", "shuai"], ["栓", "shuan"], ["双", "shuang"], ["谁", "shui"], ["顺", "shun"], ["说", "shuo"], ["丝", "si"], ["松", "song"], ["搜", "sou"], ["苏", "su"], ["酸", "suan"], ["虽", "sui"], ["孙", "sun"], ["唆", "suo"],
  ["塌", "ta"], ["胎", "tai"], ["坍", "tan"], ["汤", "tang"], ["涛", "tao"], ["特", "te"], ["腾", "teng"], ["梯", "ti"], ["天", "tian"], ["挑", "tiao"], ["贴", "tie"], ["厅", "ting"], ["通", "tong"], ["偷", "tou"], ["凸", "tu"], ["湍", "tuan"], ["推", "tui"], ["吞", "tun"], ["拖", "tuo"],
  ["挖", "wa"], ["歪", "wai"], ["弯", "wan"], ["汪", "wang"], ["危", "wei"], ["温", "wen"], ["翁", "weng"], ["窝", "wo"], ["乌", "wu"],
  ["昔", "xi"], ["瞎", "xia"], ["先", "xian"], ["香", "xiang"], ["消", "xiao"], ["歇", "xie"], ["心", "xin"], ["星", "xing"], ["凶", "xiong"], ["休", "xiu"], ["虚", "xu"], ["宣", "xuan"], ["靴", "xue"], ["勋", "xun"],
  ["压", "ya"], ["烟", "yan"], ["央", "yang"], ["腰", "yao"], ["椰", "ye"], ["一", "yi"], ["因", "yin"], ["应", "ying"], ["哟", "yo"], ["拥", "yong"], ["优", "you"], ["迂", "yu"], ["渊", "yuan"], ["约", "yue"], ["晕", "yun"],
  ["匝", "za"], ["栽", "zai"], ["簪", "zan"], ["脏", "zang"], ["遭", "zao"], ["则", "ze"], ["贼", "zei"], ["怎", "zen"], ["增", "zeng"], ["渣", "zha"], ["摘", "zhai"], ["粘", "zhan"], ["张", "zhang"], ["招", "zhao"], ["遮", "zhe"], ["真", "zhen"], ["争", "zheng"], ["之", "zhi"], ["中", "zhong"], ["州", "zhou"], ["朱", "zhu"], ["抓", "zhua"], ["拽", "zhuai"], ["专", "zhuan"], ["庄", "zhuang"], ["追", "zhui"], ["谆", "zhun"], ["捉", "zhuo"], ["兹", "zi"], ["宗", "zong"], ["邹", "zou"], ["租", "zu"], ["钻", "zuan"], ["嘴", "zui"], ["尊", "zun"], ["昨", "zuo"],
];

const CN_DIGIT_MAP: Readonly<Record<string, string>> = {
  "零": "0",
  "〇": "0",
  "一": "1",
  "壹": "1",
  "二": "2",
  "两": "2",
  "三": "3",
  "四": "4",
  "五": "5",
  "六": "6",
  "七": "7",
  "八": "8",
  "九": "9",
};

function cjkCharToPinyin(ch: string): string {
  const mappedDigit = CN_DIGIT_MAP[ch];
  if (mappedDigit) return mappedDigit;
  if (zhPinyinCollator.compare(ch, PINYIN_BOUNDARIES[0]![0]) < 0) return ch;
  let lo = 0;
  let hi = PINYIN_BOUNDARIES.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = zhPinyinCollator.compare(ch, PINYIN_BOUNDARIES[mid]![0]);
    if (cmp >= 0) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return PINYIN_BOUNDARIES[best]![1];
}

function collapseMandarinFuzzy(syl: string): string {
  let s = syl;
  if (s.startsWith("zh")) s = `z${s.slice(2)}`;
  else if (s.startsWith("ch")) s = `c${s.slice(2)}`;
  else if (s.startsWith("sh")) s = `s${s.slice(2)}`;
  if (s.endsWith("ing")) s = `${s.slice(0, -3)}in`;
  else if (s.endsWith("eng")) s = `${s.slice(0, -3)}en`;
  else if (s.endsWith("ang")) s = `${s.slice(0, -3)}an`;
  return s;
}

function normalizeAsciiPhonetic(token: string): string {
  let s = token.toLowerCase();
  s = s.replace(/ph/g, "f");
  s = s.replace(/ew|iu|yu|ou/g, "u");
  s = s.replace(/[cq]/g, "k");
  s = s.replace(/z/g, "s");
  s = s.replace(/v/g, "w");
  if (s.length >= 3 && s.endsWith("e")) {
    s = s.slice(0, -1);
  }
  s = s.replace(/([a-z])\1+/g, "$1");
  return s;
}

export function normalizeTargetText(s: string): string {
  return String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s"'“”‘’`·•\-—_()（）\[\]【】<>《》,，.。!！?？:：;；/\\|]/g, "");
}

export function toPhoneticKey(s: string): string {
  const nfkc = String(s ?? "").normalize("NFKC").toLowerCase();
  const out: string[] = [];
  let asciiBuf = "";
  const flushAscii = () => {
    if (!asciiBuf) return;
    out.push(normalizeAsciiPhonetic(asciiBuf));
    asciiBuf = "";
  };
  for (const ch of nfkc) {
    if (/[\u4e00-\u9fff\u3007]/.test(ch)) {
      flushAscii();
      const syl = cjkCharToPinyin(ch);
      out.push(/^\d$/.test(syl) ? syl : normalizeAsciiPhonetic(collapseMandarinFuzzy(syl)));
    } else if (/[a-z]/.test(ch)) {
      asciiBuf += ch;
    } else if (/[0-9]/.test(ch)) {
      flushAscii();
      out.push(ch);
    } else {
      flushAscii();
    }
  }
  flushAscii();
  // Smooth common CN->EN transliteration endings like "miusi02" -> "mus02"
  return out.join("").replace(/si(?=\d|$)/g, "s");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshtein(a, b) / maxLen;
}

export function phoneticSimilarity(a: string, b: string): number {
  const pa = toPhoneticKey(a);
  const pb = toPhoneticKey(b);
  return pa && pb ? similarity(pa, pb) : 0;
}

function candidateMatchForms(candidate: string): string[] {
  const forms = new Set<string>();
  const trimmed = String(candidate ?? "").trim();
  if (!trimmed) return [];
  forms.add(trimmed);
  for (const part of trimmed.split(/[—–|\-]/)) {
    const p = part.trim();
    if (p) forms.add(p);
  }
  const parenMatches = trimmed.matchAll(/[（(]([^（）()]+)[）)]/g);
  for (const m of parenMatches) {
    const inner = (m[1] ?? "").trim();
    if (inner) forms.add(inner);
  }
  const stripped = trimmed.replace(/[（(][^（）()]*[）)]/g, "").trim();
  if (stripped) forms.add(stripped);
  return [...forms];
}

export function chatTitlesMatch(activeTitle: string, canonical: string): boolean {
  const normActive = normalizeTargetText(activeTitle);
  const normCanon = normalizeTargetText(canonical);
  if (!normActive || !normCanon) return false;
  if (normActive === normCanon) return true;
  const activeForms = candidateMatchForms(activeTitle).map(normalizeTargetText).filter(Boolean);
  const canonForms = candidateMatchForms(canonical).map(normalizeTargetText).filter(Boolean);
  for (const af of activeForms) {
    if (canonForms.includes(af)) return true;
  }
  return false;
}

export function loadTargetAliases(storePath = DEFAULT_TARGET_ALIASES_PATH): TargetAliasStore {
  try {
    if (!fs.existsSync(storePath)) {
      return { version: 1, entries: {} };
    }
    const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as Partial<TargetAliasStore>;
    if (raw && typeof raw.entries === "object" && raw.entries !== null) {
      return { version: 1, entries: raw.entries as Record<string, TargetAliasEntry> };
    }
  } catch {
    // ignore corrupt/missing alias file and return empty store
  }
  return { version: 1, entries: {} };
}

export function saveTargetAliases(storePath: string, store: TargetAliasStore): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
}

export function learnTargetAlias(
  spokenOrWrong: string,
  canonical: string,
  options?: { app?: string; storePath?: string },
): TargetAliasEntry {
  const storePath = options?.storePath ?? DEFAULT_TARGET_ALIASES_PATH;
  const key = normalizeTargetText(spokenOrWrong);
  const cleanCanonical = String(canonical ?? "").trim();
  if (!key || !cleanCanonical) {
    throw new Error("EMPTY_ALIAS_OR_CANONICAL");
  }
  const store = loadTargetAliases(storePath);
  const entry: TargetAliasEntry = {
    alias: String(spokenOrWrong).trim(),
    canonical: cleanCanonical,
    ...(options?.app ? { app: options.app } : {}),
    updatedAt: new Date().toISOString(),
  };
  store.entries[key] = entry;
  saveTargetAliases(storePath, store);
  return entry;
}

export function extractRequestedSendTarget(prompt: string): { app?: string; rawTarget: string } | null {
  const p = String(prompt ?? "").trim();
  if (!p) return null;

  // 1) Quoted target after send verb: 发给QQ里的“我的手机” / 发到QQ的"我的受机" / 分享给“MUSE-02”
  const quotedRe =
    /(?:发给|发送到|分享给|发到)\s*(?:(QQ|微信|WeChat|MUSE|灵犀)\s*(?:里的?|中的?|的)?\s*)?[“"「『]([^”"」』]+)[”"」』]/i;
  const qm = quotedRe.exec(p);
  if (qm?.[2]) {
    return {
      ...(qm[1] ? { app: qm[1] } : {}),
      rawTarget: qm[2].trim(),
    };
  }

  // 2) Unquoted target after send verb up to punctuation / clause boundary
  const unquotedRe =
    /(?:发给|发送到|分享给|发到)\s*(?:(?:右边|左边|上面|下面)的?\s*)?(?:(QQ|微信|WeChat)\s*(?:里的?|中的?|的)?\s*)?([^，,。！？!?\n；;]+?)(?=(?:\s*聊天窗口|\s*窗口|\s*里|\s*，|\s*,|\s*。|\s*让它|\s*让他|\s*请它|\s*告诉|$))/i;
  const um = unquotedRe.exec(p);
  if (um?.[2]) {
    const cleaned = um[2].trim().replace(/^(?:右边|左边|刚才)的?/, "").trim();
    if (cleaned) {
      return {
        ...(um[1] ? { app: um[1] } : {}),
        rawTarget: cleaned,
      };
    }
  }

  return null;
}

export function resolveTargetName(
  rawQuery: string,
  candidates: string[],
  options?: { aliases?: TargetAliasStore; threshold?: number; ambiguityMargin?: number },
): TargetResolutionResult {
  const cleanQuery = String(rawQuery ?? "").trim();
  const uniqueCandidates = [...new Set(candidates.map((c) => String(c ?? "").trim()).filter(Boolean))];
  if (!cleanQuery) {
    return {
      status: "not_found",
      rawQuery: cleanQuery,
      candidates: uniqueCandidates,
      reason: "EMPTY_TARGET_QUERY",
    };
  }

  const normQuery = normalizeTargetText(cleanQuery);
  const threshold = options?.threshold ?? 0.72;
  const ambiguityMargin = options?.ambiguityMargin ?? 0.12;

  // Stage 1: Exact normalized / segment match
  const exactHits = uniqueCandidates.filter((c) => chatTitlesMatch(c, cleanQuery));
  if (exactHits.length === 1) {
    return {
      status: "resolved",
      rawQuery: cleanQuery,
      canonical: exactHits[0]!,
      source: "exact",
      confidence: 1.0,
      candidates: uniqueCandidates,
    };
  }
  if (exactHits.length > 1) {
    return {
      status: "ambiguous",
      rawQuery: cleanQuery,
      candidates: exactHits,
      reason: "MULTIPLE_EXACT_MATCHES",
    };
  }

  // Stage 2: Persistent personal alias store lookup
  const aliasEntry = options?.aliases?.entries[normQuery];
  if (aliasEntry?.canonical) {
    if (uniqueCandidates.length === 0) {
      return {
        status: "resolved",
        rawQuery: cleanQuery,
        canonical: aliasEntry.canonical,
        source: "alias_store",
        confidence: 1.0,
        candidates: [],
      };
    }
    const aliasHits = uniqueCandidates.filter((c) => chatTitlesMatch(c, aliasEntry.canonical));
    if (aliasHits.length === 1) {
      return {
        status: "resolved",
        rawQuery: cleanQuery,
        canonical: aliasHits[0]!,
        source: "alias_store",
        confidence: 1.0,
        candidates: uniqueCandidates,
      };
    }
    if (aliasHits.length > 1) {
      return {
        status: "ambiguous",
        rawQuery: cleanQuery,
        candidates: aliasHits,
        reason: "ALIAS_MATCHED_MULTIPLE_CANDIDATES",
      };
    }
    return {
      status: "not_found",
      rawQuery: cleanQuery,
      candidates: uniqueCandidates,
      reason: `ALIAS_TARGET_NOT_IN_CANDIDATES: ${aliasEntry.canonical}`,
    };
  }

  if (uniqueCandidates.length === 0) {
    return {
      status: "not_found",
      rawQuery: cleanQuery,
      candidates: [],
      reason: "NO_CANDIDATES",
    };
  }

  // Stage 3: Phonetic / homophone / mixed CN-EN similarity
  const queryPh = toPhoneticKey(cleanQuery);
  const scored: Array<{ candidate: string; score: number }> = [];
  for (const cand of uniqueCandidates) {
    let bestScore = 0;
    for (const form of candidateMatchForms(cand)) {
      const formNorm = normalizeTargetText(form);
      const formPh = toPhoneticKey(form);
      const sNorm = similarity(normQuery, formNorm);
      const sPh = queryPh && formPh ? similarity(queryPh, formPh) : 0;
      bestScore = Math.max(bestScore, sNorm, sPh);
    }
    if (bestScore >= threshold) {
      scored.push({ candidate: cand, score: bestScore });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      status: "not_found",
      rawQuery: cleanQuery,
      candidates: uniqueCandidates,
      reason: "NO_PHONETIC_MATCH",
    };
  }
  if (scored.length >= 2 && scored[0]!.score - scored[1]!.score < ambiguityMargin) {
    return {
      status: "ambiguous",
      rawQuery: cleanQuery,
      candidates: scored.slice(0, 4).map((s) => s.candidate),
      reason: "AMBIGUOUS_PHONETIC_MATCH",
    };
  }
  return {
    status: "resolved",
    rawQuery: cleanQuery,
    canonical: scored[0]!.candidate,
    source: "phonetic",
    confidence: Number(scored[0]!.score.toFixed(3)),
    candidates: uniqueCandidates,
  };
}
