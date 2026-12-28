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
import { createLocalFileSync } from './core/localFileSync.js';
import { buildTopicPracticePaper } from './core/training.js';
import {
  checkForAppUpdate,
  getAppVersion,
  getClientRuntime,
  getDismissedUpdateTag,
  setDismissedUpdateTag,
} from './core/updater.js';
import { HomeView } from './views/HomeView.jsx';
import { XingcePracticeView } from './views/XingcePracticeView.jsx';
import { ShenlunPracticeView } from './views/ShenlunPracticeView.jsx';
import { ReviewView } from './views/ReviewView.jsx';
import { KaoqingView } from './views/KaoqingView.jsx';
import { SettingsView } from './views/SettingsView.jsx';
import { PaperImportModal } from './components/PaperImportModal.jsx';
import { ToastStack } from './components/UI.jsx';
import {
  IconBook,
  IconChart,
  IconCompass,
  IconPlus,
  IconSettings,
} from './components/Icons.jsx';

const NAV_ITEMS = [
  { id: 'practice', label: '刷题', mobileLabel: '刷题', Icon: IconBook },
  { id: 'review', label: '复盘', mobileLabel: '复盘', Icon: IconChart },
  { id: 'kaoqing', label: '福建考情', mobileLabel: '考情', Icon: IconCompass },
  { id: 'settings', label: '设置', mobileLabel: '设置', Icon: IconSettings },
];

function resolveRelativeDataUrl(filePath) {
  const cleaned = String(filePath || '').replace(/^\/+/, '');
  return `./${cleaned}`;
}

// 本地文件自动落盘同步控制器（桌面端自动写 JSON / 浏览器绑定本地文件）
const localFileSync = createLocalFileSync({ storage });

