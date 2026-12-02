/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * support 控制器：联系客服（查询 / 修改客服 QQ）
 */
const BaseController = require('./base_controller.js');
const SupportService = require('../service/support_service.js');

class SupportController extends BaseController {
  /** 查询客服 QQ（公开配置，匿名可读） */
  async getQQ() {
    return await new SupportService().getQQ();
  }

  /** 修改客服 QQ（仅超管 role>=3，路由层已限制） */
  async setQQ() {
    const input = this.validateData({
      qq: 'must|string|name=客服QQ',
    });
    return await new SupportService().setQQ(this._user, input);
  }
}

module.exports = SupportController;
