/**
 * 省考刷题平台 - 试卷、多省注册表与考情结构校验器及默认元数据
 * 纯框架无关 ES Module，兼容浏览器与 Node.js
 */

export const DEFAULT_FJ_SECTIONS = Object.freeze([
  {
    id: 'sec1',
    name: '政治理论',
    title: '第一部分 政治理论',
    start: 1,
    end: 20,
    count: 20,
    weight: 0.7,
    recommendedMinutes: 12,
    difficulty: '中',
  },
  {
    id: 'sec2',
    name: '常识判断',
    title: '第二部分 常识判断',
    start: 21,
    end: 35,
    count: 15,
    weight: 0.6,
    recommendedMinutes: 10,
    difficulty: '难',
  },
  {
    id: 'sec3',
    name: '言语理解',
    title: '第三部分 言语理解与表达',
    start: 36,
    end: 65,
    count: 30,
    weight: 0.8,
    recommendedMinutes: 32,
    difficulty: '中',
  },
  {
    id: 'sec4',
    name: '数量关系',
    title: '第四部分 数量关系',
    start: 66,
    end: 75,
    count: 10,
    weight: 1.0,
    recommendedMinutes: 12,
    difficulty: '难',
  },
  {
    id: 'sec5',
    name: '判断推理',
    title: '第五部分 判断推理',
    start: 76,
    end: 105,
    count: 30,
    weight: 0.9,
    recommendedMinutes: 32,
    difficulty: '中',
  },
  {
    id: 'sec6',
    name: '资料分析',
    title: '第六部分 资料分析',
    start: 106,
    end: 120,
    count: 15,
    weight: 1.067,
    recommendedMinutes: 22,
    difficulty: '易提分',
  },
]);

/** 通用多省联考默认行测六模块配置（与 DEFAULT_FJ_SECTIONS 同源，兼容旧导出） */
export const DEFAULT_XINGCE_SECTIONS = DEFAULT_FJ_SECTIONS;

export const VALID_OPTIONS = Object.freeze(['A', 'B', 'C', 'D']);

const PROVINCE_ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
const CAPABILITY_PATH_PAIRS = Object.freeze([
  ['hasKaoqing', 'kaoqing'],
  ['hasTrends', 'trends'],
  ['hasPapers', 'papersIndex'],
  ['hasBanks', 'banksIndex'],
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveFiniteNumber(value) {
  return isFiniteNumber(value) && value > 0;
}

function isValidImageSrc(src) {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  );
}

function validateImageArray(list, label, warnings) {
  let hasImage = false;
  if (list === undefined || list === null) return hasImage;
  if (!Array.isArray(list)) {
    warnings.push(`${label}不是数组`);
    return hasImage;
  }
  for (const imgSrc of list) {
    if (isNonEmptyString(imgSrc)) {
      hasImage = true;
      if (!isValidImageSrc(imgSrc)) {
        warnings.push(`${label}中存在格式异常地址`);
      }
    }
  }
  return hasImage;
}

/**
 * 规范化单选题答案字母（兼容全角与尾随标点）
 * @param {unknown} value
 * @returns {'A'|'B'|'C'|'D'|''}
 */
export function normalizeAnswer(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\uFF21-\uFF24]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim()
    .toUpperCase();
  if (VALID_OPTIONS.includes(cleaned)) return cleaned;
  const m = cleaned.match(/^([ABCD])(?:\b|[\s.、）)])/);
  return m ? m[1] : '';
}

/**
 * 校验试卷结构（支持 xingce / shenlun）
 * @param {object} paper
 * @returns {{ valid: boolean, errors: string[], warnings: string[], stats: object }}
 */
