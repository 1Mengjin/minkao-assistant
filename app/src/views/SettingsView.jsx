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
  getProvinceCities,
  getProvincePackMeta,
  hasProvinceCapability,
  resolveProvinceDataPath,
} from '../core/provinces.js';
import {
  DEFAULT_PACK_BASE_URL,
  formatBytes,
  isSlimClientBundle,
} from '../core/packManager.js';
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
  IconCoffee,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconRefresh,
  IconTrash,
  IconUpload,
} from '../components/Icons.jsx';

export function SettingsView({
  settings,
  activeProvince,
  provinces = [],
  kaoqingData = null,
  onSelectProvince,
  installedPacks = {},
  packDownloads = {},
  packUpdates = {},
  packChecking = {},
  onDownloadPack,
  onCancelPackDownload,
  onCheckPackUpdate,
  onDeletePack,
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
  onGoSupport,
  onNotify,
}) {
  const byok = settings?.byok || {};
  const ui = settings?.ui || {};
  const syncSettings = settings?.sync || {};
  const slimBundle = isSlimClientBundle();
  const resolvedVersion = appVersion || getAppVersion();
  const resolvedRuntime = clientRuntime || getClientRuntime();
  const runtimeLabel = getClientRuntimeLabel(resolvedRuntime);
  const appRepo = useMemo(() => getAppRepo(), []);
  const onlineDownloadUrl = useMemo(() => buildDownloadPageUrl(appRepo), [appRepo]);
  const topDownloadHref = resolvedRuntime === 'web' ? './download.html' : onlineDownloadUrl;
  const releasesPageUrl = `https://github.com/${appRepo}/releases`;
  const updateResult = updateState?.result || null;
  const isCheckingUpdate = updateState?.status === 'checking';

  const provinceCities = useMemo(
    () => getProvinceCities(activeProvince, kaoqingData, { includeAll: true }),
    [activeProvince, kaoqingData]
  );

  const [showKey, setShowKey] = useState(false);
  const [byokTouched, setByokTouched] = useState({ apiKey: false, baseUrl: false, maxTokens: false });
  const [attemptedTest, setAttemptedTest] = useState(false);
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

  const showApiKeyError =
    (byokTouched.apiKey || attemptedTest) &&
    validation.errors.some((e) => e.includes('API Key'));
  const showBaseUrlError =
    (byokTouched.baseUrl || attemptedTest) &&
    validation.errors.some((e) => e.includes('接口地址'));
  const showMaxTokensError =
    (byokTouched.maxTokens || attemptedTest) &&
    validation.errors.some((e) => e.includes('maxTokens'));
  const showValidationSummary =
    validation.errors.length > 0 &&
    (attemptedTest || byokTouched.apiKey || byokTouched.baseUrl || byokTouched.maxTokens);

  const handleProviderChange = (providerId) => {
    const nextPreset = getProviderPreset(providerId);
    setTestState({ status: 'idle', latencyMs: 0, hint: '', errorType: null });
    setAttemptedTest(false);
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
    setTestState((prev) =>
      prev.status === 'idle' ? prev : { status: 'idle', latencyMs: 0, hint: '', errorType: null }
    );
    onUpdateSettings({ byok: { [field]: value } });
  };

  const handleTestConnection = async () => {
    setAttemptedTest(true);
    if (!validation.valid || testState.status === 'loading') return;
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
      `省考小助手_数据备份_${stamp}.json`,
      JSON.stringify(backup, null, 2),
      'application/json;charset=utf-8'
    );
    onNotify?.(
      includeKeyInExport
        ? '已导出含密钥的完整备份，请妥善保管'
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
      onNotify?.('已复制 Cloudflare Worker 中转代码', 'success');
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
    invalid_format: '文件不是省考小助手备份格式',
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
    return `已合并恢复：自导卷 ${c.customPapers || 0} 份、作答 ${c.attempts || 0} 条、错题 ${c.wrongBook || 0} 条`;
  };

  const handleCopyUpdateLink = async (url) => {
    const target = url || onlineDownloadUrl;
    try {
      await navigator.clipboard.writeText(target);
      onNotify?.('已复制下载链接', 'success');
    } catch {
      onNotify?.('复制失败，请直接打开 Releases 页面', 'error');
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

  const describeProvinceCaps = (prov) => {
    const parts = [];
    if (hasProvinceCapability(prov, 'hasKaoqing')) parts.push('考情');
    if (hasProvinceCapability(prov, 'hasTrends')) parts.push('考频');
    if (hasProvinceCapability(prov, 'hasPapers')) parts.push('真题');
    return parts.length > 0 ? parts.join(' · ') : '支持自导试卷';
  };

  return (
    <div className="page-sections settings-container">
      <div className="page-header">
        <h1 className="page-title">设置</h1>
        <div className="row-wrap">
          {typeof onGoSupport === 'function' && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onGoSupport}
            >
              <IconCoffee size={14} />
              投喂作者
            </button>
          )}
          <a
            href={topDownloadHref}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm"
          >
            <IconDownload size={14} />
            客户端下载
          </a>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPackageModalOpen(true)}
          >
            打包说明
          </button>
        </div>
      </div>

      {/* 1. 考区与刷题偏好（可视化省份卡片选择） */}
      <section className="card stack-md">
        <h2 className="section-heading">考区与阅读偏好</h2>

        {provinces.length > 0 && (
          <div className="field">
            <span className="field-label">当前目标省份</span>
            <div className="province-card-group" role="group" aria-label="选择目标省份">
              {provinces.map((prov) => {
                const isActive = prov.id === activeProvince?.id;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    className={`province-card-btn ${isActive ? 'is-active' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => onSelectProvince?.(prov.id)}
                  >
                    <span className="province-card-name">{prov.name}</span>
                    <span className="province-card-meta">{describeProvinceCaps(prov)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid-3 subsection">
          <div className="field">
            <span className="field-label">阅读字号</span>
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
            <span className="field-label">刷题计时器</span>
            <SegmentedTabs
              ariaLabel="选择计时器默认显隐"
              value={ui.showTimer ? 'show' : 'hide'}
              onChange={(v) => onUpdateSettings({ ui: { showTimer: v === 'show' } })}
              options={[
                { value: 'hide', label: '默认隐藏' },
                { value: 'show', label: '默认显示' },
              ]}
            />
            <span className="field-hint">隐藏时后台仍记录单题耗时</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="pref-city">
              默认目标地市（{activeProvince?.shortName || '当前'}）
            </label>
            <select
              id="pref-city"
              className="select"
              value={provinceCities.includes(ui.targetCity) ? ui.targetCity : '全部'}
              onChange={(e) => onUpdateSettings({ ui: { targetCity: e.target.value } })}
            >
              {provinceCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* 2. BYOK 申论 AI 批改配置 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="section-heading">BYOK 申论 AI 批改</h2>
          <span
            className={`badge ${
              nativeClient || preset.corsBrowserDirect ? 'badge-success' : 'badge-warn'
            }`}
          >
            {nativeClient
              ? '原生直连'
              : preset.corsBrowserDirect
                ? '支持浏览器直连'
                : 'Web 端需代理'}
          </span>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="byok-provider">
              模型服务商
            </label>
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
            <label className="field-label" htmlFor="byok-model">
              模型名称
            </label>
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
                API Key{preset.apiKeyRequired ? '' : '（可选）'}
              </label>
              {byok.apiKey && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ height: 22, padding: '0 6px', color: 'var(--color-danger)' }}
                  onClick={() => {
                    onClearApiKey();
                    setTestState({ status: 'idle', latencyMs: 0, hint: '', errorType: null });
                    setByokTouched((t) => ({ ...t, apiKey: false }));
                  }}
                >
                  <IconTrash size={12} />
                  清除密钥
                </button>
              )}
            </div>
            <div className="input-with-action">
              <input
                id="byok-apikey"
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                className={`input ${showApiKeyError ? 'is-error' : ''}`}
                placeholder={
                  preset.apiKeyRequired ? '粘贴 API Key（仅存本地，不经平台）' : '本地模型可留空'
                }
                value={byok.apiKey || ''}
                onBlur={() => setByokTouched((t) => ({ ...t, apiKey: true }))}
                onChange={(e) => {
                  setByokTouched((t) => ({ ...t, apiKey: true }));
                  handleByokField('apiKey', e.target.value);
                }}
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
            <span className="field-hint">仅存于当前设备，导出备份时默认脱敏</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-baseurl">
              接口 / 代理地址（Base URL）
            </label>
            <input
              id="byok-baseurl"
              className={`input ${showBaseUrlError ? 'is-error' : ''}`}
              placeholder={
                preset.baseUrl || 'https://your-worker.workers.dev/proxy/https://api.deepseek.com/v1'
              }
              value={byok.proxyUrl || byok.baseUrl || ''}
              onBlur={() => setByokTouched((t) => ({ ...t, baseUrl: true }))}
              onChange={(e) => {
                setByokTouched((t) => ({ ...t, baseUrl: true }));
                onUpdateSettings({ byok: { baseUrl: e.target.value, proxyUrl: '' } });
              }}
            />
            <span className="field-hint">遇 CORS 拦截时可填入自建代理地址</span>
          </div>
        </div>

        <div className="field" style={{ maxWidth: 320 }}>
          <label className="field-label" htmlFor="byok-max-tokens">
            最大输出 Token
          </label>
          <input
            id="byok-max-tokens"
            type="number"
            min={MIN_MAX_TOKENS}
            max={MAX_MAX_TOKENS}
            step={512}
            className={`input tabular ${showMaxTokensError ? 'is-error' : ''}`}
            placeholder={String(DEFAULT_MAX_TOKENS)}
            value={byok.maxTokens ?? DEFAULT_MAX_TOKENS}
            onBlur={() => setByokTouched((t) => ({ ...t, maxTokens: true }))}
            onChange={(e) => {
              setByokTouched((t) => ({ ...t, maxTokens: true }));
              const raw = e.target.value;
              handleByokField('maxTokens', raw === '' ? '' : Number(raw));
            }}
          />
          <span className="field-hint">
            推理模型（如 R1 / flash）思考过程计入额度，截断时可调大至 32768
          </span>
        </div>

        {showValidationSummary && (
          <div
            style={{
              fontSize: 12.5,
              color: 'var(--color-danger)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <IconAlert size={14} />
            <span>{validation.errors[0]}</span>
          </div>
        )}

        <div className="row-wrap" style={{ paddingTop: 2 }}>
          <button
            type="button"
            className={`btn ${
              testState.status === 'success'
                ? 'btn-success-soft'
                : testState.status === 'error'
                  ? 'btn-danger'
                  : 'btn-primary'
            }`}
            style={{ minWidth: 148 }}
            disabled={testState.status === 'loading'}
            aria-busy={testState.status === 'loading'}
            onClick={handleTestConnection}
          >
            {testState.status === 'loading' && (
              <>
                <span className="spinner" />
                检测中…
              </>
            )}
            {testState.status === 'success' && (
              <>
                <IconCheck size={15} />
                已连通 {testState.latencyMs}ms
              </>
            )}
            {testState.status === 'error' && (
              <>
                <IconAlert size={15} />
                重试连接
              </>
            )}
            {testState.status === 'idle' && '测试连接'}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowWorkerCode((v) => !v)}
          >
            {showWorkerCode ? '收起代理代码' : 'Cloudflare Worker 代理模板'}
          </button>
        </div>

        {testState.status === 'error' && testState.hint && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--color-danger-soft)',
              borderLeft: '2px solid var(--color-danger)',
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
          <div className="subsection stack-sm">
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>Cloudflare Worker 白名单中转模板</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyWorker}>
                复制代码
              </button>
            </div>
            <pre
              className="card-subtle"
              style={{
                margin: 0,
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

      {/* 3. 本地数据与自动落盘（用分割线替代嵌套框） */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="section-heading">本地数据与备份</h2>
          <span className="meta-text">
            {storageBackend}
            {storageStatus?.persisted === true ? ' · 已获持久授权' : ''}
          </span>
        </div>

        <label className="toggle-label" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={includeKeyInExport}
            onChange={(e) => setIncludeKeyInExport(e.target.checked)}
          />
          <span>导出备份时包含 API Key 明文</span>
        </label>

        <div className="row-wrap">
          <button type="button" className="btn btn-secondary" onClick={handleExport}>
            <IconDownload size={15} />
            导出 JSON 备份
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
            重置全部数据
          </button>
        </div>

        {/* 子区块：各省离线题库包（细线清单，无框套框） */}
        <div className="subsection stack-md">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>各省题库包</strong>
            {slimBundle && <span className="meta-text">瘦身客户端 · 按需在线 / 可下载离线</span>}
          </div>

          <div className="ledger-list">
            {provinces.map((prov) => {
              const hasManifest = Boolean(resolveProvinceDataPath(prov, 'packManifest'));
              const packMeta = getProvincePackMeta(prov);
              const installed = installedPacks[prov.id] || null;
              const dl = packDownloads[prov.id] || null;
              const updateInfo = packUpdates[prov.id] || null;
              const checking = Boolean(packChecking[prov.id]);
              const isDownloading = dl?.status === 'downloading';
              const prog = dl?.progress || null;
              const hasUpdate = Boolean(updateInfo?.ok && updateInfo?.hasUpdate);

              return (
                <div key={prov.id} className="ledger-row pack-row">
                  <div className="pack-row-info">
                    <div className="pack-row-title">
                      <span style={{ fontSize: 14, fontWeight: 600 }}>{prov.name}</span>
                      {installed && !isDownloading && (
                        <span className="badge badge-success">已离线</span>
                      )}
                      {hasUpdate && !isDownloading && (
                        <span className="badge badge-accent">可更新</span>
                      )}
                    </div>

                    {isDownloading && prog ? (
                      <div className="pack-progress-wrap">
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{ width: `${Math.max(2, Math.min(100, prog.percent || 0))}%` }}
                          />
                        </div>
                        <span className="meta-text tabular">
                          {prog.phase === 'manifest'
                            ? '读取题库清单…'
                            : `${prog.percent || 0}% · ${prog.completedFiles || 0}/${prog.totalFiles || 0} 文件 · ${formatBytes(prog.loadedBytes || 0)}${prog.totalBytes ? ` / ${formatBytes(prog.totalBytes)}` : ''}`}
                        </span>
                      </div>
                    ) : !hasManifest ? (
                      <span className="meta-text">暂未收录内置题库</span>
                    ) : installed ? (
                      <span className="meta-text tabular">
                        版本 {installed.version} · {formatBytes(installed.totalBytes)}
                        {installed.totalFiles ? ` · ${installed.totalFiles} 文件` : ''}
                      </span>
                    ) : (
                      <span className="meta-text tabular">
                        在线按需
                        {packMeta?.paperCount ? ` · ${packMeta.paperCount} 套卷` : ''}
                        {packMeta?.totalBytes ? ` · 约 ${formatBytes(packMeta.totalBytes)}` : ''}
                      </span>
                    )}
                  </div>

                  {hasManifest && (
                    <div className="row-wrap" style={{ gap: 6 }}>
                      {isDownloading ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onCancelPackDownload?.(prov.id)}
                        >
                          取消
                        </button>
                      ) : installed ? (
                        <>
                          {hasUpdate ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => onDownloadPack?.(prov)}
                            >
                              <IconDownload size={13} />
                              更新离线包
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={checking}
                              onClick={() => onCheckPackUpdate?.(prov)}
                            >
                              {checking ? <span className="spinner" /> : <IconRefresh size={13} />}
                              检查更新
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--text-secondary)' }}
                            onClick={() => onDeletePack?.(prov)}
                          >
                            清理缓存
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={`btn btn-sm ${slimBundle ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => onDownloadPack?.(prov)}
                        >
                          <IconDownload size={13} />
                          下载离线包
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="field" style={{ maxWidth: 540 }}>
            <div className="field-label">
              <label htmlFor="pack-base-url">自定义题库源地址（可选镜像）</label>
              {syncSettings.packBaseUrl && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ height: 22, padding: '0 6px' }}
                  onClick={() => onUpdateSettings({ sync: { packBaseUrl: '' } })}
                >
                  恢复默认
                </button>
              )}
            </div>
            <input
              id="pack-base-url"
              type="url"
              className="input"
              placeholder={DEFAULT_PACK_BASE_URL}
              value={syncSettings.packBaseUrl || ''}
              onChange={(e) => onUpdateSettings({ sync: { packBaseUrl: e.target.value } })}
            />
          </div>
        </div>

        {/* 子区块：自动落盘本地 JSON 文件（分割线隔离，无内嵌边框盒） */}
        <div className="subsection stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>自动落盘本地文件</strong>
            {syncMode !== 'unsupported' &&
              (sync.status === 'needs_permission' ||
                sync.status === 'error' ||
                sync.status === 'synced' ||
                sync.status === 'syncing') && (
                <span className={`badge ${SYNC_STATUS_BADGES[sync.status] || 'badge-neutral'}`}>
                  {SYNC_STATUS_LABELS[sync.status]}
                </span>
              )}
          </div>

          {syncMode === 'tauri' && (
            <>
              <p className="meta-text" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                每次刷题、交卷或修改设置后自动写入下方本地 JSON 文件，可选网盘目录跨设备同步。
              </p>
              <label className="toggle-label" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={sync.autoSyncEnabled !== false}
                  disabled={syncBusy}
                  onChange={(e) =>
                    runSyncAction(
                      () => localSync.setDesktopAutoSync(e.target.checked),
                      e.target.checked ? '已开启本地文件自动落盘' : '已关闭自动落盘'
                    )
                  }
                />
                <span>启用本地文件自动落盘</span>
              </label>
              <label className="toggle-label" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={Boolean(sync.includeApiKey)}
                  disabled={syncBusy}
                  onChange={(e) =>
                    runSyncAction(() => localSync.setIncludeApiKeyInSync(e.target.checked))
                  }
                />
                <span>自动落盘时包含 API Key 明文</span>
              </label>
              <div className="meta-text" style={{ lineHeight: 1.6 }}>
                <div>
                  路径：
                  <code style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all', userSelect: 'all' }}>
                    {sync.filePath || '读取中…'}
                  </code>
                  {sync.isCustomDir ? '（自选目录）' : '（默认目录）'}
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
                    runSyncAction(() => localSync.chooseDesktopDirectory(), '已切换同步文件夹并写入')
                  }
                >
                  选择同步文件夹
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={syncBusy}
                  onClick={() => runSyncAction(() => localSync.openDesktopDirectory())}
                >
                  打开文件夹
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
              <p className="meta-text" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                绑定本地 .json 文件后，刷题和设置变更自动写回该文件；浏览器重启后点击「恢复授权」即可继续同步。
              </p>

              {!sync.fileName && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={syncBusy}
                    onClick={() => runSyncAction(() => localSync.bindWebNewFile(), '已绑定本地文件并写入')}
                  >
                    新建并绑定文件
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={syncBusy}
                    onClick={() =>
                      runSyncAction(() => localSync.bindWebExistingFile(), '已绑定已有备份并合并同步')
                    }
                  >
                    绑定已有备份
                  </button>
                </div>
              )}

              {sync.fileName && sync.status === 'needs_permission' && (
                <>
                  <div
                    style={{
                      padding: '9px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-warning-soft)',
                      borderLeft: '2px solid var(--color-warning)',
                      color: 'var(--color-warning)',
                      fontSize: 12.5,
                    }}
                  >
                    已绑定「{sync.fileName}」，需重新授权读写权限以恢复自动同步。
                  </div>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={syncBusy}
                      onClick={() => runSyncAction(() => localSync.reconnectWebHandle(), '已恢复授权并同步')}
                    >
                      恢复授权并同步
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
                  <label className="toggle-label" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(sync.includeApiKey)}
                      disabled={syncBusy}
                      onChange={(e) =>
                        runSyncAction(() => localSync.setIncludeApiKeyInSync(e.target.checked))
                      }
                    />
                    <span>自动落盘时包含 API Key 明文</span>
                  </label>
                  <div className="meta-text" style={{ lineHeight: 1.6 }}>
                    <div>
                      已绑定：
                      <code style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>
                        {sync.fileName}
                      </code>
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
                      onClick={() =>
                        runSyncAction(() => localSync.bindWebNewFile(), '已切换绑定文件并写入')
                      }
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
            <p className="meta-text" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
              当前浏览器不支持自动写入本地文件，请定期使用上方「导出 JSON 备份」或改用桌面端 / Chrome / Edge。
            </p>
          )}
        </div>
      </section>

      {/* 4. 版本与更新 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <h2 className="section-heading">版本与更新</h2>
          <span className="meta-text tabular">
            v{resolvedVersion} · {runtimeLabel}
          </span>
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
            {isCheckingUpdate ? '检查中…' : '检查更新'}
          </button>
          <a
            href={onlineDownloadUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm"
          >
            <IconDownload size={14} />
            下载中心
          </a>
        </div>

        {updateResult?.ok && updateResult.hasUpdate && (
          <div className="subsection stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="row-wrap">
                <span className="badge badge-accent">新版本 {updateResult.latestTag}</span>
                {formatReleaseDate(updateResult.publishedAt) && (
                  <span className="meta-text">
                    发布于 {formatReleaseDate(updateResult.publishedAt)}
                  </span>
                )}
              </div>
            </div>

            {updateResult.releaseNotes && (
              <pre
                className="card-subtle"
                style={{
                  margin: 0,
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
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-warning-soft)',
                  borderLeft: '2px solid var(--color-warning)',
                  color: 'var(--color-warning)',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                }}
              >
                升级前建议先导出 JSON 备份；签名不同需卸载旧版时本地数据会被清空。
              </div>
            )}

            {resolvedRuntime === 'web' && (
              <p className="meta-text" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                网页版随托管自动更新，刷新即可；EXE / APK 客户端请前往下载中心获取。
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
                  下载安装程序 (.exe)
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
                  下载便携版 (.exe)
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
                复制链接
              </button>

              <a
                href={updateResult.releaseUrl || releasesPageUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-sm"
              >
                GitHub Releases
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
            <span>已是最新版本（v{updateResult.currentVersion}）</span>
          </div>
        )}

        {updateState?.status === 'error' && updateResult && (
          <div
            className="stack-sm"
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--color-danger-soft)',
              borderLeft: '2px solid var(--color-danger)',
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
                下载中心
              </a>
              <a
                href={updateResult.releasesUrl || releasesPageUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
              >
                GitHub Releases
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
          此操作将清空自导试卷、交卷记录、错题本与 BYOK 设置（内置题库与各省考情不受影响）。建议先导出 JSON 备份。
        </p>
      </Modal>

      {/* EXE / APK 跨端打包说明弹窗（用分割线替代嵌套框） */}
      <Modal
        open={packageModalOpen}
        onClose={() => setPackageModalOpen(false)}
        title="跨端打包说明"
      >
        <div className="stack-md" style={{ fontSize: 13.5, lineHeight: 1.7 }}>
          <div>
            <strong>1. PWA 安装</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              已配置 <code>manifest.json</code> 与离线缓存 <code>sw.js</code>。在手机或桌面浏览器点击「添加到主屏幕」即可离线使用。
            </p>
          </div>
          <div className="subsection">
            <strong>2. Windows 桌面版（Tauri 2）</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              工程位于 <code>app/src-tauri/</code>，内置 <code>@tauri-apps/plugin-http</code> 免 CORS 直连模型接口。
            </p>
          </div>
          <div className="subsection">
            <strong>3. Android 客户端（Capacitor 7）</strong>
            <p style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
              运行 <code>npm run cap:prepare</code> 或触发 GitHub Actions 云端工作流生成 APK（已启用 <code>CapacitorHttp</code>）。
            </p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
