/**
 * 省考刷题平台 - 跨年份题型专项与乱序训练引擎
 * 纯框架无关 ES Module，零浏览器/DOM 依赖，兼容 Node.js 单元测试与浏览器端
 */

import { DEFAULT_XINGCE_SECTIONS } from './schema.js';

export const SECTION_PACE_MINUTES = Object.freeze({
  sec1: 0.6, // 政治理论：12分 / 20题
  sec2: 0.67, // 常识判断：10分 / 15题
  sec3: 1.07, // 言语理解：32分 / 30题
  sec4: 1.2, // 数量关系：12分 / 10题
  sec5: 1.07, // 判断推理：32分 / 30题
  sec6: 1.47, // 资料分析：22分 / 15题
});

const ORDER_LABELS = Object.freeze({
  shuffle: '乱序随机',
  newest: '按年份最新',
  sequential: '按题库顺序',
});

function cloneValue(val) {
  if (val === undefined || val === null) return val;
  if (Array.isArray(val)) return val.map(cloneValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = cloneValue(v);
    }
    return out;
  }
  return val;
}

function toUidSet(input) {
  if (!input) return new Set();
  if (input instanceof Set) return input;
  if (Array.isArray(input)) return new Set(input.map(String).filter(Boolean));
  return new Set();
}

function normalizeMaterialsMap(materials) {
  const map = new Map();
  if (!materials) return map;
  if (materials instanceof Map) {
    for (const [k, v] of materials.entries()) {
      if (k && v) map.set(String(k), v);
    }
    return map;
  }
  if (Array.isArray(materials)) {
    for (const m of materials) {
      if (m && m.id) map.set(String(m.id), m);
    }
    return map;
  }
  if (typeof materials === 'object') {
    for (const [k, v] of Object.entries(materials)) {
      if (v && typeof v === 'object') {
        const key = String(v.id || k);
        map.set(key, v);
        if (k !== key) map.set(String(k), v);
      }
    }
  }
  return map;
}

/**
 * 无副作用 Fisher-Yates 洗牌算法
 * @template T
 * @param {T[]} items
 * @param {() => number} [rng=Math.random]
 * @returns {T[]}
 */
