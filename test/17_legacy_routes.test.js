/**
 * 17_legacy_routes：存量功能全路由回归
 *
 * 目的：本轮增量开发（场地管理后台 / 联系客服 / 批量闭馆 / 三天窗口）不能碰坏原有业务。
 * 本文件从 application 入口逐条调用 01~15 未直接覆盖的存量路由，断言返回码与落库结果：
 *   登录 / 完善资料、场馆与场次、我的预约与记录、我的信息与统计、二维码有效预约、
 *   公告查看与管理、轮播图、黑名单、日志、人事、配置、订阅消息、定时任务、签到记录。
 */
const path = require('path');
const { test, assert, assertEqual } = require('./_lib.js');
const mock = require('./_mock_cloud.js');

const ROOT = path.resolve(__dirname, '..');
const CF = path.join(ROOT, 'cloudfunctions', 'cloud');

const config = require(path.join(CF, 'config/config.js'));
const timeUtil = require(path.join(CF, 'framework/utils/time_util.js'));
const appCode = require(path.join(CF, 'framework/core/app_code.js'));
const initData = require(path.join(CF, 'project/init/init_data.js'));
const application = require(path.join(CF, 'framework/core/application.js'));

/* ---------------- 时钟控制 ---------------- */
const REAL_NOW = Date.now;
function setNow(dateStr, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const ts = timeUtil.dateMinuteToTimestamp(dateStr, h * 60 + m);
  Date.now = () => ts;
}
function restoreNow() {
  Date.now = REAL_NOW;
}

const TODAY = timeUtil.formatDate(REAL_NOW());
const TOMORROW = timeUtil.addDays(TODAY, 1);

/* ---------------- 数据准备 ---------------- */
function seedBase() {
  mock.reset();
  mock.setOpenId('');
  for (const s of initData.TIME_SLOTS) {
    mock.seed(config.COLLECTION.time_slots, Object.assign({ _id: s.slot_key }, s));
  }
  for (const type of Object.keys(config.VENUE_TYPES)) {
    const info = config.VENUE_TYPES[type];
    for (let i = 1; i <= info.count; i++) {
      const key = type + '#' + i;
      mock.seed(config.COLLECTION.venues, {
        _id: key,
        venue_key: key,
        venue_type: type,
        venue_type_name: info.name,
        court_no: i,
        closed: false,
        closed_until: 0,
        closed_dates: [],
        update_time: 0,
      });
    }
  }
  const user = (id, role, extra) =>
    mock.seed(
      config.COLLECTION.users,
      Object.assign(
        {
          _id: id,
          openid: id,
          role: role,
          name: id,
          student_no: 'S' + id,
          phone: '13800000000',
          college: '2024级1班',
          info_completed: true,
          status: 1,
          black_until: 0,
          create_time: 1000,
          update_time: 1000,
        },
        extra || {}
      )
    );
  user('stu_1', 1);
  user('stu_2', 1, { info_completed: false, name: '', student_no: '', phone: '', college: '' });
  user('adm_2', 2);
  user('adm_3', 3);
  user('hr_4', 4);
}

async function call(route, data, openid) {
  mock.setOpenId(openid || '');
  return await application.app(Object.assign({ route }, data || {}), {});
}

function reservation(id, openid, status, date, slotKey, extra) {
  mock.seed(
    config.COLLECTION.reservations,
    Object.assign(
      {
        _id: id,
        res_id: id,
        student_openid: openid,
        student_name: openid,
        date: date,
        slot_key: slotKey,
        venue_key: 'badminton#1',
        venue_type: 'badminton',
        venue_type_name: '羽毛球场',
        court_no: 1,
        status: status,
        notified: 0,
        create_time: 1000,
        update_time: 1000,
      },
      extra || {}
    )
  );
  mock.seed(
    config.COLLECTION.reservation_records,
    Object.assign(
      {
        _id: id,
        res_id: id,
        student_openid: openid,
        student_name: openid,
        date: date,
        slot_key: slotKey,
        venue_key: 'badminton#1',
        venue_type: 'badminton',
        venue_type_name: '羽毛球场',
        court_no: 1,
        status: status,
        cancel_time: 0,
        cancel_reason: '',
        notified: 0,
        create_time: 1000,
        update_time: 1000,
      },
      extra || {}
    )
  );
}

/* ================= 一、登录与个人信息 ================= */
test('存量：passport/login 首次登录自动注册为学生(role=1)', async () => {
  seedBase();
  const r = await call('passport/login', {}, 'new_user');
  assertEqual(r.code, 200, '登录应成功');
  assertEqual(r.data.role, 1, '新用户应为学生');
  assertEqual(r.data.info_completed, false, '新用户资料未完善');
  const users = mock.dump(config.COLLECTION.users).filter((u) => u._id === 'new_user');
  assertEqual(users.length, 1, '应自动创建用户记录');
});

