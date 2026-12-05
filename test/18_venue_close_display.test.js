/**
 * 18_venue_close_display：闭馆状态「显示同步」回归测试
 *
 * 线上问题：场地闭馆页卡片同时显示「开放中」和「已闭馆 2 天」——
 *   closed 只表示“此刻闭馆”，而批量闭馆写的是 closed_dates（日期数组），两者没有合并。
 *
 * 覆盖：
 *  1) venue/list 统一状态：排期闭馆 / 临时闭馆 / 永久闭馆 / 开放中；
 *  2) 恢复开放同时清空 closed_dates，避免卡片仍显示已闭馆；
 *  3) 场地管理场位看板：闭馆场位返回 state=closed 并计入 summary.closed；
 *  4) 临时闭馆按场次红显，恢复后场次恢复正常；
 *  5) 页面静态检查：闭馆样式 / 状态字段已接入。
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
        closed_dates: [],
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

function venueOf(key) {
  return mock.dump(config.COLLECTION.venues).filter((v) => v._id === key)[0];
}

async function courtOf(key) {
  const r = await call('venue/list');
  assertEqual(r.code, 200, 'venue/list 应成功');
  for (const g of r.data) {
    const c = g.courts.filter((x) => x.venue_key === key)[0];
    if (c) return c;
  }
  throw new Error('未找到场地 ' + key);
}

function courtInBoard(res, key) {
  const c = (res.courts || []).filter((x) => x.venue_key === key)[0];
  assert(c, '场位看板应包含 ' + key);
  return c;
}

/* ================= 1. 状态同步（闭馆页卡片） ================= */
t('排期闭馆：venue/list 返回「已闭馆」而非「开放中」，并带具体日期', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');
  const b = await call('venue/batch_close', { date: TOMORROW });
  assertEqual(b.code, 200, '批量闭馆应成功');

  mock.setOpenId('adm_1');
  const c = await courtOf('badminton#1');
  assertEqual(c.closed, true, '有排期闭馆的场地应标记 closed，卡片才会变红');
  assertEqual(c.status_text, '已闭馆', '状态文案不能是“开放中”');
  assertEqual(c.closed_dates, [TOMORROW], '应带出排期闭馆日期');
  assertEqual(c.closed_dates_text, TOMORROW.slice(5), '应给出日期短文案');
  assertEqual(c.closed_until_text, '', '排期闭馆没有恢复时刻');
});

t('临时闭馆 / 永久闭馆 / 过期临时闭馆：状态文案与红色标记一致', async () => {
  seedBase();
  setNow(TODAY, '18:00');
  mock.setOpenId('sup_1');

  const until = timeUtil.dateMinuteToTimestamp(TODAY, 19 * 60 + 35);
  await call('venue/close', { venue_key: 'badminton#1', closed: true, closed_until: until });

  let c = await courtOf('badminton#1');
  assertEqual(c.closed, true);
  assertEqual(c.status_text, '临时闭馆');
  assertEqual(c.closed_until_text, '19:35', '当天应显示时分');

  // 临时闭馆到期：不再显示闭馆，也不残留恢复时刻
  setNow(TODAY, '19:50');
  c = await courtOf('badminton#1');
  assertEqual(c.closed, false, '恢复时刻已过应显示开放');
  assertEqual(c.status_text, '开放中');
  assertEqual(c.closed_until_text, '', '过期不应再展示恢复时刻');

  // 永久闭馆
  mock.setOpenId('sup_1');
  await call('venue/close', { venue_key: 'pingpong#1', closed: true, closed_until: 0 });
  const p = await courtOf('pingpong#1');
  assertEqual(p.closed, true);
  assertEqual(p.status_text, '永久闭馆');
});

