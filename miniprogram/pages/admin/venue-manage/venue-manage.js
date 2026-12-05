/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 场地管理（管理后台）—— 场位看板
 * 入口：我的 → 管理后台 → 场地管理（所有管理员默认可见，普通用户无入口）
 *
 * 交互：选日期 → 选场馆 → 选场次 → 展示该场馆全部场位
 *     未预约灰色、已预约/已签到蓝色、到点未签到加红色叹号；点击已预约场位进详情
 * 说明：本页为增量新增页面，原有扫码签到、黑名单管理、签到记录等页面保持不动。
 */
const request = require('../../../utils/request.js');
const util = require('../../../utils/util.js');

const VENUE_TABS = [
  { key: 'badminton', name: '羽毛球' },
  { key: 'pingpong', name: '乒乓球' },
  { key: 'gym', name: '健身房' },
];

const TYPE_ICON = {
  badminton: '/images/icons/badminton.png',
  pingpong: '/images/icons/pingpong.png',
  gym: '/images/icons/gym.svg',
};

const EMPTY_SUMMARY = { total: 0, free: 0, booked: 0, remind: 0, closed: 0 };

/** 预约开放时刻兜底（与 config.DEFAULT_OPEN_TIME 一致：21:30），实际以 config/open_time 配置为准 */
const DEFAULT_OPEN_MIN = 21 * 60 + 30;

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 星期几，用于日期块标签（周末场次与工作日不同，需要能一眼看出） */
function weekLabelOf(date) {
  const p = String(date || '').split('-').map(Number);
  if (!p[0] || !p[1] || !p[2]) return '';
  return WEEK_CN[new Date(p[0], p[1] - 1, p[2]).getDay()] || '';
}

/**
 * 业务日：过了开放时刻（默认 21:30）就把次日当作「今天」
 * 例：14 号 21:30 → 14 号；14 号 21:30 → 15 号
 * @param {number} nowTs  当前毫秒时间戳
 * @param {number} openMin 开放时刻（分钟数，默认 21:30 = 1290）
 */
function businessDayOf(nowTs, openMin) {
  const open = Number.isFinite(openMin) ? openMin : DEFAULT_OPEN_MIN;
  const d = new Date(Number(nowTs) || Date.now());
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const date = util.formatDate(d);
  return nowMin >= open ? util.addDays(date, 1) : date;
}

/**
 * 日期切换块：以业务日为锚点，取其滚动三天窗口
 *   未到 21:30 → [前天, 昨天, 今天]
 *   已过 21:30 → [昨天, 今天, 明天]
 * 只显示具体日期（11-14 周六），不显示「今天/明天」等相对说法。
 * 用可点区块替代原生日期滚轮——三天范围内滚轮每列只有 1~3 个可选值，几乎划不动。
 */
function buildDateTabs(anchor) {
  const start = util.addDays(anchor, -2);
  const tabs = [];
  for (let i = 0; i < 3; i++) {
    const d = util.addDays(start, i);
    tabs.push({ value: d, label: (d.slice(5) + ' ' + weekLabelOf(d)).trim() });
  }
  return tabs;
}

/** 首帧锚点：模块加载时的业务日，仅用于 data 初值；onLoad 后会按真实时刻与配置重算 */
const BOOT_ANCHOR = businessDayOf(Date.now(), DEFAULT_OPEN_MIN);

/** 该日期适用的场次（工作日 / 周末） */
function slotsOfDate(allSlots, date) {
  const p = String(date || '').split('-').map(Number);
  const day = new Date(p[0], p[1] - 1, p[2]).getDay();
  const dayType = day === 0 || day === 6 ? 'weekend' : 'weekday';
  return (allSlots || []).filter((s) => s.day_type === 'all' || s.day_type === dayType);
}