test('存量：passport/login 已禁用账号(status=0)返回匿名角色 0', async () => {
  seedBase();
  mock.seed(config.COLLECTION.users, {
    _id: 'off_1', openid: 'off_1', role: 2, name: '停用', status: 0,
    info_completed: true, black_until: 0, create_time: 0, update_time: 0,
  });
  const r = await call('passport/login', {}, 'off_1');
  assertEqual(r.code, 200, '登录应成功');
  assertEqual(r.data.role, 0, '停用账号有效角色应为 0（等同匿名）');
});

test('存量：passport/save_profile 首次可填，已填过则锁定(4003)，超管不受限', async () => {
  seedBase();
  const ok = await call(
    'passport/save_profile',
    { name: '张三', student_no: '2024001', phone: '13800138000', college: '2024级1班' },
    'stu_2'
  );
  assertEqual(ok.code, 200, '首次填写应成功');
  const u = mock.dump(config.COLLECTION.users).find((x) => x._id === 'stu_2');
  assertEqual(u.info_completed, true, '应标记为已完善');

  const locked = await call(
    'passport/save_profile',
    { name: '张三', student_no: '2024001', phone: '13800138000', college: '2024级1班' },
    'adm_2'
  );
  assertEqual(locked.code, appCode.NO_RIGHT, '普通管理员资料已完善后不可再改');

  const admin = await call(
    'passport/save_profile',
    { name: '超管改名', student_no: 'adm_3', phone: '13900139000', college: '2023级2班' },
    'adm_3'
  );
  assertEqual(admin.code, 200, '超管应可修改本人信息');
});

test('存量：passport/save_profile 手机号格式校验（1301）', async () => {
  seedBase();
  const r = await call(
    'passport/save_profile',
    { name: '张三', student_no: '2024001', phone: '123', college: '2024级1班' },
    'stu_2'
  );
  assertEqual(r.code, appCode.DATA, '手机号非法应返回参数错误');
});

/* ================= 二、场馆与场次 ================= */
test('存量：venue/list 返回三馆共 32 个场地，闭馆状态正确', async () => {
  seedBase();
  mock.seed(config.COLLECTION.venues, {
    _id: 'gym#1', venue_key: 'gym#1', venue_type: 'gym', venue_type_name: '健身房',
    court_no: 1, closed: true, closed_until: 0, closed_dates: [], update_time: 0,
  });
  const r = await call('venue/list', {}, 'stu_1');
  assertEqual(r.code, 200, '场馆列表应成功');
  const counts = r.data.map((g) => g.count);
  assertEqual(counts, [6, 6, 20], '三馆场地数量应为 6/6/20');
  const gym = r.data.find((g) => g.venue_type === 'gym');
  assertEqual(gym.courts[0].closed, true, '手动闭馆场地应标记为 closed');
});

test('存量：slot/list 以 21:30 为界，之前看今天、之后看明天', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    const before = await call('slot/list', {}, 'stu_1');
    assertEqual(before.code, 200, '场次列表应成功');
    assertEqual(before.data.is_today, true, '21:30 前应可约当天');
    assertEqual(before.data.date, TODAY, '21:30 前目标日期为今天');
    assertEqual(before.data.date_type, 'today', 'date_type 应为 today');
    assert(before.data.slots.length > 0, '应返回可约场次');

    setNow(TODAY, '21:30');
    const after = await call('slot/list', {}, 'stu_1');
    assertEqual(after.data.is_today, false, '21:30 后应可约次日');
    assertEqual(after.data.date, TOMORROW, '21:30 后目标日期为明天');
    // 次日可能是工作日也可能是周末，场次数按当日 day_type 计算（周末 6 场 / 工作日 2 场）
    const dayType = timeUtil.isWeekend(TOMORROW) ? 'weekend' : 'weekday';
    const expectedSlots = initData.TIME_SLOTS.filter(
      (s) => s.day_type === 'all' || s.day_type === dayType
    ).length;
    assertEqual(after.data.slots.length, expectedSlots, '次日应返回该日类型对应的全部场次');
  } finally {
    restoreNow();
  }
});

/* ================= 三、我的预约 / 记录 / 信息 / 统计 ================= */
test('存量：my/reservations 实时标注过期与可取消', async () => {
  seedBase();
  reservation('r_past', 'stu_1', 'pending', TODAY, '1300_1410');
  reservation('r_future', 'stu_1', 'pending', TODAY, '1940_2050');
  reservation('r_done', 'stu_1', 'cancelled', TODAY, '1420_1530');
  try {
    setNow(TODAY, '17:05');
    const r = await call('my/reservations', {}, 'stu_1');
    assertEqual(r.code, 200, '我的预约应成功');
    const past = r.data.find((x) => x._id === 'r_past');
    const future = r.data.find((x) => x._id === 'r_future');
    assertEqual(past.status, 'expired', '已结束未签到应实时标注为 expired');
    assertEqual(past.cancelable, false, '已结束不可取消');
    assertEqual(future.status, 'pending', '未开始保持 pending');
    assertEqual(future.cancelable, true, '未开始且在取消截止前可取消');
  } finally {
    restoreNow();
  }
});

