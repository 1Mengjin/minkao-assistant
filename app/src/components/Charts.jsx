import React, { useState } from 'react';

/**
 * 纯 SVG 极简历次作答分数折线图（零第三方图表依赖）
 */
export function ScoreTrendChart({ points = [], height = 188 }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!points || points.length === 0) {
    return null;
  }

  const width = 640;
  const padL = 38;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const scores = points.map((p) => Number(p.score) || 0);
  const minVal = Math.max(0, Math.floor(Math.min(...scores, 50) / 10) * 10);
  const maxVal = Math.min(100, Math.ceil(Math.max(...scores, 80) / 10) * 10);
  const range = Math.max(10, maxVal - minVal);

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
    const y = padT + innerH - (((Number(p.score) || 0) - minVal) / range) * innerH;
    return { ...p, x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const ticks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <div style={{ width: '100%' }}>
      <div className="row-between" style={{ marginBottom: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
        <span>
          {activePoint ? `${activePoint.label} · ${activePoint.subjectLabel || '模考'}` : '历次作答曲线'}
        </span>
        {activePoint && (
          <strong style={{ color: 'var(--accent)', fontSize: 14 }} className="tabular">
            {Number(activePoint.score).toFixed(1)} 分
          </strong>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label="历次作答分数趋势折线图"
      >
        {ticks.map((tick) => {
          const y = padT + innerH - ((tick - minVal) / range) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(24,26,31,0.08)"
                strokeDasharray="3 3"
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#8A909B">
                {tick}
              </text>
            </g>
          );
        })}

        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#1F4E5F"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {coords.map((c, i) => {
          const isSelected = hoverIdx === i || (hoverIdx === null && i === coords.length - 1);
          return (
            <g
              key={c.id || i}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => setHoverIdx(i)}
            >
              <circle cx={c.x} cy={c.y} r="12" fill="transparent" />
              <circle
                cx={c.x}
                cy={c.y}
                r={isSelected ? 5 : 3.5}
                fill={isSelected ? '#1F4E5F' : '#FFFFFF'}
                stroke="#1F4E5F"
                strokeWidth="2"
              />
              {(coords.length <= 8 || i === 0 || i === coords.length - 1 || isSelected) && (
                <text
                  x={c.x}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill={isSelected ? '#181A1F' : '#8A909B'}
                >
                  {c.shortDate || c.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * 福建各地市进面分可视化区间条形图（纯 SVG，标出“你在这里”竖线）
 */
export function CityScoreRangeChart({
  cityStats = [],
  userScore200 = 135,
  selectedCity = '全部',
  onSelectCity,
}) {
  if (!cityStats || cityStats.length === 0) return null;

  const rowH = 38;
  const padT = 34;
  const padB = 26;
  const padL = 74;
  const padR = 64;
  const width = 680;
  const height = padT + cityStats.length * rowH + padB;
  const innerW = width - padL - padR;

  const minScale = 100;
  const maxScale = 165;
  const toX = (score) => {
    const clamped = Math.max(minScale, Math.min(maxScale, Number(score) || minScale));
    return padL + ((clamped - minScale) / (maxScale - minScale)) * innerW;
  };

  const userX = toX(userScore200);
  const axisTicks = [105, 115, 125, 135, 145, 155, 165];

  return (
    <div style={{ width: '100%' }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="福建各地市进面分数区间与我的成绩定位图"
      >
        {/* 刻度网格 */}
        {axisTicks.map((t) => {
          const x = toX(t);
          return (
            <g key={t}>
              <line
                x1={x}
                y1={padT - 6}
                x2={x}
                y2={height - padB}
                stroke="rgba(24,26,31,0.07)"
                strokeWidth="1"
              />
              <text x={x} y={height - 8} textAnchor="middle" fontSize="11" fill="#8A909B">
                {t}
              </text>
            </g>
          );
        })}

        {/* 各地市区间条 */}
        {cityStats.map((item, idx) => {
          const y = padT + idx * rowH + rowH / 2;
          const minVal = item.minEntryScore ?? Math.max(105, (item.p25 || item.avgEntryScore || 130) - 10);
          const maxVal = item.maxEntryScore ?? Math.min(162, (item.p75 || item.avgEntryScore || 138) + 10);
          const p25 = item.p25 ?? ((item.avgEntryScore || 132) - 5);
          const p75 = item.p75 ?? ((item.avgEntryScore || 132) + 5);
          const mid = item.medianEntryScore ?? item.avgEntryScore ?? 132;
          const isSelected = selectedCity === item.city;
          const isAboveMid = userScore200 >= mid;

          return (
            <g
              key={item.city}
              style={{ cursor: onSelectCity ? 'pointer' : 'default' }}
              onClick={() => onSelectCity && onSelectCity(isSelected ? '全部' : item.city)}
            >
              {isSelected && (
                <rect
                  x={4}
                  y={y - 16}
                  width={width - 8}
                  height={32}
                  rx="8"
                  fill="rgba(31,78,95,0.06)"
                />
              )}
              <text
                x={padL - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="12.5"
                fontWeight={isSelected ? '650' : '500'}
                fill={isSelected ? '#1F4E5F' : '#181A1F'}
              >
                {item.city}
              </text>

              {/* 全区间细线 min - max */}
              <line
                x1={toX(minVal)}
                y1={y}
                x2={toX(maxVal)}
                y2={y}
                stroke="rgba(24,26,31,0.18)"
                strokeWidth="2"
                strokeLinecap="round"
              />

              {/* 核心进面区间 p25 - p75 */}
              <rect
                x={toX(p25)}
                y={y - 7}
                width={Math.max(8, toX(p75) - toX(p25))}
                height={14}
                rx="4"
                fill={isAboveMid ? 'rgba(35,107,82,0.20)' : 'rgba(31,78,95,0.16)'}
                stroke={isAboveMid ? '#236B52' : '#1F4E5F'}
                strokeWidth="1.2"
              />

              {/* 中位数标记点 */}
              <line
                x1={toX(mid)}
                y1={y - 9}
                x2={toX(mid)}
                y2={y + 9}
                stroke={isAboveMid ? '#236B52' : '#1F4E5F'}
                strokeWidth="2.2"
                strokeLinecap="round"
              />

              {/* 右侧数值 */}
              <text
                x={width - padR + 8}
                y={y + 4}
                textAnchor="start"
                fontSize="11.5"
                fill="#5C6370"
                className="tabular"
              >
                {Number(mid).toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* “你在这里” 竖线 */}
        <line
          x1={userX}
          y1={padT - 8}
          x2={userX}
          y2={height - padB}
          stroke="#B43A3A"
          strokeWidth="1.8"
          strokeDasharray="4 3"
        />
        <g transform={`translate(${Math.min(width - 96, Math.max(padL, userX))}, 14)`}>
          <rect x="-42" y="-11" width="84" height="20" rx="10" fill="#B43A3A" />
          <text x="0" y="3" textAnchor="middle" fontSize="11" fontWeight="600" fill="#FAF9F6">
            你在这里 {Number(userScore200).toFixed(1)}
          </text>
        </g>
      </svg>
    </div>
  );
}

/**
 * 行测六模块能力条形分布
 */
export function ModuleAbilityBars({ modules = [] }) {
  if (!modules || modules.length === 0) return null;

  return (
    <div className="stack-sm">
      {modules.map((m) => {
        const pct = Math.max(0, Math.min(100, Math.round(m.accuracy || 0)));
        const barColor =
          pct >= 75
            ? 'var(--status-success)'
            : pct >= 55
              ? 'var(--accent)'
              : 'var(--status-warn)';

        return (
          <div key={m.id || m.name} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div className="row-between" style={{ fontSize: 13 }}>
              <span style={{ fontWeight: 550, color: 'var(--text-primary)' }}>{m.name}</span>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12 }} className="tabular">
                {m.correct}/{m.total} 题 · <strong style={{ color: barColor }}>{pct}%</strong>
                {typeof m.avgSeconds === 'number' && m.avgSeconds > 0 ? ` · 均 ${m.avgSeconds}s/题` : ''}
              </span>
            </div>
            <div className="progress-track" style={{ height: 7 }}>
              <div
                className="progress-fill"
                style={{ width: `${pct}%`, background: barColor }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
