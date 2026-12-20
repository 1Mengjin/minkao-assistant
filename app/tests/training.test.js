import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  shuffleArray,
  resolveYearBounds,
  matchesKnowledgePoint,
  filterBankQuestions,
  buildTopicPracticePaper,
} from '../src/core/training.js';
import { validatePaper } from '../src/core/schema.js';
import { analyzeXingceAttempt } from '../src/core/analytics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BANKS_DIR = path.resolve(__dirname, '../public/data/banks');

function makeSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeNonMaterialBank() {
  const questions = [];
  const subTypes = ['图形推理', '定义判断', '类比推理', '逻辑判断'];
  const years = [2016, 2020, 2022, 2024, 2025, 2026];
  let idx = 1;
  for (const year of years) {
    for (let s = 0; s < subTypes.length; s++) {
      const subType = subTypes[s];
      const sourcePaperId = `fj-${year}-xingce`;
      const sourceQid = 75 + s + 1;
      questions.push({
        uid: `${sourcePaperId}__q${sourceQid}`,
        sourcePaperId,
        sourcePaperTitle: `${year}年福建省考行测真题`,
        sourceShortTitle: `${year} 福建行测`,
        year,
        examType: '通用卷',
        sourceQid,
        sectionId: 'sec5',
        sectionName: '判断推理',
        subType,
        knowledgePoint: `${subType}-核心考点${idx}`,
        stem: `${year}年${subType}题干${idx}`,
        options: { A: '选项A', B: '选项B', C: '选项C', D: '选项D' },
        isHtmlOpts: false,
        img: subType === '图形推理' ? `./data/papers/assets/${sourcePaperId}/q${sourceQid}.png` : '',
        imgs: subType === '图形推理' ? [`./data/papers/assets/${sourcePaperId}/q${sourceQid}.png`] : [],
        answer: ['A', 'B', 'C', 'D'][idx % 4],
        analysis: `解析内容 ${idx}`,
        analysisImgs: [],
        disputed: false,
        altAnswers: [],
        materialId: null,
      });
      idx++;
    }
  }
  return {
    version: '1.0',
    id: 'sec5',
    name: '判断推理',
    totalQuestions: questions.length,
    yearRange: [2016, 2026],
    years,
    subTypes: subTypes.map((name) => ({ name, count: years.length })),
    materials: {},
    questions,
  };
}

function makeSec6MaterialBank() {
  const materials = {};
  const questions = [];
  const specs = [
    { year: 2022, paperId: 'fj-2022-xingce', matLocal: 'mat1', count: 5, baseQid: 106 },
    { year: 2023, paperId: 'fj-2023-xingce', matLocal: 'mat1', count: 5, baseQid: 106 },
    { year: 2024, paperId: 'fj-2024-xingce', matLocal: 'mat1', count: 5, baseQid: 106 },
    { year: 2025, paperId: 'fj-2025-xingce', matLocal: 'mat1', count: 5, baseQid: 106 },
    { year: 2026, paperId: 'fj-2026-xingce', matLocal: 'mat1', count: 5, baseQid: 106 },
  ];

  for (const sp of specs) {
    const matId = `${sp.paperId}__${sp.matLocal}`;
    materials[matId] = {
      id: matId,
      title: `${sp.year}年资料分析材料一`,
      html: `<p>${sp.year}年全省生产总值统计表</p><img src="./data/papers/assets/${sp.paperId}/chart.png">`,
      sourcePaperId: sp.paperId,
      sourcePaperTitle: `${sp.year}年福建省考行测真题`,
      sourceShortTitle: `${sp.year} 福建行测`,
      year: sp.year,
      examType: '通用卷',
    };
    // 故意以乱序插入题库中，验证引擎能在每组材料内按 sourceQid 升序排列
    for (let k = sp.count - 1; k >= 0; k--) {
      const sourceQid = sp.baseQid + k;
      questions.push({
        uid: `${sp.paperId}__q${sourceQid}`,
        sourcePaperId: sp.paperId,
        sourcePaperTitle: `${sp.year}年福建省考行测真题`,
        sourceShortTitle: `${sp.year} 福建行测`,
        year: sp.year,
        examType: '通用卷',
        sourceQid,
        sectionId: 'sec6',
        sectionName: '资料分析',
        subType: '资料分析',
        knowledgePoint: '增长率计算',
        stem: `${sp.year}年资料题第${sourceQid}题`,
        options: { A: '10%', B: '12%', C: '15%', D: '18%' },
        isHtmlOpts: false,
        img: '',
        imgs: [],
        answer: 'B',
        analysis: '公式计算解析',
        analysisImgs: [],
        disputed: false,
        altAnswers: [],
        materialId: matId,
      });
    }
  }

  return {
    version: '1.0',
    id: 'sec6',
    name: '资料分析',
    totalQuestions: questions.length,
    yearRange: [2022, 2026],
    years: [2022, 2023, 2024, 2025, 2026],
    subTypes: [{ name: '资料分析', count: questions.length }],
    materials,
    questions,
  };
}

