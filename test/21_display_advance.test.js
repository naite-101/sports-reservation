/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 21_display_advance：预约页「提前展示次日」测试
 *
 * 规则：
 *   20:00 起：预约页日期切到次日，可查看场次与空闲场地；
 *   21:30 起：才允许提交预约（bookable=true）；
 *   20:00~21:30 之间提交，后端仍返回 4102（前端置灰只是体验优化）。
 *
 * 覆盖：
 *  1) slot/list 两个时刻的边界（19:59 / 20:00 / 21:29 / 21:30）；
 *  2) 返回字段 bookable / bookable_time_text / display_from_text；
 *  3) 20:00~21:30 提交被拒、21:30 后可提交；
 *  4) 页面静态：bookable 判断、自动刷新定时器、下拉刷新、提示文案。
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
const initData = require(path.join(CF, 'project/init/init_data.js'));
const application = require(path.join(CF, 'framework/core/application.js'));

const REAL_NOW = Date.now;
let fakeNow = REAL_NOW();
function setNow(dateStr, hhmm) {
  const parts = hhmm.split(':').map(Number);
  fakeNow = timeUtil.dateMinuteToTimestamp(dateStr, parts[0] * 60 + parts[1]) + (parts[2] || 0) * 1000;
  Date.now = () => fakeNow;
}
function restoreNow() {
  Date.now = REAL_NOW;
}
function call(route, data, openid) {
  mock.setOpenId(openid || '');
  return application.app(Object.assign({ route: route }, data || {}), {});
}

const TODAY = timeUtil.formatDate(REAL_NOW());
const TOMORROW = timeUtil.addDays(TODAY, 1);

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
  mock.seed(config.COLLECTION.configs, {
    _id: 'open_time',
    key: 'open_time',
    value: config.DEFAULT_OPEN_TIME,
  });
  mock.seed(config.COLLECTION.users, {
    _id: 'stu_1',
    openid: 'stu_1',
    role: 1,
    name: '张三',
    student_no: '2023001',
    phone: '13800000000',
    college: '机械学院',
    info_completed: true,
    status: 1,
    black_until: 0,
    create_time: 0,
    update_time: 0,
  });
}

/* ================= 1. 配置与边界 ================= */
test('提前展示：默认开放 21:30，提前 90 分钟展示 → 20:00', () => {
  assertEqual(config.DEFAULT_OPEN_TIME, { hour: 21, minute: 30 }, '开放时刻应为 21:30');
  assertEqual(config.DISPLAY_ADVANCE_MIN, 90, '提前展示分钟数应为 90');
  const openMin = config.DEFAULT_OPEN_TIME.hour * 60 + config.DEFAULT_OPEN_TIME.minute;
  assertEqual(timeUtil.minToTime(openMin - config.DISPLAY_ADVANCE_MIN), '20:00', '展示时刻应为 20:00');
});

test('提前展示：19:59 展示今天，20:00 切到次日但不可提交', async () => {
  seedBase();
  try {
    setNow(TODAY, '19:59');
    const before = await call('slot/list', {}, 'stu_1');
    assertEqual(before.code, 200, '场次列表应成功');
    assertEqual(before.data.date, TODAY, '19:59 目标日期应为今天');
    assertEqual(before.data.is_today, true, '19:59 应标记今天');
    assertEqual(before.data.bookable, false, '19:59 不可提交');

    setNow(TODAY, '20:00');
    const at = await call('slot/list', {}, 'stu_1');
    assertEqual(at.data.date, TOMORROW, '20:00 目标日期应切到次日');
    assertEqual(at.data.is_today, false, '20:00 不再标记今天');
    assertEqual(at.data.bookable, false, '20:00 只可查看，不可提交');
    assertEqual(at.data.display_from_text, '20:00', '应返回展示时刻文案');
    assertEqual(at.data.bookable_time_text, '21:30', '应返回开放时刻文案');
    assert(at.data.slots.length > 0, '次日场次应可查看');
  } finally {
    restoreNow();
  }
});

