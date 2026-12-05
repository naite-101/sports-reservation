/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 全局配置：云环境、角色常量、集合名、场馆/场次常量、默认配置
 * 部署时必须填写 CLOUD_ID（与 miniprogram/config/config.js 保持一致）
 */
module.exports = {
  // TODO: 部署时填写你的云环境 ID
  CLOUD_ID: 'your-env-id',

  // 定时任务 / init 手动调用密钥（仅在云函数内部使用，勿泄露到前端）。
  // 从云函数环境变量 JOB_SECRET 读取，避免明文硬编码进公开仓库（旧值已泄露，务必轮换）。
  // 未配置环境变量时留空，此时 init/run、smoke/run、job/* 的手动调用在 application 中一律被拒（!JOB_SECRET 短路）。
  JOB_SECRET: process.env.JOB_SECRET || '',

  // 角色常量（数值越大权限越高）
  // 说明：老师/主席已合并为「人事管理员」(HR_ADMIN=4)，不再区分 TEACHER/CHAIRMAN。
  ROLE: {
    ANONYMOUS: 0,
    STUDENT: 1,
    ADMIN: 2,
    SUPER_ADMIN: 3,
    HR_ADMIN: 4,
  },
  ROLE_LEVEL: {
    0: '匿名',
    1: '学生',
    2: '普通管理员',
    3: '超级管理员',
    4: '人事管理员',
  },

  // 集合名
  COLLECTION: {
    users: 'users',
    venues: 'venues',
    time_slots: 'time_slots',
    reservations: 'reservations',
    reservation_records: 'reservation_records',
    blacklist: 'blacklist',
    notices: 'notices',
    notice_read: 'notice_read',
    checkin_records: 'checkin_records',
    // 场地管理：管理员后台补录的附属人员（与 checkin_records 1:N，不改变原签到记录结构）
    checkin_companions: 'checkin_companions',
    operation_logs: 'operation_logs',
    configs: 'configs',
    qrcode_tokens: 'qrcode_tokens',
    banners: 'banners',
    // 学生时段锁：_id = `${openid}_${date}_${slot_key}`，用主键天然唯一兜底「同一学生同一时段只约 1 个场地」，
    // 替代需要控制台手动创建的 uniq_student_slot 唯一索引（SDK 无法自动建索引）。
    student_slot_locks: 'student_slot_locks',
    // 防刷限流：主键 `openid_route_窗口` 原子抢占，实现「同一用户同一接口在窗口内仅 1 次」的冷却限流
    anti_abuse: 'anti_abuse',
  },

  // 场馆类型与场地数量
  VENUE_TYPES: {
    badminton: { name: '羽毛球场', count: 6, icon: '🏸' },
    pingpong: { name: '乒乓球场', count: 6, icon: '🏓' },
    gym: { name: '健身房', count: 20, icon: '🏋️' },
  },

  // 默认开放时间（前一天 21:30 开放次日）
  DEFAULT_OPEN_TIME: { hour: 21, minute: 30 },

  // 提前展示次日场次的分钟数（相对开放时刻）。
  // 90 分钟 → 21:30 开放，则 20:00 起页面就切到次日，学生可提前查看场次与空闲场地；
  // 但 21:30 之前只可看、不可提交，提交仍按 DEFAULT_OPEN_TIME 校验。
  DISPLAY_ADVANCE_MIN: 90,

  // 自动拉黑天数（爽约固定 10 天）
  AUTO_BLACK_DAYS: 10,

  // 毫秒常量（L-7：魔法数字集中，替代散落的 86400000）
  DAY_MS: 24 * 60 * 60 * 1000,

  // 取消预约截止：场次开始前 N 分钟内不可取消（需求 3②）
  CANCEL_BEFORE_MIN: 30,

  // 二维码 token 有效期（毫秒，20 秒）
  QR_TOKEN_EXPIRE: 20000,

  // 签到窗口：场次开始前 N 分钟
  CHECKIN_BEFORE_MIN: 15,

  // 管理员后台提前签到：场次「前一晚」该时刻（21:30）后即可签到，仅限场地管理后台手动签到
  ADMIN_CHECKIN_PREV_MIN: 21 * 60 + 30,

  // 通用写接口限流：route -> 冷却窗口（毫秒）。同一 openid 同一接口在窗口内仅允许 1 次请求。
  // 用 anti_abuse 集合主键原子抢占实现，避免内存方案在多实例下失效。
  // 这是「无感人机验证」的替代：微信登录保证 openid 唯一，窗口冷却即可有效防脚本高频刷，
  // 对真人完全无感（真人不至于 3 秒内连点两次预约）。以 reservation/create 3000ms 为例，
  // 等价于「同一人每分钟最多 20 次预约尝试」，已构成频率上限。
  // 注意：仅覆盖「学生侧易被脚本刷」的接口；管理员签到等幂等接口不在此列。
  RATE_LIMIT: {
    'reservation/create': 3000,
    'reservation/cancel': 3000,
    'qrcode/generate': 2000,
    'passport/save_profile': 5000,
  },

  // 初始化超管账号 openid（部署时填写该管理员微信 openid；为空则跳过）
  INIT_ADMIN_OPENID: '',

  // 订阅消息模板 ID（P1，可留空，结构如 { book_success: '', remind: '' }）
  SUBSCRIBE_TPL: {},

  /**
   * 开放时间容错：云开发控制台手工编辑时，value 有可能被存成 JSON 字符串
   * （如 "{\"hour\":21,\"minute\":30}"）。此时直接读 .hour 会得到 undefined，
   * openMin 被算成 0，等于「任何时间都能约次日」。这里统一解析成对象。
   */
  normalizeOpenTime(value) {
    const fallback = { hour: 21, minute: 30 };
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (e) {
        // 解析失败：退回默认开放时间
      }
      return fallback;
    }
    return value && typeof value === 'object' ? value : fallback;
  },
};