export function shuffleArray(items, rng = Math.random) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const rand = typeof rng === 'function' ? rng : Math.random;
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const raw = Number(rand());
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;
    const j = Math.floor(clamped * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * 解析年份筛选范围为闭区间 { min, max }
 * @param {'all'|'3y'|'5y'|'10y'|number|string|{ min?: number, max?: number }} yearRange
 * @param {number[]} [availableYears]
 * @returns {{ min: number | null, max: number | null }}
 */
export function resolveYearBounds(yearRange, availableYears = []) {
  if (!yearRange || yearRange === 'all') {
    return { min: null, max: null };
  }

  const validYears = (Array.isArray(availableYears) ? availableYears : [])
    .map(Number)
    .filter((y) => Number.isFinite(y) && y > 1900);
  const maxAvailableYear = validYears.length > 0 ? Math.max(...validYears) : 2026;

  if (typeof yearRange === 'number' && Number.isFinite(yearRange)) {
    return { min: yearRange, max: yearRange };
  }

  if (typeof yearRange === 'string') {
    const trimmed = yearRange.trim();
    if (!trimmed || trimmed === 'all') return { min: null, max: null };
    const relMatch = trimmed.match(/^(\d+)y$/i);
    if (relMatch) {
      const span = Math.max(1, Number(relMatch[1]));
      return { min: maxAvailableYear - (span - 1), max: maxAvailableYear };
    }
    const exactYear = Number(trimmed);
    if (Number.isFinite(exactYear) && exactYear > 1900) {
      return { min: exactYear, max: exactYear };
    }
    return { min: null, max: null };
  }

  if (typeof yearRange === 'object') {
    const min = yearRange.min !== undefined && yearRange.min !== null && yearRange.min !== '' ? Number(yearRange.min) : null;
    const max = yearRange.max !== undefined && yearRange.max !== null && yearRange.max !== '' ? Number(yearRange.max) : null;
    return {
      min: Number.isFinite(min) ? min : null,
      max: Number.isFinite(max) ? max : null,
    };
  }

  return { min: null, max: null };
}

function getQuestionUid(q, fallbackIdx = 0) {
  if (q?.uid) return String(q.uid);
  if (q?.sourcePaperId && (q.sourceQid !== undefined || q.id !== undefined)) {
    return `${q.sourcePaperId}__q${q.sourceQid ?? q.id}`;
  }
  return `q_${q?.id ?? fallbackIdx}`;
}

function matchesSubType(q, subType) {
  if (!subType || subType === 'all') return true;
  if (Array.isArray(subType)) {
    const valid = subType.filter((s) => s && s !== 'all');
    if (valid.length === 0) return true;
    return valid.includes(q.subType);
  }
  return q.subType === subType;
}

/**
 * 判断题目是否精确匹配指定原子考点标签（按 '、' 拆分去空格后集合匹配）
 * @param {object} q
 * @param {string | string[]} [knowledgePoint]
 * @returns {boolean}
 */
export function matchesKnowledgePoint(q, knowledgePoint) {
  if (!knowledgePoint || knowledgePoint === 'all') return true;

  const extractTags = () => {
    const raw = typeof q?.knowledgePoint === 'string' ? q.knowledgePoint : '';
    return new Set(
      raw
        .split('、')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  };

  if (Array.isArray(knowledgePoint)) {
    const valid = knowledgePoint
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item && item !== 'all');
    if (valid.length === 0) return true;
    const tags = extractTags();
    return valid.some((target) => tags.has(target));
  }

  if (typeof knowledgePoint !== 'string') return true;
  const target = knowledgePoint.trim();
  if (!target || target === 'all') return true;
  return extractTags().has(target);
}

/**
 * 筛选题库题目并统计可用题量、未做题数与材料组数（供 UI 实时预览）
 * @param {object} bankData
 * @param {{
 *   subType?: string | string[],
 *   knowledgePoint?: string | string[],
 *   yearRange?: 'all' | '3y' | '5y' | '10y' | number | string | { min?: number, max?: number },
 *   excludeUids?: string[] | Set<string>,
 *   attemptedUids?: string[] | Set<string>,
 * }} [options]
 */
export function filterBankQuestions(bankData, options = {}) {
  const rawQuestions = Array.isArray(bankData?.questions) ? bankData.questions : [];
  const materialsMap = normalizeMaterialsMap(bankData?.materials);

  const availableYears = rawQuestions.map((q) => Number(q?.year)).filter((y) => Number.isFinite(y) && y > 1900);
  const { min: minYear, max: maxYear } = resolveYearBounds(options.yearRange, availableYears);
  const excludeSet = toUidSet(options.excludeUids);
  const attemptedSet = toUidSet(options.attemptedUids);
  const knowledgePoint = options.knowledgePoint ?? 'all';

  const questions = [];
  const materialIds = new Set();
  let unseenCount = 0;

  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    if (!q || typeof q !== 'object') continue;

    if (!matchesSubType(q, options.subType)) continue;
    if (!matchesKnowledgePoint(q, knowledgePoint)) continue;

    const qYear = Number(q.year);
    if (minYear !== null && (!Number.isFinite(qYear) || qYear < minYear)) continue;
    if (maxYear !== null && (!Number.isFinite(qYear) || qYear > maxYear)) continue;

    const uid = getQuestionUid(q, i);
    if (excludeSet.has(uid)) continue;

    questions.push(q);
    if (q.materialId) materialIds.add(String(q.materialId));
    if (!attemptedSet.has(uid)) unseenCount++;
  }

  return {
    questions,
    materialsMap,
    matchedCount: questions.length,
    unseenCount,
    materialGroupCount: materialIds.size,
  };
}

function compareQuestionsNewest(a, b) {
  const ya = Number(a?.year) || 0;
  const yb = Number(b?.year) || 0;
  if (yb !== ya) return yb - ya;
  const pa = String(a?.sourcePaperId || '');
  const pb = String(b?.sourcePaperId || '');
  if (pa !== pb) return pa.localeCompare(pb);
  return (Number(a?.sourceQid ?? a?.id) || 0) - (Number(b?.sourceQid ?? b?.id) || 0);
}

function orderList(items, order, rng, newestComparator) {
  if (order === 'shuffle') {
    return shuffleArray(items, rng);
  }
  if (order === 'newest') {
    return [...items].sort(newestComparator);
  }
  // 'sequential'
  return items.slice();
}

