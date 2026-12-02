/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 公告弹窗组件
 */
Component({
  properties: {
    show: {
      type: Boolean,
      value: false,
    },
    notice: {
      type: Object,
      value: null,
    },
  },
  methods: {
    onClose() {
      this.triggerEvent('close');
    },
    onDetail() {
      const id = this.data.notice && this.data.notice._id;
      if (id) {
        wx.navigateTo({ url: '/pages/notice/notice?id=' + id });
      }
      this.triggerEvent('close');
    },
  },
});
