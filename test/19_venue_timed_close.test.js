/**
 * 19_venue_timed_close：批量闭馆「模式选择 + 定时时段 + 一键恢复」回归测试
 *
 * 覆盖：
 *  1) 定时时段闭馆写入 venues.closed_ranges，全馆生效、幂等跳过；
 *  2) 已整天闭馆 / 已永久闭馆的场地自动跳过；
 *  3) 参数校验（日期格式、结束早于起始、区间超过 31 天、已结束区间）；
 *  4) evaluateSlot：时段重叠锁定、非重叠放行、到期自动失效（不依赖定时任务）；
 *  5) 预约链路：时段内 4106、时段外可正常预约；
 *  6) 联动取消：只取消与时段有交集的 pending 预约，并释放占用与时段锁；
 *  7) 一键恢复所有闭馆：四类闭馆字段全部清空、计数正确、写操作日志；
 *  8) 定时任务到期自动解除 + 触发器分发；
 *  9) 页面静态：弹窗两级、日期区间选择器、两按钮并列、二次确认、role>=3 可见。
 */
const path = require('path');
const fs = require('fs');
const { test, assert, assertEqual } = require('./_lib.js');
const mock = require('./_mock_cloud.js');

const ROOT = path.resolve(__dirname, '..');
const CF = path.join(ROOT, 'cloudfunctions', 'cloud');
const MP = path.join(ROOT, 'miniprogram');

const config = require(path.join(CF, 'config/config.js'));
const timeUtil = require(path.join(CF, 'framework/utils/time_util.js'));
const appCode = require(path.join(CF, 'framework/core/app_code.js'));
const closeUtil = require(path.join(CF, 'project/service/venue_close_util.js'));
const initData = require(path.join(CF, 'project/init/init_data.js'));
const application = require(path.join(CF, 'framework/core/application.js'));
const VenueService = require(path.join(CF, 'project/service/venue_service.js'));
const JobService = require(path.join(CF, 'project/service/job_service.js'));

/* ---------------- 时钟控制 ---------------- */
const REAL_NOW = Date.now;
function setNow(dateStr, hhmm) {
  const parts = String(hhmm).split(':').map(Number);
  const ts = timeUtil.dateMinuteToTimestamp(dateStr, parts[0] * 60 + parts[1]) + (parts[2] || 0) * 1000;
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
        closed_ranges: [],
        update_time: 0,
      });
    }
  }
  const user = (id, role) =>
    mock.seed(config.COLLECTION.users, {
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
    });
  user('stu_1', 1);
  user('stu_2', 1);
  user('adm_2', 2);
  user('adm_3', 3);
  user('hr_4', 4);
}

function venueOf(key) {
  return mock.dump(config.COLLECTION.venues).find((v) => v._id === key);
}

async function call(route, data, openid) {
  mock.setOpenId(openid || '');
  return await application.app(Object.assign({ route: route }, data || {}), {});
}

/* ================= 一、时间段闭馆（日期区间） ================= */
const D1 = TODAY;
const D2 = timeUtil.addDays(TODAY, 1);
const D3 = timeUtil.addDays(TODAY, 2);

