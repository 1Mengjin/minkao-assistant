import React, { useMemo, useRef, useState } from 'react';
import {
  CLOUDFLARE_WORKER_TEMPLATE,
  DEFAULT_MAX_TOKENS,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  PROVIDERS,
  getProviderPreset,
  isNativeRuntime,
  testConnection,
  validateByokConfig,
} from '../core/byok.js';
import {
  buildDownloadPageUrl,
  getAppRepo,
  getAppVersion,
  getClientRuntime,
  getClientRuntimeLabel,
} from '../core/updater.js';
import { Modal, SegmentedTabs, downloadTextFile } from '../components/UI.jsx';
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconRefresh,
  IconTrash,
  IconUpload,
} from '../components/Icons.jsx';

const FUJIAN_CITIES = ['全部', '省直', '福州', '厦门', '泉州', '漳州', '莆田', '龙岩', '三明', '南平', '宁德', '平潭'];

export function SettingsView({
  settings,
  storageBackend,
  storageStatus,
  localSync,
  localSyncState,
  appVersion,
  clientRuntime,
  updateState,
  onCheckUpdate,
  onUpdateSettings,
  onClearApiKey,
  onExportBackup,
  onImportBackup,
  onResetAllData,
  onNotify,
}) {
  const byok = settings?.byok || {};
  const ui = settings?.ui || {};
  const resolvedVersion = appVersion || getAppVersion();
  const resolvedRuntime = clientRuntime || getClientRuntime();
  const runtimeLabel = getClientRuntimeLabel(resolvedRuntime);
  const appRepo = useMemo(() => getAppRepo(), []);
  const onlineDownloadUrl = useMemo(() => buildDownloadPageUrl(appRepo), [appRepo]);
  const topDownloadHref = resolvedRuntime === 'web' ? './download.html' : onlineDownloadUrl;
  const releasesPageUrl = `https://github.com/${appRepo}/releases`;
  const updateResult = updateState?.result || null;
  const isCheckingUpdate = updateState?.status === 'checking';

  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState({ status: 'idle', latencyMs: 0, hint: '', errorType: null });
  const [showWorkerCode, setShowWorkerCode] = useState(false);
  const [includeKeyInExport, setIncludeKeyInExport] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const backupInputRef = useRef(null);

  const preset = useMemo(() => getProviderPreset(byok.providerId || 'deepseek'), [byok.providerId]);
  const validation = useMemo(() => validateByokConfig(byok), [byok]);
  const nativeClient = useMemo(() => isNativeRuntime(), []);

  const handleProviderChange = (providerId) => {
    const nextPreset = getProviderPreset(providerId);
    setTestState({ status: 'idle', latencyMs: 0, hint: '', errorType: null });
    onUpdateSettings({
      byok: {
        providerId,
        model: nextPreset.defaultModel,
        baseUrl: nextPreset.baseUrl,
        proxyUrl: '',
      },
    });
  };

  const handleByokField = (field, value) => {
    setTestState((prev) => (prev.status === 'idle' ? prev : { status: 'idle', latencyMs: 0, hint: '', errorType: null }));
    onUpdateSettings({ byok: { [field]: value } });
  };

  const handleTestConnection = async () => {
    if (testState.status === 'loading') return;
    setTestState({ status: 'loading', latencyMs: 0, hint: '', errorType: null });
    const res = await testConnection(byok);
    if (res.ok) {
      setTestState({
        status: 'success',
        latencyMs: res.latencyMs,
        hint: `已连通 ${res.model}（耗时 ${res.latencyMs}ms）`,
        errorType: null,
      });
      onNotify?.(`模型连接成功（${res.latencyMs}ms）`, 'success');
    } else {
      setTestState({
        status: 'error',
        latencyMs: res.latencyMs,
        hint: res.hint || '连接失败，请检查配置',
        errorType: res.errorType,
      });
    }
  };

  const handleExport = async () => {
    const backup = await onExportBackup({ includeApiKey: includeKeyInExport });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      `闽考小助手_数据备份_${stamp}.json`,
      JSON.stringify(backup, null, 2),
      'application/json;charset=utf-8'
    );
    onNotify?.(
      includeKeyInExport
        ? '已导出含密钥的完整备份，请妥善保管文件'
        : '已导出全量备份（API Key 已默认脱敏）',
      'success'
    );
  };

  const handleImportFile = async (file) => {
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const res = await onImportBackup(text, { mode: 'merge' });
      onNotify?.(
        `已恢复备份：自导卷 ${res.counts.customPapers} 份、作答 ${res.counts.attempts} 条、错题 ${res.counts.wrongBook} 条`,
        'success'
      );
    } catch (err) {
      onNotify?.(err?.message || '备份文件导入失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleCopyWorker = async () => {
    try {
      await navigator.clipboard.writeText(CLOUDFLARE_WORKER_TEMPLATE);
      onNotify?.('已复制 30 行 Cloudflare Worker 中转代码', 'success');
    } catch {
      onNotify?.('复制失败，请手动全选下方代码', 'error');
    }
  };

  const sync = localSyncState || {};
  const syncMode = sync.mode || 'unsupported';
  const [syncBusy, setSyncBusy] = useState(false);
  const SYNC_STATUS_LABELS = {
    idle: '待同步',
    syncing: '同步中…',
    synced: '已同步',
    needs_permission: '需重新授权',
    error: '同步异常',
    disabled: '未启用',
  };
  const SYNC_STATUS_BADGES = {
    idle: 'badge-neutral',
    syncing: 'badge-accent',
    synced: 'badge-success',
    needs_permission: 'badge-warn',
    error: 'badge-danger',
    disabled: 'badge-neutral',
  };
  const SYNC_FAIL_MESSAGES = {
    no_file: '未找到本地存档文件',
    not_bound: '尚未绑定本地文件',
    needs_permission: '需要先授权读写该文件',
    permission_denied: '未获得文件读写授权',
    invalid_json: '文件不是有效的 JSON',
    invalid_format: '文件不是闽考小助手备份格式',
    empty_file: '文件内容为空',
  };
  const formatSyncTime = (ts) =>
    ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '尚未同步';

  const runSyncAction = async (fn, okMsg) => {
    if (!localSync || syncBusy) return;
    setSyncBusy(true);
    try {
      const res = await fn();
      if (res?.cancelled) return;
      if (res && res.ok === false) {
        onNotify?.(res.message || SYNC_FAIL_MESSAGES[res.reason] || '操作未完成', 'error');
      } else if (okMsg) {
        onNotify?.(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
      }
    } catch (err) {
      onNotify?.(err?.message || '操作失败', 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const pullOkMessage = (res) => {
    const c = res?.result?.counts || {};
    return `已从文件合并恢复：自导卷 ${c.customPapers || 0} 份、作答 ${c.attempts || 0} 条、错题 ${c.wrongBook || 0} 条`;
  };

  const handleCopyUpdateLink = async (url) => {
    const target = url || onlineDownloadUrl;
    try {
      await navigator.clipboard.writeText(target);
      onNotify?.('已复制下载链接，可粘贴至浏览器下载', 'success');
    } catch {
      onNotify?.('复制失败，请手动打开下方 Releases 页面', 'error');
    }
  };

  const formatReleaseDate = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  };

  const formatAssetSize = (bytes) => {
    const n = Number(bytes);
    if (!n || !Number.isFinite(n)) return '';
    const mb = n / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
  };

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">设置与扩展能力</h1>
          <p className="page-subtitle">
            自带 API Key（BYOK）申论 AI 批改配置、阅读刷题偏好、本地数据备份与跨端打包说明
          </p>
        </div>
        <div className="row-wrap">
          <a
            href={topDownloadHref}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm"
          >
            <IconDownload size={14} />
            客户端下载页
          </a>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPackageModalOpen(true)}
          >
            EXE / APK 打包说明
          </button>
        </div>
      </div>

      {/* 1. BYOK AI 批改配置 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>BYOK 申论 AI 批改配置</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              纯本地直连或经由你的自建中转代理请求模型，平台不收集、不经手任何 API Key
            </p>
          </div>
          <span className={`badge ${nativeClient || preset.corsBrowserDirect ? 'badge-success' : 'badge-warn'}`}>
            {nativeClient
              ? '原生客户端 · 免 CORS 直连'
              : preset.corsBrowserDirect
                ? '支持纯浏览器直连'
                : 'Web端建议配代理/桌面版直连'}
          </span>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="byok-provider">模型服务商</label>
            <select
              id="byok-provider"
              className="select"
              value={byok.providerId || 'deepseek'}
              onChange={(e) => handleProviderChange(e.target.value)}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="field-hint">{preset.corsNote}</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-model">模型名称（Model）</label>
            <input
              id="byok-model"
              className="input"
              placeholder={preset.defaultModel || '例如：deepseek-chat'}
              value={byok.model || ''}
              onChange={(e) => handleByokField('model', e.target.value)}
            />
            {preset.models.length > 0 && (
              <div className="row-wrap" style={{ marginTop: 2 }}>
                {preset.models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip ${byok.model === m ? 'is-active' : ''}`}
                    style={{ height: 24, fontSize: 11.5 }}
                    onClick={() => handleByokField('model', m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <div className="field-label">
              <label htmlFor="byok-apikey">
                API Key {preset.apiKeyRequired ? '' : '（当前服务商可选）'}
              </label>
              {byok.apiKey && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ height: 22, padding: '0 6px', color: 'var(--color-danger)' }}
                  onClick={() => {
                    onClearApiKey();
                    setTestState({ status: 'idle', latencyMs: 0, hint: '', errorType: null });
                  }}
                >
                  <IconTrash size={12} />
                  一键清除密钥
                </button>
              )}
            </div>
            <div className="input-with-action">
              <input
                id="byok-apikey"
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                className={`input ${
                  validation.errors.some((e) => e.includes('API Key')) ? 'is-error' : ''
                }`}
                placeholder={preset.apiKeyRequired ? '粘贴你的 API Key（如 sk-...）' : '本地 Ollama 可留空'}
                value={byok.apiKey || ''}
                onChange={(e) => handleByokField('apiKey', e.target.value)}
              />
              <button
                type="button"
                className="input-action-btn"
                aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? <IconEyeOff size={15} /> : <IconEye size={15} />}
              </button>
            </div>
            <span className="field-hint">
              密钥仅保存在当前浏览器本地存储，请勿在公共电脑留存，导出备份时默认自动脱敏。
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-baseurl">
              自定义接口 / 代理地址（Base URL）
            </label>
            <input
              id="byok-baseurl"
              className={`input ${
                validation.errors.some((e) => e.includes('接口地址')) ? 'is-error' : ''
              }`}
              placeholder={preset.baseUrl || 'https://your-worker.workers.dev/proxy/https://api.deepseek.com/v1'}
              value={byok.proxyUrl || byok.baseUrl || ''}
              onChange={(e) => {
                onUpdateSettings({ byok: { baseUrl: e.target.value, proxyUrl: '' } });
              }}
            />
            <span className="field-hint">
              若遇浏览器 CORS 拦截，可填入自建 Cloudflare Worker 或 One-API 地址。
            </span>
          </div>
        </div>

        <div className="field" style={{ maxWidth: 360 }}>
          <label className="field-label" htmlFor="byok-max-tokens">
            最大输出 Token（maxTokens）
          </label>
          <input
            id="byok-max-tokens"
            type="number"
            min={MIN_MAX_TOKENS}
            max={MAX_MAX_TOKENS}
            step={512}
            className={`input tabular ${
              validation.errors.some((e) => e.includes('maxTokens')) ? 'is-error' : ''
            }`}
            placeholder={String(DEFAULT_MAX_TOKENS)}
            value={byok.maxTokens ?? DEFAULT_MAX_TOKENS}
            onChange={(e) => {
              const raw = e.target.value;
              handleByokField('maxTokens', raw === '' ? '' : Number(raw));
            }}
          />
          <span className="field-hint">
            默认 {DEFAULT_MAX_TOKENS}。deepseek-flash / R1 等推理模型的思考过程计入此额度，若提示截断或正文为空可调大至 32768。
          </span>
        </div>

        {/* 实时校验错误或提示 */}
        {validation.errors.length > 0 && (
          <div style={{ fontSize: 12.5, color: 'var(--color-danger)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <IconAlert size={14} />
            <span>{validation.errors[0]}</span>
          </div>
        )}

        {/* 测试连接按钮内态切换 + Worker 代码展开 */}
        <div className="row-between" style={{ flexWrap: 'wrap', paddingTop: 4 }}>
          <div className="row-wrap">
            <button
              type="button"
              className={`btn ${
                testState.status === 'success'
                  ? 'btn-success-soft'
                  : testState.status === 'error'
                    ? 'btn-danger'
                    : 'btn-primary'
              }`}
              style={{ minWidth: 156 }}
              disabled={!validation.valid || testState.status === 'loading'}
              aria-busy={testState.status === 'loading'}
              onClick={handleTestConnection}
            >
              {testState.status === 'loading' && (
                <>
                  <span className="spinner" />
                  正在检测…
                </>
              )}
              {testState.status === 'success' && (
                <>
                  <IconCheck size={15} />
                  连接成功 {testState.latencyMs}ms
                </>
              )}
              {testState.status === 'error' && (
                <>
                  <IconAlert size={15} />
                  测试失败 · 重试
                </>
              )}
              {testState.status === 'idle' && '测试连接'}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowWorkerCode((v) => !v)}
            >
              {showWorkerCode ? '收起 CORS 代理模板' : '查看 30 行 Cloudflare Worker 代理代码'}
            </button>
          </div>
        </div>

        {testState.status === 'error' && testState.hint && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--color-danger-soft)',
              border: '1px solid var(--color-danger-border)',
              color: 'var(--color-danger)',
              fontSize: 12.5,
              lineHeight: 1.6,
            }}
          >
            <strong>排查建议（{testState.errorType}）：</strong>
            {testState.hint}
          </div>
        )}

        {showWorkerCode && (
          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>Cloudflare Worker 白名单中转模板（免费额度可用）</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyWorker}>
                复制代码
              </button>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 12,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 8,
                fontSize: 11.5,
                fontFamily: 'var(--font-mono)',
                overflowX: 'auto',
                lineHeight: 1.55,
              }}
            >
              {CLOUDFLARE_WORKER_TEMPLATE}
            </pre>
          </div>
        )}
      </section>

      {/* 2. 阅读与刷题偏好 */}
      <section className="card stack-md">
        <h2 style={{ fontSize: 16, fontWeight: 620 }}>阅读与刷题偏好</h2>
        <div className="grid-3">
          <div className="field">
            <span className="field-label">题目与材料字号</span>
            <SegmentedTabs
              ariaLabel="选择全局阅读字号"
              value={ui.fontSize || 'md'}
              onChange={(v) => onUpdateSettings({ ui: { fontSize: v } })}
              options={[
                { value: 'sm', label: '紧凑' },
                { value: 'md', label: '标准' },
                { value: 'lg', label: '大字' },
              ]}
            />
          </div>

          <div className="field">
            <span className="field-label">刷题顶栏计时器</span>
            <SegmentedTabs
              ariaLabel="选择计时器默认显隐"
              value={ui.showTimer ? 'show' : 'hide'}
              onChange={(v) => onUpdateSettings({ ui: { showTimer: v === 'show' } })}
              options={[
                { value: 'hide', label: '默认隐藏' },
                { value: 'show', label: '默认显示' },
              ]}
            />
            <span className="field-hint">隐藏后仍会在后台静默记录单题耗时</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="pref-city">默认目标地市</label>
            <select
              id="pref-city"
              className="select"
              value={ui.targetCity || '全部'}
              onChange={(e) => onUpdateSettings({ ui: { targetCity: e.target.value } })}
            >
              {FUJIAN_CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* 3. 数据主权与全量备份 */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>本地数据与全量备份</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              你的自导试卷、历次作答、错题本与偏好均保存在本地（存储引擎：{storageBackend}
              {storageStatus?.persisted === true ? ' · 已获浏览器持久授权' : ''}）
            </p>
          </div>
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={includeKeyInExport}
            onChange={(e) => setIncludeKeyInExport(e.target.checked)}
          />
          导出备份时包含 API Key 明文（默认关闭以防误泄露）
        </label>

        <div className="row-wrap">
          <button type="button" className="btn btn-secondary" onClick={handleExport}>
            <IconDownload size={15} />
            导出全量 JSON 备份
          </button>

          <input
            ref={backupInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={(e) => {
              handleImportFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={importing}
            onClick={() => backupInputRef.current?.click()}
          >
            {importing ? <span className="spinner" /> : <IconUpload size={15} />}
            导入恢复备份
          </button>

          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setResetModalOpen(true)}
          >
            <IconTrash size={15} />
            重置全部本地数据
          </button>
        </div>

        {/* 自动落盘本地 JSON 文件（桌面端自动 / 浏览器绑定文件） */}
        <div className="card-subtle stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13.5 }}>自动落盘本地 JSON 文件</strong>
            {syncMode !== 'unsupported' && (
              <span className={`badge ${SYNC_STATUS_BADGES[sync.status] || 'badge-neutral'}`}>
                {SYNC_STATUS_LABELS[sync.status] || '待同步'}
              </span>
            )}
          </div>

          {syncMode === 'tauri' && (
            <>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                桌面端会在每次刷题、交卷或修改设置后，自动把全量存档同步写入下方的本地文件（格式与「导出全量 JSON 备份」一致），可直接选择网盘同步目录。
              </p>
              <label
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)', cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={sync.autoSyncEnabled !== false}
                  disabled={syncBusy}
                  onChange={(e) =>
                    runSyncAction(() => localSync.setDesktopAutoSync(e.target.checked), e.target.checked ? '已开启本地文件自动落盘' : '已关闭自动落盘')
                  }
                />
                启用本地文件自动落盘
              </label>
              <label
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)', cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(sync.includeApiKey)}
                  disabled={syncBusy}
                  onChange={(e) =>
                    runSyncAction(() => localSync.setIncludeApiKeyInSync(e.target.checked))
                  }
                />
                自动落盘时包含 API Key 明文（默认关闭，网盘同步目录请谨慎开启）
              </label>
              <div style={{ fontSize: 12, color: 'var(--text-tertiary)', lineHeight: 1.6 }}>
                <div>
                  当前文件：
                  <code style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all', userSelect: 'all' }}>
                    {sync.filePath || '读取中…'}
                  </code>
                  {sync.isCustomDir ? '（自选目录）' : '（应用默认数据目录）'}
                </div>
                <div>上次写入：{formatSyncTime(sync.lastSyncedAt)}</div>
                {sync.status === 'error' && sync.lastError && (
                  <div style={{ color: 'var(--color-danger)' }}>异常：{sync.lastError}</div>
                )}
              </div>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={syncBusy}
                  onClick={() =>
                    runSyncAction(() => localSync.chooseDesktopDirectory(), '已切换同步文件夹并完成写入')
                  }
                >
                  选择同步文件夹（支持网盘目录）
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={syncBusy}
                  onClick={() => runSyncAction(() => localSync.openDesktopDirectory())}
                >
                  打开所在文件夹
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={syncBusy}
                  onClick={() => runSyncAction(() => localSync.syncNow(), '已写入本地文件')}
                >
                  立即写入
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={syncBusy}
                  onClick={() => runSyncAction(() => localSync.pullFromLocalFile(), pullOkMessage)}
                >
                  从文件合并恢复
                </button>
                {sync.isCustomDir && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={syncBusy}
                    onClick={() => runSyncAction(() => localSync.resetDesktopDirectory(), '已恢复默认目录')}
                  >
                    恢复默认目录
                  </button>
                )}
              </div>
            </>
          )}

          {syncMode === 'web-fsa' && (
            <>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                绑定一个本地 .json 文件后，每次刷题或修改设置都会自动同步写回该文件（与桌面端通用同一备份格式，可放在网盘目录）。浏览器重启后可能需要点击一次「恢复授权」。
              </p>

              {!sync.fileName && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={syncBusy}
                    onClick={() => runSyncAction(() => localSync.bindWebNewFile(), '已绑定本地文件并完成写入')}
                  >
                    新建并绑定本地文件
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={syncBusy}
                    onClick={() => runSyncAction(() => localSync.bindWebExistingFile(), '已绑定已有备份文件并合并同步')}
                  >
                    绑定已有备份文件
                  </button>
                </div>
              )}

              {sync.fileName && sync.status === 'needs_permission' && (
                <>
                  <div
                    style={{
                      padding: '9px 12px',
                      borderRadius: 8,
                      background: 'var(--color-warning-soft)',
                      border: '1px solid var(--color-warning-border)',
                      color: 'var(--color-warning)',
                      fontSize: 12.5,
                      lineHeight: 1.6,
                    }}
                  >
                    已绑定「{sync.fileName}」，但浏览器需要你重新授权读写后才能继续自动同步。
                  </div>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.reconnectWebHandle(), '已恢复授权并同步')}
                    >
                      一键恢复授权并同步
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.unbindWebFile(), '已解除绑定')}
                    >
                      解除绑定
                    </button>
                  </div>
                </>
              )}

              {sync.fileName && sync.status !== 'needs_permission' && (
                <>
                  <label
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)', cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(sync.includeApiKey)}
                      disabled={syncBusy}
                      onChange={(e) =>
                        runSyncAction(() => localSync.setIncludeApiKeyInSync(e.target.checked))
                      }
                    />
                    自动落盘时包含 API Key 明文（默认关闭）
                  </label>
                  <div style={{ fontSize: 12, color: 'var(--text-tertiary)', lineHeight: 1.6 }}>
                    <div>
                      已绑定文件：
                      <code style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>{sync.fileName}</code>
                    </div>
                    <div>上次写入：{formatSyncTime(sync.lastSyncedAt)}</div>
                    {sync.status === 'error' && sync.lastError && (
                      <div style={{ color: 'var(--color-danger)' }}>异常：{sync.lastError}</div>
                    )}
                  </div>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.syncNow(), '已写入本地文件')}
                    >
                      立即写入
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.pullFromLocalFile(), pullOkMessage)}
                    >
                      从文件合并恢复
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.bindWebNewFile(), '已切换绑定文件并完成写入')}
                    >
                      切换文件
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.unbindWebFile(), '已解除绑定')}
                    >
                      解除绑定
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {syncMode === 'unsupported' && (
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
              当前环境（Safari / Firefox / 手机浏览器 / Android 客户端）不支持自动写入本地文件。请定期使用上方「导出全量 JSON 备份」，或改用 Windows 桌面客户端 / Chrome / Edge 网页版。
            </p>
          )}
        </div>
      </section>

      {/* 4. 应用版本与客户端更新 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>应用版本与客户端更新</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              轻量检查 GitHub Releases 最新版本，手动确认后跳转下载或前往下载中心
            </p>
          </div>
          <div className="row-wrap">
            <span className="badge badge-neutral tabular">当前 v{resolvedVersion}</span>
            <span className="badge badge-accent">{runtimeLabel}</span>
          </div>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isCheckingUpdate}
            aria-busy={isCheckingUpdate}
            onClick={() => onCheckUpdate?.({ silent: false })}
          >
            {isCheckingUpdate ? <span className="spinner" /> : <IconRefresh size={14} />}
            {isCheckingUpdate ? '正在检查…' : '检查更新'}
          </button>
          <a
            href={onlineDownloadUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm"
          >
            <IconDownload size={14} />
            打开下载中心
          </a>
        </div>

        {updateResult?.ok && updateResult.hasUpdate && (
          <div className="card-subtle stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: 14, color: 'var(--color-primary)' }}>
                发现新版本 {updateResult.latestTag}
              </strong>
              {formatReleaseDate(updateResult.publishedAt) && (
                <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                  发布于 {formatReleaseDate(updateResult.publishedAt)}
                </span>
              )}
            </div>

            {updateResult.releaseNotes && (
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  borderRadius: 8,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 12.5,
                  fontFamily: 'inherit',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.65,
                  color: 'var(--text-secondary)',
                }}
              >
                {updateResult.releaseNotes}
              </pre>
            )}

            {resolvedRuntime === 'capacitor-android' && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: 'var(--color-warning-soft)',
                  border: '1px solid var(--color-warning-border)',
                  color: 'var(--color-warning)',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                }}
              >
                <strong>升级提醒：</strong>升级前建议先点击上方「导出全量 JSON 备份」，若安装包签名不同需先卸载旧版（卸载会清空本地数据）。
              </div>
            )}

            {resolvedRuntime === 'web' && (
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                网页版会自动随 GitHub Pages 部署更新，如未生效请刷新页面；如需使用 EXE / APK 客户端，可前往下载中心获取最新版。
              </p>
            )}

            <div className="row-wrap">
              {resolvedRuntime === 'tauri-windows' && updateResult.recommendedAsset && (
                <a
                  href={updateResult.recommendedAsset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  <IconDownload size={14} />
                  下载新版安装程序 (.exe)
                  {formatAssetSize(updateResult.recommendedAsset.size)
                    ? ` · ${formatAssetSize(updateResult.recommendedAsset.size)}`
                    : ''}
                </a>
              )}

              {resolvedRuntime === 'tauri-windows' && updateResult.portableAsset && (
                <a
                  href={updateResult.portableAsset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary btn-sm"
                >
                  <IconDownload size={14} />
                  下载绿色便携版 (.exe)
                  {formatAssetSize(updateResult.portableAsset.size)
                    ? ` · ${formatAssetSize(updateResult.portableAsset.size)}`
                    : ''}
                </a>
              )}

              {resolvedRuntime === 'capacitor-android' && updateResult.recommendedAsset && (
                <a
                  href={updateResult.recommendedAsset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  <IconDownload size={14} />
                  下载新版 APK
                  {formatAssetSize(updateResult.recommendedAsset.size)
                    ? ` · ${formatAssetSize(updateResult.recommendedAsset.size)}`
                    : ''}
                </a>
              )}

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  handleCopyUpdateLink(
                    updateResult.recommendedAsset?.url || updateResult.downloadPageUrl
                  )
                }
              >
                复制下载链接
              </button>

              <a
                href={updateResult.releaseUrl || releasesPageUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-sm"
              >
                前往 GitHub Releases
              </a>
            </div>
          </div>
        )}

        {updateResult?.ok && !updateResult.hasUpdate && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              color: 'var(--color-success)',
            }}
          >
            <IconCheck size={15} />
            <span>当前已是最新版本（v{updateResult.currentVersion}）</span>
          </div>
        )}

        {updateState?.status === 'error' && updateResult && (
          <div
            className="stack-sm"
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--color-danger-soft)',
              border: '1px solid var(--color-danger-border)',
              color: 'var(--color-danger)',
              fontSize: 12.5,
              lineHeight: 1.6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <IconAlert size={14} />
              <span>{updateResult.message}</span>
            </div>
            <div className="row-wrap">
              <a
                href={updateResult.downloadPageUrl || onlineDownloadUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
              >
                前往下载中心
              </a>
              <a
                href={updateResult.releasesUrl || releasesPageUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
              >
                前往 GitHub Releases
              </a>
            </div>
          </div>
        )}
      </section>

      {/* 重置确认弹窗 */}
      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="确认重置全部本地数据？"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setResetModalOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                await onResetAllData();
                setResetModalOpen(false);
              }}
            >
              确认清空
            </button>
          </>
        }
      >
        <p style={{ fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.7 }}>
          此操作将清空所有自导试卷、历次交卷记录、自动错题本及 BYOK 设置（内置 2008–2026 福建历年真题库与考情库不受影响）。建议先点击「导出全量 JSON 备份」。
        </p>
      </Modal>

      {/* EXE / APK 跨端打包说明弹窗 */}
      <Modal
        open={packageModalOpen}
        onClose={() => setPackageModalOpen(false)}
        title="跨端打包指南（Web / PWA / EXE / APK）"
        subtitle="基于同一套 app/dist 静态构建产物，完整命令与配置详见 docs/03_跨端打包方案_Web_PWA_EXE_APK.md"
      >
        <div className="stack-md" style={{ fontSize: 13.5, lineHeight: 1.7 }}>
          <div className="card-subtle">
            <strong>1. PWA 手机/电脑直接安装（零打包，立即可用）</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              已配置 <code>manifest.json</code> 与离线缓存 <code>sw.js</code>。部署到任意 HTTPS 静态托管后，在手机 Safari/Chrome 点击「添加到主屏幕」即可像原生 App 一样全屏离线刷题。
            </p>
          </div>
          <div className="card-subtle">
            <strong>2. Windows 轻量桌面版 EXE（已配置 Tauri 2，安装包约 5–10MB）</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              工程位于 <code>app/src-tauri/</code>，已集成 <code>@tauri-apps/plugin-http</code> 与中文 NSIS 安装向导，彻底绕开浏览器 CORS 限制，直连 DeepSeek、硅基流动、通义千问官方 API。
            </p>
          </div>
          <div className="card-subtle">
            <strong>3. Android 安装包 APK（已配置 Capacitor 7 + 云端自动打包）</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              运行 <code>npm run cap:prepare</code> 或触发 GitHub Actions 一键云端工作流，即可自动生成并签名 Android APK（已启用 <code>CapacitorHttp</code> 免代理直连模型接口），同时发布至直链下载页 <code>download.html</code>。
            </p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
