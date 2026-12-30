import React, { useEffect, useMemo, useState } from 'react';
import { DEFAULT_XINGCE_SECTIONS } from '../core/schema.js';
import {
  getProvincePackMeta,
  hasProvinceCapability,
  resolveProvinceDataPath,
} from '../core/provinces.js';
import { formatBytes, isSlimClientBundle } from '../core/packManager.js';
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
  IconChevronDown,
  IconClock,
  IconCompass,
  IconDownload,
  IconLayers,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconShuffle,
  IconTrash,
} from '../components/Icons.jsx';

const EXAM_TYPE_FILTERS = [
  { value: 'all', label: '全部卷别' },
  { value: 'tongkao', label: '统考' },
  { value: 'tongyong', label: '通用卷' },
  { value: 'shengshi', label: '省市卷' },
  { value: 'xianxiang', label: '县乡与县级' },
  { value: 'xiangzhen', label: '乡镇卷' },
  { value: 'zhifa', label: '行政执法' },
  { value: 'xuandiaosheng', label: '选调生' },
];

const ORDER_OPTIONS = [
  { value: 'shuffle', label: '乱序随机' },
  { value: 'newest', label: '按年份最新' },
  { value: 'sequential', label: '题库顺序' },
];

const NORMAL_COUNTS = [10, 15, 20, 30, 50];
const MATERIAL_COUNTS = [10, 15, 20, 30];
const DEFAULT_VISIBLE_YEARS = 4;

function matchesExamTypeFilter(paper, filterVal) {
  if (filterVal === 'all') return true;
  const et = String(paper?.examType || '');
  const title = String(paper?.title || '');
  switch (filterVal) {
    case 'tongkao':
      return (
        et === '统考' ||
        et.startsWith('联考') ||
        et === '春季' ||
        et === '上半年' ||
        (!et && (title.includes('统考') || title.includes('联考')))
      );
    case 'tongyong':
      return et === '通用卷' || title.includes('通用卷');
    case 'shengshi':
      return et === '省市卷' || title.includes('省市卷');
    case 'xianxiang':
      return et === '县乡卷' || et === '县级卷' || title.includes('县乡') || title.includes('县级');
    case 'xiangzhen':
      return et === '乡镇卷' || title.includes('乡镇卷');
    case 'zhifa':
      return et === '行政执法' || title.includes('行政执法');
    case 'xuandiaosheng':
      return et === '选调生' || title.includes('选调生');
    default:
      return true;
  }
}