test('时间段闭馆：区间内每一天全馆写入整天闭馆记录', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    const r = await call(
      'venue/batch_close_timed',
      { start_date: D1, end_date: D3 },
      'adm_3'
    );
    assertEqual(r.code, 200, '时间段闭馆应成功');
    assertEqual(r.data.days, 3, '区间应算作 3 天');
    assertEqual(r.data.closed, 32, '32 个场地应全部写入');
    assertEqual(r.data.records, 96, '每天每馆一条，共 96 条');
    assertEqual(r.data.skipped, 0, '首次执行不应有跳过');

    const v = venueOf('badminton#1');
    assertEqual(v.closed_ranges.length, 3, '场地应有 3 条逐日闭馆记录');
    assertEqual(
      v.closed_ranges.map((x) => x.date),
      [D1, D2, D3],
      '记录日期应覆盖整个区间'
    );
    assertEqual(v.closed_ranges[0].start_min, 0, '应为整天闭馆（00:00 起）');
    assertEqual(v.closed_ranges[0].end_min, 1440, '应为整天闭馆（至 24:00）');
    assertEqual(
      v.closed_ranges[2].end_time,
      timeUtil.dateStartTimestamp(D3) + config.DAY_MS,
      '最后一天应在当天结束后失效'
    );
    assertEqual(v.closed, false, '时间段闭馆不应把场地标记为永久闭馆');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：重复执行自动跳过，不产生重复记录', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D3 }, 'adm_3');
    const again = await call('venue/batch_close_timed', { start_date: D1, end_date: D3 }, 'adm_3');
    assertEqual(again.code, 200, '重复执行不应报错');
    assertEqual(again.data.closed, 0, '重复执行不应新增');
    assertEqual(again.data.records, 0, '不应重复写入记录');
    assertEqual(again.data.skipped, 32, '全部场地应自动跳过');
    assertEqual(venueOf('gym#1').closed_ranges.length, 3, '记录不应重复写入');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：已整天闭馆的日期与已永久闭馆的场地按天跳过', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: false, closed_until: 0, closed_dates: [D1], closed_ranges: [], update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#2', venue_key: 'badminton#2', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 2, closed: true, closed_until: 0, closed_dates: [], closed_ranges: [], update_time: 0,
    });

    const r = await call('venue/batch_close_timed', { start_date: D1, end_date: D3 }, 'adm_3');
    assertEqual(r.code, 200, '应成功');
    assertEqual(r.data.skipped, 1, '已永久闭馆的场地整段跳过');
    assertEqual(r.data.closed, 31, '其余 31 个场地生效');
    // 30 个普通场地 ×3 天 + badminton#1 只剩 D2/D3 两天 = 92
    assertEqual(r.data.records, 92, '已整天闭馆的那天应被跳过');

    const v1 = venueOf('badminton#1');
    assertEqual(v1.closed_ranges.map((x) => x.date), [D2, D3], '已整天闭馆的日期不应重复写入');
    assertEqual(venueOf('badminton#2').closed_ranges.length, 0, '永久闭馆场地不应写入');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：日期区间参数校验（1301）', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    const long = timeUtil.addDays(TODAY, 40);
    const cases = [
      [{ start_date: '2026/11/16', end_date: D3 }, '起始日期格式错误'],
      [{ start_date: D1, end_date: '2026-11/18' }, '结束日期格式错误'],
      [{ start_date: D3, end_date: D1 }, '结束早于起始'],
      [{ start_date: D1, end_date: long }, '区间超过 31 天'],
      [{ start_date: D1 }, '缺少结束日期'],
      [{ end_date: D3 }, '缺少起始日期'],
    ];
    for (const [payload, label] of cases) {
      const r = await call('venue/batch_close_timed', payload, 'adm_3');
      assertEqual(r.code, appCode.DATA, label + ' 应返回参数错误');
    }
    assertEqual(mock.dump(config.COLLECTION.venues).every((v) => !v.closed_ranges.length), true, '校验失败不得写库');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：已结束的日期区间拒绝执行（1301）', async () => {
  seedBase();
  try {
    const yesterday = timeUtil.addDays(TODAY, -1);
    setNow(TODAY, '10:00');
    const r = await call(
      'venue/batch_close_timed',
      { start_date: timeUtil.addDays(TODAY, -2), end_date: yesterday },
      'adm_3'
    );
    assertEqual(r.code, appCode.DATA, '已结束的区间应被拒绝');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：仅超管可用，普通管理员与学生 4003', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    const payload = { start_date: D1, end_date: D3 };
    const stu = await call('venue/batch_close_timed', payload, 'stu_1');
    assertEqual(stu.code, appCode.NO_RIGHT, '学生应无权限');

    const adm = await call('venue/batch_close_timed', payload, 'adm_2');
    assertEqual(adm.code, appCode.NO_RIGHT, '普通管理员应无权限');

    const anon = await call('venue/batch_close_timed', payload);
    assertEqual(anon.code, appCode.NO_RIGHT, '匿名应无权限');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：写操作日志，记录操作管理员与日期区间', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D3 }, 'adm_3');
    const logs = mock.dump(config.COLLECTION.operation_logs).filter((l) => l.action === 'batch_close_timed');
    assertEqual(logs.length, 1, '应写一条操作日志');
    assertEqual(logs[0].operator_openid, 'adm_3', '应记录操作管理员');
    assertEqual(logs[0].detail.start_date, D1, '日志应含起始日期');
    assertEqual(logs[0].detail.end_date, D3, '日志应含结束日期');
    assertEqual(logs[0].detail.days, 3, '日志应含天数');
    assertEqual(logs[0].detail.records, 96, '日志应含写入记录数');
  } finally {
    restoreNow();
  }
});

