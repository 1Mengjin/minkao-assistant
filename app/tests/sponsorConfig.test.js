import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SPONSOR_FAB_DISMISSED_KEY,
  SPONSOR_CONFIG,
  acknowledgments,
  getEnabledSponsorChannels,
  getDefaultSponsorChannelId,
  getSponsorFabDismissed,
  setSponsorFabDismissed,
} from '../src/core/sponsorConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

test('SPONSOR_CONFIG 符合投喂作者定位、纯自愿无对价声明与冻结不可变约束', () => {
  assert.equal(SPONSOR_CONFIG.title, '投喂作者');
  assert.ok(SPONSOR_CONFIG.disclaimer.includes('免费开放'));
  assert.ok(SPONSOR_CONFIG.disclaimer.includes('自愿'));
  assert.ok(Array.isArray(SPONSOR_CONFIG.usageItems) && SPONSOR_CONFIG.usageItems.length > 0);
  assert.ok(Array.isArray(acknowledgments) && acknowledgments.length === 0);
  assert.equal(SPONSOR_CONFIG.acknowledgments, acknowledgments);
  assert.ok(Object.isFrozen(SPONSOR_CONFIG));
  assert.ok(Object.isFrozen(SPONSOR_CONFIG.channels));
});

test('getEnabledSponsorChannels 与 getDefaultSponsorChannelId 过滤未启用渠道且验证二维码 PNG 存在', () => {
  const enabled = getEnabledSponsorChannels();
  assert.deepEqual(
    enabled.map((c) => c.id),
    ['wechat', 'alipay']
  );
  assert.equal(getDefaultSponsorChannelId(), 'wechat');

  // 确认本地 sponsor/ 目录仅保留清晰 PNG 且无冗余 JPG
  for (const ch of enabled) {
    assert.equal(ch.type, 'qr');
    const rel = ch.qrImage.replace(/^\.\//, '');
    const fsPath = path.join(PUBLIC_DIR, rel);
    assert.ok(fs.existsSync(fsPath), `缺失赞赏码图片: ${fsPath}`);
    const header = fs.readFileSync(fsPath).subarray(0, 8);
    assert.deepEqual(Array.from(header), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, 'sponsor/wechat.jpg')), false);
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, 'sponsor/alipay.jpg')), false);

  // 空配置或无效渠道安全降级
  assert.deepEqual(getEnabledSponsorChannels({ channels: [{ id: 'x', label: '空链接', type: 'link', url: '', enabled: true }] }), []);
  assert.equal(getDefaultSponsorChannelId({ channels: [] }), '');
});

test('getSponsorFabDismissed 与 setSponsorFabDismissed 安全读写并兼容受限存储', () => {
  const mem = new Map();
  const fakeStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  assert.equal(getSponsorFabDismissed(fakeStorage), false);
  assert.equal(setSponsorFabDismissed(true, fakeStorage), true);
  assert.equal(mem.get(SPONSOR_FAB_DISMISSED_KEY), '1');
  assert.equal(getSponsorFabDismissed(fakeStorage), true);

  assert.equal(setSponsorFabDismissed(false, fakeStorage), true);
  assert.equal(mem.has(SPONSOR_FAB_DISMISSED_KEY), false);
  assert.equal(getSponsorFabDismissed(fakeStorage), false);

  // 无存储或抛错存储不崩溃
  const brokenStorage = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('denied');
    },
  };
  assert.equal(getSponsorFabDismissed(null), false);
  assert.equal(setSponsorFabDismissed(true, null), false);
  assert.equal(getSponsorFabDismissed(brokenStorage), false);
  assert.equal(setSponsorFabDismissed(true, brokenStorage), false);
});
