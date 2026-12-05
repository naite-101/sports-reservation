/**
 * 15_date_range：场地管理后台「滚动三天窗口」测试
 *
 * 规则（21:30 为日界，过了 21:30 就把次日当作"今天"）：
 *   14 号 00:00~21:30 → 12 / 13 / 14
 *   14 号 21:30~23:59 → 13 / 14 / 15
 *   15 号 00:00~21:30 → 13 / 14 / 15（延续）
 *   15 号 21:30~23:59 → 14 / 15 / 16
 *
 * 覆盖：
 *  1) 窗口算法：21:30 前后、次日凌晨、跨月跨年；
 *  2) 后端数据：窗口内三天都能查到该日期的预约 / 签到人员；
 *  3) 历史日期（前天）的已签到记录仍可见；
 *  4) 页面：日期块点击切换、无原生滚轮、越界拦截；
 *  5) 原有场馆 / 场次筛选与看板结构不变。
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
const YESTERDAY = timeUtil.addDays(TODAY, -1);
const BEFORE_YESTERDAY = timeUtil.addDays(TODAY, -2);

/** 页面纯函数（日期窗口算法），带 Page stub 直接 require */
global.Page = function () {};
const pageMod = require(path.join(MP, 'pages/admin/venue-manage/venue-manage.js'));
const OPEN_MIN = 21 * 60 + 30;

/** 构造某天某时刻的时间戳（本地时区） */
function at(dateStr, hhmm) {
  const p = hhmm.split(':').map(Number);
  const d = new Date(dateStr + 'T00:00:00');
  d.setHours(p[0], p[1], 0, 0);
  return d.getTime();
}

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

  const user = (id, role, name, no) =>
    mock.seed(config.COLLECTION.users, {
      _id: id,
      openid: id,
      role: role,
      name: name,
      student_no: no,
      phone: '1380000000' + no.slice(-1),
      college: '机械学院',
      info_completed: true,
      status: 1,
      black_until: 0,
      create_time: 0,
      update_time: 0,
    });
  user('stu_A', 1, '张三', '2023001');
  user('stu_B', 1, '李四', '2023002');
  user('stu_C', 1, '王五', '2023003');
  user('adm_1', 2, '管理员甲', '9000001');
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

/** 直接落一条预约（构造历史 / 指定日期数据） */
function seedReservation(date, slotKey, venueKey, openid, name, no, status) {
  const v = mock.dump(config.COLLECTION.venues).filter((x) => x._id === venueKey)[0];
  mock.seed(config.COLLECTION.reservations, {
    _id: date + '_' + slotKey + '_' + venueKey,
    student_openid: openid,
    student_name: name,
    student_no: no,
    date: date,
    slot_key: slotKey,
    venue_key: venueKey,
    venue_type: v.venue_type,
    venue_type_name: v.venue_type_name,
    court_no: v.court_no,
    status: status || 'pending',
    checkin_time: 0,
    create_time: timeUtil.now(),
  });
}

const SLOT = '1820_1930';

/* ================= 1. 窗口算法 ================= */
t('三天窗口：21:30 前为 12/13/14，只显示具体日期', async () => {
  const anchor = pageMod.businessDayOf(at('2026-11-14', '16:52'), OPEN_MIN);
  assertEqual(anchor, '2026-11-14', '16:52 业务日仍是当天');

  const tabs = pageMod.buildDateTabs(anchor);
  assertEqual(tabs.map((x) => x.value), ['2026-11-12', '2026-11-13', '2026-11-14'], '应为 12/13/14');
  assertEqual(tabs.map((x) => x.label), ['11-12 周四', '11-13 周五', '11-14 周六'], '日期块显示具体日期');
  assert(
    tabs.every((x) => !/今天|明天|昨天|前天/.test(x.label)),
    '不应出现「今天/明天/昨天/前天」等相对说法'
  );
  assertEqual(tabs[0].sub, undefined, '不应再有副标题行');

  const edge = pageMod.businessDayOf(at('2026-11-14', '20:59'), OPEN_MIN);
  assertEqual(edge, '2026-11-14', '20:59 未跨日界');
});