t('恢复开放：同时清空排期闭馆，卡片回到「开放中」', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');
  await call('venue/batch_close', { date: TOMORROW });

  mock.setOpenId('sup_1');
  const re = await call('venue/close', { venue_key: 'badminton#1', closed: false, closed_until: 0 });
  assertEqual(re.code, 200, '恢复开放应成功');
  assertEqual(re.data.cleared_closed_dates, 1, '应返回清除的排期天数');
  assertEqual(venueOf('badminton#1').closed_dates, [], '排期闭馆应被清空');
  assertEqual(venueOf('badminton#2').closed_dates, [TOMORROW], '其他场地不受影响');

  mock.setOpenId('adm_1');
  const c = await courtOf('badminton#1');
  assertEqual(c.closed, false);
  assertEqual(c.status_text, '开放中');
  assertEqual(c.closed_dates_text, '', '不应再显示闭馆日期');

  // 闭馆列表也只保留仍有闭馆安排的场地
  mock.setOpenId('sup_1');
  const list = await call('venue/close_list');
  assertEqual(list.code, 200);
  assertEqual(list.data.length, 31, '恢复的场地应移出闭馆列表');
});

t('历史排期日期不再让卡片保持红色', async () => {
  seedBase();
  setNow(TODAY, '10:00');
  mock.seed(config.COLLECTION.venues, {
    _id: 'gym#1', venue_key: 'gym#1', venue_type: 'gym', venue_type_name: '健身房',
    court_no: 1, closed: false, closed_until: 0,
    closed_dates: [timeUtil.addDays(TODAY, -1)], update_time: 0,
  });
  mock.setOpenId('adm_1');
  const c = await courtOf('gym#1');
  assertEqual(c.closed, false, '过去日期的排期闭馆不应再显示红色');
  assertEqual(c.status_text, '开放中');
  assertEqual(c.closed_dates_text, '');
});

/* ================= 2. 场地管理场位看板 ================= */
t('场地管理：排期闭馆当天全部场位显示红色，并计入闭馆统计', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');
  await call('venue/batch_close', { date: TOMORROW });

  mock.setOpenId('adm_1');
  const board = await call('venue_manage/court_board', {
    date: TOMORROW,
    venue_type: 'badminton',
    slot_key: '1820_1930',
  });
  assertEqual(board.code, 200, '场位看板应成功');
  assertEqual(board.data.courts.map((c) => c.state), ['closed', 'closed', 'closed', 'closed', 'closed', 'closed'], '全部场位应为闭馆');
  assertEqual(board.data.summary.closed, 6, '闭馆数应为 6');
  assertEqual(board.data.summary.free, 0, '闭馆不应再算作未预约');
  assertEqual(board.data.summary.total, 6);
  const c1 = courtInBoard(board.data, 'badminton#1');
  assertEqual(c1.state_text, '闭馆');
  assert(c1.closed_detail.indexOf('排期闭馆') >= 0, '应说明闭馆来源，实际：' + c1.closed_detail);

  // 未被排期的日期照常显示未预约
  const todayBoard = await call('venue_manage/court_board', {
    date: TODAY,
    venue_type: 'badminton',
    slot_key: '1820_1930',
  });
  assertEqual(todayBoard.code, 200);
  assertEqual(todayBoard.data.summary.closed, 0, '今天未被排期，不应显示闭馆');
  assertEqual(todayBoard.data.summary.free, 6, '今天全部场位应可管理');
});

t('场地管理：临时闭馆按场次红显，恢复后的场次正常', async () => {
  seedBase();
  setNow(TODAY, '18:00');
  mock.setOpenId('sup_1');
  const until = timeUtil.dateMinuteToTimestamp(TODAY, 19 * 60 + 35);
  await call('venue/close', { venue_key: 'badminton#1', closed: true, closed_until: until });

  mock.setOpenId('adm_1');
  const early = await call('venue_manage/court_board', {
    date: TODAY, venue_type: 'badminton', slot_key: '1820_1930',
  });
  assertEqual(courtInBoard(early.data, 'badminton#1').state, 'closed', '恢复前场次应闭馆');
  assertEqual(early.data.summary.closed, 1);
  assertEqual(early.data.summary.free, 5, '其余 5 片场地仍为未预约');

  const late = await call('venue_manage/court_board', {
    date: TODAY, venue_type: 'badminton', slot_key: '1940_2050',
  });
  assertEqual(courtInBoard(late.data, 'badminton#1').state, 'free', '恢复后场次应正常');
  assertEqual(late.data.summary.closed, 0);
});

