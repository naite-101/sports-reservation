/**
 * 视觉冒烟：渲染「一键全部闭馆 / 一键全部恢复」卡片与两级弹窗，验证不溢出。
 * 运行：node test/_visual_venue_close.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const APP_WXSS = fs.readFileSync(path.join(MP, 'app.wxss'), 'utf8');
const PAGE_WXSS = fs.readFileSync(path.join(MP, 'pages/admin/venue-close/venue-close.wxss'), 'utf8');

function wxssToCss(src, baseWidth) {
  const ratio = baseWidth / 750;
  return src
    .replace(/(-?\d*\.?\d+)rpx/g, (m, n) => (Number(n) * ratio).toFixed(2) + 'px')
    .replace(/(^|\})\s*page\s*\{/g, '$1 body {');
}

const TABS = `<view class="card"><view class="type-tabs">
  <view class="tab-tag tab-tag--on">羽毛球场</view>
  <view class="tab-tag">乒乓球场</view>
  <view class="tab-tag">健身房</view>
</view></view>`;

const COURTS = `<view class="card"><view class="court-grid">
  ${[1, 2, 3, 4, 5, 6].map((n) => `
  <view class="court ${n === 2 ? 'closed' : ''}">
    <view>${n}号</view>
    <view class="court-status">${n === 2 ? '永久闭馆' : '开放中'}</view>
    <view class="op-btn">${n === 2 ? '恢复' : '闭馆'}</view>
  </view>`).join('')}
</view></view>`;

function build(width, scene) {
  const css = wxssToCss(APP_WXSS + '\n' + PAGE_WXSS, width);

  const card = `<view class="card">
    <view class="row batch-actions" style="gap: 16rpx;">
      <view class="btn-primary" style="flex:1;">一键全部闭馆</view>
      <view class="btn-outline" style="flex:1;">一键全部恢复</view>
    </view>
  </view>`;

  const modeSheet = (active) => `
    <view class="sheet-mask"></view>
    <view class="sheet">
      <view class="sheet-bar"></view>
      <view class="sheet-head">
        <view class="sheet-title">一键全部闭馆</view>
        <view class="sheet-close">关闭</view>
      </view>
      <view class="sheet-body">
        <view class="mode-option">
          <view class="mode-option-main">
            <view class="mode-option-title">永久闭馆</view>
            <view class="mode-option-desc">所选日期全部场馆闭馆，需手动恢复</view>
          </view>
          <view class="mode-option-arrow">›</view>
        </view>
        <view class="mode-option">
          <view class="mode-option-main">
            <view class="mode-option-title">时间段闭馆</view>
            <view class="mode-option-desc">只在所选时段闭馆，到期自动恢复开放</view>
          </view>
          <view class="mode-option-arrow">›</view>
        </view>
      </view>
    </view>`;

  const timedSheet = `
    <view class="sheet-mask"></view>
    <view class="sheet">
      <view class="sheet-bar"></view>
      <view class="sheet-head">
        <view class="sheet-title">时间段闭馆</view>
        <view class="sheet-close">关闭</view>
      </view>
      <view class="sheet-body">
        <view class="form-item">
          <view class="form-label">起始日期</view>
          <view class="form-input">2026-11-16（明天）</view>
        </view>
        <view class="form-item">
          <view class="form-label">结束日期</view>
          <view class="form-input">2026-11-18（周二）</view>
        </view>
        <view class="sheet-tip">所选日期区间内的每一天场次都将不可预约，到达结束日期后自动恢复；已闭馆或者已经设置闭馆的场次自动跳过，重复执行不会报错</view>
        <view class="row" style="gap: 16rpx;">
          <view class="btn-outline" style="flex:1;">上一步</view>
          <view class="btn-primary" style="flex:1;">确认闭馆</view>
        </view>
      </view>
    </view>`;

  const body = `
  <view class="container" style="${scene === 'card' ? '' : 'filter: blur(0.4px);'}">
    ${card}
    ${TABS}
    ${COURTS}
  </view>
  ${scene === 'mode' ? modeSheet() : ''}
  ${scene === 'timed' ? timedSheet : ''}`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  view { display:block; }
  text { display:inline; }
  body { background:#dfe3ea; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; -webkit-font-smoothing:antialiased; }
  .frame { width:${width}px; margin:20px auto; background:#f6f7f8; position:relative; box-shadow:0 0 0 2px #e8453c; }
  .frame::after { content:'${width}px 视口边界'; position:absolute; top:-18px; left:0; font-size:11px; color:#e8453c; }
  ${css}
  .btn-primary, .btn-outline { height:80rpx; border-radius:40rpx; display:flex; align-items:center;
               justify-content:center; font-size:28rpx; font-weight:600; }
  .btn-primary { background:#0052d9; color:#fff; }
  .btn-outline { background:#fff; color:#0052d9; border:2rpx solid #0052d9; }
  .tab-tag { flex:1; height:60rpx; display:flex; align-items:center; justify-content:center;
             font-size:26rpx; border-radius:8rpx; background:#f5f6f8; color:#666; }
  .tab-tag--on { background:#3557F2; color:#fff; }
  </style></head><body><div class="frame">${body}</div></body></html>`;
}

const outDir = path.join(ROOT, 'test', '_visual_out');
fs.mkdirSync(outDir, { recursive: true });
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const cases = [
  { name: 'close-card-375', width: 375, scene: 'card' },
  { name: 'close-card-320', width: 320, scene: 'card' },
  { name: 'close-sheet-mode', width: 375, scene: 'mode' },
  { name: 'close-sheet-timed', width: 375, scene: 'timed' },
  { name: 'close-sheet-timed-320', width: 320, scene: 'timed' },
];

for (const c of cases) {
  const htmlPath = path.join(outDir, c.name + '.html');
  fs.writeFileSync(htmlPath, build(c.width, c.scene), 'utf8');
  const png = path.join(outDir, c.name + '.png');
  execFileSync(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${Math.round((c.width + 40) * 1.25)},1200`,
    `--screenshot=${png}`,
    'file:///' + htmlPath.replace(/\\/g, '/'),
  ], { stdio: 'pipe' });
  console.log('已生成', png);
}
