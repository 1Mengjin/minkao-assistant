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

test('buildWrongBookPaper 支持乱序重刷(shuffle)、保留同材料整组连贯与多维元数据', async () => {
  const store = createStorage({ forceMemory: true });
  const paper = {
    id: 'fj-2024-xingce',
    title: '2024年福建省考行测真题',
    shortTitle: '2024 福建行测',
    subject: 'xingce',
    year: 2024,
    examType: '通用卷',
    durationMinutes: 120,
    totalScore: 100,
    sections: [
      { id: 'sec5', name: '判断推理', start: 76, end: 78, weight: 0.9, recommendedMinutes: 4 },
      { id: 'sec6', name: '资料分析', start: 106, end: 108, weight: 1.07, recommendedMinutes: 6 },
    ],
    materials: [
      { id: 'mat1', start: 106, end: 107, title: '材料一', html: '<p>统计表1</p>' },
      { id: 'mat2', start: 108, end: 108, title: '材料二', html: '<p>统计表2</p>' },
    ],
    questions: [
      { id: 76, sectionId: 'sec5', subType: '图形推理', knowledgePoint: '对称性', stem: '图推76', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A', imgs: ['./data/papers/assets/fj-2024-xingce/q76.png'] },
      { id: 77, sectionId: 'sec5', subType: '定义判断', knowledgePoint: '单定义', stem: '定义77', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'B' },
      { id: 78, sectionId: 'sec5', subType: '类比推理', knowledgePoint: '逻辑关系', stem: '类比78', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'C' },
      { id: 106, sectionId: 'sec6', subType: '资料分析', materialId: 'mat1', stem: '资料106', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' },
      { id: 107, sectionId: 'sec6', subType: '资料分析', materialId: 'mat1', stem: '资料107', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'B' },
      { id: 108, sectionId: 'sec6', subType: '资料分析', materialId: 'mat2', stem: '资料108', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'D' },
    ],
  };

  // 全错提交，入错题本 6 题
  await store.submitAttempt(
    { answers: { 76: 'D', 77: 'D', 78: 'D', 106: 'D', 107: 'D', 108: 'A' } },
    paper
  );

  const wrongs = await store.listWrongQuestions();
  assert.equal(wrongs.length, 6);
  const w76 = wrongs.find((w) => w.qid === 76);
  assert.equal(w76.subType, '图形推理');
  assert.equal(w76.sourceShortTitle, '2024 福建行测');
  assert.equal(w76.year, 2024);
  assert.equal(w76.uid, 'fj-2024-xingce__q76');

  // 使用确定性 RNG 验证乱序重刷（支持在 filters 或 options 中传入 shuffle）
  let s1 = 123;
  const rng1 = () => {
    s1 = (1664525 * s1 + 1013904223) >>> 0;
    return s1 / 0x100000000;
  };
  let s2 = 9876;
  const rng2 = () => {
    s2 = (1664525 * s2 + 1013904223) >>> 0;
    return s2 / 0x100000000;
  };

  const wb1 = await store.buildWrongBookPaper({ shuffle: true }, { rng: rng1 });
  const wb2 = await store.buildWrongBookPaper({}, { shuffle: true, rng: rng2 });

  assert.equal(wb1.mode, 'wrongbook');
  assert.equal(wb1.orderMode, 'shuffle');
  assert.equal(wb1.questions.length, 6);
  assert.notDeepEqual(
    wb1.questions.map((q) => q.sourceQid),
    wb2.questions.map((q) => q.sourceQid)
  );

  // 同材料(mat1)的两道错题(106, 107)在乱序后依然相邻且保持升序，且 materials start..end 精确对应
  const q106 = wb1.questions.find((q) => q.sourceQid === 106);
  const q107 = wb1.questions.find((q) => q.sourceQid === 107);
  assert.equal(q107.id, q106.id + 1, '同材料的两道资料错题在乱序重刷中应保持相邻');
  assert.equal(q106.materialId, q107.materialId);
  const mat1 = wb1.materials.find((m) => m.id === q106.materialId);
  assert.equal(mat1.start, q106.id);
  assert.equal(mat1.end, q107.id);

  // 元数据完整保留
  const wbQ76 = wb1.questions.find((q) => q.sourceQid === 76);
  assert.equal(wbQ76.subType, '图形推理');
  assert.equal(wbQ76.sourceShortTitle, '2024 福建行测');
  assert.equal(wbQ76.year, 2024);
  assert.equal(wbQ76.imgs.length, 1);

  const check = validatePaper(wb1);
  assert.equal(check.valid, true, check.errors.join('; '));
});

test('getAttemptedQuestionUids 与 getQuestionPracticeStats 汇总专项乱序卷与历史整卷已做题 UID', async () => {
  const store = createStorage({ forceMemory: true });

  // 1) 历史整卷记录（无 answeredUids 字段）
  await store.saveAttempt({
    paperId: 'fj-2023-xingce',
    paperTitle: '2023 福建行测',
    subject: 'xingce',
    status: 'submitted',
    submittedAt: 1000,
    answers: { 1: 'A', 2: 'B' },
  });

  // 2) 新版乱序专项卷交卷（display id=1,2 对应跨年真实 uid）
  const topicPaper = {
    id: 'topic_sec5_shuffle_demo',
    title: '判断推理 · 乱序随机（2题）',
    subject: 'xingce',
    isVirtual: true,
    mode: 'topic',
    orderMode: 'shuffle',
    sections: [{ id: 'sec5', name: '判断推理', start: 1, end: 2, weight: 0.9, recommendedMinutes: 3 }],
    questions: [
      {
        id: 1,
        uid: 'fj-2025-xingce__q80',
        sectionId: 'sec5',
        sourcePaperId: 'fj-2025-xingce',
        sourcePaperTitle: '2025 福建行测',
        sourceQid: 80,
        stem: '题1',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
      },
      {
        id: 2,
        uid: 'fj-2024-xingce__q81',
        sectionId: 'sec5',
        sourcePaperId: 'fj-2024-xingce',
        sourcePaperTitle: '2024 福建行测',
        sourceQid: 81,
        stem: '题2',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'B',
      },
    ],
  };

  await store.submitAttempt(
    {
      answers: { 1: 'A', 2: 'C' },
      submittedAt: 2000,
    },
    topicPaper
  );

  const uids = await store.getAttemptedQuestionUids();
  assert.equal(uids.length, 4);
  assert.ok(uids.includes('fj-2023-xingce__q1'));
  assert.ok(uids.includes('fj-2023-xingce__q2'));
  assert.ok(uids.includes('fj-2025-xingce__q80'));
  assert.ok(uids.includes('fj-2024-xingce__q81'));

  const stats = await store.getQuestionPracticeStats();
  assert.equal(stats.totalAttempted, 4);
  assert.equal(stats.byUid['fj-2025-xingce__q80'].correct, 1);
  assert.equal(stats.byUid['fj-2024-xingce__q81'].wrong, 1);
  // recentUids 按最近作答时间降序排列
  assert.ok(
    stats.recentUids.indexOf('fj-2025-xingce__q80') < stats.recentUids.indexOf('fj-2023-xingce__q1')
  );
});

// 确保 npm test（仅显式列出 5 个测试文件）也会执行 training.test.js 中的全部专项乱序测试
if (!process.argv.some((arg) => arg.includes('training.test.js'))) {
  await import('./training.test.js');
}


test('saveAttempt 持久化申论手动自评分 selfScores 并与既有记录合并', async () => {
  const store = createStorage({ forceMemory: true });
  const saved = await store.saveAttempt({
    id: 'att-self',
    paperId: 'sl-1',
    subject: 'shenlun',
    status: 'draft',
    selfScores: { t1: 12.5 },
  });
  assert.deepEqual(saved.selfScores, { t1: 12.5 });

  const merged = await store.saveAttempt({ id: 'att-self', subject: 'shenlun', selfScores: { t2: 8 } });
  assert.deepEqual(merged.selfScores, { t1: 12.5, t2: 8 });

  const reloaded = await store.getAttempt('att-self');
  assert.deepEqual(reloaded.selfScores, { t1: 12.5, t2: 8 });
});

test('onDataChange 在写操作后触发，importAllBackup(silentSync) 不触发回写广播', async () => {
  const store = createStorage({ forceMemory: true });
  const reasons = [];
  const off = store.onDataChange((reason) => reasons.push(reason));

  await store.saveCustomPaper(makeSamplePaper());
  await store.saveAttempt({ id: 'a1', paperId: 'p', subject: 'xingce', status: 'draft' });
  assert.ok(reasons.includes('saveCustomPaper'));
  assert.ok(reasons.includes('saveAttempt'));

  const backup = await store.exportAllBackup();
  const before = reasons.length;
  await store.importAllBackup(backup, { mode: 'merge', silentSync: true });
  assert.equal(reasons.length, before, 'silentSync 导入不应触发广播');

  await store.importAllBackup(backup, { mode: 'merge' });
  assert.equal(reasons.length, before + 1);
  assert.equal(reasons[reasons.length - 1], 'importAllBackup');

  off();
  await store.saveCustomPaper({ ...makeSamplePaper(), id: 'paper-sample-2' });
  assert.equal(reasons.length, before + 1, '取消订阅后不应再收到通知');
});

test('settings.sync 默认值、合并保存，备份不含同步目录且导入时保留本机同步设置', async () => {
  const store = createStorage({ forceMemory: true });
  const defaults = await store.getSettings();
  assert.deepEqual(defaults.sync, { desktopDir: '', desktopAutoSync: true, includeApiKeyInSync: false, packBaseUrl: '' });

  await store.saveSettings({ sync: { desktopDir: 'D:/netdisk/minkao' } });
  const after = await store.getSettings();
  assert.equal(after.sync.desktopDir, 'D:/netdisk/minkao');
  assert.equal(after.sync.desktopAutoSync, true);

  const backup = await store.exportAllBackup();
  assert.equal(backup.data.settings.sync, undefined);

  const store2 = createStorage({ forceMemory: true });
  await store2.saveSettings({ sync: { desktopDir: 'E:/local' } });
  await store2.importAllBackup(backup, { mode: 'merge' });
  assert.equal((await store2.getSettings()).sync.desktopDir, 'E:/local');
});

test('importAllBackup(preferNewer) 保留本地更新的记录，hasAnyUserData 反映是否有用户数据', async () => {
  const store = createStorage({ forceMemory: true });
  assert.equal(await store.hasAnyUserData(), false);

  const local = await store.saveAttempt({ id: 'a-new', paperId: 'p', subject: 'xingce', status: 'draft', answers: { 1: 'A' } });
  assert.equal(await store.hasAnyUserData(), true);

  const staleBackup = {
    data: {
      attempts: [
        { ...local, answers: { 1: 'D' }, updatedAt: local.updatedAt - 10000 },
        { id: 'a-only-in-file', paperId: 'p2', subject: 'xingce', status: 'submitted', updatedAt: 1 },
      ],
    },
  };

  const res = await store.importAllBackup(staleBackup, { mode: 'merge', preferNewer: true, silentSync: true });
  assert.equal(res.counts.attempts, 1);
  assert.equal(res.skipped, 1);
  assert.equal((await store.getAttempt('a-new')).answers[1], 'A');
  assert.ok(await store.getAttempt('a-only-in-file'));

  // 不启用 preferNewer 时，文件中的记录直接覆盖（手动恢复备份语义）
  await store.importAllBackup(staleBackup, { mode: 'merge', silentSync: true });
  assert.equal((await store.getAttempt('a-new')).answers[1], 'D');
});

test('DEFAULT_SETTINGS.ui.provinceId 默认 fujian，兼容无 provinceId 旧存档并支持切换保存', async () => {
  const store = createStorage({ forceMemory: true });
  const initial = await store.getSettings();
  assert.equal(initial.ui.provinceId, 'fujian');

  // 模拟不含 provinceId 的旧版备份导入，应自动回退 fujian
  await store.importAllBackup(
    {
      data: {
        settings: {
          ui: { fontSize: 'lg', targetCity: '厦门' },
        },
      },
    },
    { mode: 'replace' }
  );
  const afterLegacy = await store.getSettings();
  assert.equal(afterLegacy.ui.provinceId, 'fujian');
  assert.equal(afterLegacy.ui.fontSize, 'lg');
  assert.equal(afterLegacy.ui.targetCity, '厦门');

  // 切换为辽宁并持久化（大小写自动规范化，空串回退 fujian）
  await store.saveSettings({ ui: { provinceId: 'LiaoNing', targetCity: '沈阳' } });
  const afterLn = await store.getSettings();
  assert.equal(afterLn.ui.provinceId, 'liaoning');
  assert.equal(afterLn.ui.targetCity, '沈阳');

  await store.saveSettings({ ui: { provinceId: '   ' } });
  assert.equal((await store.getSettings()).ui.provinceId, 'fujian');
});