test('存量：my/records 只返回近 7 天预约与签到', async () => {
  seedBase();
  reservation('r_today', 'stu_1', 'checked_in', TODAY, '1300_1410');
  reservation('r_old', 'stu_1', 'checked_in', timeUtil.addDays(TODAY, -10), '1300_1410');
  mock.seed(config.COLLECTION.checkin_records, {
    _id: 'r_today', res_id: 'r_today', student_openid: 'stu_1', student_name: 'stu_1',
    date: TODAY, slot_key: '1300_1410', venue_key: 'badminton#1', venue_type: 'badminton',
    venue_type_name: '羽毛球场', court_no: 1, checkin_time: timeUtil.now(), departed: false,
  });
  const r = await call('my/records', {}, 'stu_1');
  assertEqual(r.code, 200, '我的记录应成功');
  assertEqual(r.data.records.length, 1, '10 天前的记录应被过滤');
  assertEqual(r.data.records[0]._id, 'r_today', '应只保留今天的记录');
  assertEqual(r.data.checkins.length, 1, '签到记录应同时返回');
});

test('存量：my/profile 正常返回资料，无用户记录的用户被鉴权拦截', async () => {
  seedBase();
  const ok = await call('my/profile', {}, 'adm_2');
  assertEqual(ok.code, 200, '个人资料应成功');
  assertEqual(ok.data.role, 2, '角色应为普通管理员');
  assertEqual(ok.data.role_name, '普通管理员', '角色名应正确');

  // 未注册 openid 在路由鉴权阶段即被拦截（role=0 < 路由要求 1），不会进入控制器
  const no = await call('my/profile', {}, 'ghost');
  assertEqual(no.code, appCode.NO_RIGHT, '无用户记录应被鉴权拦截');
});

test('存量：my/stats 统计口径（排除已取消，爽约含已结束未签到）', async () => {
  seedBase();
  reservation('s1', 'stu_1', 'expired', TODAY, '1300_1410');
  reservation('s2', 'stu_1', 'checked_in', TODAY, '1420_1530');
  reservation('s3', 'stu_1', 'pending', TODAY, '1300_1410');
  reservation('s4', 'stu_1', 'cancelled', TODAY, '1540_1650');
  reservation('s5', 'stu_1', 'pending', TODAY, '1940_2050');
  try {
    setNow(TODAY, '17:05');
    const r = await call('my/stats', {}, 'stu_1');
    assertEqual(r.code, 200, '统计应成功');
    assertEqual(r.data.total_count, 4, '已取消不计入总次数');
    assertEqual(r.data.no_show_count, 2, '爽约 = 已 expired + 已结束仍 pending');
  } finally {
    restoreNow();
  }
});

/* ================= 四、二维码有效预约 ================= */
test('存量：qrcode/valid_booking 窗口内返回有效预约，窗口外返回空', async () => {
  seedBase();
  reservation('q1', 'stu_1', 'pending', TODAY, '1700_1810');
  try {
    setNow(TODAY, '17:05');
    const inWin = await call('qrcode/valid_booking', {}, 'stu_1');
    assertEqual(inWin.code, 200, '查询应成功');
    assertEqual(inWin.data.has_valid, true, '窗口内应有有效预约');
    assertEqual(inWin.data.booking.res_id, 'q1', '应返回对应预约');
    assertEqual(inWin.data.booking.start_time, '17:00', '场次开始时间应正确');

    setNow(TODAY, '10:00');
    const outWin = await call('qrcode/valid_booking', {}, 'stu_1');
    assertEqual(outWin.data.has_valid, false, '未到签到窗口应无有效预约');
  } finally {
    restoreNow();
  }
});

/* ================= 五、公告 ================= */
function seedNotices() {
  mock.seed(config.COLLECTION.notices, {
    _id: 'n1', title: '已发布公告', content: '正文1', status: 'published',
    author_openid: 'adm_2', author_name: '管理员', publish_time: 200, update_time: 200,
  });
  mock.seed(config.COLLECTION.notices, {
    _id: 'n2', title: '已删除公告', content: '正文2', status: 'deleted',
    author_openid: 'adm_2', author_name: '管理员', publish_time: 100, update_time: 100,
  });
}

test('存量：notice/latest 只取最新已发布公告', async () => {
  seedBase();
  seedNotices();
  const r = await call('notice/latest');
  assertEqual(r.code, 200, '应成功');
  assertEqual(r.data._id, 'n1', '应返回最新已发布公告');
});