test('时间段闭馆：区间内每一天都不可约，区间外照常', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D2 }, 'adm_3');

    const blocked = await call(
      'reservation/create',
      { date: D1, slot_key: '1820_1930', venue_key: 'badminton#1' },
      'stu_1'
    );
    assertEqual(blocked.code, appCode.VENUE_CLOSED, '区间内场次应返回场地闭馆');

    // 区间外的日子（D3）仍可正常预约
    const outside = await call(
      'reservation/status',
      { date: D3, slot_key: '1820_1930', venue_type: 'badminton' },
      'stu_1'
    );
    assertEqual(outside.code, 200, '场次状态查询应成功');
    assert(
      outside.data.every((x) => x.status === 'available'),
      '区间外日期应全部可约'
    );
  } finally {
    restoreNow();
  }
});

/* ================= 二、闭馆判定 ================= */
test('闭馆判定：场次与时段有交集即锁定，无交集放行', async () => {
  const venue = { closed: false, closed_until: 0, closed_dates: [], closed_ranges: [
    { date: TODAY, start_min: 840, end_min: 900, end_time: timeUtil.dateMinuteToTimestamp(TODAY, 900) },
  ] };
  const now = timeUtil.dateMinuteToTimestamp(TODAY, 600);

  // 13:00-14:10 与 14:00-15:00 有交集 → 锁定
  const hit = closeUtil.evaluateSlot(venue, TODAY, { start_min: 780, end_min: 850 }, now);
  assertEqual(hit.blocked, true, '重叠场次应锁定');
  assertEqual(hit.timed_range, true, '应标记为定时时段闭馆');

  // 15:40-16:50 在时段之后 → 放行
  const after = closeUtil.evaluateSlot(venue, TODAY, { start_min: 940, end_min: 1010 }, now);
  assertEqual(after.blocked, false, '时段之后场次应放行');

  // 其他日期不受影响
  const otherDay = closeUtil.evaluateSlot(venue, TOMORROW, { start_min: 780, end_min: 850 }, now);
  assertEqual(otherDay.blocked, false, '其他日期应放行');
});

test('闭馆判定：到达结束时间后自动失效，无需定时任务参与', async () => {
  const endTime = timeUtil.dateMinuteToTimestamp(TODAY, 900);
  const venue = { closed: false, closed_until: 0, closed_dates: [], closed_ranges: [
    { date: TODAY, start_min: 840, end_min: 900, end_time: endTime },
  ] };
  const slot = { start_min: 780, end_min: 850 };

  const before = closeUtil.evaluateSlot(venue, TODAY, slot, endTime - 60 * 1000);
  assertEqual(before.blocked, true, '结束前一分钟仍应锁定');

  const after = closeUtil.evaluateSlot(venue, TODAY, slot, endTime);
  assertEqual(after.blocked, false, '到达结束时刻应立即恢复可约');
});

test('闭馆判定：脏数据（缺字段/结束早于开始）不阻断，直接忽略', async () => {
  const venue = { closed: false, closed_until: 0, closed_dates: [], closed_ranges: [
    { date: TODAY },
    { date: TODAY, start_min: 900, end_min: 800 },
    null,
  ] };
  const now = timeUtil.dateMinuteToTimestamp(TODAY, 600);
  const v = closeUtil.evaluateSlot(venue, TODAY, { start_min: 780, end_min: 850 }, now);
  assertEqual(v.blocked, false, '脏数据应被忽略，不误锁场次');
});

