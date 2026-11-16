/**
 * 视觉冒烟：用 venue-manage.wxss 真实样式渲染筛选区 + 场位网格，多宽度截图。
 * 运行：node test/_visual_venue_manage.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WXSS = fs.readFileSync(
  path.join(ROOT, 'miniprogram/pages/admin/venue-manage/venue-manage.wxss'),
  'utf8'
);

function wxssToCss(src, baseWidth) {
  const ratio = baseWidth / 750;
  return src.replace(/(-?\d*\.?\d+)rpx/g, (m, n) => (Number(n) * ratio).toFixed(2) + 'px');
}

function page(html) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  view, scroll-view, swiper, swiper-item { display:block; }
  text { display:inline; }
  image, img { display:inline-block; }
  body { background:#dfe3ea; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; -webkit-font-smoothing:antialiased; }
  /* 画框：固定宽度，虚线为屏幕边界，超出即代表真机溢出 */
  .frame { width:${html.frameWidth}px; margin:20px auto; background:#f6f7f8; position:relative;
           outline:0; box-shadow:0 0 0 2px #e8453c; }
  .frame::after { content:'${html.frameWidth}px 视口边界'; position:absolute; top:-18px; left:0;
           font-size:11px; color:#e8453c; }
  ${html.css}
  </style></head><body><div class="frame">${html.body}</div></body></html>`;
}

function build(width, dates, courts) {
  const css = wxssToCss(WXSS, width);
  const ico = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="14" fill="#3557f2"/></svg>'
  );
  const freeIco = ico;
  const dateChips = dates
    .map(
      (d, i) =>
        `<view class="date-chip ${i === 1 ? 'date-chip--active' : ''}"><text class="date-chip-label">${d}</text></view>`
    )
    .join('');
  const tabs = ['羽毛球场', '乒乓球场', '健身房']
    .map((n, i) => `<view class="venue-tab ${i === 0 ? 'venue-tab--active' : ''}">${n}</view>`)
    .join('');
  const slots = [
    ['13:00', '14:10'],
    ['14:20', '15:30'],
    ['15:40', '16:50'],
    ['17:00', '18:10'],
    ['18:20', '19:30'],
  ]
    .map(
      (s, i) =>
        `<view class="slot-chip ${i === 0 ? 'slot-chip--active' : ''}">${s[0]} - ${s[1]}</view>`
    )
    .join('');
  const cells = courts
    .map((c) => {
      const free = c.state === 'free';
      return `<view class="court-item">
        ${c.remind ? '<view class="court-flag">!</view>' : ''}
        <img class="court-img ${free ? 'court-img--free' : ''}" src="${free ? freeIco : ico}" />
        <view class="court-label ${free ? 'court-label--free' : 'court-label--taken'}">${c.no}号场</view>
      </view>`;
    })
    .join('');

  const body = `
  <view class="page">
    <view class="filter-panel">
      <view class="date-bar">
        <view class="date-ico" style="width:32rpx;height:32rpx;background:#3557f2;border-radius:8rpx;"></view>
        <view class="date-chips">${dateChips}</view>
        <view class="date-refresh">刷新</view>
      </view>
      <view class="venue-tabs">${tabs}</view>
      <view class="slot-scroll"><view class="slot-row">${slots}</view></view>
    </view>
    <view class="body">
      <view class="board-head">
        <view class="board-title">场位状态</view>
        <view class="board-legend">
          <view class="lg"><img class="lg-ico lg-ico--free" src="${freeIco}" /><text class="lg-text">未预约 3</text></view>
          <view class="lg"><img class="lg-ico" src="${ico}" /><text class="lg-text">已预约 2</text></view>
          <view class="lg"><text class="lg-flag">!</text><text class="lg-text">超时未签到 1</text></view>
        </view>
      </view>
      <view class="board-card">
        <view class="court-grid ${courts.length > 9 ? 'court-grid--4' : 'court-grid--3'}">${cells}</view>
      </view>
      <view class="bottom-tip">点击蓝色场位查看预约者信息；红色叹号表示已到签到时间仍未签到</view>
      <view class="bottom-space"></view>
    </view>
    <view class="bottom-bar"><view class="checkin-btn">后台签到</view></view>
  </view>`;
  return page({ css, body, frameWidth: width });
}

const cases = [
  { name: '375px-普通日', width: 375, dates: ['11-13 周五', '11-14 周六', '11-15 周日'], courts: 6 },
  { name: '320px-普通日', width: 320, dates: ['11-13 周五', '11-14 周六', '11-15 周日'], courts: 6 },
  { name: '375px-跨年', width: 375, dates: ['12-30 周二', '12-31 周三', '01-01 周四'], courts: 20 },
];

const outDir = path.join(ROOT, 'test', '_visual_out');
fs.mkdirSync(outDir, { recursive: true });
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

for (const c of cases) {
  const htmlPath = path.join(outDir, c.name + '.html');
  fs.writeFileSync(htmlPath, build(c.width, c.dates, Array.from({ length: c.courts }, (_, i) => ({
    no: i + 1,
    state: [1, 4].includes(i) ? 'taken' : 'free',
    remind: i === 2,
  }))), 'utf8');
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
