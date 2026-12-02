/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * time_slots 场次模板表
 */
const BaseModel = require('./base_model.js');

class TimeSlotModel extends BaseModel {}

TimeSlotModel.CL = 'time_slots';

TimeSlotModel.DB_STRUCTURE = {
  _id: 'string',
  slot_key: 'string',
  start_time: 'string',
  end_time: 'string',
  start_min: 'number',
  end_min: 'number',
  day_type: 'string',
  sort: 'number',
};

module.exports = TimeSlotModel;
