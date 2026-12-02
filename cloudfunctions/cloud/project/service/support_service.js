/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * support 业务逻辑：联系客服（全局单条配置：客服 QQ）
 *
 * 增量说明：本文件为新增文件，复用现有 configs 集合（_id = key，单条记录），
 * 不改动 config_service 的既有配置项与逻辑。
 */
const BaseService = require('./base_service.js');
const ConfigModel = require('../model/config_model.js');
const OperationLogModel = require('../model/operation_log_model.js');
const timeUtil = require('../../framework/utils/time_util.js');
const appCode = require('../../framework/core/app_code.js');

const KEY = 'customer_qq';
// QQ 号：5~12 位数字，首位不为 0
const QQ_RE = /^[1-9]\d{4,11}$/;

class SupportService extends BaseService {
  /** 读取客服 QQ（全局单条配置；未设置返回空字符串） */
  async getQQ() {
    const cfg = await ConfigModel.getOne(KEY);
    let qq = '';
    if (cfg && cfg.value !== undefined && cfg.value !== null) {
      // 兼容两种存法：{ qq: '123' } 或直接字符串
      qq = typeof cfg.value === 'string' ? cfg.value : String(cfg.value.qq || '');
    }
    return {
      qq: qq.trim(),
      update_time: cfg ? cfg.update_time || 0 : 0,
    };
  }

  /** 保存客服 QQ（超管/人事，覆盖式写入，全局只有一条） */
  async setQQ(operator, { qq }) {
    const value = String(qq || '').trim();
    if (!QQ_RE.test(value)) {
      this.AppError('请输入 5~12 位数字 QQ 号', appCode.DATA);
    }

    const now = timeUtil.now();
    await ConfigModel.insertOrUpdate(KEY, {
      key: KEY,
      value: { qq: value },
      update_time: now,
    });

    await OperationLogModel.insert({
      module: 'config',
      action: 'set_config',
      operator_openid: operator._id,
      operator_name: operator.name || '',
      operator_role: operator.role,
      target_desc: KEY,
      detail: { qq: value },
      create_time: now,
    });

    return { qq: value, update_time: now };
  }
}

module.exports = SupportService;