t('三天窗口：21:30 后右移为 13/14/15', async () => {
  const anchor = pageMod.businessDayOf(at('2026-11-14', '21:30'), OPEN_MIN);
  assertEqual(anchor, '2026-11-15', '21:30 业务日切到次日');

  const tabs = pageMod.buildDateTabs(anchor);
  assertEqual(tabs.map((x) => x.value), ['2026-11-13', '2026-11-14', '2026-11-15'], '应为 13/14/15');
  assertEqual(tabs.map((x) => x.label), ['11-13 周五', '11-14 周六', '11-15 周日']);

  const late = pageMod.businessDayOf(at('2026-11-14', '23:59'), OPEN_MIN);
  assertEqual(late, '2026-11-15', '23:59 仍属次日业务日');
});

t('三天窗口：次日凌晨延续同一窗口，再来一晚继续右移', async () => {
  const early = pageMod.businessDayOf(at('2026-11-15', '00:30'), OPEN_MIN);
  assertEqual(early, '2026-11-15');
  assertEqual(
    pageMod.buildDateTabs(early).map((x) => x.value),
    ['2026-11-13', '2026-11-14', '2026-11-15'],
    '凌晨不应跳回 12/13/14'
  );

  const next = pageMod.businessDayOf(at('2026-11-15', '21:30'), OPEN_MIN);
  assertEqual(next, '2026-11-16');
  assertEqual(
    pageMod.buildDateTabs(next).map((x) => x.value),
    ['2026-11-14', '2026-11-15', '2026-11-16']
  );
});

