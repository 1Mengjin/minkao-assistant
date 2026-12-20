import React, { useEffect, useMemo, useState } from 'react';
import {
  EmptyState,
  ErrorState,
  SegmentedTabs,
  SkeletonList,
} from './UI.jsx';
import { IconChart, IconChevronDown, IconChevronRight } from './Icons.jsx';

const MODULE_ORDER = ['sec4', 'sec5', 'sec3', 'sec6', 'sec2', 'sec1', 'shenlun'];
const RANGE_ORDER = [
  { value: '5y', label: '近5年' },
  { value: '3y', label: '近3年' },
  { value: 'all', label: '全部' },
];
const TOP_LIMIT = 8;

function sortModules(rawModules) {
  if (!Array.isArray(rawModules)) return [];
  return [...rawModules].sort((a, b) => {
    const ia = MODULE_ORDER.indexOf(a.id);
    const ib = MODULE_ORDER.indexOf(b.id);
    const orderA = ia === -1 ? MODULE_ORDER.length : ia;
    const orderB = ib === -1 ? MODULE_ORDER.length : ib;
    return orderA - orderB;
  });
}

function getRowKey(moduleId, rangeKey, mode, item) {
  return `${moduleId}_${rangeKey}_${mode}_${item.filterType || 'item'}_${item.filterValue || item.name}`;
}

