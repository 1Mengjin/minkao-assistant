import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  buildWrongBookPaper,
  clearByokKey,
  deleteCustomPaper,
  exportAllBackup,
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
  storage,
  submitAttempt,
} from './core/storage.js';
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

export function App() {
  const [activeTab, setActiveTab] = useState('practice');
  const [importOpen, setImportOpen] = useState(false);

  // 内置题库与考情数据状态
  const [builtInPapers, setBuiltInPapers] = useState([]);
  const [papersLoading, setPapersLoading] = useState(true);
  const [papersError, setPapersError] = useState('');

  const [kaoqingData, setKaoqingData] = useState(null);
  const [kaoqingLoading, setKaoqingLoading] = useState(false);
  const [kaoqingError, setKaoqingError] = useState('');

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

  // 轻提示队列
  const [toasts, setToasts] = useState([]);
  const paperCacheRef = useRef(new Map());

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

  useEffect(() => {
    refreshLocalState();
    loadPaperIndex();
  }, [refreshLocalState, loadPaperIndex]);

  useEffect(() => {
    if (activeTab === 'kaoqing' && !kaoqingData && !kaoqingLoading) {
      loadKaoqing();
    }
  }, [activeTab, kaoqingData, kaoqingLoading, loadKaoqing]);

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

  const handleResumeDraft = useCallback(
    async (draft) => {
      const targetMeta =
        builtInPapers.find((p) => p.id === draft.paperId) ||
        customPapers.find((p) => p.id === draft.paperId);
      if (!targetMeta) {
        notify('未找到对应草稿的原试卷，可能已被删除', 'error');
        return;
      }
      await handleOpenPaper(targetMeta, draft);
    },
    [builtInPapers, customPapers, handleOpenPaper, notify]
  );

  // 行测六模块专项快刷
  const handleOpenModulePractice = useCallback(
    async (sec) => {
      const xingceMeta = builtInPapers.find((p) => p.subject === 'xingce');
      if (!xingceMeta) {
        notify('未找到内置行测试卷', 'error');
        return;
      }
      try {
        const fullPaper = await resolveFullPaper(xingceMeta);
        const matchedQuestions = (fullPaper.questions || []).filter((q) => {
          if (q.sectionId === sec.id) return true;
          const num = Number(q.id);
          return typeof sec.start === 'number' && typeof sec.end === 'number' && num >= sec.start && num <= sec.end;
        });
        if (matchedQuestions.length === 0) {
          notify(`模块「${sec.name}」暂无题目`, 'error');
          return;
        }
        const minQ = Math.min(...matchedQuestions.map((q) => Number(q.id)));
        const maxQ = Math.max(...matchedQuestions.map((q) => Number(q.id)));
        const matchedMaterials = (fullPaper.materials || []).filter(
          (m) => typeof m.start === 'number' && typeof m.end === 'number' && m.end >= minQ && m.start <= maxQ
        );

        const miniPaper = {
          id: `${fullPaper.id}__${sec.id}`,
          sourcePaperId: fullPaper.id,
          sourcePaperTitle: fullPaper.title,
          title: `${sec.name}专项训练（${matchedQuestions.length}题）`,
          shortTitle: `${sec.name}专项`,
          subject: 'xingce',
          mode: 'module',
          durationMinutes: sec.recommendedMinutes || 20,
          totalScore: 100,
          sections: [
            {
              ...sec,
              start: minQ,
              end: maxQ,
            },
          ],
          materials: matchedMaterials,
          questions: matchedQuestions.map((q) => ({
            ...q,
            sourcePaperId: fullPaper.id,
            sourcePaperTitle: fullPaper.title,
            sourceQid: q.id,
          })),
        };
        setActiveSession({ paper: miniPaper, draft: null });
        window.scrollTo({ top: 0 });
      } catch (err) {
        notify(err?.message || '启动专项练习失败', 'error');
      }
    },
    [builtInPapers, resolveFullPaper, notify]
  );

  // 错题重刷虚拟套卷
  const handleStartWrongBook = useCallback(
    async (filters) => {
      const virtualPaper = await buildWrongBookPaper(filters);
      if (!virtualPaper) {
        notify('当前筛选条件下没有可重刷的错题', 'info');
        return;
      }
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

  const handleUpdateSettings = useCallback(
    async (partial) => {
      const next = await saveSettings(partial);
      setSettings(next);
    },
    []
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
    return (
      <>
        {isShenlun ? (
          <ShenlunPracticeView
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
            paper={activeSession.paper}
            initialDraft={activeSession.draft}
            settings={settings}
            onSaveDraft={handleSaveDraft}
            onSubmitPaper={handleSubmitPaper}
            onExit={handleExitPractice}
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
        {activeTab === 'practice' && (
          <HomeView
            builtInPapers={builtInPapers}
            customPapers={customPapers}
            attempts={attempts}
            loading={papersLoading}
            error={papersError}
            onRetryLoad={loadPaperIndex}
            onOpenPaper={handleOpenPaper}
            onOpenModulePractice={handleOpenModulePractice}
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
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            storageBackend={storage.backend === 'indexeddb' ? 'IndexedDB（持久化）' : '内存降级'}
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