test('shuffleArray 遵守 Fisher-Yates 无副作用原则且支持确定性 RNG 与随机重排', () => {
  const original = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const snapshot = [...original];

  const a = shuffleArray(original, makeSeededRng(101));
  const b = shuffleArray(original, makeSeededRng(101));
  const c = shuffleArray(original, makeSeededRng(202));

  // 不修改原数组
  assert.deepEqual(original, snapshot);
  // 相同种子结果完全一致
  assert.deepEqual(a, b);
  // 不同种子排列不同，但元素集合相同
  assert.notDeepEqual(a, c);
  assert.deepEqual([...a].sort((x, y) => x - y), original);
  assert.deepEqual([...c].sort((x, y) => x - y), original);
  assert.deepEqual(shuffleArray([]), []);
  assert.deepEqual(shuffleArray(null), []);
});

test('resolveYearBounds 正确解析 all / 3y / 5y / 10y / 区间对象 / 单年份', () => {
  const years = [2008, 2017, 2022, 2024, 2026];
  assert.deepEqual(resolveYearBounds('all', years), { min: null, max: null });
  assert.deepEqual(resolveYearBounds('3y', years), { min: 2024, max: 2026 });
  assert.deepEqual(resolveYearBounds('5y', years), { min: 2022, max: 2026 });
  assert.deepEqual(resolveYearBounds('10y', years), { min: 2017, max: 2026 });
  assert.deepEqual(resolveYearBounds({ min: 2019, max: 2023 }, years), { min: 2019, max: 2023 });
  assert.deepEqual(resolveYearBounds(2024, years), { min: 2024, max: 2024 });
});

