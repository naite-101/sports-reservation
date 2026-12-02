/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 联系客服：展示客服 QQ（长按可复制）；超管/人事可在本页修改，保存后全局生效
 */
const request = require('../../utils/request.js');

Page({
  data: {
    role: 0,
    qq: '',
    editQQ: '',
    loaded: false,
    saving: false,
  },

  onShow() {
    this.init();
  },

  async init() {
    try {
      const login = await request.call('passport/login', {}, { silent: true });
      this.setData({ role: Number(login && login.role) || 0 });
    } catch (e) {
      // 网络异常时按普通用户展示，不影响查看客服 QQ
    }
    this.loadQQ();
  },

  async loadQQ() {
    try {
      const res = await request.call('support/customer_qq', {}, { silent: true });
      const qq = (res && res.qq) || '';
      this.setData({ qq: qq, editQQ: qq, loaded: true });
    } catch (e) {
      this.setData({ loaded: true });
    }
  },

  onQQInput(e) {
    this.setData({ editQQ: e.detail.value });
  },

  copyQQ() {
    if (!this.data.qq) return;
    wx.setClipboardData({ data: this.data.qq });
  },

  async saveQQ() {
    if (this.data.saving) return;
    const qq = String(this.data.editQQ || '').trim();
    if (!/^[1-9]\d{4,11}$/.test(qq)) {
      wx.showToast({ title: '请输入 5~12 位数字 QQ 号', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    try {
      const res = await request.call('support/customer_qq_set', { qq: qq }, { silent: true });
      this.setData({ qq: res.qq, editQQ: res.qq, saving: false });
      wx.showToast({ title: '已保存并生效', icon: 'success' });
    } catch (e) {
      this.setData({ saving: false });
      wx.showToast({ title: (e && e.msg) || '保存失败，请重试', icon: 'none', duration: 2500 });
    }
  },
});
