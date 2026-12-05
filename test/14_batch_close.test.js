/**
 * 14_batch_close：闭馆页「一键批量永久闭馆」增量功能测试
 *
 * 覆盖：
 *  1) 权限：仅超级管理员可调用，学生 / 普通管理员被拒（4003）；
 *  2) 按日期生效：只锁定所选日期，其他日期照常开放；
 *  3) 幂等：重复执行跳过已闭馆场地，不报错、不重复写入；
 *  4) 已永久闭馆的场地自动跳过；
 *  5) 预约联动：所选日期的 pending 预约取消，其他日期保留；
 *  6) 日志：action=batch_close_date，记录操作人 / 时间 / 目标日期；
 *  7) 原有单场次闭馆功能不受影响；
 *  8) 页面：入口在闭馆页内、按钮按 role 显示、确认文案齐备。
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
const ReservationService = require(path.join(CF, 'project/service/reservation_service.js'));
const VenueService = require(path.join(CF, 'project/service/venue_service.js'));
const closeUtil = require(path.join(CF, 'project/service/venue_close_util.js'));
const initData = require(path.join(CF, 'project/init/init_data.js'));
const application = require(path.join(CF, 'framework/core/application.js'));

/* ---------------- 时钟控制 ---------------- */
const REAL_NOW = Date.now;
let fakeNow = REAL_NOW();

function setNow(dateStr, hhmmss) {
  const parts = hhmmss.split(':').map(Number);
  fakeNow = timeUtil.dateMinuteToTimestamp(dateStr, parts[0] * 60 + parts[1]) + (parts[2] || 0) * 1000;
  Date.now = () => fakeNow;
}
function restoreNow() {
  Date.now = REAL_NOW;
}

const TODAY = timeUtil.formatDate(REAL_NOW());
const TOMORROW = timeUtil.addDays(TODAY, 1);

/** 全部场地总数（羽毛球 6 + 乒乓球 6 + 健身房 20） */
const VENUE_TOTAL = Object.keys(config.VENUE_TYPES).reduce(
  (sum, t) => sum + (config.VENUE_TYPES[t].count || 0),
  0
);

function t(name, fn) {
  test(name, async () => {
    try {
      await fn();
    } finally {
      restoreNow();
    }
  });
}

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
        update_time: 0,
      });
    }
  }
  mock.seed(config.COLLECTION.configs, {
    _id: 'open_time',
    key: 'open_time',
    value: config.DEFAULT_OPEN_TIME,
  });

  const user = (id, role, name) =>
    mock.seed(config.COLLECTION.users, {
      _id: id,
      openid: id,
      role: role,
      name: name,
      student_no: '2023001',
      phone: '13800000000',
      college: '机械学院',
      info_completed: true,
      status: 1,
      black_until: 0,
      create_time: 0,
      update_time: 0,
    });
  user('stu_A', 1, '张三');
  user('adm_1', 2, '管理员甲');
  user('sup_1', 3, '超级管理员');
}

function call(route, data) {
  return application.app(Object.assign({ route: route }, data || {}), {});
}

function userOf(id) {
  return mock.dump(config.COLLECTION.users).filter((u) => u._id === id)[0];
}

async function book(openid, opts) {
  return await new ReservationService().create(openid, userOf(openid), opts);
}

function venueOf(key) {
  return mock.dump(config.COLLECTION.venues).filter((v) => v._id === key)[0];
}

function closedDatesOf(key) {
  return venueOf(key).closed_dates || [];
}

function logsOf(action) {
  return mock
    .dump(config.COLLECTION.operation_logs)
    .filter((l) => l.action === action);
}

