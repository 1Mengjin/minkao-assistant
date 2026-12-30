/**
 * 省考刷题平台 - 本地文件自动落盘同步引擎
 * - Windows 桌面端（Tauri 2）：自动将全量存档镜像写入本地 minkao_backup.json（默认应用数据目录，可自选文件夹/网盘目录）
 * - 浏览器端（Chrome / Edge，File System Access API）：绑定一个本地 .json 文件，授权后自动写回
 * - 两端共用同一份全量备份 JSON 格式（与「设置 → 导出全量 JSON 备份」完全一致）
 * - 全部外部能力（Tauri invoke / 对话框 / 文件选择器 / 句柄存储）均可注入，便于 Node 单元测试
 */

export const BACKUP_FILE_NAME = 'minkao_backup.json';
export const DESKTOP_SYNC_DIR_KEY = 'minkao_desktop_sync_dir';
export const WEB_HANDLE_DB_NAME = 'fj_exam_file_handles_db';
export const WEB_HANDLE_STORE = 'handles';
export const WEB_HANDLE_KEY = 'primary_backup_file';

// ==================== 环境检测 ====================

export function isTauriDesktop() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.__TAURI_INTERNALS__ || window.location?.hostname === 'tauri.localhost');
}

function isCapacitorNative() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

export function isWebFileSyncSupported() {
  if (typeof window === 'undefined') return false;
  if (isTauriDesktop() || isCapacitorNative()) return false;
  return typeof window.showSaveFilePicker === 'function' && typeof window.showOpenFilePicker === 'function';
}

export function detectSyncMode() {
  if (isTauriDesktop()) return 'tauri';
  if (isWebFileSyncSupported()) return 'web-fsa';
  return 'unsupported';
}

// ==================== 桌面端自选目录的 localStorage 镜像 ====================

export function getSavedDesktopSyncDir() {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage.getItem(DESKTOP_SYNC_DIR_KEY) || ''
      : '';
  } catch {
    return '';
  }
}

export function setSavedDesktopSyncDir(dir) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return;
    const val = String(dir || '').trim();
    if (val) globalThis.localStorage.setItem(DESKTOP_SYNC_DIR_KEY, val);
    else globalThis.localStorage.removeItem(DESKTOP_SYNC_DIR_KEY);
  } catch {
    // 忽略隐私模式或受限存储环境错误
  }
}

// ==================== Tauri 默认适配 ====================

async function defaultTauriInvoke(cmd, args) {
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke(cmd, args);
}

async function defaultTauriOpenDialog(options) {
  const mod = await import('@tauri-apps/plugin-dialog');
  return mod.open(options);
}

// ==================== 浏览器 File System Access 句柄存储 ====================

/**
 * 在独立 IndexedDB 中持久化文件句柄（不影响主业务库 schema）；不可用时退化为内存保存
 */
export function createWebHandleStore() {
  let memoryHandle = null;

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof globalThis.indexedDB === 'undefined' || globalThis.indexedDB === null) {
        reject(new Error('IndexedDB 不可用'));
        return;
      }
      const req = globalThis.indexedDB.open(WEB_HANDLE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WEB_HANDLE_STORE)) {
          db.createObjectStore(WEB_HANDLE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('打开句柄库失败'));
    });
  }

  async function run(mode, runner) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(WEB_HANDLE_STORE, mode);
        const req = runner(tx.objectStore(WEB_HANDLE_STORE));
        let result;
        req.onsuccess = () => {
          result = req.result;
        };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || new Error('句柄库事务失败'));
        tx.onabort = () => reject(tx.error || new Error('句柄库事务中止'));
      });
    } finally {
      db.close();
    }
  }

  return {
    async load() {
      try {
        const handle = await run('readonly', (store) => store.get(WEB_HANDLE_KEY));
        return handle || memoryHandle;
      } catch {
        return memoryHandle;
      }
    },
    async save(handle) {
      memoryHandle = handle;
      try {
        await run('readwrite', (store) => store.put(handle, WEB_HANDLE_KEY));
      } catch {
        // 无法持久化句柄时仍保留本次会话内存句柄
      }
    },
    async clear() {
      memoryHandle = null;
      try {
        await run('readwrite', (store) => store.delete(WEB_HANDLE_KEY));
      } catch {
        // 忽略
      }
    },
  };
}

