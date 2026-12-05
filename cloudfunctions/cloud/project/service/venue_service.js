/**
 * 体育馆预约微信小程序（gymreserve）
 * @author  NaiTe
 * @github  https://github.com/naite-101
 * @gitee   https://gitee.com/TSGU-OSC
 */
/**
 * venue 业务逻辑：场馆/场次/闭馆
 */
const BaseService = require('./base_service.js');
const VenueModel = require('../model/venue_model.js');
const ReservationModel = require('../model/reservation_model.js');
const ReservationRecordModel = require('../model/reservation_record_model.js');
const StudentSlotLockModel = require('../model/student_slot_lock_model.js');
const TimeSlotModel = require('../model/time_slot_model.js');
const ConfigModel = require('../model/config_model.js');
const OperationLogModel = require('../model/operation_log_model.js');
const closeUtil = require('./venue_close_util.js');
const dbUtil = require('../../framework/database/db_util.js');
const config = require('../../config/config.js');
const timeUtil = require('../../framework/utils/time_util.js');
const appCode = require('../../framework/core/app_code.js');

class VenueService extends BaseService {
  /** 三馆场地列表 + 闭馆状态 */
  async list() {
    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });
    const now = timeUtil.now();
    const result = [];
    for (const type in config.VENUE_TYPES) {
      const info = config.VENUE_TYPES[type];
      const courts = venues
        .filter((v) => v.venue_type === type)
        .map((v) => {
          // 统一闭馆口径：永久闭馆 / 临时闭馆 / 排期闭馆（closed_dates）合并成一个状态，
          // 避免卡片出现「开放中」却又显示「已闭馆 N 天」的矛盾
          const cs = closeUtil.closureSummary(v, now);
          return {
            venue_key: v.venue_key,
            venue_type: v.venue_type,
            venue_type_name: v.venue_type_name,
            court_no: v.court_no,
            closed: cs.active,
            status_text: cs.status_text,
            closed_until: cs.until,
            closed_until_text: cs.until_text,
            closed_dates: cs.dates,
            closed_dates_text: cs.dates_text,
            closed_detail: cs.detail_text,
          };
        });
      result.push({ venue_type: type, venue_type_name: info.name, icon: info.icon, count: courts.length, courts: courts });
    }
    return result;
  }

  /**
   * 可约日场次列表 + 开放时间
   *
   * 两个时刻分开：
   *   展示日界 displayMin = openMin - DISPLAY_ADVANCE_MIN（默认 21:30 - 90min = 20:00）
   *     到点后页面就切到次日，学生可以提前查看场次与空闲场地；
   *   开放时刻 openMin（默认 21:30）
   *     到点后才允许提交预约，之前 bookable=false。
   */
  async slotList() {
    const open_time = await this.getOpenTime();
    const openMin = (Number(open_time.hour) || 0) * 60 + (Number(open_time.minute) || 0);
    const nowMin = timeUtil.nowMinutes();

    // 是否已到「可提交」时刻
    const bookable = nowMin >= openMin;
    // 是否已到「可查看次日」时刻
    const advance = Number(config.DISPLAY_ADVANCE_MIN) || 0;
    const displayMin = Math.max(0, openMin - advance);
    const showTomorrow = nowMin >= displayMin;

    const is_today = !showTomorrow;
    const date = showTomorrow ? timeUtil.tomorrow() : timeUtil.today();
    const weekend = timeUtil.isWeekend(date);
    const slots = await TimeSlotModel.getAll({}, '*', { sort: 'asc' });
    const daySlots = slots
      .filter((s) => s.day_type === 'all' || s.day_type === (weekend ? 'weekend' : 'weekday'))
      .filter((s) => !is_today || s.start_min > nowMin)
      .map((s) => ({
        slot_key: s.slot_key,
        start_time: s.start_time,
        end_time: s.end_time,
        start_min: s.start_min,
        end_min: s.end_min,
      }));
    return {
      date: date,
      date_type: is_today ? 'today' : 'tomorrow',
      is_today: is_today,
      day_type: weekend ? 'weekend' : 'weekday',
      slots: daySlots,
      open_time: open_time,
      // 新增：是否可提交 + 两个时刻的文案，前端据此提示与置灰按钮
      bookable: bookable,
      bookable_time_text: timeUtil.minToTime(openMin),
      display_from_text: timeUtil.minToTime(displayMin),
    };
  }

  /** 开放时间配置 */
  async getOpenTime() {
    const cfg = await ConfigModel.getOne('open_time');
    return config.normalizeOpenTime(cfg && cfg.value);
  }

  /** 设置临时闭馆 / 恢复开放 */
  async close(operator, { venue_key, closed, closed_until }) {
    const venue = await VenueModel.getOne(venue_key);
    if (!venue) this.AppError('场地不存在', appCode.LOGIC);
    const now = timeUtil.now();
    // L-5：closed_until 边界校验（拒绝负数与非法时间戳）
    let until = 0;
    if (closed_until !== undefined && closed_until !== null && closed_until !== '') {
      until = Number(closed_until);
      if (!Number.isFinite(until) || until < 0) {
        this.AppError('闭馆截止时间不合法', appCode.DATA);
      }
    }
    const data = {
      closed: !!closed,
      closed_until: until,
      update_time: now,
    };
    // 恢复开放：同时清空排期闭馆（closed_dates），
    // 否则卡片会一直显示「已闭馆 N 天」且按钮变成「闭馆」，状态对不上
    let clearedDates = 0;
    if (!closed) {
      clearedDates = Array.isArray(venue.closed_dates) ? venue.closed_dates.length : 0;
      data.closed_dates = [];
    }
    await VenueModel.edit(venue_key, data);

    let cancelled = 0;
    // 闭馆时联动取消该场地已有的 pending 预约并立即释放占用，避免学生仍可按闭馆场地签到。
    // 注意：临时闭馆只取消「开始时间早于恢复时刻」的场次，恢复之后开始的预约保留。
    if (closed) {
      cancelled = await this.cancelVenueBookings(venue_key, data, now);
    }

    await OperationLogModel.insert({
      module: 'venue_close',
      action: closed ? 'close_venue' : 'open_venue',
      operator_openid: operator._id,
      operator_name: operator.name || '',
      operator_role: operator.role,
      target_desc: venue_key,
      detail: Object.assign({}, data, { cancelled_bookings: cancelled, cleared_closed_dates: clearedDates }),
      create_time: now,
    });
    return {
      venue_key: venue_key,
      closed: !!closed,
      cancelled_bookings: cancelled,
      cleared_closed_dates: clearedDates,
    };
  }

  /**
   * 一键批量永久闭馆：把目标日期下「全部场地 × 全部场次」设为永久闭馆
   *
   * 数据落在 venues.closed_dates（日期数组），只锁定被列出的那一天：
   *   - 原有单场地永久/临时闭馆（closed + closed_until）语义完全不变；
   *   - 已经包含该日期的场地直接跳过，不重复写入、不报错；
   *   - 场地本身已永久闭馆的同样跳过（该日期本就不可约）。
   */
  async batchCloseDate(operator, { date }) {
    const day = String(date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      this.AppError('目标日期格式不正确', appCode.DATA);
    }

    const now = timeUtil.now();
    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });

    let closed = 0;
    let skipped = 0;
    let cancelled = 0;

    for (const v of venues) {
      const dates = Array.isArray(v.closed_dates) ? v.closed_dates.slice() : [];

      // 该日期已闭馆 → 跳过，重复执行不报错、不覆盖
      if (dates.indexOf(day) >= 0) {
        skipped++;
        continue;
      }
      // 场地本身已永久闭馆 → 该日期本就不可约，同样跳过
      const until = Number(v.closed_until) || 0;
      if (v.closed && until <= 0) {
        skipped++;
        continue;
      }

      dates.push(day);
      dates.sort();
      await VenueModel.edit(v.venue_key, { closed_dates: dates, update_time: now });
      closed++;
      cancelled += await this.cancelDateBookings(v.venue_key, day, now);
    }

    await OperationLogModel.insert({
      module: 'venue_close',
      action: 'batch_close_date',
      operator_openid: operator._id,
      operator_name: operator.name || '',
      operator_role: operator.role,
      target_desc: '一键批量永久闭馆 ' + day,
      detail: {
        date: day,
        total: venues.length,
        closed: closed,
        skipped: skipped,
        cancelled_bookings: cancelled,
      },
      create_time: now,
    });

    return { date: day, total: venues.length, closed: closed, skipped: skipped, cancelled: cancelled };
  }

  /**
   * 一键批量定时时段闭馆：目标日期下「全部场地」在 [start_min, end_min) 时间段内闭馆
   *
   * 与永久闭馆的区别：
   *   - 数据落在 venues.closed_ranges（按日期 + 时段），只锁定所选时间段；
   *   - 到达结束时间后自动失效（evaluateSlot 实时判定）+ 定时任务清理落库；
   *   - 永久闭馆（venue/batch_close）逻辑与数据结构完全不变。
   *
   * 幂等：同一场地同一日期已存在完全相同的时段 → 跳过，不重复写入、不报错。
   */
  async batchCloseTimed(operator, { start_date, end_date }) {
    const startDay = String(start_date || '').trim();
    const endDay = String(end_date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDay) || !/^\d{4}-\d{2}-\d{2}$/.test(endDay)) {
      this.AppError('起止日期格式不正确', appCode.DATA);
    }
    if (endDay < startDay) {
      this.AppError('结束日期不能早于起始日期', appCode.DATA);
    }

    const days = Math.round(
      (timeUtil.dateStartTimestamp(endDay) - timeUtil.dateStartTimestamp(startDay)) / config.DAY_MS
    ) + 1;
    if (days > 31) {
      this.AppError('单次最多选择 31 天', appCode.DATA);
    }

    const now = timeUtil.now();
    const rangeEndTs = timeUtil.dateStartTimestamp(endDay) + config.DAY_MS;
    if (rangeEndTs <= now) {
      this.AppError('所选日期区间已结束，请重新选择', appCode.DATA);
    }

    // 展开成逐日列表，最后一天整天结束后统一失效
    const dayList = [];
    for (let i = 0; i < days; i++) {
      const day = timeUtil.addDays(startDay, i);
      const dayEnd = timeUtil.dateStartTimestamp(day) + config.DAY_MS;
      if (dayEnd <= now) continue; // 区间内已过去的日子不写
      dayList.push({ date: day, end_time: dayEnd });
    }

    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });
    let closed = 0;
    let skipped = 0;
    let records = 0;
    let cancelled = 0;

    for (const v of venues) {
      const until = Number(v.closed_until) || 0;
      // 场地本身已永久闭馆 → 整段跳过
      if (v.closed && until <= 0) {
        skipped++;
        continue;
      }

      const dates = Array.isArray(v.closed_dates) ? v.closed_dates : [];
      const ranges = (Array.isArray(v.closed_ranges) ? v.closed_ranges : []).filter(
        (r) => r && typeof r.date === 'string'
      );

      const addedDays = [];
      for (const item of dayList) {
        // 该日已整天闭馆 或 已有整天闭馆区间 → 跳过，重复执行不报错
        if (dates.indexOf(item.date) >= 0) continue;
        const dup = ranges.some(
          (r) => r.date === item.date && Number(r.start_min) === 0 && Number(r.end_min) === 1440
        );
        if (dup) continue;

        ranges.push({
          date: item.date,
          start_min: 0,
          end_min: 1440,
          end_time: item.end_time,
          create_time: now,
        });
        addedDays.push(item.date);
      }
      const added = addedDays.length;

      if (!added) {
        skipped++;
        continue;
      }

      ranges.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      await VenueModel.edit(v.venue_key, { closed_ranges: ranges, update_time: now });
      closed++;
      records += added;

      // 整天闭馆 → 只取消本次新写入日期的 pending 预约并释放占用
      for (const day of addedDays) {
        cancelled += await this.cancelDateBookings(v.venue_key, day, now);
      }
    }

    await OperationLogModel.insert({
      module: 'venue_close',
      action: 'batch_close_timed',
      operator_openid: operator._id,
      operator_name: operator.name || '',
      operator_role: operator.role,
      target_desc: '一键定时闭馆 ' + startDay + ' 至 ' + endDay,
      detail: {
        start_date: startDay,
        end_date: endDay,
        days: days,
        total: venues.length,
        closed: closed,
        records: records,
        skipped: skipped,
        cancelled_bookings: cancelled,
      },
      create_time: now,
    });

    return {
      start_date: startDay,
      end_date: endDay,
      days: days,
      total: venues.length,
      closed: closed,
      records: records,
      skipped: skipped,
      cancelled: cancelled,
    };
  }

  /**
   * 一键恢复所有闭馆：清空全部场地的永久闭馆、临时闭馆、排期闭馆、定时时段闭馆
   * 只改闭馆字段，不动预约流水（已因闭馆被取消的预约不会自动复活）。
   */
  async recoverAll(operator) {
    const now = timeUtil.now();
    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });

    let recovered = 0;
    let permanent = 0;
    let temporary = 0;
    let dateClosed = 0;
    let timed = 0;

    for (const v of venues) {
      const until = Number(v.closed_until) || 0;
      const hasPermanent = !!v.closed && until <= 0;
      const hasTemporary = !!v.closed && until > 0;
      const dateCount = Array.isArray(v.closed_dates) ? v.closed_dates.length : 0;
      const rangeCount = Array.isArray(v.closed_ranges) ? v.closed_ranges.length : 0;
      if (!hasPermanent && !hasTemporary && !dateCount && !rangeCount) continue;

      if (hasPermanent) permanent++;
      if (hasTemporary) temporary++;
      if (dateCount) dateClosed++;
      if (rangeCount) timed++;

      await VenueModel.edit(v.venue_key, {
        closed: false,
        closed_until: 0,
        closed_dates: [],
        closed_ranges: [],
        update_time: now,
      });
      recovered++;
    }

    await OperationLogModel.insert({
      module: 'venue_close',
      action: 'recover_all',
      operator_openid: operator._id,
      operator_name: operator.name || '',
      operator_role: operator.role,
      target_desc: '一键恢复所有闭馆（' + recovered + ' 个场地）',
      detail: {
        total: venues.length,
        recovered: recovered,
        permanent: permanent,
        temporary: temporary,
        date_closed: dateClosed,
        timed: timed,
      },
      create_time: now,
    });

    return {
      total: venues.length,
      recovered: recovered,
      permanent: permanent,
      temporary: temporary,
      date_closed: dateClosed,
      timed: timed,
    };
  }

  /**
   * 定时任务：到期的定时闭馆自动解除
   *  - 清理 closed_ranges 中 end_time <= now 的区间；
   *  - 临时闭馆（closed_until）到期后把 closed 归零，避免脏数据长期挂着；
   * 幂等：没有需要清理的数据时不写库、不写日志。
   */
  async releaseExpiredClosures() {
    const now = timeUtil.now();
    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });

    let rangesCleared = 0;
    let temporaryReleased = 0;
    let touched = 0;

    for (const v of venues) {
      const data = {};

      const ranges = Array.isArray(v.closed_ranges) ? v.closed_ranges : [];
      if (ranges.length) {
        const keep = ranges.filter((r) => {
          if (!r || typeof r.date !== 'string') return false;
          const end = Number(r.end_time) > 0
            ? Number(r.end_time)
            : timeUtil.dateMinuteToTimestamp(r.date, Number(r.end_min) || 0);
          return end > now;
        });
        if (keep.length !== ranges.length) {
          data.closed_ranges = keep;
          rangesCleared += ranges.length - keep.length;
        }
      }

      const until = Number(v.closed_until) || 0;
      if (v.closed && until > 0 && until <= now) {
        data.closed = false;
        data.closed_until = 0;
        temporaryReleased++;
      }

      if (Object.keys(data).length) {
        data.update_time = now;
        await VenueModel.edit(v.venue_key, data);
        touched++;
      }
    }

    if (rangesCleared || temporaryReleased) {
      await OperationLogModel.insert({
        module: 'venue_close',
        action: 'auto_release',
        operator_openid: 'system',
        operator_name: '系统定时任务',
        operator_role: 0,
        target_desc: '到期自动解除闭馆',
        detail: {
          ranges_cleared: rangesCleared,
          temporary_released: temporaryReleased,
          venues_touched: touched,
        },
        create_time: now,
      });
    }

    return { ranges_cleared: rangesCleared, temporary_released: temporaryReleased, venues_touched: touched };
  }

  /**
   * 批量闭馆联动：只取消该场地「目标日期」的 pending 预约并释放占用，其他日期一律不动
   * （与 cancelVenueBookings 同源的事务化释放，区别仅在筛选条件加 date）
   */
  async cancelDateBookings(venue_key, date, now) {
    const pendings = await ReservationModel.getAll(
      { venue_key: venue_key, date: date, status: 'pending' },
      '_id,student_openid,date,slot_key',
      { create_time: 'asc' }
    );

    let cancelled = 0;
    for (const b of pendings) {
      try {
        await dbUtil.runTransaction(async (t) => {
          await t.collection(config.COLLECTION.reservations).doc(b._id).remove();
          await t.collection(config.COLLECTION.student_slot_locks)
            .doc(StudentSlotLockModel.key(b.student_openid, b.date, b.slot_key)).remove();
        });
        const upd = await ReservationRecordModel.edit(
          { res_id: b._id, status: 'pending' },
          { status: 'cancelled', cancel_time: now, cancel_reason: 'venue_closed', update_time: now }
        );
        if (upd === 1) cancelled++;
      } catch (e) {
        console.error('[venue_batch_close] 释放失败 res_id=' + b._id, e);
      }
    }
    return cancelled;
  }

  /**
   * 闭馆联动：只取消「被闭馆时段覆盖」的 pending 预约，释放实时占用表
   * （M-9：删占用+删锁逐条事务化，防锁残留）
   *
   * 判定与预约状态同源（venue_close_util）：
   *   永久闭馆（closed_until=0）→ 该场地全部 pending 取消；
   *   临时闭馆（closed_until=恢复时刻）→ 只取消开始时间早于恢复时刻的场次，
   *   恢复之后才开始的预约保留，不能被「一刀切」误删。
   */
  async cancelVenueBookings(venue_key, closure, now) {
    const pendings = await ReservationModel.getAll(
      { venue_key: venue_key, status: 'pending' },
      '_id,student_openid,date,slot_key',
      { create_time: 'asc' }
    );
    let cancelled = 0;
    let kept = 0;
    for (const b of pendings) {
      const si = timeUtil.parseSlotKey(b.slot_key);
      if (si) {
        const verdict = closeUtil.evaluateSlot(closure, b.date, si, now);
        if (!verdict.blocked) {
          kept++;
          continue;
        }
      }
      try {
        // 事务内同时删占用 + 删学生时段锁：要么都删要么都不删，杜绝「占用没了锁还在」
        await dbUtil.runTransaction(async (t) => {
          await t.collection(config.COLLECTION.reservations).doc(b._id).remove();
          await t.collection(config.COLLECTION.student_slot_locks)
            .doc(StudentSlotLockModel.key(b.student_openid, b.date, b.slot_key)).remove();
        });
        const upd = await ReservationRecordModel.edit(
          { res_id: b._id, status: 'pending' },
          { status: 'cancelled', cancel_time: now, cancel_reason: 'venue_closed', update_time: now }
        );
        if (upd === 1) cancelled++;
      } catch (e) {
        // 失败不吞锁：记录待补偿（job/expire 的孤儿锁清扫会兜底释放残留锁）
        console.error('[venue_close] 释放失败 res_id=' + b._id, e);
      }
    }
    if (kept) {
      console.log('[venue_close] ' + venue_key + ' 保留 ' + kept + ' 条恢复时刻之后的预约');
    }
    return cancelled;
  }

  /** 闭馆列表：永久 / 临时 / 排期闭馆，任一处于生效状态即返回 */
  async closeList() {
    const venues = await VenueModel.getAll({}, '*', { venue_type: 'asc', court_no: 'asc' });
    const now = timeUtil.now();
    return venues.filter((v) => closeUtil.closureSummary(v, now).active);
  }
}

module.exports = VenueService;