/* ================= 1. 权限 ================= */
t('批量闭馆：学生与普通管理员被拒，仅超级管理员可用', async () => {
  seedBase();

  mock.setOpenId('stu_A');
  const deny1 = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(deny1.code, appCode.NO_RIGHT, '学生应被拒绝');

  mock.setOpenId('adm_1');
  const deny2 = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(deny2.code, appCode.NO_RIGHT, '普通管理员无闭馆页入口，也应被拒绝');

  mock.setOpenId('sup_1');
  const ok = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(ok.code, 200, '超级管理员应放行');
  assertEqual(ok.data.date, TOMORROW);
  assertEqual(ok.data.total, VENUE_TOTAL, '应覆盖全部场地');
  assertEqual(ok.data.closed, VENUE_TOTAL, '首次执行为全部场地写入闭馆');
  assertEqual(ok.data.skipped, 0, '首次执行无跳过');
});

/* ================= 2. 按日期生效 + 幂等 ================= */
t('批量闭馆：只锁定所选日期，重复执行跳过不报错', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');

  const r1 = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(r1.code, 200);

  // 全部场地都只多出 TOMORROW 这一天
  const venues = mock.dump(config.COLLECTION.venues);
  assertEqual(venues.length, VENUE_TOTAL);
  venues.forEach((v) => {
    assertEqual(v.closed_dates, [TOMORROW], v.venue_key + ' 应只闭馆所选日期');
    assertEqual(v.closed, false, v.venue_key + ' 场地级 closed 不应被改动');
    assertEqual(v.closed_until, 0, v.venue_key + ' closed_until 不应被改动');
  });

  // 重复执行：全部跳过，不重复写入、不报错
  const r2 = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(r2.code, 200, '重复执行不应报错');
  assertEqual(r2.data.closed, 0, '已闭馆场地应全部跳过');
  assertEqual(r2.data.skipped, VENUE_TOTAL);
  assertEqual(closedDatesOf('gym#1'), [TOMORROW], '日期不应重复写入');

  // 换一天再关：两个日期并存，互不覆盖
  const r3 = await call('venue/batch_close', { date: TODAY });
  assertEqual(r3.code, 200);
  assertEqual(r3.data.closed, VENUE_TOTAL);
  assertEqual(closedDatesOf('gym#20'), [TOMORROW, TODAY].sort(), '两天都应记录且有序');
});

/* ================= 3. 已永久闭馆的场地跳过 ================= */
t('批量闭馆：场地本身已永久闭馆时自动跳过', async () => {
  seedBase();
  mock.setOpenId('sup_1');

  const one = await call('venue/close', { venue_key: 'badminton#1', closed: true, closed_until: 0 });
  assertEqual(one.code, 200, '原单场永久闭馆仍可正常使用');

  const r = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(r.code, 200);
  assertEqual(r.data.closed, VENUE_TOTAL - 1, '已永久闭馆的场地应跳过');
  assertEqual(r.data.skipped, 1);
  assertEqual(venueOf('badminton#1').closed, true, '原永久闭馆状态保持不变');
  assertEqual(closedDatesOf('badminton#1'), [], '跳过的场地不写入日期');
  assertEqual(closedDatesOf('badminton#2'), [TOMORROW]);
});

