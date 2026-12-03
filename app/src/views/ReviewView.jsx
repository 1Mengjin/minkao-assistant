import React, { useMemo, useState } from 'react';
import { DEFAULT_FJ_SECTIONS } from '../core/schema.js';
import { ModuleAbilityBars, ScoreTrendChart } from '../components/Charts.jsx';
import { EmptyState, SegmentedTabs, formatDateTime, formatDuration } from '../components/UI.jsx';
import {
  IconArrowRight,
  IconBook,
  IconCheck,
  IconRefresh,
} from '../components/Icons.jsx';

export function ReviewView({
  attempts,
  wrongQuestions,
  onStartWrongBook,
  onToggleMastered,
  onGoPractice,
  onJumpToKaoqing,
}) {
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('unmastered');
  const [expandedId, setExpandedId] = useState(null);

  const submittedAttempts = useMemo(
    () => (attempts || []).filter((a) => a.status === 'submitted'),
    [attempts]
  );

  const trendPoints = useMemo(() => {
    return [...submittedAttempts]
      .filter((a) => typeof a.totalScore === 'number')
      .reverse()
      .slice(-15)
      .map((a, idx) => {
        const d = new Date(a.submittedAt || a.updatedAt || Date.now());
        const shortDate = `${d.getMonth() + 1}/${d.getDate()}`;
        return {
          id: a.id || idx,
          score: a.totalScore,
          label: a.paperTitle || `第 ${idx + 1} 次`,
          subjectLabel: a.subject === 'shenlun' ? '申论' : '行测',
          shortDate,
        };
      });
  }, [submittedAttempts]);

  // 聚合行测六模块历史能力分布
  const moduleStats = useMemo(() => {
    const agg = new Map(
      DEFAULT_FJ_SECTIONS.map((s) => [
        s.id,
        { id: s.id, name: s.name, correct: 0, total: 0, totalSeconds: 0 },
      ])
    );

    for (const att of submittedAttempts) {
      if (att.subject !== 'xingce') continue;
      const sections = att.scoreSummary?.sections || att.scoreSummary?.moduleBreakdown || [];
      for (const sec of sections) {
        const key = sec.id || sec.sectionId;
        const target =
          agg.get(key) ||
          Array.from(agg.values()).find((v) => v.name === sec.name);
        if (!target) continue;
        target.correct += Number(sec.correct || 0);
        target.total += Number(sec.total || sec.count || 0);
        target.totalSeconds += Number(sec.totalTimeSec || sec.totalSeconds || sec.spentSeconds || 0);
      }
    }

    return Array.from(agg.values())
      .filter((m) => m.total > 0)
      .map((m) => ({
        ...m,
        accuracy: m.total > 0 ? (m.correct / m.total) * 100 : 0,
        avgSeconds: m.total > 0 ? Math.round(m.totalSeconds / m.total) : 0,
      }));
  }, [submittedAttempts]);

  const unmasteredCount = useMemo(
    () => (wrongQuestions || []).filter((w) => !w.mastered).length,
    [wrongQuestions]
  );
  const masteredCount = useMemo(
    () => (wrongQuestions || []).filter((w) => w.mastered).length,
    [wrongQuestions]
  );

  const filteredWrong = useMemo(() => {
    return (wrongQuestions || []).filter((item) => {
      if (sectionFilter !== 'all' && item.sectionId !== sectionFilter) return false;
      if (statusFilter === 'unmastered' && item.mastered) return false;
      if (statusFilter === 'mastered' && !item.mastered) return false;
      return true;
    });
  }, [wrongQuestions, sectionFilter, statusFilter]);

  const latestXingce = useMemo(
    () => submittedAttempts.find((a) => a.subject === 'xingce' && typeof a.totalScore === 'number'),
    [submittedAttempts]
  );

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">复盘与错题本</h1>
          <p className="page-subtitle">
            沉淀每次交卷的得分曲线、模块薄弱项与自动收集的错题，一键生成错题重刷套卷
          </p>
        </div>
        {latestXingce && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onJumpToKaoqing({ xingceScore: latestXingce.totalScore })}
          >
            用最近行测分对照福建考情
            <IconArrowRight size={14} />
          </button>
        )}
      </div>

      {/* 关键指标概览 */}
      <div className="grid-4">
        <div className="kpi-card">
          <span className="kpi-label">累计交卷</span>
          <strong className="kpi-value tabular">{submittedAttempts.length}</strong>
          <span className="kpi-sub">行测 + 申论模考与专项</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">最近行测估分</span>
          <strong className="kpi-value tabular" style={{ color: 'var(--color-primary)' }}>
            {latestXingce ? `${latestXingce.totalScore.toFixed(1)}` : '—'}
          </strong>
          <span className="kpi-sub">{latestXingce ? formatDateTime(latestXingce.submittedAt) : '完成一次交卷后显示'}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">待攻克错题</span>
          <strong className="kpi-value tabular" style={{ color: unmasteredCount > 0 ? 'var(--color-danger)' : 'var(--text-primary)' }}>
            {unmasteredCount}
          </strong>
          <span className="kpi-sub">错题与存疑题自动收录</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">已掌握消除</span>
          <strong className="kpi-value tabular" style={{ color: 'var(--color-success)' }}>
            {masteredCount}
          </strong>
          <span className="kpi-sub">支持随时重新复习</span>
        </div>
      </div>

      {/* 分数趋势 + 模块能力分布 */}
      {submittedAttempts.length === 0 ? (
        <EmptyState
          icon={<IconBook size={20} />}
          title="还没有已交卷的作答记录"
          description="先完成一套 2026 福建行测真题或模块专项，系统会自动绘制你的提分曲线与六大模块薄弱分布。"
          action={
            <button type="button" className="btn btn-primary" onClick={onGoPractice}>
              去刷 2026 福建真题
            </button>
          }
        />
      ) : (
        <div className="grid-2">
          <div className="card stack-sm">
            <div className="row-between">
              <h2 style={{ fontSize: 15.5, fontWeight: 620 }}>历次得分趋势</h2>
              <span className="badge badge-neutral tabular">近 {trendPoints.length} 次</span>
            </div>
            {trendPoints.length > 0 ? (
              <ScoreTrendChart points={trendPoints} />
            ) : (
              <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>暂无已计分的交卷记录。</p>
            )}
          </div>

          <div className="card stack-sm">
            <div className="row-between">
              <h2 style={{ fontSize: 15.5, fontWeight: 620 }}>行测六模块能力分布</h2>
              <span className="badge badge-neutral">历史累计正确率</span>
            </div>
            {moduleStats.length > 0 ? (
              <ModuleAbilityBars modules={moduleStats} />
            ) : (
              <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                完成一次行测交卷后，这里将展示六大模块的累计正确率与题均耗时。
              </p>
            )}
          </div>
        </div>
      )}

      {/* 自动错题本 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>自动错题本</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              每次行测交卷自动归档错题与存疑题；再次做错会自动移回待攻克列表
            </p>
          </div>
          <div className="row-wrap">
            <SegmentedTabs
              ariaLabel="筛选错题掌握状态"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'unmastered', label: '待攻克', count: unmasteredCount },
                { value: 'mastered', label: '已掌握', count: masteredCount },
                { value: 'all', label: '全部', count: (wrongQuestions || []).length },
              ]}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={filteredWrong.length === 0}
              onClick={() =>
                onStartWrongBook({
                  sectionId: sectionFilter,
                  mastered: statusFilter === 'mastered' ? true : statusFilter === 'unmastered' ? false : undefined,
                })
              }
            >
              <IconRefresh size={14} />
              重刷当前错题（{filteredWrong.length}）
            </button>
          </div>
        </div>

        {/* 模块筛选条 */}
        <div className="row-wrap">
          <button
            type="button"
            className={`chip ${sectionFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => setSectionFilter('all')}
          >
            全部模块
          </button>
          {DEFAULT_FJ_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              className={`chip ${sectionFilter === sec.id ? 'is-active' : ''}`}
              onClick={() => setSectionFilter(sec.id)}
            >
              {sec.name}
            </button>
          ))}
        </div>

        {filteredWrong.length === 0 ? (
          <EmptyState
            title="当前条件下暂无错题"
            description={
              (wrongQuestions || []).length === 0
                ? '完成任意行测真题或专项练习后，错题与存疑题会自动沉淀到这里。'
                : '可以切换其他模块或状态标签查看历史记录。'
            }
            action={
              (wrongQuestions || []).length === 0 ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onGoPractice}>
                  前往刷题
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setSectionFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  清空筛选条件
                </button>
              )
            }
          />
        ) : (
          <div className="stack-sm">
            {filteredWrong.map((item) => {
              const snap = item.questionSnapshot || {};
              const isOpen = expandedId === item.id;
              return (
                <div
                  key={item.id}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: '12px 14px',
                    background: 'var(--bg-canvas)',
                  }}
                >
                  <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
                    <button
                      type="button"
                      style={{ textAlign: 'left', flex: 1 }}
                      onClick={() => setExpandedId(isOpen ? null : item.id)}
                    >
                      <div className="row-wrap" style={{ marginBottom: 6 }}>
                        <span className="badge badge-neutral">{item.sectionName || '综合'}</span>
                        <span className="badge badge-danger tabular">错 {item.wrongCount || 0} 次</span>
                        {item.isUncertain && <span className="badge badge-warn">曾存疑</span>}
                        {item.mastered && <span className="badge badge-success">已掌握</span>}
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {item.paperTitle} · 第 {item.qid} 题
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 14,
                          color: 'var(--text-primary)',
                          lineHeight: 1.6,
                          display: '-webkit-box',
                          WebkitLineClamp: isOpen ? 'unset' : 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {snap.stem || '（题干为空）'}
                      </div>
                    </button>

                    <button
                      type="button"
                      className={`btn btn-sm ${item.mastered ? 'btn-secondary' : 'btn-success-soft'}`}
                      onClick={() => onToggleMastered(item.id, !item.mastered)}
                    >
                      <IconCheck size={14} />
                      {item.mastered ? '取消掌握' : '标记已掌握'}
                    </button>
                  </div>

                  {isOpen && (
                    <div
                      className="stack-sm"
                      style={{
                        marginTop: 12,
                        paddingTop: 12,
                        borderTop: '1px solid var(--border-subtle)',
                      }}
                    >
                      {snap.img && (
                        <div className="question-figure" style={{ margin: '4px 0' }}>
                          <img src={snap.img} alt={`第 ${item.qid} 题配图`} />
                        </div>
                      )}
                      <div className="stack-sm">
                        {['A', 'B', 'C', 'D'].map((k) => {
                          const text = snap.options?.[k];
                          if (!text) return null;
                          const isCorrect = item.correctAnswer === k;
                          const isUserWrong = item.lastWrongAnswer === k && !isCorrect;
                          return (
                            <div
                              key={k}
                              style={{
                                padding: '8px 10px',
                                borderRadius: 6,
                                fontSize: 13.5,
                                border: `1px solid ${
                                  isCorrect
                                    ? 'var(--color-success-border)'
                                    : isUserWrong
                                      ? 'var(--color-danger-border)'
                                      : 'var(--border-subtle)'
                                }`,
                                background: isCorrect
                                  ? 'var(--color-success-soft)'
                                  : isUserWrong
                                    ? 'var(--color-danger-soft)'
                                    : 'var(--bg-surface)',
                              }}
                            >
                              <strong>{k}. </strong>
                              {snap.isHtmlOpts ? (
                                <span dangerouslySetInnerHTML={{ __html: text }} />
                              ) : (
                                text
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        正确答案：<strong style={{ color: 'var(--color-success)' }}>{item.correctAnswer || '—'}</strong>
                        {' · '}上次作答：<strong style={{ color: 'var(--color-danger)' }}>{item.lastWrongAnswer || '未作答'}</strong>
                        {snap.analysis && (
                          <div style={{ marginTop: 6, color: 'var(--text-primary)' }}>
                            解析：{snap.analysis}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 历史交卷流水 */}
      {submittedAttempts.length > 0 && (
        <section className="card stack-sm">
          <h2 style={{ fontSize: 15.5, fontWeight: 620 }}>历史交卷记录</h2>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>试卷</th>
                  <th>科目</th>
                  <th>得分</th>
                  <th>用时</th>
                  <th>交卷时间</th>
                </tr>
              </thead>
              <tbody>
                {submittedAttempts.slice(0, 12).map((att) => (
                  <tr key={att.id}>
                    <td style={{ fontWeight: 550 }}>{att.paperTitle || att.paperId}</td>
                    <td>
                      <span className="badge badge-neutral">
                        {att.subject === 'shenlun' ? '申论' : '行测'}
                      </span>
                    </td>
                    <td className="tabular" style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                      {typeof att.totalScore === 'number' ? `${att.totalScore.toFixed(1)} 分` : '—'}
                    </td>
                    <td className="tabular">{formatDuration(att.elapsedSeconds)}</td>
                    <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                      {formatDateTime(att.submittedAt || att.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