export function App() {
  const [activeTab, setActiveTab] = useState('practice');
  const [importOpen, setImportOpen] = useState(false);

  // 内置题库、跨年专项题库索引与考情数据状态
  const [builtInPapers, setBuiltInPapers] = useState([]);
  const [papersLoading, setPapersLoading] = useState(true);
  const [papersError, setPapersError] = useState('');

  const [banksIndex, setBanksIndex] = useState(null);
  const [banksLoading, setBanksLoading] = useState(true);
  const [banksError, setBanksError] = useState('');
  const [startingTopic, setStartingTopic] = useState(false);

  const [kaoqingData, setKaoqingData] = useState(null);
  const [kaoqingLoading, setKaoqingLoading] = useState(false);
  const [kaoqingError, setKaoqingError] = useState('');

  const [examTrendsData, setExamTrendsData] = useState(null);
  const [examTrendsLoading, setExamTrendsLoading] = useState(false);
  const [examTrendsError, setExamTrendsError] = useState('');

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

  // 轻提示队列与缓存
  const [toasts, setToasts] = useState([]);
  const paperCacheRef = useRef(new Map());
  const bankCacheRef = useRef(new Map());
  const virtualPaperCacheRef = useRef(new Map());

  // 轻量级客户端更新检查状态
  const appVersion = useMemo(() => getAppVersion(), []);
  const clientRuntime = useMemo(() => getClientRuntime(), []);
  const [updateState, setUpdateState] = useState({ status: 'idle', result: null });
  const [dismissedUpdateTag, setDismissedUpdateTagState] = useState(() => getDismissedUpdateTag());

  // 存储引擎状态（含 IndexedDB 降级告警与浏览器持久化授权）与本地文件同步状态
  const [storageStatus, setStorageStatus] = useState(() => ({
    backend: storage.backend,
    fallbackReason: storage.fallbackReason,
    persisted: null,
  }));
  const [localSyncState, setLocalSyncState] = useState(() => localFileSync.getState());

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

  // 原生客户端（EXE / APK）启动后延迟静默检查一次更新
  useEffect(() => {
    if (clientRuntime === 'web') return undefined;
    const timer = setTimeout(() => {
      handleCheckUpdate({ silent: true });
    }, 2500);
    return () => clearTimeout(timer);
  }, [clientRuntime, handleCheckUpdate]);

  // 应用阅读字号偏好到 <html>
  useEffect(() => {
    const fs = settings?.ui?.fontSize || 'md';
    document.documentElement.setAttribute('data-font-size', fs);
  }, [settings?.ui?.fontSize]);

  // 测量桌面导航指示器
  useLayoutEffect(() => {
    if (activeSession) return undefined;
    const measure = () => {
      const btn = navBtnRefs.current[activeTab];
      const container = navListRef.current;
      if (!btn || !container) return;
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
  }, [activeTab, activeSession]);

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
  }, []);

  // 加载内置题库索引
  const loadPaperIndex = useCallback(async () => {
    setPapersLoading(true);
    setPapersError('');
    try {
      const res = await fetch('./data/papers/index.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setBuiltInPapers(Array.isArray(json.papers) ? json.papers : []);
    } catch (err) {
      setPapersError(`无法读取内置试卷索引（${err.message}），请确认 data/papers/index.json 已就绪。`);
    } finally {
      setPapersLoading(false);
    }
  }, []);

  // 加载跨年题型专项题库索引
  const loadBanksIndex = useCallback(async () => {
    setBanksLoading(true);
    setBanksError('');
    try {
      const res = await fetch('./data/banks/index.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setBanksIndex(json);
    } catch (err) {
      setBanksError(`无法读取跨年专项题库索引（${err.message}）`);
    } finally {
      setBanksLoading(false);
    }
  }, []);

  // 按需加载并缓存模块题库 banks/sec*.json
  const loadModuleBank = useCallback(
    async (sectionId) => {
      if (!sectionId) throw new Error('缺少题库模块标识');
      if (bankCacheRef.current.has(sectionId)) {
        return bankCacheRef.current.get(sectionId);
      }
      const modMeta = (banksIndex?.modules || []).find((m) => m.id === sectionId);
      const filePath = modMeta?.file || `data/banks/${sectionId}.json`;
      const res = await fetch(resolveRelativeDataUrl(filePath));
      if (!res.ok) throw new Error(`加载专项题库失败 (HTTP ${res.status})`);
      const bankData = await res.json();
      bankCacheRef.current.set(sectionId, bankData);
      return bankData;
    },
    [banksIndex]
  );

  // 按需加载福建考情数据
  const loadKaoqing = useCallback(async () => {
    setKaoqingLoading(true);
    setKaoqingError('');
    try {
      const res = await fetch('./data/fujian/kaoqing.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setKaoqingData(json);
    } catch (err) {
      setKaoqingError(`无法读取福建考情数据（${err.message}）`);
    } finally {
      setKaoqingLoading(false);
    }
  }, []);

  // 按需加载福建命题与考频数据（与岗位数据并行、互不阻塞）
  const loadExamTrends = useCallback(async () => {
    setExamTrendsLoading(true);
    setExamTrendsError('');
    try {
      const res = await fetch('./data/fujian/exam_trends.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setExamTrendsData(json);
    } catch (err) {
      setExamTrendsError(`无法读取福建命题考频数据（${err.message}）`);
    } finally {
      setExamTrendsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshLocalState();
    loadPaperIndex();
    loadBanksIndex();
  }, [refreshLocalState, loadPaperIndex, loadBanksIndex]);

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

  // 本地文件同步：订阅状态并在启动时初始化（桌面端自动从本地文件合并恢复）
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

  useEffect(() => {
    if (activeTab === 'kaoqing' && !kaoqingData && !kaoqingLoading) {
      loadKaoqing();
    }
  }, [activeTab, kaoqingData, kaoqingLoading, loadKaoqing]);

  useEffect(() => {
    if (activeTab === 'kaoqing' && !examTrendsData && !examTrendsLoading && !examTrendsError) {
      loadExamTrends();
    }
  }, [activeTab, examTrendsData, examTrendsLoading, examTrendsError, loadExamTrends]);

  // 获取完整试卷内容（支持内置 JSON 与自导试卷）
  const resolveFullPaper = useCallback(async (paperMeta) => {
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
    const res = await fetch(resolveRelativeDataUrl(paperMeta.file));
    if (!res.ok) throw new Error(`加载试卷失败 (HTTP ${res.status})`);
    const fullPaper = await res.json();
    paperCacheRef.current.set(paperMeta.id, fullPaper);
    return fullPaper;
  }, []);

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
      if (draft.mode === 'topic' && draft.topicConfig?.sectionId) return true;
      return false;
    },
    [builtInPapers, customPapers]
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
        notify('专项会话已过期，已按原配置为你抽取新一批题目', 'info');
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
      notify('未找到对应草稿的原试卷，可能为已结束的虚拟专项或已删除试卷', 'info');
    },
    [builtInPapers, customPapers, handleOpenPaper, handleStartTopicPractice, notify]
  );

  // 错题重刷虚拟套卷（支持 shuffle 乱序）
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

  const handleUpdateSettings = useCallback(async (partial) => {
    const next = await saveSettings(partial);
    setSettings(next);
  }, []);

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

  // 沉浸刷题模式：隐藏主壳上下导航，释放全部注意力
  if (activeSession?.paper) {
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
  }

  return (
    <div className="app-shell">
      {/* 桌面端极简顶部导航栏 */}
      <header className="top-nav">
        <div className="top-nav-inner">
          <button
            type="button"
            className="brand"
            onClick={() => setActiveTab('practice')}
          >
            <span className="brand-mark">闽</span>
            <span>闽考小助手</span>
            <span className="brand-sub">福建省考刷题与考情</span>
          </button>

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
            {NAV_ITEMS.map(({ id, label, Icon }) => {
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
                  : '浏览器限制了本地数据库（常见于无痕模式或禁用站点数据）。请改用普通窗口，或绑定本地备份文件 / 使用桌面客户端。'}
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
                  忽略此版本
                </button>
              </div>
            </div>
          )}

        {activeTab === 'practice' && (
          <HomeView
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
            onRetryLoad={loadPaperIndex}
            onRetryBanks={loadBanksIndex}
            onOpenPaper={handleOpenPaper}
            onStartTopicPractice={handleStartTopicPractice}
            onOpenImport={() => setImportOpen(true)}
            onDeleteCustomPaper={handleDeleteCustomPaper}
            onResumeDraft={handleResumeDraft}
          />
        )}

        {activeTab === 'review' && (
          <ReviewView
            attempts={attempts}
            wrongQuestions={wrongQuestions}
            onStartWrongBook={handleStartWrongBook}
            onToggleMastered={handleToggleMastered}
            onGoPractice={() => setActiveTab('practice')}
            onJumpToKaoqing={handleJumpToKaoqing}
          />
        )}

        {activeTab === 'kaoqing' && (
          <KaoqingView
            kaoqingData={kaoqingData}
            loading={kaoqingLoading}
            error={kaoqingError}
            onRetry={loadKaoqing}
            latestXingceScore={latestXingceScore}
            latestShenlunScore={latestShenlunScore}
            scoreOverride={kaoqingScoreOverride}
            defaultCity={settings?.ui?.targetCity || '全部'}
            examTrendsData={examTrendsData}
            examTrendsLoading={examTrendsLoading}
            examTrendsError={examTrendsError}
            onRetryExamTrends={loadExamTrends}
            onStartTopicPractice={handleStartTopicPractice}
            startingTopic={startingTopic}
            onGoShenlunPractice={() => setActiveTab('practice')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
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
            onNotify={notify}
          />
        )}
      </main>

      {/* 手机端底部固定 4 Tab 导航栏 */}
      <nav className="bottom-nav" aria-label="移动端主导航">
        {NAV_ITEMS.map(({ id, mobileLabel, Icon }) => {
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

      {/* 导入与可视化校对弹窗 */}
      <PaperImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSavePaper={handleSaveImportedPaper}
      />

      <ToastStack toasts={toasts} />
    </div>
  );
}

export default App;