export function validatePaper(paper) {
  const errors = [];
  const warnings = [];

  if (!isPlainObject(paper)) {
    return {
      valid: false,
      errors: ['试卷数据必须为非空对象'],
      warnings: [],
      stats: { subject: 'unknown', total: 0 },
    };
  }

  if (!isNonEmptyString(paper.id)) {
    errors.push('缺少有效的试卷唯一标识 id');
  }
  if (!isNonEmptyString(paper.title)) {
    errors.push('缺少试卷标题 title');
  }

  const subject = paper.subject;
  if (subject !== 'xingce' && subject !== 'shenlun') {
    errors.push(`未知试卷科目 subject: "${String(subject)}"（仅支持 "xingce" 或 "shenlun"）`);
    return {
      valid: false,
      errors,
      warnings,
      stats: { subject: String(subject || 'unknown'), total: 0 },
    };
  }

  if (paper.durationMinutes !== undefined && !isPositiveFiniteNumber(paper.durationMinutes)) {
    warnings.push('建议设置大于 0 的考试时长 durationMinutes');
  }

  if (subject === 'xingce') {
    return validateXingcePaper(paper, errors, warnings);
  }
  return validateShenlunPaper(paper, errors, warnings);
}

function validateXingcePaper(paper, errors, warnings) {
  const questions = Array.isArray(paper.questions) ? paper.questions : null;
  const sections = Array.isArray(paper.sections) ? paper.sections : [];
  const materials = Array.isArray(paper.materials) ? paper.materials : [];

  if (!questions || questions.length === 0) {
    errors.push('行测试卷缺少题目数组 questions 或题目数量为 0');
    return {
      valid: false,
      errors,
      warnings,
      stats: {
        subject: 'xingce',
        totalQuestions: 0,
        completeQuestions: 0,
        missingOptionsCount: 0,
        missingStemCount: 0,
        answeredCount: 0,
        disputedCount: 0,
        sectionCount: sections.length,
        materialCount: materials.length,
        withImageCount: 0,
      },
    };
  }

  const seenIds = new Set();
  let completeQuestions = 0;
  let missingOptionsCount = 0;
  let missingStemCount = 0;
  let answeredCount = 0;
  let disputedCount = 0;
  let withImageCount = 0;

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!isPlainObject(q)) {
      errors.push(`第 ${i + 1} 项题目不是有效对象`);
      continue;
    }

    const qid = q.id;
    const labelId = qid ?? i + 1;
    if (qid === undefined || qid === null || qid === '') {
      errors.push(`第 ${i + 1} 题缺少题号 id`);
    } else if (seenIds.has(String(qid))) {
      errors.push(`存在重复题号 id: ${qid}`);
    } else {
      seenIds.add(String(qid));
    }

    const hasStem = isNonEmptyString(q.stem);
    if (!hasStem) {
      missingStemCount++;
      errors.push(`第 ${labelId} 题缺少题干 stem`);
    }

    const opts = isPlainObject(q.options) ? q.options : null;
    const missingOpts = [];
    if (!opts) {
      missingOpts.push('A', 'B', 'C', 'D');
    } else {
      for (const letter of VALID_OPTIONS) {
        if (!isNonEmptyString(opts[letter])) {
          missingOpts.push(letter);
        }
      }
    }

    if (missingOpts.length > 0) {
      missingOptionsCount++;
      if (missingOpts.length === 4) {
        errors.push(`第 ${labelId} 题缺少全部选项 A-D`);
      } else {
        warnings.push(`第 ${labelId} 题缺少选项 ${missingOpts.join('/')}`);
      }
    }

    if (hasStem && missingOpts.length === 0) {
      completeQuestions++;
    }

    if (q.answer !== undefined && q.answer !== null && q.answer !== '') {
      const norm = normalizeAnswer(q.answer);
      if (!norm) {
        errors.push(`第 ${labelId} 题答案 "${q.answer}" 无效（应为 A/B/C/D）`);
      } else {
        answeredCount++;
      }
    }

    if (q.disputed) {
      disputedCount++;
      if (q.altAnswers !== undefined && !Array.isArray(q.altAnswers)) {
        warnings.push(`第 ${labelId} 题标记为争议题但 altAnswers 不是数组`);
      }
    }

    let questionHasImg = false;
    if (isNonEmptyString(q.img)) {
      questionHasImg = true;
      if (!isValidImageSrc(q.img)) {
        warnings.push(`第 ${labelId} 题配图 img 地址格式异常`);
      }
    }
    if (validateImageArray(q.imgs, `第 ${labelId} 题配图列表 imgs `, warnings)) {
      questionHasImg = true;
    }
    if (!questionHasImg && opts) {
      for (const optVal of Object.values(opts)) {
        if (typeof optVal === 'string' && /<img\b/i.test(optVal)) {
          questionHasImg = true;
          break;
        }
      }
    }
    if (questionHasImg) {
      withImageCount++;
    }

    if (q.subType !== undefined && q.subType !== null && typeof q.subType !== 'string') {
      warnings.push(`第 ${labelId} 题题型 subType 应为字符串`);
    }
    if (q.knowledgePoint !== undefined && q.knowledgePoint !== null && typeof q.knowledgePoint !== 'string') {
      warnings.push(`第 ${labelId} 题考点 knowledgePoint 应为字符串`);
    }
    validateImageArray(q.analysisImgs, `第 ${labelId} 题解析配图列表 analysisImgs `, warnings);
  }

  // 检测数字题号是否连续
  const numericIds = questions.map((q) => Number(q?.id)).filter((n) => Number.isInteger(n) && n > 0);
  if (numericIds.length === questions.length && numericIds.length > 1) {
    const sorted = [...numericIds].sort((a, b) => a - b);
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] > 1) {
        gaps.push(`${sorted[i - 1] + 1}`);
      }
    }
    if (gaps.length > 0) {
      warnings.push(`行测题号存在跳号（缺失示例：第 ${gaps.slice(0, 3).join('、')} 题）`);
    }
  }

  if (answeredCount === 0) {
    warnings.push('试卷当前未配置参考答案，交卷后无法自动判分（可后续粘贴答案）');
  } else if (answeredCount < questions.length) {
    warnings.push(`共有 ${questions.length - answeredCount} 题缺少参考答案`);
  }

  // 校验模块配置
  if (sections.length === 0) {
    warnings.push('未配置模块划分 sections，分析时将按整卷统计');
  } else {
    const secIds = new Set();
    for (const sec of sections) {
      if (!sec || !sec.id || !sec.name) {
        errors.push('sections 中存在缺少 id 或 name 的模块定义');
        continue;
      }
      if (secIds.has(sec.id)) {
        errors.push(`sections 中存在重复模块 id: ${sec.id}`);
      }
      secIds.add(sec.id);
      if (!isPositiveFiniteNumber(sec.weight)) {
        warnings.push(`模块 "${sec.name}" 缺少有效的单题权重 weight`);
      }
      if (isFiniteNumber(sec.start) && isFiniteNumber(sec.end) && sec.start > sec.end) {
        errors.push(`模块 "${sec.name}" 题号区间无效 (${sec.start} > ${sec.end})`);
      }
    }
  }

  // 校验材料绑定
  for (const mat of materials) {
    if (!mat || !mat.id) {
      warnings.push('materials 中存在缺少 id 的材料项');
      continue;
    }
    if (isFiniteNumber(mat.start) && isFiniteNumber(mat.end) && mat.start > mat.end) {
      errors.push(`材料 "${mat.title || mat.id}" 绑定题号区间无效 (${mat.start} > ${mat.end})`);
    }
    const content =
      mat.html ||
      mat.content ||
      (Array.isArray(mat.paragraphs) ? mat.paragraphs.join('') : '') ||
      mat.img ||
      (Array.isArray(mat.imgs) && mat.imgs.length > 0 ? mat.imgs[0] : '');
    if (!content || !String(content).trim()) {
      warnings.push(`材料 "${mat.title || mat.id}" 正文为空`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      subject: 'xingce',
      totalQuestions: questions.length,
      completeQuestions,
      missingOptionsCount,
      missingStemCount,
      answeredCount,
      disputedCount,
      sectionCount: sections.length,
      materialCount: materials.length,
      withImageCount,
    },
  };
}

