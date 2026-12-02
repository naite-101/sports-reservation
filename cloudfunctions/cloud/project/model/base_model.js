/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 业务模型基类
 */
const Model = require('../../framework/database/model.js');

class BaseModel extends Model {}

BaseModel.CL = 'no-collection';

module.exports = BaseModel;