export function HomeView({
  activeProvince,
  provinces = [],
  onSelectProvince,
  builtInPapers,
  customPapers,
  attempts,
  loading,
  error,
  banksIndex,
  banksLoading,
  banksError,
  startingTopic,
  openingPaperId,
  canResumeDraft,
  installedPack = null,
  packDownload = null,
  onDownloadPack,
  onCancelPackDownload,
  onRetryLoad,
  onRetryBanks,
  onOpenPaper,
  onStartTopicPractice,
  onOpenImport,
  onDeleteCustomPaper,
  onResumeDraft,
  onGoKaoqing,
}) {
  const provinceName = activeProvince?.shortName || '当前省份';
  const hasBuiltInBanks = hasProvinceCapability(activeProvince, 'hasBanks');
  const hasBuiltInPapers = hasProvinceCapability(activeProvince, 'hasPapers');
  const hasPackManifest = Boolean(resolveProvinceDataPath(activeProvince, 'packManifest'));
  const packMeta = getProvincePackMeta(activeProvince);
  const isDownloadingPack = packDownload?.status === 'downloading';
  const showHomePackAction =
    hasPackManifest && !installedPack && (isSlimClientBundle() || isDownloadingPack);
  const fallbackPracticeProvince = useMemo(
    () => provinces.find((p) => p.id !== activeProvince?.id && hasProvinceCapability(p, 'hasPapers')),
    [provinces, activeProvince?.id]
  );

  // 历年真题库筛选状态
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [yearFilter, setYearFilter] = useState('all');
  const [examTypeFilter, setExamTypeFilter] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [showAllYears, setShowAllYears] = useState(false);

  // 切换省份时重置筛选状态
  useEffect(() => {
    setSubjectFilter('all');
    setYearFilter('all');
    setExamTypeFilter('all');
    setKeyword('');
    setShowAllYears(false);
  }, [activeProvince?.id]);

  // 题型专项与乱序训练状态
  const bankModules = useMemo(() => {
    if (Array.isArray(banksIndex?.modules) && banksIndex.modules.length > 0) {
      return banksIndex.modules;
    }
    if (!hasBuiltInBanks) return [];
    return DEFAULT_XINGCE_SECTIONS.map((s) => ({
      id: s.id,
      name: s.name,
      totalQuestions: s.count,
      yearRange: [],
      subTypes: [],
      materialGroupCount: 0,
    }));
  }, [banksIndex, hasBuiltInBanks]);

  const maxModuleQuestions = useMemo(
    () => bankModules.reduce((max, m) => Math.max(max, Number(m.totalQuestions) || 0), 1),
    [bankModules]
  );

  const [selectedModuleId, setSelectedModuleId] = useState('sec5');
  const [selectedSubType, setSelectedSubType] = useState('all');
  const [orderMode, setOrderMode] = useState('shuffle');
  const [topicYearRange, setTopicYearRange] = useState('all');
  const [topicCount, setTopicCount] = useState(20);
  const [prioritizeUnseen, setPrioritizeUnseen] = useState(true);

  useEffect(() => {
    if (bankModules.length === 0) return;
    if (!bankModules.some((m) => m.id === selectedModuleId)) {
      setSelectedModuleId(bankModules[0].id);
    }
  }, [bankModules, selectedModuleId]);

  const activeModule = useMemo(
    () => bankModules.find((m) => m.id === selectedModuleId) || bankModules[0] || null,
    [bankModules, selectedModuleId]
  );

  const isMaterialModule = activeModule?.id === 'sec6';
  const countOptions = isMaterialModule ? MATERIAL_COUNTS : NORMAL_COUNTS;

  const handleSelectModule = (modId) => {
    setSelectedModuleId(modId);
    setSelectedSubType('all');
    if (modId === 'sec6' && !MATERIAL_COUNTS.includes(topicCount)) {
      setTopicCount(15);
    }
  };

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

  const availableYears = useMemo(() => {
    const set = new Set();
    for (const p of allPapers) {
      if (typeof p.year === 'number' && Number.isFinite(p.year)) {
        set.add(p.year);
      }
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [allPapers]);

  const latestYear = availableYears[0] || null;
  const earliestYear = availableYears[availableYears.length - 1] || null;

  const topicYearOptions = useMemo(() => {
    const spanStart = banksIndex?.yearRange?.[0] || earliestYear;
    const spanEnd = banksIndex?.yearRange?.[1] || latestYear;
    return [
      { value: 'all', label: spanStart && spanEnd ? `全部 (${spanStart}–${spanEnd})` : '全部年份' },
      { value: '5y', label: '近5年' },
      { value: '3y', label: '近3年' },
    ];
  }, [banksIndex?.yearRange, earliestYear, latestYear]);

  const filteredPapers = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return allPapers.filter((p) => {
      if (subjectFilter !== 'all' && p.subject !== subjectFilter) return false;
      if (!matchesExamTypeFilter(p, examTypeFilter)) return false;

      if (yearFilter !== 'all' && latestYear) {
        const y = Number(p.year);
        if (yearFilter === '3y') {
          if (!Number.isFinite(y) || y < latestYear - 2) return false;
        } else if (yearFilter === '5y') {
          if (!Number.isFinite(y) || y < latestYear - 4) return false;
        } else if (yearFilter === '10y') {
          if (!Number.isFinite(y) || y < latestYear - 9) return false;
        } else {
          const targetY = Number(yearFilter);
          if (Number.isFinite(targetY) && y !== targetY) return false;
        }
      }

      if (kw) {
        const hay = `${p.title || ''} ${p.shortTitle || ''} ${p.year || ''} ${p.examType || ''} ${(p.tags || []).join(' ')} ${p.sourceNote || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }

      return true;
    });
  }, [allPapers, subjectFilter, yearFilter, examTypeFilter, keyword, latestYear]);

  const hasActiveFilters =
    subjectFilter !== 'all' ||
    yearFilter !== 'all' ||
    examTypeFilter !== 'all' ||
    keyword.trim() !== '';

  const { customGroup, yearGroups, hiddenYearGroupsCount, hiddenPapersCount } = useMemo(() => {
    const customs = [];
    const byYear = new Map();
    const unyear = [];

    for (const p of filteredPapers) {
      if (p.isCustom) {
        customs.push(p);
      } else if (typeof p.year === 'number' && Number.isFinite(p.year)) {
        if (!byYear.has(p.year)) byYear.set(p.year, []);
        byYear.get(p.year).push(p);
      } else {
        unyear.push(p);
      }
    }

    const sortedYears = Array.from(byYear.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([year, papers]) => ({ key: String(year), label: `${year} 年`, year, papers }));

    if (unyear.length > 0) {
      sortedYears.push({ key: 'other', label: '其他试卷', year: 0, papers: unyear });
    }

    const shouldCollapse = !showAllYears && !hasActiveFilters && sortedYears.length > DEFAULT_VISIBLE_YEARS;
    const visibleGroups = shouldCollapse ? sortedYears.slice(0, DEFAULT_VISIBLE_YEARS) : sortedYears;
    const hiddenGroups = shouldCollapse ? sortedYears.slice(DEFAULT_VISIBLE_YEARS) : [];
    const hiddenCount = hiddenGroups.reduce((sum, g) => sum + g.papers.length, 0);

    return {
      customGroup: customs,
      yearGroups: visibleGroups,
      hiddenYearGroupsCount: hiddenGroups.length,
      hiddenPapersCount: hiddenCount,
    };
  }, [filteredPapers, showAllYears, hasActiveFilters]);

  const latestDraft = useMemo(() => {
    const drafts = (attempts || []).filter((a) => a.status === 'draft');
    if (typeof canResumeDraft === 'function') {
      return drafts.find((d) => canResumeDraft(d)) || null;
    }
    return drafts[0] || null;
  }, [attempts, canResumeDraft]);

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

  const activeSubTypes = Array.isArray(activeModule?.subTypes) ? activeModule.subTypes : [];
  const bankYearSpan =
    Array.isArray(banksIndex?.yearRange) && banksIndex.yearRange.length === 2
      ? `${banksIndex.yearRange[0]}–${banksIndex.yearRange[1]}`
      : '';

  const handleLaunchTopic = () => {
    if (!activeModule || startingTopic) return;
    onStartTopicPractice({
      sectionId: activeModule.id,
      sectionName: activeModule.name,
      subType: selectedSubType,
      yearRange: topicYearRange,
      count: topicCount,
      order: orderMode,
      prioritizeUnseen,
    });
  };

  const renderPaperCard = (paper) => {
    const latest = latestByPaperId.get(paper.id);
    const hasDraft = latest?.status === 'draft';
    const lastScore =
      latest?.status === 'submitted' && typeof latest.totalScore === 'number'
        ? latest.totalScore
        : null;
    const isXingce = paper.subject === 'xingce';
    const isOpening = openingPaperId === paper.id;

    return (
      <div key={paper.id} className="paper-card">
        <div className="stack-sm">
          <div className="row-between">
            <div className="paper-meta-line tabular">
              <span className={`paper-subject-tag ${isXingce ? '' : 'is-shenlun'}`}>
                {isXingce ? '行测' : '申论'}
              </span>
              {paper.examType && <span>· {paper.examType}</span>}
              {paper.year && <span>· {paper.year}</span>}
              {paper.isCustom && <span className="badge badge-warn">自导</span>}
              {hasDraft && <span className="badge badge-accent">草稿</span>}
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

          <h3 style={{ fontSize: 15, fontWeight: 620, lineHeight: 1.42 }}>
            {paper.title}
          </h3>

          <div className="paper-meta-line tabular">
            <span>
              {paper.questionCount || (isXingce ? 120 : 4)} {isXingce ? '题' : '大题'}
            </span>
            <span>·</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <IconClock size={12} />
              {paper.durationMinutes || (isXingce ? 120 : 150)} 分钟
            </span>
            <span>·</span>
            <span>满分 {paper.totalScore || 100}</span>
          </div>
        </div>

        <div
          className="row-between"
          style={{
            paddingTop: 10,
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <div className="meta-text tabular">
            {hasDraft
              ? `上次保存 ${formatDateTime(latest.updatedAt)}`
              : lastScore !== null
                ? `最近 ${lastScore.toFixed(1)} 分`
                : '未作答'}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={Boolean(openingPaperId)}
            onClick={() => onOpenPaper(paper)}
          >
            {isOpening ? <span className="spinner" /> : null}
            {hasDraft ? '继续刷题' : '开始刷题'}
            {!isOpening && <IconArrowRight size={13} />}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="page-sections">
      {/* 顶部简洁标题与续做入口 */}
      <div className="stack-md">
        <div className="page-header">
          <div className="row-wrap" style={{ gap: 10 }}>
            <h1 className="page-title">{provinceName}省考题库</h1>
            {activeProvince?.examSystem && (
              <span className="meta-text">{activeProvince.examSystem}</span>
            )}
          </div>
          {showHomePackAction && (
            <div className="pack-inline-action">
              {isDownloadingPack ? (
                <>
                  <span className="meta-text tabular">
                    离线缓存 {packDownload?.progress?.percent || 0}%
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={onCancelPackDownload}
                  >
                    取消
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onDownloadPack}
                >
                  <IconDownload size={14} />
                  下载离线包{packMeta?.totalBytes ? `（${formatBytes(packMeta.totalBytes)}）` : ''}
                </button>
              )}
            </div>
          )}
        </div>

        {draftSummary && (
          <div
            className="card card-compact row-between"
            style={{
              borderColor: 'var(--color-primary-border)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span className="badge badge-accent">未交卷</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
                  {draftSummary.paperTitle || '上次未完成作答'}
                </div>
                <div className="meta-text tabular">
                  已答 {draftSummary.answeredCount} 题 · {formatDateTime(draftSummary.updatedAt)}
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
      </div>

      {/* 视觉主角：题型专项与乱序训练工作台（仅当本省内置专项题库时展示） */}
      {hasBuiltInBanks && (
        <section className="topic-studio" aria-label="题型专项与乱序训练">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <h2 className="section-heading">
              <IconShuffle size={16} />
              题型专项与乱序训练
            </h2>
            {banksIndex?.totalQuestions ? (
              <span className="meta-text tabular">
                {banksIndex.totalQuestions.toLocaleString()} 题
                {bankYearSpan ? ` · ${bankYearSpan}` : ''}
              </span>
            ) : banksLoading ? (
              <span className="meta-text">加载题库索引…</span>
            ) : null}
          </div>

          {banksError ? (
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--color-danger)' }}>{banksError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryBanks}>
                <IconRefresh size={13} />
                重试
              </button>
            </div>
          ) : (
            <>
              {/* 非对称双栏：左选模块与细分题型，右配参数（无内层描边套框） */}
              <div className="topic-studio-grid">
                <div className="stack-md">
                  <div className="topic-module-grid" role="group" aria-label="选择行测训练模块">
                    {bankModules.map((mod) => {
                      const isSelected = activeModule?.id === mod.id;
                      const pct = Math.max(
                        12,
                        Math.round(((Number(mod.totalQuestions) || 0) / maxModuleQuestions) * 100)
                      );
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          className={`topic-module-card ${isSelected ? 'is-active' : ''}`}
                          aria-pressed={isSelected}
                          onClick={() => handleSelectModule(mod.id)}
                        >
                          <span className="topic-module-name">{mod.name}</span>
                          <span className="topic-module-meta tabular">{mod.totalQuestions} 题</span>
                          <span className="topic-module-bar" aria-hidden="true">
                            <span
                              className="topic-module-bar-fill"
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {activeSubTypes.length > 0 && (
                    <div className="topic-control-group">
                      <span className="topic-control-label">{activeModule?.name} · 细分题型</span>
                      <div className="row-wrap">
                        <button
                          type="button"
                          className={`chip tabular ${selectedSubType === 'all' ? 'is-active' : ''}`}
                          onClick={() => setSelectedSubType('all')}
                        >
                          全部（{activeModule?.totalQuestions || 0}）
                        </button>
                        {activeSubTypes.map((st) => (
                          <button
                            key={st.name}
                            type="button"
                            className={`chip tabular ${selectedSubType === st.name ? 'is-active' : ''}`}
                            onClick={() => setSelectedSubType(st.name)}
                          >
                            {st.name}（{st.count}）
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="topic-params-panel">
                  <div className="topic-control-group">
                    <span className="topic-control-label">出题顺序</span>
                    <div className="row-wrap">
                      {ORDER_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`chip ${orderMode === opt.value ? 'is-active' : ''}`}
                          onClick={() => setOrderMode(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="topic-control-group">
                    <span className="topic-control-label">年份范围</span>
                    <div className="row-wrap">
                      {topicYearOptions.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`chip ${topicYearRange === opt.value ? 'is-active' : ''}`}
                          onClick={() => setTopicYearRange(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="topic-control-group">
                    <span className="topic-control-label">
                      本次题量{isMaterialModule ? '（按篇抽取）' : ''}
                    </span>
                    <div className="row-wrap">
                      {countOptions.map((num) => (
                        <button
                          key={num}
                          type="button"
                          className={`chip tabular ${topicCount === num ? 'is-active' : ''}`}
                          onClick={() => setTopicCount(num)}
                        >
                          {num}题
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="topic-footer-bar">
                <label className="toggle-label">
                  <input
                    type="checkbox"
                    checked={prioritizeUnseen}
                    onChange={(e) => setPrioritizeUnseen(e.target.checked)}
                  />
                  <span>优先未做题</span>
                </label>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={banksLoading || startingTopic || !activeModule}
                  onClick={handleLaunchTopic}
                >
                  {startingTopic ? <span className="spinner" /> : <IconShuffle size={15} />}
                  {orderMode === 'shuffle' ? '开始乱序训练' : '开始专项训练'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {/* 历年真题套卷库 */}
      <section className="stack-md" aria-label={`${provinceName}历年真题套卷`}>
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="section-heading">
            <IconLayers size={16} />
            {provinceName}历年真题套卷
          </h2>
          {allPapers.length > 0 && (
            <span className="meta-text tabular">
              {filteredPapers.length} / {allPapers.length} 套
            </span>
          )}
        </div>

        {!hasBuiltInPapers && allPapers.length === 0 ? (
          <EmptyState
            icon={<IconBook size={20} />}
            title={`${provinceName}暂未内置历年真题库`}
            description={`当前已收录${provinceName}考情与岗位进面参考，真题套卷与跨年专项暂未内置。你可以直接导入本地${provinceName}真题，或切换联考省份练习通用行测题型。`}
            action={
              <div className="row-wrap" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={onOpenImport}>
                  <IconPlus size={14} />
                  导入{provinceName}试卷
                </button>
                {hasProvinceCapability(activeProvince, 'hasKaoqing') && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onGoKaoqing}>
                    <IconCompass size={14} />
                    查看{provinceName}考情
                  </button>
                )}
                {fallbackPracticeProvince && onSelectProvince && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onSelectProvince(fallbackPracticeProvince.id)}
                  >
                    去{fallbackPracticeProvince.shortName}真题库练习联考题
                  </button>
                )}
              </div>
            }
          />
        ) : (
          <>
            {/* 筛选工具栏 */}
            <div className="paper-filter-bar">
              <SegmentedTabs
                ariaLabel="按科目筛选试卷"
                value={subjectFilter}
                onChange={setSubjectFilter}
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

              <div className="paper-filter-controls">
                {availableYears.length > 0 && (
                  <select
                    className="select filter-select"
                    aria-label="按年份筛选"
                    value={yearFilter}
                    onChange={(e) => setYearFilter(e.target.value)}
                  >
                    <option value="all">全部年份</option>
                    {latestYear && (
                      <>
                        <option value="3y">近3年 ({latestYear - 2}–{latestYear})</option>
                        <option value="5y">近5年 ({latestYear - 4}–{latestYear})</option>
                        <option value="10y">近10年 ({latestYear - 9}–{latestYear})</option>
                      </>
                    )}
                    {availableYears.map((y) => (
                      <option key={y} value={String(y)}>
                        {y} 年
                      </option>
                    ))}
                  </select>
                )}

                <select
                  className="select filter-select"
                  aria-label="按卷别筛选"
                  value={examTypeFilter}
                  onChange={(e) => setExamTypeFilter(e.target.value)}
                >
                  {EXAM_TYPE_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <div className="search-input-wrap">
                  <span className="search-input-icon">
                    <IconSearch size={14} />
                  </span>
                  <input
                    type="search"
                    className="input"
                    aria-label="搜索试卷关键词"
                    placeholder="搜索年份、卷别或标题…"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                  />
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSubjectFilter('all');
                      setYearFilter('all');
                      setExamTypeFilter('all');
                      setKeyword('');
                    }}
                  >
                    重置
                  </button>
                )}
              </div>
            </div>

            {!hasBuiltInPapers && (
              <div className="row-between" style={{ flexWrap: 'wrap', padding: '4px 0' }}>
                <span className="meta-text">
                  {provinceName}暂未内置官方真题，当前仅展示你导入的自导试卷。
                </span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenImport}>
                  <IconPlus size={14} />
                  继续导入{provinceName}试卷
                </button>
              </div>
            )}

            {loading ? (
              <SkeletonList count={4} />
            ) : error ? (
              <ErrorState
                title={`${provinceName}题库加载失败`}
                description={error}
                onRetry={onRetryLoad}
              />
            ) : filteredPapers.length === 0 ? (
              <EmptyState
                icon={<IconBook size={20} />}
                title="没有匹配的试卷"
                description="清空筛选条件，或导入新的 JSON / TXT / Markdown 试卷。"
                action={
                  <div className="row-wrap">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setSubjectFilter('all');
                          setYearFilter('all');
                          setExamTypeFilter('all');
                          setKeyword('');
                        }}
                      >
                        清空筛选
                      </button>
                    )}
                    <button type="button" className="btn btn-primary btn-sm" onClick={onOpenImport}>
                      <IconPlus size={14} />
                      导入试卷
                    </button>
                  </div>
                }
              />
            ) : (
              <div className="stack-lg">
                {customGroup.length > 0 && (
                  <div>
                    <div className="year-group-header">
                      <span className="year-group-title">自导试卷</span>
                      <span className="meta-text tabular">{customGroup.length} 套</span>
                    </div>
                    <div className="grid-2">{customGroup.map(renderPaperCard)}</div>
                  </div>
                )}

                {yearGroups.map((group) => (
                  <div key={group.key}>
                    <div className="year-group-header">
                      <span className="year-group-title tabular">{group.label}</span>
                      <span className="meta-text tabular">{group.papers.length} 套</span>
                    </div>
                    <div className="grid-2">{group.papers.map(renderPaperCard)}</div>
                  </div>
                ))}

                {hiddenPapersCount > 0 && (
                  <div style={{ textAlign: 'center', paddingTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowAllYears(true)}
                    >
                      展开其余 {hiddenYearGroupsCount} 个年份（{hiddenPapersCount} 套）
                      <IconChevronDown size={15} />
                    </button>
                  </div>
                )}

                {showAllYears && !hasActiveFilters && availableYears.length > DEFAULT_VISIBLE_YEARS && (
                  <div style={{ textAlign: 'center', paddingTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setShowAllYears(false)}
                    >
                      收起早期年份
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