function validateShenlunPaper(paper, errors, warnings) {
  const materials = Array.isArray(paper.materials) ? paper.materials : [];
  const tasks = Array.isArray(paper.tasks) ? paper.tasks : null;

  if (!tasks || tasks.length === 0) {
    errors.push('申论试卷缺少作答题目 tasks 或题目数量为 0');
    return {
      valid: false,
      errors,
      warnings,
      stats: {
        subject: 'shenlun',
        materialCount: materials.length,
        taskCount: 0,
        totalTaskScore: 0,
        rubricTaskCount: 0,
        totalRubricPoints: 0,
        referenceAnswerTaskCount: 0,
      },
    };
  }

  if (materials.length === 0) {
    warnings.push('申论试卷未包含给定材料 materials');
  } else {
    for (let i = 0; i < materials.length; i++) {
      const m = materials[i];
      if (!m || !m.id) {
        warnings.push(`第 ${i + 1} 篇材料缺少 id`);
      }
      const hasParagraphs = Array.isArray(m?.paragraphs) && m.paragraphs.some((p) => String(p).trim());
      const hasText = isNonEmptyString(m?.content);
      const hasHtml = isNonEmptyString(m?.html);
      if (!hasParagraphs && !hasText && !hasHtml) {
        warnings.push(`材料 "${m?.title || m?.id || i + 1}" 内容为空`);
      }
    }
  }

  const seenTaskIds = new Set();
  let totalTaskScore = 0;
  let rubricTaskCount = 0;
  let totalRubricPoints = 0;
  let referenceAnswerTaskCount = 0;

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (!isPlainObject(t)) {
      errors.push(`第 ${i + 1} 道申论题不是有效对象`);
      continue;
    }
    if (!t.id) {
      errors.push(`第 ${i + 1} 道申论题缺少 id`);
    } else if (seenTaskIds.has(String(t.id))) {
      errors.push(`申论题目存在重复 id: ${t.id}`);
    } else {
      seenTaskIds.add(String(t.id));
    }

    const promptText = t.prompt || t.title || t.requirement || t.requirements || '';
    if (!String(promptText).trim()) {
      errors.push(`申论题目 ${t.id || i + 1} 缺少题干 prompt/title`);
    }

    if (!isPositiveFiniteNumber(t.score)) {
      errors.push(`申论题目 "${t.title || t.id || i + 1}" 缺少有效的正数满分值 score`);
    } else {
      totalTaskScore += t.score;
    }

    if (isFiniteNumber(t.minChars) && isPositiveFiniteNumber(t.maxChars) && t.minChars > t.maxChars) {
      warnings.push(`申论题目 "${t.title || t.id}" 字数下限 (${t.minChars}) 大于上限 (${t.maxChars})`);
    }

    if (Array.isArray(t.rubric) && t.rubric.length > 0) {
      rubricTaskCount++;
      totalRubricPoints += t.rubric.length;
      const rubricSum = t.rubric.reduce((acc, r) => acc + (isFiniteNumber(r?.score) ? r.score : 0), 0);
      if (isFiniteNumber(t.score) && Math.abs(rubricSum - t.score) > 0.01) {
        warnings.push(
          `申论题目 "${t.title || t.id}" 采分点分值之和 (${rubricSum}) 与该题满分 (${t.score}) 不一致`
        );
      }
    }

    if (isNonEmptyString(t.referenceAnswer) || isNonEmptyString(t.analysis)) {
      referenceAnswerTaskCount++;
    }
    validateImageArray(t.analysisImgs, `申论题目 "${t.title || t.id}" 解析配图列表 analysisImgs `, warnings);
  }

  const expectedTotal = isPositiveFiniteNumber(paper.totalScore) ? paper.totalScore : 100;
  if (totalTaskScore > 0 && Math.abs(totalTaskScore - expectedTotal) > 0.01) {
    warnings.push(`各题满分之和 (${totalTaskScore}) 与试卷总分 (${expectedTotal}) 不一致`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      subject: 'shenlun',
      materialCount: materials.length,
      taskCount: tasks.length,
      totalTaskScore,
      rubricTaskCount,
      totalRubricPoints,
      referenceAnswerTaskCount,
    },
  };
}

