/**
 * 省考刷题平台 - 多格式智能试卷解析与校对引擎
 * 支持：
 * - 格式 A：标准 JSON 试卷包
 * - 格式 B：行测 TXT / Markdown / 机构复制文本（兼容多风格题号、同行/分行选项、①②③④组合题、资料分析材料绑定、六模块自动归类）
 * - 格式 C：文末或独立参考答案块自动提取与回填
 * - 格式 D：申论 TXT / Markdown（自动识别给定材料、作答要求、分值、字数限制）
 * - 格式 E：PDF 多页文本数组（自动剥离页眉页脚与机构水印）
 */

import { DEFAULT_FJ_SECTIONS, VALID_OPTIONS, normalizeAnswer, validatePaper } from './schema.js';

const SECTION_PATTERNS = [
  { id: 'sec1', name: '政治理论', weight: 0.7, recommendedMinutes: 12, regex: /(?:政治理论|政治常识)/ },
  { id: 'sec2', name: '常识判断', weight: 0.6, recommendedMinutes: 10, regex: /(?:常识判断|公共基础知识)/ },
  { id: 'sec3', name: '言语理解', weight: 0.8, recommendedMinutes: 32, regex: /(?:言语理解(?:与表达)?|语言理解)/ },
  { id: 'sec4', name: '数量关系', weight: 1.0, recommendedMinutes: 12, regex: /(?:数量关系|数学运算|数字推理)/ },
  { id: 'sec5', name: '判断推理', weight: 0.9, recommendedMinutes: 32, regex: /(?:判断推理|图形推理|定义判断|类比推理|逻辑判断)/ },
  { id: 'sec6', name: '资料分析', weight: 1.067, recommendedMinutes: 22, regex: /(?:资料分析)/ },
];

const WATERMARK_LINE_PATTERNS = [
  /^第\s*\d+\s*页(?:\s*[/／共]\s*共?\s*\d+\s*页)?$/,
  /^共\s*\d+\s*页\s*第\s*\d+\s*页$/,
  /^[-—–_=·•\s]*\d+\s*[-—–_=·•\s]*$/,
  /^(?:page|p\.?)\s*\d+(?:\s*(?:of|\/)\s*\d+)?$/i,
  /^\d+\s*\/\s*\d+$/,
  /(?:粉笔公考|粉笔职教|华图教育|中公教育|花生十三|腰果公考|必胜公考|公考雷达|上岸鸭)/,
  /(?:www\.(?:fenbi|huatu|offcn|chinagwy)\.com|https?:\/\/\S+(?:fenbi|huatu|offcn))/i,
  /(?:关注微信公众号|微信扫码|扫码下载|内部资料.*严禁|仅供参考.*版权|严禁翻印|侵权必究)/,
];

function toHalfWidthAscii(str) {
  return String(str || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3000\u00A0]/g, ' ')
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF21-\uFF24]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function isWatermarkOrPageChrome(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed.length > 60) return false;
  return WATERMARK_LINE_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * 预处理原始文本或 PDF 多页文本数组，剥离常见页眉页脚与水印
 * @param {string | string[]} rawInput
 * @returns {{ text: string, isPdfPages: boolean, strippedLines: number }}
 */
export function preprocessRawInput(rawInput) {
  let strippedLines = 0;

  if (Array.isArray(rawInput)) {
    const cleanedPages = rawInput.map((page) =>
      toHalfWidthAscii(page)
        .split('\n')
        .map((l) => l.trimEnd())
    );

    // 统计在 >=3 页顶部/底部重复出现的相同页眉页脚
    const headerFreq = new Map();
    const footerFreq = new Map();
    if (cleanedPages.length >= 3) {
      for (const lines of cleanedPages) {
        const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
        if (nonEmpty.length > 0) {
          const first = nonEmpty[0];
          const last = nonEmpty[nonEmpty.length - 1];
          if (first.length <= 50) headerFreq.set(first, (headerFreq.get(first) || 0) + 1);
          if (last.length <= 50) footerFreq.set(last, (footerFreq.get(last) || 0) + 1);
        }
      }
    }

    const repeatedChrome = new Set();
    const threshold = Math.max(3, Math.ceil(cleanedPages.length * 0.5));
    for (const [line, count] of headerFreq.entries()) {
      if (count >= threshold) repeatedChrome.add(line);
    }
    for (const [line, count] of footerFreq.entries()) {
      if (count >= threshold) repeatedChrome.add(line);
    }

    const mergedLines = [];
    for (const lines of cleanedPages) {
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed && (repeatedChrome.has(trimmed) || isWatermarkOrPageChrome(trimmed))) {
          strippedLines++;
          continue;
        }
        mergedLines.push(line);
      }
      mergedLines.push('');
    }

    return {
      text: mergedLines.join('\n').trim(),
      isPdfPages: true,
      strippedLines,
    };
  }

  const normalized = toHalfWidthAscii(rawInput || '');
  const lines = normalized.split('\n');
  const kept = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && isWatermarkOrPageChrome(trimmed)) {
      strippedLines++;
      continue;
    }
    kept.push(line);
  }

  return {
    text: kept.join('\n').trim(),
    isPdfPages: false,
    strippedLines,
  };
}

/**
 * 独立参考答案提取器（格式 C）
 * 支持：
 * - 区间分组：`1-5 ABCDA 6-10 BCDAC`、`1～5：A B C D A`
 * - 逐题标号：`1.A 2.B 3、C (4)D 【5】A 第6题：B`
 * - 答案解析块：`1.【答案】A 【解析】...`
 * - 表格行：`| 1 | A | 2 | B |`
 * - 纯字母串：`ABCDABDC...` 或空格分隔 `A B C D ...`
 *
 * @param {string} text
 * @param {number} [totalCount]
 * @returns {{ answers: Record<number, string>, analyses: Record<number, string>, count: number, formatDetected: string }}
 */