test('存量：notice/list 分页且附带 is_read；detail 裁剪内部字段', async () => {
  seedBase();
  seedNotices();
  mock.seed(config.COLLECTION.notice_read, { openid: 'stu_1', notice_id: 'n1', read_time: 300 });

  const list = await call('notice/list', { page: 1, size: 10 }, 'stu_1');
  assertEqual(list.code, 200, '列表应成功');
  assertEqual(list.data.list.length, 1, '已删除公告不应出现在列表');
  assertEqual(list.data.list[0].is_read, true, '已读状态应为 true');

  const detail = await call('notice/detail', { id: 'n1' });
  assertEqual(detail.code, 200, '详情应成功');
  assert(detail.data.author_openid === undefined, '详情不应暴露 author_openid');
  assert(detail.data.status === undefined, '详情不应暴露 status');

  const gone = await call('notice/detail', { id: 'n2' });
  assertEqual(gone.code, appCode.LOGIC, '已删除公告应报逻辑错误');
});

test('存量：notice/read 幂等，重复标记不产生重复记录', async () => {
  seedBase();
  seedNotices();
  const r1 = await call('notice/read', { notice_id: 'n1' }, 'stu_1');
  const r2 = await call('notice/read', { notice_id: 'n1' }, 'stu_1');
  assertEqual(r1.code, 200, '首次标记应成功');
  assertEqual(r2.code, 200, '重复标记应静默成功');
  assertEqual(mock.size(config.COLLECTION.notice_read), 1, '只应有一条已读记录');
});

test('存量：admin/notice_* 发布/编辑/删除公告并写日志，学生无权限', async () => {
  seedBase();
  seedNotices();

  const deny = await call('admin/notice_add', { title: '越权', content: 'x' }, 'stu_1');
  assertEqual(deny.code, appCode.NO_RIGHT, '学生不能发布公告');

  const add = await call('admin/notice_add', { title: '新公告', content: '内容' }, 'adm_2');
  assertEqual(add.code, 200, '管理员应可发布公告');

  const all = await call('admin/notice_list', {}, 'adm_2');
  assertEqual(all.code, 200, '管理端列表应成功');
  assertEqual(all.data.length, 3, '管理端应包含已删除公告');

  const edit = await call('admin/notice_edit', { id: 'n1', title: '改名', content: '新内容' }, 'adm_2');
  assertEqual(edit.code, 200, '编辑应成功');
  const n1 = mock.dump(config.COLLECTION.notices).find((n) => n._id === 'n1');
  assertEqual(n1.title, '改名', '标题应已更新');

  const del = await call('admin/notice_delete', { id: 'n1' }, 'adm_2');
  assertEqual(del.code, 200, '删除应成功');
  const n1b = mock.dump(config.COLLECTION.notices).find((n) => n._id === 'n1');
  assertEqual(n1b.status, 'deleted', '删除应为逻辑删除');

  const logs = mock.dump(config.COLLECTION.operation_logs).filter((l) => l.module === 'notice');
  assertEqual(logs.length, 3, '发布/编辑/删除各应写一条日志');
});

/* ================= 六、轮播图 ================= */
test('存量：banner 列表排序、新增 sort 递增、指定顺序重排、删除', async () => {
  seedBase();
  const deny = await call('banner/add', { fileID: 'cloud://a.png' }, 'adm_2');
  assertEqual(deny.code, appCode.NO_RIGHT, '普通管理员不能管理轮播图');

  const a = await call('banner/add', { fileID: 'cloud://a.png' }, 'adm_3');
  const b = await call('banner/add', { fileID: 'cloud://b.png' }, 'adm_3');
  assertEqual(a.code, 200, '新增第一张应成功');
  assertEqual(a.data.sort, 1, '首张 sort 应为 1');
  assertEqual(b.data.sort, 2, '第二张 sort 应递增为 2');

  const sorted = await call('banner/sort', { ids: [b.data._id, a.data._id] }, 'adm_3');
  assertEqual(sorted.code, 200, '重排应成功');

  const list = await call('banner/list');
  assertEqual(list.code, 200, '匿名应可读轮播图');
  assertEqual(
    list.data.map((x) => x.fileID),
    ['cloud://b.png', 'cloud://a.png'],
    '列表应按 sort 升序返回'
  );

  const del = await call('banner/delete', { id: a.data._id }, 'adm_3');
  assertEqual(del.code, 200, '删除应成功');
  assertEqual(mock.size(config.COLLECTION.banners), 1, '删除后应只剩一张');
});

