/**
 * 省考刷题平台 - 本地持久化存储引擎
 * 优先使用浏览器 IndexedDB；在无 IndexedDB 环境（如 Node.js 单元测试、隐身受限环境）自动优雅降级为内存 Map。
 */

import { DEFAULT_FJ_SECTIONS, normalizeAnswer } from './schema.js';

const DB_VERSION = 1;
const DEFAULT_DB_NAME = 'fj_exam_platform_db';
const STORE_NAMES = Object.freeze(['customPapers', 'attempts', 'wrongBook', 'settings']);

export const DEFAULT_SETTINGS = Object.freeze({
  byok: {
    providerId: 'deepseek',
    protocol: 'openai',
    apiKey: '',
    model: 'deepseek-chat',
    baseUrl: '',
    proxyUrl: '',
    excludeKeyOnExport: true,
  },
  ui: {
    fontSize: 'md', // 'sm' | 'md' | 'lg'
    showTimer: false, // 默认静默计时，保持界面克制
    targetCity: '福州',
    targetScore: 140,
    targetScore200: 140,
    scoreScale: 200, // 200 | 100
  },
});

function deepClone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // fallback to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function generateId(prefix = 'id') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function mergeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    byok: {
      ...DEFAULT_SETTINGS.byok,
      ...(src.byok && typeof src.byok === 'object' ? src.byok : {}),
    },
    ui: {
      ...DEFAULT_SETTINGS.ui,
      ...(src.ui && typeof src.ui === 'object' ? src.ui : {}),
    },
  };
}

/**
 * 内存后端（无 IndexedDB 时自动降级使用）
 */
function createMemoryDriver() {
  const stores = new Map();
  for (const name of STORE_NAMES) {
    stores.set(name, new Map());
  }

  return {
    backend: 'memory',
    async get(storeName, key) {
      const val = stores.get(storeName)?.get(key);
      return val === undefined ? null : deepClone(val);
    },
    async getAll(storeName) {
      const map = stores.get(storeName);
      if (!map) return [];
      return Array.from(map.values()).map((item) => deepClone(item));
    },
    async put(storeName, key, value) {
      stores.get(storeName)?.set(key, deepClone(value));
      return deepClone(value);
    },
    async delete(storeName, key) {
      stores.get(storeName)?.delete(key);
    },
    async clear(storeName) {
      stores.get(storeName)?.clear();
    },
    async clearAll() {
      for (const name of STORE_NAMES) {
        stores.get(name)?.clear();
      }
    },
  };
}

/**
 * IndexedDB 后端
 */
function createIndexedDBDriver(dbName) {
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const request = globalThis.indexedDB.open(dbName, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const storeName of STORE_NAMES) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName, { keyPath: '_key' });
            }
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('IndexedDB 打开失败'));
      } catch (err) {
        reject(err);
      }
    });
    return dbPromise;
  }

  async function withStore(storeName, mode, runner) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let reqResult;
      try {
        const req = runner(store);
        req.onsuccess = () => {
          reqResult = req.result;
        };
        req.onerror = () => reject(req.error || new Error(`IndexedDB ${storeName} 操作失败`));
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(reqResult);
      tx.onerror = () => reject(tx.error || new Error(`IndexedDB ${storeName} 事务失败`));
      tx.onabort = () => reject(tx.error || new Error(`IndexedDB ${storeName} 事务中止`));
    });
  }

  return {
    backend: 'indexeddb',
    async get(storeName, key) {
      const record = await withStore(storeName, 'readonly', (store) => store.get(key));
      return record ? deepClone(record.value) : null;
    },
    async getAll(storeName) {
      const records = await withStore(storeName, 'readonly', (store) => store.getAll());
      return (records || []).map((r) => deepClone(r.value));
    },
    async put(storeName, key, value) {
      const cloned = deepClone(value);
      await withStore(storeName, 'readwrite', (store) => store.put({ _key: key, value: cloned }));
      return cloned;
    },
    async delete(storeName, key) {
      await withStore(storeName, 'readwrite', (store) => store.delete(key));
    },
    async clear(storeName) {
      await withStore(storeName, 'readwrite', (store) => store.clear());
    },
    async clearAll() {
      for (const name of STORE_NAMES) {
        await withStore(name, 'readwrite', (store) => store.clear());
      }
    },
  };
}

