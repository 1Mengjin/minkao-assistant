import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseRawPaper,
  extractAnswerKey,
  patchQuestion,
  buildProofreadReport,
  applyAnswerKeyToPaper,
} from '../src/core/parser.js';

test('格式 A：标准 JSON 试卷包直接校验导入', () => {
  const jsonText = JSON.stringify({
    id: 'json-demo',
    title: 'JSON 模拟行测',
    subject: 'xingce',
    durationMinutes: 120,
    totalScore: 100,
    sections: [{ id: 'sec1', name: '政治理论', start: 1, end: 1, weight: 100, recommendedMinutes: 5 }],
    materials: [],
    questions: [
      { id: 1, sectionId: 'sec1', stem: '测试题干', options: { A: '选项1', B: '选项2', C: '选项3', D: '选项4' }, answer: 'B' },
    ],
  });

  const res = parseRawPaper(jsonText);
  assert.equal(res.format, 'json');
  assert.equal(res.subject, 'xingce');
  assert.equal(res.confidence, 1);
  assert.equal(res.stats.total, 1);
  assert.equal(res.stats.complete, 1);
  assert.equal(res.stats.hasAnswersCount, 1);
});

test('格式 B + C：多题号风格、同行/分行选项、①②③④组合题、资料分析材料绑定与文末答案回填', () => {
  const raw = `
2026 福建模拟测试卷

第一部分 政治理论
1. 下列关于新质生产力的表述正确的是：
①以科技创新为主导
②摆脱传统经济增长方式
③具有高科技、高效能、高质量特征
A. 仅①②   B. 仅①③   C. 仅②③   D. ①②③

（2）推动高质量发展的内在要求是（ ）。
A、创新驱动
B、盲目扩张
C、粗放经营
D、高耗能发展

第三部分 言语理解与表达
【3】城市更新不仅要留住“面子”，更要夯实“里子”。
A．表象 根基
B．外观 内涵
C．形象 基础
D．形式 本质

第六部分 资料分析
根据以下资料，回答4～5题
2025年福建省数字经济规模达到3.2万亿元，同比增长9.5%。其中核心产业增加值同比增长12.1%。

第4题 2025年福建省数字经济同比增速为：
A 9.5%   B 10.5%   C 12.1%   D 8.2%

(5) 下列数据可从材料中直接推出的是：
A. 2024年全国GDP
B. 2025年福建数字经济规模达3.2万亿元
C. 2026年目标值

参考答案：
1-5 D A A A B
`;

  const res = parseRawPaper(raw);
  assert.equal(res.subject, 'xingce');
  assert.equal(res.paper.title, '2026 福建模拟测试卷');
  assert.equal(res.stats.total, 5);
  assert.equal(res.stats.hasAnswersCount, 5);
  assert.equal(res.paper.sections.length, 3);
  assert.equal(res.paper.materials.length, 1);
  assert.equal(res.paper.materials[0].start, 4);
  assert.equal(res.paper.materials[0].end, 5);

  // ①②③④ 组合题不被拆碎
  assert.ok(res.paper.questions[0].stem.includes('①以科技创新为主导'));
  assert.equal(res.paper.questions[0].options.D, '①②③');
  assert.equal(res.paper.questions[0].answer, 'D');

  // 空格分隔的同行选项
  assert.equal(res.paper.questions[3].options.A, '9.5%');
  assert.equal(res.paper.questions[3].options.D, '8.2%');

  // 第 5 题故意缺少 D 选项，应被可视化校对报告检出，并通过 patchQuestion 一键修补
  assert.equal(res.stats.missingOptions, 1);
  assert.ok(res.issues.some((i) => i.qid === 5 && i.message.includes('D')));

  const patchedPaper = patchQuestion(res.paper, 5, {
    options: { D: '以上均无法推出' },
  });
  // 原对象保持不可变
  assert.equal(res.paper.questions[4].options.D, '');
  assert.equal(patchedPaper.questions[4].options.D, '以上均无法推出');

  const afterReport = buildProofreadReport(patchedPaper);
  assert.equal(afterReport.stats.missingOptions, 0);
  assert.equal(afterReport.stats.complete, 5);
  assert.equal(afterReport.confidence, 1);
});

test('格式 C：extractAnswerKey 兼容区间、编号对、带解析块、Markdown 表格与纯字母串', () => {
  const r1 = extractAnswerKey('参考答案：1-5 ABCDA 6-10 BCDAC');
  assert.equal(r1.count, 10);
  assert.equal(r1.answers[1], 'A');
  assert.equal(r1.answers[10], 'C');

  const r2 = extractAnswerKey('1.A 2、B (3)C 【4】D 第5题：A');
  assert.equal(r2.count, 5);
  assert.equal(r2.answers[4], 'D');
  assert.equal(r2.answers[5], 'A');

  const r3 = extractAnswerKey('1.【答案】C\n【解析】因为政策明确提出。\n2. 参考答案：B\n解析：排除法。');
  assert.equal(r3.count, 2);
  assert.equal(r3.answers[1], 'C');
  assert.ok(r3.analyses[1].includes('政策明确提出'));

  const pure120 = 'ABCD'.repeat(30);
  const r4 = extractAnswerKey(pure120, 120);
  assert.equal(r4.count, 120);
  assert.equal(r4.answers[1], 'A');
  assert.equal(r4.answers[120], 'D');

  const table = '| 1 | B | 2 | D | 3 | A |';
  const r5 = extractAnswerKey(table);
  assert.equal(r5.count, 3);
  assert.equal(r5.answers[2], 'D');
});