/* ================= 七、黑名单 ================= */
test('存量：blacklist 列表需 role>=2，拉黑/解除需 role>=3 且同步用户状态', async () => {
  seedBase();
  const denyList = await call('blacklist/list', {}, 'stu_1');
  assertEqual(denyList.code, appCode.NO_RIGHT, '学生不能查看黑名单');

  const denyAdd = await call('blacklist/add', { student_no: 'Sstu_1', duration_days: 10 }, 'adm_2');
  assertEqual(denyAdd.code, appCode.NO_RIGHT, '普通管理员不能拉黑用户');

  const add = await call('blacklist/add', { student_no: 'Sstu_1', duration_days: 10, reason: '爽约' }, 'adm_3');
  assertEqual(add.code, 200, '超管应可拉黑');
  const stu = mock.dump(config.COLLECTION.users).find((u) => u._id === 'stu_1');
  assert(stu.black_until > timeUtil.now(), '拉黑后用户 black_until 应生效');

  const list = await call('blacklist/list', {}, 'adm_2');
  assertEqual(list.code, 200, '普通管理员应可查看黑名单');
  assertEqual(list.data.length, 1, '应有 1 条黑名单记录');

  const denyRelease = await call('blacklist/release', { blacklist_id: list.data[0]._id }, 'adm_2');
  assertEqual(denyRelease.code, appCode.NO_RIGHT, '普通管理员不能解除黑名单');

  const release = await call('blacklist/release', { blacklist_id: list.data[0]._id, reason: '申诉通过' }, 'adm_3');
  assertEqual(release.code, 200, '超管应可解除');
  const stu2 = mock.dump(config.COLLECTION.users).find((u) => u._id === 'stu_1');
  assertEqual(stu2.black_until, 0, '解除后 black_until 应归零');
});

/* ================= 八、日志 ================= */
test('存量：log/list 需 role>=3，支持按 module 过滤', async () => {
  seedBase();
  mock.seed(config.COLLECTION.operation_logs, {
    module: 'notice', action: 'add_notice', operator_openid: 'adm_2',
    operator_name: 'adm_2', operator_role: 2, target_desc: 'x', detail: {}, create_time: 200,
  });
  mock.seed(config.COLLECTION.operation_logs, {
    module: 'hr', action: 'assign_admin', operator_openid: 'hr_4',
    operator_name: 'hr_4', operator_role: 4, target_desc: 'y', detail: {}, create_time: 100,
  });

  const deny = await call('log/list', {}, 'adm_2');
  assertEqual(deny.code, appCode.NO_RIGHT, '普通管理员不能看系统日志');

  const all = await call('log/list', {}, 'adm_3');
  assertEqual(all.code, 200, '超管应可查看日志');
  assertEqual(all.data.total, 2, '应返回全部 2 条日志');
  assertEqual(all.data.list[0].module, 'notice', '应按时间倒序');

  const filtered = await call('log/list', { module: 'hr' }, 'adm_3');
  assertEqual(filtered.data.total, 1, '按 module 过滤应生效');
});

/* ================= 九、人事管理 ================= */
test('存量：hr/admin_list 按操作者权限裁剪可见范围', async () => {
  seedBase();
  const deny = await call('hr/admin_list', {}, 'adm_2');
  assertEqual(deny.code, appCode.NO_RIGHT, '普通管理员不能查看管理员列表');

  const superList = await call('hr/admin_list', {}, 'adm_3');
  assertEqual(superList.code, 200, '超管应可查看');
  assert(
    superList.data.every((u) => u.role === 2),
    '超管只能看到普通管理员'
  );

  const hrList = await call('hr/admin_list', {}, 'hr_4');
  assert(hrList.data.length >= 3, '人事管理员应可看到全部管理员');
  assert(hrList.data.some((u) => u.role === 4), '人事列表应包含人事管理员本人');
});

test('存量：hr/admin_add 超管不能任命超管，人事可任命', async () => {
  seedBase();
  const deny = await call('hr/admin_add', { openid: 'stu_1', role: 3 }, 'adm_3');
  assertEqual(deny.code, appCode.NO_RIGHT, '超管不能任命超管');

  const ok = await call('hr/admin_add', { openid: 'stu_1', role: 3 }, 'hr_4');
  assertEqual(ok.code, 200, '人事管理员应可任命超管');
  const target = mock.dump(config.COLLECTION.users).find((u) => u._id === 'stu_1');
  assertEqual(target.role, 3, '角色应已提升为超管');

  const bad = await call('hr/admin_add', { openid: 'stu_2', role: 1 }, 'hr_4');
  assertEqual(bad.code, appCode.DATA, '非管理员角色应被拒绝');
});

test('存量：hr/admin_remove 仅能降级低于自己的成员', async () => {
  seedBase();
  const self = await call('hr/admin_remove', { openid: 'hr_4' }, 'hr_4');
  assertEqual(self.code, appCode.NO_RIGHT, '不能移除同级或更高权限成员');

  const ok = await call('hr/admin_remove', { openid: 'adm_2' }, 'hr_4');
  assertEqual(ok.code, 200, '人事管理员应可降级普通管理员');
  const target = mock.dump(config.COLLECTION.users).find((u) => u._id === 'adm_2');
  assertEqual(target.role, 1, '应降级为学生');
});