/* ================= 4. 闭馆判定与预约联动 ================= */
t('批量闭馆：所选日期不可预约，其他日期照常，已约订单同步取消', async () => {
  seedBase();

  // 10:00 只能约今天：先占住今天的一片场地
  setNow(TODAY, '10:00');
  const todayBook = await book('stu_A', { date: TODAY, slot_key: '1820_1930', venue_key: 'badminton#1' });
  assert(todayBook && todayBook.res_id, '今日预约应成功');

  // 21:40 起可约明天：占住两片羽毛球场地
  setNow(TODAY, '21:40');
  const t1 = await book('stu_A', { date: TOMORROW, slot_key: '1820_1930', venue_key: 'badminton#2' });
  const t2 = await book('stu_A', { date: TOMORROW, slot_key: '1940_2050', venue_key: 'badminton#3' });
  assert(t1.res_id && t2.res_id, '明日预约应成功');

  // 超管一键关闭明天
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');
  const r = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(r.code, 200);
  assertEqual(r.data.cancelled, 2, '明天两条预约应被联动取消');

  // 预约流水：明天两条 cancelled，今天的 pending 保留
  const records = mock.dump(config.COLLECTION.reservation_records);
  const recTomorrow = records.filter((x) => x.date === TOMORROW);
  assertEqual(recTomorrow.length, 2);
  recTomorrow.forEach((x) => {
    assertEqual(x.status, 'cancelled', '所选日期的预约应取消');
    assertEqual(x.cancel_reason, 'venue_closed', '取消原因应为闭馆');
  });
  const recToday = records.filter((x) => x.date === TODAY);
  assertEqual(recToday.length, 1);
  assertEqual(recToday[0].status, 'pending', '其他日期的预约不受影响');

  // 实时占用表：明天两条已释放，今天一条仍在
  const live = mock.dump(config.COLLECTION.reservations);
  assertEqual(live.filter((x) => x.date === TOMORROW).length, 0, '占用应释放');
  assertEqual(live.filter((x) => x.date === TODAY).length, 1, '今天的占用应保留');

  // 判定入口：所选日期永久锁定，其他日期放行
  const slot = initData.TIME_SLOTS.filter((s) => s.slot_key === '1820_1930')[0];
  const blockedTomorrow = closeUtil.evaluateSlot(venueOf('badminton#4'), TOMORROW, slot, timeUtil.now());
  assertEqual(blockedTomorrow.blocked, true, '所选日期应锁定');
  assertEqual(blockedTomorrow.permanent, true, '日期闭馆不自动恢复');
  assertEqual(blockedTomorrow.date_closed, true);
  const openToday = closeUtil.evaluateSlot(venueOf('badminton#4'), TODAY, slot, timeUtil.now());
  assertEqual(openToday.blocked, false, '其他日期应照常开放');

  // 再次预约明天 → 闭馆拦截
  mock.setOpenId('stu_A');
  let closedErr = null;
  try {
    await book('stu_A', { date: TOMORROW, slot_key: '1820_1930', venue_key: 'badminton#4' });
  } catch (e) {
    closedErr = e;
  }
  assert(closedErr, '闭馆日期应无法预约');
  assertEqual(closedErr.code, appCode.VENUE_CLOSED, '应返回场地闭馆错误码');
});

/* ================= 5. 日志与参数校验 ================= */
t('批量闭馆：写入操作日志并校验目标日期', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');

  await call('venue/batch_close', { date: TOMORROW });
  const logs = logsOf('batch_close_date');
  assertEqual(logs.length, 1, '应写入一条批量闭馆日志');
  assertEqual(logs[0].module, 'venue_close', '归属闭馆模块');
  assertEqual(logs[0].operator_openid, 'sup_1', '记录操作人');
  assertEqual(logs[0].operator_name, '超级管理员');
  assertEqual(logs[0].detail.date, TOMORROW, '记录目标日期');
  assertEqual(logs[0].detail.total, VENUE_TOTAL);
  assertEqual(logs[0].detail.closed, VENUE_TOTAL);
  assert(logs[0].create_time > 0, '记录操作时间');
  assert(logs[0].target_desc.indexOf(TOMORROW) >= 0, '摘要应含目标日期');

  const bad = await call('venue/batch_close', { date: '2026/11/14' });
  assertEqual(bad.code, appCode.DATA, '非法日期应提示参数错误');
  const empty = await call('venue/batch_close', {});
  assertEqual(empty.code !== 200, true, '缺少日期应被拒绝');
});

