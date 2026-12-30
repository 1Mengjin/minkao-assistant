import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  buildWrongBookPaper,
  clearByokKey,
  deleteCustomPaper,
  exportAllBackup,
  getAttemptedQuestionUids,
  getLatestDraft,
  getSettings,
  importAllBackup,
  listAttempts,
  listCustomPapers,
  listWrongQuestions,
  markWrongMastered,
  resetAllData,
  saveAttempt,
  saveCustomPaper,
  saveSettings,
  requestPersistentStorage,
  storage,
  submitAttempt,
} from './core/storage.js';
import {
  DEFAULT_PROVINCES_INDEX,
  PROVINCES_INDEX_PATH,
  hasProvinceCapability,
  listProvinces,
  normalizeProvincesIndex,
  resolveActiveProvince,
  resolveProvinceDataPath,
} from './core/provinces.js';
import { loadProvinceJson } from './core/dataLoader.js';
import {
  checkPackUpdate,
  deleteProvincePack,
  downloadProvincePack,
  formatBytes,
  listInstalledPacks,
} from './core/packManager.js';
import { createLocalFileSync } from './core/localFileSync.js';
import { buildTopicPracticePaper } from './core/training.js';
import {
  checkForAppUpdate,
  getAppVersion,
  getClientRuntime,
  getDismissedUpdateTag,
  setDismissedUpdateTag,
} from './core/updater.js';
import {
  SPONSOR_CONFIG,
  getEnabledSponsorChannels,
  getSponsorFabDismissed,
  setSponsorFabDismissed,
} from './core/sponsorConfig.js';
import { HomeView } from './views/HomeView.jsx';
import { XingcePracticeView } from './views/XingcePracticeView.jsx';
import { ShenlunPracticeView } from './views/ShenlunPracticeView.jsx';
import { ReviewView } from './views/ReviewView.jsx';
import { KaoqingView } from './views/KaoqingView.jsx';
import { SettingsView } from './views/SettingsView.jsx';
import { SupportView } from './views/SupportView.jsx';
import { PaperImportModal } from './components/PaperImportModal.jsx';
import { SponsorFab, SponsorQuickModal } from './components/SponsorWidget.jsx';
import { PackAssetProvider, ToastStack } from './components/UI.jsx';
import {
  IconBook,
  IconChart,
  IconCoffee,
  IconCompass,
  IconPlus,
  IconSettings,
} from './components/Icons.jsx';

// 本地文件自动落盘同步控制器（桌面端自动写 JSON / 浏览器绑定本地文件）
const localFileSync = createLocalFileSync({ storage });

function indexInstalledPacks(list) {
  const map = {};
  for (const item of list || []) {
    if (item?.provinceId) {
      map[item.provinceId] = item;
    }
  }
  return map;
}

