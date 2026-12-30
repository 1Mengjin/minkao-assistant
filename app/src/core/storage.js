/**
 * 省考刷题平台 - 本地持久化存储引擎
 * 优先使用浏览器 IndexedDB；在无 IndexedDB 环境（如 Node.js 单元测试、隐身受限环境）自动优雅降级为内存 Map。
 */

import { DEFAULT_XINGCE_SECTIONS, normalizeAnswer } from './schema.js';
import { shuffleArray } from './training.js';

const DB_VERSION = 1;
const DEFAULT_DB_NAME = 'fj_exam_platform_db';
const STORE_NAMES = Object.freeze(['customPapers', 'attempts', 'wrongBook', 'settings']);

export const DEFAULT_SETTINGS = Object.freeze({
  byok: Object.freeze({
    providerId: 'deepseek',
    protocol: 'openai',
    apiKey: '',
    model: 'deepseek-chat',
    baseUrl: '',
    proxyUrl: '',
    maxTokens: 16384,
    excludeKeyOnExport: true,
  }),
  ui: Object.freeze({
    provinceId: 'fujian', // 当前所选省份 ID（兼容旧存档自动回退 'fujian'）
    fontSize: 'md', // 'sm' | 'md' | 'lg'
    showTimer: false, // 默认静默计时，保持界面克制
    targetCity: '福州',
    targetScore: 140,
    targetScore200: 140,
    scoreScale: 200, // 200 | 100
  }),
  sync: Object.freeze({
    desktopDir: '', // 桌面端自选同步目录（空 = 应用默认数据目录）
    desktopAutoSync: true, // 桌面端自动落盘本地 JSON 文件
    includeApiKeyInSync: false, // 自动落盘是否包含 API Key 明文
    packBaseUrl: '', // 自定义远端题库包镜像基址（空 = 默认官方托管源）
  }),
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

function mergeSettingsSection(defaults, current, incoming) {
  return {
    ...defaults,
    ...(current && typeof current === 'object' ? current : {}),
    ...(incoming && typeof incoming === 'object' ? incoming : {}),
  };
}

/**
 * 合并并规范化设置对象（保证旧存档缺少 provinceId / sync 等新字段时自动补齐默认值）
 * @param {unknown} raw
 * @param {object} [base]
 */
function mergeSettings(raw, base = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const prev = base && typeof base === 'object' ? base : null;
  const ui = mergeSettingsSection(DEFAULT_SETTINGS.ui, prev?.ui, src.ui);

  if (typeof ui.provinceId !== 'string' || !ui.provinceId.trim()) {
    ui.provinceId = DEFAULT_SETTINGS.ui.provinceId;
  } else {
    ui.provinceId = ui.provinceId.trim().toLowerCase();
  }

  return {
    byok: mergeSettingsSection(DEFAULT_SETTINGS.byok, prev?.byok, src.byok),
    ui,
    sync: mergeSettingsSection(DEFAULT_SETTINGS.sync, prev?.sync, src.sync),
  };
}

/**
 * 主动申请浏览器持久化存储，降低 IndexedDB 被浏览器自动回收的风险（永不抛错）
 * @returns {Promise<{ supported: boolean, persisted: boolean }>}
 */
export async function requestPersistentStorage() {
  try {
    const storageApi = typeof navigator !== 'undefined' ? navigator.storage : null;
    if (!storageApi || typeof storageApi.persist !== 'function') {
      return { supported: false, persisted: false };
    }
    let persisted = false;
    if (typeof storageApi.persisted === 'function') {
      persisted = await storageApi.persisted();
    }
    if (!persisted) {
      persisted = await storageApi.persist();
    }
    return { supported: true, persisted: Boolean(persisted) };
  } catch {
    return { supported: false, persisted: false };
  }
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
        request.onerror = () => {
          dbPromise = null;
          reject(request.error || new Error('IndexedDB 打开失败'));
        };
        request.onblocked = () => {
          dbPromise = null;
          reject(new Error('IndexedDB 被其他窗口占用，请关闭其他标签页后重试'));
        };
      } catch (err) {
        dbPromise = null;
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

function resolveQuestionUid(paper, q) {
  if (q?.uid) return String(q.uid);
  const sourcePaperId = q?.sourcePaperId || paper?.sourcePaperId || paper?.id || '';
  const sourceQid = q?.sourceQid ?? q?.id;
  if (sourcePaperId && sourceQid !== undefined && sourceQid !== null && sourceQid !== '') {
    return `${sourcePaperId}__q${sourceQid}`;
  }
  return '';
}

function findRelatedMaterial(paper, q) {
  const materials = Array.isArray(paper?.materials) ? paper.materials : [];
  if (q?.materialId) {
    const byId = materials.find((m) => m && m.id === q.materialId);
    if (byId) return deepClone(byId);
  }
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
  let fallbackReason = null;
  const dataChangeListeners = new Set();
  const statusChangeListeners = new Set();

  function emitDataChange(reason) {
    for (const fn of Array.from(dataChangeListeners)) {
      try {
        fn(reason);
      } catch {
        // 监听器异常不影响存储主流程
      }
    }
  }

  function emitStatusChange() {
    for (const fn of Array.from(statusChangeListeners)) {
      try {
        fn({ backend: driver.backend, fallbackReason });
      } catch {
        // 监听器异常不影响存储主流程
      }
    }
  }

  async function runOp(fn) {
    try {
      return await fn(driver);
    } catch (err) {
      // 如果浏览器隐私模式导致 IndexedDB 不可用，自动降级为内存存储避免崩溃（并显式记录原因供界面告警）
      if (driver.backend === 'indexeddb') {
        fallbackReason = err?.message || '浏览器限制了 IndexedDB 访问';
        driver = createMemoryDriver();
        emitStatusChange();
        return await fn(driver);
      }
      throw err;
    }
  }

  /** 包装写操作：完成后广播数据变更（供本地文件自动落盘订阅） */
  function notifying(reason, fn) {
    return async (...args) => {
      const result = await fn(...args);
      emitDataChange(reason);
      return result;
    };
  }

  async function hasAnyUserData() {
    const [papers, attempts, wrongs, raw] = await Promise.all([
      runOp((d) => d.getAll('customPapers')),
      runOp((d) => d.getAll('attempts')),
      runOp((d) => d.getAll('wrongBook')),
      runOp((d) => d.get('settings', 'app_settings')),
    ]);
    if (papers.length > 0 || attempts.length > 0 || wrongs.length > 0) return true;
    return Boolean(raw?.byok?.apiKey);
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
    const mergedSelfScores = {
      ...(existing?.selfScores || {}),
      ...(attempt.selfScores && typeof attempt.selfScores === 'object' ? attempt.selfScores : {}),
    };

    const record = {
      id,
      paperId: attempt.paperId || existing?.paperId || '',
      paperTitle: attempt.paperTitle || existing?.paperTitle || '',
      subject: attempt.subject || existing?.subject || 'xingce',
      mode: attempt.mode || existing?.mode || 'full',
      orderMode: attempt.orderMode !== undefined ? attempt.orderMode : existing?.orderMode ?? null,
      topicConfig: attempt.topicConfig !== undefined ? deepClone(attempt.topicConfig) : existing?.topicConfig ?? null,
      status: attempt.status || existing?.status || 'draft',
      startedAt: attempt.startedAt || existing?.startedAt || now,
      updatedAt: now,
      submittedAt: attempt.submittedAt ?? existing?.submittedAt ?? null,
      elapsedSeconds: typeof attempt.elapsedSeconds === 'number' ? attempt.elapsedSeconds : existing?.elapsedSeconds || 0,
      answers: { ...(existing?.answers || {}), ...(attempt.answers || {}) },
      answeredUids: Array.isArray(attempt.answeredUids)
        ? [...new Set(attempt.answeredUids.map(String).filter(Boolean))]
        : existing?.answeredUids || [],
      correctUids: Array.isArray(attempt.correctUids)
        ? [...new Set(attempt.correctUids.map(String).filter(Boolean))]
        : existing?.correctUids || [],
      wrongUids: Array.isArray(attempt.wrongUids)
        ? [...new Set(attempt.wrongUids.map(String).filter(Boolean))]
        : existing?.wrongUids || [],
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
      selfScores: mergedSelfScores,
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
   * 交卷：标记为 submitted，记录已作答题目规范 UID 并自动将行测错题/存疑题汇总到错题本
   */
  async function submitAttempt(attempt, paper = null) {
    const now = Date.now();
    const answeredUids = new Set(Array.isArray(attempt?.answeredUids) ? attempt.answeredUids.map(String) : []);
    const correctUids = new Set(Array.isArray(attempt?.correctUids) ? attempt.correctUids.map(String) : []);
    const wrongUids = new Set(Array.isArray(attempt?.wrongUids) ? attempt.wrongUids.map(String) : []);

    if (paper && paper.subject === 'xingce' && Array.isArray(paper.questions)) {
      const answers = attempt?.answers || {};
      for (const q of paper.questions) {
        const uid = resolveQuestionUid(paper, q);
        if (!uid) continue;
        const userAns = normalizeAnswer(answers[q.id] ?? answers[String(q.id)] ?? '');
        if (!userAns) continue;
        answeredUids.add(uid);
        const correctAns = normalizeAnswer(q.answer || '');
        if (correctAns) {
          if (userAns === correctAns) correctUids.add(uid);
          else wrongUids.add(uid);
        }
      }
    }

    const saved = await saveAttempt({
      ...attempt,
      paperId: attempt.paperId || paper?.id || '',
      paperTitle: attempt.paperTitle || paper?.title || '',
      subject: attempt.subject || paper?.subject || 'xingce',
      mode: attempt.mode || paper?.mode || 'full',
      orderMode: attempt.orderMode !== undefined ? attempt.orderMode : paper?.orderMode ?? null,
      topicConfig: attempt.topicConfig !== undefined ? attempt.topicConfig : paper?.topicConfig ?? null,
      answeredUids: [...answeredUids],
      correctUids: [...correctUids],
      wrongUids: [...wrongUids],
      status: 'submitted',
      submittedAt: attempt.submittedAt || now,
    });

    let wrongBookSync = { added: 0, updated: 0 };
    if (paper && paper.subject === 'xingce' && Array.isArray(paper.questions)) {
      wrongBookSync = await syncWrongBookFromAttempt(paper, saved);
    }

    return { attempt: saved, wrongBookSync };
  }

  /**
   * 统计已刷题目的规范 UID 集合与作答频次（供「优先未做题」与刷题覆盖率使用）
   * @param {{ includeDrafts?: boolean, includeWrongBook?: boolean }} [opts]
   */
  async function getQuestionPracticeStats(opts = {}) {
    const includeDrafts = opts.includeDrafts === true;
    const includeWrongBook = opts.includeWrongBook !== false;
    const [allAttempts, allWrongs] = await Promise.all([
      listAttempts(),
      includeWrongBook ? listWrongQuestions() : Promise.resolve([]),
    ]);

    const byUid = {};
    const ensureStat = (uid) => {
      if (!byUid[uid]) {
        byUid[uid] = { attempts: 0, correct: 0, wrong: 0, lastAttemptedAt: 0 };
      }
      return byUid[uid];
    };

    // 按时间从早到晚累计
    const relevantAttempts = allAttempts
      .filter((a) => a.subject === 'xingce' && (includeDrafts || a.status === 'submitted'))
      .sort((a, b) => (a.submittedAt || a.updatedAt || a.startedAt || 0) - (b.submittedAt || b.updatedAt || b.startedAt || 0));

    for (const att of relevantAttempts) {
      const ts = att.submittedAt || att.updatedAt || att.startedAt || 0;
      const correctSet = new Set(Array.isArray(att.correctUids) ? att.correctUids.map(String) : []);
      const wrongSet = new Set(Array.isArray(att.wrongUids) ? att.wrongUids.map(String) : []);

      let uids = Array.isArray(att.answeredUids) && att.answeredUids.length > 0 ? att.answeredUids : null;
      if (!uids) {
        // 兼容历史整卷记录（无 answeredUids 字段时，从真实试卷 paperId + answers 还原规范 UID）
        const pid = String(att.paperId || '');
        const isVirtualPid =
          !pid || pid.startsWith('topic_') || pid.startsWith('wrongbook_') || pid.includes('__');
        if (!isVirtualPid && att.answers && typeof att.answers === 'object') {
          uids = Object.entries(att.answers)
            .filter(([, val]) => normalizeAnswer(val) !== '')
            .map(([qid]) => `${pid}__q${qid}`);
        } else {
          uids = [];
        }
      }

      for (const rawUid of uids) {
        const uid = String(rawUid || '').trim();
        if (!uid) continue;
        const st = ensureStat(uid);
        st.attempts += 1;
        if (correctSet.has(uid)) st.correct += 1;
        if (wrongSet.has(uid)) st.wrong += 1;
        if (ts > st.lastAttemptedAt) st.lastAttemptedAt = ts;
      }
    }

    if (includeWrongBook) {
      for (const w of allWrongs) {
        const uid = w.uid || (w.paperId && w.qid !== undefined ? `${w.paperId}__q${w.qid}` : '');
        if (!uid) continue;
        const st = ensureStat(uid);
        if (st.attempts === 0) st.attempts = Math.max(1, w.wrongCount || 1);
        if ((w.lastWrongAt || 0) > st.lastAttemptedAt) {
          st.lastAttemptedAt = w.lastWrongAt || 0;
        }
      }
    }

    const recentUids = Object.keys(byUid).sort(
      (a, b) => (byUid[b].lastAttemptedAt || 0) - (byUid[a].lastAttemptedAt || 0)
    );

    return {
      attemptedUids: [...recentUids],
      recentUids,
      totalAttempted: recentUids.length,
      byUid,
    };
  }

  /**
   * 获取所有已作答过的题目规范 UID 数组
   * @param {{ includeDrafts?: boolean, includeWrongBook?: boolean }} [opts]
   * @returns {Promise<string[]>}
   */
  async function getAttemptedQuestionUids(opts = {}) {
    const stats = await getQuestionPracticeStats(opts);
    return stats.attemptedUids;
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
      const uid = resolveQuestionUid(paper, q) || `${sourcePaperId}__q${sourceQid}`;
      const sourceShortTitle = q.sourceShortTitle || paper.shortTitle || existing?.sourceShortTitle || '';
      const year = q.year ?? paper.year ?? existing?.year ?? null;
      const examType = q.examType || paper.examType || existing?.examType || '';
      const subType = q.subType || existing?.subType || '';
      const knowledgePoint = q.knowledgePoint || existing?.knowledgePoint || '';

      const snapshot = {
        id: sourceQid,
        uid,
        sectionId,
        subType,
        knowledgePoint,
        sourceShortTitle,
        year,
        examType,
        materialId: q.materialId || relatedMaterial?.id || null,
        stem: q.stem,
        options: deepClone(q.options || {}),
        isHtmlOpts: Boolean(q.isHtmlOpts),
        img: q.img || '',
        imgs: Array.isArray(q.imgs) ? [...q.imgs] : [],
        answer: correctAns,
        disputed: Boolean(q.disputed),
        altAnswers: Array.isArray(q.altAnswers) ? [...q.altAnswers] : [],
        analysis: q.analysis || '',
        analysisImgs: Array.isArray(q.analysisImgs) ? [...q.analysisImgs] : [],
        material: relatedMaterial,
      };

      const record = {
        id: key,
        uid,
        paperId: sourcePaperId,
        paperTitle: sourcePaperTitle,
        sourceShortTitle,
        year,
        examType,
        subject: 'xingce',
        sectionId,
        sectionName,
        subType,
        knowledgePoint,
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
   * 根据错题本筛选条件生成可直接作答的「错题重刷虚拟套卷」（支持乱序 shuffle 与材料整组保留）
   */
  async function buildWrongBookPaper(filters = {}, options = {}) {
    const effectiveFilters = {
      mastered: false,
      ...filters,
    };
    const shouldShuffle = Boolean(options.shuffle ?? filters?.shuffle);
    const rng =
      typeof options.rng === 'function'
        ? options.rng
        : typeof filters?.rng === 'function'
          ? filters.rng
          : Math.random;

    let items = await listWrongQuestions(effectiveFilters);
    const limit = typeof options.limit === 'number' && options.limit > 0
      ? options.limit
      : typeof filters?.limit === 'number' && filters.limit > 0
        ? filters.limit
        : null;

    if (items.length === 0) {
      return null;
    }

    if (shouldShuffle) {
      // 乱序重刷：将同卷同材料的资料分析题整组打包，避免打散后材料绑定撕裂
      const units = [];
      const matUnitMap = new Map();
      for (const item of items) {
        const mat = item.questionSnapshot?.material;
        if (mat) {
          const matKey = `${item.paperId}::${mat.id || mat.title || ''}`;
          if (!matUnitMap.has(matKey)) {
            const unit = [];
            matUnitMap.set(matKey, unit);
            units.push(unit);
          }
          matUnitMap.get(matKey).push(item);
        } else {
          units.push([item]);
        }
      }
      for (const unit of units) {
        if (unit.length > 1) {
          unit.sort((a, b) => Number(a.qid) - Number(b.qid));
        }
      }
      const shuffledUnits = shuffleArray(units, rng);
      items = shuffledUnits.flat();
      if (limit) {
        items = items.slice(0, limit);
      }
    } else {
      if (limit) {
        items = items.slice(0, limit);
      }
      // 按模块、原卷、原题号排序，保证跨年份同模块及同材料题目区间连续不交错
      const sectionOrder = new Map(DEFAULT_XINGCE_SECTIONS.map((s, idx) => [s.id, idx]));
      items.sort((a, b) => {
        const oa = sectionOrder.has(a.sectionId) ? sectionOrder.get(a.sectionId) : 99;
        const ob = sectionOrder.has(b.sectionId) ? sectionOrder.get(b.sectionId) : 99;
        if (oa !== ob) return oa - ob;
        const pa = String(a.paperId || '');
        const pb = String(b.paperId || '');
        if (pa !== pb) return pa.localeCompare(pb);
        return Number(a.qid) - Number(b.qid);
      });
    }

    const questions = [];
    const sectionsMap = new Map();
    const materials = [];
    const materialIndexByKey = new Map();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const newId = i + 1;
      const snap = item.questionSnapshot || {};
      const secId = item.sectionId || 'general';
      const defaultSec = DEFAULT_XINGCE_SECTIONS.find((s) => s.id === secId);

      if (!sectionsMap.has(secId)) {
        sectionsMap.set(secId, {
          id: secId,
          name: item.sectionName || defaultSec?.name || '错题专项',
          title: item.sectionName || defaultSec?.name || '错题专项',
          start: newId,
          end: newId,
          _count: 1,
          weight: defaultSec?.weight || Number((100 / items.length).toFixed(2)),
          recommendedMinutes: 0,
        });
      } else {
        const secEntry = sectionsMap.get(secId);
        secEntry.end = newId;
        secEntry._count += 1;
      }

      let assignedMaterialId = null;
      if (snap.material) {
        const matKey = `${item.paperId}::${snap.material.id || snap.material.title || ''}`;
        if (!materialIndexByKey.has(matKey)) {
          const matId = `wb_mat_${materials.length + 1}`;
          const matCopy = {
            ...deepClone(snap.material),
            id: matId,
            start: newId,
            end: newId,
          };
          materialIndexByKey.set(matKey, materials.length);
          materials.push(matCopy);
          assignedMaterialId = matId;
        } else {
          const mat = materials[materialIndexByKey.get(matKey)];
          mat.end = newId;
          assignedMaterialId = mat.id;
        }
      }

      questions.push({
        id: newId,
        uid: item.uid || snap.uid || `${item.paperId}__q${item.qid}`,
        sectionId: secId,
        subType: item.subType || snap.subType || '',
        knowledgePoint: item.knowledgePoint || snap.knowledgePoint || '',
        stem: snap.stem || '',
        options: deepClone(snap.options || { A: '', B: '', C: '', D: '' }),
        isHtmlOpts: Boolean(snap.isHtmlOpts),
        img: snap.img || '',
        imgs: Array.isArray(snap.imgs) ? [...snap.imgs] : [],
        answer: snap.answer || item.correctAnswer || '',
        disputed: Boolean(snap.disputed),
        altAnswers: Array.isArray(snap.altAnswers) ? [...snap.altAnswers] : [],
        analysis: snap.analysis || '',
        analysisImgs: Array.isArray(snap.analysisImgs) ? [...snap.analysisImgs] : [],
        materialId: assignedMaterialId,
        sourcePaperId: item.paperId,
        sourcePaperTitle: item.paperTitle,
        sourceShortTitle: item.sourceShortTitle || snap.sourceShortTitle || '',
        year: item.year ?? snap.year ?? null,
        examType: item.examType || snap.examType || '',
        sourceQid: item.qid,
        _wrongBookId: item.id,
        _material: snap.material ? deepClone(snap.material) : null,
      });
    }

    const sections = Array.from(sectionsMap.values()).map(({ _count, ...sec }) => ({
      ...sec,
      count: _count,
      recommendedMinutes: Math.max(2, Math.ceil(_count * 1.1)),
    }));

    const totalMinutes = sections.reduce((sum, s) => sum + s.recommendedMinutes, 0);

    return {
      id: options.id || generateId('wrongbook'),
      title:
        options.title ||
        (shouldShuffle ? `错题乱序重刷（${questions.length}题）` : `错题重刷专项（${questions.length}题）`),
      subject: 'xingce',
      isVirtual: true,
      mode: 'wrongbook',
      orderMode: shouldShuffle ? 'shuffle' : 'sequential',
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
    const next = mergeSettings(partial, current);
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
    // 同步目录为本机路径，不随备份导出
    delete exportedSettings.sync;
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

    // preferNewer：自动同步恢复场景下，若本地记录更新则保留本地，避免陈旧文件覆盖新数据
    const preferNewer = options.preferNewer === true && mode === 'merge';
    const localHadData = preferNewer ? await hasAnyUserData() : true;
    const recordStamp = (r) =>
      Math.max(
        Number(r?.updatedAt) || 0,
        Number(r?.lastWrongAt) || 0,
        Number(r?.lastCorrectAt) || 0,
        Number(r?.masteredAt) || 0,
        Number(r?.createdAt) || 0
      );
    const shouldSkipIncoming = async (storeName, key, incoming) => {
      if (!preferNewer) return false;
      const local = await runOp((d) => d.get(storeName, key));
      return Boolean(local) && recordStamp(local) > recordStamp(incoming);
    };
    let skippedCount = 0;

    if (mode === 'replace') {
      await resetAllData();
    }

    let paperCount = 0;
    if (Array.isArray(customPapers)) {
      for (const p of customPapers) {
        if (p && p.id) {
          if (await shouldSkipIncoming('customPapers', String(p.id), p)) {
            skippedCount++;
            continue;
          }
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
          if (await shouldSkipIncoming('attempts', String(a.id), a)) {
            skippedCount++;
            continue;
          }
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
          if (await shouldSkipIncoming('wrongBook', String(w.id), w)) {
            skippedCount++;
            continue;
          }
          await runOp((d) => d.put('wrongBook', String(w.id), w));
          wrongCount++;
        }
      }
    } else {
      warnings.push('备份中 wrongBook 不是数组，已跳过');
    }

    let settingsImported = false;
    if (settings && typeof settings === 'object' && !(preferNewer && localHadData)) {
      const merged = mergeSettings(settings);
      // 同步路径属于本机环境，导入备份时始终保留本地现有同步设置
      merged.sync = { ...existingSettings.sync };
      // 合并模式下若备份已脱敏空密钥，保留本地已有密钥以免误清空
      if (mode === 'merge' && !merged.byok.apiKey && existingSettings.byok.apiKey) {
        merged.byok.apiKey = existingSettings.byok.apiKey;
      }
      await runOp((d) => d.put('settings', 'app_settings', merged));
      settingsImported = true;
    }

    return {
      ok: true,
      mode,
      counts: {
        customPapers: paperCount,
        attempts: attemptCount,
        wrongBook: wrongCount,
      },
      skipped: skippedCount,
      settingsImported,
      warnings,
    };
  }

  /** 导入备份：silentSync 为 true 时（如启动从本地文件合并）不触发数据变更广播，避免回写循环 */
  async function importAllBackupNotifying(jsonInput, options = {}) {
    const result = await importAllBackup(jsonInput, options);
    if (options?.silentSync !== true) emitDataChange('importAllBackup');
    return result;
  }

  return {
    get backend() {
      return driver.backend;
    },
    get fallbackReason() {
      return fallbackReason;
    },
    onDataChange(fn) {
      if (typeof fn !== 'function') return () => {};
      dataChangeListeners.add(fn);
      return () => dataChangeListeners.delete(fn);
    },
    onStatusChange(fn) {
      if (typeof fn !== 'function') return () => {};
      statusChangeListeners.add(fn);
      return () => statusChangeListeners.delete(fn);
    },
    hasAnyUserData,
    listCustomPapers,
    getCustomPaper,
    saveCustomPaper: notifying('saveCustomPaper', saveCustomPaper),
    deleteCustomPaper: notifying('deleteCustomPaper', deleteCustomPaper),
    listAttempts,
    getAttempt,
    getLatestDraft,
    saveAttempt: notifying('saveAttempt', saveAttempt),
    deleteAttempt: notifying('deleteAttempt', deleteAttempt),
    submitAttempt: notifying('submitAttempt', submitAttempt),
    getAttemptedQuestionUids,
    getQuestionPracticeStats,
    syncWrongBookFromAttempt: notifying('syncWrongBookFromAttempt', syncWrongBookFromAttempt),
    listWrongQuestions,
    markWrongMastered: notifying('markWrongMastered', markWrongMastered),
    removeWrongQuestion: notifying('removeWrongQuestion', removeWrongQuestion),
    buildWrongBookPaper,
    getSettings,
    saveSettings: notifying('saveSettings', saveSettings),
    clearByokKey: notifying('clearByokKey', clearByokKey),
    resetAllData: notifying('resetAllData', resetAllData),
    exportAllBackup,
    importAllBackup: importAllBackupNotifying,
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
export const getAttemptedQuestionUids = (...args) => storage.getAttemptedQuestionUids(...args);
export const getQuestionPracticeStats = (...args) => storage.getQuestionPracticeStats(...args);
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