/* ================= 三、预约链路联动 ================= */
function seedReservation(id, openid, date, slotKey, venueKey) {
  mock.seed(config.COLLECTION.reservations, {
    _id: id, res_id: id, student_openid: openid, student_name: openid,
    date: date, slot_key: slotKey, venue_key: venueKey, venue_type: 'badminton',
    court_no: 1, status: 'pending', checkin_time: 0, create_time: 1000,
  });
  mock.seed(config.COLLECTION.reservation_records, {
    _id: id, res_id: id, student_openid: openid, student_name: openid,
    date: date, slot_key: slotKey, venue_key: venueKey, venue_type: 'badminton',
    venue_type_name: '羽毛球场', court_no: 1, status: 'pending',
    cancel_time: 0, cancel_reason: '', notified: 0, create_time: 1000, update_time: 1000,
  });
  mock.seed(config.COLLECTION.student_slot_locks, {
    _id: openid + '_' + date + '_' + slotKey,
    student_openid: openid, date: date, slot_key: slotKey, res_id: id, create_time: 1000,
  });
}

test('预约联动：时段内场次返回 4106，时段外可正常预约', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    // 只给 badminton#1 设置 18:00-19:30 时段闭馆
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: false, closed_until: 0, closed_dates: [],
      closed_ranges: [{ date: TODAY, start_min: 1080, end_min: 1170, end_time: timeUtil.dateMinuteToTimestamp(TODAY, 1170) }],
      update_time: 0,
    });

    const blocked = await call(
      'reservation/create',
      { date: TODAY, slot_key: '1820_1930', venue_key: 'badminton#1' },
      'stu_1'
    );
    assertEqual(blocked.code, appCode.VENUE_CLOSED, '时段内场次应返回场地闭馆');
    assert(/闭馆至/.test(blocked.msg || ''), '提示应说明闭馆至何时，实际：' + blocked.msg);

    // 同一时段换到未闭馆的场地 → 可约（跨过 3s 写接口冷却窗口）
    setNow(TODAY, '10:00:05');
    const ok = await call(
      'reservation/create',
      { date: TODAY, slot_key: '1820_1930', venue_key: 'badminton#2' },
      'stu_1'
    );
    assertEqual(ok.code, 200, '未闭馆场地应可正常预约');

    // 同一场地换到时段之外的场次 → 可约（19:40-20:50）
    const later = await call(
      'reservation/create',
      { date: TODAY, slot_key: '1940_2050', venue_key: 'badminton#1' },
      'stu_2'
    );
    assertEqual(later.code, 200, '时段之外场次应可正常预约');
  } finally {
    restoreNow();
  }
});

test('预约联动：只取消区间内日期的 pending，并释放占用与时段锁', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    seedReservation('hit', 'stu_1', TODAY, '1700_1810', 'badminton#1');   // 区间内
    seedReservation('keep', 'stu_2', D3, '1940_2050', 'badminton#1');    // 区间外

    const r = await call('venue/batch_close_timed', { start_date: D1, end_date: D2 }, 'adm_3');
    assertEqual(r.code, 200, '应成功');
    assertEqual(r.data.cancelled, 1, '应只取消区间内的 1 条预约');

    const records = mock.dump(config.COLLECTION.reservation_records);
    const hit = records.find((x) => x._id === 'hit');
    const keep = records.find((x) => x._id === 'keep');
    assertEqual(hit.status, 'cancelled', '区间内预约应被取消');
    assertEqual(hit.cancel_reason, 'venue_closed', '取消原因应为闭馆');
    assertEqual(keep.status, 'pending', '区间外预约应保留');

    assertEqual(
      mock.dump(config.COLLECTION.reservations).some((x) => x._id === 'hit'),
      false,
      '区间内预约的实时占用应释放'
    );
    assertEqual(
      mock.dump(config.COLLECTION.student_slot_locks).some((x) => x.res_id === 'hit'),
      false,
      '区间内预约的时段锁应释放'
    );
  } finally {
    restoreNow();
  }
});