test('buildTopicPracticePaper 支持题型筛选、年份范围、乱序/最新/顺序、excludeUids 与优先未做题', () => {
  const bank = makeNonMaterialBank();

  // 1) 子题型 + 近3年筛选 + 乱序
  const paper1 = buildTopicPracticePaper(bank, {
    subType: '图形推理',
    yearRange: '3y', // 2024..2026
    count: 10,
    order: 'shuffle',
    rng: makeSeededRng(7),
  });
  assert.ok(paper1);
  assert.equal(paper1.mode, 'topic');
  assert.equal(paper1.orderMode, 'shuffle');
  assert.equal(paper1.questions.length, 3);
  assert.deepEqual(paper1.questions.map((q) => q.id), [1, 2, 3]);
  assert.ok(paper1.questions.every((q) => q.subType === '图形推理' && q.year >= 2024));
  assert.ok(paper1.questions.every((q) => q.uid && q.sourcePaperId && q.sourceShortTitle && q.knowledgePoint));

  // 生成的虚拟卷必须 0 Error / 0 Warning 通过 validatePaper
  const vRes = validatePaper(paper1);
  assert.equal(vRes.valid, true, vRes.errors.join('; '));
  assert.equal(vRes.warnings.length, 0, vRes.warnings.join('; '));

  // 2) newest 顺序应严格按年份降序
  const newestPaper = buildTopicPracticePaper(bank, {
    subType: 'all',
    yearRange: 'all',
    count: 8,
    order: 'newest',
  });
  assert.equal(newestPaper.questions.length, 8);
  for (let i = 1; i < newestPaper.questions.length; i++) {
    assert.ok(newestPaper.questions[i - 1].year >= newestPaper.questions[i].year);
  }

  // 3) prioritizeUnseen：未做题必须排在已做题之前，且桶内仍乱序
  const seenUids = bank.questions.slice(0, 20).map((q) => q.uid); // 20题已做，4题未做
  const unseenSet = new Set(bank.questions.slice(20).map((q) => q.uid));
  const unseenFirst = buildTopicPracticePaper(bank, {
    count: 6,
    order: 'shuffle',
    prioritizeUnseen: true,
    attemptedUids: seenUids,
    rng: makeSeededRng(99),
  });
  assert.equal(unseenFirst.questions.length, 6);
  // 前 4 题必须全部是未做题
  for (let i = 0; i < 4; i++) {
    assert.ok(unseenSet.has(unseenFirst.questions[i].uid), `第 ${i + 1} 题应为未做题`);
  }
  // 后 2 题从已做题中补齐
  for (let i = 4; i < 6; i++) {
    assert.ok(!unseenSet.has(unseenFirst.questions[i].uid));
  }

  // 4) excludeUids 严格排除指定题，全部排除后返回 null
  const excluded = bank.questions.slice(0, 22).map((q) => q.uid);
  const remPaper = buildTopicPracticePaper(bank, {
    count: 10,
    excludeUids: excluded,
    rng: makeSeededRng(11),
  });
  assert.equal(remPaper.questions.length, 2);
  assert.ok(remPaper.questions.every((q) => !excluded.includes(q.uid)));

  const emptyPaper = buildTopicPracticePaper(bank, {
    excludeUids: bank.questions.map((q) => q.uid),
  });
  assert.equal(emptyPaper, null);

  // 5) filterBankQuestions 统计与实际一致
  const preview = filterBankQuestions(bank, {
    subType: '逻辑判断',
    yearRange: '5y',
    attemptedUids: seenUids,
  });
  assert.equal(preview.matchedCount, 4); // 2022, 2024, 2025, 2026
  assert.equal(preview.unseenCount, 1); // 仅 2026 未做
});

