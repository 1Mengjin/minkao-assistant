import React, { useMemo, useState } from 'react';
import { DEFAULT_FJ_SECTIONS } from '../core/schema.js';
import {
  EmptyState,
  ErrorState,
  SegmentedTabs,
  SkeletonList,
  formatDateTime,
} from '../components/UI.jsx';
import {
  IconArrowRight,
  IconBook,
  IconClock,
  IconPlus,
  IconSpark,
  IconTrash,
} from '../components/Icons.jsx';

export function HomeView({
  builtInPapers,
  customPapers,
  attempts,
  loading,
  error,
  onRetryLoad,
  onOpenPaper,
  onOpenModulePractice,
  onOpenImport,
  onDeleteCustomPaper,
  onResumeDraft,
}) {
  const [filter, setFilter] = useState('all');

  const allPapers = useMemo(() => {
    const builtIns = (builtInPapers || []).map((p) => ({ ...p, isCustom: false }));
    const customs = (customPapers || []).map((p) => ({
      ...p,
      isCustom: true,
      questionCount:
        p.subject === 'shenlun'
          ? (p.tasks || []).length
          : (p.questions || []).length,
    }));
    return [...builtIns, ...customs];
  }, [builtInPapers, customPapers]);

  const filteredPapers = useMemo(() => {
    if (filter === 'all') return allPapers;
    return allPapers.filter((p) => p.subject === filter);
  }, [allPapers, filter]);

  const latestDraft = useMemo(() => {
    const drafts = (attempts || []).filter((a) => a.status === 'draft');
    return drafts[0] || null;
  }, [attempts]);

  const latestByPaperId = useMemo(() => {
    const map = new Map();
    for (const a of attempts || []) {
      if (!map.has(a.paperId)) {
        map.set(a.paperId, a);
      }
    }
    return map;
  }, [attempts]);

  const draftSummary = useMemo(() => {
    if (!latestDraft) return null;
    const answeredCount =
      latestDraft.subject === 'shenlun'
        ? Object.values(latestDraft.shenlunAnswers || {}).filter((v) => String(v || '').trim()).length
        : Object.keys(latestDraft.answers || {}).length;
    return {
      ...latestDraft,
      answeredCount,
    };
  }, [latestDraft]);

  const hasBuiltinXingce = useMemo(
    () => (builtInPapers || []).some((p) => p.subject === 'xingce'),
    [builtInPapers]
  );

  return (
    <div className="stack-lg">
      {/* 顶部紧凑操作头 */}
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">题库与沉浸刷题</h1>
          <p className="page-subtitle">
            内置 2026 福建省考真题，支持多格式自定义试卷导入校对；答题过程零干扰静默记录
          </p>
        </div>
        <div className="row-wrap">
          <SegmentedTabs
            ariaLabel="按科目筛选试卷"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: '全部', count: allPapers.length },
              {
                value: 'xingce',
                label: '行测',
                count: allPapers.filter((p) => p.subject === 'xingce').length,
              },
              {
                value: 'shenlun',
                label: '申论',
                count: allPapers.filter((p) => p.subject === 'shenlun').length,
              },
            ]}
          />
          <button type="button" className="btn btn-secondary" onClick={onOpenImport}>
            <IconPlus size={15} />
            导入试卷
          </button>
        </div>
      </div>

      {/* 续做快捷入口条 */}
      {draftSummary && (
        <div
          className="card card-compact row-between"
          style={{
            borderColor: 'var(--color-primary-border)',
            background: 'var(--bg-surface)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <span className="badge badge-accent">未交卷草稿</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
                {draftSummary.paperTitle || '上次未完成作答'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }} className="tabular">
                已作答 {draftSummary.answeredCount} 题 · 上次保存 {formatDateTime(draftSummary.updatedAt)}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onResumeDraft(draftSummary)}
          >
            继续作答
            <IconArrowRight size={14} />
          </button>
        </div>
      )}

      {/* 试卷列表 */}
      {loading ? (
        <SkeletonList count={4} />
      ) : error ? (
        <ErrorState
          title="内置题库加载失败"
          description={error}
          onRetry={onRetryLoad}
        />
      ) : filteredPapers.length === 0 ? (
        <EmptyState
          icon={<IconBook size={20} />}
          title="当前筛选下暂无试卷"
          description="你可以切换筛选条件，或直接粘贴/上传 JSON、TXT、Markdown 格式的真题与模拟卷。"
          action={
            <button type="button" className="btn btn-primary" onClick={onOpenImport}>
              <IconPlus size={15} />
              导入第一份试卷
            </button>
          }
        />
      ) : (
        <div className="grid-2">
          {filteredPapers.map((paper) => {
            const latest = latestByPaperId.get(paper.id);
            const hasDraft = latest?.status === 'draft';
            const lastScore =
              latest?.status === 'submitted' && typeof latest.totalScore === 'number'
                ? latest.totalScore
                : null;
            const isXingce = paper.subject === 'xingce';

            return (
              <div
                key={paper.id}
                className="card stack-sm"
                style={{ justifyContent: 'space-between' }}
              >
                <div className="stack-sm">
                  <div className="row-between">
                    <div className="row-wrap">
                      <span className={`badge ${isXingce ? 'badge-accent' : 'badge-neutral'}`}>
                        {isXingce ? '行测' : '申论'}
                      </span>
                      {paper.year && (
                        <span className="badge badge-neutral tabular">
                          {paper.province || '福建'} {paper.year}
                        </span>
                      )}
                      {paper.isCustom && <span className="badge badge-warn">自导试卷</span>}
                    </div>
                    {paper.isCustom && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '0 6px', color: 'var(--text-muted)' }}
                        title="删除此自导试卷"
                        aria-label={`删除 ${paper.title}`}
                        onClick={() => onDeleteCustomPaper(paper.id)}
                      >
                        <IconTrash size={14} />
                      </button>
                    )}
                  </div>

                  <div>
                    <h2 style={{ fontSize: 16.5, fontWeight: 620, lineHeight: 1.4 }}>
                      {paper.title}
                    </h2>
                    {paper.sourceNote && (
                      <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                        {paper.sourceNote}
                      </p>
                    )}
                  </div>

                  <div
                    className="row-wrap tabular"
                    style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}
                  >
                    <span>
                      {paper.questionCount || (isXingce ? 120 : 4)} {isXingce ? '道选择题' : '道大题'}
                    </span>
                    <span>·</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <IconClock size={13} />
                      {paper.durationMinutes || (isXingce ? 120 : 150)} 分钟
                    </span>
                    <span>·</span>
                    <span>满分 {paper.totalScore || 100} 分</span>
                  </div>
                </div>

                <div
                  className="row-between"
                  style={{
                    marginTop: 12,
                    paddingTop: 12,
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }} className="tabular">
                    {hasDraft
                      ? `上次有未交卷草稿（${formatDateTime(latest.updatedAt)}）`
                      : lastScore !== null
                        ? `最近得分 ${lastScore.toFixed(1)} 分`
                        : '尚未作答'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onOpenPaper(paper)}
                  >
                    {hasDraft ? '继续刷题' : '开始刷题'}
                    <IconArrowRight size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 行测模块专项快速抽题 */}
      {hasBuiltinXingce && (
        <section className="stack-sm">
          <div className="row-between">
            <div>
              <h2 style={{ fontSize: 16, fontWeight: 620 }}>行测模块专项快刷</h2>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                单模块限时专注训练，交卷后同样纳入复盘与错题本
              </p>
            </div>
            <span className="badge badge-neutral">
              <IconSpark size={12} />
              基于 2026 福建真题
            </span>
          </div>

          <div className="grid-3">
            {DEFAULT_FJ_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                className="card card-compact card-interactive"
                onClick={() => onOpenModulePractice(sec)}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 14.5 }}>{sec.name}</strong>
                  <span
                    className={`badge ${
                      sec.difficulty === '易提分'
                        ? 'badge-success'
                        : sec.difficulty === '难'
                          ? 'badge-warn'
                          : 'badge-neutral'
                    }`}
                  >
                    {sec.difficulty}
                  </span>
                </div>
                <div
                  className="row-between tabular"
                  style={{ marginTop: 8, fontSize: 12, color: 'var(--text-secondary)' }}
                >
                  <span>
                    {sec.count} 题 · 建议 {sec.recommendedMinutes} 分钟
                  </span>
                  <span style={{ color: 'var(--color-primary)', fontWeight: 550 }}>
                    进入 →
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