test('存量：hr/admin_assign 调整角色与启用状态', async () => {
  seedBase();
  const deny = await call('hr/admin_assign', { openid: 'adm_2', role: 3 }, 'adm_3');
  assertEqual(deny.code, appCode.NO_RIGHT, '超管不能把别人提为超管');

  const ok = await call('hr/admin_assign', { openid: 'adm_2', role: 2, status: 0 }, 'hr_4');
  assertEqual(ok.code, 200, '人事管理员应可调整');
  const target = mock.dump(config.COLLECTION.users).find((u) => u._id === 'adm_2');
  assertEqual(target.role, 2, '角色应保持普通管理员');
  assertEqual(target.status, 0, '状态应被禁用');
});

test('存量：hr/student_list 仅含学生与普通管理员，keyword 可搜索', async () => {
  seedBase();
  const all = await call('hr/student_list', { page: 1, size: 20 }, 'hr_4');
  assertEqual(all.code, 200, '成员名单应成功');
  assert(all.data.list.every((u) => u.role === 1 || u.role === 2), '不应包含超管/人事');

  const kw = await call('hr/student_list', { keyword: 'stu_1' }, 'hr_4');
  assertEqual(kw.data.list.length, 1, '按姓名/学号应能搜到 1 条');
  assertEqual(kw.data.list[0]._id, 'stu_1', '搜索结果应为目标用户');
});

test('存量：hr/student_detail 与 student_edit 的权限边界', async () => {
  seedBase();
  const denyDetail = await call('hr/student_detail', { openid: 'hr_4' }, 'adm_3');
  assertEqual(denyDetail.code, appCode.NO_RIGHT, '不能查看超管/人事的详细信息');

  const okDetail = await call('hr/student_detail', { openid: 'stu_1' }, 'adm_3');
  assertEqual(okDetail.code, 200, '应可查看学生信息');
  assertEqual(okDetail.data._id, 'stu_1', '应返回目标学生');

  const denyEdit = await call(
    'hr/student_edit',
    { openid: 'hr_4', name: 'x', student_no: 'y', phone: '13800138000', college: 'z' },
    'adm_3'
  );
  assertEqual(denyEdit.code, appCode.NO_RIGHT, '不能修改人事管理员信息');

  const okEdit = await call(
    'hr/student_edit',
    { openid: 'stu_1', name: '改名成功', student_no: 'S999', phone: '13800138000', college: '2022级9班' },
    'hr_4'
  );
  assertEqual(okEdit.code, 200, '人事管理员应可修改学生信息');
  const stu = mock.dump(config.COLLECTION.users).find((u) => u._id === 'stu_1');
  assertEqual(stu.name, '改名成功', '姓名应已更新');
});

/* ================= 十、配置 ================= */
test('存量：config/get 返回默认开放时间与全部场次', async () => {
  seedBase();
  const r = await call('config/get');
  assertEqual(r.code, 200, '配置读取应成功');
  assertEqual(r.data.open_time, config.DEFAULT_OPEN_TIME, '默认开放时间应为 21:30');
  assertEqual(r.data.slots.length, initData.TIME_SLOTS.length, '应返回全部场次');
});

test('存量：config/set 仅超管可改且校验边界，改后场次规则随之变化', async () => {
  seedBase();
  const deny = await call('config/set', { key: 'open_time', value: { hour: 20, minute: 0 } }, 'adm_2');
  assertEqual(deny.code, appCode.NO_RIGHT, '普通管理员不能改配置');

  const badHour = await call('config/set', { key: 'open_time', value: { hour: 25, minute: 0 } }, 'adm_3');
  assertEqual(badHour.code, appCode.DATA, '小时越界应报参数错误');

  const badMinute = await call('config/set', { key: 'open_time', value: { hour: 20, minute: 61 } }, 'adm_3');
  assertEqual(badMinute.code, appCode.DATA, '分钟越界应报参数错误');

  const badKey = await call('config/set', { key: 'foo', value: { hour: 20, minute: 0 } }, 'adm_3');
  assertEqual(badKey.code, appCode.DATA, '不支持的配置项应被拒绝');

  const ok = await call('config/set', { key: 'open_time', value: { hour: 20, minute: 30 } }, 'adm_3');
  assertEqual(ok.code, 200, '超管应可修改开放时间');

  try {
    setNow(TODAY, '20:45');
    const slots = await call('slot/list', {}, 'stu_1');
    assertEqual(slots.data.is_today, false, '改到 20:30 后，20:45 应已开放次日');
    assertEqual(slots.data.open_time.hour, 20, '返回的开放时间应为新配置');
  } finally {
    restoreNow();
  }
});

