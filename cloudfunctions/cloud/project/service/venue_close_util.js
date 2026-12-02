/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * 场地闭馆判定工具（后端唯一判定入口）
 *
 * 本次修复的 Bug：
 *   旧逻辑拿「闭馆恢复时间 vs 当前时间」判断（closed_until > now 就算闭馆），
 *   恢复时间还没到，就把该场地当天所有场次一起置灰，与场次起止时间无关。
 *   正确逻辑：拿「场次开始时间 vs 闭馆恢复时间」判断，恢复之后才开始的场次应正常可约。
 *
 * 数据语义（venues 表，一条场地一条闭馆记录）：
 *   closed=false                   → 无闭馆记录
 *   closed=true,  closed_until<=0  → 永久闭馆（需管理员手动恢复）
 *   closed=true,  closed_until>0   → 临时闭馆，closed_until 为「恢复开放时刻」
 *
 * 判定规则（逐条遍历闭馆记录，对比场次起止时间与恢复时刻）：
 *   1) 恢复时刻已过（now >= until）    → 该条记录失效，自动解除闭馆
 *   2) 场次开始时间 >= 恢复时刻        → 场次在恢复之后才开始，可预约
 *   3) 场次开始时间 <  恢复时刻        → 场次落在闭馆时段内，保持锁定
 *   永久闭馆没有恢复时刻 → 任何日期、任何场次都锁定。
 *
 * 示例（恢复时间 19:35，当天 19:40-20:50 场次）：
 *   18:20-19:30 → 开始 18:20 < 19:35 → 闭馆锁定
 *   19:40-20:50 → 开始 19:40 ≥ 19:35 → 可预约 ✓
 */
const timeUtil = require('../../framework/utils/time_util.js');

/** 恢复时刻统一转正整数时间戳；0 / 负数 / 非法值都视为「无恢复时刻（永久）」 */
function toTimestamp(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 把场地的闭馆信息规范成「闭馆记录」数组。
 * 目前 venues 表一条场地最多一条记录；若后续扩展为多条闭馆窗口，
 * 只需在这里追加记录，下面的判定/联动取消逻辑无需改动。
 */
function closureRecords(venue) {
  if (!venue || !venue.closed) return [];
  const until = toTimestamp(venue.closed_until);
  return [{ until: until, permanent: until <= 0 }];
}

/**
 * 定时时段闭馆：把 venues.closed_ranges 归一化成可用记录。
 * 只保留结构完整（日期合法、起止分钟合法且结束晚于开始）的记录，脏数据直接忽略，不阻断判定。
 */
function timedRanges(venue) {
  const list = venue && Array.isArray(venue.closed_ranges) ? venue.closed_ranges : [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || typeof r.date !== 'string') continue;
    const start = Number(r.start_min);
    const end = Number(r.end_min);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || end <= start || end > 1440) continue;
    out.push({
      date: r.date,
      start_min: start,
      end_min: end,
      end_time: toTimestamp(r.end_time) || timeUtil.dateMinuteToTimestamp(r.date, end),
    });
  }
  return out;
}

/**
 * 判定某场次是否被闭馆拦截
 * @param {object} venue 场地（closed / closed_until / closed_dates / closed_ranges）
 * @param {string} date  场次日期 YYYY-MM-DD
 * @param {object} slot  场次（{ start_min, end_min }，来自 TimeSlotModel 或 parseSlotKey）
 * @param {number} now   当前毫秒时间戳
 * @returns {{blocked:boolean, permanent:boolean, until:number, slot_start:number, slot_end:number}}
 */
function evaluateSlot(venue, date, slot, now) {
  const nowTs = Number(now) || timeUtil.now();
  const startMin = Number(slot && slot.start_min) || 0;
  const endMin = Number(slot && slot.end_min) || 0;
  const slotStart = timeUtil.dateMinuteToTimestamp(date, startMin);
  const slotEnd = timeUtil.dateMinuteToTimestamp(date, endMin);

  // 日期维度永久闭馆（批量闭馆写入 venues.closed_dates）：
  // 只锁定被列出的那一天，其他日期照常开放，与场地级 closed/closed_until 互不影响。
  const closedDates = venue && Array.isArray(venue.closed_dates) ? venue.closed_dates : [];
  if (closedDates.indexOf(String(date)) >= 0) {
    return { blocked: true, permanent: true, date_closed: true, until: 0, slot_start: slotStart, slot_end: slotEnd };
  }

  // 定时时段闭馆（closed_ranges）：只锁定被列出的那一天的那个时间段，
  // 场次与闭馆时段有交集即锁定（场次跨过闭馆时段，该场次同样不可约）。
  // 到达结束时间后本条记录自动失效，不依赖定时任务是否已跑（任务只负责清理数据）。
  const ranges = timedRanges(venue);
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (r.date !== String(date)) continue;
    if (nowTs >= r.end_time) continue;
    const rangeStart = timeUtil.dateMinuteToTimestamp(r.date, r.start_min);
    const rangeEnd = timeUtil.dateMinuteToTimestamp(r.date, r.end_min);
    if (slotStart < rangeEnd && slotEnd > rangeStart) {
      return {
        blocked: true,
        permanent: false,
        timed_range: true,
        until: r.end_time,
        range_start: rangeStart,
        range_end: rangeEnd,
        slot_start: slotStart,
        slot_end: slotEnd,
      };
    }
  }

  const records = closureRecords(venue);
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];

    // 永久闭馆：没有恢复时刻，任何场次都进不去
    if (rec.permanent) {
      return { blocked: true, permanent: true, until: 0, slot_start: slotStart, slot_end: slotEnd };
    }

    // 恢复时刻已过：这条闭馆记录自动失效，继续看下一条
    if (nowTs >= rec.until) continue;

    // 核心：场次在恢复时刻之后才开始，不受这条闭馆记录影响
    if (slotStart >= rec.until) continue;

    // 场次开始时间早于恢复时刻：落在闭馆时段内，保持锁定
    return { blocked: true, permanent: false, until: rec.until, slot_start: slotStart, slot_end: slotEnd };
  }

  return { blocked: false, permanent: false, until: 0, slot_start: slotStart, slot_end: slotEnd };
}

