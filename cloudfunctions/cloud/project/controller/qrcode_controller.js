/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * qrcode 控制器
 */
const BaseController = require('./base_controller.js');
const QrcodeService = require('../service/qrcode_service.js');

class QrcodeController extends BaseController {
  async generate() {
    return await new QrcodeService().generate(this._openId, this._user);
  }

  async validBooking() {
    return await new QrcodeService().validBooking(this._openId);
  }
}

module.exports = QrcodeController;