export function ExamTrendsPanel({
  data,
  loading,
  error,
  onRetry,
  onStartTopicPractice,
  startingTopic = false,
  onGoShenlunPractice,
}) {
  const orderedModules = useMemo(() => sortModules(data?.modules), [data?.modules]);

  const [moduleId, setModuleId] = useState('sec4');
  const [rangeKey, setRangeKey] = useState('5y');
  const [viewMode, setViewMode] = useState('knowledgePoints'); // 'knowledgePoints' | 'subTypes'
  const [expandedKey, setExpandedKey] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [pendingKey, setPendingKey] = useState(null);

  useEffect(() => {
    if (!startingTopic) {
      setPendingKey(null);
    }
  }, [startingTopic]);

  // 若默认模块不在返回列表中，回退至首个可用模块
  useEffect(() => {
    if (orderedModules.length === 0) return;
    if (!orderedModules.some((m) => m.id === moduleId)) {
      setModuleId(orderedModules.some((m) => m.id === 'sec4') ? 'sec4' : orderedModules[0].id);
    }
  }, [orderedModules, moduleId]);

  const activeModule = useMemo(
    () => orderedModules.find((m) => m.id === moduleId) || orderedModules[0] || null,
    [orderedModules, moduleId]
  );

  const isShenlun = activeModule?.subject === 'shenlun' || activeModule?.id === 'shenlun';
  const effectiveMode = isShenlun ? 'subTypes' : viewMode;

  const rangeOptions = useMemo(() => {
    const rangesMeta = data?.ranges;
    if (!rangesMeta) return RANGE_ORDER;
    return RANGE_ORDER.filter((opt) => Boolean(rangesMeta[opt.value]));
  }, [data?.ranges]);

  const rangeData = activeModule?.byRange?.[rangeKey] || null;
  const items = useMemo(() => {
    if (!rangeData) return [];
    const list = effectiveMode === 'knowledgePoints' ? rangeData.knowledgePoints : rangeData.subTypes;
    return Array.isArray(list) ? list : [];
  }, [rangeData, effectiveMode]);

  const maxCount = useMemo(
    () => items.reduce((max, item) => Math.max(max, Number(item?.count) || 0), 0),
    [items]
  );

  const visibleItems = showAll ? items : items.slice(0, TOP_LIMIT);
  const hiddenCount = Math.max(0, items.length - TOP_LIMIT);

  const handleSelectModule = (nextId) => {
    if (nextId === moduleId) return;
    setModuleId(nextId);
    setExpandedKey(null);
    setShowAll(false);
  };

  const handleSelectRange = (nextRange) => {
    if (nextRange === rangeKey) return;
    setRangeKey(nextRange);
    setExpandedKey(null);
    setShowAll(false);
  };

  const handleSelectMode = (nextMode) => {
    if (nextMode === viewMode) return;
    setViewMode(nextMode);
    setExpandedKey(null);
    setShowAll(false);
  };

  const handleStartPractice = (item, rowKey) => {
    if (startingTopic || !onStartTopicPractice || !activeModule) return;
    setPendingKey(rowKey);
    const isKp = item.filterType === 'knowledgePoint';
    onStartTopicPractice({
      sectionId: activeModule.id,
      sectionName: activeModule.name,
      subType: isKp ? 'all' : item.filterValue,
      knowledgePoint: isKp ? item.filterValue : 'all',
      yearRange: rangeKey,
      count: 20,
      order: 'shuffle',
      prioritizeUnseen: true,
    });
  };

  if (loading) {
    return <SkeletonList count={2} />;
  }

  if (error || !data) {
    return (
      <ErrorState
        title="命题与考频数据加载失败"
        description={error || '未能读取 data/fujian/exam_trends.json'}
        onRetry={onRetry}
      />
    );
  }

  if (!activeModule) {
    return (
      <EmptyState
        icon={<IconChart size={20} />}
        title="暂无命题与考频数据"
        description="当前数据集中未包含可用科目统计。"
        action={
          onRetry ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              重新加载
            </button>
          ) : null
        }
      />
    );
  }

  const annotatedCount = Number(rangeData?.annotatedQuestions);
  const totalCount = Number(rangeData?.totalQuestions);
  const showWindowAnnotationHint =
    Number.isFinite(annotatedCount) &&
    Number.isFinite(totalCount) &&
    totalCount > 0 &&
    annotatedCount < totalCount;

  return (
    <section className="card trends-panel stack-md" aria-label="福建历年命题与考频">
      {/* 1. 顶栏控制区：7 模块切换胶囊 + 时间窗口 */}
      <div className="trends-toolbar">
        <div className="trends-module-scroll" role="tablist" aria-label="选择科目模块">
          {orderedModules.map((mod) => {
            const isActive = mod.id === activeModule.id;
            return (
              <button
                key={mod.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`chip trends-module-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => handleSelectModule(mod.id)}
              >
                {mod.name}
              </button>
            );
          })}
        </div>

        <div className="trends-controls-sub">
          <SegmentedTabs
            ariaLabel="切换年份统计窗口"
            value={rangeKey}
            onChange={handleSelectRange}
            options={rangeOptions.length > 0 ? rangeOptions : RANGE_ORDER}
          />

          {/* 2. 行测副切换（高频考点 / 细分题型），申论仅展示静态标签 */}
          {isShenlun ? (
            <span className="trends-mode-static">历年大题题型</span>
          ) : (
            <div className="trends-mode-switch" role="group" aria-label="切换统计维度">
              <button
                type="button"
                className={`trends-mode-btn ${viewMode === 'knowledgePoints' ? 'is-active' : ''}`}
                aria-pressed={viewMode === 'knowledgePoints'}
                onClick={() => handleSelectMode('knowledgePoints')}
              >
                高频考点
              </button>
              <button
                type="button"
                className={`trends-mode-btn ${viewMode === 'subTypes' ? 'is-active' : ''}`}
                aria-pressed={viewMode === 'subTypes'}
                onClick={() => handleSelectMode('subTypes')}
              >
                细分题型
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 3. 一行 13px 轻底摘要条 */}
      {rangeData?.summary && (
        <div className="trends-summary-bar" role="status">
          {rangeData.summary}
        </div>
      )}

      {/* 4. 排行列表（默认 Top 8） */}
      {items.length === 0 ? (
        <EmptyState
          icon={<IconChart size={20} />}
          title="该窗口下暂无统计条目"
          description="可尝试切换至「全部」年份窗口或切换其他统计维度查看。"
        />
      ) : (
        <div className="trends-list-wrap">
          <div className="trends-list" role="list">
            {visibleItems.map((item) => {
              const rowKey = getRowKey(activeModule.id, rangeKey, effectiveMode, item);
              const isExpanded = expandedKey === rowKey;
              const isPending = startingTopic && pendingKey === rowKey;
              const count = Number(item.count) || 0;
              const pct = Number(item.pct) || 0;
              const yearHits = Number(item.yearHits) || 0;
              const totalYears = Number(item.totalYears ?? rangeData?.yearCount) || 0;
              const barWidth = maxCount > 0 && count > 0 ? Math.max(4, Math.min(100, (count / maxCount) * 100)) : 0;
              const byYear = Array.isArray(item.byYear) ? item.byYear : [];
              const compactYear = rangeKey === 'all' || byYear.length > 6;
              const showParent =
                effectiveMode === 'knowledgePoints' &&
                !isShenlun &&
                item.parentSubType &&
                item.parentSubType !== item.name;

              return (
                <div
                  key={rowKey}
                  role="listitem"
                  className={`trends-row-card ${isExpanded ? 'is-expanded' : ''}`}
                >
                  <div className={`trends-row ${isShenlun ? 'is-no-action' : ''}`}>
                    <button
                      type="button"
                      className="trends-row-main"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                    >
                      {/* 视觉组 ① 名称 + 可选 parentSubType */}
                      <span className="trends-col-name">
                        <span className={`trends-chevron ${isExpanded ? 'is-open' : ''}`} aria-hidden="true">
                          <IconChevronDown size={14} />
                        </span>
                        <span className="trends-item-title">{item.name}</span>
                        {showParent && (
                          <span className="trends-item-parent">{item.parentSubType}</span>
                        )}
                      </span>

                      {/* 视觉组 ② 极细青黛进度条 + 等宽统计文字 */}
                      <span className="trends-col-stats">
                        <span className="trends-bar-track" aria-hidden="true">
                          <span
                            className="trends-bar-fill"
                            style={{ width: `${barWidth}%` }}
                          />
                        </span>
                        <span className="trends-stat-text tabular">
                          {count}题 · {pct.toFixed(1)}% · {yearHits}/{totalYears}年
                        </span>
                      </span>
                    </button>

                    {/* 视觉组 ③ 右侧轻按钮「刷专项」（仅行测） */}
                    {!isShenlun && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm trends-action-btn"
                        disabled={startingTopic}
                        aria-busy={isPending}
                        onClick={() => handleStartPractice(item, rowKey)}
                      >
                        {isPending ? (
                          <>
                            <span className="spinner" aria-hidden="true" />
                            <span>启动中</span>
                          </>
                        ) : (
                          <span>刷专项</span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 原地展开逐年出题分布小格 */}
                  {isExpanded && (
                    <div className="trends-year-panel">
                      {byYear.length === 0 ? (
                        <span className="trends-year-empty">暂无逐年分布明细</span>
                      ) : (
                        <div className={`trends-year-grid ${compactYear ? 'is-compact' : ''} ${byYear.length === 5 ? 'is-five' : ''}`}>
                          {byYear.map((b) => {
                            const hit = (Number(b.count) || 0) > 0;
                            const yearText = compactYear
                              ? `'${String(b.year).slice(-2)}: ${b.count}`
                              : `${b.year}: ${b.count}`;
                            return (
                              <span
                                key={b.year}
                                className={`trends-year-cell tabular ${hit ? 'is-hit' : ''}`}
                                title={`${b.year}年：${b.count}题`}
                              >
                                {yearText}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 展开其余 N 项 / 申论底部单一入口 */}
          {(hiddenCount > 0 || isShenlun) && (
            <div className="trends-list-footer">
              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowAll((prev) => !prev)}
                >
                  {showAll ? '收起' : `展开其余 ${hiddenCount} 项`}
                </button>
              )}

              {isShenlun && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm trends-shenlun-cta"
                  onClick={() => onGoShenlunPractice?.()}
                >
                  <span>去刷申论真题</span>
                  <IconChevronRight size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 5. 底部 1 行 12px 诚实口径说明 */}
      {(data.meta?.honestyNote || showWindowAnnotationHint) && (
        <p className="trends-honesty-note tabular">
          {data.meta?.honestyNote || ''}
          {showWindowAnnotationHint
            ? `${data.meta?.honestyNote ? ' ' : ''}当前窗口已标注 ${annotatedCount}/${totalCount} 题。`
            : ''}
        </p>
      )}
    </section>
  );
}
