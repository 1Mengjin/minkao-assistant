import React, { useEffect, useMemo, useState } from 'react';
import {
  EmptyState,
  ErrorState,
  SegmentedTabs,
  SkeletonList,
} from './UI.jsx';
import { IconChart, IconChevronDown, IconChevronRight, IconPlus } from './Icons.jsx';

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
  provinceName = '',
  hasTrends = true,
  hasBanks = true,
  onRetry,
  onStartTopicPractice,
  startingTopic = false,
  onGoShenlunPractice,
  onOpenImport,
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

  // 切换省份或模块列表变化时，对齐首个可用模块与有效时间窗口
  useEffect(() => {
    if (orderedModules.length === 0) return;
    if (!orderedModules.some((m) => m.id === moduleId)) {
      setModuleId(orderedModules.some((m) => m.id === 'sec4') ? 'sec4' : orderedModules[0].id);
    }
    setExpandedKey(null);
    setShowAll(false);
  }, [orderedModules, moduleId]);

  const activeModule = useMemo(
    () => orderedModules.find((m) => m.id === moduleId) || orderedModules[0] || null,
    [orderedModules, moduleId]
  );

  const isShenlun = activeModule?.subject === 'shenlun' || activeModule?.id === 'shenlun';

  const rangeOptions = useMemo(() => {
    const rangesMeta = data?.ranges;
    if (!rangesMeta) return RANGE_ORDER;
    const valid = RANGE_ORDER.filter((opt) => Boolean(rangesMeta[opt.value]));
    return valid.length > 0 ? valid : RANGE_ORDER;
  }, [data?.ranges]);

  const effectiveRangeKey = useMemo(() => {
    if (activeModule?.byRange?.[rangeKey]) return rangeKey;
    const firstValid = rangeOptions.find((r) => activeModule?.byRange?.[r.value]);
    return firstValid?.value || Object.keys(activeModule?.byRange || {})[0] || rangeKey;
  }, [activeModule, rangeKey, rangeOptions]);

  const rangeData = activeModule?.byRange?.[effectiveRangeKey] || null;

  const hasKnowledgePoints = Array.isArray(rangeData?.knowledgePoints) && rangeData.knowledgePoints.length > 0;
  const hasSubTypes = Array.isArray(rangeData?.subTypes) && rangeData.subTypes.length > 0;
  const effectiveMode = isShenlun
    ? 'subTypes'
    : viewMode === 'knowledgePoints' && !hasKnowledgePoints && hasSubTypes
      ? 'subTypes'
      : viewMode;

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
      yearRange: effectiveRangeKey,
      count: 20,
      order: 'shuffle',
      prioritizeUnseen: true,
    });
  };

  if (!hasTrends) {
    return (
      <EmptyState
        icon={<IconChart size={20} />}
        title={`${provinceName || '当前省份'}暂未内置逐题考频统计`}
        description="本省暂未完成逐题考点标注，为保证数据真实不做估算填充。你可以先查看本省岗位进面线，或导入本省真题直接练习。"
        action={
          onOpenImport ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenImport}>
              <IconPlus size={14} />
              导入{provinceName ? `${provinceName}` : '本省'}试卷
            </button>
          ) : null
        }
      />
    );
  }

  if (loading) {
    return <SkeletonList count={2} />;
  }

  if (error || !data) {
    return (
      <ErrorState
        title={`${provinceName || ''}命题与考频数据加载失败`}
        description={error || '未能读取该省命题考频数据文件'}
        onRetry={onRetry}
      />
    );
  }

  if (!activeModule) {
    return (
      <EmptyState
        icon={<IconChart size={20} />}
        title="暂无命题与考频条目"
        description={data?.meta?.honestyNote || '当前数据集中未包含可用科目统计。'}
        action={
          onOpenImport ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenImport}>
              <IconPlus size={14} />
              导入本省试卷
            </button>
          ) : onRetry ? (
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
  const canLaunchTopic = Boolean(!isShenlun && hasBanks && onStartTopicPractice);

  return (
    <section className="card trends-panel stack-md" aria-label={`${provinceName || ''}命题与考频`}>
      {/* 1. 顶栏控制区：模块切换 + 时间窗口 */}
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
          {rangeOptions.length > 1 ? (
            <SegmentedTabs
              ariaLabel="切换年份统计窗口"
              value={effectiveRangeKey}
              onChange={handleSelectRange}
              options={rangeOptions}
            />
          ) : (
            <span className="meta-text">{rangeOptions[0]?.label || '全部年份'}</span>
          )}

          {isShenlun ? (
            <span className="trends-mode-static">历年大题题型</span>
          ) : hasKnowledgePoints && hasSubTypes ? (
            <div className="trends-mode-switch" role="group" aria-label="切换统计维度">
              <button
                type="button"
                className={`trends-mode-btn ${effectiveMode === 'knowledgePoints' ? 'is-active' : ''}`}
                aria-pressed={effectiveMode === 'knowledgePoints'}
                onClick={() => handleSelectMode('knowledgePoints')}
              >
                高频考点
              </button>
              <button
                type="button"
                className={`trends-mode-btn ${effectiveMode === 'subTypes' ? 'is-active' : ''}`}
                aria-pressed={effectiveMode === 'subTypes'}
                onClick={() => handleSelectMode('subTypes')}
              >
                细分题型
              </button>
            </div>
          ) : (
            <span className="trends-mode-static">
              {effectiveMode === 'knowledgePoints' ? '高频考点' : '细分题型'}
            </span>
          )}
        </div>
      </div>

      {/* 2. 简洁摘要条（无边框嵌套，左侧色线） */}
      {rangeData?.summary && (
        <div className="trends-summary-bar" role="status">
          {rangeData.summary}
        </div>
      )}

      {/* 3. 细线分隔排行列表（默认 Top 8） */}
      {items.length === 0 ? (
        <EmptyState
          icon={<IconChart size={20} />}
          title="该窗口下暂无统计条目"
          description="切换年份窗口或科目维度后查看。"
        />
      ) : (
        <div className="trends-list-wrap">
          <div className="trends-list" role="list">
            {visibleItems.map((item) => {
              const rowKey = getRowKey(activeModule.id, effectiveRangeKey, effectiveMode, item);
              const isExpanded = expandedKey === rowKey;
              const isPending = startingTopic && pendingKey === rowKey;
              const count = Number(item.count) || 0;
              const pct = Number(item.pct) || 0;
              const yearHits = Number(item.yearHits) || 0;
              const totalYears = Number(item.totalYears ?? rangeData?.yearCount) || 0;
              const barWidth = maxCount > 0 && count > 0 ? Math.max(4, Math.min(100, (count / maxCount) * 100)) : 0;
              const byYear = Array.isArray(item.byYear) ? item.byYear : [];
              const maxYearHit = byYear.reduce((m, b) => Math.max(m, Number(b.count) || 0), 0);
              const compactYear = effectiveRangeKey === 'all' || byYear.length > 6;
              const showParent =
                effectiveMode === 'knowledgePoints' &&
                !isShenlun &&
                item.parentSubType &&
                item.parentSubType !== item.name;
              const hasCountStats = count > 0 || totalYears > 0;

              return (
                <div
                  key={rowKey}
                  role="listitem"
                  className={`trends-row-card ${isExpanded ? 'is-expanded' : ''}`}
                >
                  <div className={`trends-row ${!canLaunchTopic ? 'is-no-action' : ''}`}>
                    <button
                      type="button"
                      className="trends-row-main"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                    >
                      <span className="trends-col-name">
                        <span className={`trends-chevron ${isExpanded ? 'is-open' : ''}`} aria-hidden="true">
                          <IconChevronDown size={14} />
                        </span>
                        <span className="trends-item-title">{item.name}</span>
                        {showParent && (
                          <span className="trends-item-parent">{item.parentSubType}</span>
                        )}
                      </span>

                      {hasCountStats && (
                        <span className="trends-col-stats">
                          <span className="trends-bar-track" aria-hidden="true">
                            <span
                              className="trends-bar-fill"
                              style={{ width: `${barWidth}%` }}
                            />
                          </span>
                          <span className="trends-stat-text tabular">
                            {count > 0 ? `${count}题` : ''}
                            {pct > 0 ? `${count > 0 ? ' · ' : ''}${pct.toFixed(1)}%` : ''}
                            {totalYears > 0 ? ` · ${yearHits}/${totalYears}年` : ''}
                          </span>
                        </span>
                      )}
                    </button>

                    {canLaunchTopic && (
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

                  {/* 展开逐年出题热力分布格 */}
                  {isExpanded && (
                    <div className="trends-year-panel">
                      {item.note && (
                        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: byYear.length > 0 ? 8 : 0 }}>
                          {item.note}
                        </p>
                      )}
                      {byYear.length === 0 ? (
                        !item.note && <span className="trends-year-empty">暂无逐年分布明细</span>
                      ) : (
                        <div
                          className={`trends-year-grid ${compactYear ? 'is-compact' : ''} ${
                            byYear.length === 5 ? 'is-five' : ''
                          }`}
                        >
                          {byYear.map((b) => {
                            const c = Number(b.count) || 0;
                            const isStrong = maxYearHit >= 3 && c >= Math.ceil(maxYearHit * 0.65);
                            const yearText = compactYear
                              ? `'${String(b.year).slice(-2)}: ${c}`
                              : `${b.year}: ${c}`;
                            return (
                              <span
                                key={b.year}
                                className={`trends-year-cell tabular ${
                                  isStrong ? 'is-hit-strong' : c > 0 ? 'is-hit' : ''
                                }`}
                                title={`${b.year}年：${c}题`}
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

      {/* 4. 底部 1 行诚实口径说明 */}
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
