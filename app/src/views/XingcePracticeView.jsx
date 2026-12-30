import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeXingceAttempt,
  exportXingceMarkdown,
} from '../core/analytics.js';
import { normalizeAnswer } from '../core/schema.js';
import {
  Modal,
  PackImage,
  RichContent,
  downloadTextFile,
  formatDuration,
  hasRichMarkup,
} from '../components/UI.jsx';
import {
  IconAlert,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconDownload,
  IconFlag,
  IconGrid,
  IconShuffle,
} from '../components/Icons.jsx';

function formatQuestionSource(q) {
  if (!q) return '';
  const base =
    q.sourceShortTitle ||
    (q.year ? `${q.year} ${q.province || ''}行测`.replace(/\s+/g, ' ') : '') ||
    q.sourcePaperTitle ||
    '';
  const qidText = q.sourceQid !== undefined && q.sourceQid !== null && q.sourceQid !== '' ? `第${q.sourceQid}题` : '';
  if (base && qidText) return `${base} · ${qidText}`;
  return base || qidText;
}

function collectQuestionImages(q) {
  if (!q) return [];
  const list = [];
  if (typeof q.img === 'string' && q.img.trim()) list.push(q.img.trim());
  if (Array.isArray(q.imgs)) {
    for (const src of q.imgs) {
      if (typeof src === 'string' && src.trim() && !list.includes(src.trim())) {
        list.push(src.trim());
      }
    }
  }
  return list;
}