function buildMaterialUnits(questions, attemptedSet) {
  const groupOrder = [];
  const groupByMatId = new Map();

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const matId = q.materialId ? String(q.materialId) : '';
    if (matId) {
      if (!groupByMatId.has(matId)) {
        const unit = {
          kind: 'material',
          materialId: matId,
          questions: [],
          bankIndex: i,
        };
        groupByMatId.set(matId, unit);
        groupOrder.push(unit);
      }
      groupByMatId.get(matId).questions.push(q);
    } else {
      groupOrder.push({
        kind: 'single',
        materialId: null,
        questions: [q],
        bankIndex: i,
      });
    }
  }

  return groupOrder.map((unit) => {
    // 组内按原卷题号升序，保持资料分析第1-5题递进顺序
    const sortedQs = [...unit.questions].sort(
      (a, b) => (Number(a?.sourceQid ?? a?.id) || 0) - (Number(b?.sourceQid ?? b?.id) || 0)
    );
    const seenCount = sortedQs.filter((q, idx) => attemptedSet.has(getQuestionUid(q, idx))).length;
    const unseenTier = seenCount === 0 ? 0 : seenCount < sortedQs.length ? 1 : 2;
    const year = Math.max(...sortedQs.map((q) => Number(q?.year) || 0), 0);
    const sourcePaperId = String(sortedQs[0]?.sourcePaperId || '');
    const firstQid = Number(sortedQs[0]?.sourceQid ?? sortedQs[0]?.id) || 0;

    return {
      ...unit,
      questions: sortedQs,
      seenCount,
      unseenTier,
      year,
      sourcePaperId,
      firstQid,
    };
  });
}

function compareUnitsNewest(a, b) {
  if (b.year !== a.year) return b.year - a.year;
  if (a.sourcePaperId !== b.sourcePaperId) return a.sourcePaperId.localeCompare(b.sourcePaperId);
  return a.firstQid - b.firstQid;
}

function selectUnitsForCount(orderedUnits, targetCount) {
  if (!Number.isFinite(targetCount) || targetCount <= 0) {
    return orderedUnits.map((u) => ({ ...u, questions: u.questions.slice() }));
  }

  const chosen = [];
  let total = 0;

  for (const unit of orderedUnits) {
    const len = unit.questions.length;
    if (len === 0) continue;

    if (total === 0) {
      if (len > targetCount) {
        // 仅当单组自身超过目标题量时才截断该单组
        chosen.push({ ...unit, questions: unit.questions.slice(0, targetCount) });
        total = targetCount;
        break;
      }
      chosen.push({ ...unit, questions: unit.questions.slice() });
      total += len;
      if (total === targetCount) break;
      continue;
    }

    if (total + len <= targetCount) {
      chosen.push({ ...unit, questions: unit.questions.slice() });
      total += len;
      if (total === targetCount) break;
      continue;
    }

    // 加入该整组会超过 targetCount：比较当前距离与加入后距离，严格更近时纳入整组，否则停止
    const distWithout = Math.abs(targetCount - total);
    const distWith = Math.abs(total + len - targetCount);
    if (distWith < distWithout) {
      chosen.push({ ...unit, questions: unit.questions.slice() });
      total += len;
    }
    break;
  }

  return chosen;
}

function formatQuestionForPaper(q, displayId, fallbackSectionId, fallbackSectionName, materialIdOverride = null) {
  const uid = getQuestionUid(q, displayId);
  const sourceQid = q.sourceQid ?? q.id;
  const options = q.options && typeof q.options === 'object' ? cloneValue(q.options) : { A: '', B: '', C: '', D: '' };

  const out = {
    id: displayId,
    uid,
    sectionId: q.sectionId || fallbackSectionId,
    sectionName: q.sectionName || fallbackSectionName,
    sourcePaperId: q.sourcePaperId || '',
    sourcePaperTitle: q.sourcePaperTitle || '',
    sourceShortTitle: q.sourceShortTitle || '',
    year: q.year ?? null,
    examType: q.examType || '',
    sourceQid,
    subType: q.subType || '',
    knowledgePoint: q.knowledgePoint || '',
    stem: q.stem || '',
    options,
    isHtmlOpts: Boolean(q.isHtmlOpts),
    img: q.img || '',
    answer: q.answer || '',
    analysis: q.analysis || '',
    analysisImgs: Array.isArray(q.analysisImgs) ? [...q.analysisImgs] : [],
    disputed: Boolean(q.disputed),
    altAnswers: Array.isArray(q.altAnswers) ? [...q.altAnswers] : [],
  };

  out.imgs = Array.isArray(q.imgs) ? [...q.imgs] : [];
  const effectiveMatId = materialIdOverride ?? q.materialId ?? null;
  if (effectiveMatId) {
    out.materialId = effectiveMatId;
  } else {
    out.materialId = null;
  }
  return out;
}