export async function queryWebHandlePermission(handle, { request = false } = {}) {
  if (!handle) return 'denied';
  try {
    const opts = { mode: 'readwrite' };
    let perm = typeof handle.queryPermission === 'function' ? await handle.queryPermission(opts) : 'granted';
    if (perm !== 'granted' && request && typeof handle.requestPermission === 'function') {
      perm = await handle.requestPermission(opts);
    }
    return perm === 'granted' || perm === 'prompt' ? perm : 'denied';
  } catch {
    return 'denied';
  }
}

export async function readWebFileHandleText(handle) {
  const file = await handle.getFile();
  return file.text();
}

export async function writeWebFileHandleText(handle, content) {
  const writable = await handle.createWritable();
  try {
    await writable.write(content);
  } finally {
    await writable.close();
  }
}

const WEB_PICKER_TYPES = [
  {
    description: '省考小助手备份文件',
    accept: { 'application/json': ['.json'] },
  },
];

async function defaultWebPickSave() {
  return window.showSaveFilePicker({
    suggestedName: BACKUP_FILE_NAME,
    types: WEB_PICKER_TYPES,
  });
}

async function defaultWebPickOpen() {
  const handles = await window.showOpenFilePicker({
    multiple: false,
    types: WEB_PICKER_TYPES,
  });
  return handles?.[0] || null;
}

function isUserCancel(err) {
  return err?.name === 'AbortError';
}

function totalImported(res) {
  const c = res?.counts || {};
  return (c.customPapers || 0) + (c.attempts || 0) + (c.wrongBook || 0);
}

// ==================== 统一同步控制器 ====================

/**
 * @param {object} deps
 * @param {object} deps.storage createStorage() 实例（需含 onDataChange / exportAllBackup / importAllBackup / hasAnyUserData / getSettings / saveSettings）
 */