/**
 * 校验多省数据注册表 provinces.json 结构与能力/路径一致性
 * @param {object} indexData
 * @returns {{ valid: boolean, errors: string[], warnings: string[], stats: object }}
 */
export function validateProvincesIndex(indexData) {
  const errors = [];
  const warnings = [];
  const stats = {
    provinceCount: 0,
    kaoqingCount: 0,
    trendsCount: 0,
    papersCount: 0,
    banksCount: 0,
  };

  if (!isPlainObject(indexData)) {
    return { valid: false, errors: ['provinces.json 必须为非空对象'], warnings, stats };
  }

  if (!isNonEmptyString(indexData.version)) {
    errors.push('provinces.json 缺少 version');
  }
  if (!Array.isArray(indexData.provinces) || indexData.provinces.length === 0) {
    errors.push('provinces.json 缺少有效的 provinces 数组');
    return { valid: false, errors, warnings, stats };
  }

  const seenIds = new Set();
  for (let i = 0; i < indexData.provinces.length; i++) {
    const prov = indexData.provinces[i];
    if (!isPlainObject(prov)) {
      errors.push(`provinces[${i}] 必须为对象`);
      continue;
    }

    const pid = prov.id;
    if (!isNonEmptyString(pid) || !PROVINCE_ID_RE.test(pid)) {
      errors.push(`provinces[${i}] 的 id "${String(pid)}" 无效（需为小写字母开头的 slug）`);
    } else if (seenIds.has(pid)) {
      errors.push(`provinces.json 存在重复省份 id: ${pid}`);
    } else {
      seenIds.add(pid);
    }

    if (!isNonEmptyString(prov.name)) errors.push(`省份 "${pid || i}" 缺少 name`);
    if (!isNonEmptyString(prov.shortName)) errors.push(`省份 "${pid || i}" 缺少 shortName`);
    if (!isNonEmptyString(prov.examSystem)) warnings.push(`省份 "${pid || i}" 缺少 examSystem 考制说明`);

    if (!Array.isArray(prov.cities) || prov.cities.length === 0) {
      errors.push(`省份 "${pid || i}" 缺少地市列表 cities`);
    } else if (prov.cities.some((c) => !isNonEmptyString(c))) {
      errors.push(`省份 "${pid || i}" 的 cities 中存在空项`);
    }

    if (!isPlainObject(prov.scoreRule)) {
      errors.push(`省份 "${pid || i}" 缺少 scoreRule`);
    } else if (Array.isArray(prov.scoreRule.moduleWeights)) {
      for (const mw of prov.scoreRule.moduleWeights) {
        if (!isPlainObject(mw) || !isNonEmptyString(mw.id) || !isNonEmptyString(mw.name)) {
          errors.push(`省份 "${pid || i}" 的 scoreRule.moduleWeights 存在缺少 id/name 的条目`);
        } else if (!isPositiveFiniteNumber(mw.weight) && !isPositiveFiniteNumber(mw.gainPerQ)) {
          errors.push(`省份 "${pid || i}" 模块 "${mw.id}" 缺少有效正数权重`);
        }
      }
    }

    if (!isPlainObject(prov.capabilities)) {
      errors.push(`省份 "${pid || i}" 缺少 capabilities`);
    }
    if (!isPlainObject(prov.dataPaths)) {
      errors.push(`省份 "${pid || i}" 缺少 dataPaths`);
    }

    if (isPlainObject(prov.capabilities) && isPlainObject(prov.dataPaths)) {
      for (const [capKey, pathKey] of CAPABILITY_PATH_PAIRS) {
        if (typeof prov.capabilities[capKey] !== 'boolean') {
          errors.push(`省份 "${pid || i}" capabilities.${capKey} 必须为布尔值`);
        }
        if (prov.capabilities[capKey] && !isNonEmptyString(prov.dataPaths[pathKey])) {
          errors.push(`省份 "${pid || i}" 声明 ${capKey}=true 但缺少 dataPaths.${pathKey}`);
        }
      }
      if (prov.capabilities.hasKaoqing) stats.kaoqingCount++;
      if (prov.capabilities.hasTrends) stats.trendsCount++;
      if (prov.capabilities.hasPapers) stats.papersCount++;
      if (prov.capabilities.hasBanks) stats.banksCount++;
    }
  }

  stats.provinceCount = seenIds.size;
  if (!isNonEmptyString(indexData.defaultProvinceId)) {
    errors.push('provinces.json 缺少 defaultProvinceId');
  } else if (!seenIds.has(indexData.defaultProvinceId)) {
    errors.push(`defaultProvinceId "${indexData.defaultProvinceId}" 未在 provinces 列表中注册`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats,
  };
}

/**
 * 校验任意省份的考情数据包 kaoqing.json（兼顾口径诚实性与分位单调性）
 * @param {object} kaoqingData
 * @param {{ minPositions?: number, minScore?: number, maxScore?: number }} [options]
 * @returns {{ valid: boolean, errors: string[], warnings: string[], stats: object }}
 */
export function validateKaoqingData(kaoqingData, options = {}) {
  const errors = [];
  const warnings = [];
  const minPositions = typeof options.minPositions === 'number' ? options.minPositions : 1;
  const minScore = typeof options.minScore === 'number' ? options.minScore : 50;
  const maxScore = typeof options.maxScore === 'number' ? options.maxScore : 200;

  const stats = {
    cityCount: 0,
    positionCount: 0,
    officialScoredCount: 0,
    estimatedCount: 0,
    moduleWeightCount: 0,
  };

  if (!isPlainObject(kaoqingData)) {
    return { valid: false, errors: ['考情数据必须为非空对象'], warnings, stats };
  }

  if (!isNonEmptyString(kaoqingData.updatedAt)) {
    errors.push('考情数据缺少 updatedAt');
  }

  const scoreRule = kaoqingData.scoreRule;
  const moduleWeights = Array.isArray(scoreRule?.moduleWeights)
    ? scoreRule.moduleWeights
    : Array.isArray(kaoqingData.moduleWeights)
      ? kaoqingData.moduleWeights
      : null;

  if (!isPlainObject(scoreRule)) {
    errors.push('考情数据缺少 scoreRule');
  }
  if (!Array.isArray(moduleWeights) || moduleWeights.length === 0) {
    errors.push('考情数据缺少有效的 moduleWeights 数组');
  } else {
    stats.moduleWeightCount = moduleWeights.length;
    for (const mw of moduleWeights) {
      if (!isPlainObject(mw) || !isNonEmptyString(mw.id) || !isNonEmptyString(mw.name)) {
        errors.push('moduleWeights 中存在缺少 id 或 name 的模块');
      } else if (!isPositiveFiniteNumber(mw.weight) && !isPositiveFiniteNumber(mw.gainPerQ)) {
        errors.push(`moduleWeights 模块 "${mw.id}" 缺少有效正数分值权重`);
      }
    }
  }

  const cityStats = Array.isArray(kaoqingData.cityStats) ? kaoqingData.cityStats : null;
  const citiesSet = new Set();
  if (!cityStats || cityStats.length === 0) {
    errors.push('考情数据缺少地市统计 cityStats');
  } else {
    for (let i = 0; i < cityStats.length; i++) {
      const cs = cityStats[i];
      if (!isPlainObject(cs) || !isNonEmptyString(cs.city)) {
        errors.push(`cityStats[${i}] 缺少有效 city`);
        continue;
      }
      if (citiesSet.has(cs.city)) {
        errors.push(`cityStats 存在重复地市: ${cs.city}`);
      }
      citiesSet.add(cs.city);

      const numericFields = ['avgEntryScore', 'medianEntryScore', 'p25', 'p75', 'minEntryScore', 'maxEntryScore'];
      let numericValid = true;
      for (const field of numericFields) {
        if (!isPositiveFiniteNumber(cs[field])) {
          errors.push(`${cs.city}.${field} 必须为正有限数`);
          numericValid = false;
        }
      }
      if (
        numericValid &&
        !(
          cs.minEntryScore <= cs.p25 &&
          cs.p25 <= cs.medianEntryScore &&
          cs.medianEntryScore <= cs.p75 &&
          cs.p75 <= cs.maxEntryScore
        )
      ) {
        errors.push(`${cs.city} 进面分分位数不满足单调递增关系`);
      }
      if (!isNonEmptyString(cs.dataNote)) {
        warnings.push(`${cs.city} 缺少口径说明 dataNote`);
      }
    }
    stats.cityCount = citiesSet.size;
  }

  const positions = Array.isArray(kaoqingData.positions) ? kaoqingData.positions : null;
  if (!positions || positions.length < minPositions) {
    errors.push(`考情数据岗位数量不足（当前 ${positions ? positions.length : 0}，至少需 ${minPositions} 岗）`);
  } else {
    const seenPosIds = new Set();
    const requiredTextFields = ['city', 'department', 'jobTitle', 'category', 'major', 'education', 'source'];

    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i];
      if (!isPlainObject(pos)) {
        errors.push(`positions[${i}] 不是有效对象`);
        continue;
      }
      const pid = pos.id;
      if (!isNonEmptyString(pid)) {
        errors.push(`positions[${i}] 缺少 id`);
      } else if (seenPosIds.has(pid)) {
        errors.push(`存在重复岗位 id: ${pid}`);
      } else {
        seenPosIds.add(pid);
      }

      for (const field of requiredTextFields) {
        if (!isNonEmptyString(pos[field])) {
          errors.push(`岗位 "${pid || i}" 缺少文本字段 ${field}`);
        }
      }
      if (isNonEmptyString(pos.city) && citiesSet.size > 0 && !citiesSet.has(pos.city)) {
        errors.push(`岗位 "${pid || i}" 地市 "${pos.city}" 未在 cityStats 中登记`);
      }
      if (!Number.isInteger(pos.recruitCount) || pos.recruitCount < 1) {
        errors.push(`岗位 "${pid || i}" recruitCount 必须为正整数`);
      }
      if (typeof pos.freshGradOnly !== 'boolean') {
        errors.push(`岗位 "${pid || i}" freshGradOnly 必须为布尔值`);
      }
      if (!isFiniteNumber(pos.entryScore) || pos.entryScore < minScore || pos.entryScore > maxScore) {
        errors.push(`岗位 "${pid || i}" entryScore (${pos.entryScore}) 超出合理区间 [${minScore}, ${maxScore}]`);
      }
      if (typeof pos.entryScoreEstimated !== 'boolean') {
        errors.push(`岗位 "${pid || i}" entryScoreEstimated 必须为布尔值`);
      } else if (pos.entryScoreEstimated) {
        stats.estimatedCount++;
        if (isNonEmptyString(pos.source) && !/(估算|参考|推算)/.test(pos.source)) {
          errors.push(`估算岗位 "${pid || i}" 的 source 未诚实标注估算/参考口径`);
        }
      } else {
        stats.officialScoredCount++;
        if (isNonEmptyString(pos.source) && !/(官方|公示|实测|人社|人事考试|组织部|招考)/.test(pos.source)) {
          warnings.push(`官方实测岗位 "${pid || i}" 的 source 建议注明官方来源`);
        }
      }
    }
    stats.positionCount = positions.length;
  }

  const scoreDistribution = Array.isArray(kaoqingData.scoreDistribution) ? kaoqingData.scoreDistribution : null;
  if (!scoreDistribution || scoreDistribution.length === 0) {
    warnings.push('考情数据缺少 scoreDistribution 分数段分布');
  } else if (positions) {
    let bucketSum = 0;
    for (const b of scoreDistribution) {
      if (!isPlainObject(b) || !isFiniteNumber(b.min) || !isFiniteNumber(b.max) || b.min > b.max) {
        errors.push('scoreDistribution 包含非法分数桶区间');
        continue;
      }
      if (!Number.isInteger(b.count) || b.count < 0) {
        errors.push(`scoreDistribution 桶 "${b.label || ''}" count 必须为非负整数`);
        continue;
      }
      bucketSum += b.count;
    }
    if (bucketSum !== positions.length) {
      errors.push(`scoreDistribution 桶计数之和 (${bucketSum}) 与岗位总数 (${positions.length}) 不一致`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats,
  };
}

/**
 * 从行测试卷中按模块截取专项练习虚拟套卷
 * @param {object} sourcePaper
 * @param {string[]} sectionIds
 * @param {{ title?: string }} [options]
 * @returns {object}
 */
export function slicePaperBySections(sourcePaper, sectionIds, options = {}) {
  if (!sourcePaper || sourcePaper.subject !== 'xingce') {
    throw new Error('仅支持对行测试卷进行模块专项抽题');
  }
  const idSet = new Set(Array.isArray(sectionIds) ? sectionIds : [sectionIds]);
  const selectedSections = (sourcePaper.sections || []).filter((s) => idSet.has(s.id));
  const selectedQuestions = (sourcePaper.questions || []).filter((q) => {
    if (q.sectionId && idSet.has(q.sectionId)) return true;
    const qNum = Number(q.id);
    if (!Number.isNaN(qNum)) {
      return selectedSections.some(
        (s) => isFiniteNumber(s.start) && isFiniteNumber(s.end) && qNum >= s.start && qNum <= s.end
      );
    }
    return false;
  });

  const qNumSet = new Set(selectedQuestions.map((q) => Number(q.id)).filter((n) => !Number.isNaN(n)));
  const qMatIdSet = new Set(selectedQuestions.map((q) => q.materialId).filter(Boolean));
  const relatedMaterials = (sourcePaper.materials || []).filter((m) => {
    if (m?.id && qMatIdSet.has(m.id)) return true;
    if (!isFiniteNumber(m?.start) || !isFiniteNumber(m?.end)) return false;
    for (let n = m.start; n <= m.end; n++) {
      if (qNumSet.has(n)) return true;
    }
    return false;
  });

  const recMinutes = selectedSections.reduce((sum, s) => sum + (s.recommendedMinutes || 0), 0);
  const sectionLabel = selectedSections.map((s) => s.name).join('+') || '专项';

  return {
    ...sourcePaper,
    id: `${sourcePaper.id}__sec_${[...idSet].join('_')}`,
    sourcePaperId: sourcePaper.id,
    isVirtual: true,
    mode: 'section',
    title: options.title || `${sourcePaper.title} · ${sectionLabel}专项`,
    durationMinutes: recMinutes > 0 ? recMinutes : Math.max(10, Math.round(selectedQuestions.length * 1.0)),
    sections: selectedSections.map((s) => ({ ...s })),
    materials: relatedMaterials.map((m) => ({ ...m })),
    questions: selectedQuestions.map((q) => ({ ...q })),
  };
}
