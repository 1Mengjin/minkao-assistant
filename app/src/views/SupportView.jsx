import React, { useMemo, useState } from 'react';
import {
  SPONSOR_CONFIG,
  getDefaultSponsorChannelId,
  getEnabledSponsorChannels,
} from '../core/sponsorConfig.js';
import { EmptyState, SegmentedTabs } from '../components/UI.jsx';
import { IconArrowRight, IconCoffee } from '../components/Icons.jsx';

export function SupportView() {
  const channels = useMemo(() => getEnabledSponsorChannels(SPONSOR_CONFIG), []);
  const [channelId, setChannelId] = useState(() => getDefaultSponsorChannelId(SPONSOR_CONFIG));

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === channelId) || channels[0] || null,
    [channels, channelId]
  );

  const usageItems = Array.isArray(SPONSOR_CONFIG.usageItems) ? SPONSOR_CONFIG.usageItems : [];
  const ackList = Array.isArray(SPONSOR_CONFIG.acknowledgments)
    ? SPONSOR_CONFIG.acknowledgments
    : [];

  return (
    <div className="page-sections">
      <div className="page-header">
        <div>
          <h1 className="page-title">{SPONSOR_CONFIG.title}</h1>
          {SPONSOR_CONFIG.subtitle && (
            <p className="page-subtitle">{SPONSOR_CONFIG.subtitle}</p>
          )}
        </div>
      </div>

      <div className="support-layout">
        {/* 左主区：唯一视觉焦点 — 渠道切换与纯白等宽二维码 */}
        <section className="card" aria-label="赞赏二维码">
          {!activeChannel ? (
            <EmptyState
              icon={<IconCoffee size={20} />}
              title="暂未开放赞赏渠道"
              description="当前未配置可用的赞赏方式。"
            />
          ) : (
            <div className="support-qr-stage">
              {channels.length > 1 && (
                <SegmentedTabs
                  ariaLabel="切换赞赏渠道"
                  value={activeChannel.id}
                  onChange={setChannelId}
                  options={channels.map((ch) => ({ value: ch.id, label: ch.label }))}
                />
              )}

              {activeChannel.type === 'qr' ? (
                <div className="sponsor-qr-frame sponsor-qr-frame-lg">
                  <img
                    src={activeChannel.qrImage}
                    alt={`${activeChannel.label}二维码`}
                    width={252}
                    height={252}
                  />
                </div>
              ) : (
                <div style={{ padding: '40px 0' }}>
                  <a
                    href={activeChannel.url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-primary"
                  >
                    前往{activeChannel.label}
                    <IconArrowRight size={14} />
                  </a>
                </div>
              )}

              <div className="sponsor-hint">{activeChannel.hint}</div>
            </div>
          )}
        </section>

        {/* 右辅区：克制说明（仅用细线分隔，严禁框套框） */}
        <section className="card stack-md" aria-label="说明与用途">
          <div className="stack-sm">
            <h2 className="section-heading">{SPONSOR_CONFIG.disclaimerTitle}</h2>
            <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.72 }}>
              {SPONSOR_CONFIG.disclaimer}
            </p>
          </div>

          {usageItems.length > 0 && (
            <div className="subsection stack-sm">
              <h2 className="section-heading">{SPONSOR_CONFIG.usageTitle}</h2>
              <ul className="support-usage-list">
                {usageItems.map((item, idx) => (
                  <li key={idx} className="support-usage-item">
                    <span className="support-usage-dot" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {ackList.length > 0 && (
            <div className="subsection stack-sm">
              <h2 className="section-heading">致谢</h2>
              <div className="ledger-list">
                {ackList.map((entry, idx) => (
                  <div
                    key={`${entry.name || idx}-${idx}`}
                    className="ledger-row row-between"
                    style={{ padding: '10px 2px', fontSize: 13.5 }}
                  >
                    <span style={{ fontWeight: 550 }}>{entry.name}</span>
                    <span className="meta-text tabular">
                      {[entry.note, entry.date].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
