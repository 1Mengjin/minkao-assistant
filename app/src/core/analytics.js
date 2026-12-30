/**
 * 省考刷题平台 - 行测深度诊断、多省考情定位与答题卡导出引擎
 * 纯框架无关 ES Module
 */

import { DEFAULT_XINGCE_SECTIONS, normalizeAnswer } from './schema.js';

function round1(num) {
  return Math.round((Number(num) || 0) * 10) / 10;
}

function round2(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

function stripHtml(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUncertainFlag(uncertain, qid) {
  if (!uncertain) return false;
  if (Array.isArray(uncertain)) {
    return uncertain.includes(qid) || uncertain.includes(String(qid)) || uncertain.includes(Number(qid));
  }
  if (typeof uncertain === 'object') {
    return Boolean(uncertain[qid] || uncertain[String(qid)]);
  }
  return false;
}

function getQuestionTime(questionTimes, qid) {
  if (!questionTimes || typeof questionTimes !== 'object') return 0;
  const val = questionTimes[qid] ?? questionTimes[String(qid)];
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function formatDuration(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}秒`;
  return s === 0 ? `${m}分` : `${m}分${s}秒`;
}

/**
 * 行测深度诊断分析引擎
 * @param {object} paper
 * @param {object} attempt
 * @param {{ topN?: number, slowMultiplier?: number }} [options]
 */
export function analyzeXingceAttempt(paper, attempt, options = {}) {
  const topN = typeof options.topN === 'number' && options.topN > 0 ? options.topN : 5;
  const slowMultiplier = typeof options.slowMultiplier === 'number' && options.slowMultiplier > 0 ? options.slowMultiplier : 1.5;

  const questions = Array.isArray(paper?.questions) ? paper.questions : [];
  const rawSections = Array.isArray(paper?.sections) && paper.sections.length > 0 ? paper.sections : [];
  const answers = attempt?.answers || {};
  const uncertain = attempt?.uncertain ?? attempt?.flagged ?? {};
  const questionTimes = attempt?.questionTimes || {};
  const paperTotalScore = typeof paper?.totalScore === 'number' && paper.totalScore > 0 ? paper.totalScore : 100;

  if (questions.length === 0) {
    return {
      mode: paper?.mode || 'full',
      orderMode: paper?.orderMode || null,
      totalQuestions: 0,
      answeredCount: 0,
      unansweredCount: 0,
      gradableCount: 0,
      correctCount: 0,
      wrongCount: 0,
      accuracy: 0,
      weightedScore: 0,
      equalScore: 0,
      scoreRange: { minScore: 0, maxScore: 0, hasDisputedRange: false, disputedCount: 0, disputedAffectedCount: 0 },
      totalTimeSec: 0,
      avgTimePerQuestionSec: 0,
      sections: [],
      overtimeSections: [],
      slowWrongTop: [],
      uncertainGuessedRight: [],
      uncertainWrong: [],
      weakestSection: null,
      strongestSection: null,
      questionResults: [],
    };
  }

  // 构建模块映射
  const sectionsList =
    rawSections.length > 0
      ? rawSections.map((s) => ({
          id: s.id,
          name: s.name || s.title || s.id,
          start: s.start,
          end: s.end,
          weight:
            typeof s.weight === 'number' && Number.isFinite(s.weight) && s.weight > 0
              ? s.weight
              : paperTotalScore / questions.length,
          recommendedMinutes:
            typeof s.recommendedMinutes === 'number' && Number.isFinite(s.recommendedMinutes) && s.recommendedMinutes > 0
              ? s.recommendedMinutes
              : 0,
        }))
      : [
          {
            id: 'sec_all',
            name: '整卷综合',
            start: questions[0].id,
            end: questions[questions.length - 1].id,
            weight: paperTotalScore / questions.length,
            recommendedMinutes: paper?.durationMinutes || 0,
          },
        ];

  const sectionStatsMap = new Map();
  for (const s of sectionsList) {
    sectionStatsMap.set(s.id, {
      id: s.id,
      name: s.name,
      weight: s.weight,
      recommendedMinutes: s.recommendedMinutes,
      recommendedSec: s.recommendedMinutes * 60,
      total: 0,
      answered: 0,
      gradable: 0,
      correct: 0,
      wrong: 0,
      unanswered: 0,
      rawScore: 0,
      maxRawScore: 0,
      totalTimeSec: 0,
      timedQuestions: 0,
    });
  }

  function findSectionForQuestion(q) {
    if (q.sectionId && sectionStatsMap.has(q.sectionId)) {
      return sectionStatsMap.get(q.sectionId);
    }
    const qNum = Number(q.id);
    if (!Number.isNaN(qNum)) {
      const found = sectionsList.find(
        (s) => typeof s.start === 'number' && typeof s.end === 'number' && qNum >= s.start && qNum <= s.end
      );
      if (found) return sectionStatsMap.get(found.id);
    }
    return sectionStatsMap.get(sectionsList[0].id);
  }

  let answeredCount = 0;
  let gradableCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let rawWeightedTotal = 0;
  let maxPossibleWeightedTotal = 0;
  let rawMinScore = 0;
  let rawMaxScore = 0;
  let disputedCount = 0;
  let disputedAffectedCount = 0;
  let sumQuestionTimes = 0;
  let timedQuestionCount = 0;

  const questionResults = [];

  for (const q of questions) {
    const sec = findSectionForQuestion(q);
    const weight = sec.weight;
    const userAns = normalizeAnswer(answers[q.id] ?? answers[String(q.id)] ?? '');
    const correctAns = normalizeAnswer(q.answer || '');
    const isUncertain = isUncertainFlag(uncertain, q.id);
    const timeSec = getQuestionTime(questionTimes, q.id);

    sec.total++;
    sec.maxRawScore += weight;
    maxPossibleWeightedTotal += weight;

    if (timeSec > 0) {
      sec.totalTimeSec += timeSec;
      sec.timedQuestions++;
      sumQuestionTimes += timeSec;
      timedQuestionCount++;
    }

    const isAnswered = userAns !== '';
    if (isAnswered) {
      answeredCount++;
      sec.answered++;
    } else {
      sec.unanswered++;
    }

    let isCorrect = false;
    let isWrong = false;
    const isGradable = correctAns !== '';

    if (isGradable) {
      gradableCount++;
      sec.gradable++;
      if (userAns === correctAns) {
        isCorrect = true;
        correctCount++;
        sec.correct++;
        sec.rawScore += weight;
        rawWeightedTotal += weight;
      } else if (isAnswered) {
        isWrong = true;
        wrongCount++;
        sec.wrong++;
      } else {
        // 未作答在总错题数外单独统计 unanswered，但计分按 0 分
      }
    }

    // 争议题区间估分计算
    if (q.disputed && isGradable) {
      disputedCount++;
      const altList = Array.isArray(q.altAnswers) ? q.altAnswers.map(normalizeAnswer).filter(Boolean) : [];
      const acceptedSet = new Set([correctAns, ...altList]);

      if (isAnswered && acceptedSet.has(userAns)) {
        // 只要命中主答案或争议备选答案，乐观分计入满分，悲观分按可能判错计 0
        rawMaxScore += weight;
        disputedAffectedCount++;
      }
      // 未命中任何争议候选答案则乐观/悲观均 +0
    } else if (isCorrect) {
      rawMinScore += weight;
      rawMaxScore += weight;
    }

    questionResults.push({
      qid: q.id,
      uid: q.uid || (q.sourcePaperId ? `${q.sourcePaperId}__q${q.sourceQid ?? q.id}` : ''),
      sectionId: sec.id,
      sectionName: sec.name,
      subType: q.subType || '',
      sourcePaperId: q.sourcePaperId || '',
      sourceShortTitle: q.sourceShortTitle || '',
      year: q.year ?? null,
      sourceQid: q.sourceQid ?? q.id,
      stemPreview: stripHtml(q.stem).slice(0, 60),
      userAnswer: userAns,
      correctAnswer: correctAns,
      isAnswered,
      isCorrect,
      isWrong,
      isUncertain,
      isDisputed: Boolean(q.disputed),
      timeSec,
      weight,
    });
  }

  // 若整卷权重总和与 100 接近（如福建 120 题 100.005，或历史 110–154 题总权重≈100），直接按权重计分并封顶 100；
  // 若是专项/乱序/错题重刷等虚拟套卷权重总和明显不等于 100，折算到 100 分制以便直观对照。
  const scaleFactor =
    Number.isFinite(maxPossibleWeightedTotal) &&
    maxPossibleWeightedTotal > 0 &&
    Math.abs(maxPossibleWeightedTotal - paperTotalScore) > 1.5
      ? paperTotalScore / maxPossibleWeightedTotal
      : 1;

  const cap = (val) => {
    const scaled = Number.isFinite(val) ? val * scaleFactor : 0;
    return Math.min(paperTotalScore, Math.max(0, round1(scaled)));
  };
  const weightedScore = gradableCount > 0 ? cap(rawWeightedTotal) : 0;
  const equalScore = gradableCount > 0 ? round1((correctCount / questions.length) * paperTotalScore) : 0;
  const minScore = gradableCount > 0 ? cap(rawMinScore) : 0;
  const maxScore = gradableCount > 0 ? cap(rawMaxScore) : 0;

  const totalTimeSec =
    sumQuestionTimes > 0
      ? Math.round(sumQuestionTimes)
      : Math.max(0, Math.round(Number(attempt?.elapsedSeconds) || 0));
  const avgTimePerQuestionSec =
    timedQuestionCount > 0
      ? round1(sumQuestionTimes / timedQuestionCount)
      : answeredCount > 0 && totalTimeSec > 0
        ? round1(totalTimeSec / answeredCount)
        : 0;

  // 整理各模块报告
  const sections = Array.from(sectionStatsMap.values()).map((s) => {
    const accuracy = s.gradable > 0 ? round1((s.correct / s.gradable) * 100) : 0;
    const avgTimeSec = s.timedQuestions > 0 ? round1(s.totalTimeSec / s.timedQuestions) : 0;
    const isOvertime = s.recommendedSec > 0 && s.totalTimeSec > s.recommendedSec;
    const overtimeSec = isOvertime ? Math.round(s.totalTimeSec - s.recommendedSec) : 0;

    return {
      id: s.id,
      name: s.name,
      total: s.total,
      answered: s.answered,
      unanswered: s.unanswered,
      correct: s.correct,
      wrong: s.wrong,
      accuracy,
      weight: s.weight,
      score: round1(s.rawScore),
      maxScore: round1(s.maxRawScore),
      totalTimeSec: Math.round(s.totalTimeSec),
      avgTimeSec,
      recommendedMinutes: s.recommendedMinutes,
      recommendedSec: s.recommendedSec,
      isOvertime,
      overtimeSec,
    };
  });

  const overtimeSections = sections.filter((s) => s.isOvertime);

  // 揪出「高耗时错题 Top N」（耗时超过题均耗时 1.5 倍且做错）
  const slowThreshold = avgTimePerQuestionSec > 0 ? avgTimePerQuestionSec * slowMultiplier : Infinity;
  const slowWrongTop = questionResults
    .filter((r) => r.isWrong && r.timeSec > 0 && r.timeSec >= slowThreshold)
    .sort((a, b) => b.timeSec - a.timeSec)
    .slice(0, topN)
    .map((r) => ({
      qid: r.qid,
      sectionId: r.sectionId,
      sectionName: r.sectionName,
      subType: r.subType,
      sourceShortTitle: r.sourceShortTitle,
      year: r.year,
      sourceQid: r.sourceQid,
      stemPreview: r.stemPreview,
      userAnswer: r.userAnswer,
      correctAnswer: r.correctAnswer,
      timeSec: Math.round(r.timeSec),
      ratioToAvg: avgTimePerQuestionSec > 0 ? round2(r.timeSec / avgTimePerQuestionSec) : 0,
    }));

  // 存疑蒙对题 & 存疑做错题
  const uncertainGuessedRight = questionResults
    .filter((r) => r.isUncertain && r.isCorrect)
    .map((r) => ({
      qid: r.qid,
      sectionId: r.sectionId,
      sectionName: r.sectionName,
      subType: r.subType,
      sourceShortTitle: r.sourceShortTitle,
      year: r.year,
      sourceQid: r.sourceQid,
      stemPreview: r.stemPreview,
      userAnswer: r.userAnswer,
      timeSec: Math.round(r.timeSec),
    }));

  const uncertainWrong = questionResults
    .filter((r) => r.isUncertain && r.isWrong)
    .map((r) => ({
      qid: r.qid,
      sectionId: r.sectionId,
      sectionName: r.sectionName,
      subType: r.subType,
      sourceShortTitle: r.sourceShortTitle,
      year: r.year,
      sourceQid: r.sourceQid,
      stemPreview: r.stemPreview,
      userAnswer: r.userAnswer,
      correctAnswer: r.correctAnswer,
      timeSec: Math.round(r.timeSec),
    }));

  const gradableSections = sections.filter((s) => s.total > 0 && s.correct + s.wrong + s.unanswered > 0);
  const scoredSections = gradableSections.length > 0 ? gradableSections : sections.filter((s) => s.total > 0);
  const sortedByAcc = [...scoredSections].sort((a, b) => a.accuracy - b.accuracy);
  const weakestSection = sortedByAcc[0] || null;
  const strongestSection = sortedByAcc[sortedByAcc.length - 1] || null;

  return {
    mode: paper?.mode || 'full',
    orderMode: paper?.orderMode || null,
    totalQuestions: questions.length,
    answeredCount,
    unansweredCount: questions.length - answeredCount,
    gradableCount,
    correctCount,
    wrongCount,
    accuracy: gradableCount > 0 ? round1((correctCount / gradableCount) * 100) : 0,
    weightedScore,
    equalScore,
    scoreRange: {
      minScore,
      maxScore,
      hasDisputedRange: maxScore > minScore,
      disputedCount,
      disputedAffectedCount,
    },
    totalTimeSec,
    avgTimePerQuestionSec,
    sections,
    overtimeSections,
    slowWrongTop,
    uncertainGuessedRight,
    uncertainWrong,
    weakestSection,
    strongestSection,
    questionResults,
  };
}

/**
 * 提分换算器：将分差换算为行测高性价比模块多对题数
 * 优先推荐提分效率最高的模块：资料分析 -> 判断推理 -> 言语理解 -> 政治理论 -> 数量关系 -> 常识判断
 *
 * @param {number} gapPoints - 距离目标岗位进面线的分差（200分制口径下的行测提分需求，正数表示还差多少分）
 * @param {Array<{ id: string, name: string, weight?: number, gainPerQ?: number, difficulty?: string }>} [moduleWeights]
 */
export function buildImprovementAdvice(gapPoints, moduleWeights = null) {
  const gap = round1(Number(gapPoints) || 0);
  const weights =
    Array.isArray(moduleWeights) && moduleWeights.length > 0
      ? moduleWeights
      : DEFAULT_XINGCE_SECTIONS.map((s) => ({
          id: s.id,
          name: s.name,
          count: s.count,
          weight: s.weight,
          gainPerQ: s.weight,
          difficulty: s.difficulty,
        }));

  if (gap <= 0) {
    const lead = round1(Math.abs(gap));
    return {
      gap: 0,
      lead,
      reached: true,
      headline:
        lead >= 3
          ? `已高出目标岗进面参考线 ${lead} 分，处于稳妥区间，保持资料分析与判断推理稳定性即可`
          : `已达到目标岗进面参考线（高出 ${lead} 分），建议再稳固 3 分安全垫`,
      recommendedPlan: [],
      options: [],
    };
  }

  // 提分性价比排序：资料分析 > 判断推理 > 言语理解 > 政治理论 > 数量关系 > 常识判断
  const priorityOrder = ['sec6', 'sec5', 'sec3', 'sec1', 'sec4', 'sec2'];
  const difficultyRank = { 易提分: 0, 易: 0, 中: 1, 难: 2 };

  const sortedModules = [...weights]
    .map((m) => ({
      id: m.id,
      name: m.name,
      gainPerQ: Number(m.gainPerQ || m.weight || 0.8),
      difficulty: m.difficulty || '中',
      count: m.count || 15,
    }))
    .sort((a, b) => {
      const da = difficultyRank[a.difficulty] ?? 1;
      const db = difficultyRank[b.difficulty] ?? 1;
      if (da !== db) return da - db;
      const pa = priorityOrder.indexOf(a.id);
      const pb = priorityOrder.indexOf(b.id);
      if (pa !== -1 && pb !== -1 && pa !== pb) return pa - pb;
      return b.gainPerQ - a.gainPerQ;
    });

  const options = sortedModules.map((m) => ({
    moduleId: m.id,
    moduleName: m.name,
    gainPerQ: round2(m.gainPerQ),
    difficulty: m.difficulty,
    extraCorrectNeeded: Math.max(1, Math.ceil(gap / m.gainPerQ)),
  }));

  // 构造单模块直达、多模块组合或大额分差的分阶段方案
  const primary = options[0];
  let headline = '';
  const recommendedPlan = [];
  let isStaged = false;

  if (gap <= 5.5 || options.length < 2) {
    const gained = round1(primary.extraCorrectNeeded * primary.gainPerQ);
    recommendedPlan.push({
      moduleId: primary.moduleId,
      moduleName: primary.moduleName,
      extraCorrect: primary.extraCorrectNeeded,
      estimatedGain: gained,
    });
    headline = `距目标岗差 ${gap} 分 ≈ ${primary.moduleName}多对 ${primary.extraCorrectNeeded} 题`;
  } else {
    // 大于 5.5 分时给出务实的多模块组合建议（如 资料分析 + 判断推理 / 言语理解）
    let remaining = gap;
    const maxExtraByMod = { sec6: 4, sec5: 6, sec3: 6, sec1: 5, sec4: 3, sec2: 3 };
    for (const opt of options) {
      if (remaining <= 0) break;
      const modInfo = sortedModules.find((m) => m.id === opt.moduleId);
      const dynamicCap = Math.max(2, Math.min(6, Math.round((modInfo?.count || 15) * 0.25)));
      const capQ = maxExtraByMod[opt.moduleId] ?? dynamicCap;
      const needed = Math.ceil(remaining / opt.gainPerQ);
      const take = Math.min(capQ, needed);
      if (take > 0) {
        const gained = round1(take * opt.gainPerQ);
        recommendedPlan.push({
          moduleId: opt.moduleId,
          moduleName: opt.moduleName,
          extraCorrect: take,
          estimatedGain: gained,
        });
        remaining = round1(remaining - gained);
      }
      if (recommendedPlan.length >= 3) break;
    }

    const planText = recommendedPlan.map((p) => `${p.moduleName}多对 ${p.extraCorrect} 题`).join(' + ');
    const stageGain = round1(recommendedPlan.reduce((sum, p) => sum + p.estimatedGain, 0));
    const remainingGap = Math.max(0, round1(gap - stageGain));

    if (remainingGap > 0.5) {
      isStaged = true;
      headline = `距目标岗差 ${gap} 分：建议分阶段提分，首阶段先通过 ${planText}（可提约 ${stageGain} 分），其余约 ${remainingGap} 分需行测整体与申论同步拉升`;
    } else {
      headline = `距目标岗差 ${gap} 分 ≈ ${planText}`;
    }
  }

  const stageGain = round1(recommendedPlan.reduce((sum, p) => sum + p.estimatedGain, 0));
  const remainingGap = Math.max(0, round1(gap - stageGain));

  return {
    gap,
    lead: 0,
    reached: false,
    isStaged,
    stageGain,
    remainingGap,
    headline,
    recommendedPlan,
    options,
  };
}

/**
 * 估算某分数在仅有分位统计的城市中的百分位
 */
function estimatePercentileFromQuartiles(score, stat) {
  const min = Number(stat.minEntryScore);
  const p25 = Number(stat.p25);
  const med = Number(stat.medianEntryScore ?? stat.avgEntryScore);
  const p75 = Number(stat.p75);
  const max = Number(stat.maxEntryScore);

  const anchors = [
    { x: min, p: 0 },
    { x: p25, p: 25 },
    { x: med, p: 50 },
    { x: p75, p: 75 },
    { x: max, p: 100 },
  ].filter((a) => Number.isFinite(a.x));

  if (anchors.length < 2) return 50;
  anchors.sort((a, b) => a.x - b.x);
  if (score <= anchors[0].x) return 0;
  if (score >= anchors[anchors.length - 1].x) return 100;

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (score >= a.x && score <= b.x) {
      if (b.x === a.x) return b.p;
      return round1(a.p + ((score - a.x) / (b.x - a.x)) * (b.p - a.p));
    }
  }
  return 50;
}

/**
 * 岗位分级（默认按 ±3 分边界）：
 * - safe: 高于进面分 >= threshold 分
 * - sprint: 进面分 ±threshold 分内（[-threshold, +threshold)）
 * - gap: 低于进面分 > threshold 分
 * @param {number} scoreTotal
 * @param {number} entryScore
 * @param {number} [threshold=3]
 * @returns {'safe' | 'sprint' | 'gap'}
 */
export function classifyPositionTier(scoreTotal, entryScore, threshold = 3) {
  const bound = typeof threshold === 'number' && Number.isFinite(threshold) && threshold > 0 ? threshold : 3;
  const diff = round1(scoreTotal - entryScore);
  if (diff >= bound) return 'safe';
  if (diff >= -bound) return 'sprint';
  return 'gap';
}

function resolveScoreRuleConfig(kaoqingData, options = {}) {
  const fromData = kaoqingData?.scoreRule && typeof kaoqingData.scoreRule === 'object' ? kaoqingData.scoreRule : {};
  const fromProvince =
    options?.province?.scoreRule && typeof options.province.scoreRule === 'object' ? options.province.scoreRule : {};
  const fromOptions = options?.scoreRule && typeof options.scoreRule === 'object' ? options.scoreRule : {};

  const merged = { ...fromProvince, ...fromData, ...fromOptions };
  const totalScale =
    typeof merged.totalScale === 'number' && Number.isFinite(merged.totalScale) && merged.totalScale > 0
      ? merged.totalScale
      : 200;
  const convertedScale =
    typeof merged.convertedScale === 'number' && Number.isFinite(merged.convertedScale) && merged.convertedScale > 0
      ? merged.convertedScale
      : 100;
  const scaleDivisor =
    typeof merged.scaleDivisor === 'number' && Number.isFinite(merged.scaleDivisor) && merged.scaleDivisor > 0
      ? merged.scaleDivisor
      : totalScale / convertedScale;
  const rawPassLine = merged.passLine200 ?? merged.passLine;
  const passLine200 =
    typeof rawPassLine === 'number' && Number.isFinite(rawPassLine) && rawPassLine > 0 ? rawPassLine : null;
  const passLineXingce =
    typeof merged.passLineXingce === 'number' && Number.isFinite(merged.passLineXingce) && merged.passLineXingce > 0
      ? merged.passLineXingce
      : null;
  const defaultShenlunAssumed =
    typeof merged.defaultShenlunAssumed === 'number' &&
    Number.isFinite(merged.defaultShenlunAssumed) &&
    merged.defaultShenlunAssumed >= 0
      ? merged.defaultShenlunAssumed
      : 65;
  const tierThreshold =
    typeof options.tierThreshold === 'number' && Number.isFinite(options.tierThreshold) && options.tierThreshold > 0
      ? options.tierThreshold
      : typeof merged.tierThreshold === 'number' && Number.isFinite(merged.tierThreshold) && merged.tierThreshold > 0
        ? merged.tierThreshold
        : 3;

  const moduleWeights =
    Array.isArray(options.moduleWeights) && options.moduleWeights.length > 0
      ? options.moduleWeights
      : Array.isArray(merged.moduleWeights) && merged.moduleWeights.length > 0
        ? merged.moduleWeights
        : Array.isArray(kaoqingData?.moduleWeights) && kaoqingData.moduleWeights.length > 0
          ? kaoqingData.moduleWeights
          : null;

  return {
    totalScale,
    convertedScale,
    scaleDivisor,
    passLine200,
    passLineXingce,
    passLineLabel: typeof merged.passLineLabel === 'string' && merged.passLineLabel.trim() ? merged.passLineLabel.trim() : '公共科目合格线',
    defaultShenlunAssumed,
    tierThreshold,
    note: typeof merged.note === 'string' ? merged.note : '',
    moduleWeights,
  };
}

function resolvePositioningScore(options, scoreRule) {
  let xingceScore =
    typeof options.xingceScore === 'number' && Number.isFinite(options.xingceScore) ? options.xingceScore : null;
  let shenlunScore =
    typeof options.shenlunScore === 'number' && Number.isFinite(options.shenlunScore) ? options.shenlunScore : null;
  let shenlunAssumed = false;
  let score200 = 0;
  let score100 = 0;

  if (typeof options.totalScore200 === 'number' && Number.isFinite(options.totalScore200)) {
    score200 = round1(Math.max(0, Math.min(scoreRule.totalScale, options.totalScore200)));
    score100 = round1(score200 / scoreRule.scaleDivisor);
  } else if (typeof options.totalScore100 === 'number' && Number.isFinite(options.totalScore100)) {
    score100 = round1(Math.max(0, Math.min(scoreRule.convertedScale, options.totalScore100)));
    score200 = round1(score100 * scoreRule.scaleDivisor);
  } else {
    const xc = xingceScore ?? 0;
    if (xingceScore !== null && shenlunScore === null) {
      // 仅有行测模考分时按省份默认申论参考分暂估，并显式标出 shenlunAssumed
      shenlunScore = scoreRule.defaultShenlunAssumed;
      shenlunAssumed = true;
    }
    const sl = shenlunScore ?? 0;
    score200 = round1(Math.max(0, Math.min(scoreRule.totalScale, xc + sl)));
    score100 = round1(score200 / scoreRule.scaleDivisor);
  }

  return {
    score200,
    score100,
    scoreTotal: score200,
    scoreConverted: score100,
    totalScale: scoreRule.totalScale,
    convertedScale: scoreRule.convertedScale,
    xingceScore,
    shenlunScore,
    shenlunAssumed,
    passedLine: scoreRule.passLine200 !== null ? score200 >= scoreRule.passLine200 : null,
    passLine200: scoreRule.passLine200,
    passLineXingce: scoreRule.passLineXingce,
    passLineLabel: scoreRule.passLineLabel,
  };
}

/**
 * 通用多省考情定位与选岗引擎
 * 动态读取 kaoqingData.scoreRule 与 moduleWeights，无省份硬编码
 *
 * @param {object} kaoqingData - 任意省份考情数据包（如 fujian/kaoqing.json 或 provinces/liaoning/kaoqing.json）
 * @param {{
 *   xingceScore?: number,
 *   shenlunScore?: number,
 *   totalScore200?: number,
 *   totalScore100?: number,
 *   province?: { id?: string, name?: string, shortName?: string, scoreRule?: object },
 *   scoreRule?: object,
 *   moduleWeights?: Array<object>,
 *   tierThreshold?: number,
 *   filters?: {
 *     city?: string,
 *     category?: string,
 *     education?: string,
 *     majorKeyword?: string,
 *     keyword?: string,
 *     freshGradOnly?: boolean,
 *     tier?: 'all' | 'safe' | 'sprint' | 'gap' | 'safe_or_sprint',
 *     onlyOfficialScore?: boolean,
 *   },
 *   targetPositionId?: string,
 * }} [options]
 */
export function analyzeProvincePositioning(kaoqingData, options = {}) {
  const data = kaoqingData && typeof kaoqingData === 'object' ? kaoqingData : {};
  const allPositions = Array.isArray(data.positions) ? data.positions : [];
  const cityStats = Array.isArray(data.cityStats) ? data.cityStats : [];
  const scoreRule = resolveScoreRuleConfig(data, options);

  // 1) 双口径分数换算（默认 200分制 与 100分制，由 scoreRule 动态驱动）
  const score = resolvePositioningScore(options, scoreRule);
  const { score200 } = score;

  // 2) 全省进面分百分位排名
  const validScoredPositions = allPositions.filter(
    (p) => typeof p?.entryScore === 'number' && Number.isFinite(p.entryScore) && p.entryScore > 0
  );
  const beatenAll = validScoredPositions.filter((p) => score200 >= p.entryScore).length;
  const provincePercentile =
    validScoredPositions.length > 0 ? round1((beatenAll / validScoredPositions.length) * 100) : 0;

  // 3) 各地市排名与定位
  const positionsByCity = new Map();
  for (const pos of validScoredPositions) {
    if (!pos.city) continue;
    if (!positionsByCity.has(pos.city)) positionsByCity.set(pos.city, []);
    positionsByCity.get(pos.city).push(pos);
  }

  const cityRankings = cityStats.map((stat) => {
    const cityPos = positionsByCity.get(stat.city) || [];
    let percentile;
    if (cityPos.length > 0) {
      const beaten = cityPos.filter((p) => score200 >= p.entryScore).length;
      percentile = round1((beaten / cityPos.length) * 100);
    } else {
      percentile = estimatePercentileFromQuartiles(score200, stat);
    }
    const refScore = Number(stat.medianEntryScore ?? stat.avgEntryScore ?? 0);
    const diffToMedian = round1(score200 - refScore);
    const tier = classifyPositionTier(score200, refScore, scoreRule.tierThreshold);

    return {
      ...stat,
      percentile,
      diffToMedian,
      tier,
      positionSampleCount: cityPos.length || stat.positionCount || 0,
    };
  });

  // 4) 岗位逐条分级与多维筛选
  const filters = options.filters || {};
  const cityFilter = filters.city && filters.city !== '全部' ? String(filters.city).trim() : '';
  const categoryFilter = filters.category && filters.category !== '全部' ? String(filters.category).trim() : '';
  const eduFilter = filters.education && filters.education !== '全部' ? String(filters.education).trim() : '';
  const kw = String(filters.majorKeyword || filters.keyword || '')
    .trim()
    .toLowerCase();
  const tierFilter = filters.tier || 'all';
  const freshGradOnly = filters.freshGradOnly === true;
  const onlyOfficialScore = filters.onlyOfficialScore === true;

  const enrichedAll = validScoredPositions.map((pos) => {
    const diff = round1(score200 - pos.entryScore);
    const tier = classifyPositionTier(score200, pos.entryScore, scoreRule.tierThreshold);
    const tierLabel = tier === 'safe' ? '稳妥' : tier === 'sprint' ? '冲刺' : '需提分';
    const advice = buildImprovementAdvice(pos.entryScore - score200, scoreRule.moduleWeights);
    return {
      ...pos,
      entryScore100: round1(pos.entryScore / scoreRule.scaleDivisor),
      diff,
      tier,
      tierLabel,
      improvementAdvice: advice,
    };
  });

  const filteredPositions = enrichedAll.filter((pos) => {
    if (cityFilter && pos.city !== cityFilter) return false;
    if (categoryFilter && !(pos.category || '').includes(categoryFilter)) return false;
    if (eduFilter && !(pos.education || '').includes(eduFilter)) return false;
    if (freshGradOnly && !pos.freshGradOnly) return false;
    if (onlyOfficialScore && pos.entryScoreEstimated) return false;
    if (kw) {
      const hay = `${pos.major || ''} ${pos.department || ''} ${pos.jobTitle || ''} ${pos.county || ''} ${(pos.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    if (tierFilter === 'safe' && pos.tier !== 'safe') return false;
    if (tierFilter === 'sprint' && pos.tier !== 'sprint') return false;
    if (tierFilter === 'gap' && pos.tier !== 'gap') return false;
    if (tierFilter === 'safe_or_sprint' && pos.tier !== 'safe' && pos.tier !== 'sprint') return false;
    return true;
  });

  // 默认排序：稳妥/冲刺优先，按与进面线贴近度排列
  const tierOrder = { safe: 0, sprint: 1, gap: 2 };
  filteredPositions.sort((a, b) => {
    if (tierOrder[a.tier] !== tierOrder[b.tier]) return tierOrder[a.tier] - tierOrder[b.tier];
    return Math.abs(a.diff) - Math.abs(b.diff);
  });

  const safeCount = filteredPositions.filter((p) => p.tier === 'safe').length;
  const sprintCount = filteredPositions.filter((p) => p.tier === 'sprint').length;
  const gapCount = filteredPositions.filter((p) => p.tier === 'gap').length;

  // 目标岗位专项提分建议
  let targetPosition = null;
  let targetAdvice = null;
  if (options.targetPositionId) {
    targetPosition = enrichedAll.find((p) => String(p.id) === String(options.targetPositionId)) || null;
    targetAdvice = targetPosition ? targetPosition.improvementAdvice : null;
  }

  return {
    province: {
      id: data.provinceId || options.province?.id || '',
      name: data.provinceName || data.province || options.province?.name || '',
      shortName: data.provinceShortName || options.province?.shortName || '',
    },
    scoreRule,
    score,
    provincePercentile,
    totalEvaluatedPositions: validScoredPositions.length,
    cityRankings,
    summary: {
      totalMatched: filteredPositions.length,
      safeCount,
      sprintCount,
      gapCount,
    },
    positions: filteredPositions,
    targetPosition,
    targetAdvice,
  };
}

/**
 * 兼容旧版福建考情分析函数别名，请新代码优先使用 analyzeProvincePositioning
 * @deprecated 请使用 analyzeProvincePositioning
 */
export const analyzeFujianPositioning = analyzeProvincePositioning;

/**
 * 导出行测 Markdown 答题卡与诊断报告
 */
export function exportXingceMarkdown(paper, attempt, precomputedAnalysis = null) {
  const analysis = precomputedAnalysis || analyzeXingceAttempt(paper, attempt);
  const dateStr = new Date(attempt?.submittedAt || attempt?.updatedAt || Date.now()).toLocaleString('zh-CN', {
    hour12: false,
  });

  const lines = [
    `# ${paper?.title || '行测模考'} — 答题卡与诊断报告`,
    '',
    `- **交卷时间**：${dateStr}`,
  ];

  if (paper?.mode === 'topic') {
    const orderLabel =
      paper.orderMode === 'shuffle' ? '乱序随机' : paper.orderMode === 'newest' ? '按年份最新' : '按题库顺序';
    lines.push(`- **训练模式**：题型专项（${orderLabel}）`);
  } else if (paper?.mode === 'wrongbook') {
    lines.push(`- **训练模式**：错题重刷（${paper.orderMode === 'shuffle' ? '乱序' : '按模块顺序'}）`);
  }

  lines.push(`- **模块权重估分**：**${analysis.weightedScore} 分**（等权得分：${analysis.equalScore} 分）`);

  if (analysis.scoreRange.hasDisputedRange) {
    lines.push(
      `- **争议题估分区间**：${analysis.scoreRange.minScore} ~ ${analysis.scoreRange.maxScore} 分（含 ${analysis.scoreRange.disputedCount} 道争议题）`
    );
  }

  lines.push(
    `- **作答情况**：已答 ${analysis.answeredCount}/${analysis.totalQuestions} 题，答对 ${analysis.correctCount} 题，正确率 ${analysis.accuracy}%`,
    `- **总用时**：${formatDuration(analysis.totalTimeSec)}（题均 ${analysis.avgTimePerQuestionSec} 秒）`,
    '',
    '## 各模块表现',
    '',
    '| 模块 | 题量 | 答对 | 正确率 | 估分 | 用时 / 建议用时 | 状态 |',
    '| --- | ---: | ---: | ---: | ---: | --- | --- |'
  );

  for (const s of analysis.sections) {
    const timeText = s.recommendedMinutes > 0 ? `${formatDuration(s.totalTimeSec)} / ${s.recommendedMinutes}分` : formatDuration(s.totalTimeSec);
    const status = s.isOvertime ? `超时 +${formatDuration(s.overtimeSec)}` : '正常';
    lines.push(`| ${s.name} | ${s.total} | ${s.correct} | ${s.accuracy}% | ${s.score}/${s.maxScore} | ${timeText} | ${status} |`);
  }

  if (analysis.slowWrongTop.length > 0) {
    lines.push('', '## 高耗时错题 Top 警示', '');
    for (const item of analysis.slowWrongTop) {
      lines.push(
        `- **第 ${item.qid} 题**（${item.sectionName}）：耗时 ${item.timeSec}秒（题均 ${item.ratioToAvg}x），错选 \`${item.userAnswer}\`，正解 \`${item.correctAnswer}\` — ${item.stemPreview}`
      );
    }
  }

  if (analysis.uncertainGuessedRight.length > 0) {
    lines.push('', '## 存疑蒙对题（建议回看巩固）', '');
    for (const item of analysis.uncertainGuessedRight) {
      lines.push(`- **第 ${item.qid} 题**（${item.sectionName}）：选 \`${item.userAnswer}\` — ${item.stemPreview}`);
    }
  }

  // 错题明细
  const wrongItems = analysis.questionResults.filter((r) => r.isWrong || (!r.isAnswered && r.correctAnswer));
  if (wrongItems.length > 0) {
    lines.push('', `## 错题与未答题明细（共 ${wrongItems.length} 题）`, '');
    const qMap = new Map((paper?.questions || []).map((q) => [String(q.id), q]));
    for (const w of wrongItems) {
      const q = qMap.get(String(w.qid));
      const srcTag =
        q?.sourceShortTitle || q?.year
          ? ` ｜ 来源：${q.sourceShortTitle || `${q.year}年真题`} 第${q.sourceQid ?? w.qid}题${q.subType ? `（${q.subType}）` : ''}`
          : '';
      lines.push(
        `### 第 ${w.qid} 题（${w.sectionName}）`,
        `- 我的作答：\`${w.userAnswer || '未作答'}\` ｜ 参考答案：\`${w.correctAnswer}\`${w.timeSec ? ` ｜ 用时：${Math.round(w.timeSec)}秒` : ''}${srcTag}`,
        `- 题干：${stripHtml(q?.stem || w.stemPreview)}`
      );
      if (q?.analysis) {
        lines.push(`- 解析：${q.analysis}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * 导出申论 Markdown 答题卡与核分报告
 */
export function exportShenlunMarkdown(paper, attempt) {
  const dateStr = new Date(attempt?.submittedAt || attempt?.updatedAt || Date.now()).toLocaleString('zh-CN', {
    hour12: false,
  });
  const tasks = Array.isArray(paper?.tasks) ? paper.tasks : [];
  const shenlunAnswers = attempt?.shenlunAnswers || attempt?.taskAnswers || {};
  const rubricChecks = attempt?.rubricChecks || attempt?.checkedRubrics || {};
  const aiGrades = attempt?.aiGrades || {};

  let totalSelfScore = 0;
  let totalAiScore = 0;
  let hasAi = false;

  const taskBlocks = [];

  for (const task of tasks) {
    const text = String(shenlunAnswers[task.id] || '').trim();
    const charCount = text.replace(/\s+/g, '').length;
    const checkedIds = new Set(Array.isArray(rubricChecks[task.id]) ? rubricChecks[task.id] : []);
    const rubric = Array.isArray(task.rubric) ? task.rubric : [];
    const selfScore = rubric.reduce((sum, r) => (checkedIds.has(r.id) ? sum + (Number(r.score) || 0) : sum), 0);
    totalSelfScore += selfScore;

    const ai = aiGrades[task.id];
    if (ai && typeof ai.totalScore === 'number') {
      totalAiScore += ai.totalScore;
      hasAi = true;
    }

    const limitLabel = task.limitText || task.wordLimit || '';
    const block = [
      `## ${task.label || task.id}：${task.title || ''}（满分 ${task.score || 0} 分${limitLabel ? `｜${limitLabel}` : ''}）`,
      '',
      `> **作答字数**：${charCount} 字${task.maxChars ? ` / 上限 ${task.maxChars} 字` : ''}`,
      '',
      '### 我的作答',
      '',
      text || '（未作答）',
      '',
    ];

    if (rubric.length > 0) {
      block.push(`### 采分点自核（自评 ${round1(selfScore)} / ${task.score || 0} 分）`, '');
      for (const r of rubric) {
        const mark = checkedIds.has(r.id) ? 'x' : ' ';
        block.push(`- [${mark}] **${r.point}**（${r.score}分）`);
      }
      block.push('');
    }

    if (ai) {
      block.push(
        `### AI 批改建议（${ai.totalScore ?? '-'} / ${ai.maxScore ?? task.score ?? 0} 分${ai.level ? ` · ${ai.level}` : ''}）`,
        ''
      );
      if (Array.isArray(ai.strengths) && ai.strengths.length > 0) {
        block.push('**亮点**：', ...ai.strengths.map((s) => `- ${s}`), '');
      }
      if (Array.isArray(ai.improvements) && ai.improvements.length > 0) {
        block.push('**改进建议**：', ...ai.improvements.map((s) => `- ${s}`), '');
      }
      if (ai.rewrittenSample) {
        block.push('**升格示范**：', '', ai.rewrittenSample, '');
      }
    }

    taskBlocks.push(block.join('\n'));
  }

  const header = [
    `# ${paper?.title || '申论模考'} — 答题卡与核分报告`,
    '',
    `- **导出时间**：${dateStr}`,
    `- **自核总分**：**${round1(totalSelfScore)} / ${paper?.totalScore || 100} 分**`,
  ];

  if (hasAi) {
    header.push(`- **AI 批改总分**：**${round1(totalAiScore)} / ${paper?.totalScore || 100} 分**`);
  }

  header.push('', '---', '');
  return header.join('\n') + taskBlocks.join('\n---\n\n');
}
