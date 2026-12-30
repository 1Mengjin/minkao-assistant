import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_FJ_SECTIONS,
  DEFAULT_XINGCE_SECTIONS,
  normalizeAnswer,
  validatePaper,
  validateProvincesIndex,
  validateKaoqingData,
  slicePaperBySections,
} from '../src/core/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../public/data');

test('DEFAULT_FJ_SECTIONS 满足福建省考 120 题 / 120 分钟 / 约 100 分权重不变量', () => {
  assert.equal(DEFAULT_FJ_SECTIONS.length, 6);
  const totalCount = DEFAULT_FJ_SECTIONS.reduce((sum, s) => sum + (s.end - s.start + 1), 0);
  const totalMinutes = DEFAULT_FJ_SECTIONS.reduce((sum, s) => sum + s.recommendedMinutes, 0);
  const totalWeight = DEFAULT_FJ_SECTIONS.reduce((sum, s) => sum + (s.end - s.start + 1) * s.weight, 0);

  assert.equal(totalCount, 120);
  assert.equal(totalMinutes, 120);
  assert.ok(Math.abs(totalWeight - 100) < 0.05, `总权重应接近 100，实际为 ${totalWeight}`);
});

test('normalizeAnswer 支持大小写与全角字母规范化', () => {
  assert.equal(normalizeAnswer('a'), 'A');
  assert.equal(normalizeAnswer(' Ｂ '), 'B');
  assert.equal(normalizeAnswer('C.'), 'C');
  assert.equal(normalizeAnswer('E'), '');
  assert.equal(normalizeAnswer(null), '');
});

test('validatePaper 校验行测试卷的 Error 与 Warning 分级', () => {
  const validPaper = {
    id: 'xc-test-1',
    title: '行测测试卷',
    subject: 'xingce',
    durationMinutes: 120,
    totalScore: 100,
    sections: [{ id: 'sec1', name: '政治理论', start: 1, end: 2, weight: 50, recommendedMinutes: 10 }],
    materials: [],
    questions: [
      { id: 1, sectionId: 'sec1', stem: '题干1', options: { A: 'a', B: 'b', C: 'c', D: 'd' }, answer: 'A' },
      { id: 2, sectionId: 'sec1', stem: '题干2', options: { A: 'a', B: 'b', C: 'c', D: 'd' }, answer: 'B' },
    ],
  };

  const okRes = validatePaper(validPaper);
  assert.equal(okRes.valid, true);
  assert.equal(okRes.errors.length, 0);
  assert.equal(okRes.warnings.length, 0);
  assert.equal(okRes.stats.completeQuestions, 2);
  assert.equal(okRes.stats.answeredCount, 2);

  // 含重复题号、空题干、无效答案、跳号、非法图片地址
  const badPaper = {
    id: 'xc-bad',
    title: '异常卷',
    subject: 'xingce',
    sections: [],
    questions: [
      { id: 1, stem: '', options: { A: '1', B: '', C: '3', D: '4' }, answer: 'Z', img: 'ftp://bad' },
      { id: 1, stem: '重复题号', options: { A: '1', B: '2', C: '3', D: '4' }, answer: '' },
      { id: 4, stem: '跳号题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: '' },
    ],
  };

  const badRes = validatePaper(badPaper);
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.some((e) => e.includes('重复题号')));
  assert.ok(badRes.errors.some((e) => e.includes('缺少题干')));
  assert.ok(badRes.errors.some((e) => e.includes('无效')));
  assert.ok(badRes.warnings.some((w) => w.includes('缺少选项')));
  assert.ok(badRes.warnings.some((w) => w.includes('跳号')));
  assert.ok(badRes.warnings.some((w) => w.includes('配图')));
});

test('validatePaper 校验申论试卷及采分点分值之和', () => {
  const shenlun = {
    id: 'sl-test',
    title: '申论测试卷',
    subject: 'shenlun',
    durationMinutes: 150,
    totalScore: 100,
    materials: [{ id: 'm1', title: '给定材料1', paragraphs: ['材料正文内容'] }],
    tasks: [
      {
        id: 't1',
        label: '第一题',
        title: '概括成效',
        score: 20,
        minChars: 0,
        maxChars: 250,
        prompt: '概括做法。',
        rubric: [
          { id: 'r1', point: '要点1', keywords: ['数字'], score: 10 },
          { id: 'r2', point: '要点2', keywords: ['治理'], score: 8 },
        ],
      },
      {
        id: 't2',
        label: '第二题',
        title: '缺分值题',
        score: 0,
        prompt: '写一篇文章。',
        rubric: [],
      },
    ],
  };

  const res = validatePaper(shenlun);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('正数满分值')));
  assert.ok(res.warnings.some((w) => w.includes('采分点分值之和')));
});