/** 默认场次：今天优先当前进行中/最近的场次，其它日期取第一场 */
function defaultSlotKey(slots, date) {
  if (!slots.length) return '';
  if (date !== util.today()) return slots[0].slot_key;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const current = slots.filter((s) => nowMin >= s.start_min - 15 && nowMin <= s.end_min)[0];
  if (current) return current.slot_key;
  const next = slots.filter((s) => s.start_min - 15 > nowMin)[0];
  if (next) return next.slot_key;
  return slots[slots.length - 1].slot_key;
}

function confirmModal(title, content) {
  return new Promise((resolve) => {
    wx.showModal({
      title: title,
      content: content,
      confirmText: '确认',
      cancelText: '取消',
      success: (r) => resolve(!!r.confirm),
      fail: () => resolve(false),
    });
  });
}

Page({
  data: {
    role: 0,
    ready: false,
    loaded: false,
    loading: false,

    // 首帧兜底：按业务日预生成三天，避免权限校验期间日期栏空白
    date: BOOT_ANCHOR,
    minDate: util.addDays(BOOT_ANCHOR, -2),
    maxDate: BOOT_ANCHOR,
    dateTabs: buildDateTabs(BOOT_ANCHOR),

    types: VENUE_TABS,
    activeType: 'badminton',
    typeIcon: TYPE_ICON.badminton,

    slots: [],
    activeSlot: '',
    slotIntoView: '',

    courts: [],
    summary: EMPTY_SUMMARY,

    // 后台签到抽屉
    showCheckin: false,
    pendingList: [],
    pendingKeyword: '',
    pendingCount: 0,
    pendingLoading: false,
  },

  onLoad() {
    this.allSlots = [];
    this.openMin = DEFAULT_OPEN_MIN;
    // 首次进入按开放时刻决定默认日期；之后从详情页返回保持管理员已选日期
    this.bootstrapped = false;
  },

  onShow() {
    this.init();
  },

  onPullDownRefresh() {
    if (this.data.role < 2) {
      wx.stopPullDownRefresh();
      return;
    }
    // 页面长时间停留可能跨过开放时刻 / 跨天，下拉时同步刷新可选日期范围
    const before = this.data.date;
    this.refreshDateRange(false);
    const step = this.data.date === before ? Promise.resolve() : this.loadSlots();
    step.then(() => this.loadBoard()).then(() => wx.stopPullDownRefresh());
  },

  /* ---------------- 初始化与权限 ---------------- */

  async init() {
    // 页面级权限兜底：非管理员即使拿到路径也进不来（入口本身只在管理后台可见）
    let role = this.data.role;
    try {
      const login = await request.call('passport/login', {}, { silent: true });
      role = Number(login && login.role) || 0;
      this.setData({ role: role });
    } catch (e) {
      if (!this.data.ready) {
        wx.showToast({ title: '登录状态获取失败，请稍后重试', icon: 'none' });
      }
      return;
    }

    if (role < 2) {
      wx.showModal({
        title: '无权限',
        content: '仅管理员可进入场地管理',
        showCancel: false,
        success: () => wx.navigateBack(),
        fail: () => wx.navigateBack(),
      });
      return;
    }

    this.setData({ ready: true });
    await this.ensureConfig();
    this.refreshDateRange(!this.bootstrapped);
    this.bootstrapped = true;
    await this.loadSlots();
    this.loadBoard();
  },

  /* ---------------- 日期范围（滚动三天窗口） ---------------- */

  /** 配置只拉一次：场次列表 + 预约开放时刻（默认 21:30） */
  async ensureConfig() {
    if (this.allSlots && this.allSlots.length) return;
    try {
      const cfg = await request.call('config/get', {}, { silent: true });
      this.allSlots = (cfg && cfg.slots) || [];
      const t = (cfg && cfg.open_time) || {};
      const h = Number(t.hour);
      const m = Number(t.minute);
      this.openMin = Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : DEFAULT_OPEN_MIN;
    } catch (e) {
      this.allSlots = [];
      this.openMin = DEFAULT_OPEN_MIN;
    }
  },

  /** 当前业务日：过了开放时刻（默认 21:30）即视为次日 */
  businessDay() {
    return businessDayOf(Date.now(), this.openMin);
  },

  /**
   * 刷新可选日期范围（滚动三天，以业务日为锚点）
   *   未到 21:30 → 业务日 = 当天，窗口为 [D-2, D-1, D]
   *   已过 21:30 → 业务日 = 次日，窗口为 [D, D+1, D+2]
   * 日期块只显示具体日期（如 11-14 周六）。
   * 首次进入默认落在窗口最后一天（即业务日），之后保持管理员已选日期。
   * @param {boolean} first 是否首次进入
   */
  refreshDateRange(first) {
    const anchor = this.businessDay();
    const minDate = util.addDays(anchor, -2);
    const maxDate = anchor;

    let date = first ? anchor : this.data.date || anchor;
    if (date < minDate) date = minDate;
    if (date > maxDate) date = maxDate;

    this.setData({
      minDate: minDate,
      maxDate: maxDate,
      date: date,
      dateTabs: buildDateTabs(anchor),
    });
  },

  /* ---------------- 场次 ---------------- */

  async loadSlots() {
    await this.ensureConfig();
    const slots = slotsOfDate(this.allSlots, this.data.date);
    let activeSlot = this.data.activeSlot;
    if (!activeSlot || !slots.some((s) => s.slot_key === activeSlot)) {
      activeSlot = defaultSlotKey(slots, this.data.date);
    }
    this.setData({
      slots: slots,
      activeSlot: activeSlot,
      slotIntoView: activeSlot ? 'slot_' + activeSlot : '',
    });
  },

  /* ---------------- 场位看板 ---------------- */

  async loadBoard() {
    if (this.data.role < 2) return;
    if (!this.data.activeSlot) {
      this.setData({ courts: [], summary: EMPTY_SUMMARY, loaded: true });
      return;
    }

    this.setData({ loading: true });
    try {
      const res = await request.call(
        'venue_manage/court_board',
        {
          date: this.data.date,
          venue_type: this.data.activeType,
          slot_key: this.data.activeSlot,
        },
        { silent: true }
      );
      const courts = ((res && res.courts) || []).map((c) =>
        Object.assign({}, c, { icon: TYPE_ICON[c.venue_type] || TYPE_ICON.badminton })
      );
      this.setData({
        courts: courts,
        summary: (res && res.summary) || EMPTY_SUMMARY,
        loading: false,
        loaded: true,
      });
    } catch (e) {
      this.setData({ courts: [], summary: EMPTY_SUMMARY, loading: false, loaded: true });
      wx.showToast({ title: (e && e.msg) || '加载失败，请重试', icon: 'none' });
    }
  },

  /** 点击日期块切换（替代原生日历滚轮，三天范围内滚动区域过窄） */
  async onDateTap(e) {
    const date = e.currentTarget.dataset.date;
    if (!date || date === this.data.date) return;
    // 兜底拦截越界日期，避免脏值查询
    if (date < this.data.minDate || date > this.data.maxDate) {
      wx.showToast({ title: '仅支持查看最近三天', icon: 'none' });
      return;
    }
    this.setData({
      date: date,
      activeSlot: '',
      loaded: false,
    });
    await this.loadSlots();
    this.loadBoard();
  },

  onTypeTap(e) {
    const key = e.currentTarget.dataset.key || '';
    if (!key || key === this.data.activeType) return;
    this.setData({
      activeType: key,
      typeIcon: TYPE_ICON[key] || TYPE_ICON.badminton,
      loaded: false,
    });
    this.loadBoard();
  },

  onSlotTap(e) {
    const key = e.currentTarget.dataset.key || '';
    if (!key || key === this.data.activeSlot) return;
    this.setData({
      activeSlot: key,
      slotIntoView: 'slot_' + key,
      loaded: false,
    });
    this.loadBoard();
  },

  /** 点击场位：闭馆/未预约仅提示，已预约（含闭馆期间已签到）进详情 */
  onCourtTap(e) {
    const ds = e.currentTarget.dataset;
    if (ds.state === 'closed') {
      // 应急闭馆时可能仍有已签到学生，保留详情入口
      if (ds.id) {
        wx.navigateTo({
          url: '/pages/admin/venue-manage-detail/venue-manage-detail?res_id=' + ds.id,
        });
        return;
      }
      const item = (this.data.courts || []).filter((c) => c.venue_key === ds.key)[0];
      wx.showToast({
        title: (item && item.closed_detail) || '该场地本场次闭馆',
        icon: 'none',
        duration: 2500,
      });
      return;
    }
    if (ds.state === 'free' || !ds.id) {
      wx.showToast({ title: '该场位当前场次无人预约', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: '/pages/admin/venue-manage-detail/venue-manage-detail?res_id=' + ds.id,
    });
  },

  /* ---------------- 后台签到 ---------------- */

  openCheckin() {
    // 后台签到只针对当日与次日预约（管理员可于场次前一晚 21:30 起提前签到）
    const today = util.today();
    const date = this.data.date;
    if (date < today || date > util.addDays(today, 1)) {
      wx.showToast({ title: '仅可对当日或次日预约发起后台签到', icon: 'none' });
      return;
    }
    this.setData({
      showCheckin: true,
      pendingKeyword: '',
      pendingList: [],
      pendingCount: 0,
    });
    this.loadPending();
  },

  closeCheckin() {
    this.setData({ showCheckin: false });
  },

  onPendingKeyword(e) {
    this.setData({ pendingKeyword: e.detail.value });
  },

  searchPending() {
    this.loadPending();
  },

  async loadPending() {
    this.setData({ pendingLoading: true });
    try {
      const res = await request.call(
        'venue_manage/pending_list',
        {
          date: this.data.date,
          venue_type: this.data.activeType,
          keyword: this.data.pendingKeyword,
        },
        { silent: true }
      );
      this.setData({
        pendingList: (res && res.list) || [],
        pendingCount: (res && res.can_count) || 0,
        pendingLoading: false,
      });
    } catch (e) {
      this.setData({ pendingList: [], pendingCount: 0, pendingLoading: false });
      wx.showToast({ title: (e && e.msg) || '加载失败，请重试', icon: 'none' });
    }
  },

  async doCheckin(e) {
    const resId = e.currentTarget.dataset.id;
    const item = this.data.pendingList.filter((x) => x.res_id === resId)[0];
    if (!item) return;
    if (!item.can_checkin) {
      wx.showToast({ title: item.state_text || '当前不可签到', icon: 'none' });
      return;
    }

    const ok = await confirmModal(
      '确认签到',
      '为 ' + (item.student_name || '该用户') + '（' + (item.student_no || '无学号') + '）办理「' +
        item.venue_text + ' ' + item.slot_text + '」签到？'
    );
    if (!ok) return;

    wx.showLoading({ title: '签到中...', mask: true });
    try {
      const r = await request.call(
        'venue_manage/checkin',
        { res_id: item.res_id, slot_key: item.slot_key },
        { silent: true }
      );
      wx.hideLoading();
      wx.showToast({ title: r && r.already ? '该用户已签到' : '签到成功', icon: 'success' });
      this.setData({ showCheckin: false });
      this.loadBoard();
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: (err && err.msg) || '签到失败，请重试', icon: 'none', duration: 2500 });
    }
  },

  /** 阻止弹层内部点击冒泡到遮罩 */
  noop() {},
});

// 纯函数导出，供单元测试直接校验日期窗口算法（小程序运行时不使用）
module.exports = {
  weekLabelOf: weekLabelOf,
  businessDayOf: businessDayOf,
  buildDateTabs: buildDateTabs,
};