/** 是否「此刻」处于闭馆状态（仅管理端状态展示用，不参与场次判定） */
function isClosedNow(venue, now) {
  const nowTs = Number(now) || timeUtil.now();
  const records = closureRecords(venue);
  for (let i = 0; i < records.length; i++) {
    if (records[i].permanent || nowTs < records[i].until) return true;
  }
  return false;
}

/** '2026-11-16' -> '11-16' */
function md(date) {
  return String(date || '').slice(5);
}

/**
 * 排期闭馆文案（卡片窄，尽量一行放下；上方状态已说明「已闭馆」，这里只给日期）
 *   1 天  → '11-16'
 *   2~3 天 → '11-16、11-17'
 *   更多  → '11-16 等 5 天'
 */
function datesText(dates) {
  const list = Array.isArray(dates) ? dates.filter(Boolean) : [];
  if (!list.length) return '';
  if (list.length === 1) return md(list[0]);
  if (list.length <= 3) return list.map(md).join('、');
  return md(list[0]) + ' 等 ' + list.length + ' 天';
}

/**
 * 管理端「闭馆总览」：把场地级闭馆（永久/临时）与日期排期闭馆合并成一个状态，
 * 供场地闭馆页、场地管理场位看板共用，避免出现「开放中 + 已闭馆 N 天」自相矛盾。
 *
 * 注意：这里只做展示汇总，不参与预约判定；预约判定仍走 evaluateSlot（按场次）。
 *
 * @param {object} venue 场地
 * @param {number} now   当前毫秒时间戳
 * @returns {{active:boolean, permanent:boolean, temporary:boolean, until:number,
 *            until_text:string, dates:string[], dates_text:string,
 *            status_text:string, detail_text:string}}
 */
function closureSummary(venue, now) {
  const nowTs = Number(now) || timeUtil.now();
  const today = timeUtil.formatDate(nowTs);
  const until = toTimestamp(venue && venue.closed_until);

  const permanent = !!(venue && venue.closed) && until <= 0;
  const temporary = !!(venue && venue.closed) && until > nowTs;

  // 只统计「今天及以后」的排期闭馆；历史日期不再让卡片保持红色
  const dates = (venue && Array.isArray(venue.closed_dates) ? venue.closed_dates : [])
    .filter((d) => typeof d === 'string' && d >= today)
    .sort();

  let statusText = '开放中';
  if (permanent) statusText = '永久闭馆';
  else if (temporary) statusText = '临时闭馆';
  else if (dates.length) statusText = '已闭馆';

  const parts = [];
  if (permanent) parts.push('需手动恢复');
  if (temporary) parts.push('至 ' + untilText(until, today) + ' 恢复');
  if (dates.length) parts.push('排期闭馆 ' + datesText(dates));

  return {
    active: permanent || temporary || dates.length > 0,
    permanent: permanent,
    temporary: temporary,
    until: temporary ? until : 0,
    until_text: temporary ? untilText(until, today) : '',
    dates: dates,
    dates_text: datesText(dates),
    status_text: statusText,
    detail_text: parts.join('；'),
  };
}

/** 恢复时刻文案：同一天显示 19:35，跨天显示 11-10 19:35；整天闭馆显示「当日 24:00」；永久闭馆返回空串 */
function untilText(until, date) {
  const ts = toTimestamp(until);
  if (!ts) return '';
  if (timeUtil.formatDate(ts) === String(date)) return timeUtil.timestamp2Time(ts, 'h:m');
  // 闭到「次日 00:00」等价于当天结束（日期区间闭馆），按整天口径展示，避免出现「闭馆至 11-16 00:00」
  if (ts === timeUtil.dateStartTimestamp(timeUtil.addDays(String(date), 1))) return '当日 24:00';
  return timeUtil.timestamp2Time(ts, 'M-D h:m');
}

module.exports = {
  closureRecords: closureRecords,
  timedRanges: timedRanges,
  evaluateSlot: evaluateSlot,
  isClosedNow: isClosedNow,
  untilText: untilText,
  datesText: datesText,
  closureSummary: closureSummary,
};