test('slicePaperBySections 按模块抽题并保留关联资料分析材料', () => {
  const source = {
    id: 'fj-src',
    title: '测试真题',
    subject: 'xingce',
    durationMinutes: 120,
    totalScore: 100,
    sections: [
      { id: 'sec1', name: '政治理论', start: 1, end: 2, weight: 0.7, recommendedMinutes: 12 },
      { id: 'sec6', name: '资料分析', start: 106, end: 107, weight: 1.067, recommendedMinutes: 22 },
    ],
    materials: [{ id: 'm1', start: 106, end: 107, title: '材料一', html: '<p>GDP</p>' }],
    questions: [
      { id: 1, sectionId: 'sec1', stem: 'q1', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' },
      { id: 2, sectionId: 'sec1', stem: 'q2', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'B' },
      { id: 106, sectionId: 'sec6', stem: 'q106', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'C' },
      { id: 107, sectionId: 'sec6', stem: 'q107', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'D' },
    ],
  };

  const sliced = slicePaperBySections(source, ['sec6']);
  assert.equal(sliced.isVirtual, true);
  assert.equal(sliced.questions.length, 2);
  assert.equal(sliced.materials.length, 1);
  assert.equal(sliced.durationMinutes, 22);
});

test('集成校验：真实 2026 福建行测与申论数据包均 0 Error / 0 Warning 通过', () => {
  const xcPath = path.join(DATA_DIR, 'papers/fj-2026-xingce.json');
  const slPath = path.join(DATA_DIR, 'papers/fj-2026-shenlun.json');
  if (!fs.existsSync(xcPath) || !fs.existsSync(slPath)) return;

  const xc = JSON.parse(fs.readFileSync(xcPath, 'utf-8'));
  const sl = JSON.parse(fs.readFileSync(slPath, 'utf-8'));

  const xcRes = validatePaper(xc);
  assert.equal(xcRes.valid, true, xcRes.errors.join('; '));
  assert.equal(xcRes.warnings.length, 0, xcRes.warnings.join('; '));
  assert.equal(xcRes.stats.totalQuestions, 120);
  assert.equal(xcRes.stats.withImageCount, 9);

  const slRes = validatePaper(sl);
  assert.equal(slRes.valid, true, slRes.errors.join('; '));
  assert.equal(slRes.warnings.length, 0, slRes.warnings.join('; '));
  assert.equal(slRes.stats.taskCount, 4);
  assert.equal(slRes.stats.totalTaskScore, 100);
});

test('validatePaper 兼容 2008-2024 五模块行测、相对路径配图 imgs/analysisImgs、subType/knowledgePoint', () => {
  const paper2024 = {
    id: 'fj-2024-xingce',
    title: '2024年福建省考行测真题',
    subject: 'xingce',
    year: 2024,
    durationMinutes: 120,
    totalScore: 100,
    sections: [
      { id: 'sec2', name: '常识判断', start: 1, end: 1, weight: 20, recommendedMinutes: 15 },
      { id: 'sec3', name: '言语理解', start: 2, end: 2, weight: 20, recommendedMinutes: 30 },
      { id: 'sec4', name: '数量关系', start: 3, end: 3, weight: 20, recommendedMinutes: 15 },
      { id: 'sec5', name: '判断推理', start: 4, end: 4, weight: 20, recommendedMinutes: 35 },
      { id: 'sec6', name: '资料分析', start: 5, end: 5, weight: 20, recommendedMinutes: 25 },
    ],
    materials: [
      {
        id: 'mat1',
        start: 5,
        end: 5,
        title: '材料一',
        html: '<p>2023年数据</p><img src="./data/papers/assets/fj-2024-xingce/m1.png">',
      },
    ],
    questions: [
      {
        id: 1,
        sectionId: 'sec2',
        subType: '常识判断',
        knowledgePoint: '法律常识',
        stem: '题干1',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
      },
      {
        id: 2,
        sectionId: 'sec3',
        subType: '逻辑填空',
        knowledgePoint: '成语辨析',
        stem: '题干2',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'B',
      },
      {
        id: 3,
        sectionId: 'sec4',
        subType: '数学运算',
        knowledgePoint: '行程问题',
        stem: '题干3',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'C',
      },
      {
        id: 4,
        sectionId: 'sec5',
        subType: '图形推理',
        knowledgePoint: '对称性',
        stem: '从所给的四个选项中选择最合适的一个：',
        img: './data/papers/assets/fj-2024-xingce/q4.png',
        imgs: ['./data/papers/assets/fj-2024-xingce/q4.png', './data/papers/assets/fj-2024-xingce/q4_2.png'],
        options: {
          A: '<img src="./data/papers/assets/fj-2024-xingce/q4_a.png">',
          B: '<img src="./data/papers/assets/fj-2024-xingce/q4_b.png">',
          C: '<img src="./data/papers/assets/fj-2024-xingce/q4_c.png">',
          D: '<img src="./data/papers/assets/fj-2024-xingce/q4_d.png">',
        },
        isHtmlOpts: true,
        answer: 'D',
        analysis: '轴对称规律',
        analysisImgs: ['./data/papers/assets/fj-2024-xingce/q4_ana.png'],
      },
      {
        id: 5,
        sectionId: 'sec6',
        subType: '资料分析',
        knowledgePoint: '基期量',
        materialId: 'mat1',
        stem: '2022年数据为多少？',
        options: { A: '10', B: '20', C: '30', D: '40' },
        answer: 'A',
      },
    ],
  };

  const res = validatePaper(paper2024);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.stats.sectionCount, 5);
  assert.equal(res.stats.withImageCount, 1);
});

