import React, { useEffect, useMemo, useState } from 'react';
import {
  SPONSOR_CONFIG,
  getDefaultSponsorChannelId,
  getEnabledSponsorChannels,
} from '../core/sponsorConfig.js';
import { Modal, SegmentedTabs } from './UI.jsx';
import { IconArrowRight, IconClose, IconCoffee } from './Icons.jsx';

/**
 * 右下角克制快捷浮窗（非刷题主页面可见，支持一键收起持久化）
 */
export function SponsorFab({ onOpen, onDismiss }) {
  return (
    <div className="sponsor-fab" role="region" aria-label={SPONSOR_CONFIG.title}>
      <button
        type="button"
        className="sponsor-fab-trigger"
        onClick={onOpen}
      >
        <IconCoffee size={15} />
        <span>{SPONSOR_CONFIG.title}</span>
      </button>
      <button
        type="button"
        className="sponsor-fab-close"
        aria-label="收起投喂作者浮窗"
        title="收起"
        onClick={onDismiss}
      >
        <IconClose size={13} />
      </button>
    </div>
  );
}

/**
 * 快捷赞赏弹窗（点击浮窗后先弹出，底部提供进入独立页入口）
 */
export function SponsorQuickModal({ open, onClose, onViewFullPage }) {
  const channels = useMemo(() => getEnabledSponsorChannels(SPONSOR_CONFIG), []);
  const defaultId = useMemo(() => getDefaultSponsorChannelId(SPONSOR_CONFIG), []);
  const [channelId, setChannelId] = useState(defaultId);

  useEffect(() => {
    if (open && defaultId && !channels.some((c) => c.id === channelId)) {
      setChannelId(defaultId);
    }
  }, [open, defaultId, channels, channelId]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === channelId) || channels[0] || null,
    [channels, channelId]
  );

  if (!activeChannel) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={SPONSOR_CONFIG.title}
      compact
      footer={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              onClose();
              onViewFullPage?.();
            }}
          >
            查看完整说明
            <IconArrowRight size={13} />
          </button>
        </>
      }
    >
      <div className="sponsor-modal-body">
        {channels.length > 1 && (
          <SegmentedTabs
            ariaLabel="切换赞赏方式"
            value={activeChannel.id}
            onChange={setChannelId}
            options={channels.map((ch) => ({ value: ch.id, label: ch.label }))}
          />
        )}

        {activeChannel.type === 'qr' ? (
          <div className="sponsor-qr-frame">
            <img
              src={activeChannel.qrImage}
              alt={`${activeChannel.label}二维码`}
              width={220}
              height={220}
            />
          </div>
        ) : (
          <a
            href={activeChannel.url}
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary"
          >
            前往{activeChannel.label}
            <IconArrowRight size={14} />
          </a>
        )}

        <div className="sponsor-hint">{activeChannel.hint}</div>
        <p className="sponsor-disclaimer">{SPONSOR_CONFIG.disclaimer}</p>
      </div>
    </Modal>
  );
}