t('三天窗口：跨月跨年正确进位', async () => {
  const y = pageMod.businessDayOf(at('2026-12-31', '21:30'), OPEN_MIN);
  assertEqual(y, '2027-01-01', '跨年应进位到次年');
  const tabs = pageMod.buildDateTabs(y);
  assertEqual(tabs.map((x) => x.value), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assertEqual(tabs.map((x) => x.label), ['12-30 周三', '12-31 周四', '01-01 周五']);

  const m = pageMod.businessDayOf(at('2026-11-30', '21:40'), OPEN_MIN);
  assertEqual(m, '2026-12-01', '跨月应进位');
  assertEqual(
    pageMod.buildDateTabs(m).map((x) => x.value),
    ['2026-11-29', '2026-11-30', '2026-12-01']
  );
  assertEqual(
    pageMod.buildDateTabs(m).map((x) => x.label),
    ['11-29 周日', '11-30 周一', '12-01 周二']
  );
});

/* ================= 2. 窗口内三天都能查 ================= */
t('三天窗口：看板可按窗口内任意一天返回对应预约', async () => {
  seedBase();
  setNow(TODAY, '16:52');

  seedReservation(BEFORE_YESTERDAY, SLOT, 'badminton#1', 'stu_A', '张三', '2023001');
  seedReservation(YESTERDAY, SLOT, 'badminton#2', 'stu_B', '李四', '2023002');
  seedReservation(TODAY, SLOT, 'badminton#3', 'stu_C', '王五', '2023003');

  mock.setOpenId('adm_1');
  const days = [BEFORE_YESTERDAY, YESTERDAY, TODAY];
  const names = ['张三', '李四', '王五'];

  for (let i = 0; i < days.length; i++) {
    const r = await call('venue_manage/court_board', {
      date: days[i], venue_type: 'badminton', slot_key: SLOT,
    });
    assertEqual(r.code, 200, days[i] + ' 应可查询');
    assertEqual(r.data.summary.booked, 1, days[i] + ' 应有 1 条预约');
    const taken = r.data.courts.filter((c) => c.state !== 'free')[0];
    assertEqual(taken.main.name, names[i], days[i] + ' 应带出对应预约人');
    assertEqual(taken.res_id.slice(0, 10), days[i], '预约ID应属该日期');
  }
});

t('三天窗口：历史日期已签到记录仍可见，签到信息完整', async () => {
  seedBase();
  setNow(TODAY, '16:52');

  seedReservation(BEFORE_YESTERDAY, SLOT, 'gym#1', 'stu_A', '张三', '2023001', 'checked_in');
  mock.seed(config.COLLECTION.checkin_records, {
    _id: BEFORE_YESTERDAY + '_' + SLOT + '_gym#1',
    res_id: BEFORE_YESTERDAY + '_' + SLOT + '_gym#1',
    date: BEFORE_YESTERDAY,
    slot_key: SLOT,
    venue_key: 'gym#1',
    venue_type: 'gym',
    venue_type_name: '健身房',
    court_no: 1,
    student_openid: 'stu_A',
    student_name: '张三',
    student_no: '2023001',
    companions: [{ name: '李四', phone: '13800000002' }],
    admin_openid: 'adm_1',
    admin_name: '管理员甲',
    checkin_source: 'admin_portal',
    early_checkin: false,
    checkin_time: at(BEFORE_YESTERDAY, '18:05'),
  });

  mock.setOpenId('adm_1');
  const board = await call('venue_manage/court_board', {
    date: BEFORE_YESTERDAY, venue_type: 'gym', slot_key: SLOT,
  });
  assertEqual(board.code, 200);
  const court = board.data.courts.filter((c) => c.venue_key === 'gym#1')[0];
  assertEqual(court.state, 'checked', '前天应显示已签到');
  assertEqual(court.main.name, '张三');

  const detail = await call('venue_manage/reservation_detail', { res_id: court.res_id });
  assertEqual(detail.code, 200, '历史记录详情应可查看');
  assertEqual(detail.data.checked_in, true);
  assertEqual(detail.data.companions.length, 1, '附属人员信息应完整');
  assertEqual(detail.data.checked_by, '管理员甲');
});

t('三天窗口：窗口外无数据，普通用户仍被拒', async () => {
  seedBase();
  setNow(TODAY, '16:52');
  mock.setOpenId('adm_1');

  const out = await call('venue_manage/court_board', {
    date: timeUtil.addDays(TODAY, -5), venue_type: 'badminton', slot_key: SLOT,
  });
  assertEqual(out.code, 200);
  assertEqual(out.data.summary.booked, 0, '窗口外无数据');

  mock.setOpenId('stu_A');
  const deny = await call('venue_manage/court_board', {
    date: YESTERDAY, venue_type: 'badminton', slot_key: SLOT,
  });
  assertEqual(deny.code, appCode.NO_RIGHT, '普通用户应被拒');
});

/* ================= 3. 页面与交互 ================= */
t('页面：日期块点击切换，无原生滚轮，越界拦截', async () => {
  const wxml = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.wxml'), 'utf8');
  const js = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.js'), 'utf8');

  assert(wxml.indexOf('date-chips') >= 0, '应有日期切换块');
  assert(wxml.indexOf('bind:tap="onDateTap"') >= 0, '日期块应可点击切换');
  assert(wxml.indexOf('mode="date"') < 0, '不应再使用原生日期滚轮');

  assert(js.indexOf('businessDayOf') >= 0, '应有业务日算法');
  assert(js.indexOf('businessDay()') >= 0, '页面应使用业务日');
  assert(/const start = util\.addDays\(anchor, -2\);/.test(js), '窗口应从锚点前两天开始');
  assert(/if \(date < minDate\) date = minDate;/.test(js), '越界应回落');
  assert(js.indexOf('仅支持查看最近三天') >= 0, '应拦截越界日期');

  assert(wxml.indexOf('venue-tabs') >= 0, '场馆标签应保留');
  assert(wxml.indexOf('slot-chip') >= 0, '场次标签应保留');
  assert(wxml.indexOf('court-grid') >= 0, '场位网格应保留');
});

t('页面：后台签到仍只放开当日与次日，历史日期不可签到', async () => {
  const js = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.js'), 'utf8');
  assert(/date > util\.addDays\(today, 1\)/.test(js), '次日之后应拦截');
  assert(/date < today/.test(js), '历史日期应拦截');
  assert(js.indexOf('仅可对当日或次日预约发起后台签到') >= 0);
});

t('页面：无预约场次给出切换提示，不新增布局块', async () => {
  const wxml = fs.readFileSync(path.join(MP, 'pages/admin/venue-manage/venue-manage.wxml'), 'utf8');
  assert(wxml.indexOf('该场次暂无预约，可切换上方场次查看其他时段') >= 0, '空场次应有引导文案');
  assertEqual((wxml.match(/class="bottom-tip"/g) || []).length, 1, '不应新增提示节点');
});