test('validatePaper 兼容 3 题历年申论卷、空 rubric 且带 referenceAnswer/analysis 与 analysisImgs', () => {
  const sl3Task = {
    id: 'fj-2021-shenlun-xianji',
    title: '2021年福建省考申论（县级卷）',
    subject: 'shenlun',
    year: 2021,
    durationMinutes: 150,
    totalScore: 100,
    materials: [{ id: 'm1', title: '给定资料1', paragraphs: ['基层治理实践材料……'] }],
    tasks: [
      {
        id: 1,
        label: '第一题',
        title: '归纳概括',
        score: 25,
        limitText: '不超过300字',
        minChars: 0,
        maxChars: 300,
        prompt: '概括基层治理成效。',
        requirements: ['全面', '准确', '有条理'],
        rubric: [],
        referenceAnswer: '一、建立网格化机制；二、深化数字赋能。',
        analysis: '本题考查归纳概括能力。',
        analysisImgs: ['./data/papers/assets/fj-2021-shenlun-xianji/a1.png'],
      },
      {
        id: 2,
        label: '第二题',
        title: '贯彻执行',
        score: 35,
        limitText: '不超过500字',
        minChars: 0,
        maxChars: 500,
        prompt: '草拟一份工作简报。',
        rubric: [],
        referenceAnswer: '关于推进基层治理的工作简报……',
      },
      {
        id: 3,
        label: '第三题',
        title: '申发论述',
        score: 40,
        limitText: '1000-1200字',
        minChars: 1000,
        maxChars: 1200,
        prompt: '以“守正创新”为主题写一篇文章。',
        rubric: [],
        referenceAnswer: '范文正文……',
      },
    ],
  };

  const res = validatePaper(sl3Task);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.stats.taskCount, 3);
  assert.equal(res.stats.rubricTaskCount, 0);
  assert.equal(res.stats.referenceAnswerTaskCount, 3);
});