test('buildTopicPracticePaper 资料分析(sec6) 必须按材料整组打乱并重写 start/end 与 1..N 题号', () => {
  const sec6Bank = makeSec6MaterialBank();

  // 目标 15 题 = 3 组完整材料
  const p1 = buildTopicPracticePaper(sec6Bank, {
    count: 15,
    order: 'shuffle',
    rng: makeSeededRng(12345),
  });
  const p2 = buildTopicPracticePaper(sec6Bank, {
    count: 15,
    order: 'shuffle',
    rng: makeSeededRng(67890),
  });

  assert.ok(p1 && p2);
  assert.equal(p1.questions.length, 15);
  assert.equal(p1.materials.length, 3);
  assert.equal(p1.topicConfig.materialGroupCount, 3);

  // 不同种子应打乱材料组顺序
  const order1 = p1.materials.map((m) => m.id);
  const order2 = p2.materials.map((m) => m.id);
  assert.notDeepEqual(order1, order2);

  // 校验每份材料的 start/end 严格连续覆盖 1..15，且组内题目全部归属该材料并按 sourceQid 升序
  let expectedStart = 1;
  for (const mat of p1.materials) {
    assert.equal(mat.start, expectedStart);
    assert.equal(mat.end, expectedStart + 4);
    const groupQs = p1.questions.filter((q) => q.id >= mat.start && q.id <= mat.end);
    assert.equal(groupQs.length, 5);
    assert.ok(groupQs.every((q) => q.materialId === mat.id));
    for (let i = 1; i < groupQs.length; i++) {
      assert.ok(groupQs[i - 1].sourceQid < groupQs[i].sourceQid, '材料组内应保持原题号升序');
    }
    expectedStart = mat.end + 1;
  }
  assert.equal(expectedStart, 16);

  // 校验整卷合法且诊断无 NaN
  const check = validatePaper(p1);
  assert.equal(check.valid, true, check.errors.join('; '));
  assert.equal(check.warnings.length, 0, check.warnings.join('; '));

  const diag = analyzeXingceAttempt(p1, {
    answers: { 1: 'B', 2: 'B', 3: 'A' },
    questionTimes: { 1: 60, 2: 75, 3: 140 },
  });
  assert.equal(diag.correctCount, 2);
  assert.ok(Number.isFinite(diag.weightedScore) && diag.weightedScore > 0);

  // 四舍五入到完整材料组：目标 12 题 -> 2 组 (10题，距2) 比 3 组 (15题，距3) 更近，不撕裂材料
  const pRoundDown = buildTopicPracticePaper(sec6Bank, {
    count: 12,
    order: 'shuffle',
    rng: makeSeededRng(77),
  });
  assert.equal(pRoundDown.questions.length, 10);
  assert.equal(pRoundDown.materials.length, 2);

  // 目标 13 题 -> 3 组 (15题，距2) 比 2 组 (10题，距3) 更近，保持完整材料
  const pRoundUp = buildTopicPracticePaper(sec6Bank, {
    count: 13,
    order: 'shuffle',
    rng: makeSeededRng(77),
  });
  assert.equal(pRoundUp.questions.length, 15);
  assert.equal(pRoundUp.materials.length, 3);

  // 边界情况：目标题量小于单组材料题量（count=3 < 5）时，仅截断首组且重写 start=1, end=3
  const pSmall = buildTopicPracticePaper(sec6Bank, {
    count: 3,
    order: 'shuffle',
    rng: makeSeededRng(77),
  });
  assert.equal(pSmall.questions.length, 3);
  assert.equal(pSmall.materials.length, 1);
  assert.equal(pSmall.materials[0].start, 1);
  assert.equal(pSmall.materials[0].end, 3);

  // 兼容数组形式的 bankData.materials
  const arrayMatBank = {
    ...sec6Bank,
    materials: Object.values(sec6Bank.materials),
  };
  const pArr = buildTopicPracticePaper(arrayMatBank, { count: 10, order: 'shuffle', rng: makeSeededRng(5) });
  assert.equal(pArr.questions.length, 10);
  assert.equal(pArr.materials.length, 2);
  assert.ok(pArr.materials.every((m) => m.html && m.html.includes('统计表')));
});