function resolveSectionInfo(paper, q) {
  const sections = Array.isArray(paper?.sections) ? paper.sections : [];
  let sec = sections.find((s) => s.id === q.sectionId);
  if (!sec) {
    const qNum = Number(q.id);
    if (!Number.isNaN(qNum)) {
      sec = sections.find((s) => typeof s.start === 'number' && typeof s.end === 'number' && qNum >= s.start && qNum <= s.end);
    }
  }
  return {
    sectionId: sec?.id || q.sectionId || 'general',
    sectionName: sec?.name || '综合模块',
  };
}

function findRelatedMaterial(paper, q) {
  const materials = Array.isArray(paper?.materials) ? paper.materials : [];
  const qNum = Number(q.id);
  if (Number.isNaN(qNum)) return null;
  const mat = materials.find(
    (m) => typeof m.start === 'number' && typeof m.end === 'number' && qNum >= m.start && qNum <= m.end
  );
  return mat ? deepClone(mat) : null;
}

function isUncertainFlag(uncertain, qid) {
  if (!uncertain) return false;
  if (Array.isArray(uncertain)) {
    return uncertain.includes(qid) || uncertain.includes(String(qid)) || uncertain.includes(Number(qid));
  }
  if (typeof uncertain === 'object') {
    return Boolean(uncertain[qid] || uncertain[String(qid)]);
  }
  return false;
}

/**
 * 创建独立持久化引擎实例
 * @param {{ dbName?: string, forceMemory?: boolean }} [options]
 */
