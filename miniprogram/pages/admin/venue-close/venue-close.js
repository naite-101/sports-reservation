/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
const request = require('../../../utils/request.js');
const util = require('../../../utils/util.js');

const VENUE_TYPES = [
  { key: 'badminton', name: '羽毛球场' },
  { key: 'pingpong', name: '乒乓球场' },
  { key: 'gym', name: '健身房' },
];

/** 日期辅助文案：今天 / 明天 */
function dateHint(date) {
  if (date === util.today()) return date + '（今天）';
  if (date === util.tomorrow()) return date + '（明天）';
  return date;
}

/** 服务端未返回 closed_dates_text 时的兜底：1 天给日期，2~3 天列出，更多给「11-16 等 5 天」 */
function closedDatesText(dates) {
  const list = Array.isArray(dates) ? dates.filter(Boolean) : [];
  if (!list.length) return '';
  const md = (d) => String(d).slice(5);
  if (list.length === 1) return md(list[0]);
  if (list.length <= 3) return list.map(md).join('、');
  return md(list[0]) + ' 等 ' + list.length + ' 天';
}

Page({
  data: {
    types: VENUE_TYPES,
    activeType: 'badminton',
    list: [],
    // 临时闭馆时间选择面板
    showClosePanel: false,
    closeKey: '',
    closeDateRange: ['今天', '明天'],
    closeDateIndex: 0,
    closeTime: '23:59',
    // 一键全部闭馆 / 一键全部恢复
    role: 0,
    batchDate: '',
    batchDateText: '',
    batchMinDate: '',
    batchMaxDate: '',
    batching: false,
    // 闭馆弹窗：mode=选闭馆方式，config=选日期/时段
    showBatch: false,
    batchStep: 'mode',
    batchMode: '', // permanent=永久闭馆；timed=时间段闭馆
    // 时间段闭馆：日期区间
    startDate: '',
    startDateText: '',
    endDate: '',
    endDateText: '',
    endDateMin: '',
    recovering: false,
  },

  onLoad() {
    const today = util.today();
    const batchDate = util.tomorrow();
    // 日期区间默认明天一天，用户再按需拉长
    const startDate = batchDate;
    const endDate = batchDate;
    this.setData({
      batchDate: batchDate,
      batchDateText: dateHint(batchDate),
      batchMinDate: today,
      batchMaxDate: util.addDays(today, 30),
      startDate: startDate,
      startDateText: dateHint(startDate),
      endDate: endDate,
      endDateText: dateHint(endDate),
      endDateMin: startDate,
    });
    this.loadRole();
  },

  onShow() {
    this.load();
  },

  /** 页面级权限兜底：批量闭馆入口仅对超级管理员开放，普通用户看不到 */
  async loadRole() {
    try {
      const login = await request.call('passport/login', {}, { silent: true });
      this.setData({ role: Number(login && login.role) || 0 });
    } catch (e) {
      this.setData({ role: 0 });
    }
  },

  async load() {
    try {
      const venues = await request.call('venue/list', {}, { silent: true });
      const group = venues.find((v) => v.venue_type === this.data.activeType);
      const courts = (group ? group.courts : []).map((c) =>
        Object.assign({}, c, {
          // 统一状态文案：永久闭馆 / 临时闭馆 / 已闭馆（排期）/ 开放中，避免「开放中 + 已闭馆 N 天」
          statusText: c.status_text || (c.closed ? '闭馆中' : '开放中'),
          closedUntilText: c.closed_until_text || (c.closed_until ? util.timestamp2Time(c.closed_until, 'M-D h:m') : ''),
          closedDatesText: c.closed_dates_text || closedDatesText(c.closed_dates),
        })
      );
      this.setData({ list: courts });
    } catch (e) {
      this.setData({ list: [] });
    }
  },

  onTapType(e) {
    this.setData({ activeType: e.currentTarget.dataset.key });
    this.load();
  },

  async toggle(e) {
    const key = e.currentTarget.dataset.key;
    const closed = e.currentTarget.dataset.closed;

    // 恢复开放：直接确认，closed_until 传 0；后端会同时清空排期闭馆（closed_dates）
    if (closed) {
      const ok = await this.confirmModal(
        '恢复开放',
        '确定恢复该场地开放吗？已设置的临时闭馆与排期闭馆将一并清除。'
      );
      if (!ok) return;
      try {
        await request.call('venue/close', { venue_key: key, closed: false, closed_until: 0 });
        wx.showToast({ title: '已恢复开放', icon: 'success' });
        this.load();
      } catch (err) {}
      return;
    }

    // 闭馆：先选择「临时闭馆」还是「永久闭馆」
    const mode = await new Promise((resolve) => {
      wx.showActionSheet({
        itemList: ['临时闭馆（选恢复时间）', '永久闭馆（手动恢复）'],
        success: (r) => resolve(r.tapIndex),
        fail: () => resolve(-1),
      });
    });
    if (mode === -1) return;

    // 永久闭馆：closed_until 传 0
    if (mode === 1) {
      const ok = await this.confirmModal('永久闭馆', '确定永久闭馆该场地吗？需手动点击「恢复」重新开放。');
      if (!ok) return;
      try {
        await request.call('venue/close', { venue_key: key, closed: true, closed_until: 0 });
        wx.showToast({ title: '已闭馆', icon: 'success' });
        this.load();
      } catch (err) {}
      return;
    }

    // 临时闭馆：弹出时间选择面板，默认恢复时间为 2 小时后
    const def = new Date(Date.now() + 2 * 60 * 60 * 1000);
    this.setData({
      showClosePanel: true,
      closeKey: key,
      closeDateIndex: 0,
      closeTime: util.pad2(def.getHours()) + ':' + util.pad2(def.getMinutes()),
    });
  },

  confirmModal(title, content) {
    return new Promise((resolve) => {
      wx.showModal({
        title: title,
        content: content,
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
  },

  onCloseDateChange(e) {
    this.setData({ closeDateIndex: Number(e.detail.value) });
  },

  onCloseTimeChange(e) {
    this.setData({ closeTime: e.detail.value });
  },

  cancelClose() {
    this.setData({ showClosePanel: false, closeKey: '' });
  },

  async confirmClose() {
    const key = this.data.closeKey;
    if (!key) return;
    const parts = String(this.data.closeTime || '').split(':');
    const hh = Number(parts[0]);
    const mm = Number(parts[1]);
    if (isNaN(hh) || isNaN(mm)) {
      wx.showToast({ title: '请选择恢复时间', icon: 'none' });
      return;
    }

    const d = new Date();
    if (this.data.closeDateIndex === 1) d.setDate(d.getDate() + 1);
    d.setHours(hh, mm, 0, 0);
    const closedUntil = d.getTime();
    if (closedUntil <= Date.now()) {
      wx.showToast({ title: '恢复时间需晚于当前时间', icon: 'none' });
      return;
    }

    const text = util.timestamp2Time(closedUntil, 'Y-M-D h:m');
    const ok = await this.confirmModal('临时闭馆', '确定闭馆至 ' + text + ' 吗？');
    if (!ok) return;

    try {
      await request.call('venue/close', { venue_key: key, closed: true, closed_until: closedUntil });
      wx.showToast({ title: '已闭馆', icon: 'success' });
      this.setData({ showClosePanel: false, closeKey: '' });
      this.load();
    } catch (err) {}
  },

  /* ---------------- 一键全部闭馆（永久 / 时间段）/ 一键全部恢复 ---------------- */

  onBatchDateChange(e) {
    const date = e.detail.value;
    this.setData({ batchDate: date, batchDateText: dateHint(date) });
  },

  onStartDateChange(e) {
    const startDate = e.detail.value;
    const patch = { startDate: startDate, startDateText: dateHint(startDate), endDateMin: startDate };
    // 起始日期晚于结束日期时，结束日期跟着后移，避免出现无效区间
    if (!this.data.endDate || this.data.endDate < startDate) {
      patch.endDate = startDate;
      patch.endDateText = dateHint(startDate);
    }
    this.setData(patch);
  },

  onEndDateChange(e) {
    const endDate = e.detail.value;
    this.setData({ endDate: endDate, endDateText: dateHint(endDate) });
  },

  /** 弹窗内点击不穿透到遮罩 */
  noop() {},

  /** 打开「一键全部闭馆」弹窗：第一步选择闭馆方式 */
  openBatchClose() {
    if (this.data.batching || this.data.recovering) return;
    if (this.data.role < 3) {
      wx.showToast({ title: '仅超级管理员可批量闭馆', icon: 'none' });
      return;
    }
    this.setData({ showBatch: true, batchStep: 'mode', batchMode: '' });
  },

  closeBatch() {
    if (this.data.batching) return;
    this.setData({ showBatch: false });
  },

  /** 选择闭馆方式：切到第二步（选日期 / 时段） */
  onPickMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode !== 'permanent' && mode !== 'timed') return;
    this.setData({ batchMode: mode, batchStep: 'config' });
  },

  /** 返回上一步重新选方式 */
  backToMode() {
    if (this.data.batching) return;
    this.setData({ batchStep: 'mode' });
  },

  /** 第二步确认：按闭馆方式分发 */
  async confirmBatch() {
    if (this.data.batching) return;

    if (this.data.batchMode === 'timed') {
      return await this.batchCloseTimed();
    }

    const date = this.data.batchDate;
    if (!date) {
      wx.showToast({ title: '请先选择目标日期', icon: 'none' });
      return;
    }
    return await this.batchClosePermanent(date);
  },

  /** 永久闭馆：所选日期全部场馆全部场次 */
  async batchClosePermanent(date) {
    const ok = await this.confirmModal(
      '批量永久闭馆',
      '确认将 ' + date + ' 全部场次设置为永久闭馆？该操作不会自动恢复，后续如需开放请点「一键全部恢复」'
    );
    if (!ok) return;

    this.setData({ batching: true });
    wx.showLoading({ title: '处理中...', mask: true });
    try {
      const res = await request.call('venue/batch_close', { date: date }, { silent: true });
      wx.hideLoading();
      this.setData({ batching: false, showBatch: false });

      const parts = [date + ' 共 ' + res.closed + ' 个场地已闭馆'];
      if (res.skipped) parts.push(res.skipped + ' 个已闭馆自动跳过');
      if (res.cancelled) parts.push('同步取消 ' + res.cancelled + ' 条预约');

      wx.showModal({
        title: '批量闭馆完成',
        content: parts.join('，'),
        showCancel: false,
      });
      this.load();
    } catch (err) {
      wx.hideLoading();
      this.setData({ batching: false });
      wx.showToast({
        title: (err && err.msg) || '批量闭馆失败，请重试',
        icon: 'none',
        duration: 2500,
      });
    }
  },

  /** 时间段闭馆：校验日期区间 → 二次确认 → 提交（区间内每一天全部场馆闭馆） */
  async batchCloseTimed() {
    const startDate = this.data.startDate;
    const endDate = this.data.endDate;
    if (!startDate || !endDate) {
      wx.showToast({ title: '请选择起始日期与结束日期', icon: 'none' });
      return;
    }
    if (endDate < startDate) {
      wx.showToast({ title: '结束日期不能早于起始日期', icon: 'none' });
      return;
    }
    if (endDate < util.today()) {
      wx.showToast({ title: '所选日期区间已结束，请重新选择', icon: 'none' });
      return;
    }

    const ok = await this.confirmModal(
      '批量时间段闭馆',
      '确认将 ' + startDate + ' 至 ' + endDate + ' 期间每一天的全部场馆设为闭馆？区间内场次不可预约，到达结束日期后自动恢复开放'
    );
    if (!ok) return;

    this.setData({ batching: true });
    wx.showLoading({ title: '处理中...', mask: true });
    try {
      const res = await request.call(
        'venue/batch_close_timed',
        { start_date: startDate, end_date: endDate },
        { silent: true }
      );
      wx.hideLoading();
      this.setData({ batching: false, showBatch: false });

      const parts = [startDate + ' 至 ' + endDate + ' 共 ' + res.days + ' 天，' + res.closed + ' 个场地已闭馆'];
      if (res.records) parts.push('写入 ' + res.records + ' 条闭馆记录');
      if (res.skipped) parts.push(res.skipped + ' 个已闭馆自动跳过');
      if (res.cancelled) parts.push('同步取消 ' + res.cancelled + ' 条预约');

      wx.showModal({
        title: '时间段闭馆已生效',
        content: parts.join('，') + '。到达结束日期后自动恢复开放。',
        showCancel: false,
      });
      this.load();
    } catch (err) {
      wx.hideLoading();
      this.setData({ batching: false });
      wx.showToast({
        title: (err && err.msg) || '时间段闭馆失败，请重试',
        icon: 'none',
        duration: 2500,
      });
    }
  },

  /** 一键全部恢复：二次确认后清除全部闭馆记录 */
  async recoverAll() {
    if (this.data.batching || this.data.recovering) return;

    if (this.data.role < 3) {
      wx.showToast({ title: '仅超级管理员可恢复闭馆', icon: 'none' });
      return;
    }

    const ok = await this.confirmModal(
      '一键全部恢复',
      '将解除全部场地的永久闭馆、临时闭馆、排期闭馆与时间段闭馆，场地立即恢复开放；已因闭馆取消的预约不会自动恢复。确认继续？'
    );
    if (!ok) return;

    this.setData({ recovering: true });
    wx.showLoading({ title: '处理中...', mask: true });
    try {
      const res = await request.call('venue/recover_all', {}, { silent: true });
      wx.hideLoading();
      this.setData({ recovering: false, showBatch: false });

      const kinds = [];
      if (res.permanent) kinds.push('永久闭馆 ' + res.permanent + ' 个');
      if (res.temporary) kinds.push('临时闭馆 ' + res.temporary + ' 个');
      if (res.date_closed) kinds.push('排期闭馆 ' + res.date_closed + ' 个');
      if (res.timed) kinds.push('时间段闭馆 ' + res.timed + ' 个');

      wx.showModal({
        title: '已全部恢复',
        content: res.recovered
          ? '共恢复 ' + res.recovered + ' 个场地' + (kinds.length ? '（' + kinds.join('、') + '）' : '') + '，全部场地已恢复开放。'
          : '当前没有任何闭馆记录，无需恢复。',
        showCancel: false,
      });
      this.load();
    } catch (err) {
      wx.hideLoading();
      this.setData({ recovering: false });
      wx.showToast({
        title: (err && err.msg) || '恢复失败，请重试',
        icon: 'none',
        duration: 2500,
      });
    }
  },
});