test('matchesKnowledgePoint 支持单标签、顿号多标签精确原子匹配与数组匹配，防止子串误匹配', () => {
  const qSinglePlane = { knowledgePoint: '几何公式类-平面图形' };
  const qSingleSolid = { knowledgePoint: '几何公式类-立体图形' };
  const qMulti = { knowledgePoint: ' 几何公式类-平面图形 、 排列组合 、 ' };
  const qEmpty = { knowledgePoint: '' };

  // 空值 / all / 仅含 all 或空字符串的数组均放行
  assert.equal(matchesKnowledgePoint(qSinglePlane, undefined), true);
  assert.equal(matchesKnowledgePoint(qSinglePlane, ''), true);
  assert.equal(matchesKnowledgePoint(qSinglePlane, 'all'), true);
  assert.equal(matchesKnowledgePoint(qEmpty, 'all'), true);
  assert.equal(matchesKnowledgePoint(qEmpty, []), true);
  assert.equal(matchesKnowledgePoint(qEmpty, ['all', '', '   ']), true);

  // 单标签精确匹配与防止子串误匹配
  assert.equal(matchesKnowledgePoint(qSinglePlane, '几何公式类-平面图形'), true);
  assert.equal(matchesKnowledgePoint(qSinglePlane, ' 几何公式类-平面图形 '), true);
  assert.equal(matchesKnowledgePoint(qSingleSolid, '几何公式类-平面图形'), false);
  assert.equal(matchesKnowledgePoint(qSinglePlane, '几何公式类-立体图形'), false);
  assert.equal(matchesKnowledgePoint(qSinglePlane, '几何公式类'), false);
  assert.equal(matchesKnowledgePoint(qSinglePlane, '平面图形'), false);
  assert.equal(matchesKnowledgePoint(qEmpty, '几何公式类-平面图形'), false);

  // 顿号分隔多标签原子拆分匹配
  assert.equal(matchesKnowledgePoint(qMulti, '几何公式类-平面图形'), true);
  assert.equal(matchesKnowledgePoint(qMulti, '排列组合'), true);
  assert.equal(matchesKnowledgePoint(qMulti, '几何公式类-立体图形'), false);
  assert.equal(matchesKnowledgePoint(qMulti, '排列'), false);

  // 字符串含顿号不拆分为 OR，仅精确匹配单个原子标签
  assert.equal(matchesKnowledgePoint(qMulti, '几何公式类-平面图形、排列组合'), false);

  // 数组多考点匹配（过滤 all 与空项，命中任一原子标签即可）
  assert.equal(matchesKnowledgePoint(qMulti, ['all', '', '工程问题', '排列组合']), true);
  assert.equal(matchesKnowledgePoint(qSinglePlane, ['几何公式类-立体图形', '几何公式类-平面图形']), true);
  assert.equal(matchesKnowledgePoint(qSingleSolid, ['几何公式类-平面图形', '排列组合']), false);
  assert.equal(matchesKnowledgePoint(qEmpty, ['几何公式类-平面图形']), false);
});