export function createLocalFileSync(deps = {}) {
  const storage = deps.storage;
  if (!storage) throw new Error('createLocalFileSync 需要传入 storage');

  const debounceMs = Number.isFinite(deps.debounceMs) ? deps.debounceMs : 800;
  const mode = deps.runtime || detectSyncMode();
  const tauriInvoke = deps.tauriInvoke || defaultTauriInvoke;
  const tauriOpenDialog = deps.tauriOpenDialog || defaultTauriOpenDialog;
  const webPickSave = deps.webPickSave || defaultWebPickSave;
  const webPickOpen = deps.webPickOpen || defaultWebPickOpen;
  const handleStore = deps.handleStore || createWebHandleStore();
  const loadHandle = deps.loadHandle || (() => handleStore.load());
  const saveHandle = deps.saveHandle || ((h) => handleStore.save(h));
  const clearHandle = deps.clearHandle || (() => handleStore.clear());

  let state = {
    mode,
    supported: mode !== 'unsupported',
    status: mode === 'unsupported' ? 'disabled' : 'idle',
    autoSyncEnabled: mode === 'tauri',
    includeApiKey: false,
    fileName: mode === 'tauri' ? BACKUP_FILE_NAME : '',
    filePath: '',
    activeDir: '',
    defaultDir: '',
    isCustomDir: false,
    lastSyncedAt: null,
    lastRestoredAt: null,
    lastError: '',
  };

  const listeners = new Set();
  let customDir = '';
  let webHandle = null;
  let debounceTimer = null;
  let unsubscribeData = null;
  let queue = Promise.resolve();
  let initialized = false;

  function setState(patch) {
    state = { ...state, ...patch };
    for (const fn of Array.from(listeners)) {
      try {
        fn(state);
      } catch {
        // 监听器异常不影响同步主流程
      }
    }
  }

  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  function isActive() {
    if (mode === 'tauri') return state.autoSyncEnabled;
    if (mode === 'web-fsa') return Boolean(webHandle) && state.status !== 'needs_permission';
    return false;
  }

  function applyDesktopInfo(info) {
    if (!info) return;
    setState({
      filePath: info.filePath || state.filePath,
      activeDir: info.activeDir || state.activeDir,
      defaultDir: info.defaultDir || state.defaultDir,
      isCustomDir: Boolean(customDir),
      fileName: BACKUP_FILE_NAME,
    });
  }

  async function readSettingsSync() {
    const settings = await storage.getSettings();
    return settings?.sync || {};
  }

  async function exportContent() {
    const sync = await readSettingsSync();
    const includeApiKey = sync.includeApiKeyInSync === true;
    const backup = await storage.exportAllBackup({ includeApiKey });
    return JSON.stringify(backup, null, 2);
  }

  /** 读取并合并本地文件到 IndexedDB（静默，不触发回写广播） */
  async function importText(text, { preferNewer = true } = {}) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'invalid_json' };
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.data) {
      return { ok: false, reason: 'invalid_format' };
    }
    const res = await storage.importAllBackup(parsed, { mode: 'merge', silentSync: true, preferNewer });
    if (totalImported(res) > 0 || res?.settingsImported) {
      setState({ lastRestoredAt: Date.now() });
    }
    return { ok: true, result: res };
  }

  async function readDesktopText() {
    return tauriInvoke('read_local_sync_file', { customDir: customDir || null });
  }

  async function restoreFromDesktopFile(opts) {
    const text = await readDesktopText();
    if (!text) return { ok: false, reason: 'no_file' };
    return importText(text, opts);
  }

  async function restoreFromWebHandle(opts) {
    const text = await readWebFileHandleText(webHandle);
    if (!text || !text.trim()) return { ok: false, reason: 'empty_file' };
    return importText(text, opts);
  }

  async function doSync() {
    try {
      if (mode === 'tauri') {
        const content = await exportContent();
        const info = await tauriInvoke('write_local_sync_file', { customDir: customDir || null, content });
        applyDesktopInfo(info);
        setState({ status: 'synced', lastSyncedAt: Date.now(), lastError: '' });
        return { ok: true };
      }
      if (mode === 'web-fsa') {
        if (!webHandle) return { ok: false, reason: 'not_bound' };
        const perm = await queryWebHandlePermission(webHandle, { request: false });
        if (perm !== 'granted') {
          setState({ status: 'needs_permission', lastError: '' });
          return { ok: false, reason: 'needs_permission' };
        }
        const content = await exportContent();
        await writeWebFileHandleText(webHandle, content);
        setState({ status: 'synced', lastSyncedAt: Date.now(), lastError: '' });
        return { ok: true };
      }
      return { ok: false, reason: 'unsupported' };
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
  }

  function syncNow() {
    if (mode === 'unsupported') return Promise.resolve({ ok: false, reason: 'unsupported' });
    if (mode === 'web-fsa' && !webHandle) return Promise.resolve({ ok: false, reason: 'not_bound' });
    setState({ status: 'syncing' });
    return enqueue(doSync);
  }

  function scheduleAutoSync() {
    if (!isActive()) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (isActive()) syncNow();
    }, debounceMs);
  }

  function attachDataListener() {
    if (unsubscribeData || typeof storage.onDataChange !== 'function') return;
    unsubscribeData = storage.onDataChange(() => scheduleAutoSync());
  }

  // ---------- 初始化 ----------

  async function initTauri() {
    const sync = await readSettingsSync();
    const savedDir = String(sync.desktopDir || '').trim();
    const mirroredDir = getSavedDesktopSyncDir();
    customDir = savedDir || mirroredDir;
    if (customDir && !savedDir) {
      await storage.saveSettings({ sync: { desktopDir: customDir } });
    }
    if (customDir) setSavedDesktopSyncDir(customDir);

    const autoSync = sync.desktopAutoSync !== false;
    setState({
      autoSyncEnabled: autoSync,
      includeApiKey: sync.includeApiKeyInSync === true,
      status: autoSync ? 'idle' : 'disabled',
    });

    try {
      const info = await tauriInvoke('get_local_sync_info', { customDir: customDir || null });
      applyDesktopInfo(info);
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return;
    }

    attachDataListener();
    if (!autoSync) return;

    try {
      const restored = await restoreFromDesktopFile({ preferNewer: true });
      if (restored.ok || (await storage.hasAnyUserData())) {
        await syncNow();
      } else {
        setState({ status: 'idle' });
      }
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
    }
  }

  async function initWeb() {
    const sync = await readSettingsSync();
    setState({ includeApiKey: sync.includeApiKeyInSync === true });
    attachDataListener();

    webHandle = await loadHandle();
    if (!webHandle) {
      setState({ status: 'idle', fileName: '' });
      return;
    }
    setState({ fileName: webHandle.name || BACKUP_FILE_NAME, filePath: webHandle.name || '' });

    const perm = await queryWebHandlePermission(webHandle, { request: false });
    if (perm !== 'granted') {
      setState({ status: 'needs_permission' });
      return;
    }
    try {
      await restoreFromWebHandle({ preferNewer: true });
      await syncNow();
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
    }
  }

  async function init() {
    if (initialized) return state;
    initialized = true;
    if (mode === 'tauri') await initTauri();
    else if (mode === 'web-fsa') await initWeb();
    return state;
  }

  // ---------- 桌面端操作 ----------

  async function chooseDesktopDirectory() {
    if (mode !== 'tauri') return { ok: false, reason: 'unsupported' };
    let picked;
    try {
      picked = await tauriOpenDialog({ directory: true, multiple: false, title: '选择存档同步文件夹' });
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
    const dir = Array.isArray(picked) ? picked[0] : picked;
    if (!dir) return { ok: false, cancelled: true };

    customDir = String(dir).trim();
    setSavedDesktopSyncDir(customDir);
    await storage.saveSettings({ sync: { desktopDir: customDir } });
    try {
      const info = await tauriInvoke('get_local_sync_info', { customDir });
      applyDesktopInfo(info);
      await restoreFromDesktopFile({ preferNewer: true });
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
    const res = await syncNow();
    return { ok: res.ok, dir: customDir };
  }

  async function resetDesktopDirectory() {
    if (mode !== 'tauri') return { ok: false, reason: 'unsupported' };
    customDir = '';
    setSavedDesktopSyncDir('');
    await storage.saveSettings({ sync: { desktopDir: '' } });
    try {
      const info = await tauriInvoke('get_local_sync_info', { customDir: null });
      applyDesktopInfo(info);
      await restoreFromDesktopFile({ preferNewer: true });
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
    return syncNow();
  }

  async function setDesktopAutoSync(enabled) {
    if (mode !== 'tauri') return { ok: false, reason: 'unsupported' };
    const on = Boolean(enabled);
    await storage.saveSettings({ sync: { desktopAutoSync: on } });
    setState({ autoSyncEnabled: on, status: on ? 'idle' : 'disabled' });
    if (on) return syncNow();
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    return { ok: true };
  }

  async function setIncludeApiKeyInSync(enabled) {
    const on = Boolean(enabled);
    await storage.saveSettings({ sync: { includeApiKeyInSync: on } });
    setState({ includeApiKey: on });
    if (isActive()) return syncNow();
    return { ok: true };
  }

  async function openDesktopDirectory() {
    if (mode !== 'tauri') return { ok: false, reason: 'unsupported' };
    try {
      await tauriInvoke('open_local_sync_dir', { customDir: customDir || null });
      return { ok: true };
    } catch (err) {
      setState({ lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
  }

  // ---------- 通用：从文件合并恢复 ----------

  async function pullFromLocalFile() {
    try {
      if (mode === 'tauri') {
        const res = await restoreFromDesktopFile({ preferNewer: false });
        return res;
      }
      if (mode === 'web-fsa') {
        if (!webHandle) return { ok: false, reason: 'not_bound' };
        const perm = await queryWebHandlePermission(webHandle, { request: true });
        if (perm !== 'granted') {
          setState({ status: 'needs_permission' });
          return { ok: false, reason: 'needs_permission' };
        }
        return await restoreFromWebHandle({ preferNewer: false });
      }
      return { ok: false, reason: 'unsupported' };
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
  }

  // ---------- 浏览器端操作 ----------

  async function bindHandle(handle, { restore }) {
    const perm = await queryWebHandlePermission(handle, { request: true });
    if (perm !== 'granted') {
      setState({ status: 'needs_permission' });
      return { ok: false, reason: 'permission_denied' };
    }
    webHandle = handle;
    await saveHandle(handle);
    setState({ fileName: handle.name || BACKUP_FILE_NAME, filePath: handle.name || '', status: 'idle', lastError: '' });
    if (restore) {
      try {
        await restoreFromWebHandle({ preferNewer: true });
      } catch (err) {
        setState({ status: 'error', lastError: err?.message || String(err) });
        return { ok: false, reason: 'error', message: err?.message || String(err) };
      }
    }
    return syncNow();
  }

  async function bindWebNewFile() {
    if (mode !== 'web-fsa') return { ok: false, reason: 'unsupported' };
    try {
      const handle = await webPickSave();
      if (!handle) return { ok: false, cancelled: true };
      return await bindHandle(handle, { restore: false });
    } catch (err) {
      if (isUserCancel(err)) return { ok: false, cancelled: true };
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
  }

  async function bindWebExistingFile() {
    if (mode !== 'web-fsa') return { ok: false, reason: 'unsupported' };
    try {
      const handle = await webPickOpen();
      if (!handle) return { ok: false, cancelled: true };
      return await bindHandle(handle, { restore: true });
    } catch (err) {
      if (isUserCancel(err)) return { ok: false, cancelled: true };
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
  }

  async function reconnectWebHandle() {
    if (mode !== 'web-fsa') return { ok: false, reason: 'unsupported' };
    if (!webHandle) webHandle = await loadHandle();
    if (!webHandle) return { ok: false, reason: 'not_bound' };
    const perm = await queryWebHandlePermission(webHandle, { request: true });
    if (perm !== 'granted') {
      setState({ status: 'needs_permission', lastError: '未获得文件写入授权' });
      return { ok: false, reason: 'permission_denied' };
    }
    setState({ status: 'idle', lastError: '' });
    try {
      await restoreFromWebHandle({ preferNewer: true });
    } catch (err) {
      setState({ status: 'error', lastError: err?.message || String(err) });
      return { ok: false, reason: 'error', message: err?.message || String(err) };
    }
    return syncNow();
  }

  async function unbindWebFile() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    webHandle = null;
    await clearHandle();
    setState({ status: 'idle', fileName: '', filePath: '', lastSyncedAt: null, lastError: '' });
    return { ok: true };
  }

  function dispose() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (unsubscribeData) {
      unsubscribeData();
      unsubscribeData = null;
    }
    listeners.clear();
  }

  return {
    getState: () => state,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    init,
    syncNow,
    pullFromLocalFile,
    chooseDesktopDirectory,
    resetDesktopDirectory,
    setDesktopAutoSync,
    setIncludeApiKeyInSync,
    openDesktopDirectory,
    bindWebNewFile,
    bindWebExistingFile,
    reconnectWebHandle,
    unbindWebFile,
    dispose,
  };
}
