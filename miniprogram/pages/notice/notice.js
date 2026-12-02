/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
const request = require('../../utils/request.js');
const util = require('../../utils/util.js');
const noticeRead = require('../../utils/notice_read.js');

Page({
  data: {
    list: [],
    detail: null,
    page: 1,
    hasMore: true,
  },

  onLoad(options) {
    if (options && options.id) {
      this.loadDetail(options.id);
    } else {
      this.loadList();
    }
  },

  async loadList() {
    try {
      const data = await request.call('notice/list', { page: this.data.page, size: 20 }, { silent: true });
      // 合并本会话已读：服务端偶发延迟/失败时，也不会把刚读过的公告打回「未读」
      const list = noticeRead.merge(
        (data.list || []).map((n) =>
          Object.assign({}, n, { timeText: util.timestamp2Time(n.publish_time, 'Y-M-D h:m') })
        )
      );
      this.setData({
        list: this.data.page === 1 ? list : this.data.list.concat(list),
        hasMore: this.data.page < data.count,
      });
    } catch (e) {
      this.setData({ list: [] });
    }
  },

  async loadDetail(id) {
    try {
      const detail = await request.call('notice/detail', { id: id }, { silent: true });
      this.setData({
        detail: Object.assign({}, detail, { timeText: util.timestamp2Time(detail.publish_time, 'Y-M-D h:m') }),
      });
      wx.setNavigationBarTitle({ title: detail.title || '公告详情' });
      // 详情已展示即视为已读：本地先记（首页/列表立刻同步），云端 notice/read 负责落库。
      // 先记再请求，避免用户秒返回时首页还没收到已读事件、又显示「未读」。
      noticeRead.markRead(id);
      this.setData({ list: noticeRead.merge(this.data.list) });
      request.call('notice/read', { notice_id: id }, { silent: true }).catch(() => {});
    } catch (e) {
      // ignore
    }
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.detail) return;
    this.setData({ page: this.data.page + 1 });
    this.loadList();
  },

  onTapNotice(e) {
    const id = e.currentTarget.dataset.id;
    this.loadDetail(id);
  },

  onBack() {
    this.setData({ detail: null });
    wx.setNavigationBarTitle({ title: '公告' });
    // 从首页直达详情时未加载过列表，返回时补拉，避免空列表
    if (!this.data.list.length) this.loadList();
  },
});
