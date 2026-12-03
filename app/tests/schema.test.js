import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_FJ_SECTIONS,
  normalizeAnswer,
  validatePaper,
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