test('filterBankQuestions 与 buildTopicPracticePaper 支持 knowledgePoint + yearRange 组合筛选、标题与无匹配返回 null', () => {
  const bank = {
    version: '1.0',
    id: 'sec4',
    name: '数量关系',
    totalQuestions: 5,
    yearRange: [2021, 2026],
    years: [2021, 2023, 2024, 2025, 2026],
    subTypes: [{ name: '数学运算', count: 5 }],
    materials: {},
    questions: [
      {
        uid: 'fj-2021__q1',
        sourcePaperId: 'fj-2021-xingce',
        sourcePaperTitle: '2021年福建省考行测真题',
        sourceShortTitle: '2021 福建行测',
        year: 2021,
        examType: '通用卷',
        sourceQid: 1,
        sectionId: 'sec4',
        sectionName: '数量关系',
        subType: '数学运算',
        knowledgePoint: '几何公式类-平面图形',
        stem: '2021平面几何',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
        analysis: '解析1',
        materialId: null,
      },
      {
        uid: 'fj-2023__q2',
        sourcePaperId: 'fj-2023-xingce',
        sourcePaperTitle: '2023年福建省考行测真题',
        sourceShortTitle: '2023 福建行测',
        year: 2023,
        examType: '通用卷',
        sourceQid: 2,
        sectionId: 'sec4',
        sectionName: '数量关系',
        subType: '数学运算',
        knowledgePoint: '几何公式类-平面图形、概率问题',
        stem: '2023平面几何+概率',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'B',
        analysis: '解析2',
        materialId: null,
      },
      {
        uid: 'fj-2024__q3',
        sourcePaperId: 'fj-2024-xingce',
        sourcePaperTitle: '2024年福建省考行测真题',
        sourceShortTitle: '2024 福建行测',
        year: 2024,
        examType: '通用卷',
        sourceQid: 3,
        sectionId: 'sec4',
        sectionName: '数量关系',
        subType: '数学运算',
        knowledgePoint: '几何公式类-立体图形',
        stem: '2024立体几何',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'C',
        analysis: '解析3',
        materialId: null,
      },
      {
        uid: 'fj-2025__q4',
        sourcePaperId: 'fj-2025-xingce',
        sourcePaperTitle: '2025年福建省考行测真题',
        sourceShortTitle: '2025 福建行测',
        year: 2025,
        examType: '通用卷',
        sourceQid: 4,
        sectionId: 'sec4',
        sectionName: '数量关系',
        subType: '数学运算',
        knowledgePoint: '工程问题、几何公式类-平面图形',
        stem: '2025工程+平面几何',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'D',
        analysis: '解析4',
        materialId: null,
      },
      {
        uid: 'fj-2026__q5',
        sourcePaperId: 'fj-2026-xingce',
        sourcePaperTitle: '2026年福建省考行测真题',
        sourceShortTitle: '2026 福建行测',
        year: 2026,
        examType: '通用卷',
        sourceQid: 5,
        sectionId: 'sec4',
        sectionName: '数量关系',
        subType: '数学运算',
        knowledgePoint: '排列组合',
        stem: '2026排列组合',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
        analysis: '解析5',
        materialId: null,
      },
    ],
  };

  // 单考点 + 近5年（2022..2026）：排除 2021 平面与 2024 立体，保留 2023 与 2025
  const preview = filterBankQuestions(bank, {
    knowledgePoint: '几何公式类-平面图形',
    yearRange: '5y',
  });
  assert.equal(preview.matchedCount, 2);
  assert.deepEqual(preview.questions.map((q) => q.uid).sort(), ['fj-2023__q2', 'fj-2025__q4']);

  const paper = buildTopicPracticePaper(bank, {
    subType: '数学运算',
    knowledgePoint: '几何公式类-平面图形',
    yearRange: '5y',
    count: 6,
    order: 'shuffle',
    rng: makeSeededRng(7),
  });
  assert.ok(paper);
  assert.equal(paper.questions.length, 2);
  assert.equal(paper.topicConfig.knowledgePoint, '几何公式类-平面图形');
  assert.equal(paper.title, '数量关系·几何公式类-平面图形 · 乱序随机（2题）');
  assert.equal(paper.shortTitle, '几何公式类-平面图形·乱序');
  const vRes = validatePaper(paper);
  assert.equal(vRes.valid, true, vRes.errors.join('; '));

  // 数组考点 + newest：标题展示多考点拼接，order 为专项
  const multiPaper = buildTopicPracticePaper(bank, {
    knowledgePoint: ['几何公式类-立体图形', '排列组合'],
    yearRange: '3y',
    order: 'newest',
  });
  assert.ok(multiPaper);
  assert.equal(multiPaper.questions.length, 2);
  assert.deepEqual(multiPaper.questions.map((q) => q.uid), ['fj-2026__q5', 'fj-2024__q3']);
  assert.deepEqual(multiPaper.topicConfig.knowledgePoint, ['几何公式类-立体图形', '排列组合']);
  assert.equal(multiPaper.title, '数量关系·几何公式类-立体图形/排列组合 · 按年份最新（2题）');
  assert.equal(multiPaper.shortTitle, '几何公式类-立体图形/排列组合·专项');

  // 未传 knowledgePoint 时保持原有标题格式与 topicConfig.knowledgePoint = 'all'
  const legacyPaper = buildTopicPracticePaper(bank, {
    subType: '数学运算',
    order: 'shuffle',
    rng: makeSeededRng(3),
  });
  assert.ok(legacyPaper);
  assert.equal(legacyPaper.topicConfig.knowledgePoint, 'all');
  assert.equal(legacyPaper.title, '数量关系·数学运算 · 乱序随机（5题）');
  assert.equal(legacyPaper.shortTitle, '数学运算·乱序');

  // 无匹配题目时返回 null
  assert.equal(
    buildTopicPracticePaper(bank, { knowledgePoint: '不存在的考点' }),
    null
  );
  assert.equal(
    buildTopicPracticePaper(bank, { knowledgePoint: '几何公式类-立体图形', yearRange: { min: 2025, max: 2026 } }),
    null
  );
});