export function extractAnswerKey(text, totalCount = 0) {
  const cleaned = toHalfWidthAscii(text || '').trim();
  const answers = {};
  const analyses = {};

  if (!cleaned) {
    return { answers, analyses, count: 0, formatDetected: 'empty' };
  }

  // 1) 先检测带【答案】/参考答案/解析的逐题解析块
  const detailedBlockRegex =
    /(?:^|\n)\s*(?:\*{0,2})?(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[.、．)）:：\s]*(?:\*{0,2})?\s*(?:【?\s*(?:参考|正确)?答案\s*】?|答案)\s*[:：]?\s*([ABCD])(?![A-Za-z])/gi;
  let detailedMatches = 0;
  let m;
  while ((m = detailedBlockRegex.exec(cleaned)) !== null) {
    const qid = Number(m[1]);
    const ans = m[2].toUpperCase();
    if (qid > 0 && (!totalCount || qid <= totalCount + 20)) {
      answers[qid] = ans;
      detailedMatches++;
    }
  }

  // 同时提取解析内容
  if (detailedMatches > 0) {
    const blockSplitter = /(?=(?:^|\n)\s*(?:\*{0,2})?(?:第\s*)?\d{1,3}\s*(?:题)?\s*[.、．)）:：\s]*(?:\*{0,2})?\s*(?:【?\s*(?:参考|正确)?答案\s*】?|答案))/g;
    const blocks = cleaned.split(blockSplitter);
    for (const blk of blocks) {
      const qMatch = blk.match(/^\s*(?:\*{0,2})?(?:第\s*)?(\d{1,3})/);
      const aMatch = blk.match(/(?:【?\s*解析\s*】?|解析)\s*[:：]?\s*([\s\S]+)/);
      if (qMatch && aMatch) {
        const qid = Number(qMatch[1]);
        const analysisText = aMatch[1].trim();
        if (analysisText) analyses[qid] = analysisText;
      }
    }
    return {
      answers,
      analyses,
      count: Object.keys(answers).length,
      formatDetected: 'detailed-blocks',
    };
  }

  // 2) 区间分组形式：1-5 ABCDA / 1～5：A B C D A / 6—10. BCDAC
  const rangeRegex = /(\d{1,3})\s*[-~～—–至]\s*(\d{1,3})\s*(?:题)?\s*[.、．:：\s]*([ABCD](?:\s*[ABCD])*)/gi;
  let rangeHits = 0;
  while ((m = rangeRegex.exec(cleaned)) !== null) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    const letters = m[3].replace(/\s+/g, '').toUpperCase();
    if (start > 0 && end >= start && end - start + 1 <= 50 && letters.length > 0) {
      const len = Math.min(end - start + 1, letters.length);
      for (let i = 0; i < len; i++) {
        answers[start + i] = letters[i];
      }
      rangeHits += len;
    }
  }
  if (rangeHits > 0) {
    return {
      answers,
      analyses,
      count: Object.keys(answers).length,
      formatDetected: 'range-groups',
    };
  }

  // 3) Markdown 表格或标号配对：`1.A 2.B` `答案：1.B 2、B` `(1)A` `【1】B` `第1题C` `| 1 | A |`
  const pairInput = cleaned
    .replace(/(?:^|\n)\s*(?:【\s*(?:参考|标准|正确)?答案\s*】|(?:参考|标准|正确)?答案)\s*[:：]?\s*/gi, '\n')
    .trim();
  const pairPatterns = [
    /\|\s*(\d{1,3})\s*\|\s*([ABCD])\s*(?=\|)/gi,
    /(?:^|[\s,，;；|:：])(?:第\s*)?(?:\(|（|【)?(\d{1,3})(?:\)|）|】|题)?\s*[.、．:：\-—)）]?\s*([ABCD])(?=$|[\s,，;；|.\d])/gi,
  ];

  for (const pattern of pairPatterns) {
    let hits = 0;
    while ((m = pattern.exec(pairInput)) !== null) {
      const qid = Number(m[1]);
      const ans = m[2].toUpperCase();
      if (qid > 0 && qid <= 300) {
        answers[qid] = ans;
        hits++;
      }
    }
    if (hits >= 2 || (hits === 1 && pairInput.length < 30)) {
      return {
        answers,
        analyses,
        count: Object.keys(answers).length,
        formatDetected: 'numbered-pairs',
      };
    }
  }

  // 4) 纯字母串（如 120 个连续 ABCD 或空格/换行分隔的纯 ABCD 序列）
  const strippedHeaders = cleaned
    .replace(/^(?:【?\s*(?:参考|标准)?答案\s*】?|答案)\s*[:：]?/i, '')
    .trim();
  const nonWsChars = strippedHeaders.replace(/[\s,，、;；|/-]+/g, '');
  if (/^[ABCD]{3,}$/i.test(nonWsChars)) {
    const upper = nonWsChars.toUpperCase();
    const limit = totalCount > 0 ? Math.min(upper.length, totalCount) : upper.length;
    for (let i = 0; i < limit; i++) {
      answers[i + 1] = upper[i];
    }
    return {
      answers,
      analyses,
      count: Object.keys(answers).length,
      formatDetected: 'pure-letters',
    };
  }

  return { answers, analyses, count: 0, formatDetected: 'unknown' };
}

/**
 * 自动判断文本属于行测还是申论
 */
function detectSubject(text) {
  const shenlunSignals = [
    /给定(?:材料|资料)/,
    /(?:作答要求|申论要求)/,
    /不超过\s*\d{2,4}\s*字/,
    /\d{3,4}\s*[-~～—至]\s*\d{3,4}\s*字/,
    /(?:满分|共|（|\()\s*(?:15|20|25|30|35|40|50)\s*分/,
    /申论/,
  ];
  let shenlunScore = 0;
  for (const re of shenlunSignals) {
    if (re.test(text)) shenlunScore += 2;
  }

  // 检测 A/B/C/D 选项密度
  const optionLineHits = (text.match(/(?:^|\n)\s*[ABCD]\s*[.、．)）]/g) || []).length;
  const inlineOptionHits = (text.match(/A\s*[.、．)）][\s\S]{1,80}?B\s*[.、．)）][\s\S]{1,80}?C\s*[.、．)）]/g) || []).length;
  const xingceScore = optionLineHits + inlineOptionHits * 3;

  if (shenlunScore >= 4 && xingceScore < 4) return 'shenlun';
  if (xingceScore >= 3) return 'xingce';
  return shenlunScore >= 2 ? 'shenlun' : 'xingce';
}

/**
 * 识别行测六大模块标题行
 */
