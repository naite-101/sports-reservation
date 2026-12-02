/**
 * 公告已读状态共享（miniprogram/utils/notice_read.js）
 *
 * 回归场景：首页公告区有 60 秒缓存，用户在公告页读完一条后返回首页，
 * 首页命中旧缓存仍显示「未读」，与公告页的「已读」不一致。
 * 修复后由本模块统一兜底：旧缓存经 merge 后必须变成已读。
 */
const path = require('path');
const { test, assert, assertEqual } = require('./_lib.js');

const MP = path.resolve(__dirname, '..', 'miniprogram');
const noticeRead = require(path.join(MP, 'utils/notice_read.js'));

test('公告已读：服务端 is_read=true 经 merge 后保持已读', () => {
  const merged = noticeRead.merge([{ _id: 'n1', title: 'a', is_read: true }]);
  assertEqual(merged[0].is_read, true);
});

test('公告已读：首页旧缓存(未读)在本会话读过后 merge 立即变已读', () => {
  // 模拟首页 60 秒缓存：读之前拉到的列表
  const cached = [
    { _id: 'n1', title: '。。', is_read: false },
    { _id: 'n2', title: '测试0.006', is_read: true },
    { _id: 'n3', title: '测试0.0.5', is_read: true },
  ];
  noticeRead.markRead('n1');
  const merged = noticeRead.merge(cached);
  assertEqual(merged[0].is_read, true, '刚读过的公告在首页缓存里也应显示已读');
  assertEqual(merged[1].is_read, true, '其他已读公告不受影响');
  assertEqual(merged[2].is_read, true, '其他已读公告不受影响');
});

test('公告已读：merge 不修改原列表与原对象（缓存可安全复用）', () => {
  const cached = [{ _id: 'n9', title: 'x', is_read: false }];
  noticeRead.markRead('n9');
  const merged = noticeRead.merge(cached);
  assertEqual(cached[0].is_read, false, '原缓存对象不应被就地改写');
  assert(merged !== cached, '应返回新数组');
  assert(merged[0] !== cached[0], '应返回新对象');
});

test('公告已读：未读过的公告不会被误标为已读', () => {
  const merged = noticeRead.merge([
    { _id: 'n100', is_read: false },
    { _id: 'n101' },
  ]);
  assertEqual(merged[0].is_read, false);
  assertEqual(merged[1].is_read, false);
});

test('公告已读：ID 类型不一致（数字/字符串）也能命中', () => {
  noticeRead.markRead(12345);
  assertEqual(noticeRead.isRead('12345'), true);
  assertEqual(noticeRead.merge([{ _id: '12345' }])[0].is_read, true);
});

test('公告已读：空入参与脏数据不报错', () => {
  assertEqual(noticeRead.merge([]), []);
  assertEqual(noticeRead.merge(null), []);
  assertEqual(noticeRead.merge([null])[0], null);
  assertEqual(noticeRead.isRead(undefined), false);
  assertEqual(noticeRead.markRead(''), '');
});