/* ================= 6. 原有单场闭馆不受影响 ================= */
t('原有单场闭馆：临时闭馆与恢复开放逻辑保持不变', async () => {
  seedBase();
  setNow(TODAY, '10:00');
  mock.setOpenId('sup_1');

  const until = timeUtil.dateMinuteToTimestamp(TODAY, 19 * 60 + 35);
  const c = await call('venue/close', { venue_key: 'badminton#5', closed: true, closed_until: until });
  assertEqual(c.code, 200, '临时闭馆应成功');
  assertEqual(venueOf('badminton#5').closed, true);
  assertEqual(venueOf('badminton#5').closed_until, until);
  assertEqual(closedDatesOf('badminton#5'), [], '单场闭馆不写日期字段');

  // 恢复时刻之后再开始的场次可约，之前的仍锁定（原有窗口规则）
  const s1820 = initData.TIME_SLOTS.filter((s) => s.slot_key === '1820_1930')[0];
  const s1940 = initData.TIME_SLOTS.filter((s) => s.slot_key === '1940_2050')[0];
  const v = venueOf('badminton#5');
  assertEqual(closeUtil.evaluateSlot(v, TODAY, s1820, timeUtil.now()).blocked, true, '恢复前场次仍闭馆');
  assertEqual(closeUtil.evaluateSlot(v, TODAY, s1940, timeUtil.now()).blocked, false, '恢复后场次可约');

  // 恢复到 open 时不残留日期闭馆
  const re = await call('venue/close', { venue_key: 'badminton#5', closed: false, closed_until: 0 });
  assertEqual(re.code, 200);
  assertEqual(venueOf('badminton#5').closed, false);
});

/* ================= 7. 页面与路由 ================= */
t('页面：批量入口在闭馆页内，按 role 显示，无新增独立入口', async () => {
  const wxml = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.wxml'), 'utf8');
  const js = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.js'), 'utf8');
  const wxss = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.wxss'), 'utf8');
  const appJson = fs.readFileSync(path.join(MP, 'app.json'), 'utf8');

  assert(wxml.indexOf('一键全部闭馆') >= 0, '闭馆页应有一键全部闭馆按钮');
  assert(wxml.indexOf('一键全部恢复') >= 0, '闭馆页应有一键全部恢复按钮');
  assert(wxml.indexOf('wx:if="{{role >= 3}}"') >= 0, '按钮需按权限显示');
  assert(js.indexOf('全部场次设置为永久闭馆') >= 0, '确认弹窗文案需齐备');
  assert(wxml.indexOf('mode="date"') >= 0, '应有目标日期选择');
  assert(js.indexOf('venue/batch_close') >= 0, '应调用批量闭馆接口');
  assert(js.indexOf("role < 3") >= 0, '应有前端权限兜底');
  assert(wxss.indexOf('.sheet') >= 0 && wxss.indexOf('.mode-option') >= 0, '弹窗样式应已补充');

  // 不新增独立入口：闭馆页仍是原路径，管理后台没有新增 cell
  const adminWxml = fs.readFileSync(path.join(MP, 'pages/admin/admin.wxml'), 'utf8');
  assert(adminWxml.indexOf('batch') < 0, '管理后台不应新增批量闭馆独立入口');
  assertEqual(
    appJson.split('\n').filter((l) => l.indexOf('pages/admin/venue-close') >= 0).length,
    1,
    '不应新增页面注册'
  );

  // 原有闭馆 UI 保留
  assert(wxml.indexOf('showClosePanel') >= 0, '原临时闭馆面板应保留');
  assert(wxml.indexOf('data-closed') >= 0, '原单场闭馆按钮应保留');
});

t('路由：venue/batch_close 已注册且限定 role 3', async () => {
  const routeSrc = fs.readFileSync(path.join(CF, 'config/route.js'), 'utf8');
  assert(
    routeSrc.indexOf("'venue/batch_close': { controller: 'venue_controller', action: 'batchCloseDate', role: 3 }") >= 0,
    '批量闭馆路由应为 role 3'
  );

  const logSrc = fs.readFileSync(path.join(MP, 'pages/admin/logs/logs.js'), 'utf8');
  assert(logSrc.indexOf('batch_close_date') >= 0, '日志页应有批量闭馆动作文案');
});