function generateTopicPaperId(sectionId, order, rng) {
  const rand = typeof rng === 'function' ? rng : Math.random;
  const suffix = Math.floor(Math.min(Math.max(Number(rand()) || 0, 0), 0.999999) * 1e6)
    .toString(36)
    .padStart(4, '0');
  return `topic_${sectionId || 'mix'}_${order}_${Date.now().toString(36)}_${suffix}`;
}

/**
 * 构建跨年份题型专项 / 乱序训练虚拟行测试卷
 * @param {object} bankData - 来自 app/public/data/banks/sec*.json 的题库对象
 * @param {{
 *   sectionId?: string,
 *   sectionName?: string,
 *   subType?: string | string[],
 *   knowledgePoint?: string | string[],
 *   yearRange?: 'all' | '3y' | '5y' | '10y' | number | string | { min?: number, max?: number },
 *   count?: number | 'all',
 *   order?: 'shuffle' | 'sequential' | 'newest',
 *   excludeUids?: string[] | Set<string>,
 *   prioritizeUnseen?: boolean,
 *   attemptedUids?: string[] | Set<string>,
 *   rng?: () => number,
 *   title?: string,
 *   id?: string,
 * }} [options]
 * @returns {object | null}
 */
export function buildTopicPracticePaper(bankData, options = {}) {
  const {
    subType = 'all',
    knowledgePoint = 'all',
    yearRange = 'all',
    count = 20,
    order = 'shuffle',
    excludeUids = [],
    prioritizeUnseen = false,
    attemptedUids = [],
    rng = Math.random,
  } = options;

  const validOrder = order === 'sequential' || order === 'newest' ? order : 'shuffle';
  const attemptedSet = toUidSet(attemptedUids);

  const { questions: matched, materialsMap } = filterBankQuestions(bankData, {
    subType,
    knowledgePoint,
    yearRange,
    excludeUids,
    attemptedUids,
  });

  if (matched.length === 0) {
    return null;
  }

  const sectionId =
    options.sectionId ||
    bankData?.sectionId ||
    bankData?.id ||
    matched[0]?.sectionId ||
    'sec_topic';
  const defaultSec = DEFAULT_XINGCE_SECTIONS.find((s) => s.id === sectionId);
  const sectionName =
    options.sectionName ||
    bankData?.sectionName ||
    bankData?.name ||
    matched[0]?.sectionName ||
    defaultSec?.name ||
    '专项训练';

  const targetCount =
    count === 'all' || count === null || count === undefined || (typeof count === 'number' && count <= 0)
      ? Infinity
      : Math.max(1, Math.floor(Number(count) || 20));

  const hasMaterialQuestions = matched.some((q) => Boolean(q.materialId));

  const finalQuestions = [];
  const finalMaterials = [];

  if (hasMaterialQuestions) {
    const units = buildMaterialUnits(matched, attemptedSet);
    let orderedUnits;

    if (prioritizeUnseen) {
      const tier0 = units.filter((u) => u.unseenTier === 0);
      const tier1 = units.filter((u) => u.unseenTier === 1);
      const tier2 = units.filter((u) => u.unseenTier === 2);
      orderedUnits = [
        ...orderList(tier0, validOrder, rng, compareUnitsNewest),
        ...orderList(tier1, validOrder, rng, compareUnitsNewest),
        ...orderList(tier2, validOrder, rng, compareUnitsNewest),
      ];
    } else {
      orderedUnits = orderList(units, validOrder, rng, compareUnitsNewest);
    }

    const chosenUnits = selectUnitsForCount(orderedUnits, targetCount);
    let displayId = 1;

    for (const unit of chosenUnits) {
      const startId = displayId;
      const endId = displayId + unit.questions.length - 1;
      let matIdForQuestions = null;

      if (unit.kind === 'material' && unit.materialId) {
        const rawMat = materialsMap.get(unit.materialId) || {};
        const matCopy = {
          id: rawMat.id || unit.materialId,
          title: rawMat.title || `资料分析材料${finalMaterials.length + 1}`,
          html: rawMat.html || '',
          start: startId,
          end: endId,
          sourcePaperId: rawMat.sourcePaperId || unit.sourcePaperId || '',
          sourcePaperTitle: rawMat.sourcePaperTitle || unit.questions[0]?.sourcePaperTitle || '',
          sourceShortTitle: rawMat.sourceShortTitle || unit.questions[0]?.sourceShortTitle || '',
          year: rawMat.year ?? (unit.year || null),
          examType: rawMat.examType || unit.questions[0]?.examType || '',
        };
        if (typeof rawMat.content === 'string' && rawMat.content) {
          matCopy.content = rawMat.content;
        }
        if (Array.isArray(rawMat.paragraphs) && rawMat.paragraphs.length > 0) {
          matCopy.paragraphs = [...rawMat.paragraphs];
        }
        if (rawMat.img) matCopy.img = rawMat.img;
        if (Array.isArray(rawMat.imgs) && rawMat.imgs.length > 0) {
          matCopy.imgs = [...rawMat.imgs];
        }
        finalMaterials.push(matCopy);
        matIdForQuestions = matCopy.id;
      }

      for (const q of unit.questions) {
        finalQuestions.push(formatQuestionForPaper(q, displayId, sectionId, sectionName, matIdForQuestions));
        displayId++;
      }
    }
  } else {
    let orderedQuestions;
    if (prioritizeUnseen) {
      const unseen = [];
      const seen = [];
      for (let i = 0; i < matched.length; i++) {
        const q = matched[i];
        if (attemptedSet.has(getQuestionUid(q, i))) seen.push(q);
        else unseen.push(q);
      }
      orderedQuestions = [
        ...orderList(unseen, validOrder, rng, compareQuestionsNewest),
        ...orderList(seen, validOrder, rng, compareQuestionsNewest),
      ];
    } else {
      orderedQuestions = orderList(matched, validOrder, rng, compareQuestionsNewest);
    }

    const sliced = Number.isFinite(targetCount) ? orderedQuestions.slice(0, targetCount) : orderedQuestions;
    for (let i = 0; i < sliced.length; i++) {
      finalQuestions.push(formatQuestionForPaper(sliced[i], i + 1, sectionId, sectionName));
    }
  }

  const pace = SECTION_PACE_MINUTES[sectionId] || 1.0;
  const durationMinutes = Math.max(3, Math.round(finalQuestions.length * pace));
  const weight = defaultSec?.weight ?? Number((100 / finalQuestions.length).toFixed(3));

  const kpText = Array.isArray(knowledgePoint)
    ? knowledgePoint
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s && s !== 'all')
        .join('/')
    : typeof knowledgePoint === 'string' && knowledgePoint.trim() && knowledgePoint.trim() !== 'all'
      ? knowledgePoint.trim()
      : '';
  const subTypeText = Array.isArray(subType)
    ? subType.filter((s) => s && s !== 'all').join('/')
    : subType && subType !== 'all'
      ? String(subType)
      : '';
  const focusText = kpText || subTypeText;
  const orderLabel = ORDER_LABELS[validOrder] || '专项训练';
  const defaultTitle = `${sectionName}${focusText ? `·${focusText}` : ''} · ${orderLabel}（${finalQuestions.length}题）`;
  const shortTitle = `${focusText || sectionName}·${validOrder === 'shuffle' ? '乱序' : '专项'}`;

  return {
    id: options.id || generateTopicPaperId(sectionId, validOrder, rng),
    title: options.title || defaultTitle,
    shortTitle,
    subject: 'xingce',
    province: options.province || bankData?.province || '福建',
    isVirtual: true,
    mode: 'topic',
    orderMode: validOrder,
    topicConfig: {
      sectionId,
      sectionName,
      subType,
      knowledgePoint,
      yearRange,
      requestedCount: count,
      actualCount: finalQuestions.length,
      order: validOrder,
      prioritizeUnseen: Boolean(prioritizeUnseen),
      materialGroupCount: finalMaterials.length,
    },
    durationMinutes,
    totalScore: 100,
    sections: [
      {
        id: sectionId,
        name: sectionName,
        title: defaultSec?.title || sectionName,
        start: 1,
        end: finalQuestions.length,
        count: finalQuestions.length,
        weight,
        recommendedMinutes: durationMinutes,
      },
    ],
    materials: finalMaterials,
    questions: finalQuestions,
    createdAt: Date.now(),
  };
}
