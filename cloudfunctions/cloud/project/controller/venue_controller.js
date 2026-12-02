/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * venue 控制器：场馆/场次/闭馆
 */
const BaseController = require('./base_controller.js');
const VenueService = require('../service/venue_service.js');

class VenueController extends BaseController {
  async list() {
    return await new VenueService().list();
  }

  async slotList() {
    return await new VenueService().slotList();
  }

  async close() {
    const input = this.validateData({
      venue_key: 'must|string|name=场地',
      closed: 'must|bool|name=是否闭馆',
      closed_until: 'int|default=0',
    });
    return await new VenueService().close(this._user, input);
  }

  async closeList() {
    return await new VenueService().closeList();
  }

  /** 一键批量永久闭馆（目标日期全部场地全部场次） */
  async batchCloseDate() {
    const input = this.validateData({
      date: 'must|string|name=目标日期',
    });
    return await new VenueService().batchCloseDate(this._user, input);
  }

  /** 一键定时闭馆（日期区间内每一天全部场馆全部场次闭馆，到期自动解除） */
  async batchCloseTimed() {
    const input = this.validateData({
      start_date: 'must|string|name=起始日期',
      end_date: 'must|string|name=结束日期',
    });
    return await new VenueService().batchCloseTimed(this._user, input);
  }

  /** 一键恢复所有闭馆（永久 / 临时 / 排期 / 定时时段全部清除） */
  async recoverAll() {
    return await new VenueService().recoverAll(this._user);
  }
}

module.exports = VenueController;