/* ================= 3. 页面静态检查 ================= */
t('页面：闭馆卡片用统一状态文案，场地管理有红色闭馆样式', async () => {
  const closeWxml = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.wxml'), 'utf8');
  assert(closeWxml.indexOf('item.statusText') >= 0, '闭馆页应使用服务端统一状态文案');
  assert(closeWxml.indexOf("{{item.closed ? '闭馆中' : '开放中'}}") < 0, '不应再按 closed 二选一硬编码');

  const manageWxml = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.wxml'), 'utf8');
  assert(manageWxml.indexOf('court-item--closed') >= 0, '场地管理应给闭馆场位加红色样式类');
  assert(manageWxml.indexOf('summary.closed') >= 0, '场地管理图例应展示闭馆数');

  const manageWxss = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.wxss'), 'utf8');
  assert(manageWxss.indexOf('.court-item--closed') >= 0, '应补充闭馆场位样式');
  assert(manageWxss.indexOf('.court-label--closed') >= 0, '应补充闭馆文字样式');

  const js = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.js'), 'utf8');
  assert(js.indexOf("ds.state === 'closed'") >= 0, '点击闭馆场位应给出提示');
});

t('场地管理：闭馆场位没有预约时也不会被误报为可签到', async () => {
  seedBase();
  setNow(TODAY, '21:45');
  mock.setOpenId('sup_1');
  await call('venue/batch_close', { date: TOMORROW });

  mock.setOpenId('adm_1');
  const board = await call('venue_manage/court_board', {
    date: TOMORROW, venue_type: 'pingpong', slot_key: '1940_2050',
  });
  const c = courtInBoard(board.data, 'pingpong#2');
  assertEqual(c.res_id, '', '闭馆场位不应带预约 ID');
  assertEqual(c.need_remind, false, '闭馆场位不应出现超时未签到叹号');
  assertEqual(board.data.summary.booked, 0);
  assertEqual(board.data.summary.remind, 0);
});

t('场地管理：应急闭馆时已签到学生仍在看板可见', async () => {
  seedBase();
  const resId = TODAY + '_1820_1930_badminton#1';
  mock.seed(config.COLLECTION.reservations, {
    _id: resId, student_openid: 'stu_A', student_name: '张三', student_no: '2023001',
    date: TODAY, slot_key: '1820_1930', venue_key: 'badminton#1', venue_type: 'badminton',
    court_no: 1, status: 'checked_in', checkin_time: 0, create_time: 0,
  });

  setNow(TODAY, '18:30');
  mock.setOpenId('sup_1');
  const until = timeUtil.dateMinuteToTimestamp(TODAY, 19 * 60 + 35);
  await call('venue/close', { venue_key: 'badminton#1', closed: true, closed_until: until });

  mock.setOpenId('adm_1');
  const board = await call('venue_manage/court_board', {
    date: TODAY, venue_type: 'badminton', slot_key: '1820_1930',
  });
  const c = courtInBoard(board.data, 'badminton#1');
  assertEqual(c.state, 'closed', '闭馆场位仍应显示红色闭馆');
  assertEqual(c.checked_in, true, '已签到状态应保留');
  assertEqual(c.res_id, resId, '已签到预约应保留详情入口');
  assertEqual(c.main.name, '张三', '应带出在场学生信息');
});

t('临时闭馆与排期闭馆并存：状态以临时闭馆为主，详情同时带出排期', async () => {
  seedBase();
  setNow(TODAY, '18:00');
  mock.setOpenId('sup_1');
  await call('venue/batch_close', { date: TOMORROW });
  const until = timeUtil.dateMinuteToTimestamp(TODAY, 19 * 60 + 35);
  await call('venue/close', { venue_key: 'badminton#1', closed: true, closed_until: until });

  mock.setOpenId('adm_1');
  const c = await courtOf('badminton#1');
  assertEqual(c.closed, true);
  assertEqual(c.status_text, '临时闭馆', '临时闭馆优先级更高');
  assertEqual(c.closed_until_text, '19:35');
  assertEqual(c.closed_dates, [TOMORROW], '排期日期仍应保留');
  assert(c.closed_detail.indexOf('排期闭馆') >= 0, '详情应同时说明排期闭馆');
  assert(c.closed_detail.indexOf('19:35') >= 0, '详情应同时说明恢复时刻');
});