export function XingcePracticeView({
  paper,
  initialDraft,
  settings,
  onSaveDraft,
  onSubmitPaper,
  onExit,
  onRestartTopic,
  onJumpToKaoqing,
  onNotify,
}) {
  const questions = paper?.questions || [];
  const sections = paper?.sections || [];
  const materials = paper?.materials || [];

  const [attemptId] = useState(
    () => initialDraft?.id || `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const [startedAt] = useState(() => initialDraft?.startedAt || Date.now());
  const [answers, setAnswers] = useState(() => ({ ...(initialDraft?.answers || {}) }));
  const [uncertain, setUncertain] = useState(() => ({ ...(initialDraft?.uncertain || {}) }));
  const [questionTimes, setQuestionTimes] = useState(() => ({
    ...(initialDraft?.questionTimes || {}),
  }));
  const [elapsedSeconds, setElapsedSeconds] = useState(() => initialDraft?.elapsedSeconds || 0);
  const [showTimer, setShowTimer] = useState(() => Boolean(settings?.ui?.showTimer));
  const [currentIdx, setCurrentIdx] = useState(() => {
    // 若续做草稿，自动定位到第一道未答题
    if (initialDraft?.answers && questions.length > 0) {
      const firstUnanswered = questions.findIndex((q) => !initialDraft.answers[q.id]);
      return firstUnanswered >= 0 ? firstUnanswered : 0;
    }
    return 0;
  });

  // 模式：'practice'（沉浸刷题） | 'report'（交卷后深度诊断） | 'review'（逐题核对解析）
  const [mode, setMode] = useState('practice');
  const [sheetCollapsed, setSheetCollapsed] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [submittedRecord, setSubmittedRecord] = useState(null);

  const currentQuestion = questions[currentIdx] || null;
  const currentQidRef = useRef(currentQuestion?.id);
  const lastTickRef = useRef(Date.now());
  const questionTimesRef = useRef(questionTimes);
  questionTimesRef.current = questionTimes;

  // 静默计时器（只在 practice 模式下后台累计总时长与单题时长）
  const flushCurrentQuestionTime = useCallback(() => {
    if (mode !== 'practice') return questionTimesRef.current;
    const now = Date.now();
    const delta = Math.max(0, Math.round((now - lastTickRef.current) / 1000));
    lastTickRef.current = now;
    const qid = currentQidRef.current;
    if (delta > 0 && qid !== undefined && qid !== null) {
      const next = {
        ...questionTimesRef.current,
        [qid]: (Number(questionTimesRef.current[qid]) || 0) + delta,
      };
      questionTimesRef.current = next;
      setQuestionTimes(next);
      return next;
    }
    return questionTimesRef.current;
  }, [mode]);

  useEffect(() => {
    if (mode !== 'practice') return undefined;
    lastTickRef.current = Date.now();
    const interval = setInterval(() => {
      if (document.hidden) {
        lastTickRef.current = Date.now();
        return;
      }
      setElapsedSeconds((s) => s + 1);
      const qid = currentQidRef.current;
      if (qid !== undefined && qid !== null) {
        const next = {
          ...questionTimesRef.current,
          [qid]: (Number(questionTimesRef.current[qid]) || 0) + 1,
        };
        questionTimesRef.current = next;
        setQuestionTimes(next);
      }
      lastTickRef.current = Date.now();
    }, 1000);
    return () => clearInterval(interval);
  }, [mode]);

  useEffect(() => {
    currentQidRef.current = currentQuestion?.id;
  }, [currentQuestion?.id]);

  const isTopicMode = paper?.mode === 'topic';
  const isShuffledSession =
    paper?.orderMode === 'shuffle' ||
    paper?.topicConfig?.order === 'shuffle' ||
    paper?.isShuffled === true;

  // 自动防抖保存草稿（后台静默，不打扰用户；虚拟乱序专项仅在有作答时保存并附带 topicConfig）
  // 通过 dirty 标记 + 退出/切后台/卸载时立即 flush，避免 1.2 秒防抖窗口内的最后一次作答丢失
  const latestDraftRef = useRef({ answers, uncertain, elapsedSeconds });
  latestDraftRef.current = { answers, uncertain, elapsedSeconds };
  const draftTimerRef = useRef(null);
  const draftDirtyRef = useRef(false);

  const buildDraftPayload = useCallback(() => {
    const latest = latestDraftRef.current;
    return {
      id: attemptId,
      paperId: paper.id,
      paperTitle: paper.title,
      subject: 'xingce',
      mode: paper.mode || 'full',
      orderMode: paper.orderMode || null,
      topicConfig: paper.topicConfig || null,
      status: 'draft',
      startedAt,
      elapsedSeconds: latest.elapsedSeconds,
      answers: latest.answers,
      uncertain: latest.uncertain,
      questionTimes: questionTimesRef.current,
    };
  }, [attemptId, paper?.id, paper?.title, paper?.mode, paper?.orderMode, paper?.topicConfig, startedAt]);

  const flushPendingDraft = useCallback(() => {
    if (mode !== 'practice' || !paper?.id || !draftDirtyRef.current) return Promise.resolve();
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const latest = latestDraftRef.current;
    const hasAnyInput = Object.keys(latest.answers).length > 0 || Object.keys(latest.uncertain).length > 0;
    if (paper.isVirtual && !hasAnyInput) {
      draftDirtyRef.current = false;
      return Promise.resolve();
    }
    flushCurrentQuestionTime();
    draftDirtyRef.current = false;
    return Promise.resolve(onSaveDraft(buildDraftPayload())).catch(() => undefined);
  }, [mode, paper?.id, paper?.isVirtual, flushCurrentQuestionTime, onSaveDraft, buildDraftPayload]);

  const flushPendingDraftRef = useRef(flushPendingDraft);
  flushPendingDraftRef.current = flushPendingDraft;

  useEffect(() => {
    if (mode !== 'practice' || !paper?.id || !draftDirtyRef.current) return undefined;
    const timer = setTimeout(() => {
      if (draftTimerRef.current === timer) draftTimerRef.current = null;
      flushPendingDraftRef.current();
    }, 1200);
    draftTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (draftTimerRef.current === timer) draftTimerRef.current = null;
    };
  }, [answers, uncertain, mode, paper?.id]);

  // 切后台 / 关闭页面 / 组件卸载时立即落盘未保存的作答
  useEffect(() => {
    const onHide = () => {
      flushPendingDraftRef.current();
    };
    const onVisibility = () => {
      if (document.hidden) onHide();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
      flushPendingDraftRef.current();
    };
  }, []);

  const goToIndex = useCallback(
    (idx) => {
      if (idx < 0 || idx >= questions.length) return;
      flushCurrentQuestionTime();
      setCurrentIdx(idx);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [questions.length, flushCurrentQuestionTime]
  );

  const handleSelectOption = useCallback(
    (letter) => {
      if (mode !== 'practice' || !currentQuestion) return;
      draftDirtyRef.current = true;
      setAnswers((prev) => ({ ...prev, [currentQuestion.id]: letter }));
    },
    [mode, currentQuestion]
  );

  const handleToggleUncertain = useCallback(() => {
    if (!currentQuestion) return;
    draftDirtyRef.current = true;
    setUncertain((prev) => {
      const next = { ...prev };
      if (next[currentQuestion.id]) delete next[currentQuestion.id];
      else next[currentQuestion.id] = true;
      return next;
    });
  }, [currentQuestion]);

  // 键盘快捷键：A/B/C/D 或 1/2/3/4 选题，←/→ 或 K/J 切题，M 存疑，G 答题卡
  useEffect(() => {
    const onKeyDown = (e) => {
      if (confirmSubmitOpen || mobileSheetOpen) return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      const key = e.key.toLowerCase();
      if (mode === 'practice') {
        const map = { a: 'A', b: 'B', c: 'C', d: 'D', '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
        if (map[key]) {
          e.preventDefault();
          handleSelectOption(map[key]);
          return;
        }
        if (key === 'm') {
          e.preventDefault();
          handleToggleUncertain();
          return;
        }
      }

      if (mode === 'practice' || mode === 'review') {
        if (e.key === 'ArrowLeft' || key === 'k') {
          e.preventDefault();
          goToIndex(currentIdx - 1);
        } else if (e.key === 'ArrowRight' || key === 'j') {
          e.preventDefault();
          goToIndex(currentIdx + 1);
        } else if (key === 'g') {
          e.preventDefault();
          if (window.innerWidth <= 900) {
            setMobileSheetOpen((v) => !v);
          } else {
            setSheetCollapsed((v) => !v);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mode,
    currentIdx,
    confirmSubmitOpen,
    mobileSheetOpen,
    handleSelectOption,
    handleToggleUncertain,
    goToIndex,
  ]);

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answers[q.id])).length,
    [questions, answers]
  );

  const currentSection = useMemo(() => {
    if (!currentQuestion) return null;
    return (
      sections.find((s) => s.id === currentQuestion.sectionId) ||
      sections.find(
        (s) =>
          typeof s.start === 'number' &&
          typeof s.end === 'number' &&
          Number(currentQuestion.id) >= s.start &&
          Number(currentQuestion.id) <= s.end
      ) ||
      null
    );
  }, [sections, currentQuestion]);

  const currentMaterial = useMemo(() => {
    if (!currentQuestion) return null;
    if (currentQuestion._material) return currentQuestion._material;
    if (currentQuestion.materialId) {
      const byId = materials.find((m) => m.id === currentQuestion.materialId);
      if (byId) return byId;
    }
    const qNum = Number(currentQuestion.id);
    if (Number.isNaN(qNum)) return null;
    return (
      materials.find(
        (m) => typeof m.start === 'number' && typeof m.end === 'number' && qNum >= m.start && qNum <= m.end
      ) || null
    );
  }, [materials, currentQuestion]);

  const currentImages = useMemo(() => collectQuestionImages(currentQuestion), [currentQuestion]);
  const currentSourceLabel = useMemo(() => formatQuestionSource(currentQuestion), [currentQuestion]);

  const groupedSections = useMemo(() => {
    if (!sections || sections.length === 0) {
      return [{ id: 'all', name: '全部题目', items: questions.map((q, idx) => ({ q, idx })) }];
    }
    const map = new Map(sections.map((s) => [s.id, { ...s, items: [] }]));
    const fallback = { id: 'other', name: '其他题目', items: [] };

    questions.forEach((q, idx) => {
      let bucket = q.sectionId && map.get(q.sectionId);
      if (!bucket) {
        const qNum = Number(q.id);
        bucket = sections
          .map((s) => map.get(s.id))
          .find((s) => typeof s.start === 'number' && typeof s.end === 'number' && qNum >= s.start && qNum <= s.end);
      }
      (bucket || fallback).items.push({ q, idx });
    });

    const list = Array.from(map.values()).filter((s) => s.items.length > 0);
    if (fallback.items.length > 0) list.push(fallback);
    return list;
  }, [sections, questions]);

  const handleConfirmSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    // 交卷前取消待执行的草稿防抖，避免把已交卷状态覆盖回 draft
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    draftDirtyRef.current = false;
    try {
      const latestTimes = flushCurrentQuestionTime();
      const attemptPayload = {
        id: attemptId,
        paperId: paper.id,
        paperTitle: paper.title,
        subject: 'xingce',
        mode: paper.mode || 'full',
        orderMode: paper.orderMode || null,
        topicConfig: paper.topicConfig || null,
        status: 'submitted',
        startedAt,
        submittedAt: Date.now(),
        elapsedSeconds,
        answers,
        uncertain,
        questionTimes: latestTimes,
      };
      const report = analyzeXingceAttempt(paper, attemptPayload);
      attemptPayload.scoreSummary = report;
      attemptPayload.totalScore = report.weightedScore;

      const saved = await onSubmitPaper(attemptPayload, paper);
      setSubmittedRecord(saved?.attempt || attemptPayload);
      setAnalysis(report);
      setConfirmSubmitOpen(false);
      setMode('report');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportMd = () => {
    if (!analysis) return;
    const md = exportXingceMarkdown(paper, submittedRecord || { answers, uncertain, questionTimes, elapsedSeconds }, analysis);
    downloadTextFile(`${paper.shortTitle || paper.title || '行测'}_诊断报告.md`, md, 'text/markdown;charset=utf-8');
    onNotify?.('已导出 Markdown 答题卡与诊断报告', 'success');
  };

  const renderAnswerSheet = (onCellPick) => (
    <div className="stack-md">
      <div className="row-between" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
        <span className="tabular">
          已答 <strong style={{ color: 'var(--text-primary)' }}>{answeredCount}</strong> / {questions.length}
        </span>
        <span className="tabular">
          存疑 {Object.keys(uncertain).length}
        </span>
      </div>
      {groupedSections.map((sec) => (
        <div key={sec.id}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
            {sec.name}（{sec.items.length}）
          </div>
          <div className="sheet-grid">
            {sec.items.map(({ q, idx }) => {
              const userAns = normalizeAnswer(answers[q.id]);
              const correctAns = normalizeAnswer(q.answer);
              const isCurrent = idx === currentIdx;
              const isFlagged = Boolean(uncertain[q.id]);
              let cls = 'sheet-cell';
              if (isCurrent) cls += ' is-current';
              if (mode === 'review' && correctAns) {
                if (userAns === correctAns) cls += ' is-correct';
                else if (userAns) cls += ' is-wrong';
              } else if (userAns) {
                cls += ' is-answered';
              }
              if (isFlagged) cls += ' is-flagged';

              return (
                <button
                  key={q.id}
                  type="button"
                  className={cls}
                  onClick={() => {
                    goToIndex(idx);
                    onCellPick?.();
                  }}
                >
                  {q.id}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  // ==================== 交卷后：深度诊断报告视图 ====================
  if (mode === 'report' && analysis) {
    return (
      <div className="practice-shell">
        <header className="practice-header">
          <div className="practice-header-inner">
            <div className="practice-title-group">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onExit}>
                <IconArrowLeft size={15} />
                返回题库
              </button>
              <span className="practice-title">{paper.shortTitle || paper.title} · 诊断报告</span>
            </div>
            <div className="practice-actions">
              {isTopicMode && typeof onRestartTopic === 'function' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onRestartTopic(paper)}
                >
                  <IconShuffle size={14} />
                  换一批乱序再刷
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportMd} aria-label="导出 Markdown 诊断报告">
                <IconDownload size={14} />
                <span className="hide-on-mobile">导出 .md</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onJumpToKaoqing({ xingceScore: analysis.weightedScore })}
              >
                对照考情
                <IconArrowRight size={14} />
              </button>
            </div>
          </div>
        </header>

        <main className="main-container page-sections">
          {/* 顶部成绩诊断主卡（无眉标、无卡片套卡片） */}
          <section className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div>
                <h1 className="page-title">{paper.title}</h1>
                <p className="page-subtitle">错题与存疑题已自动归档至错题本</p>
              </div>
              <div className="row-wrap">
                {isTopicMode && typeof onRestartTopic === 'function' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onRestartTopic(paper)}
                  >
                    <IconShuffle size={15} />
                    换一批乱序再刷
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setCurrentIdx(0);
                    setMode('review');
                  }}
                >
                  逐题查看解析
                </button>
                <button
                  type="button"
                  className={`btn ${isTopicMode ? 'btn-secondary' : 'btn-primary'}`}
                  onClick={() => onJumpToKaoqing({ xingceScore: analysis.weightedScore })}
                >
                  去考情定位选岗
                  <IconArrowRight size={15} />
                </button>
              </div>
            </div>

            <div className="metric-strip-4">
              <div className="metric-cell">
                <span className="metric-label">模块权重估分</span>
                <strong className="metric-value-hero tabular">
                  {analysis.weightedScore.toFixed(1)}
                  <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--text-muted)' }}> / 100</span>
                </strong>
                <span className="metric-sub tabular">等权 {analysis.equalScore.toFixed(1)} 分</span>
              </div>

              <div className="metric-cell">
                <span className="metric-label">争议题区间</span>
                <strong className="metric-value tabular">
                  {analysis.scoreRange.hasDisputedRange
                    ? `${analysis.scoreRange.minScore.toFixed(1)}–${analysis.scoreRange.maxScore.toFixed(1)}`
                    : `${analysis.weightedScore.toFixed(1)}`}
                </strong>
                <span className="metric-sub">
                  {analysis.scoreRange.disputedCount > 0
                    ? `含 ${analysis.scoreRange.disputedCount} 道争议题`
                    : '无争议题波动'}
                </span>
              </div>

              <div className="metric-cell">
                <span className="metric-label">正确率</span>
                <strong className="metric-value tabular" style={{ color: 'var(--color-success)' }}>
                  {analysis.accuracy}%
                </strong>
                <span className="metric-sub tabular">
                  对 {analysis.correctCount} · 错 {analysis.wrongCount} · 未答 {analysis.unansweredCount}
                </span>
              </div>

              <div className="metric-cell">
                <span className="metric-label">总用时</span>
                <strong className="metric-value tabular">{formatDuration(analysis.totalTimeSec)}</strong>
                <span className="metric-sub tabular">题均 {analysis.avgTimePerQuestionSec} 秒</span>
              </div>
            </div>
          </section>

          {/* 各模块得分与时间配速 */}
          <section className="card stack-md">
            <div className="row-between">
              <h2 className="section-heading">各模块得分与时间配速</h2>
              {analysis.overtimeSections.length > 0 && (
                <span className="badge badge-warn">
                  {analysis.overtimeSections.length} 个模块超时
                </span>
              )}
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>模块</th>
                    <th>答对 / 题量</th>
                    <th>正确率</th>
                    <th>模块估分</th>
                    <th>实际用时 / 建议</th>
                    <th>配速</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.sections.map((s) => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>{s.name}</td>
                      <td className="tabular">
                        {s.correct} / {s.total}
                      </td>
                      <td className="tabular">{s.accuracy}%</td>
                      <td className="tabular" style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                        {s.score.toFixed(1)} / {s.maxScore.toFixed(1)}
                      </td>
                      <td className="tabular">
                        {formatDuration(s.totalTimeSec)}
                        {s.recommendedMinutes > 0 ? ` / ${s.recommendedMinutes}分` : ''}
                      </td>
                      <td>
                        {s.isOvertime ? (
                          <span className="badge badge-danger tabular">
                            超时 +{formatDuration(s.overtimeSec)}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12.5, color: 'var(--color-success)' }}>正常</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 高耗时错题 Top N + 存疑题（非对称双栏 + 细线清单，去框套框） */}
          <div className="grid-asymmetric">
            <section className="card stack-md">
              <div className="row-between">
                <h2 className="section-heading">高耗时错题</h2>
                <span className="meta-text">耗时超均值 1.5 倍且答错</span>
              </div>
              {analysis.slowWrongTop.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  本次无明显超时丢分题。
                </p>
              ) : (
                <div className="ledger-list">
                  {analysis.slowWrongTop.map((item) => {
                    const targetIdx = questions.findIndex((q) => String(q.id) === String(item.qid));
                    return (
                      <button
                        key={item.qid}
                        type="button"
                        className="ledger-row card-interactive"
                        style={{ padding: '12px 6px' }}
                        onClick={() => {
                          if (targetIdx >= 0) setCurrentIdx(targetIdx);
                          setMode('review');
                        }}
                      >
                        <div className="row-between">
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                            第 {item.qid} 题 · {item.sectionName}
                          </span>
                          <span className="badge badge-danger tabular">
                            {item.timeSec}s（{item.ratioToAvg}×）
                          </span>
                        </div>
                        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                          {item.stemPreview}…
                        </p>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                          你的答案 {item.userAnswer || '未答'} · 正确 {item.correctAnswer}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="card stack-md">
              <div className="row-between">
                <h2 className="section-heading">存疑题复核</h2>
                <span className="meta-text tabular">
                  共 {analysis.uncertainGuessedRight.length + analysis.uncertainWrong.length} 题
                </span>
              </div>
              {analysis.uncertainGuessedRight.length === 0 && analysis.uncertainWrong.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  本次未标记存疑题。作答时按 M 可随时轻标。
                </p>
              ) : (
                <div className="ledger-list">
                  {analysis.uncertainGuessedRight.map((item) => {
                    const targetIdx = questions.findIndex((q) => String(q.id) === String(item.qid));
                    return (
                      <button
                        key={`ug-${item.qid}`}
                        type="button"
                        className="ledger-row card-interactive"
                        style={{ padding: '12px 6px' }}
                        onClick={() => {
                          if (targetIdx >= 0) setCurrentIdx(targetIdx);
                          setMode('review');
                        }}
                      >
                        <div className="row-between">
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                            第 {item.qid} 题 · {item.sectionName}
                          </span>
                          <span className="badge badge-warn">存疑蒙对</span>
                        </div>
                        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                          {item.stemPreview}…
                        </p>
                      </button>
                    );
                  })}
                  {analysis.uncertainWrong.map((item) => {
                    const targetIdx = questions.findIndex((q) => String(q.id) === String(item.qid));
                    return (
                      <button
                        key={`uw-${item.qid}`}
                        type="button"
                        className="ledger-row card-interactive"
                        style={{ padding: '12px 6px' }}
                        onClick={() => {
                          if (targetIdx >= 0) setCurrentIdx(targetIdx);
                          setMode('review');
                        }}
                      >
                        <div className="row-between">
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                            第 {item.qid} 题 · {item.sectionName}
                          </span>
                          <span className="badge badge-danger">存疑做错</span>
                        </div>
                        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                          {item.stemPreview}…
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>
      </div>
    );
  }

  // ==================== 极简沉浸刷题 / 逐题解析视图 ====================
  const progressPct = questions.length > 0 ? ((currentIdx + 1) / questions.length) * 100 : 0;
  const userAns = currentQuestion ? normalizeAnswer(answers[currentQuestion.id]) : '';
  const correctAns = currentQuestion ? normalizeAnswer(currentQuestion.answer) : '';
  const isFlagged = currentQuestion ? Boolean(uncertain[currentQuestion.id]) : false;

  return (
    <div className="practice-shell">
      {/* 极简顶栏：仅返回、静默计时(可隐藏)、答题卡、交卷 */}
      <header className="practice-header">
        <div className="practice-header-inner">
          <div className="practice-title-group">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                if (mode === 'review') {
                  setMode('report');
                } else {
                  flushCurrentQuestionTime();
                  await flushPendingDraft();
                  onExit();
                }
              }}
            >
              <IconArrowLeft size={15} />
              {mode === 'review' ? '回报告' : '退出'}
            </button>
            <span className="practice-title">{paper.shortTitle || paper.title}</span>
            {isShuffledSession && (
              <span className="badge badge-accent hide-on-mobile">
                <IconShuffle size={11} />
                乱序训练
              </span>
            )}
          </div>

          <div className="practice-actions">
            {mode === 'practice' && (
              <button
                type="button"
                className="timer-pill"
                aria-label={showTimer ? `已用时 ${formatDuration(elapsedSeconds)}，点击隐藏` : '静默计时中，点击显示时长'}
                title={showTimer ? '点击隐藏计时（后台仍静默记录）' : '点击显示已用时'}
                onClick={() => setShowTimer((v) => !v)}
              >
                <IconClock size={13} />
                {showTimer ? (
                  <span>{formatDuration(elapsedSeconds)}</span>
                ) : (
                  <span className="hide-on-mobile">静默计时</span>
                )}
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                if (window.innerWidth <= 900) setMobileSheetOpen(true);
                else setSheetCollapsed((v) => !v);
              }}
            >
              <IconGrid size={14} />
              <span className="tabular">
                {answeredCount}/{questions.length}
              </span>
            </button>

            {mode === 'practice' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setConfirmSubmitOpen(true)}
              >
                交卷
              </button>
            )}
          </div>
        </div>
        <div className="practice-progress-thin">
          <div className="practice-progress-thin-fill" style={{ width: `${progressPct}%` }} />
        </div>
      </header>

      <div className={`xingce-body ${sheetCollapsed ? 'is-sheet-collapsed' : ''}`}>
        {/* 左侧 / 主单题沉浸卡片 */}
        {currentQuestion ? (
          <article key={currentQuestion.id} className="question-card">
            <div className="question-meta">
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className="question-num">
                  第 {currentQuestion.id} 题
                  <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                    {' '}
                    / {questions.length}
                  </span>
                </span>
                {currentSection && (
                  <span className="meta-text" style={{ color: 'var(--text-secondary)', fontWeight: 550 }}>
                    {currentSection.name}
                    {currentQuestion.subType ? ` · ${currentQuestion.subType}` : ''}
                  </span>
                )}
                {(isTopicMode || paper?.mode === 'wrongbook') && currentSourceLabel && (
                  <span className="meta-text tabular">{currentSourceLabel}</span>
                )}
                {mode === 'review' && currentQuestion.disputed && (
                  <span className="badge badge-warn">争议题</span>
                )}
              </div>

              {mode === 'practice' && (
                <button
                  type="button"
                  className={`btn btn-sm ${isFlagged ? 'btn-secondary' : 'btn-ghost'}`}
                  style={
                    isFlagged
                      ? {
                          color: 'var(--color-warning)',
                          borderColor: 'var(--color-warning-border)',
                          background: 'var(--color-warning-soft)',
                        }
                      : undefined
                  }
                  onClick={handleToggleUncertain}
                  title="快捷键 M 切换存疑"
                >
                  <IconFlag size={13} filled={isFlagged} />
                  {isFlagged ? '已存疑' : '存疑'}
                </button>
              )}
            </div>

            {/* 资料分析材料块 */}
            {currentMaterial && (
              <div className="question-material">
                {currentMaterial.title && (
                  <div style={{ fontWeight: 600, marginBottom: 8, color: 'var(--color-primary)' }}>
                    {currentMaterial.title}
                  </div>
                )}
                {currentMaterial.html ? (
                  <RichContent content={currentMaterial.html} />
                ) : (
                  <RichContent content={currentMaterial.content || (currentMaterial.paragraphs || []).join('\n\n')} />
                )}
                {(() => {
                  const matImgs = collectQuestionImages(currentMaterial);
                  if (matImgs.length === 0) return null;
                  return (
                    <div className="question-figures" style={{ margin: '8px 0 0' }}>
                      {matImgs.map((src, idx) => (
                        <figure key={`${src}-${idx}`} className="question-figure">
                          <PackImage src={src} alt={`${currentMaterial.title || '材料'}配图 ${idx + 1}`} loading="lazy" />
                        </figure>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 题干 */}
            {hasRichMarkup(currentQuestion.stem) ? (
              <RichContent content={currentQuestion.stem} className="question-stem" />
            ) : (
              <div className="question-stem">{currentQuestion.stem}</div>
            )}

            {/* 图形推理 / 资料分析配图（兼容单图 img 与多图 imgs[]） */}
            {currentImages.length === 1 && (
              <figure className="question-figure">
                <PackImage src={currentImages[0]} alt={`第 ${currentQuestion.id} 题配图`} loading="lazy" />
              </figure>
            )}
            {currentImages.length > 1 && (
              <div className="question-figures">
                {currentImages.map((src, idx) => (
                  <figure key={`${src}-${idx}`} className="question-figure">
                    <PackImage src={src} alt={`第 ${currentQuestion.id} 题配图 ${idx + 1}`} loading="lazy" />
                  </figure>
                ))}
              </div>
            )}

            {/* A/B/C/D 选项 */}
            <div className="option-list" role="radiogroup" aria-label={`第 ${currentQuestion.id} 题选项`}>
              {['A', 'B', 'C', 'D'].map((letter) => {
                const text = currentQuestion.options?.[letter];
                if (text === undefined || text === null || String(text).trim() === '') return null;
                const isSelected = userAns === letter;
                const isCorrectOpt = mode === 'review' && correctAns === letter;
                const isWrongOpt = mode === 'review' && isSelected && correctAns && letter !== correctAns;
                const renderRichOpt = Boolean(currentQuestion.isHtmlOpts) || hasRichMarkup(text);

                let cls = 'option-item';
                if (isCorrectOpt) cls += ' is-correct';
                else if (isWrongOpt) cls += ' is-wrong';
                else if (isSelected) cls += ' is-selected';

                return (
                  <button
                    key={letter}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={cls}
                    onClick={() => handleSelectOption(letter)}
                  >
                    <span className="option-key">{letter}</span>
                    <span className="option-text">
                      {renderRichOpt ? (
                        <RichContent content={text} inline />
                      ) : (
                        text
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 逐题复盘解析区（仅交卷后 review 模式展示） */}
            {mode === 'review' && (
              <div
                className="card-subtle stack-sm"
                style={{ marginTop: 20, borderColor: 'var(--border-default)' }}
              >
                <div className="row-between" style={{ flexWrap: 'wrap' }}>
                  <div className="row-wrap">
                    <span style={{ fontSize: 13.5 }}>
                      参考答案：
                      <strong style={{ color: 'var(--color-success)' }}>{correctAns || '暂缺'}</strong>
                    </span>
                    <span style={{ fontSize: 13.5 }}>
                      你的作答：
                      <strong
                        style={{
                          color:
                            !userAns
                              ? 'var(--text-muted)'
                              : userAns === correctAns
                                ? 'var(--color-success)'
                                : 'var(--color-danger)',
                        }}
                      >
                        {userAns || '未答'}
                      </strong>
                    </span>
                    {currentQuestion.disputed && currentQuestion.altAnswers?.length > 0 && (
                      <span className="badge badge-warn">
                        争议备选：{currentQuestion.altAnswers.join(' / ')}
                      </span>
                    )}
                    {currentQuestion.knowledgePoint && (
                      <span className="badge badge-neutral">考点：{currentQuestion.knowledgePoint}</span>
                    )}
                  </div>
                  <span className="field-hint tabular">
                    本题耗时 {Number(questionTimes[currentQuestion.id]) || 0} 秒
                  </span>
                </div>
                {currentQuestion.analysis && (
                  <RichContent content={currentQuestion.analysis} className="question-analysis" />
                )}
                {Array.isArray(currentQuestion.analysisImgs) && currentQuestion.analysisImgs.length > 0 && (
                  <div className="question-figures" style={{ margin: '6px 0 0' }}>
                    {currentQuestion.analysisImgs.filter(Boolean).map((src, idx) => (
                      <figure key={`${src}-${idx}`} className="question-figure">
                        <PackImage src={src} alt={`第 ${currentQuestion.id} 题解析配图 ${idx + 1}`} loading="lazy" />
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 桌面端底部切题与快捷键微提示 */}
            <div className="question-footer-nav">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={currentIdx <= 0}
                onClick={() => goToIndex(currentIdx - 1)}
              >
                <IconChevronLeft size={16} />
                上一题
              </button>

              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                快捷键：A-D 选题 · ←/→ 切题 · M 存疑 · G 答题卡
              </span>

              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => goToIndex(currentIdx + 1)}
                >
                  下一题
                  <IconChevronRight size={16} />
                </button>
              ) : mode === 'practice' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setConfirmSubmitOpen(true)}
                >
                  <IconCheck size={15} />
                  完成交卷
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setMode('report')}
                >
                  返回诊断报告
                </button>
              )}
            </div>
          </article>
        ) : null}

        {/* 右侧折叠式答题卡（桌面端） */}
        {!sheetCollapsed && (
          <aside className="sheet-sidebar" aria-label="答题卡">
            <div className="row-between" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 14 }}>答题卡</strong>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSheetCollapsed(true)}
              >
                收起
              </button>
            </div>
            {renderAnswerSheet()}
          </aside>
        )}
      </div>

      {/* 手机端单手拇指热区底部栏 */}
      <div className="mobile-practice-bar">
        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: 44, flex: 1 }}
          disabled={currentIdx <= 0}
          onClick={() => goToIndex(currentIdx - 1)}
        >
          <IconChevronLeft size={16} />
          上一题
        </button>

        {mode === 'practice' && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{
              minHeight: 44,
              minWidth: 48,
              color: isFlagged ? 'var(--color-warning)' : 'var(--text-secondary)',
            }}
            aria-label="标记存疑"
            onClick={handleToggleUncertain}
          >
            <IconFlag size={16} filled={isFlagged} />
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: 44, minWidth: 52 }}
          aria-label="打开答题卡"
          onClick={() => setMobileSheetOpen(true)}
        >
          <IconGrid size={16} />
        </button>

        {currentIdx < questions.length - 1 ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: 44, flex: 1 }}
            onClick={() => goToIndex(currentIdx + 1)}
          >
            下一题
            <IconChevronRight size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: 44, flex: 1 }}
            onClick={() => (mode === 'practice' ? setConfirmSubmitOpen(true) : setMode('report'))}
          >
            {mode === 'practice' ? '交卷' : '看报告'}
          </button>
        )}
      </div>

      {/* 手机端底部弹出式答题卡 */}
      <Modal
        open={mobileSheetOpen}
        onClose={() => setMobileSheetOpen(false)}
        title="答题卡"
        subtitle={`共 ${questions.length} 题，已作答 ${answeredCount} 题`}
      >
        {renderAnswerSheet(() => setMobileSheetOpen(false))}
      </Modal>

      {/* 交卷确认弹窗 */}
      <Modal
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title="确认交卷并生成诊断报告？"
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setConfirmSubmitOpen(false)}
            >
              继续作答
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={submitting}
              onClick={handleConfirmSubmit}
            >
              {submitting ? <span className="spinner" /> : <IconCheck size={15} />}
              确认交卷
            </button>
          </>
        }
      >
        <div className="stack-sm">
          <p style={{ fontSize: 14, color: 'var(--text-primary)' }}>
            当前已作答 <strong className="tabular">{answeredCount}</strong> / {questions.length} 题
            {questions.length - answeredCount > 0 && (
              <span style={{ color: 'var(--color-warning)' }}>
                （尚有 {questions.length - answeredCount} 题未作答）
              </span>
            )}
            ，累计用时 <strong className="tabular">{formatDuration(elapsedSeconds)}</strong>。
          </p>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <IconAlert size={14} />
            交卷后将解锁各模块权重得分、争议题区间估分、高耗时错题 Top 分析，并自动收录错题。
          </p>
        </div>
      </Modal>
    </div>
  );
}