/* ================= 四、一键恢复所有闭馆 ================= */
test('一键恢复：清空永久/临时/排期/定时四类闭馆并返回计数', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: true, closed_until: 0, closed_dates: [], closed_ranges: [], update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#2', venue_key: 'badminton#2', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 2, closed: true, closed_until: timeUtil.now() + 3600000, closed_dates: [], closed_ranges: [], update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#3', venue_key: 'badminton#3', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 3, closed: false, closed_until: 0, closed_dates: [TODAY], closed_ranges: [], update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#4', venue_key: 'badminton#4', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 4, closed: false, closed_until: 0, closed_dates: [],
      closed_ranges: [{ date: TODAY, start_min: 960, end_min: 1080, end_time: timeUtil.now() + 3600000 }], update_time: 0,
    });

    const r = await call('venue/recover_all', {}, 'adm_3');
    assertEqual(r.code, 200, '一键恢复应成功');
    assertEqual(r.data.recovered, 4, '应恢复 4 个场地');
    assertEqual(r.data.permanent, 1, '永久闭馆计数');
    assertEqual(r.data.temporary, 1, '临时闭馆计数');
    assertEqual(r.data.date_closed, 1, '排期闭馆计数');
    assertEqual(r.data.timed, 1, '定时闭馆计数');

    for (const key of ['badminton#1', 'badminton#2', 'badminton#3', 'badminton#4']) {
      const v = venueOf(key);
      assertEqual(v.closed, false, key + ' 应恢复开放');
      assertEqual(v.closed_until, 0, key + ' 恢复时刻应归零');
      assertEqual(v.closed_dates, [], key + ' 排期闭馆应清空');
      assertEqual(v.closed_ranges, [], key + ' 定时时段闭馆应清空');
    }

    // 未闭馆的场地不受影响，也不计入恢复数
    const untouched = venueOf('gym#1');
    assertEqual(untouched.closed, false, '未闭馆场地保持原样');
  } finally {
    restoreNow();
  }
});

test('一键恢复：无闭馆记录时返回 0，不误报', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    const r = await call('venue/recover_all', {}, 'adm_3');
    assertEqual(r.code, 200, '应成功');
    assertEqual(r.data.recovered, 0, '没有闭馆记录时恢复数为 0');
  } finally {
    restoreNow();
  }
});

test('一键恢复：写操作日志，记录操作管理员', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    await call('venue/recover_all', {}, 'adm_3');
    const logs = mock.dump(config.COLLECTION.operation_logs).filter((l) => l.action === 'recover_all');
    assertEqual(logs.length, 1, '应写一条恢复日志');
    assertEqual(logs[0].operator_openid, 'adm_3', '应记录操作管理员');
    assertEqual(logs[0].module, 'venue_close', '日志模块应为场地闭馆');
  } finally {
    restoreNow();
  }
});

test('一键恢复：仅超管可用，普通管理员与学生 4003', async () => {
  seedBase();
  const stu = await call('venue/recover_all', {}, 'stu_1');
  assertEqual(stu.code, appCode.NO_RIGHT, '学生应无权限');
  const adm = await call('venue/recover_all', {}, 'adm_2');
  assertEqual(adm.code, appCode.NO_RIGHT, '普通管理员应无权限');
});

