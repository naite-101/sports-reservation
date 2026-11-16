/**
 * 13_support：联系客服（全局单条客服 QQ 配置）
 *
 * 覆盖：
 *  1) 默认未配置时返回空字符串；
 *  2) 权限：普通用户/普通管理员不可修改（4003），超管(3)、人事(4)可修改；
 *  3) 保存后全局生效，configs 集合始终只有一条 customer_qq 记录；
 *  4) QQ 号格式校验；
 *  5) 写操作日志；
 *  6) 页面注册与「我的」入口存在、修改入口仅 role>=3 渲染。
 */
const path = require('path');
const fs = require('fs');
const { test, assert, assertEqual } = require('./_lib.js');
const mock = require('./_mock_cloud.js');

const ROOT = path.resolve(__dirname, '..');
const CF = path.join(ROOT, 'cloudfunctions', 'cloud');

const config = require(path.join(CF, 'config/config.js'));
const appCode = require(path.join(CF, 'framework/core/app_code.js'));
const application = require(path.join(CF, 'framework/core/application.js'));

function call(route, data) {
  return application.app(Object.assign({ route: route }, data || {}), {});
}

function seedUsers() {
  mock.reset();
  mock.setOpenId('');
  const user = (id, role, name) =>
    mock.seed(config.COLLECTION.users, {
      _id: id,
      openid: id,
      role: role,
      name: name,
      info_completed: true,
      status: 1,
      black_until: 0,
      create_time: 0,
      update_time: 0,
    });
  user('stu_1', 1, '张三');
  user('adm_2', 2, '普通管理员');
  user('adm_3', 3, '超级管理员');
  user('hr_4', 4, '人事管理员');
}

function qqConfigs() {
  return mock.dump(config.COLLECTION.configs).filter((c) => c._id === 'customer_qq');
}

/* ================= 1. 默认值 ================= */
test('联系客服：未配置时返回空 QQ（匿名也可读取）', async () => {
  seedUsers();
  const r = await call('support/customer_qq');
  assertEqual(r.code, 200, '读取客服 QQ 应成功');
  assertEqual(r.data.qq, '', '未配置时应返回空字符串');
  assertEqual(qqConfigs().length, 0, '未保存前不产生配置记录');
});

/* ================= 2. 权限 ================= */
test('联系客服：普通用户与普通管理员不可修改（4003）', async () => {
  seedUsers();

  mock.setOpenId('stu_1');
  const r1 = await call('support/customer_qq_set', { qq: '10001' });
  assertEqual(r1.code, appCode.NO_RIGHT, '普通用户应无权限');

  mock.setOpenId('adm_2');
  const r2 = await call('support/customer_qq_set', { qq: '10001' });
  assertEqual(r2.code, appCode.NO_RIGHT, '普通管理员应无权限');

  assertEqual(qqConfigs().length, 0, '无权限时不得写入配置');
});

test('联系客服：超管保存后全局生效，普通用户读到最新号码', async () => {
  seedUsers();

  mock.setOpenId('adm_3');
  const save = await call('support/customer_qq_set', { qq: '10001' });
  assertEqual(save.code, 200, '超管保存应成功');
  assertEqual(save.data.qq, '10001');

  mock.setOpenId('stu_1');
  const read = await call('support/customer_qq');
  assertEqual(read.data.qq, '10001', '普通用户应读到最新号码');

  const rows = qqConfigs();
  assertEqual(rows.length, 1, 'configs 中只能有一条 customer_qq 记录');
  assertEqual(rows[0].key, 'customer_qq');
  assertEqual(rows[0].value.qq, '10001');
});

test('联系客服：人事管理员可修改，重复保存仍为单条记录', async () => {
  seedUsers();

  mock.setOpenId('hr_4');
  const r1 = await call('support/customer_qq_set', { qq: '12345678' });
  assertEqual(r1.code, 200, '人事管理员保存应成功');
  const r2 = await call('support/customer_qq_set', { qq: '87654321' });
  assertEqual(r2.code, 200, '再次保存应覆盖旧值');

  mock.setOpenId('stu_1');
  const read = await call('support/customer_qq');
  assertEqual(read.data.qq, '87654321', '应读取最新保存的号码');
  assertEqual(qqConfigs().length, 1, '重复保存不得产生多条记录');
  assertEqual(mock.size(config.COLLECTION.configs), 1, '配置表应只有一条记录');
});

/* ================= 3. 校验与日志 ================= */
test('联系客服：QQ 号格式校验（5~12 位数字、首位不为 0）', async () => {
  seedUsers();
  mock.setOpenId('adm_3');

  const bad = ['1234', '012345', 'abcdef', '1234567890123', '123-456'];
  for (const q of bad) {
    const r = await call('support/customer_qq_set', { qq: q });
    assertEqual(r.code, appCode.DATA, '非法 QQ 应被拒绝：' + q);
  }
  assertEqual(qqConfigs().length, 0, '校验失败不得写入配置');

  const okMin = await call('support/customer_qq_set', { qq: '10001' });
  assertEqual(okMin.code, 200, '5 位 QQ 应允许');
  const okMax = await call('support/customer_qq_set', { qq: '123456789012' });
  assertEqual(okMax.code, 200, '12 位 QQ 应允许');
});

test('联系客服：修改写入操作日志（config / set_config）', async () => {
  seedUsers();
  mock.setOpenId('adm_3');
  await call('support/customer_qq_set', { qq: '10001' });

  const logs = mock.dump(config.COLLECTION.operation_logs).filter((l) => l.target_desc === 'customer_qq');
  assertEqual(logs.length, 1, '应写入 1 条操作日志');
  assertEqual(logs[0].module, 'config');
  assertEqual(logs[0].action, 'set_config');
  assertEqual(logs[0].detail.qq, '10001');
  assertEqual(logs[0].operator_name, '超级管理员');
});

/* ================= 4. 入口与页面 ================= */
test('联系客服：页面已注册、我的页面有入口、修改区仅管理员渲染', async () => {
  const mp = path.join(ROOT, 'miniprogram');
  const appJson = JSON.parse(fs.readFileSync(path.join(mp, 'app.json'), 'utf8'));
  assert(appJson.pages.indexOf('pages/support/support') >= 0, 'app.json 需注册联系客服页面');

  const mineWxml = fs.readFileSync(path.join(mp, 'pages/mine/mine.wxml'), 'utf8');
  assert(/联系客服/.test(mineWxml), '我的页面需有「联系客服」菜单');
  assert(mineWxml.indexOf('goSupport') >= 0, '菜单需绑定 goSupport');

  const mineJs = fs.readFileSync(path.join(mp, 'pages/mine/mine.js'), 'utf8');
  assert(/goSupport\s*\(\)/.test(mineJs), 'mine.js 需有 goSupport 跳转');

  const supportWxml = fs.readFileSync(path.join(mp, 'pages/support/support.wxml'), 'utf8');
  assert(/wx:if="\{\{role >= 3\}\}"/.test(supportWxml), '修改区需仅对 role>=3 渲染');
  assert(/selectable="\{\{true\}\}"/.test(supportWxml), 'QQ 号码需支持长按选择复制');

  const routes = require(path.join(CF, 'config/route.js'));
  assertEqual(routes['support/customer_qq_set'].role, 3, '修改路由最低角色应为超管');
  assertEqual(routes['support/customer_qq'].role, 0, '查询路由应公开');
});
