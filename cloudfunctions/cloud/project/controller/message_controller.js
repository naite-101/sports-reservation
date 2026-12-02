/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * message 控制器
 */
const BaseController = require('./base_controller.js');
const MessageService = require('../service/message_service.js');

class MessageController extends BaseController {
  async subscribe() {
    return await new MessageService().subscribe(this._openId);
  }
}

module.exports = MessageController;