/* ================= 五、定时任务到期解除 ================= */
test('定时任务：清理到期时段闭馆、解除到期临时闭馆，保留未到期记录', async () => {
  seedBase();
  try {
    const now = timeUtil.now();
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: false, closed_until: 0, closed_dates: [],
      closed_ranges: [
        { date: TODAY, start_min: 600, end_min: 660, end_time: now - 60000 },   // 已到期
        { date: TOMORROW, start_min: 600, end_min: 660, end_time: now + 3600000 }, // 未到期
      ],
      update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#2', venue_key: 'badminton#2', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 2, closed: true, closed_until: now - 60000, closed_dates: [], closed_ranges: [], update_time: 0,
    });
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#3', venue_key: 'badminton#3', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 3, closed: true, closed_until: 0, closed_dates: [], closed_ranges: [], update_time: 0,
    });

    const res = await new JobService().releaseVenueClosures();
    assertEqual(res.ranges_cleared, 1, '应清理 1 条到期时段');
    assertEqual(res.temporary_released, 1, '应解除 1 个到期临时闭馆');

    const v1 = venueOf('badminton#1');
    assertEqual(v1.closed_ranges.length, 1, '未到期时段应保留');
    assertEqual(v1.closed_ranges[0].date, TOMORROW, '保留的应是未到期记录');

    const v2 = venueOf('badminton#2');
    assertEqual(v2.closed, false, '到期临时闭馆应解除');
    assertEqual(v2.closed_until, 0, '恢复时刻应归零');

    const v3 = venueOf('badminton#3');
    assertEqual(v3.closed, true, '永久闭馆不应被自动解除');

    const logs = mock.dump(config.COLLECTION.operation_logs).filter((l) => l.action === 'auto_release');
    assertEqual(logs.length, 1, '自动解除应写审计日志');
    assertEqual(logs[0].operator_name, '系统定时任务', '日志应标明系统执行');
  } finally {
    restoreNow();
  }
});

test('定时任务：无到期数据时不写日志（幂等）', async () => {
  seedBase();
  const res = await new JobService().releaseVenueClosures();
  assertEqual(res.ranges_cleared, 0, '无到期数据');
  assertEqual(res.temporary_released, 0, '无到期数据');
  assertEqual(
    mock.dump(config.COLLECTION.operation_logs).filter((l) => l.action === 'auto_release').length,
    0,
    '空跑不应写日志'
  );
});

test('定时任务：gymreserve-venue-release 触发器可分发并执行', async () => {
  seedBase();
  const r = await application.app({ Type: 'Timer', TriggerName: 'gymreserve-venue-release' }, {});
  assertEqual(r.code, 200, '触发器应执行成功');
  assert(r.data && typeof r.data.ranges_cleared === 'number', '应返回清理统计');
});

test('定时任务：expire 兜底也会清理到期闭馆', async () => {
  seedBase();
  try {
    const now = timeUtil.now();
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: false, closed_until: 0, closed_dates: [],
      closed_ranges: [{ date: TODAY, start_min: 600, end_min: 660, end_time: now - 60000 }],
      update_time: 0,
    });
    const res = await new JobService().expire();
    assertEqual(res.closure_ranges_cleared, 1, 'expire 应兜底清理到期时段');
    assertEqual(venueOf('badminton#1').closed_ranges.length, 0, '到期记录应被移除');
  } finally {
    restoreNow();
  }
});

test('预约提示：整天闭馆时给出「当日 24:00」恢复文案', async () => {
  seedBase();
  try {
    setNow(D1, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D2 }, 'adm_3');
    const blocked = await call(
      'reservation/create',
      { date: D1, slot_key: '1820_1930', venue_key: 'badminton#1' },
      'stu_1'
    );
    assertEqual(blocked.code, appCode.VENUE_CLOSED, '区间内应返回场地闭馆');
    assert(/当日 24:00/.test(blocked.msg || ''), '提示应说明闭馆到当天结束，实际：' + blocked.msg);
  } finally {
    restoreNow();
  }
});

