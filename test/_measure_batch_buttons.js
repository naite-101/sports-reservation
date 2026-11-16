/**
 * 布局量化检测：用真实 TDesign button.wxss + 本页样式，测量两个并列按钮是否溢出卡片。
 * 通过 --dump-dom 读回页面内 JS 的测量结果。
 * 运行：node test/_measure_batch_buttons.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const NPM = path.join(MP, 'miniprogram_npm/tdesign-miniprogram');

const read = (p) => fs.readFileSync(p, 'utf8');
const appCss = read(path.join(MP, 'app.wxss'));
const pageCss = read(path.join(MP, 'pages/admin/venue-close/venue-close.wxss'));
const btnCss = read(path.join(NPM, 'button/button.wxss'));

function toCss(src, base) {
  const ratio = base / 750;
  return src
    .replace(/(-?\d*\.?\d+)rpx/g, (m, n) => (Number(n) * ratio).toFixed(2) + 'px')
    .replace(/@import[^;]+;/g, '')
    .replace(/(^|\})\s*page\s*\{/g, '$1 body {');
}

function build(width) {
  const css = [appCss, pageCss, btnCss].map((s) => toCss(s, width)).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  view { display:block; }
  body { width:${width}px; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
  ${css}
  </style></head><body>
  <view class="container">
    <view class="card" id="card">
      <view class="row batch-actions" style="gap: 16rpx;" id="row">
        <view class="t-button t-button--size-medium t-button--theme-primary t-button--variant-base batch-act-btn" style="flex:1;" id="b1">
          <text class="t-button__text">一键全部闭馆</text>
        </view>
        <view class="t-button t-button--size-medium t-button--theme-primary t-button--variant-outline batch-act-btn" style="flex:1;" id="b2">
          <text class="t-button__text">一键全部恢复</text>
        </view>
      </view>
    </view>
  </view>
  <script>
    function measure(id) {
      var el = document.getElementById(id);
      var text = el.querySelector('.t-button__text');
      var cs = getComputedStyle(el);
      return {
        id: id,
        boxWidth: Math.round(el.getBoundingClientRect().width * 10) / 10,
        textWidth: Math.round(text.getBoundingClientRect().width * 10) / 10,
        fontSize: cs.fontSize,
        paddingLeft: cs.paddingLeft,
        paddingRight: cs.paddingRight,
        overflow: el.scrollWidth > el.clientWidth + 1,
      };
    }
    var card = document.getElementById('card');
    var row = document.getElementById('row');
    var out = { width: ${width}, buttons: [measure('b1'), measure('b2')] };
    out.cardOverflow = card.scrollWidth > card.clientWidth + 1;
    out.rowOverflow = row.scrollWidth > row.clientWidth + 1;
    out.cardWidth = Math.round(card.getBoundingClientRect().width * 10) / 10;
    out.rowWidth = Math.round(row.getBoundingClientRect().width * 10) / 10;
    out.ok = !out.cardOverflow && !out.rowOverflow && out.buttons.every(function (b) {
      return !b.overflow && b.textWidth + 1 <= b.boxWidth - parseFloat(b.paddingLeft) - parseFloat(b.paddingRight);
    });
    document.body.setAttribute('data-measure', JSON.stringify(out));
  </script>
  </body></html>`;
}

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const tmp = path.join(ROOT, 'test', '_visual_out', 'measure.html');
fs.mkdirSync(path.dirname(tmp), { recursive: true });

let allOk = true;
for (const width of [375, 320, 414]) {
  fs.writeFileSync(tmp, build(width), 'utf8');
  const dom = execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--dump-dom', 'file:///' + tmp.replace(/\\/g, '/')], {
    stdio: 'pipe',
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const m = dom.match(/data-measure="([^"]+)"/);
  if (!m) {
    console.log(width + 'px：未取到测量结果');
    allOk = false;
    continue;
  }
  const data = JSON.parse(m[1].replace(/&quot;/g, '"'));
  console.log(width + 'px → ' + (data.ok ? 'PASS' : 'FAIL') +
    ' | 卡片 ' + data.cardWidth + ' | 同行 ' + data.rowWidth +
    ' | 卡片溢出 ' + data.cardOverflow + ' | 行溢出 ' + data.rowOverflow);
  for (const b of data.buttons) {
    console.log(
      '  ' + b.id + ' 字号 ' + b.fontSize + ' | 盒宽 ' + b.boxWidth + ' | 文字 ' + b.textWidth +
      ' | 内边距 ' + b.paddingLeft + '/' + b.paddingRight + ' | 溢出 ' + b.overflow
    );
  }
  if (!data.ok) allOk = false;
}

console.log(allOk ? '\n全部宽度下按钮文字均完整可见、无溢出 ✓' : '\n存在溢出，需要调整 ✗');
process.exitCode = allOk ? 0 : 1;
