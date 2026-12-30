import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyAnswerKeyToPaper,
  buildProofreadReport,
  parseRawPaper,
  patchQuestion,
} from '../core/parser.js';
import { Modal, SegmentedTabs } from './UI.jsx';
import { IconAlert, IconCheck, IconFile, IconUpload } from './Icons.jsx';

function buildSampleText(provinceName = '省考') {
  const label = provinceName ? `${provinceName}省考` : '省考';
  return `2026年${label}行测自测模拟卷
第一部分 政治理论
1. 新质生产力是以科技创新为主导、实现关键性颠覆性技术突破而产生的生产力。下列关于新质生产力的表述，最准确的是：
A. 仅存在于互联网和人工智能领域
B. 以全要素生产率大幅提升为核心标志
C. 意味着全面放弃传统制造业
D. 主要依靠资源要素规模扩张驱动

第三部分 言语理解与表达
2. 基层治理既需要刚性的制度规范，也需要柔性的协商共治。只有将二者有机结合，才能避免“一管就死、一放就乱”的治理困境。这段文字意在强调：
A. 基层治理应以柔性协商完全替代制度规范
B. 刚柔并济是破解基层治理困境的关键
C. 制度规范往往会导致治理僵化
D. 基层治理的核心难题是资源不足

参考答案：1.B 2.B`;
}