test('validatePaper 统计选项内 <img> 为带图题（isHtmlOpts: true 且 img/imgs 为空）', () => {
  const paper = {
    id: 'xc-opt-img',
    title: '选项配图测试卷',
    subject: 'xingce',
    durationMinutes: 10,
    totalScore: 100,
    sections: [{ id: 'sec6', name: '资料分析', start: 1, end: 2, weight: 50, recommendedMinutes: 10 }],
    materials: [],
    questions: [
      {
        id: 1,
        sectionId: 'sec6',
        stem: '以下哪幅饼图最符合题意？',
        img: '',
        imgs: [],
        isHtmlOpts: true,
        options: {
          A: '<img src="./data/papers/assets/test/a.png" alt="A">',
          B: '<IMG src="./data/papers/assets/test/b.png" alt="B">',
          C: '<img src="./data/papers/assets/test/c.png" alt="C">',
          D: '<img src="./data/papers/assets/test/d.png" alt="D">',
        },
        answer: 'C',
      },
      {
        id: 2,
        sectionId: 'sec6',
        stem: '普通纯文字题',
        img: '',
        imgs: [],
        isHtmlOpts: false,
        options: { A: '10%', B: '20%', C: '30%', D: '40%' },
        answer: 'A',
      },
    ],
  };

  const res = validatePaper(paper);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.stats.withImageCount, 1);
});

test('集成校验：全量内置 papers/index.json 中的每份试卷均通过 validatePaper', () => {
  const indexPath = path.join(DATA_DIR, 'papers/index.json');
  if (!fs.existsSync(indexPath)) return;
  const idx = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
  assert.ok(Array.isArray(idx.papers) && idx.papers.length >= 2);

  for (const meta of idx.papers) {
    const pPath = path.resolve(DATA_DIR, '..', meta.file);
    assert.ok(fs.existsSync(pPath), `缺失试卷文件: ${meta.file}`);
    const paper = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
    const res = validatePaper(paper);
    assert.equal(res.valid, true, `试卷 ${meta.id} 校验存在 Error: ${res.errors.join('; ')}`);
  }
});

test('validateProvincesIndex 与 validateKaoqingData 校验多省配置与考情数据诚实口径', () => {
  assert.equal(DEFAULT_XINGCE_SECTIONS, DEFAULT_FJ_SECTIONS);

  const badIndex = validateProvincesIndex({
    version: '1.0',
    defaultProvinceId: 'missing',
    provinces: [
      {
        id: 'Bad ID',
        name: '测试省',
        shortName: '测试',
        cities: [],
        scoreRule: {},
        capabilities: { hasKaoqing: true, hasTrends: false, hasPapers: false, hasBanks: false },
        dataPaths: { kaoqing: null, trends: null, papersIndex: null, banksIndex: null },
      },
    ],
  });
  assert.equal(badIndex.valid, false);
  assert.ok(badIndex.errors.some((e) => e.includes('slug')));
  assert.ok(badIndex.errors.some((e) => e.includes('dataPaths.kaoqing')));
  assert.ok(badIndex.errors.some((e) => e.includes('defaultProvinceId')));

  // 真实福建考情通过通用 validateKaoqingData
  const fjKqPath = path.join(DATA_DIR, 'fujian/kaoqing.json');
  if (fs.existsSync(fjKqPath)) {
    const fjKq = JSON.parse(fs.readFileSync(fjKqPath, 'utf-8'));
    const fjRes = validateKaoqingData(fjKq);
    assert.equal(fjRes.valid, true, fjRes.errors.join('; '));
    assert.equal(fjRes.stats.cityCount, 11);
  }

  // 估算岗位未说明估算口径应报错
  const dishonestKq = validateKaoqingData({
    updatedAt: '2026-12-30',
    scoreRule: { moduleWeights: [{ id: 'sec6', name: '资料分析', weight: 1.0 }] },
    cityStats: [
      { city: '沈阳', avgEntryScore: 130, medianEntryScore: 130, p25: 128, p75: 132, minEntryScore: 125, maxEntryScore: 135, dataNote: '测试' },
    ],
    scoreDistribution: [{ min: 120, max: 140, label: '120-140', count: 1, pct: 100 }],
    positions: [
      {
        id: 'ln-bad',
        city: '沈阳',
        department: '某单位',
        jobTitle: '科员',
        category: '省考',
        recruitCount: 1,
        major: '不限',
        education: '本科及以上',
        freshGradOnly: false,
        entryScore: 130,
        entryScoreEstimated: true,
        source: '官网职位表',
      },
    ],
  });
  assert.equal(dishonestKq.valid, false);
  assert.ok(dishonestKq.errors.some((e) => e.includes('估算')));
});