export function createStorage(options = {}) {
  const dbName = options.dbName || DEFAULT_DB_NAME;
  const canUseIDB = !options.forceMemory && typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  let driver = canUseIDB ? createIndexedDBDriver(dbName) : createMemoryDriver();

  async function runOp(fn) {
    try {
      return await fn(driver);
    } catch (err) {
      // 如果浏览器隐私模式导致 IndexedDB 不可用，自动降级为内存存储避免崩溃
      if (driver.backend === 'indexeddb') {
        driver = createMemoryDriver();
        return await fn(driver);
      }
      throw err;
    }
  }

  // ==================== 1. customPapers ====================

  async function listCustomPapers(filters = {}) {
    const list = await runOp((d) => d.getAll('customPapers'));
    return list
      .filter((p) => {
        if (filters.subject && p.subject !== filters.subject) return false;
        return true;
      })
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  async function getCustomPaper(paperId) {
    if (!paperId) return null;
    return runOp((d) => d.get('customPapers', String(paperId)));
  }

  async function saveCustomPaper(paper) {
    if (!paper || typeof paper !== 'object') {
      throw new Error('保存试卷失败：paper 必须为对象');
    }
    const now = Date.now();
    const id = paper.id ? String(paper.id) : generateId('paper');
    const existing = await getCustomPaper(id);
    const record = {
      ...paper,
      id,
      isCustom: true,
      createdAt: existing?.createdAt || paper.createdAt || now,
      updatedAt: now,
    };
    return runOp((d) => d.put('customPapers', id, record));
  }

  async function deleteCustomPaper(paperId) {
    if (!paperId) return;
    await runOp((d) => d.delete('customPapers', String(paperId)));
  }

  // ==================== 2. attempts ====================

  async function listAttempts(filters = {}) {
    const list = await runOp((d) => d.getAll('attempts'));
    return list
      .filter((a) => {
        if (filters.paperId && a.paperId !== filters.paperId) return false;
        if (filters.subject && a.subject !== filters.subject) return false;
        if (filters.status && a.status !== filters.status) return false;
        return true;
      })
      .sort((a, b) => (b.submittedAt || b.updatedAt || b.startedAt || 0) - (a.submittedAt || a.updatedAt || a.startedAt || 0));
  }

  async function getAttempt(attemptId) {
    if (!attemptId) return null;
    return runOp((d) => d.get('attempts', String(attemptId)));
  }

  async function getLatestDraft(paperId) {
    if (!paperId) return null;
    const list = await listAttempts({ paperId });
    return list.find((a) => a.status === 'draft' || a.status === 'in_progress') || null;
  }

  async function saveAttempt(attempt) {
    if (!attempt || typeof attempt !== 'object') {
      throw new Error('保存作答记录失败：attempt 必须为对象');
    }
    const now = Date.now();
    const id = attempt.id ? String(attempt.id) : generateId('att');
    const existing = await getAttempt(id);

    const mergedUncertain =
      attempt.uncertain !== undefined
        ? deepClone(attempt.uncertain)
        : attempt.flagged !== undefined
          ? deepClone(attempt.flagged)
          : existing?.uncertain || {};
    const mergedShenlunAnswers = {
      ...(existing?.shenlunAnswers || existing?.taskAnswers || {}),
      ...(attempt.taskAnswers || {}),
      ...(attempt.shenlunAnswers || {}),
    };
    const mergedRubricChecks = {
      ...(existing?.rubricChecks || existing?.checkedRubrics || {}),
      ...(attempt.checkedRubrics || {}),
      ...(attempt.rubricChecks || {}),
    };

    const record = {
      id,
      paperId: attempt.paperId || existing?.paperId || '',
      paperTitle: attempt.paperTitle || existing?.paperTitle || '',
      subject: attempt.subject || existing?.subject || 'xingce',
      mode: attempt.mode || existing?.mode || 'full',
      status: attempt.status || existing?.status || 'draft',
      startedAt: attempt.startedAt || existing?.startedAt || now,
      updatedAt: now,
      submittedAt: attempt.submittedAt ?? existing?.submittedAt ?? null,
      elapsedSeconds: typeof attempt.elapsedSeconds === 'number' ? attempt.elapsedSeconds : existing?.elapsedSeconds || 0,
      answers: { ...(existing?.answers || {}), ...(attempt.answers || {}) },
      uncertain: mergedUncertain,
      flagged: Array.isArray(mergedUncertain)
        ? [...mergedUncertain]
        : Object.keys(mergedUncertain)
            .filter((k) => mergedUncertain[k])
            .map((k) => (Number.isNaN(Number(k)) ? k : Number(k))),
      questionTimes: { ...(existing?.questionTimes || {}), ...(attempt.questionTimes || {}) },
      scoreSummary: attempt.scoreSummary !== undefined ? deepClone(attempt.scoreSummary) : existing?.scoreSummary || null,
      shenlunAnswers: mergedShenlunAnswers,
      taskAnswers: deepClone(mergedShenlunAnswers),
      rubricChecks: mergedRubricChecks,
      checkedRubrics: deepClone(mergedRubricChecks),
      aiGrades: { ...(existing?.aiGrades || {}), ...(attempt.aiGrades || {}) },
      highlights: attempt.highlights !== undefined ? deepClone(attempt.highlights) : existing?.highlights || {},
      totalScore: attempt.totalScore !== undefined ? attempt.totalScore : existing?.totalScore ?? null,
    };

    return runOp((d) => d.put('attempts', id, record));
  }

  async function deleteAttempt(attemptId) {
    if (!attemptId) return;
    await runOp((d) => d.delete('attempts', String(attemptId)));
  }

  /**
   * 交卷：标记为 submitted 并自动将行测错题/存疑题汇总到错题本
   */
  async function submitAttempt(attempt, paper = null) {
    const now = Date.now();
    const saved = await saveAttempt({
      ...attempt,
      paperId: attempt.paperId || paper?.id || '',
      paperTitle: attempt.paperTitle || paper?.title || '',
      subject: attempt.subject || paper?.subject || 'xingce',
      status: 'submitted',
      submittedAt: attempt.submittedAt || now,
    });

    let wrongBookSync = { added: 0, updated: 0 };
    if (paper && paper.subject === 'xingce' && Array.isArray(paper.questions)) {
      wrongBookSync = await syncWrongBookFromAttempt(paper, saved);
    }

    return { attempt: saved, wrongBookSync };
  }

  // ==================== 3. wrongBook ====================

  async function syncWrongBookFromAttempt(paper, attempt) {
    if (!paper || paper.subject !== 'xingce' || !Array.isArray(paper.questions)) {
      return { added: 0, updated: 0 };
    }
    const now = Date.now();
    const answers = attempt?.answers || {};
    const uncertain = attempt?.uncertain ?? attempt?.flagged ?? {};
    let added = 0;
    let updated = 0;

    for (const q of paper.questions) {
      const qid = q.id;
      const sourcePaperId = q.sourcePaperId || paper.sourcePaperId || paper.id;
      const sourcePaperTitle = q.sourcePaperTitle || paper.sourcePaperTitle || paper.title;
      const sourceQid = q.sourceQid ?? qid;
      const key = `${sourcePaperId}::${sourceQid}`;

      const userAns = normalizeAnswer(answers[qid] ?? answers[String(qid)] ?? '');
      const correctAns = normalizeAnswer(q.answer || '');
      const isUncertain = isUncertainFlag(uncertain, qid);
      const isAnswered = userAns !== '';
      const isWrong = Boolean(correctAns && isAnswered && userAns !== correctAns);

      if (!isWrong && !isUncertain) {
        // 如果之前在错题本中且本次非存疑做对，记录最近一次做对时间，不强行删除
        const prev = await runOp((d) => d.get('wrongBook', key));
        if (prev && correctAns && userAns === correctAns) {
          await runOp((d) =>
            d.put('wrongBook', key, {
              ...prev,
              lastCorrectAt: now,
              correctStreak: (prev.correctStreak || 0) + 1,
            })
          );
        }
        continue;
      }

      const existing = await runOp((d) => d.get('wrongBook', key));
      const { sectionId, sectionName } = resolveSectionInfo(paper, q);
      const relatedMaterial = q._material || findRelatedMaterial(paper, q);

      const snapshot = {
        id: sourceQid,
        sectionId,
        stem: q.stem,
        options: deepClone(q.options || {}),
        isHtmlOpts: Boolean(q.isHtmlOpts),
        img: q.img || '',
        answer: correctAns,
        disputed: Boolean(q.disputed),
        altAnswers: Array.isArray(q.altAnswers) ? [...q.altAnswers] : [],
        analysis: q.analysis || '',
        material: relatedMaterial,
      };

      const record = {
        id: key,
        paperId: sourcePaperId,
        paperTitle: sourcePaperTitle,
        subject: 'xingce',
        sectionId,
        sectionName,
        qid: sourceQid,
        questionSnapshot: snapshot,
        wrongCount: (existing?.wrongCount || 0) + (isWrong ? 1 : 0),
        uncertainCount: (existing?.uncertainCount || 0) + (isUncertain ? 1 : 0),
        lastWrongAnswer: isWrong ? userAns : existing?.lastWrongAnswer || userAns || '',
        correctAnswer: correctAns || existing?.correctAnswer || '',
        isUncertain: isUncertain || Boolean(existing?.isUncertain),
        mastered: isWrong ? false : Boolean(existing?.mastered), // 再次做错则取消“已掌握”
        correctStreak: isWrong ? 0 : existing?.correctStreak || 0,
        firstWrongAt: existing?.firstWrongAt || now,
        lastWrongAt: now,
        masteredAt: isWrong ? null : existing?.masteredAt || null,
      };

      await runOp((d) => d.put('wrongBook', key, record));
      if (existing) updated++;
      else added++;
    }

    return { added, updated };
  }

  async function listWrongQuestions(filters = {}) {
    const list = await runOp((d) => d.getAll('wrongBook'));
    return list
      .filter((item) => {
        if (filters.subject && item.subject !== filters.subject) return false;
        if (filters.sectionId && filters.sectionId !== 'all' && item.sectionId !== filters.sectionId) return false;
        if (filters.paperId && item.paperId !== filters.paperId) return false;
        if (filters.mastered === true && !item.mastered) return false;
        if (filters.mastered === false && item.mastered) return false;
        if (filters.onlyWrong && (item.wrongCount || 0) <= 0) return false;
        if (filters.onlyUncertain && (item.uncertainCount || 0) <= 0) return false;
        return true;
      })
      .sort((a, b) => (b.lastWrongAt || 0) - (a.lastWrongAt || 0));
  }

  async function markWrongMastered(id, mastered = true) {
    const item = await runOp((d) => d.get('wrongBook', String(id)));
    if (!item) return null;
    const updated = {
      ...item,
      mastered: Boolean(mastered),
      masteredAt: mastered ? Date.now() : null,
    };
    return runOp((d) => d.put('wrongBook', String(id), updated));
  }

  async function removeWrongQuestion(id) {
    if (!id) return;
    await runOp((d) => d.delete('wrongBook', String(id)));
  }

  /**
   * 根据错题本筛选条件生成可直接作答的「错题重刷虚拟套卷」
   */
  async function buildWrongBookPaper(filters = {}, options = {}) {
    const effectiveFilters = {
      mastered: false,
      ...filters,
    };
    let items = await listWrongQuestions(effectiveFilters);
    if (typeof options.limit === 'number' && options.limit > 0) {
      items = items.slice(0, options.limit);
    }

    if (items.length === 0) {
      return null;
    }

    // 按模块分组排序，保证虚拟套卷的 section 区间连续
    const sectionOrder = new Map(DEFAULT_FJ_SECTIONS.map((s, idx) => [s.id, idx]));
    items.sort((a, b) => {
      const oa = sectionOrder.has(a.sectionId) ? sectionOrder.get(a.sectionId) : 99;
      const ob = sectionOrder.has(b.sectionId) ? sectionOrder.get(b.sectionId) : 99;
      if (oa !== ob) return oa - ob;
      return Number(a.qid) - Number(b.qid);
    });

    const questions = [];
    const sectionsMap = new Map();
    const materials = [];
    const materialIndexByKey = new Map();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const newId = i + 1;
      const snap = item.questionSnapshot || {};
      const secId = item.sectionId || 'general';
      const defaultSec = DEFAULT_FJ_SECTIONS.find((s) => s.id === secId);

      if (!sectionsMap.has(secId)) {
        sectionsMap.set(secId, {
          id: secId,
          name: item.sectionName || defaultSec?.name || '错题专项',
          title: item.sectionName || defaultSec?.name || '错题专项',
          start: newId,
          end: newId,
          weight: defaultSec?.weight || Number((100 / items.length).toFixed(2)),
          recommendedMinutes: 0,
        });
      } else {
        sectionsMap.get(secId).end = newId;
      }

      if (snap.material) {
        const matKey = `${item.paperId}::${snap.material.id || snap.material.title || ''}`;
        if (!materialIndexByKey.has(matKey)) {
          const matCopy = {
            ...deepClone(snap.material),
            id: `wb_mat_${materials.length + 1}`,
            start: newId,
            end: newId,
          };
          materialIndexByKey.set(matKey, materials.length);
          materials.push(matCopy);
        } else {
          const mat = materials[materialIndexByKey.get(matKey)];
          mat.end = newId;
        }
      }

      questions.push({
        id: newId,
        sectionId: secId,
        stem: snap.stem || '',
        options: deepClone(snap.options || { A: '', B: '', C: '', D: '' }),
        isHtmlOpts: Boolean(snap.isHtmlOpts),
        img: snap.img || '',
        answer: snap.answer || item.correctAnswer || '',
        disputed: Boolean(snap.disputed),
        altAnswers: Array.isArray(snap.altAnswers) ? [...snap.altAnswers] : [],
        analysis: snap.analysis || '',
        sourcePaperId: item.paperId,
        sourcePaperTitle: item.paperTitle,
        sourceQid: item.qid,
        _wrongBookId: item.id,
        _material: snap.material ? deepClone(snap.material) : null,
      });
    }

    const sections = Array.from(sectionsMap.values()).map((sec) => {
      const count = sec.end - sec.start + 1;
      return {
        ...sec,
        recommendedMinutes: Math.max(2, Math.ceil(count * 1.1)),
      };
    });

    const totalMinutes = sections.reduce((sum, s) => sum + s.recommendedMinutes, 0);

    return {
      id: options.id || generateId('wrongbook'),
      title: options.title || `错题重刷专项（${questions.length}题）`,
      subject: 'xingce',
      isVirtual: true,
      mode: 'wrongbook',
      durationMinutes: totalMinutes,
      totalScore: 100,
      sections,
      materials,
      questions,
      createdAt: Date.now(),
    };
  }

  // ==================== 4. settings ====================

  async function getSettings() {
    const raw = await runOp((d) => d.get('settings', 'app_settings'));
    return mergeSettings(raw);
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = mergeSettings({
      byok: {
        ...current.byok,
        ...(partial?.byok && typeof partial.byok === 'object' ? partial.byok : {}),
      },
      ui: {
        ...current.ui,
        ...(partial?.ui && typeof partial.ui === 'object' ? partial.ui : {}),
      },
    });
    return runOp((d) => d.put('settings', 'app_settings', next));
  }

  async function clearByokKey() {
    return saveSettings({ byok: { apiKey: '' } });
  }

  async function resetAllData() {
    await runOp((d) => d.clearAll());
  }

  // ==================== 5. Backup & Restore ====================

  /**
   * 导出全量备份（默认脱敏剔除 API Key，仅当显式传入 includeApiKey: true 时才导出密钥）
   */
  async function exportAllBackup(options = {}) {
    const [customPapers, attempts, wrongBook, settings] = await Promise.all([
      listCustomPapers(),
      listAttempts(),
      listWrongQuestions(),
      getSettings(),
    ]);

    const includeApiKey = options.includeApiKey === true;
    const exportedSettings = deepClone(settings);
    let apiKeyRedacted = false;

    if (!includeApiKey && exportedSettings.byok?.apiKey) {
      exportedSettings.byok.apiKey = '';
      apiKeyRedacted = true;
    }

    return {
      schemaVersion: '1.0',
      app: 'fj-exam-platform',
      exportedAt: new Date().toISOString(),
      apiKeyRedacted,
      data: {
        customPapers,
        attempts,
        wrongBook,
        settings: exportedSettings,
      },
    };
  }

  /**
   * 导入全量备份（支持 JSON 字符串或对象，支持 merge / replace）
   */
  async function importAllBackup(jsonInput, options = {}) {
    const mode = options.mode === 'replace' ? 'replace' : 'merge';
    const warnings = [];

    let payload = jsonInput;
    if (typeof jsonInput === 'string') {
      try {
        payload = JSON.parse(jsonInput);
      } catch (err) {
        throw new Error(`备份文件 JSON 解析失败：${err.message}`);
      }
    }

    if (!payload || typeof payload !== 'object' || !payload.data || typeof payload.data !== 'object') {
      throw new Error('备份格式无效：缺少 data 节点');
    }

    const { customPapers = [], attempts = [], wrongBook = [], settings = null } = payload.data;
    const existingSettings = await getSettings();

    if (mode === 'replace') {
      await resetAllData();
    }

    let paperCount = 0;
    if (Array.isArray(customPapers)) {
      for (const p of customPapers) {
        if (p && p.id) {
          await runOp((d) => d.put('customPapers', String(p.id), p));
          paperCount++;
        }
      }
    } else {
      warnings.push('备份中 customPapers 不是数组，已跳过');
    }

    let attemptCount = 0;
    if (Array.isArray(attempts)) {
      for (const a of attempts) {
        if (a && a.id) {
          await runOp((d) => d.put('attempts', String(a.id), a));
          attemptCount++;
        }
      }
    } else {
      warnings.push('备份中 attempts 不是数组，已跳过');
    }

    let wrongCount = 0;
    if (Array.isArray(wrongBook)) {
      for (const w of wrongBook) {
        if (w && w.id) {
          await runOp((d) => d.put('wrongBook', String(w.id), w));
          wrongCount++;
        }
      }
    } else {
      warnings.push('备份中 wrongBook 不是数组，已跳过');
    }

    if (settings && typeof settings === 'object') {
      const merged = mergeSettings(settings);
      // 合并模式下若备份已脱敏空密钥，保留本地已有密钥以免误清空
      if (mode === 'merge' && !merged.byok.apiKey && existingSettings.byok.apiKey) {
        merged.byok.apiKey = existingSettings.byok.apiKey;
      }
      await runOp((d) => d.put('settings', 'app_settings', merged));
    }

    return {
      ok: true,
      mode,
      counts: {
        customPapers: paperCount,
        attempts: attemptCount,
        wrongBook: wrongCount,
      },
      warnings,
    };
  }

  return {
    get backend() {
      return driver.backend;
    },
    listCustomPapers,
    getCustomPaper,
    saveCustomPaper,
    deleteCustomPaper,
    listAttempts,
    getAttempt,
    getLatestDraft,
    saveAttempt,
    deleteAttempt,
    submitAttempt,
    syncWrongBookFromAttempt,
    listWrongQuestions,
    markWrongMastered,
    removeWrongQuestion,
    buildWrongBookPaper,
    getSettings,
    saveSettings,
    clearByokKey,
    resetAllData,
    exportAllBackup,
    importAllBackup,
  };
}