test('存量：config/activity_pic 保存活动图 fileID', async () => {
  seedBase();
  const r = await call('config/activity_pic', { fileID: 'cloud://act.png' }, 'adm_3');
  assertEqual(r.code, 200, '保存活动图应成功');
  const cfg = mock.dump(config.COLLECTION.configs).find((c) => c._id === 'activity_pic');
  assertEqual(cfg.value, 'cloud://act.png', '配置值应为新 fileID');
  const get = await call('config/get');
  assertEqual(get.data.activity_pic, 'cloud://act.png', '公开配置应读到活动图');
});

/* ================= 十一、订阅消息 / 定时任务 / 签到记录 ================= */
test('存量：message/subscribe 仅登录用户可上报，恒返回已订阅', async () => {
  seedBase();
  const deny = await call('message/subscribe');
  assertEqual(deny.code, appCode.NO_RIGHT, '匿名不能上报订阅');

  const ok = await call('message/subscribe', {}, 'stu_1');
  assertEqual(ok.code, 200, '登录用户应可上报');
  assertEqual(ok.data.subscribed, true, '应返回已订阅');
});

test('存量：定时触发器 job/notify 与 job/expire 可正常执行', async () => {
  seedBase();
  const notify = await application.app({ Type: 'Timer', TriggerName: 'notify_trigger' }, {});
  assertEqual(notify.code, 200, '通知任务应执行成功');

  const expire = await application.app({ Type: 'Timer', TriggerName: 'expire_trigger' }, {});
  assertEqual(expire.code, 200, '过期任务应执行成功');

  const unknown = await application.app({ Type: 'Timer', TriggerName: 'unknown_trigger' }, {});
  assertEqual(unknown.code, appCode.DATA, '未知定时任务应报参数错误');
});

test('存量：job/* 手动调用无密钥一律拒绝', async () => {
  seedBase();
  const r = await call('job/notify', {});
  assertEqual(r.code, appCode.NO_RIGHT, '无 JOB_SECRET 时手动调用应被拒');
});

test('存量：admin/checkin_records 仅管理员可查，按场馆过滤', async () => {
  seedBase();
  mock.seed(config.COLLECTION.checkin_records, {
    _id: 'c1', res_id: 'c1', student_openid: 'stu_1', student_name: '张三',
    date: TODAY, slot_key: '1300_1410', venue_key: 'badminton#1', venue_type: 'badminton',
    venue_type_name: '羽毛球场', court_no: 1, checkin_time: 100, departed: false,
  });
  mock.seed(config.COLLECTION.checkin_records, {
    _id: 'c2', res_id: 'c2', student_openid: 'stu_1', student_name: '张三',
    date: TODAY, slot_key: '1300_1410', venue_key: 'gym#1', venue_type: 'gym',
    venue_type_name: '健身房', court_no: 1, checkin_time: 200, departed: false,
  });

  const deny = await call('admin/checkin_records', {}, 'stu_1');
  assertEqual(deny.code, appCode.NO_RIGHT, '学生不能查看签到记录');

  const all = await call('admin/checkin_records', {}, 'adm_2');
  assertEqual(all.code, 200, '管理员应可查看');
  assertEqual(all.data.length, 2, '应返回今日全部签到');

  const filtered = await call('admin/checkin_records', { venue_type: 'gym' }, 'adm_2');
  assertEqual(filtered.data.length, 1, '按场馆过滤应只剩 1 条');
  assertEqual(filtered.data[0]._id, 'c2', '过滤结果应为健身房记录');
});

test('存量：venue/close_list 仅超管可查，只返回当前处于闭馆的场地', async () => {
  seedBase();
  mock.seed(config.COLLECTION.venues, {
    _id: 'gym#1', venue_key: 'gym#1', venue_type: 'gym', venue_type_name: '健身房',
    court_no: 1, closed: true, closed_until: 0, closed_dates: [], update_time: 0,
  });
  mock.seed(config.COLLECTION.venues, {
    _id: 'gym#2', venue_key: 'gym#2', venue_type: 'gym', venue_type_name: '健身房',
    court_no: 2, closed: true, closed_until: timeUtil.now() - 1000, closed_dates: [], update_time: 0,
  });

  const deny = await call('venue/close_list', {}, 'adm_2');
  assertEqual(deny.code, appCode.NO_RIGHT, '普通管理员不能查看闭馆列表');

  const ok = await call('venue/close_list', {}, 'adm_3');
  assertEqual(ok.code, 200, '超管应可查看闭馆列表');
  assertEqual(ok.data.length, 1, '已过闭馆截止时间的场地不应返回');
  assertEqual(ok.data[0]._id, 'gym#1', '应只返回当前闭馆中的场地');
});

