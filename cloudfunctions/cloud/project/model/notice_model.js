/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * notices 公告表
 */
const BaseModel = require('./base_model.js');

class NoticeModel extends BaseModel {}

NoticeModel.CL = 'notices';

NoticeModel.DB_STRUCTURE = {
  _id: 'string',
  title: 'string',
  content: 'string',
  status: 'string',
  author_openid: 'string',
  author_name: 'string',
  publish_time: 'number',
  update_time: 'number',
};

NoticeModel.STATUS = { PUBLISHED: 'published', DELETED: 'deleted' };

module.exports = NoticeModel;