export function PaperImportModal({ open, onClose, onSavePaper, provinceName = '' }) {
  const fileInputRef = useRef(null);
  const [rawText, setRawText] = useState('');
  const [subjectHint, setSubjectHint] = useState('auto');
  const [customTitle, setCustomTitle] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [fileHint, setFileHint] = useState('');
  const [parsedState, setParsedState] = useState(null);
  const [editingQid, setEditingQid] = useState(null);
  const [answerKeyDraft, setAnswerKeyDraft] = useState('');
  const [showAnswerBox, setShowAnswerBox] = useState(false);
  const [saving, setSaving] = useState(false);

  // 实时解析
  useEffect(() => {
    if (!rawText.trim()) {
      setParsedState(null);
      setEditingQid(null);
      return;
    }
    const timer = setTimeout(() => {
      const res = parseRawPaper(rawText, {
        subject: subjectHint,
        title: customTitle.trim() || undefined,
      });
      setParsedState(res);
      if (!customTitle.trim() && res.paper?.title) {
        setCustomTitle(res.paper.title);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [rawText, subjectHint]);

  const handleReset = () => {
    setRawText('');
    setCustomTitle('');
    setSubjectHint('auto');
    setFileHint('');
    setParsedState(null);
    setEditingQid(null);
    setAnswerKeyDraft('');
    setShowAnswerBox(false);
  };

  const handleFile = async (file) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf') {
      setFileHint(
        `检测到 PDF「${file.name}」。离线环境不解析 PDF 二进制，请在 PDF 阅读器中复制文字粘贴到下方。`
      );
      return;
    }
    try {
      const text = await file.text();
      setFileHint(`已载入：${file.name}（${(file.size / 1024).toFixed(1)} KB）`);
      if (!customTitle.trim()) {
        setCustomTitle(file.name.replace(/\.(json|txt|md)$/i, ''));
      }
      setRawText(text);
    } catch (err) {
      setFileHint(`读取文件失败：${err.message}`);
    }
  };

  const handleApplyTitle = (val) => {
    setCustomTitle(val);
    if (parsedState?.paper) {
      setParsedState((prev) =>
        prev ? { ...prev, paper: { ...prev.paper, title: val || prev.paper.title } } : prev
      );
    }
  };

  const handlePatch = (qid, patch) => {
    if (!parsedState?.paper) return;
    try {
      const nextPaper = patchQuestion(parsedState.paper, qid, patch);
      const report = buildProofreadReport(nextPaper);
      setParsedState((prev) => ({
        ...prev,
        paper: nextPaper,
        ...report,
      }));
    } catch {
      // ignore invalid patch
    }
  };

  const handleApplyAnswers = () => {
    if (!parsedState?.paper || !answerKeyDraft.trim()) return;
    try {
      const res = applyAnswerKeyToPaper(parsedState.paper, answerKeyDraft);
      setParsedState((prev) => ({
        ...prev,
        paper: res.paper,
        confidence: res.confidence,
        issues: res.issues,
        stats: res.stats,
      }));
      setAnswerKeyDraft('');
      setShowAnswerBox(false);
    } catch {
      // ignore
    }
  };

  const editingItem = useMemo(() => {
    if (!parsedState?.paper || editingQid === null) return null;
    if (parsedState.subject === 'shenlun') {
      return (parsedState.paper.tasks || []).find((t) => String(t.id) === String(editingQid)) || null;
    }
    return (parsedState.paper.questions || []).find((q) => String(q.id) === String(editingQid)) || null;
  }, [parsedState, editingQid]);

  const canImport = Boolean(
    parsedState?.paper &&
      ((parsedState.subject === 'xingce' && (parsedState.paper.questions || []).length > 0) ||
        (parsedState.subject === 'shenlun' && (parsedState.paper.tasks || []).length > 0))
  );

  const handleSubmit = async (startImmediately) => {
    if (!canImport || saving) return;
    setSaving(true);
    try {
      const paperToSave = {
        ...parsedState.paper,
        title: customTitle.trim() || parsedState.paper.title || '自定义导入试卷',
        province: parsedState.paper.province || provinceName || undefined,
      };
      await onSavePaper(paperToSave, { startImmediately });
      handleReset();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const confidencePct = parsedState
    ? Math.round(
        parsedState.confidence <= 1
          ? parsedState.confidence * 100
          : parsedState.confidence
      )
    : 0;

  const confidenceColor =
    !parsedState
      ? 'badge-neutral'
      : confidencePct >= 85
        ? 'badge-success'
        : confidencePct >= 60
          ? 'badge-warn'
          : 'badge-danger';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={provinceName ? `导入${provinceName}试卷` : '导入试卷'}
      large
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!canImport || saving}
            onClick={() => handleSubmit(false)}
          >
            仅入库保存
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canImport || saving}
            onClick={() => handleSubmit(true)}
          >
            {saving ? <span className="spinner" /> : <IconCheck size={15} />}
            入库并开始刷题
          </button>
        </>
      }
    >
      <div className="stack-md">
        {/* 上传拖拽区 */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
          style={{
            border: `1px dashed ${dragOver ? 'var(--color-primary)' : 'var(--border-strong)'}`,
            background: dragOver ? 'var(--color-primary-soft)' : 'var(--bg-canvas)',
            borderRadius: 'var(--radius-md)',
            padding: '13px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ color: 'var(--color-primary)', display: 'inline-flex' }}>
              <IconUpload size={17} />
            </span>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 550 }}>拖拽或选择 .json / .txt / .md</div>
              <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                PDF 请复制全文粘贴至下方文本框
              </div>
            </div>
          </div>
          <div className="row-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt,.md,.pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <IconFile size={14} />
              选择文件
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const label = provinceName ? `${provinceName}省考` : '省考';
                setCustomTitle(`2026年${label}行测自测模拟卷`);
                setRawText(buildSampleText(provinceName));
                setFileHint('已填入示例文本');
              }}
            >
              填入示例
            </button>
          </div>
        </div>

        {fileHint && (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{fileHint}</div>
        )}

        {/* 试卷标题与科目模式 */}
        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="import-paper-title">
              试卷名称
            </label>
            <input
              id="import-paper-title"
              className="input"
              placeholder={`例如：2025 ${provinceName || '联考'}行测真题`}
              value={customTitle}
              onChange={(e) => handleApplyTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <span className="field-label">科目</span>
            <SegmentedTabs
              ariaLabel="导入科目模式"
              value={subjectHint}
              onChange={setSubjectHint}
              options={[
                { value: 'auto', label: '自动识别' },
                { value: 'xingce', label: '行测' },
                { value: 'shenlun', label: '申论' },
              ]}
            />
          </div>
        </div>

        {/* 文本粘贴区 */}
        <div className="field">
          <div className="field-label">
            <label htmlFor="import-raw-text">粘贴文本或 JSON</label>
            {rawText && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleReset}>
                清空
              </button>
            )}
          </div>
          <textarea
            id="import-raw-text"
            className="textarea"
            style={{ minHeight: 136, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
            placeholder="支持 1. / 1、 / （1） 题号与 A–D 选项，文末可附参考答案；或粘贴申论材料与题目…"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
          />
        </div>

        {/* 实时解析结果（使用分割线，不再框套框） */}
        {parsedState && (
          <div className="subsection stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="row-wrap" style={{ gap: 10 }}>
                <strong style={{ fontSize: 14 }}>
                  {parsedState.subject === 'shenlun' ? '申论' : '行测'} · {parsedState.stats?.total || 0} 题
                </strong>
                <span className={`badge ${confidenceColor} tabular`}>
                  置信度 {confidencePct}%
                </span>
                <span className="meta-text tabular">
                  完整 {parsedState.stats?.complete || 0} 题
                  {parsedState.subject === 'xingce'
                    ? ` · 已配答案 ${parsedState.stats?.hasAnswersCount || 0} 题`
                    : ''}
                </span>
              </div>

              {parsedState.subject === 'xingce' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowAnswerBox((v) => !v)}
                >
                  {showAnswerBox ? '收起答案框' : '补贴参考答案'}
                </button>
              )}
            </div>

            {showAnswerBox && (
              <div className="card-subtle stack-sm">
                <textarea
                  className="textarea"
                  style={{ minHeight: 68 }}
                  placeholder="粘贴答案：如 1-5 ABCDA 6-10 BCDAB 或 1.A 2.B 或纯字母串 ABCD..."
                  value={answerKeyDraft}
                  onChange={(e) => setAnswerKeyDraft(e.target.value)}
                />
                <div className="row-between">
                  <span className="field-hint">按题号自动回填</span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!answerKeyDraft.trim()}
                    onClick={handleApplyAnswers}
                  >
                    回填答案
                  </button>
                </div>
              </div>
            )}

            {parsedState.issues?.length > 0 ? (
              <div className="stack-sm">
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  发现 {parsedState.issues.length} 处待校对项
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
                  {parsedState.issues.map((issue, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 'var(--radius-xs)',
                        background:
                          issue.severity === 'error'
                            ? 'var(--color-danger-soft)'
                            : 'var(--color-warning-soft)',
                        borderLeft: `2px solid ${
                          issue.severity === 'error'
                            ? 'var(--color-danger)'
                            : 'var(--color-warning)'
                        }`,
                        fontSize: 12.5,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <IconAlert size={14} />
                        {issue.message}
                      </span>
                      {issue.qid !== null && issue.qid !== undefined && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setEditingQid(issue.qid)}
                        >
                          修补 #{issue.qid}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconCheck size={15} />
                结构校验通过，可直接入库。
              </div>
            )}

            {parsedState.subject === 'xingce' && (parsedState.paper.questions || []).length > 0 && (
              <div className="row-wrap">
                {(parsedState.paper.questions || []).slice(0, 30).map((q) => {
                  const hasIssue = parsedState.issues?.some((i) => String(i.qid) === String(q.id));
                  const isEditing = String(editingQid) === String(q.id);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      className={`chip tabular ${isEditing ? 'is-active' : ''}`}
                      style={
                        !isEditing && hasIssue
                          ? {
                              borderColor: 'var(--color-warning-border)',
                              background: 'var(--color-warning-soft)',
                              color: 'var(--color-warning)',
                            }
                          : undefined
                      }
                      onClick={() => setEditingQid(isEditing ? null : q.id)}
                    >
                      #{q.id} {q.answer ? `· ${q.answer}` : ''}
                    </button>
                  );
                })}
                {(parsedState.paper.questions || []).length > 30 && (
                  <span className="field-hint">
                    等共 {parsedState.paper.questions.length} 题
                  </span>
                )}
              </div>
            )}

            {editingItem && parsedState.subject === 'xingce' && (
              <div className="card-subtle stack-sm">
                <div className="row-between">
                  <strong style={{ fontSize: 13.5 }}>校对第 {editingItem.id} 题</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditingQid(null)}
                  >
                    完成
                  </button>
                </div>
                <div className="field">
                  <label className="field-label">题干</label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68 }}
                    value={editingItem.stem || ''}
                    onChange={(e) => handlePatch(editingItem.id, { stem: e.target.value })}
                  />
                </div>
                <div className="grid-2">
                  {['A', 'B', 'C', 'D'].map((letter) => (
                    <div className="field" key={letter}>
                      <label className="field-label">选项 {letter}</label>
                      <input
                        className="input"
                        value={editingItem.options?.[letter] || ''}
                        onChange={(e) =>
                          handlePatch(editingItem.id, {
                            options: { [letter]: e.target.value },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
                <div className="row-wrap" style={{ marginTop: 4 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>答案：</span>
                  {['A', 'B', 'C', 'D', ''].map((ans) => (
                    <button
                      key={ans || 'none'}
                      type="button"
                      className={`chip ${editingItem.answer === ans ? 'is-active' : ''}`}
                      onClick={() => handlePatch(editingItem.id, { answer: ans })}
                    >
                      {ans || '暂缺'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