test('存量：初始化脚本幂等，重复执行不产生重复场地/场次/配置', async () => {
  mock.reset();
  mock.setOpenId('');
  const first = await initData.initAll();
  assertEqual(first.venues.created, 32, '首次应创建 32 个场地');
  assertEqual(mock.size(config.COLLECTION.venues), 32, '场地数应为 32');
  assertEqual(mock.size(config.COLLECTION.time_slots), initData.TIME_SLOTS.length, '场次数应与配置一致');

  const second = await initData.initAll();
  assertEqual(second.venues.created, 0, '二次执行不应重复创建场地');
  assertEqual(mock.size(config.COLLECTION.venues), 32, '二次执行后场地数不变');
  assertEqual(mock.size(config.COLLECTION.time_slots), initData.TIME_SLOTS.length, '二次执行后场次数不变');
  assertEqual(mock.size(config.COLLECTION.configs), 3, '配置项不应重复插入');

  // 已存在的场地运营状态不被重置
  const gym1 = mock.dump(config.COLLECTION.venues).find((v) => v._id === 'gym#1');
  mock.seed(config.COLLECTION.venues, Object.assign({}, gym1, { closed: true }));
  await initData.initAll();
  const gym1b = mock.dump(config.COLLECTION.venues).find((v) => v._id === 'gym#1');
  assertEqual(gym1b.closed, true, '重跑初始化不应覆盖已有闭馆状态');
});

test('存量：全路由权限矩阵，匿名/学生越权调用一律 4003', async () => {
  const routes = require(path.join(CF, 'config/route.js'));
  const errors = [];
  for (const route of Object.keys(routes)) {
    if (route.indexOf('job/') === 0) continue; // job 走密钥校验，不参与角色矩阵
    const need = routes[route].role;
    if (need <= 0) continue;

    seedBase();
    const anon = await call(route, {});
    if (anon.code !== appCode.NO_RIGHT) {
      errors.push(route + '（匿名）返回 ' + anon.code + '，应为 4003');
      continue;
    }
    if (need >= 2) {
      const stu = await call(route, {}, 'stu_1');
      if (stu.code !== appCode.NO_RIGHT) {
        errors.push(route + '（学生）返回 ' + stu.code + '，应为 4003');
      }
    }
  }
  assert(errors.length === 0, '越权未拦截：\n' + errors.join('\n'));
});

test('存量：init 重跑会把旧默认开放时间 21:00 升级为 21:30', async () => {
  mock.reset();
  mock.setOpenId('');
  // 模拟线上已存在的旧默认配置
  mock.seed(config.COLLECTION.configs, {
    _id: 'open_time',
    key: 'open_time',
    value: { hour: 21, minute: 0 },
    update_time: 0,
  });

  const r = await initData.initAll();
  const cfg = mock.dump(config.COLLECTION.configs).find((c) => c._id === 'open_time');
  assertEqual(cfg.value, { hour: 21, minute: 30 }, '旧默认值应升级为 21:30');
  assert(
    r.configs.indexOf('open_time(21:00→21:30)') >= 0,
    '返回值应记录升级动作，实际：' + JSON.stringify(r.configs)
  );

  // 管理员自定义过的时间不应被覆盖
  mock.seed(config.COLLECTION.configs, {
    _id: 'open_time',
    key: 'open_time',
    value: { hour: 22, minute: 15 },
    update_time: 0,
  });
  await initData.initAll();
  const custom = mock.dump(config.COLLECTION.configs).find((c) => c._id === 'open_time');
  assertEqual(custom.value, { hour: 22, minute: 15 }, '自定义开放时间不应被初始化覆盖');
});

test('配置容错：open_time 被存成 JSON 字符串时仍按对象解析', async () => {
  seedBase();
  // 模拟云开发控制台手工编辑后存成字符串的情况
  mock.seed(
    config.COLLECTION.configs,
    {
      _id: 'open_time',
      key: 'open_time',
      value: '{"hour":21,"minute":30}',
      update_time: 0,
    },
    true
  );

  const cfg = await call('config/get');
  assertEqual(cfg.code, 200, '配置读取应成功');
  assertEqual(typeof cfg.data.open_time, 'object', 'config/get 应返回对象而非字符串');
  assertEqual(cfg.data.open_time, { hour: 21, minute: 30 }, '应解析出 21:30');

  try {
    setNow(TODAY, '10:00');
    const before = await call('slot/list', {}, 'stu_1');
    assertEqual(before.data.is_today, true, '字符串配置下 10:00 仍应可约今天');

    setNow(TODAY, '19:59');
    const edge = await call('slot/list', {}, 'stu_1');
    assertEqual(edge.data.is_today, true, '19:59 仍展示今天');

    setNow(TODAY, '20:00');
    const shown = await call('slot/list', {}, 'stu_1');
    assertEqual(shown.data.is_today, false, '20:00 起展示次日');
    assertEqual(shown.data.bookable, false, '20:00 只可查看，尚不可提交');

    setNow(TODAY, '21:30');
    const after = await call('slot/list', {}, 'stu_1');
    assertEqual(after.data.is_today, false, '21:30 仍展示次日');
    assertEqual(after.data.bookable, true, '21:30 起可提交');
  } finally {
    restoreNow();
  }
});
