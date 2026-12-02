/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * venues 场地表
 */
const BaseModel = require('./base_model.js');

class VenueModel extends BaseModel {}

VenueModel.CL = 'venues';

VenueModel.DB_STRUCTURE = {
  _id: 'string',
  venue_key: 'string',
  venue_type: 'string',
  venue_type_name: 'string',
  court_no: 'number',
  closed: 'bool',
  closed_until: 'number',
  closed_dates: 'array', // 日期维度永久闭馆：['2026-11-14']，仅锁定列出的日期
  // 定时时段闭馆：仅锁定某一天的某个时间段，到期由定时任务自动解除
  // [{ date:'2026-11-16', start_min:780, end_min:900, end_time:1763... , create_time:... }]
  closed_ranges: 'array',
  update_time: 'number',
};

module.exports = VenueModel;
