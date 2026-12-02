/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * checkin_records 签到记录表（含附属人员）
 * _id = res_id（一条预约只签一次，幂等）
 */
const BaseModel = require('./base_model.js');

class CheckinRecordModel extends BaseModel {}

CheckinRecordModel.CL = 'checkin_records';

CheckinRecordModel.DB_STRUCTURE = {
  _id: 'string',
  res_id: 'string',
  student_openid: 'string',
  student_name: 'string',
  student_no: 'string',
  date: 'string',
  slot_key: 'string',
  venue_key: 'string',
  venue_type: 'string',
  venue_type_name: 'string',
  court_no: 'number',
  companions: 'array',
  admin_openid: 'string',
  admin_name: 'string',
  checkin_source: 'string', // admin_portal：场地管理后台手动签到；scan：扫码确认
  early_checkin: 'boolean', // 早于「开场前 15 分钟」签到（管理员 21:00 特权）
  checkin_time: 'number',
  departed: 'boolean', // 管理员后台手动退场标记
  depart_time: 'number',
  depart_admin_openid: 'string',
  depart_admin_name: 'string',
  depart_source: 'string', // admin_portal
};

module.exports = CheckinRecordModel;
