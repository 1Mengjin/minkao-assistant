import test from 'node:test';
import assert from 'node:assert/strict';

import { createStorage } from '../src/core/storage.js';
import { validatePaper } from '../src/core/schema.js';

function makeSamplePaper() {
  return {
    id: 'paper-sample-1',
    title: '2026 福建行测模拟卷',
    subject: 'xingce',
    durationMinutes: 120,
    totalScore: 100,
    sections: [
      { id: 'sec3', name: '言语理解', start: 1, end: 2, weight: 0.8, recommendedMinutes: 5 },
      { id: 'sec6', name: '资料分析', start: 3, end: 4, weight: 1.07, recommendedMinutes: 6 },
    ],
    materials: [{ id: 'm1', start: 3, end: 4, title: '资料一', html: '<p>2025年增长10%</p>' }],
    questions: [
      { id: 1, sectionId: 'sec3', stem: '言语题1', options: { A: '甲', B: '乙', C: '丙', D: '丁' }, answer: 'A' },
      { id: 2, sectionId: 'sec3', stem: '言语题2', options: { A: '甲', B: '乙', C: '丙', D: '丁' }, answer: 'B' },
      { id: 3, sectionId: 'sec6', stem: '资料题3', options: { A: '10%', B: '12%', C: '15%', D: '20%' }, answer: 'C' },
      { id: 4, sectionId: 'sec6', stem: '资料题4', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'D' },
    ],
  };
}

test('Node 环境下自动优雅降级为内存存储并完成 customPapers 增删改查', async () => {
  const store = createStorage({ forceMemory: true });
  assert.equal(store.backend, 'memory');

  const saved = await store.saveCustomPaper(makeSamplePaper());
  assert.equal(saved.id, 'paper-sample-1');
  assert.equal(saved.isCustom, true);

  const fetched = await store.getCustomPaper('paper-sample-1');
  assert.equal(fetched.title, '2026 福建行测模拟卷');

  const list = await store.listCustomPapers({ subject: 'xingce' });
  assert.equal(list.length, 1);

  await store.deleteCustomPaper('paper-sample-1');
  assert.equal(await store.getCustomPaper('paper-sample-1'), null);
});

test('attempts 草稿续做、静默每题耗时持久化、交卷自动入错题本并生成错题重刷虚拟套卷', async () => {
  const store = createStorage({ forceMemory: true });
  const paper = makeSamplePaper();

  // 1) 先存一份未交卷草稿（含静默 questionTimes 与存疑标记）
  const draft = await store.saveAttempt({
    paperId: paper.id,
    paperTitle: paper.title,
    subject: 'xingce',
    status: 'in_progress',
    answers: { 1: 'B', 2: 'B' }, // 1错，2对但标记存疑
    uncertain: { 2: true },
    questionTimes: { 1: 45, 2: 38 },
  });

  const latest = await store.getLatestDraft(paper.id);
  assert.equal(latest.id, draft.id);
  assert.equal(latest.questionTimes[1], 45);
  assert.deepEqual(latest.flagged, [2]);

  // 2) 续做剩余两题并交卷（3错，4对）
  const { attempt: submitted, wrongBookSync } = await store.submitAttempt(
    {
      id: draft.id,
      answers: { 1: 'B', 2: 'B', 3: 'A', 4: 'D' },
      uncertain: { 2: true },
      questionTimes: { 1: 45, 2: 38, 3: 110, 4: 50 },
      elapsedSeconds: 243,
    },
    paper
  );

  assert.equal(submitted.status, 'submitted');
  assert.equal(await store.getLatestDraft(paper.id), null);
  // 题1(错)、题2(存疑)、题3(错) 应自动进入错题本，共 3 条
  assert.equal(wrongBookSync.added, 3);

  const allWrongs = await store.listWrongQuestions();
  assert.equal(allWrongs.length, 3);

  const sec6Wrongs = await store.listWrongQuestions({ sectionId: 'sec6' });
  assert.equal(sec6Wrongs.length, 1);
  assert.equal(sec6Wrongs[0].lastWrongAnswer, 'A');
  assert.equal(sec6Wrongs[0].correctAnswer, 'C');

  // 3) 标记题2已掌握后，生成错题重刷虚拟套卷应仅含未掌握的题1与题3，并携带题3关联材料
  await store.markWrongMastered(`${paper.id}::2`, true);
  const virtualPaper = await store.buildWrongBookPaper();
  assert.ok(virtualPaper);
  assert.equal(virtualPaper.isVirtual, true);
  assert.equal(virtualPaper.questions.length, 2);
  assert.equal(virtualPaper.materials.length, 1);
  assert.equal(virtualPaper.materials[0].title, '资料一');

  const check = validatePaper(virtualPaper);
  assert.equal(check.valid, true, check.errors.join('; '));
});

test('exportAllBackup 默认脱敏不导出 API Key，显式勾选才导出；importAllBackup 支持 merge 保留本地密钥', async () => {
  const store = createStorage({ forceMemory: true });
  await store.saveCustomPaper(makeSamplePaper());
  await store.saveSettings({
    byok: { providerId: 'deepseek', apiKey: 'sk-secret-12345678', model: 'deepseek-chat' },
    ui: { fontSize: 'lg', targetCity: '厦门', targetScore: 145 },
  });

  // 默认导出应脱敏
  const redactedBackup = await store.exportAllBackup();
  assert.equal(redactedBackup.apiKeyRedacted, true);
  assert.equal(redactedBackup.data.settings.byok.apiKey, '');
  assert.equal(redactedBackup.data.settings.ui.targetCity, '厦门');

  // 显式导出包含密钥
  const fullBackup = await store.exportAllBackup({ includeApiKey: true });
  assert.equal(fullBackup.apiKeyRedacted, false);
  assert.equal(fullBackup.data.settings.byok.apiKey, 'sk-secret-12345678');

  // 导入到新实例（先预设一个本地 Key，再 merge 导入脱敏备份，本地 Key 不应被误清空）
  const store2 = createStorage({ forceMemory: true });
  await store2.saveSettings({ byok: { apiKey: 'sk-local-keep-9999' } });
  const res = await store2.importAllBackup(JSON.stringify(redactedBackup), { mode: 'merge' });
  assert.equal(res.ok, true);
  assert.equal(res.counts.customPapers, 1);

  const mergedSettings = await store2.getSettings();
  assert.equal(mergedSettings.byok.apiKey, 'sk-local-keep-9999');
  assert.equal(mergedSettings.ui.targetCity, '厦门');

  // 清除密钥测试
  await store2.clearByokKey();
  assert.equal((await store2.getSettings()).byok.apiKey, '');

  // 非法 JSON 抛错
  await assert.rejects(() => store2.importAllBackup('{bad json'), /JSON 解析失败/);
});
