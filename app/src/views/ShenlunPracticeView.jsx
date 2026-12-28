import React, { useEffect, useMemo, useRef, useState } from 'react';
import { exportShenlunMarkdown } from '../core/analytics.js';
import { gradeShenlunWithAI, validateByokConfig } from '../core/byok.js';
import {
  RichContent,
  SegmentedTabs,
  downloadTextFile,
  formatDuration,
  hasRichMarkup,
} from '../components/UI.jsx';
import {
  IconAlert,
  IconArrowLeft,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconDownload,
  IconHighlighter,
  IconSpark,
} from '../components/Icons.jsx';

function parseMaxChars(task) {
  if (!task) return 0;
  if (typeof task.maxChars === 'number' && task.maxChars > 0) return task.maxChars;
  if (typeof task.wordLimit === 'number' && task.wordLimit > 0) return task.wordLimit;
  const raw = String(task.limitText || task.wordLimit || '');
  const nums = raw.match(/\d{2,4}/g);
  if (!nums || nums.length === 0) return 0;
  return Math.max(...nums.map((n) => Number(n)).filter((n) => Number.isFinite(n)));
}

function normalizeRequirements(task) {
  if (!task) return [];
  if (Array.isArray(task.requirements)) return task.requirements.filter(Boolean);
  if (typeof task.requirements === 'string' && task.requirements.trim()) return [task.requirements.trim()];
  if (typeof task.requirement === 'string' && task.requirement.trim()) return [task.requirement.trim()];
  return [];
}

/**
 * 渲染带划词高亮片段与内联图片的段落
 */
