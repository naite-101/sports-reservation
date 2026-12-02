/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 场地管理 · 预约 / 签到详情
 * 入口：场位看板点击蓝色场位
 * 内容：预约者信息 / 附属人员 / 预约记录 / 底部管理操作
 * 说明：待签到可后台签到；已签到可扫码补录附属人员；两者均可拉黑
 */
const request = require('../../../utils/request.js');

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dateCn(dateStr) {
  const p = String(dateStr || '').split('-').map(Number);
  if (!p[0]) return '';
  const d = new Date(p[0], p[1] - 1, p[2]);
  return p[0] + '年' + p[1] + '月' + p[2] + '日（' + (WEEK_CN[d.getDay()] || '') + '）';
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
    loading: true,
    resId: '',
    item: null,
    companionCount: 0,
    checking: false,
    departing: false,

    // 拉黑弹窗
    showBlock: false,
    blockForm: { duration_days: 7, reason: '现场违规' },
    blocking: false,
  },

  onLoad(options) {
    const id = (options && (options.res_id || options.checkin_id)) || '';
    if (!id) {
      wx.showToast({ title: '缺少预约记录', icon: 'none' });
      wx.navigateBack();
      return;
    }
    this.setData({ resId: id });
    this.init();
  },

  onPullDownRefresh() {
    if (this.data.role < 2) {
      wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => wx.stopPullDownRefresh());
  },

  async init() {
    let role = 0;
    try {
      const login = await request.call('passport/login', {}, { silent: true });
      role = Number(login && login.role) || 0;
    } catch (e) {
      wx.showToast({ title: '登录状态获取失败，请稍后重试', icon: 'none' });
      return;
    }

    if (role < 2) {
      wx.showModal({
        title: '无权限',
        content: '仅管理员可查看预约详情',
        showCancel: false,
        success: () => wx.navigateBack(),
        fail: () => wx.navigateBack(),
      });
      return;
    }

    this.setData({ role: role, ready: true });
    this.load();
  },

  async load() {
    this.setData({ loading: true });
    try {
      const item = await request.call(
        'venue_manage/reservation_detail',
        { res_id: this.data.resId },
        { silent: true }
      );
      this.setData({
        item: Object.assign({}, item, { date_cn: dateCn(item.date) }),
        companionCount: Math.max(0, Number(item.people_count || 1) - 1),
        loading: false,
      });
    } catch (e) {
      this.setData({ loading: false });
      wx.showToast({ title: (e && e.msg) || '加载失败，请重试', icon: 'none' });
    }
  },

  /* ---------------- 后台签到（待签到状态） ---------------- */

  async doCheckin() {
    if (this.data.checking) return;
    const it = this.data.item;
    if (!it || it.checked_in) return;

    const ok = await confirmModal(
      '确认签到',
      '为 ' + (it.main.name || '该用户') + '（' + (it.main.student_no || '无学号') + '）办理「' +
        it.venue_text + ' ' + it.slot_text + '」签到？'
    );
    if (!ok) return;

    this.setData({ checking: true });
    wx.showLoading({ title: '签到中...', mask: true });
    try {
      await request.call(
        'venue_manage/checkin',
        { res_id: this.data.resId, slot_key: it.slot_key },
        { silent: true }
      );
      wx.hideLoading();
      wx.showToast({ title: '签到成功', icon: 'success' });
      this.setData({ checking: false });
      this.load();
    } catch (e) {
      wx.hideLoading();
      this.setData({ checking: false });
      wx.showToast({ title: (e && e.msg) || '签到失败，请重试', icon: 'none', duration: 2500 });
    }
  },

  /* ---------------- 后台退场 ---------------- */

  /** 管理员后台退场：二次确认后标记已签到人员离场 */
  async openDepart() {
    const it = this.data.item;
    if (!it || !it.checked_in || it.departed || this.data.departing) return;

    const ok = await confirmModal(
      '确认退场',
      '确认「' + (it.main.name || '该用户') + '」已离场？退场后该签到记录将标记为已退场。'
    );
    if (!ok) return;

    this.setData({ departing: true });
    wx.showLoading({ title: '处理中...', mask: true });
    try {
      const r = await request.call(
        'venue_manage/depart',
        { checkin_id: it.checkin_id || this.data.resId },
        { silent: true }
      );
      wx.hideLoading();
      wx.showToast({ title: r && r.already ? '该人员已退场' : '已办理退场', icon: 'success' });
      this.setData({ departing: false });
      this.load();
    } catch (e) {
      wx.hideLoading();
      this.setData({ departing: false });
      wx.showToast({ title: (e && e.msg) || '退场失败，请重试', icon: 'none', duration: 2500 });
    }
  },

  /* ---------------- 附属人员扫码补录 ---------------- */

  scanCompanion() {
    if (this.scanning || !this.data.item) return;
    wx.scanCode({
      onlyFromCamera: true,
      success: (res) => {
        const token = res.result || '';
        if (!token) {
          wx.showToast({ title: '二维码内容为空', icon: 'none' });
          return;
        }
        this.doCompanionScan(token);
      },
      fail: () => {},
    });
  },

  async doCompanionScan(token) {
    this.scanning = true;
    wx.showLoading({ title: '补录中...', mask: true });
    try {
      const data = await request.call(
        'venue_manage/companion_scan',
        { checkin_id: this.data.resId, token: token },
        { silent: true }
      );
      wx.hideLoading();
      const who =
        (data && data.name ? data.name : '该同学') +
        (data && data.student_no ? '（' + data.student_no + '）' : '');
      wx.showModal({
        title: '补录成功',
        content: who + ' 已加入该签到记录',
        showCancel: false,
        success: () => this.load(),
      });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: (e && e.msg) || '补录失败，请重试', icon: 'none', duration: 2500 });
    } finally {
      this.scanning = false;
    }
  },

  async removeCompanion(e) {
    const ds = e.currentTarget.dataset;
    const ok = await confirmModal('删除补录', '确定删除后台补录的「' + (ds.name || '') + '」吗？');
    if (!ok) return;
    try {
      await request.call('venue_manage/companion_remove', { companion_id: ds.id }, { silent: true });
      wx.showToast({ title: '已删除', icon: 'success' });
      this.load();
    } catch (err) {
      wx.showToast({ title: (err && err.msg) || '删除失败', icon: 'none' });
    }
  },

  /* ---------------- 拉黑 ---------------- */

  openBlock() {
    if (!this.data.item || !this.data.item.main || this.data.item.main.is_blacklisted) return;
    this.setData({
      showBlock: true,
      blockForm: { duration_days: 7, reason: '现场违规' },
    });
  },

  closeBlock() {
    this.setData({ showBlock: false });
  },

  onBlockInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['blockForm.' + field]: e.detail.value });
  },

  pickDays(e) {
    this.setData({ 'blockForm.duration_days': Number(e.currentTarget.dataset.days) });
  },

  async submitBlock() {
    if (this.data.blocking) return;
    const days = Number(this.data.blockForm.duration_days);
    if (!(days > 0)) {
      wx.showToast({ title: '拉黑天数需大于 0', icon: 'none' });
      return;
    }

    this.setData({ blocking: true });
    try {
      await request.call(
        'venue_manage/block_user',
        {
          res_id: this.data.resId,
          duration_days: days,
          reason: String(this.data.blockForm.reason || '').trim(),
        },
        { silent: true }
      );
      this.setData({ showBlock: false, blocking: false });
      wx.showToast({ title: '已拉黑', icon: 'success' });
      this.load();
    } catch (e) {
      this.setData({ blocking: false });
      wx.showToast({ title: (e && e.msg) || '拉黑失败，请重试', icon: 'none', duration: 2500 });
    }
  },

  /** 阻止弹层内部点击冒泡到遮罩 */
  noop() {},
});