// 默认全局单例，方便前端组件直接按需导入调用
export const storage = createStorage();

export const listCustomPapers = (...args) => storage.listCustomPapers(...args);
export const getCustomPaper = (...args) => storage.getCustomPaper(...args);
export const saveCustomPaper = (...args) => storage.saveCustomPaper(...args);
export const deleteCustomPaper = (...args) => storage.deleteCustomPaper(...args);
export const listAttempts = (...args) => storage.listAttempts(...args);
export const getAttempt = (...args) => storage.getAttempt(...args);
export const getLatestDraft = (...args) => storage.getLatestDraft(...args);
export const saveAttempt = (...args) => storage.saveAttempt(...args);
export const deleteAttempt = (...args) => storage.deleteAttempt(...args);
export const submitAttempt = (...args) => storage.submitAttempt(...args);
export const syncWrongBookFromAttempt = (...args) => storage.syncWrongBookFromAttempt(...args);
export const listWrongQuestions = (...args) => storage.listWrongQuestions(...args);
export const markWrongMastered = (...args) => storage.markWrongMastered(...args);
export const removeWrongQuestion = (...args) => storage.removeWrongQuestion(...args);
export const buildWrongBookPaper = (...args) => storage.buildWrongBookPaper(...args);
export const getSettings = (...args) => storage.getSettings(...args);
export const saveSettings = (...args) => storage.saveSettings(...args);
export const clearByokKey = (...args) => storage.clearByokKey(...args);
export const resetAllData = (...args) => storage.resetAllData(...args);
export const exportAllBackup = (...args) => storage.exportAllBackup(...args);
export const importAllBackup = (...args) => storage.importAllBackup(...args);
