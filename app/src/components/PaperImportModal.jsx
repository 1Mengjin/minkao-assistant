import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyAnswerKeyToPaper,
  buildProofreadReport,
  parseRawPaper,
  patchQuestion,
} from '../core/parser.js';
import { Modal, SegmentedTabs } from './UI.jsx';
import { IconAlert, IconCheck, IconFile, IconUpload } from './Icons.jsx';

const SAMPLE_XINGCE_TEXT = `2026年福建省考行测自测模拟卷
第一部分 政治理论
1. 新质生产力是以科技创新为主导、实现关键性颠覆性技术突破而产生的生产力。下列关于新质生产力的表述，最准确的是：
A. 仅存在于互联网和人工智能领域
B. 以全要素生产率大幅提升为核心标志
C. 意味着全面放弃传统制造业
D. 主要依靠资源要素规模扩张驱动

2. 福建省深化拓展“深学争优、敢为争先、实干争效”行动，其核心导向是：
A. 推动高质量发展与抓落实见实效
B. 单纯压缩基层常规工作时长
C. 取消跨部门协同考核机制
D. 减少实体经济政策扶持力度

第三部分 言语理解与表达
3. 基层治理既需要刚性的制度规范，也需要柔性的协商共治。只有将二者有机结合，才能避免“一管就死、一放就乱”的治理困境。这段文字意在强调：
A. 基层治理应以柔性协商完全替代制度规范
B. 刚柔并济是破解基层治理困境的关键
C. 制度规范往往会导致治理僵化
D. 基层治理的核心难题是资源不足

参考答案：1.B 2.A 3.B`;

export function PaperImportModal({ open, onClose, onSavePaper }) {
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

  const handleClose = () => {
    onClose();
  };

  const handleFile = async (file) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf') {
      setFileHint(
        `已检测到 PDF 文件「${file.name}」。纯离线环境未内置大型 PDF 解析引擎，建议在 PDF 阅读器中全选复制文本并直接粘贴到下方输入框，解析器会自动剥离页眉页脚与机构水印。`
      );
      return;
    }
    try {
      const text = await file.text();
      setFileHint(`已载入文件：${file.name}（${(file.size / 1024).toFixed(1)} KB）`);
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
      onClose={handleClose}
      title="导入与解析试卷"
      subtitle="支持标准 JSON、行测/申论纯文本或 Markdown 粘贴，自动识别题干、选项、材料与文末答案块"
      large
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={handleClose}>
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
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            transition: 'all var(--dur-fast) var(--ease-out-expo)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 8,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-primary)',
              }}
            >
              <IconUpload size={16} />
            </div>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 550 }}>拖拽或选择本地试卷文件</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                支持 .json / .txt / .md（PDF 请复制文本粘贴）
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
                setCustomTitle('2026年福建省考行测自测模拟卷');
                setRawText(SAMPLE_XINGCE_TEXT);
                setFileHint('已填入示例试卷，可直接体验解析与在线修补');
              }}
            >
              填入示例
            </button>
          </div>
        </div>

        {fileHint && (
          <div
            style={{
              fontSize: 12.5,
              color: 'var(--text-secondary)',
              background: 'var(--bg-subtle)',
              padding: '8px 12px',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            {fileHint}
          </div>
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
              placeholder="例如：2025 联考行测真题（自动提取首行）"
              value={customTitle}
              onChange={(e) => handleApplyTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <span className="field-label">科目识别模式</span>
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
            <label htmlFor="import-raw-text">粘贴试卷文本 / JSON</label>
            {rawText && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleReset}>
                清空重来
              </button>
            )}
          </div>
          <textarea
            id="import-raw-text"
            className="textarea"
            style={{ minHeight: 140, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
            placeholder="在此粘贴行测题目（支持 1. / 1、 / （1） 题号与 A-D 选项，文末可附参考答案）或申论给定材料与作答要求…"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
          />
        </div>

        {/* 实时解析结果与可视化校对 */}
        {parsedState && (
          <div className="card-subtle stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="row-wrap">
                <span className="badge badge-accent">
                  {parsedState.subject === 'shenlun' ? '申论试卷' : '行测试卷'}
                </span>
                <span className={`badge ${confidenceColor} tabular`}>
                  解析置信度 {confidencePct}%
                </span>
                <span className="badge badge-neutral tabular">
                  共 {parsedState.stats?.total || 0} 题 · 完整 {parsedState.stats?.complete || 0} 题
                </span>
                {parsedState.subject === 'xingce' && (
                  <span className="badge badge-neutral tabular">
                    已配答案 {parsedState.stats?.hasAnswersCount || 0} 题
                  </span>
                )}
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
              <div className="stack-sm" style={{ background: 'var(--bg-surface)', padding: 12, borderRadius: 8, border: '1px solid var(--border-subtle)' }}>
                <textarea
                  className="textarea"
                  style={{ minHeight: 68 }}
                  placeholder="粘贴参考答案块，支持格式如：1-5 ABCDA 6-10 BCDAB 或 1.A 2.B 或纯字母串 ABCD..."
                  value={answerKeyDraft}
                  onChange={(e) => setAnswerKeyDraft(e.target.value)}
                />
                <div className="row-between">
                  <span className="field-hint">自动按题号回填到当前解析试卷</span>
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

            {/* 异常问题高亮与一键点开修补 */}
            {parsedState.issues?.length > 0 ? (
              <div className="stack-sm">
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  校对提示（点击具体题号可现场修补）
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
                        borderRadius: 6,
                        background:
                          issue.severity === 'error'
                            ? 'var(--color-danger-soft)'
                            : 'var(--color-warning-soft)',
                        border: `1px solid ${
                          issue.severity === 'error'
                            ? 'var(--color-danger-border)'
                            : 'var(--color-warning-border)'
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
                          修补第 {issue.qid} 题
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconCheck size={15} />
                结构校验通过，未发现缺项或格式异常，可直接入库开刷。
              </div>
            )}

            {/* 快速题目浏览条（点击任意题号在线校对） */}
            {parsedState.subject === 'xingce' && (parsedState.paper.questions || []).length > 0 && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  快速抽查题目（点击题号可编辑题干/选项/答案）：
                </div>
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
              </div>
            )}

            {/* 现场修补表单 */}
            {editingItem && parsedState.subject === 'xingce' && (
              <div
                className="stack-sm"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-md)',
                  padding: 14,
                }}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 13.5 }}>正在校对第 {editingItem.id} 题</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditingQid(null)}
                  >
                    完成修补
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
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>参考答案：</span>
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