test('提前展示：21:29 仍不可提交，21:30 起解锁', async () => {
  seedBase();
  try {
    setNow(TODAY, '21:29');
    const before = await call('slot/list', {}, 'stu_1');
    assertEqual(before.data.date, TOMORROW, '21:29 目标日期为次日');
    assertEqual(before.data.bookable, false, '21:29 仍不可提交');

    setNow(TODAY, '21:30');
    const at = await call('slot/list', {}, 'stu_1');
    assertEqual(at.data.date, TOMORROW, '21:30 目标日期为次日');
    assertEqual(at.data.bookable, true, '21:30 起可提交');
  } finally {
    restoreNow();
  }
});

/* ================= 2. 提交链路 ================= */
test('提前展示：20:00~21:30 提交次日被拒，21:30 后可提交', async () => {
  seedBase();
  try {
    setNow(TODAY, '20:30');
    const early = await call(
      'reservation/create',
      { date: TOMORROW, slot_key: '1820_1930', venue_key: 'badminton#1' },
      'stu_1'
    );
    assertEqual(early.code, appCode.NOT_OPEN_TIME, '20:30 提交应返回未开放 4102');
    assert(/21:30/.test(early.msg || ''), '提示应说明 21:30 开放，实际：' + early.msg);

    setNow(TODAY, '21:30');
    const ok = await call(
      'reservation/create',
      { date: TOMORROW, slot_key: '1820_1930', venue_key: 'badminton#1' },
      'stu_1'
    );
    assertEqual(ok.code, 200, '21:30 起应可正常提交');
  } finally {
    restoreNow();
  }
});

test('提前展示：20:00 后展示的次日场次可查场地状态', async () => {
  seedBase();
  try {
    setNow(TODAY, '20:30');
    const status = await call(
      'reservation/status',
      { date: TOMORROW, slot_key: '1820_1930', venue_type: 'badminton' },
      'stu_1'
    );
    assertEqual(status.code, 200, '场地状态查询应成功');
    assert(status.data.length === 6, '应返回 6 块羽毛球场地');
    assert(
      status.data.every((x) => x.status === 'available'),
      '次日场地应全部可预约（只是暂不能提交）'
    );
  } finally {
    restoreNow();
  }
});

/* ================= 3. 页面静态约束 ================= */
test('页面：20:00 展示次日、21:30 才可提交的交互已接入', () => {
  const wxml = fs.readFileSync(path.join(MP, 'pages/booking/booking.wxml'), 'utf8');
  const js = fs.readFileSync(path.join(MP, 'pages/booking/booking.js'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(MP, 'pages/booking/booking.json'), 'utf8'));

  assert(/bookableTimeText/.test(wxml), '页面应展示开放时刻文案');
  assert(/次日场次已可查看/.test(wxml), '应有「可查看未开放」提示');
  assert(/!bookable/.test(wxml), '提交按钮应受 bookable 控制');
  assert(/displayFromText/.test(wxml), '场次为空时应提示展示时刻');

  assert(/startWatcher/.test(js), '应有跨时刻自动刷新');
  assert(/setInterval/.test(js), '应使用定时器');
  assert(/onPullDownRefresh/.test(js), '应支持下拉刷新');
  assert(/bookable/.test(js), '提交前应校验 bookable');
  assert(json.enablePullDownRefresh === true, '应开启下拉刷新');
});

test('页面：底部文案说明 20:00 可看、21:30 开放', () => {
  const wxml = fs.readFileSync(path.join(MP, 'pages/booking/booking.wxml'), 'utf8');
  assert(wxml.indexOf('20:00 可查看次日场次') >= 0, '应说明 20:00 可查看');
  assert(wxml.indexOf('21:30 开放预约') >= 0, '应说明 21:30 开放');
});
