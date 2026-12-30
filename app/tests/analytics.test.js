import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeXingceAttempt,
  analyzeProvincePositioning,
  analyzeFujianPositioning,
  buildImprovementAdvice,
  classifyPositionTier,
  exportXingceMarkdown,
  exportShenlunMarkdown,
} from '../src/core/analytics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KAOQING_PATH = path.resolve(__dirname, '../public/data/fujian/kaoqing.json');

test('analyzeXingceAttempt 精确计算权重分、争议题区间、模块超时红线、高耗时错题与存疑蒙对题', () => {
  const paper = {
    id: 'xc-ana-1',
    title: '诊断测试卷',
    subject: 'xingce',
    totalScore: 100,
    sections: [
      { id: 'sec1', name: '政治理论', start: 1, end: 2, weight: 20, recommendedMinutes: 1 }, // 60s红线
      { id: 'sec6', name: '资料分析', start: 3, end: 5, weight: 20, recommendedMinutes: 5 }, // 300s红线
    ],
    questions: [
      { id: 1, sectionId: 'sec1', stem: '政治1', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' },
      { id: 2, sectionId: 'sec1', stem: '政治争议题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'B', disputed: true, altAnswers: ['C'] },
      { id: 3, sectionId: 'sec6', stem: '资料快对题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' },
      { id: 4, sectionId: 'sec6', stem: '资料高耗时错题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'D' },
      { id: 5, sectionId: 'sec6', stem: '资料存疑蒙对题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'C' },
    ],
  };

  const attempt = {
    answers: { 1: 'A', 2: 'C', 3: 'A', 4: 'B', 5: 'C' }, // 1对, 2选了备选答案C(争议), 3对, 4错, 5对(存疑)
    uncertain: { 5: true },
    questionTimes: { 1: 40, 2: 40, 3: 30, 4: 180, 5: 30 }, // 总计 320s, 均 64s, 1.5x=96s -> 题4(180s)为高耗时错题
  };

  const res = analyzeXingceAttempt(paper, attempt);
  assert.equal(res.correctCount, 3); // 题1,3,5
  assert.equal(res.wrongCount, 2); // 题2(按主答案B算错), 题4
  assert.equal(res.weightedScore, 60);
  assert.equal(res.equalScore, 60);

  // 争议题区间：题2 选了 altAnswers 中的 C，乐观计 20 分（80），悲观计 0 分（60）
  assert.equal(res.scoreRange.hasDisputedRange, true);
  assert.equal(res.scoreRange.minScore, 60);
  assert.equal(res.scoreRange.maxScore, 80);

  // sec1 耗时 80s > 60s 触发超时红线
  assert.equal(res.overtimeSections.length, 1);
  assert.equal(res.overtimeSections[0].id, 'sec1');
  assert.equal(res.overtimeSections[0].overtimeSec, 20);

  // 高耗时错题 Top N 揪出题4
  assert.equal(res.slowWrongTop.length, 1);
  assert.equal(res.slowWrongTop[0].qid, 4);
  assert.ok(res.slowWrongTop[0].ratioToAvg >= 2.5);

  // 存疑蒙对题揪出题5
  assert.equal(res.uncertainGuessedRight.length, 1);
  assert.equal(res.uncertainGuessedRight[0].qid, 5);

  // Markdown 导出包含关键诊断章节
  const md = exportXingceMarkdown(paper, attempt, res);
  assert.ok(md.includes('争议题估分区间'));
  assert.ok(md.includes('高耗时错题 Top 警示'));
  assert.ok(md.includes('存疑蒙对题'));
  assert.ok(md.includes('超时'));
});

test('classifyPositionTier 严格遵守 ±3 分边界规则', () => {
  assert.equal(classifyPositionTier(143.0, 140.0), 'safe');
  assert.equal(classifyPositionTier(142.9, 140.0), 'sprint');
  assert.equal(classifyPositionTier(137.0, 140.0), 'sprint');
  assert.equal(classifyPositionTier(136.9, 140.0), 'gap');
});

test('buildImprovementAdvice 优先按资料分析/判断推理给出直观提分换算', () => {
  const smallGap = buildImprovementAdvice(3.2);
  assert.equal(smallGap.reached, false);
  assert.ok(smallGap.headline.includes('资料分析多对 3 题'), `实际文案：${smallGap.headline}`);

  const largeGap = buildImprovementAdvice(8.5);
  assert.equal(largeGap.isStaged, false);
  assert.ok(largeGap.recommendedPlan.length >= 2);
  assert.ok(largeGap.headline.includes('资料分析'));
  assert.ok(largeGap.headline.includes('≈'));

  // 大额分差（>15 分）：必须诚实标明分阶段提分与首阶段可提分值，不得写为直接等价 "≈"
  const hugeGap = buildImprovementAdvice(64.5);
  assert.equal(hugeGap.isStaged, true);
  assert.ok(hugeGap.stageGain > 10 && hugeGap.stageGain < 20);
  assert.ok(Math.abs(hugeGap.stageGain + hugeGap.remainingGap - 64.5) < 0.05);
  assert.ok(!hugeGap.headline.includes('≈'), `大额分差不应写为直接等价：${hugeGap.headline}`);
  assert.ok(hugeGap.headline.includes('分阶段'));
  assert.ok(hugeGap.headline.includes(`可提约 ${hugeGap.stageGain} 分`));
  assert.ok(hugeGap.headline.includes('申论同步拉升'));

  const reached = buildImprovementAdvice(-4.0);
  assert.equal(reached.reached, true);
  assert.ok(reached.headline.includes('高出'));
});

test('analyzeFujianPositioning 支持双口径换算、地市/条件筛选、分级与提分建议', () => {
  const mockKaoqing = {
    cityStats: [
      { city: '福州', avgEntryScore: 140, medianEntryScore: 140, p25: 135, p75: 145, minEntryScore: 125, maxEntryScore: 155, positionCount: 2 },
      { city: '泉州', avgEntryScore: 132, medianEntryScore: 132, p25: 128, p75: 136, minEntryScore: 120, maxEntryScore: 146, positionCount: 1 },
    ],
    positions: [
      { id: 'p1', city: '福州', department: '福州市大数据委', jobTitle: '科员', category: '省考通用', education: '本科及以上', major: '计算机类', freshGradOnly: false, entryScore: 145.0, entryScoreEstimated: false },
      { id: 'p2', city: '福州', department: '鼓楼区市场监管局', jobTitle: '科员', category: '省考通用', education: '本科及以上', major: '不限专业', freshGradOnly: true, entryScore: 138.0, entryScoreEstimated: false },
      { id: 'p3', city: '泉州', department: '晋江乡镇', jobTitle: '综合岗', category: '省考乡镇', education: '大专及以上', major: '不限专业', freshGradOnly: false, entryScore: 130.0, entryScoreEstimated: true },
    ],
  };

  // 行测 72 + 申论 68 = 140 (100分制为 70)
  const res = analyzeFujianPositioning(mockKaoqing, {
    xingceScore: 72,
    shenlunScore: 68,
    targetPositionId: 'p1',
  });

  assert.equal(res.score.score200, 140);
  assert.equal(res.score.score100, 70);
  assert.equal(res.provincePercentile, 66.7); // 超越 2/3 岗位
  assert.equal(res.summary.safeCount, 1); // p3 (+10)
  assert.equal(res.summary.sprintCount, 1); // p2 (+2)
  assert.equal(res.summary.gapCount, 1); // p1 (-5)
  assert.ok(res.targetAdvice.headline.includes('差 5 分'));

  // 100 分制入口同步换算
  const res100 = analyzeFujianPositioning(mockKaoqing, {
    totalScore100: 72.5,
    filters: { city: '福州', onlyOfficialScore: true, majorKeyword: '不限' },
  });
  assert.equal(res100.score.score200, 145);
  assert.equal(res100.positions.length, 1);
  assert.equal(res100.positions[0].id, 'p2');
});

test('exportShenlunMarkdown 正确汇总自核采分点与 AI 批改结果', () => {
  const paper = {
    id: 'sl-1',
    title: '2026福建申论',
    totalScore: 100,
    tasks: [
      {
        id: 't1',
        label: '第一题',
        title: '概括成效',
        score: 15,
        limitText: '不超过250字',
        maxChars: 250,
        rubric: [
          { id: 'r1', point: '完善基础设施', score: 8 },
          { id: 'r2', point: '优化公共服务', score: 7 },
        ],
      },
    ],
  };

  const attempt = {
    shenlunAnswers: { t1: '一是完善基础设施；二是优化公共服务。' },
    rubricChecks: { t1: ['r1'] },
    aiGrades: {
      t1: {
        totalScore: 12.5,
        maxScore: 15,
        level: '二类上',
        strengths: ['条理清晰'],
        improvements: ['可补充具体数据'],
        rewrittenSample: '一、完善基础设施建设……',
      },
    },
  };

  const md = exportShenlunMarkdown(paper, attempt);
  assert.ok(md.includes('自核总分**：**8 / 100 分'));
  assert.ok(md.includes('AI 批改总分**：**12.5 / 100 分'));
  assert.ok(md.includes('- [x] **完善基础设施**'));
  assert.ok(md.includes('- [ ] **优化公共服务**'));
  assert.ok(md.includes('升格示范'));
});

test('集成测试：真实 fujian/kaoqing.json (882岗/11考区) 定位计算无 NaN 且结果合理', () => {
  if (!fs.existsSync(KAOQING_PATH)) return;
  const kaoqing = JSON.parse(fs.readFileSync(KAOQING_PATH, 'utf-8'));

  const res = analyzeFujianPositioning(kaoqing, { xingceScore: 72, shenlunScore: 68 });
  assert.equal(res.totalEvaluatedPositions, kaoqing.positions.length);
  assert.ok(res.provincePercentile >= 0 && res.provincePercentile <= 100);
  assert.equal(res.cityRankings.length, kaoqing.cityStats.length);
  for (const c of res.cityRankings) {
    assert.ok(Number.isFinite(c.percentile), `${c.city} percentile 非有限数`);
  }
});

test('analyzeXingceAttempt 兼容历年 5 模块(无 sec1) 与 110–154 可变题量，无 NaN 或百分比异常', () => {
  for (const totalQ of [110, 125, 154]) {
    const counts = [
      Math.floor(totalQ * 0.15),
      Math.floor(totalQ * 0.3),
      Math.floor(totalQ * 0.1),
      Math.floor(totalQ * 0.3),
    ];
    counts.push(totalQ - counts.reduce((a, b) => a + b, 0));

    const secDefs = [
      { id: 'sec2', name: '常识判断', mins: 12 },
      { id: 'sec3', name: '言语理解', mins: 35 },
      { id: 'sec4', name: '数量关系', mins: 15 },
      { id: 'sec5', name: '判断推理', mins: 35 },
      { id: 'sec6', name: '资料分析', mins: 23 },
    ];

    const sections = [];
    const questions = [];
    let cursor = 1;
    for (let i = 0; i < secDefs.length; i++) {
      const start = cursor;
      const end = cursor + counts[i] - 1;
      sections.push({
        id: secDefs[i].id,
        name: secDefs[i].name,
        start,
        end,
        weight: Number((100 / totalQ).toFixed(4)),
        recommendedMinutes: secDefs[i].mins,
      });
      for (let qid = start; qid <= end; qid++) {
        questions.push({
          id: qid,
          sectionId: secDefs[i].id,
          stem: `第${qid}题`,
          options: { A: '1', B: '2', C: '3', D: '4' },
          answer: 'A',
        });
      }
      cursor = end + 1;
    }

    const paper = {
      id: `fj-hist-${totalQ}`,
      title: `历年${totalQ}题五模块卷`,
      subject: 'xingce',
      durationMinutes: 120,
      totalScore: 100,
      sections,
      questions,
    };

    const answers = {};
    const questionTimes = {};
    for (let qid = 1; qid <= totalQ; qid++) {
      answers[qid] = qid % 2 === 0 ? 'A' : 'B';
      questionTimes[qid] = 45;
    }

    const res = analyzeXingceAttempt(paper, { answers, questionTimes });
    assert.equal(res.totalQuestions, totalQ);
    assert.equal(res.sections.length, 5);
    assert.ok(!res.sections.some((s) => s.id === 'sec1'));
    assert.ok(Number.isFinite(res.weightedScore) && res.weightedScore >= 0 && res.weightedScore <= 100);
    assert.ok(Number.isFinite(res.equalScore) && res.equalScore >= 0 && res.equalScore <= 100);
    assert.ok(Number.isFinite(res.accuracy) && res.accuracy >= 0 && res.accuracy <= 100);
    for (const s of res.sections) {
      assert.ok(Number.isFinite(s.accuracy) && s.accuracy >= 0 && s.accuracy <= 100);
      assert.ok(Number.isFinite(s.avgTimeSec));
    }
  }
});

test('analyzeXingceAttempt 与 Markdown 导出兼容 topic/wrongbook 模式及无 rubric 历年申论', () => {
  const topicPaper = {
    id: 'topic_sec5_shuffle_1',
    title: '判断推理·图形推理 · 乱序随机（2题）',
    subject: 'xingce',
    mode: 'topic',
    orderMode: 'shuffle',
    totalScore: 100,
    sections: [{ id: 'sec5', name: '判断推理', start: 1, end: 2, weight: 0.9, recommendedMinutes: 3 }],
    questions: [
      {
        id: 1,
        uid: 'fj-2024-xingce__q76',
        sectionId: 'sec5',
        subType: '图形推理',
        sourcePaperId: 'fj-2024-xingce',
        sourceShortTitle: '2024 福建行测',
        year: 2024,
        sourceQid: 76,
        stem: '图形规律题1',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
      },
      {
        id: 2,
        uid: 'fj-2022-xingce__q78',
        sectionId: 'sec5',
        subType: '图形推理',
        sourcePaperId: 'fj-2022-xingce',
        sourceShortTitle: '2022 福建行测',
        year: 2022,
        sourceQid: 78,
        stem: '图形规律题2',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'B',
      },
    ],
  };

  const res = analyzeXingceAttempt(topicPaper, { answers: { 1: 'A', 2: 'C' }, questionTimes: { 1: 30, 2: 90 } });
  assert.equal(res.mode, 'topic');
  assert.equal(res.orderMode, 'shuffle');
  assert.equal(res.weightedScore, 50);
  assert.equal(res.accuracy, 50);
  assert.equal(res.questionResults[0].sourceShortTitle, '2024 福建行测');

  const md = exportXingceMarkdown(topicPaper, { answers: { 1: 'A', 2: 'C' } }, res);
  assert.ok(md.includes('乱序随机'));
  assert.ok(md.includes('2022 福建行测'));
  assert.ok(md.includes('第78题'));

  // 3题无 rubric 历年申论导出不报错
  const histShenlun = {
    id: 'fj-2021-sl',
    title: '2021福建申论县级卷',
    totalScore: 100,
    tasks: [
      { id: 1, label: '第一题', title: '概括题', score: 25, wordLimit: '不超过300字', maxChars: 300, rubric: [] },
      { id: 2, label: '第二题', title: '公文题', score: 35, wordLimit: '不超过500字', maxChars: 500, rubric: [] },
      { id: 3, label: '第三题', title: '大作文', score: 40, wordLimit: '1000字左右', maxChars: 1200, rubric: [] },
    ],
  };
  const slMd = exportShenlunMarkdown(histShenlun, { shenlunAnswers: { 1: '答1', 2: '答2', 3: '答3' } });
  assert.ok(slMd.includes('2021福建申论县级卷'));
  assert.ok(slMd.includes('不超过300字'));
});

test('analyzeProvincePositioning 动态读取非福建省份 scoreRule、moduleWeights 与合格线且保持 analyzeFujianPositioning 兼容', () => {
  assert.equal(analyzeFujianPositioning, analyzeProvincePositioning);

  const mockLiaoning = {
    provinceId: 'liaoning',
    provinceName: '辽宁省',
    scoreRule: {
      totalScale: 200,
      convertedScale: 100,
      scaleDivisor: 2,
      passLine200: 95,
      passLineXingce: 45,
      passLineLabel: '辽宁公共科目最低合格线',
      defaultShenlunAssumed: 62,
      moduleWeights: [
        { id: 'sec6', name: '资料分析', count: 20, weight: 1.0, gainPerQ: 1.0, difficulty: '易提分' },
        { id: 'sec5', name: '判断推理', count: 35, weight: 0.85, gainPerQ: 0.85, difficulty: '中' },
      ],
    },
    cityStats: [
      { city: '沈阳', avgEntryScore: 132, medianEntryScore: 132, p25: 128, p75: 136, minEntryScore: 120, maxEntryScore: 145, positionCount: 2 },
    ],
    positions: [
      { id: 'ln-1', city: '沈阳', department: '沈阳市财政局', jobTitle: '一级科员', category: '省考市直', education: '本科及以上', major: '财政学类', freshGradOnly: false, entryScore: 136.0, entryScoreEstimated: false },
      { id: 'ln-2', city: '沈阳', department: '法库县乡镇', jobTitle: '综合岗', category: '省考乡镇', education: '本科及以上', major: '不限', freshGradOnly: false, entryScore: 124.0, entryScoreEstimated: true },
    ],
  };

  // 仅传入行测分时应按该省 defaultShenlunAssumed (62) 暂估申论
  const res = analyzeProvincePositioning(mockLiaoning, {
    xingceScore: 70,
    targetPositionId: 'ln-1',
  });
  assert.equal(res.province.id, 'liaoning');
  assert.equal(res.score.shenlunAssumed, true);
  assert.equal(res.score.shenlunScore, 62);
  assert.equal(res.score.score200, 132);
  assert.equal(res.score.passedLine, true);
  assert.equal(res.score.passLine200, 95);
  assert.equal(res.score.passLineLabel, '辽宁公共科目最低合格线');
  // 差 4 分，按辽宁资料分析 gainPerQ=1.0 应为多对 4 题
  assert.ok(res.targetAdvice.headline.includes('资料分析多对 4 题'), res.targetAdvice.headline);

  // 低于辽宁合格线 (95) 时 passedLine 为 false
  const lowRes = analyzeProvincePositioning(mockLiaoning, { totalScore200: 90 });
  assert.equal(lowRes.score.passedLine, false);
});

test('集成测试：真实 provinces/liaoning/kaoqing.json (945岗/15考区) 定位计算无 NaN 且口径合理', () => {
  const lnPath = path.resolve(__dirname, '../public/data/provinces/liaoning/kaoqing.json');
  assert.ok(fs.existsSync(lnPath), '缺少辽宁真实考情包');
  const lnKaoqing = JSON.parse(fs.readFileSync(lnPath, 'utf-8'));

  const res = analyzeProvincePositioning(lnKaoqing, {
    xingceScore: 62,
    shenlunScore: 65,
    filters: { city: '沈阳', onlyOfficialScore: true },
  });
  assert.equal(res.province.id, 'liaoning');
  assert.equal(res.totalEvaluatedPositions, lnKaoqing.positions.length);
  assert.equal(res.cityRankings.length, 15);
  assert.equal(res.score.passLine200, 100);
  assert.equal(res.score.passedLine, true);
  assert.equal(res.positions.length, 110); // 沈阳 110 岗全官方实测
  assert.ok(res.positions.every((p) => !p.entryScoreEstimated));
  for (const c of res.cityRankings) {
    assert.ok(Number.isFinite(c.percentile), `${c.city} percentile 非有限数`);
  }
});