function matchSectionHeader(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 48) return null;
  // 排除普通题干句子（通常含句号/问号且较长）
  if (/[？?。]$/.test(trimmed) && trimmed.length > 18) return null;

  const isHeadingShape =
    /^(?:#{1,4}\s*|【|第[一二三四五六1-6]部分|[一二三四五六]、|\*{2})/.test(trimmed) || trimmed.length <= 16;
  if (!isHeadingShape) return null;

  for (const sec of SECTION_PATTERNS) {
    if (sec.regex.test(trimmed)) {
      return {
        id: sec.id,
        name: sec.name,
        title: trimmed.replace(/^#+\s*|\*{2}/g, '').trim(),
        weight: sec.weight,
        recommendedMinutes: sec.recommendedMinutes,
      };
    }
  }
  return null;
}

/**
 * 识别资料分析/阅读理解材料头
 */
function matchMaterialHeader(line) {
  const trimmed = line.trim().replace(/^#+\s*|\*{2}/g, '');
  if (!trimmed) return null;

  // 例如：根据以下资料，回答106～110题 / 根据所给材料，回答第111-115题
  const rangeMatch = trimmed.match(
    /(?:根据|阅读|所给).{0,16}(?:资料|材料|图表|文字).{0,10}回答(?:第)?\s*(\d{1,3})\s*[-~～—–至、]\s*(\d{1,3})\s*题/
  );
  if (rangeMatch) {
    return {
      title: trimmed,
      start: Number(rangeMatch[1]),
      end: Number(rangeMatch[2]),
      keepLineAsBody: false,
    };
  }

  // 例如：【材料一】 / 材料1 / 资料一 / 所给资料如下
  const simpleMatch = trimmed.match(
    /^(?:【\s*)?(?:(?:给定)?(?:材料|资料)\s*[一二三四五六七八九十\d]+|所给(?:材料|资料)如下)(?:\s*】)?[:：]?$/
  );
  if (simpleMatch) {
    return {
      title: trimmed.replace(/[【】]/g, ''),
      start: null,
      end: null,
      keepLineAsBody: false,
    };
  }

  // 例如：材料一：2025年全省GDP...（材料头与正文同行）
  const inlineMat = trimmed.match(/^(?:【\s*)?((?:给定)?(?:材料|资料)\s*[一二三四五六七八九十\d]+)(?:\s*】)?\s*[:：]\s*(.+)$/);
  if (inlineMat && inlineMat[2].length > 15) {
    return {
      title: inlineMat[1],
      start: null,
      end: null,
      keepLineAsBody: true,
      initialBody: inlineMat[2],
    };
  }

  return null;
}

/**
 * 匹配题号开头
 * 兼容：1. / 1、 / 1． / 1) / 1） / (1) / （1） / 【1】 / 第1题
 */
function matchQuestionStart(line) {
  const cleaned = line.trim().replace(/^#{1,4}\s*/, '').replace(/^\*{1,2}/, '');
  if (!cleaned) return null;

  // 排除像 "2025年..." 或 "1.5%" 或 "1-5 ABCDA"
  if (/^\d{4}\s*年/.test(cleaned)) return null;
  if (/^\d+\.\d+[%％万亿元人]/.test(cleaned)) return null;
  if (/^\d{1,3}\s*[-~～—]\s*\d{1,3}\s+[ABCD]{2,}/i.test(cleaned)) return null;

  const patterns = [
    /^第\s*(\d{1,3})\s*题\s*[.、．:：)）]?\s*(.*)$/,
    /^[（(【]\s*(\d{1,3})\s*[）)】]\s*[.、．:：]?\s*(.*)$/,
    /^(\d{1,3})\s*[.、．)）]\s*(.*)$/,
  ];

  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m) {
      const num = Number(m[1]);
      if (num >= 1 && num <= 300) {
        const rest = (m[2] || '').replace(/^\*{1,2}/, '').trim();
        return { num, rest };
      }
    }
  }
  return null;
}

/**
 * 从一行或多选项混合行中提取 A/B/C/D 选项
 * 返回 null 表示该行不包含选项开头
 */
function parseOptionsFromLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // 情况 1：行内有多个带标点选项（如 "A. 苹果 B. 香蕉 C. 橘子 D. 西瓜" 或 "(A) 甲  (B) 乙" 或 "A、甲  B、乙"）
  const multiPunctRegex = /(?:^|[\s\t])(?:[(（]\s*([ABCD])\s*[)）]|([ABCD])\s*[.、．)）:：])\s*/g;
  const punctHits = [];
  let m;
  while ((m = multiPunctRegex.exec(trimmed)) !== null) {
    const letter = m[1] || m[2];
    punctHits.push({
      letter,
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }

  if (punctHits.length > 0 && punctHits[0].start === 0) {
    // 验证字母大致递增且无明显乱序干扰
    const ordered = [];
    let lastCode = 64;
    for (const hit of punctHits) {
      const code = hit.letter.charCodeAt(0);
      if (code > lastCode) {
        ordered.push(hit);
        lastCode = code;
      }
    }
    if (ordered.length > 0) {
      const result = [];
      for (let i = 0; i < ordered.length; i++) {
        const cur = ordered[i];
        const nextStart = i + 1 < ordered.length ? ordered[i + 1].start : trimmed.length;
        const text = trimmed.slice(cur.contentStart, nextStart).trim();
        result.push({ letter: cur.letter, text });
      }
      return result;
    }
  }

  // 情况 2：无标点、纯空格分隔的同行选项（如 "A 12%   B 15%   C 18%   D 21%"）
  const multiSpaceRegex = /(?:^|\s{2,})([ABCD])\s+(?=\S)/g;
  const spaceHits = [];
  while ((m = multiSpaceRegex.exec(trimmed)) !== null) {
    spaceHits.push({
      letter: m[1],
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }
  if (spaceHits.length >= 2 && spaceHits[0].start === 0) {
    const ordered = [];
    let lastCode = 64;
    for (const hit of spaceHits) {
      const code = hit.letter.charCodeAt(0);
      if (code > lastCode) {
        ordered.push(hit);
        lastCode = code;
      }
    }
    if (ordered.length >= 2) {
      const result = [];
      for (let i = 0; i < ordered.length; i++) {
        const cur = ordered[i];
        const nextStart = i + 1 < ordered.length ? ordered[i + 1].start : trimmed.length;
        const text = trimmed.slice(cur.contentStart, nextStart).trim();
        result.push({ letter: cur.letter, text });
      }
      return result;
    }
  }

  // 情况 3：单行单选项且用空格分隔（如 "A 某个选项内容"）
  const singleSpaceMatch = trimmed.match(/^([ABCD])\s+(.+)$/);
  if (singleSpaceMatch) {
    const rest = singleSpaceMatch[2].trim();
    // 排除明显不是选项的中文词组（如 "A市经济发展..." 已因缺少空格而不会命中，此处再排除 "A 和 B" 等极短英文连接）
    if (rest.length > 0) {
      return [{ letter: singleSpaceMatch[1], text: rest }];
    }
  }

  return null;
}

/**
 * 从文本片段中剥离行内【答案】与【解析】
 */
function stripInlineAnswerAndAnalysis(text) {
  let clean = text;
  let answer = '';
  let analysis = '';

  const analysisMatch = clean.match(/(?:【\s*解析\s*】|解析\s*[:：])\s*([\s\S]+)$/);
  if (analysisMatch) {
    analysis = analysisMatch[1].trim();
    clean = clean.slice(0, analysisMatch.index).trim();
  }

  const ansMatch = clean.match(
    /(?:【\s*(?:参考|正确)?答案\s*】|(?:参考|正确)?答案\s*[:：]|[(（]\s*答案\s*[:：]?\s*([ABCD])\s*[)）])\s*([ABCD])?(?:\s*$)/i
  );
  if (ansMatch) {
    answer = normalizeAnswer(ansMatch[1] || ansMatch[2] || '');
    clean = clean.slice(0, ansMatch.index).trim();
  }

  return { text: clean, answer, analysis };
}

/**
 * 切分文末参考答案块（避免把答案块当成新题目）
 */
function splitTrailingAnswerSection(text) {
  const lines = text.split('\n');
  let splitIdx = -1;

  for (let i = Math.floor(lines.length * 0.15); i < lines.length; i++) {
    const trimmed = lines[i].trim().replace(/^#+\s*|\*{2}/g, '');
    if (
      /^(?:【\s*)?(?:参考答案|标准答案|参考答案及解析|参考答案与解析|答案速览|答案解析|答案汇总)(?:\s*】)?[:：]?$/.test(
        trimmed
      ) ||
      /^(?:参考答案|标准答案|答案)\s*[:：]\s*(?:\d+\s*[-~～—]\s*\d+|\d+\s*[.、．]\s*[ABCD]|[ABCD]{5,})/i.test(trimmed)
    ) {
      splitIdx = i;
      break;
    }
  }

  if (splitIdx === -1) {
    return { bodyText: text, answerText: '' };
  }

  return {
    bodyText: lines.slice(0, splitIdx).join('\n').trim(),
    answerText: lines.slice(splitIdx).join('\n').trim(),
  };
}

/**
 * 解析行测纯文本/Markdown（格式 B + 格式 C）
 */
function parseXingceText(text, options = {}) {
  const { bodyText, answerText } = splitTrailingAnswerSection(text);
  const lines = bodyText.split('\n');

  let title = options.title || '';
  const questions = [];
  const rawSections = [];
  const rawMaterials = [];

  let currentSection = null;
  let currentQuestion = null;
  let currentOptionKey = null;
  let collectingAnalysis = false;
  let activeMaterial = null; // 正在收集正文段落的材料
  let pendingMaterial = null; // 等待绑定后续题目的材料

  function finalizeCurrentQuestion() {
    if (!currentQuestion) return;
    // 清理最后一个选项或题干里附带的行内答案/解析
    for (const letter of VALID_OPTIONS) {
      if (currentQuestion.options[letter]) {
        const extracted = stripInlineAnswerAndAnalysis(currentQuestion.options[letter]);
        currentQuestion.options[letter] = extracted.text;
        if (extracted.answer && !currentQuestion.answer) currentQuestion.answer = extracted.answer;
        if (extracted.analysis && !currentQuestion.analysis) currentQuestion.analysis = extracted.analysis;
      }
    }
    const stemClean = stripInlineAnswerAndAnalysis(currentQuestion.stem);
    currentQuestion.stem = stemClean.text;
    if (stemClean.answer && !currentQuestion.answer) currentQuestion.answer = stemClean.answer;
    if (stemClean.analysis && !currentQuestion.analysis) currentQuestion.analysis = stemClean.analysis;

    // 绑定未指定题号区间的材料
    if (pendingMaterial && pendingMaterial.autoBind) {
      if (pendingMaterial.start === null) {
        pendingMaterial.start = currentQuestion.id;
      }
      pendingMaterial.end = currentQuestion.id;
    }

    questions.push(currentQuestion);
    currentQuestion = null;
    currentOptionKey = null;
    collectingAnalysis = false;
  }

  function flushActiveMaterial() {
    if (!activeMaterial) return;
    const html = activeMaterial.lines
      .filter((l) => l.trim())
      .map((l) => `<p>${l.trim()}</p>`)
      .join('\n');
    const matRecord = {
      id: `mat_${rawMaterials.length + 1}`,
      title: activeMaterial.title,
      start: activeMaterial.start,
      end: activeMaterial.end,
      html,
      autoBind: activeMaterial.start === null,
    };
    rawMaterials.push(matRecord);
    pendingMaterial = matRecord;
    activeMaterial = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 尝试从首几行提取标题（仅在尚未开始任何题目/模块/材料时）
    if (!title && !currentQuestion && questions.length === 0 && !currentSection && !activeMaterial) {
      const maybeQ = matchQuestionStart(trimmed);
      const maybeSec = matchSectionHeader(trimmed);
      const maybeMat = matchMaterialHeader(trimmed);
      const maybeOpt = parseOptionsFromLine(trimmed);
      if (!maybeQ && !maybeSec && !maybeMat && !maybeOpt && trimmed.length <= 60) {
        title = trimmed.replace(/^#+\s*|\*{2}/g, '').trim();
        continue;
      }
    }

    // 1) 检测模块标题
    const secHit = matchSectionHeader(trimmed);
    if (secHit) {
      finalizeCurrentQuestion();
      flushActiveMaterial();
      pendingMaterial = null;
      currentSection = {
        ...secHit,
        start: null,
        end: null,
      };
      rawSections.push(currentSection);
      continue;
    }

    // 2) 检测材料头
    const matHit = matchMaterialHeader(trimmed);
    if (matHit) {
      finalizeCurrentQuestion();
      flushActiveMaterial();
      activeMaterial = {
        title: matHit.title,
        start: matHit.start,
        end: matHit.end,
        lines: matHit.keepLineAsBody && matHit.initialBody ? [matHit.initialBody] : [],
      };
      continue;
    }

    // 3) 检测题内独立的【答案】/【解析】行
    if (currentQuestion) {
      const standaloneAns = trimmed.match(/^(?:【\s*(?:参考|正确)?答案\s*】|(?:参考|正确)?答案\s*[:：])\s*([ABCD])(.*)$/i);
      if (standaloneAns) {
        currentQuestion.answer = normalizeAnswer(standaloneAns[1]);
        const extra = standaloneAns[2].trim();
        const extraAnalysis = extra.match(/(?:【\s*解析\s*】|解析\s*[:：])\s*(.+)$/);
        if (extraAnalysis) {
          currentQuestion.analysis = extraAnalysis[1].trim();
          collectingAnalysis = true;
        }
        currentOptionKey = null;
        continue;
      }
      const standaloneAnalysis = trimmed.match(/^(?:【\s*解析\s*】|解析\s*[:：])\s*(.*)$/);
      if (standaloneAnalysis) {
        currentQuestion.analysis = (currentQuestion.analysis ? currentQuestion.analysis + '\n' : '') + standaloneAnalysis[1].trim();
        collectingAnalysis = true;
        currentOptionKey = null;
        continue;
      }
    }

    // 4) 检测新题开头（带防误判保护：避免把题干中的 (1)/(2) 子条目误切为新题）
    const qHit = matchQuestionStart(trimmed);
    if (qHit) {
      const curHasOptions =
        currentQuestion && VALID_OPTIONS.some((k) => currentQuestion.options[k] && currentQuestion.options[k].trim());
      const prevId = currentQuestion ? currentQuestion.id : questions.length > 0 ? questions[questions.length - 1].id : 0;

      // 判断是新题还是题干内的编号子项
      const looksLikeSubItem =
        currentQuestion &&
        !curHasOptions &&
        qHit.num !== prevId + 1 &&
        qHit.num !== prevId + 2 &&
        qHit.num <= 10;

      if (!looksLikeSubItem) {
        finalizeCurrentQuestion();
        flushActiveMaterial();

        // 若该材料有显式题号区间，且本题超出区间，则释放 pendingMaterial
        if (pendingMaterial && !pendingMaterial.autoBind && pendingMaterial.end && qHit.num > pendingMaterial.end) {
          pendingMaterial = null;
        }

        const assignedId = questions.some((q) => q.id === qHit.num) ? questions.length + 1 : qHit.num;

        // 切分题干同行自带选项的情况（例如 "1. 下列正确的是： A.甲 B.乙 C.丙 D.丁"）
        let stemText = qHit.rest;
        const inlineOpts = { A: '', B: '', C: '', D: '' };
        let lastOpt = null;

        const inlineOptStart = stemText.search(/\s+A\s*[.、．)）]/);
        if (inlineOptStart > 0) {
          const optPart = stemText.slice(inlineOptStart).trim();
          const parsedInline = parseOptionsFromLine(optPart);
          if (parsedInline && parsedInline.length >= 2) {
            stemText = stemText.slice(0, inlineOptStart).trim();
            for (const o of parsedInline) {
              inlineOpts[o.letter] = o.text;
              lastOpt = o.letter;
            }
          }
        }

        currentQuestion = {
          id: assignedId,
          sectionId: currentSection?.id || '',
          stem: stemText,
          options: inlineOpts,
          isHtmlOpts: false,
          img: '',
          answer: '',
          disputed: false,
          altAnswers: [],
          analysis: '',
        };
        currentOptionKey = lastOpt;
        collectingAnalysis = false;

        if (currentSection) {
          if (currentSection.start === null) currentSection.start = assignedId;
          currentSection.end = assignedId;
        }
        continue;
      }
    }

    // 5) 如果正在收集材料正文（尚未遇到新题），追加到材料中
    if (activeMaterial && !currentQuestion) {
      activeMaterial.lines.push(trimmed);
      continue;
    }

    // 6) 检测选项行
    if (currentQuestion && !collectingAnalysis) {
      const optHits = parseOptionsFromLine(trimmed);
      if (optHits && optHits.length > 0) {
        for (const hit of optHits) {
          currentQuestion.options[hit.letter] = hit.text;
          currentOptionKey = hit.letter;
        }
        continue;
      }
    }

    // 7) 续行归属（解析 / 选项续行 / 题干续行）
    if (currentQuestion) {
      if (collectingAnalysis) {
        currentQuestion.analysis = (currentQuestion.analysis ? currentQuestion.analysis + '\n' : '') + trimmed;
      } else if (currentOptionKey) {
        currentQuestion.options[currentOptionKey] = `${currentQuestion.options[currentOptionKey]} ${trimmed}`.trim();
      } else {
        currentQuestion.stem = currentQuestion.stem ? `${currentQuestion.stem}\n${trimmed}` : trimmed;
      }
    }
  }

  finalizeCurrentQuestion();
  flushActiveMaterial();

  // 回填文末答案块
  let answerKeyInfo = { answers: {}, analyses: {}, count: 0, formatDetected: 'none' };
  if (answerText) {
    answerKeyInfo = extractAnswerKey(answerText, questions.length);
    for (const q of questions) {
      if (!q.answer && answerKeyInfo.answers[q.id]) {
        q.answer = answerKeyInfo.answers[q.id];
      }
      if (!q.analysis && answerKeyInfo.analyses[q.id]) {
        q.analysis = answerKeyInfo.analyses[q.id];
      }
    }
  }

  // 构建 sections（自动识别或按题量智能归类）
  let sections = rawSections
    .filter((s) => s.start !== null && s.end !== null)
    .map((s, idx) => ({
      id: s.id || `sec${idx + 1}`,
      name: s.name,
      title: s.title || s.name,
      start: s.start,
      end: s.end,
      weight: s.weight,
      recommendedMinutes: s.recommendedMinutes,
    }));

  // 去重 sectionId（如果文本中把判断推理拆成图推/定义/类比/逻辑四小节，合并或独立编号）
  const usedSecIds = new Set();
  sections = sections.map((s, idx) => {
    let id = s.id;
    if (usedSecIds.has(id)) {
      id = `${id}_${idx + 1}`;
    }
    usedSecIds.add(id);
    return { ...s, id };
  });

  let autoAssignedSections = false;
  if (sections.length === 0 && questions.length > 0) {
    autoAssignedSections = true;
    if (questions.length === 120) {
      sections = DEFAULT_FJ_SECTIONS.map((s) => ({ ...s }));
    } else {
      const firstId = questions[0].id;
      const lastId = questions[questions.length - 1].id;
      sections = [
        {
          id: 'sec_all',
          name: '综合行测',
          title: '综合行测',
          start: firstId,
          end: lastId,
          weight: Number((100 / questions.length).toFixed(3)),
          recommendedMinutes: Math.max(5, Math.round(questions.length * 1.0)),
        },
      ];
    }
  }

  // 确保每道题都有合法的 sectionId
  for (const q of questions) {
    if (!q.sectionId || !sections.some((s) => s.id === q.sectionId)) {
      const matched = sections.find((s) => q.id >= s.start && q.id <= s.end) || sections[0];
      if (matched) q.sectionId = matched.id;
    }
  }

  const materials = rawMaterials
    .filter((m) => m.html && m.start !== null && m.end !== null)
    .map(({ autoBind, ...rest }) => rest);

  const paper = {
    id: options.id || `custom-xingce-${Date.now().toString(36)}`,
    title: title || '自定义导入行测试卷',
    subject: 'xingce',
    province: options.province || '自定义',
    year: options.year || new Date().getFullYear(),
    durationMinutes:
      options.durationMinutes ||
      (questions.length === 120 ? 120 : Math.max(10, Math.round(questions.length * 1.0))),
    totalScore: 100,
    sections,
    materials,
    questions,
  };

  const report = buildProofreadReport(paper, {
    extraWarnings: autoAssignedSections
      ? [
          {
            severity: 'warn',
            qid: null,
            message:
              questions.length === 120
                ? '未检测到显式模块标题，已按福建省考 120 题六模块结构自动归类'
                : '未检测到显式模块标题，已归为单一综合模块',
          },
        ]
      : [],
  });

  return {
    paper,
    subject: 'xingce',
    format: options._isPdfPages ? 'pdf-pages' : 'xingce-text',
    ...report,
  };
}

/**
 * 提取申论题干中的分值与字数限制
 */
function extractShenlunMeta(text) {
  let score = 0;
  const scoreMatch =
    text.match(/[（(【]\s*(\d{1,3})\s*分\s*[）)】]/) ||
    text.match(/(?:本题|满分|共)\s*(\d{1,3})\s*分/) ||
    text.match(/(\d{1,3})\s*分(?=[。；，,.\s]|$)/);
  if (scoreMatch) {
    score = Number(scoreMatch[1]);
  }

  let minChars = 0;
  let maxChars = 0;
  let limitText = '';

  const rangeMatch = text.match(/(\d{3,4})\s*[-~～—–至到]\s*(\d{3,4})\s*字/);
  const maxMatch = text.match(/(?:不超过|不超|控制在|限)\s*(\d{2,4})\s*字(?:以内)?|(\d{2,4})\s*字以内/);
  const aroundMatch = text.match(/(?:约|左右)?\s*(\d{3,4})\s*字左右|约\s*(\d{3,4})\s*字/);
  const minMatch = text.match(/不少于\s*(\d{2,4})\s*字/);

  if (rangeMatch) {
    minChars = Number(rangeMatch[1]);
    maxChars = Number(rangeMatch[2]);
    limitText = `${minChars}-${maxChars}字`;
  } else if (maxMatch) {
    maxChars = Number(maxMatch[1] || maxMatch[2]);
    minChars = 0;
    limitText = `不超过${maxChars}字`;
  } else if (aroundMatch) {
    const base = Number(aroundMatch[1] || aroundMatch[2]);
    minChars = Math.round(base * 0.9);
    maxChars = Math.round(base * 1.1);
    limitText = `${base}字左右`;
  } else if (minMatch) {
    minChars = Number(minMatch[1]);
    maxChars = Math.round(minChars * 1.3);
    limitText = `不少于${minChars}字`;
  }

  const matHintMatch = text.match(/(?:根据|结合|依据|参考)[“"《]?给定(?:材料|资料)[^，。；\n]{0,18}/);
  const materialHint = matHintMatch ? matHintMatch[0] : '';

  const reqMatch = text.match(/(?:作答)?要求\s*[:：]\s*([\s\S]+)$/);
  const requirements = reqMatch ? reqMatch[1].trim() : '';

  return { score, minChars, maxChars, limitText, materialHint, requirements };
}

/**
 * 解析申论 TXT / Markdown（格式 D）
 */
function parseShenlunText(text, options = {}) {
  const lines = text.split('\n');
  let title = options.title || '';

  const materials = [];
  const tasks = [];

  let mode = 'preamble'; // 'preamble' | 'materials' | 'tasks'
  let currentMaterial = null;
  let currentTask = null;

  function flushMaterial() {
    if (currentMaterial && currentMaterial.paragraphs.length > 0) {
      materials.push(currentMaterial);
    }
    currentMaterial = null;
  }

  function flushTask() {
    if (currentTask) {
      const fullPrompt = currentTask.lines.join('\n').trim();
      const meta = extractShenlunMeta(fullPrompt);
      const firstLine = currentTask.lines[0] || '';
      tasks.push({
        id: `t${tasks.length + 1}`,
        label: currentTask.label || `第${tasks.length + 1}题`,
        title: firstLine.length <= 36 ? firstLine : `${currentTask.label || `第${tasks.length + 1}题`}（${meta.score || '?'}分）`,
        score: meta.score || 0,
        limitText: meta.limitText || '未注明字数',
        minChars: meta.minChars,
        maxChars: meta.maxChars,
        materialHint: meta.materialHint,
        prompt: fullPrompt,
        requirements: meta.requirements,
        rubric: [],
      });
    }
    currentTask = null;
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const cleanHeading = trimmed.replace(/^#{1,4}\s*|\*{2}/g, '').trim();

    // 区域切换：给定材料 / 作答要求
    if (/^(?:一、|二、|第[一二]部分\s*)?(?:【\s*)?(?:给定材料|给定资料)(?:\s*】)?[:：]?$/.test(cleanHeading)) {
      flushTask();
      mode = 'materials';
      continue;
    }
    if (/^(?:二、|三、|第[二三]部分\s*)?(?:【\s*)?(?:作答要求|申论要求|问题与要求|申论试题)(?:\s*】)?[:：]?$/.test(cleanHeading)) {
      flushMaterial();
      mode = 'tasks';
      continue;
    }

    // 标题捕捉
    if (!title && mode === 'preamble' && cleanHeading.length <= 60) {
      const isMat = /^(?:【\s*)?(?:给定)?(?:材料|资料)\s*[一二三四五六七八九十\d]+/.test(cleanHeading);
      const isTask = /^(?:[一二三四五六]、|第[一二三四五六1-6]题)/.test(cleanHeading);
      if (!isMat && !isTask) {
        title = cleanHeading;
        continue;
      }
    }

    // 检测新材料头（即便没先出现“给定材料”大标题）
    const matHeader = cleanHeading.match(
      /^(?:【\s*)?((?:给定)?(?:材料|资料)\s*[一二三四五六七八九十\d]+)(?:\s*】)?\s*[:：]?\s*(.*)$/
    );
    if (matHeader && mode !== 'tasks') {
      flushMaterial();
      mode = 'materials';
      currentMaterial = {
        id: `m${materials.length + 1}`,
        title: matHeader[1].replace(/\s+/g, ''),
        paragraphs: matHeader[2] ? [matHeader[2].trim()] : [],
      };
      continue;
    }

    // 检测新申论题目头
    const taskHeader = cleanHeading.match(
      /^(?:([一二三四五六七八]、)|(?:第\s*([一二三四五六七八\d]+)\s*题)|(?:(\d{1,2})\s*[.、．)）]))\s*(.*)$/
    );
    const looksLikeShenlunTask =
      taskHeader &&
      (mode === 'tasks' ||
        /（\s*\d+\s*分\s*）|\(\s*\d+\s*分\s*\)|给定(?:材料|资料)|不超过\d+字|\d+-\d+字|写一篇/.test(cleanHeading));

    if (looksLikeShenlunTask) {
      flushMaterial();
      flushTask();
      mode = 'tasks';
      const label = taskHeader[1]
        ? `第${tasks.length + 1}题`
        : taskHeader[2]
          ? `第${taskHeader[2]}题`
          : `第${taskHeader[3]}题`;
      currentTask = {
        label,
        lines: taskHeader[4] ? [taskHeader[4].trim()] : [],
      };
      continue;
    }

    // 追加正文
    if (mode === 'tasks') {
      if (!currentTask) {
        currentTask = { label: `第${tasks.length + 1}题`, lines: [] };
      }
      currentTask.lines.push(trimmed);
    } else {
      if (!currentMaterial) {
        mode = 'materials';
        currentMaterial = {
          id: `m${materials.length + 1}`,
          title: `给定材料${materials.length + 1}`,
          paragraphs: [],
        };
      }
      currentMaterial.paragraphs.push(trimmed);
    }
  }

  flushMaterial();
  flushTask();

  const totalScoreSum = tasks.reduce((sum, t) => sum + (t.score || 0), 0);

  const paper = {
    id: options.id || `custom-shenlun-${Date.now().toString(36)}`,
    title: title || '自定义导入申论试卷',
    subject: 'shenlun',
    province: options.province || '自定义',
    year: options.year || new Date().getFullYear(),
    durationMinutes: options.durationMinutes || 150,
    totalScore: totalScoreSum > 0 ? totalScoreSum : 100,
    materials,
    tasks,
  };

  const report = buildProofreadReport(paper);
  return {
    paper,
    subject: 'shenlun',
    format: options._isPdfPages ? 'pdf-pages' : 'shenlun-text',
    ...report,
  };
}

/**
 * 构建可视化校对报告（issues / stats / confidence）
 */
export function buildProofreadReport(paper, options = {}) {
  const validation = validatePaper(paper);
  const issues = [];
  const extraWarnings = Array.isArray(options.extraWarnings) ? options.extraWarnings : [];

  if (paper?.subject === 'xingce') {
    const questions = Array.isArray(paper.questions) ? paper.questions : [];
    let complete = 0;
    let missingOptions = 0;
    let hasAnswersCount = 0;

    for (const q of questions) {
      const hasStem = typeof q.stem === 'string' && q.stem.trim().length > 0;
      const missingLetters = VALID_OPTIONS.filter(
        (k) => !q.options || typeof q.options[k] !== 'string' || !q.options[k].trim()
      );

      if (!hasStem) {
        issues.push({ severity: 'error', qid: q.id, message: `第 ${q.id} 题题干为空，请手动补全` });
      }
      if (missingLetters.length === 4) {
        missingOptions++;
        issues.push({ severity: 'error', qid: q.id, message: `第 ${q.id} 题缺少全部选项 A-D` });
      } else if (missingLetters.length > 0) {
        missingOptions++;
        issues.push({
          severity: 'warn',
          qid: q.id,
          message: `第 ${q.id} 题缺少选项 ${missingLetters.join('、')}`,
        });
      }

      if (hasStem && missingLetters.length === 0) {
        complete++;
      }
      if (normalizeAnswer(q.answer)) {
        hasAnswersCount++;
      }
    }

    if (questions.length === 0) {
      issues.push({ severity: 'error', qid: null, message: '未识别到任何行测题目，请检查题号与选项格式' });
    } else if (hasAnswersCount === 0) {
      issues.push({
        severity: 'warn',
        qid: null,
        message: '未提取到参考答案，可先入库刷题或随后粘贴答案块补齐',
      });
    } else if (hasAnswersCount < questions.length) {
      issues.push({
        severity: 'warn',
        qid: null,
        message: `有 ${questions.length - hasAnswersCount} 题暂无参考答案`,
      });
    }

    issues.push(...extraWarnings);

    const total = questions.length;
    let confidence = 0;
    if (total > 0) {
      const completenessRatio = complete / total;
      const answerBonus = hasAnswersCount > 0 ? Math.min(0.1, (hasAnswersCount / total) * 0.1) : 0;
      const errorPenalty = issues.filter((i) => i.severity === 'error').length * 0.08;
      const warnPenalty = Math.min(0.2, issues.filter((i) => i.severity === 'warn' && i.qid !== null).length * 0.02);
      confidence = Math.max(0, Math.min(1, Math.round((completenessRatio * 0.9 + answerBonus - errorPenalty - warnPenalty) * 100) / 100));
    }

    return {
      confidence,
      issues,
      validation,
      stats: {
        total,
        complete,
        missingOptions,
        hasAnswersCount,
        materialCount: Array.isArray(paper.materials) ? paper.materials.length : 0,
        sectionCount: Array.isArray(paper.sections) ? paper.sections.length : 0,
      },
    };
  }

  // Shenlun report
  const tasks = Array.isArray(paper?.tasks) ? paper.tasks : [];
  const materials = Array.isArray(paper?.materials) ? paper.materials : [];
  let complete = 0;
  let rubricCount = 0;

  if (materials.length === 0) {
    issues.push({ severity: 'warn', qid: null, message: '未识别到给定材料，请核对材料标题格式' });
  }
  if (tasks.length === 0) {
    issues.push({ severity: 'error', qid: null, message: '未识别到申论作答题目，请检查“作答要求”或题号格式' });
  }

  for (const t of tasks) {
    const hasPrompt = typeof t.prompt === 'string' && t.prompt.trim().length > 0;
    const hasScore = typeof t.score === 'number' && t.score > 0;
    const hasLimit = (typeof t.maxChars === 'number' && t.maxChars > 0) || (t.limitText && t.limitText !== '未注明字数');

    if (!hasPrompt) {
      issues.push({ severity: 'error', qid: t.id, message: `题目 ${t.label || t.id} 缺少题干要求` });
    }
    if (!hasScore) {
      issues.push({ severity: 'warn', qid: t.id, message: `题目 ${t.label || t.id} 未识别到满分分值，建议手动补填` });
    }
    if (!hasLimit) {
      issues.push({ severity: 'warn', qid: t.id, message: `题目 ${t.label || t.id} 未识别到字数限制` });
    }
    if (hasPrompt && hasScore) {
      complete++;
    }
    if (Array.isArray(t.rubric) && t.rubric.length > 0) {
      rubricCount++;
    }
  }

  issues.push(...extraWarnings);

  let confidence = 0;
  if (tasks.length > 0) {
    const base = (complete / tasks.length) * 0.75 + (materials.length > 0 ? 0.25 : 0);
    const errorPenalty = issues.filter((i) => i.severity === 'error').length * 0.15;
    const warnPenalty = Math.min(0.2, issues.filter((i) => i.severity === 'warn').length * 0.04);
    confidence = Math.max(0, Math.min(1, Math.round((base - errorPenalty - warnPenalty) * 100) / 100));
  }

  return {
    confidence,
    issues,
    validation,
    stats: {
      total: tasks.length,
      complete,
      missingOptions: 0,
      hasAnswersCount: rubricCount,
      materialCount: materials.length,
      sectionCount: tasks.length,
    },
  };
}

/**
 * 智能多格式试卷解析入口
 * @param {string | string[] | object} rawText - 支持 JSON 字符串/对象、行测/申论纯文本/Markdown、或 PDF 提取的多页文本数组
 * @param {{ subject?: 'xingce'|'shenlun'|'auto', title?: string, id?: string, province?: string, year?: number, durationMinutes?: number }} [options]
 */
export function parseRawPaper(rawText, options = {}) {
  // 0) 如果直接传入已解析的对象，视为格式 A
  if (rawText && typeof rawText === 'object' && !Array.isArray(rawText)) {
    const paper = JSON.parse(JSON.stringify(rawText));
    const report = buildProofreadReport(paper);
    return {
      paper,
      subject: paper.subject || 'xingce',
      format: 'json',
      ...report,
    };
  }

  // 1) 预处理（含格式 E PDF 多页去页眉页脚/水印）
  const { text, isPdfPages, strippedLines } = preprocessRawInput(rawText);

  if (!text) {
    const emptyPaper = {
      id: options.id || `custom-empty-${Date.now().toString(36)}`,
      title: options.title || '空白试卷',
      subject: options.subject === 'shenlun' ? 'shenlun' : 'xingce',
      questions: [],
      sections: [],
      materials: [],
    };
    return {
      paper: emptyPaper,
      subject: emptyPaper.subject,
      format: 'empty',
      confidence: 0,
      issues: [{ severity: 'error', qid: null, message: '输入内容为空，请粘贴试卷文本或导入文件' }],
      stats: { total: 0, complete: 0, missingOptions: 0, hasAnswersCount: 0, materialCount: 0, sectionCount: 0 },
    };
  }

  // 2) 格式 A：JSON 字符串检测
  if (!isPdfPages && text.startsWith('{')) {
    try {
      const parsedJson = JSON.parse(text);
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        const report = buildProofreadReport(parsedJson);
        return {
          paper: parsedJson,
          subject: parsedJson.subject || 'xingce',
          format: 'json',
          ...report,
        };
      }
    } catch {
      // 不是合法 JSON，继续走文本解析
    }
  }

  // 3) 自动判定行测或申论
  const subject =
    options.subject === 'xingce' || options.subject === 'shenlun' ? options.subject : detectSubject(text);

  const result =
    subject === 'shenlun'
      ? parseShenlunText(text, { ...options, _isPdfPages: isPdfPages })
      : parseXingceText(text, { ...options, _isPdfPages: isPdfPages });

  return {
    ...result,
    strippedLines,
  };
}

/**
 * 供前端可视化校对界面一键修补单题（支持行测题目与申论大题）
 * 返回修补后的新试卷对象（不可变更新）
 *
 * @param {object} paper
 * @param {number|string} qid
 * @param {object} patch
 * @returns {object}
 */
export function patchQuestion(paper, qid, patch) {
  if (!paper || typeof paper !== 'object') {
    throw new Error('patchQuestion 失败：paper 必须为对象');
  }
  const nextPaper = JSON.parse(JSON.stringify(paper));
  const targetKey = String(qid);

  if (nextPaper.subject === 'shenlun' && Array.isArray(nextPaper.tasks)) {
    const idx = nextPaper.tasks.findIndex((t) => String(t.id) === targetKey);
    if (idx === -1) {
      throw new Error(`未找到申论题目 id: ${qid}`);
    }
    nextPaper.tasks[idx] = {
      ...nextPaper.tasks[idx],
      ...patch,
      id: nextPaper.tasks[idx].id,
    };
    return nextPaper;
  }

  if (Array.isArray(nextPaper.questions)) {
    const idx = nextPaper.questions.findIndex((q) => String(q.id) === targetKey);
    if (idx === -1) {
      throw new Error(`未找到行测题目 id: ${qid}`);
    }
    const existing = nextPaper.questions[idx];
    const mergedOptions =
      patch && patch.options && typeof patch.options === 'object'
        ? { ...(existing.options || {}), ...patch.options }
        : existing.options;

    nextPaper.questions[idx] = {
      ...existing,
      ...patch,
      id: existing.id,
      options: mergedOptions,
      answer: patch.answer !== undefined ? normalizeAnswer(patch.answer) : existing.answer,
    };
    return nextPaper;
  }

  throw new Error('试卷结构不支持修补题目');
}

/**
 * 将独立粘贴的参考答案文本回填到已有行测试卷，返回 { paper, appliedCount, report }
 */
export function applyAnswerKeyToPaper(paper, answerKeyText) {
  if (!paper || paper.subject !== 'xingce' || !Array.isArray(paper.questions)) {
    throw new Error('仅支持对行测试卷回填参考答案');
  }
  const nextPaper = JSON.parse(JSON.stringify(paper));
  const extracted = extractAnswerKey(answerKeyText, nextPaper.questions.length);
  let appliedCount = 0;

  for (const q of nextPaper.questions) {
    if (extracted.answers[q.id]) {
      q.answer = extracted.answers[q.id];
      appliedCount++;
    }
    if (extracted.analyses[q.id] && !q.analysis) {
      q.analysis = extracted.analyses[q.id];
    }
  }

  const report = buildProofreadReport(nextPaper);
  return {
    paper: nextPaper,
    appliedCount,
    formatDetected: extracted.formatDetected,
    ...report,
  };
}