test('到期解除：逐日失效，结束日期过后全部恢复', async () => {
  seedBase();
  try {
    setNow(D1, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D3 }, 'adm_3');
    assertEqual(venueOf('badminton#1').closed_ranges.length, 3, '初始应有 3 条逐日记录');

    const job = new JobService();

    setNow(D2, '00:01');
    const r1 = await job.releaseVenueClosures();
    assertEqual(r1.ranges_cleared, 32, '第一天到期应清掉 32 条');
    assertEqual(
      venueOf('badminton#1').closed_ranges.map((x) => x.date),
      [D2, D3],
      '应只剩后两天'
    );

    setNow(D3, '00:01');
    await job.releaseVenueClosures();
    assertEqual(
      venueOf('badminton#1').closed_ranges.map((x) => x.date),
      [D3],
      '应只剩最后一天'
    );

    setNow(timeUtil.addDays(D3, 1), '00:01');
    const r3 = await job.releaseVenueClosures();
    assertEqual(r3.ranges_cleared, 32, '最后一天到期应全部清空');
    assertEqual(venueOf('badminton#1').closed_ranges.length, 0, '所有场地应恢复开放');
  } finally {
    restoreNow();
  }
});

/* ================= 六、页面静态检查 ================= */
const WXML = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.wxml'), 'utf8');
const PAGE_JS = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.js'), 'utf8');
const PAGE_JSON = JSON.parse(fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.json'), 'utf8'));

test('页面：批量区只保留两个按钮，旧的标题/说明/日期框已删除', () => {
  assert(/一键全部闭馆/.test(WXML), '应有一键全部闭馆按钮');
  assert(/一键全部恢复/.test(WXML), '应有一键全部恢复按钮');
  assert(!/批量永久闭馆/.test(WXML), '旧标题「批量永久闭馆」应删除');
  assert(!/batch-tip/.test(WXML), '旧说明文字应删除');
  assert(!/batch-note/.test(WXML), '旧底部提示应删除');
  // 日期选择器只保留在弹窗内，不再常驻卡片
  const card = WXML.match(/<view class="card" wx:if="\{\{role >= 3\}\}">([\s\S]*?)<\/view>\s*<\/view>/);
  assert(card, '应有批量操作卡片');
  assert(!/mode="date"/.test(card[1]), '卡片内不应再有目标日期选择框');
  assert(!/一键批量永久闭馆/.test(WXML), '旧的批量闭馆按钮应删除');
});

test('页面：闭馆弹窗两级——先选方式，再选日期区间', () => {
  assert(/showBatch/.test(WXML), '应有弹窗显示状态');
  assert(/batchStep === 'mode'/.test(WXML), '第一步应是选择闭馆方式');
  assert(/batchStep === 'config'/.test(WXML), '第二步应是选择日期');
  assert(/永久闭馆/.test(WXML), '应有「永久闭馆」选项');
  assert(/时间段闭馆/.test(WXML), '应有「时间段闭馆」选项');
  assert(/data-mode="permanent"/.test(WXML) && /data-mode="timed"/.test(WXML), '两个选项应可点选');
  assert(/onPickMode/.test(PAGE_JS), '选择方式后应切换弹窗内容');
  assert(/backToMode/.test(WXML), '应可返回上一步');
  assert(/起始日期/.test(WXML) && /结束日期/.test(WXML), '时间段闭馆应为起止日期两个选择器');
  assert(!/onRangeStartChange/.test(WXML) && !/rangeStart/.test(PAGE_JS), '弹窗内不应再有起止时间选择');
  assert(!/闭馆时段/.test(WXML), '应移除「闭馆时段」输入区');
  assert(/onStartDateChange/.test(WXML) && /onEndDateChange/.test(WXML), '起止日期应可分别选择');
  assert(/endDateMin/.test(WXML), '结束日期不应早于起始日期');
});

test('页面：弹窗提交按方式分发，参数与接口正确', () => {
  assert(/venue\/batch_close_timed/.test(PAGE_JS), '应调用时间段闭馆接口');
  assert(/venue\/batch_close'/.test(PAGE_JS), '应调用永久闭馆接口');
  assert(/start_date: startDate/.test(PAGE_JS) && /end_date: endDate/.test(PAGE_JS), '应提交起止日期参数');
  assert(/结束日期不能早于起始日期/.test(PAGE_JS), '应有日期区间校验');
  assert(/confirmBatch/.test(PAGE_JS), '应有统一确认入口');
  assert(/batchMode === 'timed'/.test(PAGE_JS), '确认时按方式分发');
});

test('页面：时间段闭馆提示文案与需求一致', () => {
  assert(
    WXML.indexOf('所选日期区间内的每一天场次都将不可预约，到达结束日期后自动恢复；已闭馆或者已经设置闭馆的场次自动跳过，重复执行不会报错') >= 0,
    '应展示需求指定的提示文案'
  );
  assert(/上一步/.test(WXML) && /确认闭馆/.test(WXML) && /关闭/.test(WXML), '三个按钮应保留');
});

test('页面：一键全部恢复与一键全部闭馆并列，且二次确认', () => {
  assert(/一键全部恢复/.test(WXML), '应有「一键全部恢复」按钮');
  const row = WXML.match(/class="row batch-actions"[\s\S]*?<\/view>/);
  assert(row, '两个按钮应放在同一行容器内');
  assert(/openBatchClose/.test(row[0]) && /recoverAll/.test(row[0]), '两个按钮应并列在同一行');
  assert(/venue\/recover_all/.test(PAGE_JS), '应调用一键恢复接口');
  assert(/confirmModal\([\s\S]{0,80}一键全部恢复/.test(PAGE_JS), '恢复操作应弹二次确认');
  assert(/确认继续/.test(PAGE_JS), '确认文案应明确不可撤销');
});

test('页面：批量区仅 role>=3 可见，原有场地卡片保持不变', () => {
  assert(/wx:if="\{\{role >= 3\}\}"/.test(WXML), '批量区应仅超管可见');
  assert(/role < 3/.test(PAGE_JS), '方法内应有权限兜底');
  // 原有单场地卡片逻辑不动
  assert(/bindtap="toggle"/.test(WXML), '单场地恢复/闭馆按钮应保留');
  assert(/选择恢复开放时间/.test(WXML), '原有临时闭馆面板应保留');
  assert(/venue\/close'/.test(PAGE_JS), '原有单场地闭馆接口应保留');
  assert(!/closed_ranges/.test(WXML), '卡片区不得展示定时闭馆信息');
  assertEqual(PAGE_JSON.usingComponents, undefined, '页面不应再引入单选组件');
});

test('预约状态：定时闭馆场地在场次上标记 closed，并给出恢复时刻文案', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    mock.seed(config.COLLECTION.venues, {
      _id: 'badminton#1', venue_key: 'badminton#1', venue_type: 'badminton', venue_type_name: '羽毛球场',
      court_no: 1, closed: false, closed_until: 0, closed_dates: [],
      closed_ranges: [{ date: TODAY, start_min: 960, end_min: 1080, end_time: timeUtil.dateMinuteToTimestamp(TODAY, 1080) }],
      update_time: 0,
    });

    const r = await call('reservation/status', { date: TODAY, slot_key: '1700_1810', venue_type: 'badminton' }, 'stu_1');
    assertEqual(r.code, 200, '场次状态查询应成功');
    const hit = r.data.find((x) => x.venue_key === 'badminton#1');
    const free = r.data.find((x) => x.venue_key === 'badminton#2');
    assertEqual(hit.status, 'closed', '时段内该场地应标记为 closed');
    assertEqual(hit.closed_until_text, '18:00', '应提示 18:00 恢复');
    assertEqual(free.status, 'available', '未闭馆场地应保持可约');
  } finally {
    restoreNow();
  }
});

test('页面约束：定时闭馆不回写场地卡片状态（卡片保持原有四种状态）', async () => {
  seedBase();
  try {
    setNow(TODAY, '10:00');
    await call('venue/batch_close_timed', { start_date: D1, end_date: D2 }, 'adm_3');
    const list = await call('venue/list', {}, 'adm_3');
    assertEqual(list.code, 200, '场馆列表应成功');
    const courts = list.data.find((g) => g.venue_type === 'badminton').courts;
    assert(courts.every((c) => c.closed === false), '定时闭馆不应把场地卡片置为闭馆状态');
    assert(courts.every((c) => c.status_text === '开放中'), '卡片文案应保持开放中');
  } finally {
    restoreNow();
  }
});
