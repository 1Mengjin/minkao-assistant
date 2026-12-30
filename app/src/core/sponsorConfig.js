/**
 * 省考小助手 - 「投喂作者」赞赏渠道配置与浮窗状态工具
 * 纯框架无关 ES Module，兼容浏览器与 Node.js 单元测试
 */

export const SPONSOR_FAB_DISMISSED_KEY = 'shengkao_sponsor_fab_dismissed';

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   hint: string,
 *   type: 'qr' | 'link',
 *   qrImage?: string,
 *   url?: string,
 *   enabled: boolean,
 * }} SponsorChannel
 */

/**
 * 真实致谢名单（仅收录经本人确认的真实致谢记录；当前为空，严禁编造虚假人数或名单）
 * @type {ReadonlyArray<{ name: string, note?: string, date?: string }>}
 */
export const acknowledgments = Object.freeze([]);

export const SPONSOR_CONFIG = Object.freeze({
  title: '投喂作者',
  subtitle: '如果这款纯本地开源备考工具帮你省下过时间，欢迎随缘投喂一杯咖啡。',
  disclaimerTitle: '纯自愿无对价说明',
  disclaimer:
    '省考小助手全站核心功能（刷题、解析、多省考情、离线题库包与本地备份）均免费开放；赞赏完全出于个人自愿，不构成商品交易，不对应题库售卖、会员特权或任何功能解锁。',
  usageTitle: '赞赏将用于',
  usageItems: Object.freeze([
    '持续核校多省公开考情数据与历年真题排版细节',
    '维护网页端、Windows 桌面端与 Android 手机端适配更新',
    '覆盖后续跨平台构建、测试与文档整理的时间投入',
  ]),
  channels: Object.freeze([
    Object.freeze({
      id: 'wechat',
      label: '微信赞赏',
      hint: '微信扫一扫或长按识别赞赏码',
      type: 'qr',
      qrImage: './sponsor/wechat.png',
      enabled: true,
    }),
    Object.freeze({
      id: 'alipay',
      label: '支付宝',
      hint: '支付宝扫一扫支持开发者',
      type: 'qr',
      qrImage: './sponsor/alipay.png',
      enabled: true,
    }),
    Object.freeze({
      id: 'afdian',
      label: '爱发电',
      hint: '前往爱发电主页支持',
      type: 'link',
      url: '',
      enabled: false,
    }),
  ]),
  acknowledgments,
});

/**
 * 获取所有已启用的有效赞赏渠道
 * @param {typeof SPONSOR_CONFIG | null | undefined} [config]
 * @returns {SponsorChannel[]}
 */
export function getEnabledSponsorChannels(config = SPONSOR_CONFIG) {
  const list = Array.isArray(config?.channels) ? config.channels : [];
  return list.filter((ch) => {
    if (!ch || typeof ch !== 'object' || ch.enabled !== true) return false;
    if (!ch.id || !ch.label) return false;
    if (ch.type === 'qr') {
      return typeof ch.qrImage === 'string' && ch.qrImage.trim().length > 0;
    }
    if (ch.type === 'link') {
      return typeof ch.url === 'string' && ch.url.trim().length > 0;
    }
    return false;
  });
}

/**
 * 获取默认展示的赞赏渠道 ID（首个已启用渠道，无可用渠道时返回空串）
 * @param {typeof SPONSOR_CONFIG | null | undefined} [config]
 * @returns {string}
 */
export function getDefaultSponsorChannelId(config = SPONSOR_CONFIG) {
  const enabled = getEnabledSponsorChannels(config);
  return enabled[0]?.id || '';
}

/**
 * 读取用户是否已收起右下角「投喂作者」快捷浮窗（兼容无 localStorage 与隐私模式）
 * @param {{ getItem?: (key: string) => string | null } | null} [storageImpl]
 * @returns {boolean}
 */
export function getSponsorFabDismissed(storageImpl) {
  try {
    const store = storageImpl !== undefined ? storageImpl : globalThis.localStorage;
    if (!store || typeof store.getItem !== 'function') return false;
    return store.getItem(SPONSOR_FAB_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * 持久化右下角「投喂作者」快捷浮窗收起状态（永不抛错）
 * @param {boolean} dismissed
 * @param {{ setItem?: (key: string, value: string) => void, removeItem?: (key: string) => void } | null} [storageImpl]
 * @returns {boolean}
 */
export function setSponsorFabDismissed(dismissed, storageImpl) {
  const flag = Boolean(dismissed);
  try {
    const store = storageImpl !== undefined ? storageImpl : globalThis.localStorage;
    if (!store) return false;
    if (flag) {
      if (typeof store.setItem === 'function') {
        store.setItem(SPONSOR_FAB_DISMISSED_KEY, '1');
        return true;
      }
    } else if (typeof store.removeItem === 'function') {
      store.removeItem(SPONSOR_FAB_DISMISSED_KEY);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
