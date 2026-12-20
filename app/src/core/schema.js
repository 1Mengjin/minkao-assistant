/**
 * 省考刷题平台 - 试卷结构校验器与默认元数据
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

export const VALID_OPTIONS = Object.freeze(['A', 'B', 'C', 'D']);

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

/**
 * 规范化单选题答案字母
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

  if (!paper || typeof paper !== 'object' || Array.isArray(paper)) {
    return {
      valid: false,
      errors: ['试卷数据必须为非空对象'],
      warnings: [],
      stats: { subject: 'unknown', total: 0 },
    };
  }

  if (!paper.id || typeof paper.id !== 'string' || !paper.id.trim()) {
    errors.push('缺少有效的试卷唯一标识 id');
  }
  if (!paper.title || typeof paper.title !== 'string' || !paper.title.trim()) {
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

  if (paper.durationMinutes !== undefined) {
    if (typeof paper.durationMinutes !== 'number' || paper.durationMinutes <= 0) {
      warnings.push('建议设置大于 0 的考试时长 durationMinutes');
    }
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
    if (!q || typeof q !== 'object') {
      errors.push(`第 ${i + 1} 项题目不是有效对象`);
      continue;
    }

    const qid = q.id;
    if (qid === undefined || qid === null || qid === '') {
      errors.push(`第 ${i + 1} 题缺少题号 id`);
    } else if (seenIds.has(String(qid))) {
      errors.push(`存在重复题号 id: ${qid}`);
    } else {
      seenIds.add(String(qid));
    }

    const hasStem = typeof q.stem === 'string' && q.stem.trim().length > 0;
    if (!hasStem) {
      missingStemCount++;
      errors.push(`第 ${qid ?? i + 1} 题缺少题干 stem`);
    }

    const opts = q.options && typeof q.options === 'object' ? q.options : null;
    const missingOpts = [];
    if (!opts) {
      missingOpts.push('A', 'B', 'C', 'D');
    } else {
      for (const letter of VALID_OPTIONS) {
        if (typeof opts[letter] !== 'string' || !opts[letter].trim()) {
          missingOpts.push(letter);
        }
      }
    }

    if (missingOpts.length > 0) {
      missingOptionsCount++;
      if (missingOpts.length === 4) {
        errors.push(`第 ${qid ?? i + 1} 题缺少全部选项 A-D`);
      } else {
        warnings.push(`第 ${qid ?? i + 1} 题缺少选项 ${missingOpts.join('/')}`);
      }
    }

    if (hasStem && missingOpts.length === 0) {
      completeQuestions++;
    }

    if (q.answer !== undefined && q.answer !== null && q.answer !== '') {
      const norm = normalizeAnswer(q.answer);
      if (!norm) {
        errors.push(`第 ${qid ?? i + 1} 题答案 "${q.answer}" 无效（应为 A/B/C/D）`);
      } else {
        answeredCount++;
      }
    }

    if (q.disputed) {
      disputedCount++;
      if (q.altAnswers !== undefined && !Array.isArray(q.altAnswers)) {
        warnings.push(`第 ${qid ?? i + 1} 题标记为争议题但 altAnswers 不是数组`);
      }
    }

    let questionHasImg = false;
    if (typeof q.img === 'string' && q.img.trim()) {
      questionHasImg = true;
      if (!isValidImageSrc(q.img)) {
        warnings.push(`第 ${qid ?? i + 1} 题配图 img 地址格式异常`);
      }
    }
    if (q.imgs !== undefined && q.imgs !== null) {
      if (!Array.isArray(q.imgs)) {
        warnings.push(`第 ${qid ?? i + 1} 题配图列表 imgs 不是数组`);
      } else {
        for (const imgSrc of q.imgs) {
          if (typeof imgSrc === 'string' && imgSrc.trim()) {
            questionHasImg = true;
            if (!isValidImageSrc(imgSrc)) {
              warnings.push(`第 ${qid ?? i + 1} 题配图 imgs 中存在格式异常地址`);
            }
          }
        }
      }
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
      warnings.push(`第 ${qid ?? i + 1} 题题型 subType 应为字符串`);
    }
    if (q.knowledgePoint !== undefined && q.knowledgePoint !== null && typeof q.knowledgePoint !== 'string') {
      warnings.push(`第 ${qid ?? i + 1} 题考点 knowledgePoint 应为字符串`);
    }
    if (q.analysisImgs !== undefined && q.analysisImgs !== null) {
      if (!Array.isArray(q.analysisImgs)) {
        warnings.push(`第 ${qid ?? i + 1} 题解析配图列表 analysisImgs 不是数组`);
      } else {
        for (const imgSrc of q.analysisImgs) {
          if (typeof imgSrc === 'string' && imgSrc.trim() && !isValidImageSrc(imgSrc)) {
            warnings.push(`第 ${qid ?? i + 1} 题解析配图 analysisImgs 中存在格式异常地址`);
          }
        }
      }
    }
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
      if (typeof sec.weight !== 'number' || sec.weight <= 0) {
        warnings.push(`模块 "${sec.name}" 缺少有效的单题权重 weight`);
      }
      if (typeof sec.start === 'number' && typeof sec.end === 'number' && sec.start > sec.end) {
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
    if (typeof mat.start === 'number' && typeof mat.end === 'number' && mat.start > mat.end) {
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
      const hasText = typeof m?.content === 'string' && m.content.trim().length > 0;
      const hasHtml = typeof m?.html === 'string' && m.html.trim().length > 0;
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
    if (!t || typeof t !== 'object') {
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

    if (typeof t.score !== 'number' || !Number.isFinite(t.score) || t.score <= 0) {
      errors.push(`申论题目 "${t.title || t.id || i + 1}" 缺少有效的正数满分值 score`);
    } else {
      totalTaskScore += t.score;
    }

    if (typeof t.minChars === 'number' && typeof t.maxChars === 'number' && t.maxChars > 0 && t.minChars > t.maxChars) {
      warnings.push(`申论题目 "${t.title || t.id}" 字数下限 (${t.minChars}) 大于上限 (${t.maxChars})`);
    }

    if (Array.isArray(t.rubric) && t.rubric.length > 0) {
      rubricTaskCount++;
      totalRubricPoints += t.rubric.length;
      const rubricSum = t.rubric.reduce((acc, r) => acc + (typeof r?.score === 'number' ? r.score : 0), 0);
      if (typeof t.score === 'number' && Math.abs(rubricSum - t.score) > 0.01) {
        warnings.push(
          `申论题目 "${t.title || t.id}" 采分点分值之和 (${rubricSum}) 与该题满分 (${t.score}) 不一致`
        );
      }
    }

    const hasRefAnswer =
      (typeof t.referenceAnswer === 'string' && t.referenceAnswer.trim().length > 0) ||
      (typeof t.analysis === 'string' && t.analysis.trim().length > 0);
    if (hasRefAnswer) {
      referenceAnswerTaskCount++;
    }
    if (t.analysisImgs !== undefined && t.analysisImgs !== null) {
      if (!Array.isArray(t.analysisImgs)) {
        warnings.push(`申论题目 "${t.title || t.id}" 解析配图列表 analysisImgs 不是数组`);
      } else {
        for (const imgSrc of t.analysisImgs) {
          if (typeof imgSrc === 'string' && imgSrc.trim() && !isValidImageSrc(imgSrc)) {
            warnings.push(`申论题目 "${t.title || t.id}" 解析配图 analysisImgs 地址格式异常`);
          }
        }
      }
    }
  }

  const expectedTotal = typeof paper.totalScore === 'number' && paper.totalScore > 0 ? paper.totalScore : 100;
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
      return selectedSections.some((s) => typeof s.start === 'number' && typeof s.end === 'number' && qNum >= s.start && qNum <= s.end);
    }
    return false;
  });

  const qNumSet = new Set(selectedQuestions.map((q) => Number(q.id)).filter((n) => !Number.isNaN(n)));
  const qMatIdSet = new Set(selectedQuestions.map((q) => q.materialId).filter(Boolean));
  const relatedMaterials = (sourcePaper.materials || []).filter((m) => {
    if (m?.id && qMatIdSet.has(m.id)) return true;
    if (typeof m.start !== 'number' || typeof m.end !== 'number') return false;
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
