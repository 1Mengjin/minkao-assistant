import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeXingceAttempt,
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
