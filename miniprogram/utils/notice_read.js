/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 公告已读状态（会话内共享）
 *
 * 背景：首页公告区为了少发请求，对 notice/list 做了 60 秒本地缓存；公告页则每次实时拉取。
 * 用户在公告页读完某条再返回首页时，首页命中「读之前」的旧缓存，
 * 于是出现「公告页已读、首页仍显示未读」的割裂（首页点击时的乐观更新也会被该缓存冲掉）。
 *
 * 做法：把本会话已读的公告 ID 收敛到本模块，任何页面渲染列表前都调 merge() 覆盖一次，
 * 即使命中的是旧缓存，也能立即纠正为「已读」；服务端 notice/read 仍负责真正落库。
 */
const readIds = Object.create(null);

function keyOf(id) {
  return id === undefined || id === null ? '' : String(id);
}

/** 标记某条公告已读（本会话内生效） */
function markRead(id) {
  const key = keyOf(id);
  if (key) readIds[key] = true;
  return key;
}

/** 某条公告本会话是否已读 */
function isRead(id) {
  return !!readIds[keyOf(id)];
}

/** 合并已读状态：服务端 is_read 或本会话已读，任一为真即视为已读 */
function merge(list) {
  if (!Array.isArray(list)) return [];
  return list.map((item) => {
    if (!item) return item;
    return Object.assign({}, item, { is_read: !!(item.is_read || isRead(item._id)) });
  });
}

module.exports = {
  markRead: markRead,
  isRead: isRead,
  merge: merge,
};
