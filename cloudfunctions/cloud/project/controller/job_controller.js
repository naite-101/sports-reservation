/**
 * job 控制器：定时任务入口
 */
const BaseController = require('./base_controller.js');
const JobService = require('../service/job_service.js');

class JobController extends BaseController {
  async expire() {
    return await new JobService().expire();
  }

  async notify() {
    return await new JobService().notify();
  }

  /** 场地闭馆到期自动解除（定时触发） */
  async venueRelease() {
    return await new JobService().releaseVenueClosures();
  }
}

module.exports = JobController;
