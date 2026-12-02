/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 路由表：route -> { controller, action, role }
 * role 为最小所需角色等级（数值越大权限越高）。
 * job/* 不走鉴权（由定时触发器或 JOB_SECRET 触发）；init/run 在 application 中特判。
 */
module.exports = {
  // ---------- passport（登录/信息） ----------
  'passport/login': { controller: 'passport_controller', action: 'login', role: 0 },
  'passport/save_profile': { controller: 'passport_controller', action: 'saveProfile', role: 1 },

  // ---------- 学生预约 / 场馆 / 场次 ----------
  'venue/list': { controller: 'venue_controller', action: 'list', role: 1 },
  'slot/list': { controller: 'venue_controller', action: 'slotList', role: 1 },
  'reservation/status': { controller: 'reservation_controller', action: 'status', role: 1 },
  'reservation/create': { controller: 'reservation_controller', action: 'create', role: 1 },
  'reservation/cancel': { controller: 'reservation_controller', action: 'cancel', role: 1 },

  // ---------- 我的 / 记录 / 二维码 ----------
  'my/reservations': { controller: 'my_controller', action: 'reservations', role: 1 },
  'my/records': { controller: 'my_controller', action: 'records', role: 1 },
  'my/profile': { controller: 'my_controller', action: 'profile', role: 1 },
  'my/stats': { controller: 'my_controller', action: 'stats', role: 1 },
  'qrcode/generate': { controller: 'qrcode_controller', action: 'generate', role: 1 },
  'qrcode/valid_booking': { controller: 'qrcode_controller', action: 'validBooking', role: 1 },

  // ---------- 公告（匿名可看） ----------
  'notice/latest': { controller: 'notice_controller', action: 'latest', role: 0 },
  'notice/list': { controller: 'notice_controller', action: 'list', role: 0 },
  'notice/detail': { controller: 'notice_controller', action: 'detail', role: 0 },
  'notice/read': { controller: 'notice_controller', action: 'read', role: 1 },

  // ---------- 首页轮播 banner（匿名可看，超管可管理） ----------
  'banner/list': { controller: 'banner_controller', action: 'list', role: 0 },
  'banner/add': { controller: 'banner_controller', action: 'add', role: 3 },
  'banner/delete': { controller: 'banner_controller', action: 'remove', role: 3 },
  'banner/sort': { controller: 'banner_controller', action: 'sort', role: 3 },

  // ---------- 公告管理（架构路由表未列，T04 要求，补充为 admin/notice_*） ----------
  'admin/notice_list': { controller: 'notice_controller', action: 'adminList', role: 2 },
  'admin/notice_add': { controller: 'notice_controller', action: 'add', role: 2 },
  'admin/notice_edit': { controller: 'notice_controller', action: 'edit', role: 2 },
  'admin/notice_delete': { controller: 'notice_controller', action: 'remove', role: 2 },

  // ---------- admin 签到 / 签到记录 ----------
  'admin/scan': { controller: 'admin_controller', action: 'scan', role: 2 },
  'admin/checkin': { controller: 'admin_controller', action: 'checkin', role: 2 },
  'admin/checkin_records': { controller: 'admin_controller', action: 'checkinRecords', role: 2 },

  // ---------- 场地管理（我的 → 管理后台 → 场地管理；所有管理员 role>=2 默认可用） ----------
  // 后台签到 / 签到人员信息 / 附属人员补录 / 签到现场拉黑，均为新增路由，原有 admin/* 与 blacklist/* 不变。
  'venue_manage/checkin_list': { controller: 'venue_manage_controller', action: 'checkinList', role: 2 },
  'venue_manage/court_board': { controller: 'venue_manage_controller', action: 'courtBoard', role: 2 },
  'venue_manage/reservation_detail': { controller: 'venue_manage_controller', action: 'reservationDetail', role: 2 },
  'venue_manage/pending_list': { controller: 'venue_manage_controller', action: 'pendingList', role: 2 },
  'venue_manage/checkin': { controller: 'venue_manage_controller', action: 'checkin', role: 2 },
  'venue_manage/depart': { controller: 'venue_manage_controller', action: 'depart', role: 2 },
  'venue_manage/companion_scan': { controller: 'venue_manage_controller', action: 'companionScan', role: 2 },
  'venue_manage/companion_remove': { controller: 'venue_manage_controller', action: 'companionRemove', role: 2 },
  'venue_manage/block_user': { controller: 'venue_manage_controller', action: 'blockUser', role: 2 },

  // ---------- 黑名单 ----------
  // 拉黑、解除黑名单：超管(3)与人事管理员(4)均可（人事拥有超管全部权限）；普通管理员无拉黑/解除权。
  'blacklist/list': { controller: 'blacklist_controller', action: 'list', role: 2 },
  'blacklist/add': { controller: 'blacklist_controller', action: 'add', role: 3 },
  'blacklist/release': { controller: 'blacklist_controller', action: 'release', role: 3 },

  // ---------- 场地闭馆 / 系统日志 ----------
  'venue/close': { controller: 'venue_controller', action: 'close', role: 3 },
  'venue/batch_close': { controller: 'venue_controller', action: 'batchCloseDate', role: 3 },
  // 定时时段闭馆 / 一键恢复所有闭馆（与批量永久闭馆同级，仅超管）
  'venue/batch_close_timed': { controller: 'venue_controller', action: 'batchCloseTimed', role: 3 },
  'venue/recover_all': { controller: 'venue_controller', action: 'recoverAll', role: 3 },
  'venue/close_list': { controller: 'venue_controller', action: 'closeList', role: 3 },
  'log/list': { controller: 'log_controller', action: 'list', role: 3 },

  // ---------- 人事（人事管理员专属；任命类接口超管也可进入） ----------
  'hr/admin_list': { controller: 'hr_controller', action: 'adminList', role: 3 },
  'hr/admin_add': { controller: 'hr_controller', action: 'adminAdd', role: 3 },
  'hr/admin_remove': { controller: 'hr_controller', action: 'adminRemove', role: 4 },
  'hr/admin_assign': { controller: 'hr_controller', action: 'adminAssign', role: 3 },
  'hr/student_list': { controller: 'hr_controller', action: 'studentList', role: 3 },
  'hr/student_detail': { controller: 'hr_controller', action: 'studentDetail', role: 3 },
  'hr/student_edit': { controller: 'hr_controller', action: 'studentEdit', role: 3 },

  // ---------- 配置 / 消息 ----------
  'config/get': { controller: 'config_controller', action: 'get', role: 0 },
  'config/set': { controller: 'config_controller', action: 'set', role: 3 },
  'config/activity_pic': { controller: 'config_controller', action: 'activityPic', role: 3 },
  'message/subscribe': { controller: 'message_controller', action: 'subscribe', role: 1 },

  // ---------- 联系客服（全局单条配置：客服 QQ；仅超管/人事可改，role>=3） ----------
  'support/customer_qq': { controller: 'support_controller', action: 'getQQ', role: 0 },
  'support/customer_qq_set': { controller: 'support_controller', action: 'setQQ', role: 3 },

  // ---------- 定时任务（由触发器/密钥触发，不走鉴权） ----------
  'job/expire': { controller: 'job_controller', action: 'expire', role: 0 },
  'job/notify': { controller: 'job_controller', action: 'notify', role: 0 },
  // 场地定时闭馆到期解除（独立触发器 gymreserve-venue-release；expire 内也会兜底跑一次）
  'job/venue_release': { controller: 'job_controller', action: 'venueRelease', role: 0 },

  // ---------- 云端冒烟测试（受 job_secret 保护，application 中特判） ----------
  'smoke/run': { controller: 'smoke_controller', action: 'run', role: 0 },
};