test('buildTopicPracticePaper 资料分析(sec6) 按 knowledgePoint 筛选时正确绑定所属 materials', () => {
  const sec6Bank = makeSec6MaterialBank();
  // 给 2024 材料中第 106、108 题标为多标签含“基期量计算”，其余保持“增长率计算”；给 2026 材料第 107 题标为“比重差”
  for (const q of sec6Bank.questions) {
    if (q.year === 2024 && (q.sourceQid === 106 || q.sourceQid === 108)) {
      q.knowledgePoint = '增长率计算、基期量计算';
    } else if (q.year === 2026 && q.sourceQid === 107) {
      q.knowledgePoint = '基期量计算、比重差';
    }
  }

  const kpPaper = buildTopicPracticePaper(sec6Bank, {
    knowledgePoint: '基期量计算',
    order: 'newest',
    count: 'all',
  });
  assert.ok(kpPaper);
  assert.equal(kpPaper.questions.length, 3);
  assert.equal(kpPaper.materials.length, 2);
  assert.equal(kpPaper.topicConfig.knowledgePoint, '基期量计算');
  assert.equal(kpPaper.topicConfig.materialGroupCount, 2);
  assert.equal(kpPaper.title, '资料分析·基期量计算 · 按年份最新（3题）');
  assert.equal(kpPaper.shortTitle, '基期量计算·专项');

  // 材料 1 绑定 2026 年题 (id=1)，材料 2 绑定 2024 年 2 题 (id=2..3)
  assert.equal(kpPaper.materials[0].id, 'fj-2026-xingce__mat1');
  assert.equal(kpPaper.materials[0].start, 1);
  assert.equal(kpPaper.materials[0].end, 1);
  assert.equal(kpPaper.questions[0].materialId, 'fj-2026-xingce__mat1');

  assert.equal(kpPaper.materials[1].id, 'fj-2024-xingce__mat1');
  assert.equal(kpPaper.materials[1].start, 2);
  assert.equal(kpPaper.materials[1].end, 3);
  assert.equal(kpPaper.questions[1].materialId, 'fj-2024-xingce__mat1');
  assert.equal(kpPaper.questions[2].materialId, 'fj-2024-xingce__mat1');
  assert.ok(kpPaper.questions[1].sourceQid < kpPaper.questions[2].sourceQid);

  // 确保子串不会误匹配
  assert.equal(buildTopicPracticePaper(sec6Bank, { knowledgePoint: '基期量' }), null);

  const vRes = validatePaper(kpPaper);
  assert.equal(vRes.valid, true, vRes.errors.join('; '));
  assert.equal(vRes.warnings.length, 0, vRes.warnings.join('; '));
});

test('集成校验：若真实题库 banks/index.json 与 sec1..sec6.json 存在，均可生成合法乱序训练卷', () => {
  const indexPath = path.join(BANKS_DIR, 'index.json');
  if (!fs.existsSync(indexPath)) return;

  const bankIndex = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
  assert.ok(Array.isArray(bankIndex.modules) && bankIndex.modules.length > 0);

  for (const mod of bankIndex.modules) {
    const bankFile = path.resolve(BANKS_DIR, '..', mod.file.replace(/^data\//, ''));
    if (!fs.existsSync(bankFile)) continue;
    const bankData = JSON.parse(fs.readFileSync(bankFile, 'utf-8'));

    const virtualPaper = buildTopicPracticePaper(bankData, {
      sectionId: mod.id,
      sectionName: mod.name,
      count: 15,
      order: 'shuffle',
      rng: makeSeededRng(2027),
    });
    assert.ok(virtualPaper, `模块 ${mod.id} 应能生成乱序训练卷`);
    const vRes = validatePaper(virtualPaper);
    assert.equal(vRes.valid, true, `${mod.id} 校验失败: ${vRes.errors.join('; ')}`);

    if (mod.id === 'sec6') {
      assert.ok(virtualPaper.materials.length > 0, 'sec6 应包含资料分析材料');
      for (const mat of virtualPaper.materials) {
        const linked = virtualPaper.questions.filter((q) => q.id >= mat.start && q.id <= mat.end);
        assert.ok(linked.length > 0);
        assert.ok(linked.every((q) => q.materialId === mat.id));
      }
    }
  }
});