test('applyAnswerKeyToPaper 随时粘贴答案块回填已有试卷', () => {
  const noAns = parseRawPaper(`
1. 测试题目一
A. 1
B. 2
C. 3
D. 4
2. 测试题目二
A. 甲
B. 乙
C. 丙
D. 丁
`);
  assert.equal(noAns.stats.hasAnswersCount, 0);

  const filled = applyAnswerKeyToPaper(noAns.paper, '1.C 2.A');
  assert.equal(filled.appliedCount, 2);
  assert.equal(filled.paper.questions[0].answer, 'C');
  assert.equal(filled.paper.questions[1].answer, 'A');
  assert.equal(filled.stats.hasAnswersCount, 2);
});

test('格式 D：申论 TXT / Markdown 自动提取给定材料、作答要求、分值与字数限制', () => {
  const rawShenlun = `
2026年福建省公务员录用考试《申论》模拟卷

一、给定材料
材料1
福建省深入推进海洋经济高质量发展，加快建设海上牧场与智慧港口。
数字技术赋能渔业全链条，实现养殖监测自动化与产销一体化。

资料二
基层治理坚持党建引领，探索网格化管理与群众议事会结合的新路径。

二、作答要求
一、根据“给定材料1”，概括福建省发展海洋经济的主要举措。（15分）
要求：全面、准确、有条理，不超过250字。

第二题 结合全部给定资料，以“向海图强，实干兴闽”为主题，自拟题目，写一篇议论文。（40分）
要求：观点明确，见解深刻，结构完整，1000-1200字。
`;

  const res = parseRawPaper(rawShenlun);
  assert.equal(res.subject, 'shenlun');
  assert.equal(res.paper.materials.length, 2);
  assert.equal(res.paper.tasks.length, 2);

  assert.equal(res.paper.tasks[0].score, 15);
  assert.equal(res.paper.tasks[0].maxChars, 250);
  assert.equal(res.paper.tasks[0].limitText, '不超过250字');

  assert.equal(res.paper.tasks[1].score, 40);
  assert.equal(res.paper.tasks[1].minChars, 1000);
  assert.equal(res.paper.tasks[1].maxChars, 1200);
  assert.equal(res.paper.tasks[1].limitText, '1000-1200字');
  assert.ok(res.confidence >= 0.9);
});

test('格式 E：PDF 多页文本数组自动剥离重复页眉页脚与机构水印', () => {
  const pdfPages = [
    `2026省考真题内部讲义\n粉笔公考 www.fenbi.com\n1. 第一道题干？\nA. 一\nB. 二\nC. 三\nD. 四\n第 1 页 / 共 3 页`,
    `2026省考真题内部讲义\n2. 第二道题干？\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n第 2 页 / 共 3 页`,
    `2026省考真题内部讲义\n华图教育 扫码下载APP\n3. 第三道题干？\nA. X\nB. Y\nC. Z\nD. W\n第 3 页 / 共 3 页`,
  ];

  const res = parseRawPaper(pdfPages);
  assert.equal(res.format, 'pdf-pages');
  assert.equal(res.stats.total, 3);
  assert.equal(res.stats.complete, 3);
  assert.ok(res.strippedLines >= 6);
  // 确认页眉水印未污染选项 D
  assert.equal(res.paper.questions[0].options.D, '四');
  assert.equal(res.paper.questions[1].options.D, '丁');
  assert.equal(res.paper.questions[2].options.D, 'W');
});

test('脏格式容错：乱序空格、括号选项 (A)/(B) 与行内【答案】【解析】', () => {
  const messy = `
  1 、  关于福建地理，说法正确的是？
  (A) 武夷山在闽北   （B）鼓浪屿在厦门
  (C) 闽江是福建第一大河   （D）以上全对
  【答案】D
  【解析】三项表述均正确。
  `;
  const res = parseRawPaper(messy);
  assert.equal(res.stats.total, 1);
  assert.equal(res.stats.complete, 1);
  assert.equal(res.paper.questions[0].options.A, '武夷山在闽北');
  assert.equal(res.paper.questions[0].options.B, '鼓浪屿在厦门');
  assert.equal(res.paper.questions[0].options.D, '以上全对');
  assert.equal(res.paper.questions[0].answer, 'D');
  assert.ok(res.paper.questions[0].analysis.includes('均正确'));
});

test('回归测试：前缀冒号紧贴首题编号的单行答案块（答案：1.B 2、B）不丢失第 1 题', () => {
  const k1 = extractAnswerKey('答案：1.B 2、B');
  assert.equal(k1.count, 2);
  assert.equal(k1.answers[1], 'B');
  assert.equal(k1.answers[2], 'B');

  const k2 = extractAnswerKey('参考答案：1.A 2.B 3.C');
  assert.equal(k2.count, 3);
  assert.equal(k2.answers[1], 'A');
  assert.equal(k2.answers[3], 'C');

  const parsed = parseRawPaper(`
1. 测试一？
A. 1 B. 2 C. 3 D. 4
2. 测试二？
A. 甲 B. 乙 C. 丙 D. 丁
答案：1.B 2、C
`);
  assert.equal(parsed.stats.hasAnswersCount, 2);
  assert.equal(parsed.paper.questions[0].answer, 'B');
  assert.equal(parsed.paper.questions[1].answer, 'C');
});