export function App() {
  const [activeTab, setActiveTab] = useState('practice');
  const [importOpen, setImportOpen] = useState(false);
  const [sponsorModalOpen, setSponsorModalOpen] = useState(false);
  const [sponsorFabDismissed, setSponsorFabDismissedState] = useState(() => getSponsorFabDismissed());

  // 多省注册索引状态
  const [provincesIndex, setProvincesIndex] = useState(DEFAULT_PROVINCES_INDEX);
  const [settingsReady, setSettingsReady] = useState(false);

  // 按省隔离的题库、专项题库、考情与考频数据映射（彻底杜绝跨省切换时旧省数据残留）
  const [papersByProvince, setPapersByProvince] = useState({});
  const [papersLoadState, setPapersLoadState] = useState({ provinceId: null, loading: false, error: '' });

  const [banksByProvince, setBanksByProvince] = useState({});
  const [banksLoadState, setBanksLoadState] = useState({ provinceId: null, loading: false, error: '' });
  const [startingTopic, setStartingTopic] = useState(false);

  const [kaoqingByProvince, setKaoqingByProvince] = useState({});
  const [kaoqingLoadState, setKaoqingLoadState] = useState({ provinceId: null, loading: false, error: '' });

  const [trendsByProvince, setTrendsByProvince] = useState({});
  const [trendsLoadState, setTrendsLoadState] = useState({ provinceId: null, loading: false, error: '' });

  // 按省离线题库包状态（已安装元数据 / 下载进度 / 更新检查 / 资产版本号）
  const [installedPacks, setInstalledPacks] = useState({});
  const [packDownloads, setPackDownloads] = useState({});
  const [packUpdates, setPackUpdates] = useState({});
  const [packChecking, setPackChecking] = useState({});
  const [packRevision, setPackRevision] = useState(0);
  const packAbortMapRef = useRef(new Map());

  // 本地持久化状态
  const [customPapers, setCustomPapers] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [wrongQuestions, setWrongQuestions] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);

  // 当前沉浸刷题会话：{ paper, draft }
  const [activeSession, setActiveSession] = useState(null);
  const [openingPaperId, setOpeningPaperId] = useState(null);

  // 从诊断报告带入考情页的临时分数
  const [kaoqingScoreOverride, setKaoqingScoreOverride] = useState(null);

  // 轻提示队列与按省内存缓存
  const [toasts, setToasts] = useState([]);
  const paperCacheRef = useRef(new Map());
  const bankCacheRef = useRef(new Map());
  const virtualPaperCacheRef = useRef(new Map());
  const papersIndexCacheRef = useRef(new Map());
  const banksIndexCacheRef = useRef(new Map());
  const kaoqingCacheRef = useRef(new Map());
  const trendsCacheRef = useRef(new Map());

  // 轻量级客户端更新检查状态
  const appVersion = useMemo(() => getAppVersion(), []);
  const clientRuntime = useMemo(() => getClientRuntime(), []);
  const [updateState, setUpdateState] = useState({ status: 'idle', result: null });
  const [dismissedUpdateTag, setDismissedUpdateTagState] = useState(() => getDismissedUpdateTag());

  // 存储引擎状态与本地文件同步状态
  const [storageStatus, setStorageStatus] = useState(() => ({
    backend: storage.backend,
    fallbackReason: storage.fallbackReason,
    persisted: null,
  }));
  const [localSyncState, setLocalSyncState] = useState(() => localFileSync.getState());

  // 当前生效省份、远端源地址与全量注册省份列表
  const rawPackBaseUrl = String(settings?.sync?.packBaseUrl || '').trim();
  const packBaseUrl = /^https?:\/\/[^/\s]+/i.test(rawPackBaseUrl) ? rawPackBaseUrl : '';
  const hasAnyInstalledPack = useMemo(() => Object.keys(installedPacks).length > 0, [installedPacks]);
  const provinces = useMemo(() => listProvinces(provincesIndex), [provincesIndex]);
  const activeProvince = useMemo(
    () => resolveActiveProvince(provincesIndex, settings?.ui?.provinceId),
    [provincesIndex, settings?.ui?.provinceId]
  );
  const activeProvinceIdRef = useRef(activeProvince.id);
  activeProvinceIdRef.current = activeProvince.id;

  // 当前省份派生数据：未命中当前省时立即为 null/[]，绝不透传旧省残留
  const builtInPapers = papersByProvince[activeProvince.id] ?? [];
  const papersError = papersLoadState.provinceId === activeProvince.id ? papersLoadState.error : '';
  const papersLoading =
    papersLoadState.provinceId === activeProvince.id
      ? papersLoadState.loading
      : hasProvinceCapability(activeProvince, 'hasPapers') &&
        !Object.prototype.hasOwnProperty.call(papersByProvince, activeProvince.id);

  const banksIndex = banksByProvince[activeProvince.id] ?? null;
  const banksError = banksLoadState.provinceId === activeProvince.id ? banksLoadState.error : '';
  const banksLoading =
    banksLoadState.provinceId === activeProvince.id
      ? banksLoadState.loading
      : hasProvinceCapability(activeProvince, 'hasBanks') &&
        !Object.prototype.hasOwnProperty.call(banksByProvince, activeProvince.id);

  const kaoqingData = kaoqingByProvince[activeProvince.id] ?? null;
  const kaoqingError = kaoqingLoadState.provinceId === activeProvince.id ? kaoqingLoadState.error : '';
  const kaoqingLoading =
    kaoqingLoadState.provinceId === activeProvince.id
      ? kaoqingLoadState.loading
      : activeTab === 'kaoqing' &&
        hasProvinceCapability(activeProvince, 'hasKaoqing') &&
        !Object.prototype.hasOwnProperty.call(kaoqingByProvince, activeProvince.id);

  const examTrendsData = trendsByProvince[activeProvince.id] ?? null;
  const examTrendsError = trendsLoadState.provinceId === activeProvince.id ? trendsLoadState.error : '';
  const examTrendsLoading =
    trendsLoadState.provinceId === activeProvince.id
      ? trendsLoadState.loading
      : activeTab === 'kaoqing' &&
        hasProvinceCapability(activeProvince, 'hasTrends') &&
        !Object.prototype.hasOwnProperty.call(trendsByProvince, activeProvince.id);

  const enabledSponsorChannels = useMemo(() => getEnabledSponsorChannels(SPONSOR_CONFIG), []);

  const desktopNavItems = useMemo(
    () => [
      { id: 'practice', label: '刷题', mobileLabel: '刷题', Icon: IconBook },
      { id: 'review', label: '复盘', mobileLabel: '复盘', Icon: IconChart },
      { id: 'kaoqing', label: `${activeProvince.shortName}考情`, mobileLabel: '考情', Icon: IconCompass },
      { id: 'settings', label: '设置', mobileLabel: '设置', Icon: IconSettings },
    ],
    [activeProvince.shortName]
  );

  // 桌面与手机端主导航统一 4 Tab；「投喂作者」独立高亮置于顶栏右侧
  const mobileNavItems = desktopNavItems;

  // 桌面端顶部导航滑动指示器
  const navListRef = useRef(null);
  const navBtnRefs = useRef({});
  const [navIndicator, setNavIndicator] = useState({ left: 0, width: 0, ready: false });

  const notify = useCallback((message, type = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const refreshInstalledPacks = useCallback(async () => {
    try {
      const list = await listInstalledPacks();
      setInstalledPacks(indexInstalledPacks(list));
    } catch {
      // 降级忽略
    }
  }, []);

  const handleCheckUpdate = useCallback(
    async ({ silent = false } = {}) => {
      setUpdateState((prev) => ({ ...prev, status: 'checking' }));
      const res = await checkForAppUpdate({ currentVersion: appVersion, runtime: clientRuntime });
      if (res.ok) {
        setUpdateState({ status: 'done', result: res });
        if (!silent) {
          if (res.hasUpdate) {
            notify(`发现新版本 ${res.latestTag}`, 'info');
          } else {
            notify(`当前已是最新版本（v${res.currentVersion}）`, 'success');
          }
        }
      } else {
        setUpdateState({ status: 'error', result: res });
        if (!silent) {
          notify(res.message || '检查更新失败，请稍后重试', 'error');
        }
      }
      return res;
    },
    [appVersion, clientRuntime, notify]
  );

  const handleDismissUpdate = useCallback((tag) => {
    setDismissedUpdateTag(tag);
    setDismissedUpdateTagState(tag);
  }, []);

  const handleDismissSponsorFab = useCallback(() => {
    setSponsorFabDismissed(true);
    setSponsorFabDismissedState(true);
  }, []);

  const handleGoSupport = useCallback(() => {
    setActiveTab('support');
    window.scrollTo({ top: 0 });
  }, []);

  // 原生客户端（EXE / APK）启动后延迟静默检查一次更新
  useEffect(() => {
    if (clientRuntime === 'web') return undefined;
    const timer = setTimeout(() => {
      handleCheckUpdate({ silent: true });
    }, 2500);
    return () => clearTimeout(timer);
  }, [clientRuntime, handleCheckUpdate]);

  // 应用阅读字号与页面标题
  useEffect(() => {
    const fs = settings?.ui?.fontSize || 'md';
    document.documentElement.setAttribute('data-font-size', fs);
  }, [settings?.ui?.fontSize]);

  useEffect(() => {
    document.title = `省考小助手 · ${activeProvince.shortName}省考刷题与考情`;
  }, [activeProvince.shortName]);

  // 测量桌面导航指示器
  useLayoutEffect(() => {
    if (activeSession) return undefined;
    const measure = () => {
      const btn = navBtnRefs.current[activeTab];
      const container = navListRef.current;
      if (!btn || !container) {
        setNavIndicator((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      setNavIndicator({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
      });
    };
    measure();
    if (typeof ResizeObserver !== 'undefined' && navListRef.current) {
      const ro = new ResizeObserver(measure);
      ro.observe(navListRef.current);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeTab, activeSession, activeProvince.shortName]);

  // 刷新本地存储数据
  const refreshLocalState = useCallback(async () => {
    const [cp, atts, wb, cfg] = await Promise.all([
      listCustomPapers(),
      listAttempts(),
      listWrongQuestions(),
      getSettings(),
    ]);
    setCustomPapers(cp);
    setAttempts(atts);
    setWrongQuestions(wb);
    setSettings(cfg);
    return cfg;
  }, []);

  // 启动时加载本地状态与已安装离线题库包元数据
  useEffect(() => {
    let cancelled = false;
    Promise.all([refreshLocalState(), refreshInstalledPacks()]).finally(() => {
      if (!cancelled) setSettingsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshLocalState, refreshInstalledPacks]);

  // 加载多省注册表（统一走 dataLoader，支持本地与远端源回退）
  useEffect(() => {
    if (!settingsReady) return undefined;
    let cancelled = false;
    loadProvinceJson(PROVINCES_INDEX_PATH, { baseUrl: packBaseUrl })
      .then((raw) => {
        if (!cancelled) {
          setProvincesIndex(normalizeProvincesIndex(raw));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProvincesIndex((prev) => prev || DEFAULT_PROVINCES_INDEX);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [settingsReady, packBaseUrl]);

  // 自定义远端源地址变更时清理内存重资产缓存，立即使用新源
  const prevPackBaseUrlRef = useRef(null);
  useEffect(() => {
    if (!settingsReady) return;
    if (prevPackBaseUrlRef.current === null) {
      prevPackBaseUrlRef.current = packBaseUrl;
      return;
    }
    if (prevPackBaseUrlRef.current !== packBaseUrl) {
      prevPackBaseUrlRef.current = packBaseUrl;
      papersIndexCacheRef.current.clear();
      banksIndexCacheRef.current.clear();
      paperCacheRef.current.clear();
      bankCacheRef.current.clear();
      setPapersByProvince({});
      setBanksByProvince({});
      setPackRevision((r) => r + 1);
    }
  }, [settingsReady, packBaseUrl]);

  // 按省份加载内置试卷索引（统一走 dataLoader：离线包优先 → 本地 → 远端回退）
  const loadPaperIndex = useCallback(
    async (province = activeProvince, { force = false } = {}) => {
      const pid = province.id;
      const relPath = resolveProvinceDataPath(province, 'papersIndex');
      if (!relPath || !hasProvinceCapability(province, 'hasPapers')) {
        setPapersByProvince((prev) => (prev[pid] ? prev : { ...prev, [pid]: [] }));
        if (activeProvinceIdRef.current === pid) {
          setPapersLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      if (!force && papersIndexCacheRef.current.has(pid)) {
        const cached = papersIndexCacheRef.current.get(pid);
        setPapersByProvince((prev) => (prev[pid] === cached ? prev : { ...prev, [pid]: cached }));
        if (activeProvinceIdRef.current === pid) {
          setPapersLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      setPapersLoadState({ provinceId: pid, loading: true, error: '' });
      try {
        const json = await loadProvinceJson(relPath, {
          provinceId: pid,
          baseUrl: packBaseUrl,
        });
        const papers = Array.isArray(json?.papers) ? json.papers : [];
        papersIndexCacheRef.current.set(pid, papers);
        setPapersByProvince((prev) => ({ ...prev, [pid]: papers }));
        if (activeProvinceIdRef.current === pid) {
          setPapersLoadState({ provinceId: pid, loading: false, error: '' });
        }
      } catch (err) {
        if (activeProvinceIdRef.current === pid) {
          setPapersLoadState({
            provinceId: pid,
            loading: false,
            error: `无法读取${province.shortName}试卷索引（${err.message}）`,
          });
        }
      }
    },
    [activeProvince, packBaseUrl]
  );

  // 按省份加载跨年题型专项题库索引
  const loadBanksIndex = useCallback(
    async (province = activeProvince, { force = false } = {}) => {
      const pid = province.id;
      const relPath = resolveProvinceDataPath(province, 'banksIndex');
      if (!relPath || !hasProvinceCapability(province, 'hasBanks')) {
        setBanksByProvince((prev) =>
          Object.prototype.hasOwnProperty.call(prev, pid) ? prev : { ...prev, [pid]: null }
        );
        if (activeProvinceIdRef.current === pid) {
          setBanksLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      if (!force && banksIndexCacheRef.current.has(pid)) {
        const cached = banksIndexCacheRef.current.get(pid);
        setBanksByProvince((prev) => (prev[pid] === cached ? prev : { ...prev, [pid]: cached }));
        if (activeProvinceIdRef.current === pid) {
          setBanksLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      setBanksLoadState({ provinceId: pid, loading: true, error: '' });
      try {
        const json = await loadProvinceJson(relPath, {
          provinceId: pid,
          baseUrl: packBaseUrl,
        });
        banksIndexCacheRef.current.set(pid, json);
        setBanksByProvince((prev) => ({ ...prev, [pid]: json }));
        if (activeProvinceIdRef.current === pid) {
          setBanksLoadState({ provinceId: pid, loading: false, error: '' });
        }
      } catch (err) {
        if (activeProvinceIdRef.current === pid) {
          setBanksLoadState({
            provinceId: pid,
            loading: false,
            error: `无法读取${province.shortName}专项题库索引（${err.message}）`,
          });
        }
      }
    },
    [activeProvince, packBaseUrl]
  );

  // 按需加载并缓存模块题库
  const loadModuleBank = useCallback(
    async (sectionId) => {
      if (!sectionId) throw new Error('缺少题库模块标识');
      const cacheKey = `${activeProvince.id}::${sectionId}`;
      if (bankCacheRef.current.has(cacheKey)) {
        return bankCacheRef.current.get(cacheKey);
      }
      const modMeta = (banksIndex?.modules || []).find((m) => m.id === sectionId);
      const filePath = modMeta?.file || `data/banks/${sectionId}.json`;
      const bankData = await loadProvinceJson(filePath, {
        provinceId: activeProvince.id,
        baseUrl: packBaseUrl,
      });
      bankCacheRef.current.set(cacheKey, bankData);
      return bankData;
    },
    [banksIndex, activeProvince.id, packBaseUrl]
  );

  // 按省份加载考情数据
  const loadKaoqing = useCallback(
    async (province = activeProvince, { force = false } = {}) => {
      const pid = province.id;
      const relPath = resolveProvinceDataPath(province, 'kaoqing');
      if (!relPath || !hasProvinceCapability(province, 'hasKaoqing')) {
        setKaoqingByProvince((prev) =>
          Object.prototype.hasOwnProperty.call(prev, pid) ? prev : { ...prev, [pid]: null }
        );
        if (activeProvinceIdRef.current === pid) {
          setKaoqingLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      if (!force && kaoqingCacheRef.current.has(pid)) {
        const cached = kaoqingCacheRef.current.get(pid);
        setKaoqingByProvince((prev) => (prev[pid] === cached ? prev : { ...prev, [pid]: cached }));
        if (activeProvinceIdRef.current === pid) {
          setKaoqingLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      setKaoqingLoadState({ provinceId: pid, loading: true, error: '' });
      try {
        const json = await loadProvinceJson(relPath, {
          provinceId: pid,
          baseUrl: packBaseUrl,
        });
        kaoqingCacheRef.current.set(pid, json);
        setKaoqingByProvince((prev) => ({ ...prev, [pid]: json }));
        if (activeProvinceIdRef.current === pid) {
          setKaoqingLoadState({ provinceId: pid, loading: false, error: '' });
        }
      } catch (err) {
        if (activeProvinceIdRef.current === pid) {
          setKaoqingLoadState({
            provinceId: pid,
            loading: false,
            error: `无法读取${province.shortName}考情数据（${err.message}）`,
          });
        }
      }
    },
    [activeProvince, packBaseUrl]
  );

  // 按省份加载命题与考频数据
  const loadExamTrends = useCallback(
    async (province = activeProvince, { force = false } = {}) => {
      const pid = province.id;
      const relPath = resolveProvinceDataPath(province, 'trends');
      if (!relPath || !hasProvinceCapability(province, 'hasTrends')) {
        setTrendsByProvince((prev) =>
          Object.prototype.hasOwnProperty.call(prev, pid) ? prev : { ...prev, [pid]: null }
        );
        if (activeProvinceIdRef.current === pid) {
          setTrendsLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      if (!force && trendsCacheRef.current.has(pid)) {
        const cached = trendsCacheRef.current.get(pid);
        setTrendsByProvince((prev) => (prev[pid] === cached ? prev : { ...prev, [pid]: cached }));
        if (activeProvinceIdRef.current === pid) {
          setTrendsLoadState({ provinceId: pid, loading: false, error: '' });
        }
        return;
      }
      setTrendsLoadState({ provinceId: pid, loading: true, error: '' });
      try {
        const json = await loadProvinceJson(relPath, {
          provinceId: pid,
          baseUrl: packBaseUrl,
        });
        trendsCacheRef.current.set(pid, json);
        setTrendsByProvince((prev) => ({ ...prev, [pid]: json }));
        if (activeProvinceIdRef.current === pid) {
          setTrendsLoadState({ provinceId: pid, loading: false, error: '' });
        }
      } catch (err) {
        if (activeProvinceIdRef.current === pid) {
          setTrendsLoadState({
            provinceId: pid,
            loading: false,
            error: `无法读取${province.shortName}命题考频数据（${err.message}）`,
          });
        }
      }
    },
    [activeProvince, packBaseUrl]
  );

  // 省份或数据源就绪后加载该省题库与专项索引
  useEffect(() => {
    if (!settingsReady) return;
    loadPaperIndex(activeProvince);
    loadBanksIndex(activeProvince);
  }, [settingsReady, activeProvince, loadPaperIndex, loadBanksIndex]);

  useEffect(() => {
    if (!settingsReady) return;
    if (activeTab === 'kaoqing') {
      loadKaoqing(activeProvince);
      loadExamTrends(activeProvince);
    }
  }, [settingsReady, activeTab, activeProvince, loadKaoqing, loadExamTrends]);

  // 存储引擎状态订阅 + 主动申请浏览器持久化存储
  useEffect(() => {
    const unsubscribe = storage.onStatusChange((s) => {
      setStorageStatus((prev) => ({ ...prev, backend: s.backend, fallbackReason: s.fallbackReason }));
    });
    requestPersistentStorage().then((res) => {
      setStorageStatus((prev) => ({ ...prev, persisted: res.supported ? res.persisted : null }));
    });
    return unsubscribe;
  }, []);

  // 本地文件同步：订阅状态并在启动时初始化
  useEffect(() => {
    const unsubscribe = localFileSync.subscribe((s) => setLocalSyncState(s));
    localFileSync.init().catch(() => undefined);
    return unsubscribe;
  }, []);

  // 从本地文件恢复了数据后刷新界面
  const lastRestoredRef = useRef(null);
  useEffect(() => {
    const ts = localSyncState.lastRestoredAt;
    if (ts && ts !== lastRestoredRef.current) {
      lastRestoredRef.current = ts;
      refreshLocalState();
    }
  }, [localSyncState.lastRestoredAt, refreshLocalState]);

  // 卸载时中止仍在进行的离线包下载
  useEffect(() => {
    return () => {
      for (const ctrl of packAbortMapRef.current.values()) {
        try {
          ctrl.abort();
        } catch {
          // ignore
        }
      }
      packAbortMapRef.current.clear();
    };
  }, []);

  const handleUpdateSettings = useCallback(async (partial) => {
    const next = await saveSettings(partial);
    setSettings(next);
  }, []);

  // 全局省份切换：持久化并重置跨省失效的地市筛选
  const handleSelectProvince = useCallback(
    async (nextProvinceId) => {
      if (!nextProvinceId || nextProvinceId === activeProvince.id) return;
      const target = provinces.find((p) => p.id === nextProvinceId);
      await handleUpdateSettings({
        ui: {
          provinceId: nextProvinceId,
          targetCity: '全部',
        },
      });
      if (target) {
        notify(`已切换至${target.shortName}考区`, 'info');
      }
    },
    [activeProvince.id, provinces, handleUpdateSettings, notify]
  );

  // 下载或更新指定省份的离线题库包
  const handleDownloadPack = useCallback(
    async (province) => {
      if (!province?.id) return;
      const pid = province.id;
      if (packAbortMapRef.current.has(pid)) return;

      const controller = new AbortController();
      packAbortMapRef.current.set(pid, controller);
      setPackDownloads((prev) => ({
        ...prev,
        [pid]: {
          status: 'downloading',
          progress: {
            phase: 'manifest',
            completedFiles: 0,
            totalFiles: province.packMeta?.totalFiles || 0,
            loadedBytes: 0,
            totalBytes: province.packMeta?.totalBytes || 0,
            percent: 0,
          },
        },
      }));

      try {
        const res = await downloadProvincePack(province, {
          baseUrl: packBaseUrl,
          concurrency: 4,
          retries: 2,
          signal: controller.signal,
          onProgress: (progress) => {
            setPackDownloads((prev) => ({
              ...prev,
              [pid]: { status: 'downloading', progress },
            }));
          },
        });

        if (res.ok) {
          await refreshInstalledPacks();
          papersIndexCacheRef.current.delete(pid);
          banksIndexCacheRef.current.delete(pid);
          paperCacheRef.current.clear();
          bankCacheRef.current.clear();
          setPackUpdates((prev) => {
            const next = { ...prev };
            delete next[pid];
            return next;
          });
          setPackRevision((r) => r + 1);
          if (activeProvinceIdRef.current === pid) {
            loadPaperIndex(province, { force: true });
            loadBanksIndex(province, { force: true });
          }
          notify(
            `已离线缓存${province.shortName}题库包（${formatBytes(res.totalBytes)}）`,
            'success'
          );
        } else if (res.cancelled) {
          notify(`已取消${province.shortName}离线包下载`, 'info');
        } else {
          notify(res.error || `${province.shortName}离线包下载失败`, 'error');
        }
      } catch (err) {
        notify(err?.message || `${province.shortName}离线包下载失败`, 'error');
      } finally {
        packAbortMapRef.current.delete(pid);
        setPackDownloads((prev) => {
          const next = { ...prev };
          delete next[pid];
          return next;
        });
      }
    },
    [packBaseUrl, refreshInstalledPacks, loadPaperIndex, loadBanksIndex, notify]
  );

  const handleCancelPackDownload = useCallback((provinceId) => {
    const ctrl = packAbortMapRef.current.get(provinceId);
    if (ctrl) {
      ctrl.abort();
    }
  }, []);

  const handleCheckPackUpdate = useCallback(
    async (province) => {
      if (!province?.id) return;
      const pid = province.id;
      setPackChecking((prev) => ({ ...prev, [pid]: true }));
      try {
        const res = await checkPackUpdate(province, { baseUrl: packBaseUrl });
        setPackUpdates((prev) => ({ ...prev, [pid]: res }));
        if (!res.ok) {
          notify(res.error || `检查${province.shortName}题库更新失败`, 'error');
        } else if (res.hasUpdate) {
          notify(`发现${province.shortName}题库新版本（${res.remoteVersion}）`, 'info');
        } else {
          notify(`${province.shortName}离线题库已是最新`, 'success');
        }
      } finally {
        setPackChecking((prev) => ({ ...prev, [pid]: false }));
      }
    },
    [packBaseUrl, notify]
  );

  const handleDeletePack = useCallback(
    async (province) => {
      if (!province?.id) return;
      const pid = province.id;
      try {
        await deleteProvincePack(pid);
        await refreshInstalledPacks();
        papersIndexCacheRef.current.delete(pid);
        banksIndexCacheRef.current.delete(pid);
        paperCacheRef.current.clear();
        bankCacheRef.current.clear();
        setPackUpdates((prev) => {
          const next = { ...prev };
          delete next[pid];
          return next;
        });
        setPackRevision((r) => r + 1);
        notify(`已清理${province.shortName}离线题库缓存`, 'info');
      } catch (err) {
        notify(err?.message || '清理离线缓存失败', 'error');
      }
    },
    [refreshInstalledPacks, notify]
  );

  // 获取完整试卷内容（支持内置 JSON 通过 dataLoader 离线/在线按需读取，以及自导试卷）
  const resolveFullPaper = useCallback(
    async (paperMeta) => {
      if (!paperMeta) return null;
      if (Array.isArray(paperMeta.questions) || Array.isArray(paperMeta.tasks)) {
        return paperMeta;
      }
      if (paperCacheRef.current.has(paperMeta.id)) {
        return paperCacheRef.current.get(paperMeta.id);
      }
      if (!paperMeta.file) {
        throw new Error('试卷缺少数据文件路径');
      }
      const fullPaper = await loadProvinceJson(paperMeta.file, {
        provinceId: activeProvince.id,
        baseUrl: packBaseUrl,
      });
      paperCacheRef.current.set(paperMeta.id, fullPaper);
      return fullPaper;
    },
    [activeProvince.id, packBaseUrl]
  );

  const handleOpenPaper = useCallback(
    async (paperMeta, explicitDraft = null) => {
      if (openingPaperId) return;
      setOpeningPaperId(paperMeta.id);
      try {
        const fullPaper = await resolveFullPaper(paperMeta);
        const draft = explicitDraft || (await getLatestDraft(fullPaper.id));
        setActiveSession({ paper: fullPaper, draft });
        window.scrollTo({ top: 0 });
      } catch (err) {
        notify(err?.message || '打开试卷失败', 'error');
      } finally {
        setOpeningPaperId(null);
      }
    },
    [openingPaperId, resolveFullPaper, notify]
  );

  // 启动跨年份题型专项与乱序训练
  const handleStartTopicPractice = useCallback(
    async (config, { excludeUids = [] } = {}) => {
      if (startingTopic) return;
      setStartingTopic(true);
      try {
        const bankData = await loadModuleBank(config.sectionId);
        const attemptedUids = config.prioritizeUnseen ? await getAttemptedQuestionUids() : [];

        const buildOpts = {
          sectionId: config.sectionId,
          sectionName: config.sectionName || bankData.name,
          subType: config.subType || 'all',
          knowledgePoint: config.knowledgePoint || 'all',
          yearRange: config.yearRange || 'all',
          count: Number(config.count) || 20,
          order: config.order || 'shuffle',
          prioritizeUnseen: Boolean(config.prioritizeUnseen),
          attemptedUids,
          excludeUids,
        };

        let virtualPaper = buildTopicPracticePaper(bankData, buildOpts);
        if (!virtualPaper && excludeUids.length > 0) {
          virtualPaper = buildTopicPracticePaper(bankData, { ...buildOpts, excludeUids: [] });
          if (virtualPaper) {
            notify('当前题池已完成一轮，已重新全量乱序抽题', 'info');
          }
        }

        if (!virtualPaper) {
          notify('当前筛选条件下暂无可用题目，请放宽年份或题型筛选', 'info');
          return;
        }

        virtualPaperCacheRef.current.set(virtualPaper.id, virtualPaper);
        setActiveSession({ paper: virtualPaper, draft: null });
        window.scrollTo({ top: 0 });
      } catch (err) {
        notify(err?.message || '启动专项训练失败', 'error');
      } finally {
        setStartingTopic(false);
      }
    },
    [startingTopic, loadModuleBank, notify]
  );

  // 交卷后「换一批乱序再刷」
  const handleRestartTopic = useCallback(
    async (currentPaper) => {
      const cfg = currentPaper?.topicConfig;
      if (!cfg?.sectionId) {
        notify('当前训练缺少题库配置，请返回题库重新抽题', 'info');
        return;
      }
      const excludeUids = (currentPaper.questions || []).map((q) => q.uid).filter(Boolean);
      await handleStartTopicPractice(
        {
          sectionId: cfg.sectionId,
          sectionName: cfg.sectionName,
          subType: cfg.subType || 'all',
          knowledgePoint: cfg.knowledgePoint || 'all',
          yearRange: cfg.yearRange || 'all',
          count: cfg.requestedCount || currentPaper.questions?.length || 20,
          order: 'shuffle',
          prioritizeUnseen: Boolean(cfg.prioritizeUnseen),
        },
        { excludeUids }
      );
    },
    [handleStartTopicPractice, notify]
  );

  const canResumeDraft = useCallback(
    (draft) => {
      if (!draft?.paperId) return false;
      if (builtInPapers.some((p) => p.id === draft.paperId)) return true;
      if (customPapers.some((p) => p.id === draft.paperId)) return true;
      if (virtualPaperCacheRef.current.has(draft.paperId)) return true;
      if (
        draft.mode === 'topic' &&
        draft.topicConfig?.sectionId &&
        hasProvinceCapability(activeProvince, 'hasBanks')
      ) {
        return true;
      }
      return false;
    },
    [builtInPapers, customPapers, activeProvince]
  );

  const handleResumeDraft = useCallback(
    async (draft) => {
      if (!draft) return;
      const cachedVirtual = virtualPaperCacheRef.current.get(draft.paperId);
      if (cachedVirtual) {
        setActiveSession({ paper: cachedVirtual, draft });
        window.scrollTo({ top: 0 });
        return;
      }
      const targetMeta =
        builtInPapers.find((p) => p.id === draft.paperId) ||
        customPapers.find((p) => p.id === draft.paperId);
      if (targetMeta) {
        await handleOpenPaper(targetMeta, draft);
        return;
      }
      if (draft.mode === 'topic' && draft.topicConfig?.sectionId) {
        notify('专项会话已过期，已按原配置抽取新一批题目', 'info');
        await handleStartTopicPractice({
          sectionId: draft.topicConfig.sectionId,
          sectionName: draft.topicConfig.sectionName,
          subType: draft.topicConfig.subType || 'all',
          knowledgePoint: draft.topicConfig.knowledgePoint || 'all',
          yearRange: draft.topicConfig.yearRange || 'all',
          count: draft.topicConfig.requestedCount || 20,
          order: draft.topicConfig.order || 'shuffle',
          prioritizeUnseen: Boolean(draft.topicConfig.prioritizeUnseen),
        });
        return;
      }
      notify('未找到对应草稿的原试卷，可能为其他考区或已删除试卷', 'info');
    },
    [builtInPapers, customPapers, handleOpenPaper, handleStartTopicPractice, notify]
  );

  const handleStartWrongBook = useCallback(
    async (filters) => {
      const virtualPaper = await buildWrongBookPaper(filters);
      if (!virtualPaper) {
        notify('当前筛选条件下没有可重刷的错题', 'info');
        return;
      }
      virtualPaperCacheRef.current.set(virtualPaper.id, virtualPaper);
      setActiveSession({ paper: virtualPaper, draft: null });
      window.scrollTo({ top: 0 });
    },
    [notify]
  );

  const handleSaveImportedPaper = useCallback(
    async (paper, { startImmediately } = {}) => {
      const saved = await saveCustomPaper(paper);
      await refreshLocalState();
      notify(`已入库「${saved.title}」`, 'success');
      if (startImmediately) {
        setActiveSession({ paper: saved, draft: null });
        window.scrollTo({ top: 0 });
      }
    },
    [refreshLocalState, notify]
  );

  const handleDeleteCustomPaper = useCallback(
    async (paperId) => {
      await deleteCustomPaper(paperId);
      await refreshLocalState();
      notify('已移除该自导试卷', 'info');
    },
    [refreshLocalState, notify]
  );

  const handleSaveDraft = useCallback(async (attempt) => {
    await saveAttempt(attempt);
  }, []);

  const handleSubmitPaper = useCallback(
    async (attempt, paper) => {
      const res = await submitAttempt(attempt, paper);
      await refreshLocalState();
      return res;
    },
    [refreshLocalState]
  );

  const handleExitPractice = useCallback(async () => {
    setActiveSession(null);
    await refreshLocalState();
  }, [refreshLocalState]);

  const handleJumpToKaoqing = useCallback(
    async (scorePayload) => {
      setActiveSession(null);
      setKaoqingScoreOverride({ ...scorePayload, _ts: Date.now() });
      setActiveTab('kaoqing');
      await refreshLocalState();
      window.scrollTo({ top: 0 });
    },
    [refreshLocalState]
  );

  const handleClearApiKey = useCallback(async () => {
    const next = await clearByokKey();
    setSettings(next);
    notify('已从本地清除 API Key', 'success');
  }, [notify]);

  const handleToggleMastered = useCallback(
    async (id, mastered) => {
      await markWrongMastered(id, mastered);
      await refreshLocalState();
      notify(mastered ? '已标记为掌握' : '已移回待攻克错题', 'success');
    },
    [refreshLocalState, notify]
  );

  const handleResetAllData = useCallback(async () => {
    await resetAllData();
    virtualPaperCacheRef.current.clear();
    await refreshLocalState();
    notify('已重置全部本地数据', 'info');
  }, [refreshLocalState, notify]);

  const latestXingceScore = useMemo(() => {
    const found = attempts.find(
      (a) => a.status === 'submitted' && a.subject === 'xingce' && typeof a.totalScore === 'number'
    );
    return found ? found.totalScore : null;
  }, [attempts]);

  const latestShenlunScore = useMemo(() => {
    const found = attempts.find(
      (a) => a.status === 'submitted' && a.subject === 'shenlun' && typeof a.totalScore === 'number'
    );
    return found ? found.totalScore : null;
  }, [attempts]);

  const content = activeSession?.paper ? (
    (() => {
      const isShenlun = activeSession.paper.subject === 'shenlun';
      const sessionKey = `${activeSession.paper.id}_${activeSession.draft?.id || 'fresh'}`;
      return (
        <>
          {isShenlun ? (
            <ShenlunPracticeView
              key={sessionKey}
              paper={activeSession.paper}
              initialDraft={activeSession.draft}
              settings={settings}
              onSaveDraft={handleSaveDraft}
              onSubmitPaper={handleSubmitPaper}
              onExit={handleExitPractice}
              onGoSettings={async () => {
                setActiveSession(null);
                setActiveTab('settings');
                await refreshLocalState();
              }}
              onNotify={notify}
            />
          ) : (
            <XingcePracticeView
              key={sessionKey}
              paper={activeSession.paper}
              initialDraft={activeSession.draft}
              settings={settings}
              onSaveDraft={handleSaveDraft}
              onSubmitPaper={handleSubmitPaper}
              onExit={handleExitPractice}
              onRestartTopic={handleRestartTopic}
              onJumpToKaoqing={handleJumpToKaoqing}
              onNotify={notify}
            />
          )}
          <ToastStack toasts={toasts} />
        </>
      );
    })()
  ) : (
    <div className="app-shell">
      {/* 顶部极简导航栏 + 省份快捷切换 */}
      <header className="top-nav">
        <div className="top-nav-inner">
          <div className="top-nav-left">
            <button
              type="button"
              className="brand"
              onClick={() => setActiveTab('practice')}
            >
              <span className="brand-mark">{activeProvince.shortName.slice(0, 1)}</span>
              <span>省考小助手</span>
            </button>

            {provinces.length > 1 && (
              <div className="province-switcher" role="group" aria-label="切换省份考区">
                {provinces.map((prov) => {
                  const isActive = prov.id === activeProvince.id;
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      className={`province-switcher-btn ${isActive ? 'is-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => handleSelectProvince(prov.id)}
                    >
                      {prov.shortName}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <nav className="desktop-nav-tabs" aria-label="一级导航" ref={navListRef}>
            {navIndicator.ready && (
              <span
                className="desktop-nav-indicator"
                style={{
                  width: `${navIndicator.width}px`,
                  transform: `translateX(${navIndicator.left}px)`,
                }}
              />
            )}
            {desktopNavItems.map(({ id, label, Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  ref={(el) => {
                    navBtnRefs.current[id] = el;
                  }}
                  className={`desktop-nav-tab ${isActive ? 'is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveTab(id)}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="top-nav-right">
            {enabledSponsorChannels.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm top-nav-sponsor-btn ${activeTab === 'support' ? 'is-active' : ''}`}
                aria-current={activeTab === 'support' ? 'page' : undefined}
                onClick={() => {
                  setActiveTab('support');
                  window.scrollTo({ top: 0 });
                }}
              >
                <IconCoffee size={14} />
                <span>{SPONSOR_CONFIG.title}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setImportOpen(true)}
            >
              <IconPlus size={14} />
              导入试卷
            </button>
          </div>
        </div>
      </header>

      {/* 主页面内容 */}
      <main className="main-container">
        {storageStatus.backend !== 'indexeddb' && (
          <div className="storage-warn-banner" role="alert">
            <div className="storage-warn-banner-text">
              <strong>当前为内存模式，刷新或关闭页面后作答记录会丢失</strong>
              <span className="storage-warn-banner-meta">
                {storageStatus.fallbackReason
                  ? `原因：${storageStatus.fallbackReason}`
                  : '浏览器限制了本地数据库（常见于无痕模式或禁用站点数据）。请改用普通窗口或导出备份。'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setActiveTab('settings')}
            >
              去导出备份
            </button>
          </div>
        )}

        {updateState.result?.ok &&
          updateState.result.hasUpdate &&
          dismissedUpdateTag !== updateState.result.latestTag && (
            <div className="update-banner" role="status" aria-live="polite">
              <div className="update-banner-text">
                <strong>发现新版本 {updateState.result.latestTag}</strong>
                <span className="update-banner-meta">
                  （当前 v{updateState.result.currentVersion}）
                </span>
              </div>
              <div className="update-banner-actions">
                <a
                  href={updateState.result.recommendedAsset?.url || updateState.result.downloadPageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  立即下载
                </a>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setActiveTab('settings')}
                >
                  查看详情
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => handleDismissUpdate(updateState.result.latestTag)}
                >
                  忽略
                </button>
              </div>
            </div>
          )}

        {activeTab === 'practice' && (
          <HomeView
            activeProvince={activeProvince}
            provinces={provinces}
            onSelectProvince={handleSelectProvince}
            builtInPapers={builtInPapers}
            customPapers={customPapers}
            attempts={attempts}
            loading={papersLoading}
            error={papersError}
            banksIndex={banksIndex}
            banksLoading={banksLoading}
            banksError={banksError}
            startingTopic={startingTopic}
            openingPaperId={openingPaperId}
            canResumeDraft={canResumeDraft}
            installedPack={installedPacks[activeProvince.id] || null}
            packDownload={packDownloads[activeProvince.id] || null}
            onDownloadPack={() => handleDownloadPack(activeProvince)}
            onCancelPackDownload={() => handleCancelPackDownload(activeProvince.id)}
            onRetryLoad={() => loadPaperIndex(activeProvince, { force: true })}
            onRetryBanks={() => loadBanksIndex(activeProvince, { force: true })}
            onOpenPaper={handleOpenPaper}
            onStartTopicPractice={handleStartTopicPractice}
            onOpenImport={() => setImportOpen(true)}
            onDeleteCustomPaper={handleDeleteCustomPaper}
            onResumeDraft={handleResumeDraft}
            onGoKaoqing={() => setActiveTab('kaoqing')}
          />
        )}

        {activeTab === 'review' && (
          <ReviewView
            attempts={attempts}
            wrongQuestions={wrongQuestions}
            provinceName={activeProvince.shortName}
            onStartWrongBook={handleStartWrongBook}
            onToggleMastered={handleToggleMastered}
            onGoPractice={() => setActiveTab('practice')}
            onJumpToKaoqing={handleJumpToKaoqing}
          />
        )}

        {activeTab === 'kaoqing' && (
          <KaoqingView
            activeProvince={activeProvince}
            provinces={provinces}
            onSelectProvince={handleSelectProvince}
            kaoqingData={kaoqingData}
            loading={kaoqingLoading}
            error={kaoqingError}
            onRetry={() => loadKaoqing(activeProvince, { force: true })}
            latestXingceScore={latestXingceScore}
            latestShenlunScore={latestShenlunScore}
            scoreOverride={kaoqingScoreOverride}
            defaultCity={settings?.ui?.targetCity || '全部'}
            examTrendsData={examTrendsData}
            examTrendsLoading={examTrendsLoading}
            examTrendsError={examTrendsError}
            onRetryExamTrends={() => loadExamTrends(activeProvince, { force: true })}
            onStartTopicPractice={handleStartTopicPractice}
            startingTopic={startingTopic}
            onGoShenlunPractice={() => setActiveTab('practice')}
            onOpenImport={() => setImportOpen(true)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            activeProvince={activeProvince}
            provinces={provinces}
            kaoqingData={kaoqingData}
            onSelectProvince={handleSelectProvince}
            installedPacks={installedPacks}
            packDownloads={packDownloads}
            packUpdates={packUpdates}
            packChecking={packChecking}
            onDownloadPack={handleDownloadPack}
            onCancelPackDownload={handleCancelPackDownload}
            onCheckPackUpdate={handleCheckPackUpdate}
            onDeletePack={handleDeletePack}
            storageBackend={storageStatus.backend === 'indexeddb' ? 'IndexedDB（持久化）' : '内存降级'}
            storageStatus={storageStatus}
            localSync={localFileSync}
            localSyncState={localSyncState}
            appVersion={appVersion}
            clientRuntime={clientRuntime}
            updateState={updateState}
            onCheckUpdate={handleCheckUpdate}
            onUpdateSettings={handleUpdateSettings}
            onClearApiKey={handleClearApiKey}
            onExportBackup={exportAllBackup}
            onImportBackup={async (text, opts) => {
              const res = await importAllBackup(text, opts);
              await refreshLocalState();
              return res;
            }}
            onResetAllData={handleResetAllData}
            onGoSupport={handleGoSupport}
            onNotify={notify}
          />
        )}

        {activeTab === 'support' && <SupportView />}
      </main>

      {/* 手机端底部固定 4 Tab 导航栏（保留安全区适配） */}
      <nav className="bottom-nav" aria-label="移动端主导航">
        {mobileNavItems.map(({ id, mobileLabel, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              className={`bottom-nav-item ${isActive ? 'is-active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                setActiveTab(id);
                window.scrollTo({ top: 0 });
              }}
            >
              <Icon size={20} />
              <span>{mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* 右下角「投喂作者」快捷浮窗（独立页、收起后与沉浸刷题模式自动隐藏） */}
      {activeTab !== 'support' && !sponsorFabDismissed && enabledSponsorChannels.length > 0 && (
        <SponsorFab
          onOpen={() => setSponsorModalOpen(true)}
          onDismiss={handleDismissSponsorFab}
        />
      )}

      {/* 快捷赞赏弹窗 */}
      <SponsorQuickModal
        open={sponsorModalOpen}
        onClose={() => setSponsorModalOpen(false)}
        onViewFullPage={handleGoSupport}
      />

      {/* 导入与可视化校对弹窗 */}
      <PaperImportModal
        open={importOpen}
        provinceName={activeProvince.shortName}
        onClose={() => setImportOpen(false)}
        onSavePaper={handleSaveImportedPaper}
      />

      <ToastStack toasts={toasts} />
    </div>
  );

  return (
    <PackAssetProvider
      baseUrl={packBaseUrl}
      packRevision={packRevision}
      hasInstalledPack={hasAnyInstalledPack}
    >
      {content}
    </PackAssetProvider>
  );
}

export default App;