function HighlightedParagraph({ text, highlights = [], onRemoveHighlight }) {
  const raw = String(text || '');
  if (!raw.trim()) return null;

  // 若段落包含 Markdown 图片或 HTML 图片，拆分出图片块与纯文本段
  if (hasRichMarkup(raw)) {
    const imgOnlyMd = raw.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (imgOnlyMd) {
      return (
        <figure className="material-figure">
          <img src={imgOnlyMd[2]} alt={imgOnlyMd[1] || '给定材料配图'} loading="lazy" />
        </figure>
      );
    }
    return <RichContent content={raw} className="shenlun-rich-content material-paragraph" />;
  }

  if (!highlights || highlights.length === 0) {
    return <p className="material-paragraph">{raw}</p>;
  }

  let segments = [{ text: raw, highlighted: false }];
  for (const phrase of highlights) {
    if (!phrase) continue;
    const nextSegments = [];
    for (const seg of segments) {
      if (seg.highlighted || !seg.text.includes(phrase)) {
        nextSegments.push(seg);
        continue;
      }
      const parts = seg.text.split(phrase);
      parts.forEach((part, idx) => {
        if (part) nextSegments.push({ text: part, highlighted: false });
        if (idx < parts.length - 1) {
          nextSegments.push({ text: phrase, highlighted: true });
        }
      });
    }
    segments = nextSegments;
  }

  return (
    <p className="material-paragraph">
      {segments.map((seg, i) =>
        seg.highlighted ? (
          <mark
            key={i}
            className="material-highlight"
            title="点击取消该高亮"
            style={{ cursor: 'pointer' }}
            onClick={() => onRemoveHighlight(seg.text)}
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </p>
  );
}

/**
 * 25 格 / 行 仿申论答题方格纸预览
 */
function ShenlunGridPaper({ text = '', maxChars = 300 }) {
  const chars = Array.from(String(text || '').replace(/\r\n?/g, '\n'));
  const cells = [];
  for (const ch of chars) {
    if (ch === '\n') {
      const rem = cells.length % 25;
      if (rem !== 0) {
        for (let i = 0; i < 25 - rem; i++) cells.push('');
      }
      // 段首空两格模拟
      cells.push('', '');
    } else {
      cells.push(ch);
    }
  }
  const targetCells = Math.max(
    Math.ceil(Math.max(cells.length, Math.min(maxChars || 250, 1200)) / 25) * 25,
    100
  );
  while (cells.length < targetCells) cells.push('');

  return (
    <div className="grid-paper-wrap">
      <div className="grid-paper" role="region" aria-label="25格每行申论方格纸预览">
        {cells.map((ch, idx) => {
          const countNum = idx + 1;
          const isHundred = countNum % 100 === 0;
          return (
            <div key={idx} className="grid-cell">
              <span>{ch}</span>
              {isHundred && <span className="grid-cell-mark">{countNum}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ShenlunPracticeView({
  paper,
  initialDraft,
  settings,
  onSaveDraft,
  onSubmitPaper,
  onExit,
  onGoSettings,
  onNotify,
}) {
  const materials = paper?.materials || [];
  const tasks = paper?.tasks || [];

  const [attemptId] = useState(
    () => initialDraft?.id || `att_sl_${Date.now().toString(36)}`
  );
  const [startedAt] = useState(() => initialDraft?.startedAt || Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(() => initialDraft?.elapsedSeconds || 0);
  const [showTimer, setShowTimer] = useState(() => Boolean(settings?.ui?.showTimer));

  const [activeMatIdx, setActiveMatIdx] = useState(0);
  const [activeTaskIdx, setActiveTaskIdx] = useState(0);
  const [mobilePane, setMobilePane] = useState('material'); // 'material' | 'answer'
  const [editorMode, setEditorMode] = useState('edit'); // 'edit' | 'grid'
  const [gradingOpen, setGradingOpen] = useState(false);

  const [shenlunAnswers, setShenlunAnswers] = useState(() => ({
    ...(initialDraft?.shenlunAnswers || {}),
  }));
  const [rubricChecks, setRubricChecks] = useState(() => {
    const raw = initialDraft?.rubricChecks || {};
    const normalized = {};
    for (const [k, v] of Object.entries(raw)) {
      if (Array.isArray(v)) normalized[k] = v;
      else if (v && typeof v === 'object') {
        normalized[k] = Object.keys(v).filter((rid) => v[rid]);
      }
    }
    return normalized;
  });
  const [aiGrades, setAiGrades] = useState(() => ({
    ...(initialDraft?.aiGrades || {}),
  }));
  const [selfScores, setSelfScores] = useState(() => ({
    ...(initialDraft?.selfScores || {}),
  }));
  const [showRefAnswer, setShowRefAnswer] = useState(false);
  const [highlights, setHighlights] = useState(() => ({
    ...(initialDraft?.highlights || {}),
  }));

  // AI 批改状态机
  const [aiState, setAiState] = useState({
    loading: false,
    streamText: '',
    error: null,
  });

  const activeMaterial = materials[activeMatIdx] || null;
  const activeTask = tasks[activeTaskIdx] || null;
  const activeTaskLabel = activeTask?.label || `第${activeTaskIdx + 1}题`;
  const activeTaskRequirements = useMemo(() => normalizeRequirements(activeTask), [activeTask]);
  const activeTaskLimitText =
    activeTask?.limitText ||
    (typeof activeTask?.wordLimit === 'number' && activeTask.wordLimit > 0
      ? `不超过 ${activeTask.wordLimit} 字`
      : typeof activeTask?.wordLimit === 'string'
        ? activeTask.wordLimit
        : '');
  const hasReferenceBlock = Boolean(
    activeTask &&
      (String(activeTask.referenceAnswer || '').trim() ||
        String(activeTask.analysis || '').trim() ||
        (Array.isArray(activeTask.analysisImgs) && activeTask.analysisImgs.length > 0))
  );

  // 静默计时
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // 计算每题与全卷估分（优先采用 AI 得分，其次采分点勾选合计或无采分点时的手动自评）
  const taskScores = useMemo(() => {
    const map = {};
    let total = 0;
    for (const t of tasks) {
      const ai = aiGrades[t.id];
      if (ai && typeof ai.totalScore === 'number') {
        map[t.id] = ai.totalScore;
        total += ai.totalScore;
      } else if (Array.isArray(t.rubric) && t.rubric.length > 0) {
        const checkedArr = Array.isArray(rubricChecks[t.id]) ? rubricChecks[t.id] : [];
        const checkedSet = new Set(checkedArr);
        const sum = t.rubric.reduce(
          (acc, r) => (checkedSet.has(r.id) ? acc + Number(r.score || 0) : acc),
          0
        );
        map[t.id] = Math.round(sum * 10) / 10;
        total += map[t.id];
      } else {
        const manual = Number(selfScores[t.id]);
        const clamped = Number.isFinite(manual)
          ? Math.max(0, Math.min(Number(t.score || 100), Math.round(manual * 10) / 10))
          : 0;
        map[t.id] = clamped;
        total += clamped;
      }
    }
    return { map, total: Math.round(total * 10) / 10 };
  }, [tasks, rubricChecks, aiGrades, selfScores]);

  // 自动防抖保存草稿（dirty 标记 + 退出/切后台/卸载时立即 flush，避免防抖窗口内的最后一次修改丢失）
  const latestDraftRef = useRef(null);
  latestDraftRef.current = {
    shenlunAnswers,
    rubricChecks,
    selfScores,
    aiGrades,
    highlights,
    gradingOpen,
    elapsedSeconds,
    totalScore: taskScores.total > 0 ? taskScores.total : null,
  };
  const draftTimerRef = useRef(null);
  const draftDirtyRef = useRef(false);
  const draftKeyRef = useRef(null);

  const flushPendingDraft = () => {
    if (!paper?.id || !draftDirtyRef.current) return Promise.resolve();
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    draftDirtyRef.current = false;
    const latest = latestDraftRef.current;
    return Promise.resolve(
      onSaveDraft({
        id: attemptId,
        paperId: paper.id,
        paperTitle: paper.title,
        subject: 'shenlun',
        status: latest.gradingOpen ? 'submitted' : 'draft',
        startedAt,
        elapsedSeconds: latest.elapsedSeconds,
        shenlunAnswers: latest.shenlunAnswers,
        rubricChecks: latest.rubricChecks,
        selfScores: latest.selfScores,
        aiGrades: latest.aiGrades,
        highlights: latest.highlights,
        totalScore: latest.totalScore,
      })
    ).catch(() => undefined);
  };
  const flushPendingDraftRef = useRef(flushPendingDraft);
  flushPendingDraftRef.current = flushPendingDraft;

  useEffect(() => {
    if (!paper?.id) return undefined;
    const key = JSON.stringify([shenlunAnswers, rubricChecks, selfScores, aiGrades, highlights, gradingOpen]);
    if (draftKeyRef.current === null) {
      draftKeyRef.current = key; // 首次挂载不产生空草稿
    } else if (draftKeyRef.current !== key) {
      draftKeyRef.current = key;
      draftDirtyRef.current = true;
    }
    if (!draftDirtyRef.current) return undefined;
    const timer = setTimeout(() => {
      if (draftTimerRef.current === timer) draftTimerRef.current = null;
      flushPendingDraftRef.current();
    }, 1200);
    draftTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (draftTimerRef.current === timer) draftTimerRef.current = null;
    };
  }, [shenlunAnswers, rubricChecks, selfScores, aiGrades, highlights, gradingOpen, paper?.id]);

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

  // 划词高亮操作
  const handleHighlightSelection = () => {
    if (!activeMaterial) return;
    const sel = window.getSelection()?.toString()?.trim();
    if (!sel || sel.length < 2) {
      onNotify?.('请先在左侧材料中用鼠标或手指划选 2 个字以上的词句', 'info');
      return;
    }
    if (sel.length > 120) {
      onNotify?.('单次高亮建议控制在 120 字以内，便于抓取关键采分词', 'info');
      return;
    }
    setHighlights((prev) => {
      const cur = prev[activeMaterial.id] || [];
      if (cur.includes(sel)) return prev;
      return { ...prev, [activeMaterial.id]: [...cur, sel] };
    });
    window.getSelection()?.removeAllRanges?.();
  };

  const handleRemoveHighlight = (phrase) => {
    if (!activeMaterial) return;
    setHighlights((prev) => ({
      ...prev,
      [activeMaterial.id]: (prev[activeMaterial.id] || []).filter((p) => p !== phrase),
    }));
  };

  const currentAnswerText = activeTask ? shenlunAnswers[activeTask.id] || '' : '';
  const charCount = Array.from(currentAnswerText.replace(/\s+/g, '')).length;
  const maxChars = parseMaxChars(activeTask);
  const charPct = maxChars > 0 ? Math.min(100, Math.round((charCount / maxChars) * 100)) : 0;
  const isOverLimit = maxChars > 0 && charCount > maxChars;

  // 自动匹配采分点关键词命中情况
  const keywordMatches = useMemo(() => {
    if (!activeTask?.rubric) return {};
    const ans = currentAnswerText;
    const result = {};
    for (const item of activeTask.rubric) {
      const kws = Array.isArray(item.keywords) ? item.keywords : [];
      const hits = kws.filter((kw) => kw && ans.includes(kw));
      result[item.id] = hits;
    }
    return result;
  }, [activeTask, currentAnswerText]);

  const byokValidation = useMemo(
    () => validateByokConfig(settings?.byok || {}),
    [settings?.byok]
  );

  const handleRunAIGrading = async () => {
    if (!activeTask || aiState.loading) return;
    if (!currentAnswerText.trim()) {
      onNotify?.('请先在作答框写下本题答案，再调用 AI 批改', 'error');
      return;
    }
    if (!byokValidation.valid) {
      setAiState({
        loading: false,
        streamText: '',
        error: `${byokValidation.errors[0]}。请前往「设置」页配置 BYOK 模型密钥，或先使用上方离线采分点勾选核分。`,
      });
      return;
    }

    setAiState({ loading: true, streamText: '', error: null });
    try {
      const materialParts = materials.map(
        (m) => `【${m.title || m.id}】${(m.paragraphs || []).join('').slice(0, 420)}`
      );
      if (activeTask.referenceAnswer) {
        materialParts.push(`\n【本题官方/机构参考答案】\n${String(activeTask.referenceAnswer).slice(0, 1800)}`);
      }
      if (activeTask.analysis) {
        materialParts.push(`\n【本题解题思路与解析】\n${String(activeTask.analysis).slice(0, 1200)}`);
      }
      const materialSummary = materialParts.join('\n');

      const taskForAI = {
        ...activeTask,
        label: activeTaskLabel,
        prompt: activeTask.prompt || activeTask.title || '',
        limitText: activeTaskLimitText || '未注明',
        requirements: activeTaskRequirements.join('；'),
        rubric: Array.isArray(activeTask.rubric) ? activeTask.rubric : [],
      };

      const grade = await gradeShenlunWithAI(settings.byok, {
        task: taskForAI,
        materialSummary,
        userAnswer: currentAnswerText,
        onChunk: (_delta, full) => {
          setAiState((prev) => ({ ...prev, streamText: full }));
        },
      });

      setAiGrades((prev) => ({ ...prev, [activeTask.id]: grade }));
      setAiState({ loading: false, streamText: '', error: null });
      onNotify?.(
        grade.totalScore !== null
          ? `AI 批改完成：${grade.totalScore} / ${grade.maxScore} 分`
          : 'AI 批改完成（已保留原始评语）',
        'success'
      );
    } catch (err) {
      setAiState({
        loading: false,
        streamText: '',
        error: err?.hint || err?.message || 'AI 批改请求失败，请改用离线采分点核分或检查设置。',
      });
    }
  };

  const handleSubmitAndGrade = async () => {
    // 交卷前取消待执行的草稿防抖
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    draftDirtyRef.current = false;
    setGradingOpen(true);
    setMobilePane('answer');
    await onSubmitPaper(
      {
        id: attemptId,
        paperId: paper.id,
        paperTitle: paper.title,
        subject: 'shenlun',
        status: 'submitted',
        startedAt,
        submittedAt: Date.now(),
        elapsedSeconds,
        shenlunAnswers,
        rubricChecks,
        selfScores,
        aiGrades,
        highlights,
        totalScore: taskScores.total > 0 ? taskScores.total : null,
      },
      paper
    );
    onNotify?.('已进入双轨核分模式（支持采分点勾选与 BYOK AI 批改）', 'success');
  };

  const handleExportMd = () => {
    const md = exportShenlunMarkdown(paper, {
      submittedAt: Date.now(),
      elapsedSeconds,
      shenlunAnswers,
      rubricChecks,
      aiGrades,
      totalScore: taskScores.total,
    });
    downloadTextFile(`${paper.shortTitle || paper.title || '申论'}_答题卡.md`, md, 'text/markdown;charset=utf-8');
    onNotify?.('已导出申论 Markdown 答题卡', 'success');
  };

  const activeAiGrade = activeTask ? aiGrades[activeTask.id] : null;

  return (
    <div className="practice-shell">
      <header className="practice-header">
        <div className="practice-header-inner">
          <div className="practice-title-group">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                await flushPendingDraft();
                onExit();
              }}
            >
              <IconArrowLeft size={15} />
              退出
            </button>
            <span className="practice-title">{paper.shortTitle || paper.title}</span>
          </div>

          <div className="practice-actions">
            <button
              type="button"
              className="timer-pill"
              aria-label={showTimer ? `已用时 ${formatDuration(elapsedSeconds)}，点击隐藏` : '静默计时中，点击显示时长'}
              onClick={() => setShowTimer((v) => !v)}
              title="点击切换计时器显示"
            >
              <IconClock size={13} />
              {showTimer ? (
                <span>{formatDuration(elapsedSeconds)}</span>
              ) : (
                <span className="hide-on-mobile">静默计时</span>
              )}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="导出 Markdown 答题卡"
              title="导出 .md 答题卡"
              onClick={handleExportMd}
            >
              <IconDownload size={14} />
              <span className="hide-on-mobile">导出 .md</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => (gradingOpen ? setGradingOpen(false) : handleSubmitAndGrade())}
            >
              {gradingOpen ? '继续编辑' : '交卷核分'}
            </button>
          </div>
        </div>
      </header>

      {/* 手机端「给定材料 / 作答区」一键平滑切换 */}
      <div className="shenlun-mobile-tabs">
        <SegmentedTabs
          ariaLabel="申论手机端材料与作答切换"
          value={mobilePane}
          onChange={setMobilePane}
          options={[
            { value: 'material', label: '给定材料' },
            { value: 'answer', label: gradingOpen ? '核分与批改' : '作答与方格纸' },
          ]}
        />
      </div>

      <div className="shenlun-layout">
        {/* 左栏：给定材料 + 划词荧光高亮 */}
        <section
          className={`shenlun-pane ${mobilePane !== 'material' ? 'is-mobile-hidden' : ''}`}
          aria-label="给定材料区"
        >
          <div className="shenlun-pane-header">
            <div className="row-wrap">
              {materials.map((m, idx) => (
                <button
                  key={m.id || idx}
                  type="button"
                  className={`chip ${idx === activeMatIdx ? 'is-active' : ''}`}
                  onClick={() => setActiveMatIdx(idx)}
                >
                  {m.title || `材料 ${idx + 1}`}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleHighlightSelection}
              title="先划选材料文字，再点击即可高亮关键采分词"
            >
              <IconHighlighter size={14} />
              高亮选中
            </button>
          </div>

          <div className="shenlun-pane-scroll">
            {activeMaterial ? (
              <>
                <div className="row-between" style={{ marginBottom: 14 }}>
                  <h2 style={{ fontSize: 16, fontWeight: 620 }}>{activeMaterial.title}</h2>
                  {(highlights[activeMaterial.id]?.length || 0) > 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setHighlights((prev) => ({ ...prev, [activeMaterial.id]: [] }))
                      }
                    >
                      清空高亮（{highlights[activeMaterial.id].length}）
                    </button>
                  )}
                </div>
                {activeMaterial.html ? (
                  <RichContent content={activeMaterial.html} className="shenlun-rich-content" />
                ) : (
                  (activeMaterial.paragraphs || []).map((para, idx) => (
                    <HighlightedParagraph
                      key={idx}
                      text={para}
                      highlights={highlights[activeMaterial.id] || []}
                      onRemoveHighlight={handleRemoveHighlight}
                    />
                  ))
                )}
              </>
            ) : (
              <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>本试卷未附带给定材料。</p>
            )}
          </div>
        </section>

        {/* 右栏：题目作答 / 25格方格纸 / 双轨核分 */}
        <section
          className={`shenlun-pane ${mobilePane !== 'answer' ? 'is-mobile-hidden' : ''}`}
          aria-label="申论作答与核分区"
        >
          <div className="shenlun-pane-header">
            <div className="row-wrap">
              {tasks.map((t, idx) => (
                <button
                  key={t.id}
                  type="button"
                  className={`chip tabular ${idx === activeTaskIdx ? 'is-active' : ''}`}
                  onClick={() => {
                    setActiveTaskIdx(idx);
                    setShowRefAnswer(false);
                    setAiState({ loading: false, streamText: '', error: null });
                  }}
                >
                  {t.label || `第${idx + 1}题`}（{t.score}分）
                </button>
              ))}
            </div>

            {gradingOpen && (
              <span className="badge badge-accent tabular">
                当前合计估分 {taskScores.total.toFixed(1)} / {paper.totalScore || 100}
              </span>
            )}
          </div>

          <div className="shenlun-pane-scroll stack-md">
            {activeTask && (
              <>
                {/* 题干要求卡片 */}
                <div className="card-subtle stack-sm">
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div className="row-wrap">
                      <span className="badge badge-accent">{activeTaskLabel}</span>
                      {activeTask.materialHint && (
                        <span className="badge badge-neutral">{activeTask.materialHint}</span>
                      )}
                      {activeTaskLimitText && (
                        <span className="badge badge-neutral">{activeTaskLimitText}</span>
                      )}
                    </div>
                    <strong className="tabular" style={{ fontSize: 13.5, color: 'var(--color-primary)' }}>
                      满分 {activeTask.score} 分
                    </strong>
                  </div>
                  <p style={{ fontSize: 14.5, fontWeight: 550, lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>
                    {activeTask.prompt || activeTask.title}
                  </p>
                  {activeTaskRequirements.length > 0 && (
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                      要求：{activeTaskRequirements.join('；')}
                    </div>
                  )}
                  {hasReferenceBlock && !gradingOpen && (
                    <div style={{ paddingTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '0 8px' }}
                        onClick={() => setShowRefAnswer((v) => !v)}
                      >
                        <IconBook size={13} />
                        {showRefAnswer ? '收起参考答案与解析' : '查看本题参考答案与解析'}
                        <IconChevronDown
                          size={13}
                          style={{
                            transform: showRefAnswer ? 'rotate(180deg)' : 'none',
                            transition: 'transform 150ms ease',
                          }}
                        />
                      </button>
                      {showRefAnswer && (
                        <div
                          className="stack-sm"
                          style={{
                            marginTop: 8,
                            padding: 12,
                            borderRadius: 8,
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {activeTask.analysis && (
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 620, color: 'var(--color-primary)', marginBottom: 4 }}>
                                解题思路与审题解析
                              </div>
                              <RichContent content={activeTask.analysis} className="shenlun-rich-content" />
                            </div>
                          )}
                          {activeTask.referenceAnswer && (
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 620, color: 'var(--color-success)', marginBottom: 4 }}>
                                参考答案
                              </div>
                              <RichContent content={activeTask.referenceAnswer} className="shenlun-rich-content" />
                            </div>
                          )}
                          {Array.isArray(activeTask.analysisImgs) && activeTask.analysisImgs.length > 0 && (
                            <div className="question-figures" style={{ margin: '4px 0 0' }}>
                              {activeTask.analysisImgs.filter(Boolean).map((src, idx) => (
                                <figure key={`${src}-${idx}`} className="question-figure">
                                  <img src={src} alt={`${activeTaskLabel} 解析配图 ${idx + 1}`} loading="lazy" />
                                </figure>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 作答与 25 格方格纸切换 */}
                <div className="row-between" style={{ flexWrap: 'wrap' }}>
                  <SegmentedTabs
                    ariaLabel="切换作答与方格纸预览"
                    value={editorMode}
                    onChange={setEditorMode}
                    options={[
                      { value: 'edit', label: '自由编辑' },
                      { value: 'grid', label: '25格方格纸预览' },
                    ]}
                  />
                  <div
                    className="tabular"
                    style={{
                      fontSize: 12.5,
                      color: isOverLimit ? 'var(--color-danger)' : 'var(--text-secondary)',
                      fontWeight: isOverLimit ? 600 : 400,
                    }}
                  >
                    已写 <strong>{charCount}</strong> 字
                    {maxChars > 0 ? ` / 上限 ${maxChars} 字` : ''}
                    {isOverLimit ? `（超出 ${charCount - maxChars} 字）` : ''}
                  </div>
                </div>

                {maxChars > 0 && (
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${charPct}%`,
                        background: isOverLimit
                          ? 'var(--color-danger)'
                          : charPct >= 80
                            ? 'var(--color-success)'
                            : 'var(--color-primary)',
                      }}
                    />
                  </div>
                )}

                {editorMode === 'edit' ? (
                  <textarea
                    className="textarea"
                    style={{
                      minHeight: gradingOpen ? 160 : 280,
                      fontSize: 'var(--reading-size)',
                      lineHeight: 1.8,
                    }}
                    placeholder={`在此作答${activeTaskLabel}，建议分条标号（一、二、三…）突出核心采分词…`}
                    value={currentAnswerText}
                    onChange={(e) =>
                      setShenlunAnswers((prev) => ({
                        ...prev,
                        [activeTask.id]: e.target.value,
                      }))
                    }
                  />
                ) : (
                  <ShenlunGridPaper text={currentAnswerText} maxChars={maxChars || 300} />
                )}

                {/* 双轨核分面板 */}
                {gradingOpen && (
                  <div className="stack-md" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                    {/* 轨道 ①：离线采分点关键词高亮 + 勾选核分 */}
                    <div className="stack-sm">
                      <div className="row-between">
                        <h3 style={{ fontSize: 14.5, fontWeight: 620 }}>
                          ① 离线采分点自评核分
                        </h3>
                        <span className="badge badge-success tabular">
                          本题估分 {taskScores.map[activeTask.id] || 0} / {activeTask.score}
                        </span>
                      </div>

                      {(activeTask.rubric || []).length === 0 ? (
                        <div className="stack-sm">
                          <div className="shenlun-self-score-row">
                            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                              对照参考答案手动估分（0–{activeTask.score} 分）：
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={activeTask.score || 100}
                              step={0.5}
                              className="input tabular"
                              style={{ width: 92, padding: '6px 10px' }}
                              aria-label={`${activeTaskLabel} 自评分数`}
                              value={selfScores[activeTask.id] ?? ''}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                setSelfScores((prev) => ({
                                  ...prev,
                                  [activeTask.id]: raw === '' ? '' : Math.max(0, Math.min(Number(activeTask.score || 100), Number(raw))),
                                }));
                              }}
                            />
                            <span className="field-hint">
                              {activeAiGrade ? '当前已优先采用下方 AI 得分' : '自动计入本卷总估分'}
                            </span>
                          </div>
                          {hasReferenceBlock && (
                            <div
                              className="stack-sm"
                              style={{
                                padding: 12,
                                borderRadius: 8,
                                background: 'var(--bg-canvas)',
                                border: '1px solid var(--border-subtle)',
                              }}
                            >
                              {activeTask.analysis && (
                                <div>
                                  <div style={{ fontSize: 12.5, fontWeight: 620, color: 'var(--color-primary)', marginBottom: 4 }}>
                                    审题与解题解析
                                  </div>
                                  <RichContent content={activeTask.analysis} className="shenlun-rich-content" />
                                </div>
                              )}
                              {activeTask.referenceAnswer && (
                                <div>
                                  <div style={{ fontSize: 12.5, fontWeight: 620, color: 'var(--color-success)', marginBottom: 4 }}>
                                    参考答案
                                  </div>
                                  <RichContent content={activeTask.referenceAnswer} className="shenlun-rich-content" />
                                </div>
                              )}
                              {Array.isArray(activeTask.analysisImgs) && activeTask.analysisImgs.length > 0 && (
                                <div className="question-figures" style={{ margin: '4px 0 0' }}>
                                  {activeTask.analysisImgs.filter(Boolean).map((src, idx) => (
                                    <figure key={`${src}-${idx}`} className="question-figure">
                                      <img src={src} alt={`${activeTaskLabel} 解析配图 ${idx + 1}`} loading="lazy" />
                                    </figure>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="stack-sm">
                          {activeTask.rubric.map((r) => {
                            const checkedList = Array.isArray(rubricChecks[activeTask.id])
                              ? rubricChecks[activeTask.id]
                              : [];
                            const checked = checkedList.includes(r.id);
                            const hits = keywordMatches[r.id] || [];
                            return (
                              <label
                                key={r.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: 10,
                                  padding: '10px 12px',
                                  borderRadius: 8,
                                  border: `1px solid ${
                                    checked
                                      ? 'var(--color-success-border)'
                                      : hits.length > 0
                                        ? 'var(--color-primary-border)'
                                        : 'var(--border-subtle)'
                                  }`,
                                  background: checked
                                    ? 'var(--color-success-soft)'
                                    : 'var(--bg-canvas)',
                                  cursor: 'pointer',
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  style={{ marginTop: 3 }}
                                  onChange={(e) =>
                                    setRubricChecks((prev) => {
                                      const cur = Array.isArray(prev[activeTask.id])
                                        ? prev[activeTask.id]
                                        : [];
                                      const nextList = e.target.checked
                                        ? Array.from(new Set([...cur, r.id]))
                                        : cur.filter((id) => id !== r.id);
                                      return {
                                        ...prev,
                                        [activeTask.id]: nextList,
                                      };
                                    })
                                  }
                                />
                                <div style={{ flex: 1 }}>
                                  <div className="row-between" style={{ gap: 8 }}>
                                    <span style={{ fontSize: 13.5, lineHeight: 1.55 }}>{r.point}</span>
                                    <span className="badge badge-neutral tabular">{r.score}分</span>
                                  </div>
                                  {(r.keywords || []).length > 0 && (
                                    <div className="row-wrap" style={{ marginTop: 6 }}>
                                      {r.keywords.map((kw) => {
                                        const isHit = hits.includes(kw);
                                        return (
                                          <span
                                            key={kw}
                                            className={`badge ${isHit ? 'badge-success' : 'badge-neutral'}`}
                                            style={{ fontSize: 11 }}
                                          >
                                            {isHit ? '✓ ' : ''}
                                            {kw}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {(activeTask.rubric || []).length > 0 && hasReferenceBlock && (
                        <div
                          className="stack-sm"
                          style={{
                            padding: 12,
                            borderRadius: 8,
                            background: 'var(--bg-canvas)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {activeTask.analysis && (
                            <div>
                              <div style={{ fontSize: 12.5, fontWeight: 620, color: 'var(--color-primary)', marginBottom: 4 }}>
                                审题与解题解析
                              </div>
                              <RichContent content={activeTask.analysis} className="shenlun-rich-content" />
                            </div>
                          )}
                          {activeTask.referenceAnswer && (
                            <div>
                              <div style={{ fontSize: 12.5, fontWeight: 620, color: 'var(--color-success)', marginBottom: 4 }}>
                                参考答案
                              </div>
                              <RichContent content={activeTask.referenceAnswer} className="shenlun-rich-content" />
                            </div>
                          )}
                          {Array.isArray(activeTask.analysisImgs) && activeTask.analysisImgs.length > 0 && (
                            <div className="question-figures" style={{ margin: '4px 0 0' }}>
                              {activeTask.analysisImgs.filter(Boolean).map((src, idx) => (
                                <figure key={`${src}-${idx}`} className="question-figure">
                                  <img src={src} alt={`${activeTaskLabel} 解析配图 ${idx + 1}`} loading="lazy" />
                                </figure>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 轨道 ②：BYOK AI 结构化流式批改 */}
                    <div
                      className="card-subtle stack-sm"
                      style={{ borderColor: 'var(--border-default)' }}
                    >
                      <div className="row-between" style={{ flexWrap: 'wrap' }}>
                        <div>
                          <h3 style={{ fontSize: 14.5, fontWeight: 620, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <IconSpark size={15} />
                            ② BYOK AI 申论阅卷批改
                          </h3>
                          <p className="field-hint" style={{ marginTop: 2 }}>
                            使用你在「设置」中自带的模型密钥，按采分点结构化评分与示范改写
                          </p>
                        </div>

                        <div className="row-wrap">
                          {!byokValidation.valid && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={onGoSettings}
                            >
                              去配置密钥
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={aiState.loading || !currentAnswerText.trim()}
                            onClick={handleRunAIGrading}
                          >
                            {aiState.loading ? <span className="spinner" /> : <IconSpark size={14} />}
                            {aiState.loading ? 'AI 阅卷中…' : activeAiGrade ? '重新 AI 批改' : 'AI 批改本题'}
                          </button>
                        </div>
                      </div>

                      {aiState.loading && aiState.streamText && (
                        <pre
                          style={{
                            margin: 0,
                            padding: 10,
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 8,
                            fontSize: 12,
                            fontFamily: 'var(--font-mono)',
                            whiteSpace: 'pre-wrap',
                            maxHeight: 160,
                            overflowY: 'auto',
                          }}
                        >
                          {aiState.streamText}
                        </pre>
                      )}

                      {aiState.error && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 8,
                            background: 'var(--color-danger-soft)',
                            border: '1px solid var(--color-danger-border)',
                            color: 'var(--color-danger)',
                            fontSize: 12.5,
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 8,
                          }}
                        >
                          <IconAlert size={15} />
                          <span>{aiState.error}</span>
                        </div>
                      )}

                      {activeAiGrade && (
                        <div
                          className="stack-sm"
                          style={{
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 8,
                            padding: 14,
                          }}
                        >
                          <div className="row-between">
                            <strong style={{ fontSize: 15, color: 'var(--color-primary)' }} className="tabular">
                              AI 评分：{activeAiGrade.totalScore} / {activeAiGrade.maxScore} 分
                            </strong>
                            <span className="badge badge-accent">{activeAiGrade.level}</span>
                          </div>

                          {(activeAiGrade.rubricMatches || []).length > 0 && (
                            <div className="stack-sm">
                              {activeAiGrade.rubricMatches.map((rm, idx) => (
                                <div
                                  key={idx}
                                  style={{
                                    fontSize: 12.5,
                                    padding: '6px 8px',
                                    borderRadius: 6,
                                    background: 'var(--bg-canvas)',
                                  }}
                                >
                                  <div className="row-between">
                                    <span style={{ fontWeight: 550 }}>{rm.point}</span>
                                    <span
                                      className={`badge ${
                                        rm.status === 'hit'
                                          ? 'badge-success'
                                          : rm.status === 'partial'
                                            ? 'badge-warn'
                                            : 'badge-danger'
                                      } tabular`}
                                    >
                                      {rm.status === 'hit' ? '命中' : rm.status === 'partial' ? '部分' : '漏点'} +{rm.score}
                                    </span>
                                  </div>
                                  {rm.comment && (
                                    <div style={{ color: 'var(--text-secondary)', marginTop: 3 }}>
                                      {rm.comment}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {(activeAiGrade.strengths || []).length > 0 && (
                            <div style={{ fontSize: 13 }}>
                              <strong style={{ color: 'var(--color-success)' }}>亮点：</strong>
                              {activeAiGrade.strengths.join('；')}
                            </div>
                          )}

                          {(activeAiGrade.improvements || []).length > 0 && (
                            <div style={{ fontSize: 13 }}>
                              <strong style={{ color: 'var(--color-warning)' }}>改进建议：</strong>
                              {activeAiGrade.improvements.join('；')}
                            </div>
                          )}

                          {activeAiGrade.rewrittenSample && (
                            <div
                              style={{
                                fontSize: 13,
                                background: 'var(--bg-canvas)',
                                padding: 10,
                                borderRadius: 6,
                                lineHeight: 1.7,
                              }}
                            >
                              <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                                <IconCheck size={14} />
                                高分改写示范
                              </div>
                              <div style={{ whiteSpace: 'pre-wrap' }}>{activeAiGrade.rewrittenSample}</div>
                            </div>
                          )}

                          {activeAiGrade.parseFallback && activeAiGrade.rawText && (
                            <div
                              style={{
                                fontSize: 12.5,
                                background: 'var(--bg-canvas)',
                                padding: 10,
                                borderRadius: 6,
                                lineHeight: 1.65,
                                whiteSpace: 'pre-wrap',
                              }}
                            >
                              <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--color-warning)' }}>
                                模型原始批改内容（JSON 解析降级展示）
                              </div>
                              {activeAiGrade.rawText}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
