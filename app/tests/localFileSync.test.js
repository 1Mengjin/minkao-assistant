import test from 'node:test';
import assert from 'node:assert/strict';

import { createStorage } from '../src/core/storage.js';
import { BACKUP_FILE_NAME, createLocalFileSync } from '../src/core/localFileSync.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(cond, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cond()) return true;
    await sleep(10);
  }
  return false;
}

function makePaper(id = 'paper-sync-1') {
  return {
    id,
    title: '同步测试卷',
    subject: 'xingce',
    durationMinutes: 120,
    totalScore: 100,
    sections: [{ id: 'sec3', name: '言语理解', start: 1, end: 1, weight: 1, recommendedMinutes: 2 }],
    questions: [{ id: 1, sectionId: 'sec3', stem: '题', options: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' }],
  };
}

/** 模拟 Tauri 后端：按目录保存 minkao_backup.json 内容 */
function makeFakeTauri({ pickedDir = null } = {}) {
  const files = new Map();
  const writes = [];
  const opened = [];
  const DEFAULT_DIR = '/app/default';

  const infoOf = (customDir) => {
    const activeDir = (customDir || '').trim() || DEFAULT_DIR;
    const exists = files.has(activeDir);
    return {
      defaultDir: DEFAULT_DIR,
      activeDir,
      filePath: `${activeDir}/${BACKUP_FILE_NAME}`,
      exists,
      modifiedMs: exists ? Date.now() : null,
      sizeBytes: exists ? files.get(activeDir).length : null,
    };
  };

  return {
    files,
    writes,
    opened,
    DEFAULT_DIR,
    invoke: async (cmd, args = {}) => {
      const dir = (args.customDir || '').trim() || DEFAULT_DIR;
      if (cmd === 'get_local_sync_info') return infoOf(args.customDir);
      if (cmd === 'read_local_sync_file') return files.has(dir) ? files.get(dir) : null;
      if (cmd === 'write_local_sync_file') {
        files.set(dir, args.content);
        writes.push({ dir, content: args.content });
        return infoOf(args.customDir);
      }
      if (cmd === 'open_local_sync_dir') {
        opened.push(dir);
        return null;
      }
      throw new Error(`unknown command ${cmd}`);
    },
    openDialog: async () => pickedDir,
  };
}

function makeFakeHandle(name, { perm = 'granted', grantOnRequest = true, initial = '' } = {}) {
  const handle = {
    name,
    content: initial,
    perm,
    writes: 0,
    async queryPermission() {
      return handle.perm;
    },
    async requestPermission() {
      if (grantOnRequest) handle.perm = 'granted';
      return handle.perm;
    },
    async getFile() {
      return { text: async () => handle.content };
    },
    async createWritable() {
      let buffer = '';
      return {
        write: async (chunk) => {
          buffer = chunk;
        },
        close: async () => {
          handle.content = buffer;
          handle.writes += 1;
        },
      };
    },
  };
  return handle;
}

test('桌面端：空存档不写空文件，数据变更后防抖自动落盘且默认脱敏 API Key', async () => {
  const storage = createStorage({ forceMemory: true });
  const fake = makeFakeTauri();
  const sync = createLocalFileSync({
    storage,
    runtime: 'tauri',
    debounceMs: 10,
    tauriInvoke: fake.invoke,
    tauriOpenDialog: fake.openDialog,
  });

  await sync.init();
  assert.equal(sync.getState().mode, 'tauri');
  assert.equal(sync.getState().filePath, `${fake.DEFAULT_DIR}/${BACKUP_FILE_NAME}`);
  assert.equal(fake.writes.length, 0, '没有任何用户数据时不应写出空存档');

  await storage.saveSettings({ byok: { apiKey: 'sk-secret-xyz' } });
  await storage.saveCustomPaper(makePaper());
  assert.ok(await waitFor(() => fake.writes.length > 0), '数据变更后应自动落盘');
  await waitFor(() => sync.getState().status === 'synced');

  const written = JSON.parse(fake.files.get(fake.DEFAULT_DIR));
  assert.equal(written.data.customPapers.length, 1);
  assert.equal(written.data.settings.byok.apiKey, '', '默认应脱敏 API Key');
  assert.equal(written.data.settings.sync, undefined, '同步目录设置不应写入备份');
  assert.equal(sync.getState().status, 'synced');
  assert.ok(sync.getState().lastSyncedAt);

  sync.dispose();
});

test('桌面端：启动时从本地文件合并恢复，且恢复过程不触发回写循环', async () => {
  const seed = createStorage({ forceMemory: true });
  await seed.saveAttempt({ id: 'att-1', paperId: 'p1', subject: 'xingce', status: 'submitted', answers: { 1: 'A' } });
  const backup = JSON.stringify(await seed.exportAllBackup());

  const storage = createStorage({ forceMemory: true });
  const fake = makeFakeTauri();
  fake.files.set(fake.DEFAULT_DIR, backup);

  let dataChanges = 0;
  storage.onDataChange(() => {
    dataChanges += 1;
  });

  const sync = createLocalFileSync({
    storage,
    runtime: 'tauri',
    debounceMs: 10,
    tauriInvoke: fake.invoke,
    tauriOpenDialog: fake.openDialog,
  });
  await sync.init();

  assert.equal((await storage.listAttempts()).length, 1);
  assert.ok(sync.getState().lastRestoredAt, '应记录恢复时间以便界面刷新');
  assert.equal(dataChanges, 0, '静默恢复不应触发数据变更广播');
  assert.equal(fake.writes.length, 1, '恢复后仅回写一次合并结果');
  await sleep(60);
  assert.equal(fake.writes.length, 1, '不应出现回写循环');

  sync.dispose();
});

test('桌面端：包含 / 不包含 API Key 两种落盘模式', async () => {
  const storage = createStorage({ forceMemory: true });
  const fake = makeFakeTauri();
  const sync = createLocalFileSync({
    storage,
    runtime: 'tauri',
    debounceMs: 10,
    tauriInvoke: fake.invoke,
    tauriOpenDialog: fake.openDialog,
  });
  await sync.init();
  await storage.saveSettings({ byok: { apiKey: 'sk-keep-me' } });

  await sync.syncNow();
  assert.equal(JSON.parse(fake.files.get(fake.DEFAULT_DIR)).data.settings.byok.apiKey, '');

  await sync.setIncludeApiKeyInSync(true);
  assert.equal(sync.getState().includeApiKey, true);
  await waitFor(() => JSON.parse(fake.files.get(fake.DEFAULT_DIR)).data.settings.byok.apiKey === 'sk-keep-me');
  assert.equal(JSON.parse(fake.files.get(fake.DEFAULT_DIR)).data.settings.byok.apiKey, 'sk-keep-me');

  await sync.setIncludeApiKeyInSync(false);
  await waitFor(() => JSON.parse(fake.files.get(fake.DEFAULT_DIR)).data.settings.byok.apiKey === '');
  assert.equal(JSON.parse(fake.files.get(fake.DEFAULT_DIR)).data.settings.byok.apiKey, '');

  sync.dispose();
});

test('桌面端：切换自定义目录先合并新目录已有存档再落盘，并可恢复默认目录', async () => {
  const seed = createStorage({ forceMemory: true });
  await seed.saveAttempt({ id: 'att-cloud', paperId: 'p-cloud', subject: 'xingce', status: 'submitted', answers: { 1: 'B' } });
  const cloudBackup = JSON.stringify(await seed.exportAllBackup());

  const storage = createStorage({ forceMemory: true });
  await storage.saveCustomPaper(makePaper('paper-local'));
  const fake = makeFakeTauri({ pickedDir: '/cloud/netdisk' });
  fake.files.set('/cloud/netdisk', cloudBackup);

  const sync = createLocalFileSync({
    storage,
    runtime: 'tauri',
    debounceMs: 10,
    tauriInvoke: fake.invoke,
    tauriOpenDialog: fake.openDialog,
  });
  await sync.init();
  assert.equal(sync.getState().isCustomDir, false);

  const res = await sync.chooseDesktopDirectory();
  assert.equal(res.ok, true);
  assert.equal(sync.getState().isCustomDir, true);
  assert.equal(sync.getState().activeDir, '/cloud/netdisk');
  assert.equal((await storage.getSettings()).sync.desktopDir, '/cloud/netdisk');

  // 云端目录已有存档应先被合并进本地，再把合并结果落盘到该目录
  assert.equal((await storage.listAttempts()).length, 1);
  const merged = JSON.parse(fake.files.get('/cloud/netdisk'));
  assert.equal(merged.data.attempts.length, 1);
  assert.equal(merged.data.customPapers.length, 1);

  const back = await sync.resetDesktopDirectory();
  assert.equal(back.ok, true);
  assert.equal(sync.getState().isCustomDir, false);
  assert.equal(sync.getState().activeDir, fake.DEFAULT_DIR);
  assert.equal((await storage.getSettings()).sync.desktopDir, '');

  await sync.openDesktopDirectory();
  assert.equal(fake.opened.length, 1);

  sync.dispose();
});

test('桌面端：关闭自动落盘后数据变更不再写文件', async () => {
  const storage = createStorage({ forceMemory: true });
  const fake = makeFakeTauri();
  const sync = createLocalFileSync({
    storage,
    runtime: 'tauri',
    debounceMs: 10,
    tauriInvoke: fake.invoke,
    tauriOpenDialog: fake.openDialog,
  });
  await sync.init();
  await sync.setDesktopAutoSync(false);
  assert.equal(sync.getState().status, 'disabled');

  await storage.saveCustomPaper(makePaper());
  await sleep(80);
  assert.equal(fake.writes.length, 0);

  sync.dispose();
});

test('浏览器端：绑定新文件立即写入、变更自动写回，解除绑定后停止写入', async () => {
  const storage = createStorage({ forceMemory: true });
  await storage.saveCustomPaper(makePaper());
  const handle = makeFakeHandle('minkao_backup.json');
  let saved = null;

  const sync = createLocalFileSync({
    storage,
    runtime: 'web-fsa',
    debounceMs: 10,
    webPickSave: async () => handle,
    loadHandle: async () => saved,
    saveHandle: async (h) => {
      saved = h;
    },
    clearHandle: async () => {
      saved = null;
    },
  });
  await sync.init();
  assert.equal(sync.getState().fileName, '');

  const res = await sync.bindWebNewFile();
  assert.equal(res.ok, true);
  assert.equal(sync.getState().fileName, 'minkao_backup.json');
  assert.equal(JSON.parse(handle.content).data.customPapers.length, 1);

  const writesBefore = handle.writes;
  await storage.saveCustomPaper(makePaper('paper-sync-2'));
  assert.ok(await waitFor(() => handle.writes > writesBefore));
  assert.equal(JSON.parse(handle.content).data.customPapers.length, 2);

  await sync.unbindWebFile();
  assert.equal(saved, null);
  const writesAfterUnbind = handle.writes;
  await storage.saveCustomPaper(makePaper('paper-sync-3'));
  await sleep(80);
  assert.equal(handle.writes, writesAfterUnbind, '解除绑定后不应再写入');

  sync.dispose();
});

test('浏览器端：重启后句柄需重新授权时进入 needs_permission，一键恢复授权后合并并同步', async () => {
  const seed = createStorage({ forceMemory: true });
  await seed.saveAttempt({ id: 'att-web', paperId: 'p-web', subject: 'xingce', status: 'submitted', answers: { 1: 'C' } });
  const fileContent = JSON.stringify(await seed.exportAllBackup());

  const storage = createStorage({ forceMemory: true });
  const handle = makeFakeHandle('my_backup.json', { perm: 'prompt', initial: fileContent });

  const sync = createLocalFileSync({
    storage,
    runtime: 'web-fsa',
    debounceMs: 10,
    loadHandle: async () => handle,
    saveHandle: async () => {},
    clearHandle: async () => {},
  });
  await sync.init();
  assert.equal(sync.getState().status, 'needs_permission');
  assert.equal(sync.getState().fileName, 'my_backup.json');
  assert.equal(handle.writes, 0, '未授权时不应写文件');

  const res = await sync.reconnectWebHandle();
  assert.equal(res.ok, true);
  assert.equal(sync.getState().status, 'synced');
  assert.equal((await storage.listAttempts()).length, 1, '授权后应先合并文件内容');
  assert.ok(handle.writes >= 1);

  sync.dispose();
});

test('不支持的环境：同步控制器处于禁用状态且操作安全返回', async () => {
  const storage = createStorage({ forceMemory: true });
  const sync = createLocalFileSync({ storage, runtime: 'unsupported' });
  await sync.init();
  assert.equal(sync.getState().supported, false);
  assert.equal(sync.getState().status, 'disabled');
  assert.equal((await sync.syncNow()).ok, false);
  assert.equal((await sync.bindWebNewFile()).ok, false);
  sync.dispose();
});
