/**
 * 全项目静态体检：
 *  1) 小程序端所有业务 JS 语法正确（node --check）
 *  2) 所有 JSON 配置可解析（app.json / 页面 json / project.config.json 等）
 *  3) app.json 注册页面四件套齐全，页面目录不遗漏注册
 *  4) WXML 标签闭合平衡
 *  5) WXML 绑定的事件处理函数在同名 JS 中存在
 *  6) WXML 使用的自定义组件均已在 app.json / 页面 json 声明
 *  7) 页面跳转 url 均已注册在 app.json
 *  8) WXSS 花括号平衡
 *  9) route.js 权限等级符合约定（管理端 role>=2，超管 operation role>=3）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, assert } = require('./_lib.js');

const ROOT = path.resolve(__dirname, '..');
const CF_DIR = path.join(ROOT, 'cloudfunctions', 'cloud');
const MP_DIR = path.join(ROOT, 'miniprogram');
const SKIP_DIRS = ['node_modules', 'miniprogram_npm', '.git'];

function walk(dir, exts) {
  const out = [];
  (function rec(d) {
    for (const name of fs.readdirSync(d)) {
      if (SKIP_DIRS.indexOf(name) >= 0) continue;
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) rec(p);
      else if (exts.indexOf(path.extname(name)) >= 0) out.push(p);
    }
  })(dir);
  return out;
}

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

// ---------- 1. 小程序 JS 语法 ----------
test('体检：小程序端全部业务 JS 语法检查通过', () => {
  const files = walk(MP_DIR, ['.js']);
  const errors = [];
  for (const f of files) {
    try {
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    } catch (e) {
      errors.push(rel(f) + ' -> ' + String(e.stderr || e.message).split('\n')[0]);
    }
  }
  assert(errors.length === 0, '语法错误：\n' + errors.join('\n'));
});

// ---------- 2. JSON 可解析 ----------
test('体检：全部 JSON 配置文件可正常解析', () => {
  const files = walk(ROOT, ['.json']).filter(
    (f) => !/package-lock\.json$/.test(f) && !/\.workbuddy/.test(f)
  );
  const errors = [];
  for (const f of files) {
    try {
      JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      errors.push(rel(f) + ' -> ' + e.message);
    }
  }
  assert(errors.length === 0, 'JSON 解析失败：\n' + errors.join('\n'));
});

// ---------- 3. 页面四件套 + 注册完整性 ----------
test('体检：app.json 注册的每个页面四件套齐全', () => {
  const app = JSON.parse(fs.readFileSync(path.join(MP_DIR, 'app.json'), 'utf8'));
  const errors = [];
  for (const p of app.pages) {
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
      const f = path.join(MP_DIR, p + ext);
      if (!fs.existsSync(f)) errors.push(p + ext + ' 缺失');
    }
  }
  for (const item of (app.tabBar && app.tabBar.list) || []) {
    if (app.pages.indexOf(item.pagePath) < 0) errors.push('tabBar 页面未注册：' + item.pagePath);
  }
  assert(errors.length === 0, '页面文件问题：\n' + errors.join('\n'));
});

test('体检：pages 目录下每个页面都已在 app.json 注册（或为独立调试页）', () => {
  const app = JSON.parse(fs.readFileSync(path.join(MP_DIR, 'app.json'), 'utf8'));
  const dirs = [];
  (function rec(d) {
    const jsFile = fs.existsSync(path.join(d, 'index.js'))
      ? path.join(d, 'index.js')
      : fs.existsSync(path.join(d, path.basename(d) + '.js'))
      ? path.join(d, path.basename(d) + '.js')
      : null;
    if (jsFile) {
      dirs.push(rel(d).replace(/^miniprogram\//, '') + '/' + path.basename(jsFile, '.js'));
      return;
    }
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      if (fs.statSync(p).isDirectory()) rec(p);
    }
  })(path.join(MP_DIR, 'pages'));
  const missing = dirs.filter((p) => app.pages.indexOf(p) < 0);
  // pages/stress/stress 为压测临时页，允许不注册
  const allow = ['pages/stress/stress'];
  const bad = missing.filter((p) => allow.indexOf(p) < 0);
  assert(bad.length === 0, '未注册页面：' + bad.join(', '));
});

// ---------- 4. WXML 标签闭合 ----------
const VOID_TAGS = ['input', 'image', 'img', 'br', 'hr', 'icon', 'import', 'include'];
const WX_ATTR_TAGS = ['block', 'template', 'wxs', 'view', 'text', 'button', 'scroll-view', 'swiper', 'swiper-item'];

test('体检：全部 WXML 标签闭合平衡', () => {
  const files = walk(MP_DIR, ['.wxml']);
  const errors = [];
  for (const f of files) {
    let src = fs.readFileSync(f, 'utf8');
    src = src.replace(/<!--[\s\S]*?-->/g, '');
    // 去掉 {{ }} 内的表达式，避免其中出现 < > 干扰
    src = src.replace(/\{\{[\s\S]*?\}\}/g, 'EXPR');
    const tagRe = /<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    const stack = [];
    let m;
    let ok = true;
    while ((m = tagRe.exec(src)) !== null) {
      const raw = m[0];
      const name = m[1].toLowerCase();
      const selfClose = m[3] === '/';
      const isClose = raw[1] === '/';
      if (VOID_TAGS.indexOf(name) >= 0 || selfClose) continue;
      if (!isClose) {
        stack.push(name);
      } else {
        if (stack.length === 0) {
          errors.push(rel(f) + ' -> 多余的结束标签 </' + name + '>');
          ok = false;
          break;
        }
        const top = stack.pop();
        if (top !== name) {
          errors.push(rel(f) + ' -> </' + name + '> 与 <' + top + '> 不匹配');
          ok = false;
          break;
        }
      }
    }
    if (ok && stack.length) errors.push(rel(f) + ' -> 未闭合：<' + stack.join('>, <') + '>');
  }
  assert(errors.length === 0, 'WXML 标签问题：\n' + errors.join('\n'));
});

// ---------- 5. 事件处理函数存在 ----------
test('体检：WXML 绑定的事件处理函数均在页面 JS 中定义', () => {
  const files = walk(MP_DIR, ['.wxml']);
  const errors = [];
  for (const f of files) {
    const jsPath = f.replace(/\.wxml$/, '.js');
    if (!fs.existsSync(jsPath)) continue;
    const js = fs.readFileSync(jsPath, 'utf8');
    const src = fs.readFileSync(f, 'utf8');
    const re = /\b(?:bind|catch|capture-bind|capture-catch)[:]?([a-z]+)\s*=\s*"([^"{}]+)"/g;
    let m;
    const checked = new Set();
    while ((m = re.exec(src)) !== null) {
      const handler = m[2].trim();
      if (!handler || checked.has(handler)) continue;
      checked.add(handler);
      // 支持 a.b 形式（组件方法）
      const name = handler.split('.')[0];
      const defined =
        new RegExp('\\b' + name + '\\s*[:(]').test(js) ||
        new RegExp('["\']?' + name + '["\']?\\s*:').test(js);
      if (!defined) errors.push(rel(f) + ' -> ' + handler);
    }
  }
  assert(errors.length === 0, '未定义的事件处理函数：\n' + errors.join('\n'));
});

// ---------- 6. 自定义组件声明 ----------
test('体检：WXML 用到的自定义组件均已声明', () => {
  const app = JSON.parse(fs.readFileSync(path.join(MP_DIR, 'app.json'), 'utf8'));
  const builtin = new Set([
    'view', 'scroll-view', 'swiper', 'swiper-item', 'movable-area', 'movable-view', 'cover-view',
    'cover-image', 'icon', 'text', 'rich-text', 'progress', 'button', 'checkbox', 'checkbox-group',
    'form', 'input', 'label', 'picker', 'picker-view', 'picker-view-column', 'radio', 'radio-group',
    'slider', 'switch', 'textarea', 'navigator', 'functional-page-navigator', 'audio', 'image',
    'video', 'camera', 'live-player', 'live-pusher', 'map', 'canvas', 'open-data', 'web-view',
    'ad', 'official-account', 'block', 'template', 'import', 'include', 'wxs', 'slot', 'page-meta',
    'navigation-bar', 'keyboard-accessory', 'match-media', 'page-container', 'share-element',
  ]);
  const errors = [];
  const wxmls = walk(MP_DIR, ['.wxml']);
  for (const f of wxmls) {
    const pageJson = f.replace(/\.wxml$/, '.json');
    let declared = Object.assign({}, app.usingComponents || {});
    if (fs.existsSync(pageJson)) {
      try {
        const j = JSON.parse(fs.readFileSync(pageJson, 'utf8'));
        Object.assign(declared, j.usingComponents || {});
      } catch (e) {
        /* 已在 JSON 用例中报错 */
      }
    }
    const names = Object.keys(declared);
    const src = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const re = /<([a-zA-Z][\w-]*)[\s/>]/g;
    let m;
    const seen = new Set();
    while ((m = re.exec(src)) !== null) {
      const tag = m[1];
      if (builtin.has(tag) || seen.has(tag)) continue;
      seen.add(tag);
      if (names.indexOf(tag) < 0) errors.push(rel(f) + ' -> <' + tag + '> 未声明');
    }
  }
  assert(errors.length === 0, '未声明的组件：\n' + errors.join('\n'));
});

// ---------- 7. 跳转目标已注册 ----------
test('体检：页面跳转 url 均指向已注册页面', () => {
  const app = JSON.parse(fs.readFileSync(path.join(MP_DIR, 'app.json'), 'utf8'));
  const errors = [];
  for (const f of walk(MP_DIR, ['.js'])) {
    const src = fs.readFileSync(f, 'utf8');
    const re = /url\s*:\s*['"`](\/pages\/[A-Za-z0-9_\/-]+)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const page = m[1].replace(/^\//, '');
      if (app.pages.indexOf(page) < 0) errors.push(rel(f) + ' -> ' + m[1]);
    }
  }
  assert(errors.length === 0, '跳转到未注册页面：\n' + errors.join('\n'));
});

// ---------- 8. WXSS 括号平衡 ----------
test('体检：全部 WXSS 花括号平衡', () => {
  const errors = [];
  for (const f of walk(MP_DIR, ['.wxss'])) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const ch of src) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      if (depth < 0) break;
    }
    if (depth !== 0) errors.push(rel(f) + ' -> 括号差 ' + depth);
  }
  assert(errors.length === 0, 'WXSS 括号问题：\n' + errors.join('\n'));
});

// ---------- 9. 路由权限 ----------
test('体检：管理端路由权限等级符合约定', () => {
  const routes = require(path.join(CF_DIR, 'config', 'route.js'));
  const errors = [];
  const expect = {
    'venue_manage/checkin_list': 2,
    'venue_manage/pending_list': 2,
    'venue_manage/checkin': 2,
    'venue_manage/companion_scan': 2,
    'venue_manage/block_user': 2,
    'venue_manage/court_board': 2,
    'venue_manage/reservation_detail': 2,
    'venue_manage/depart': 2,
    'venue_manage/companion_remove': 2,
    'venue/batch_close': 3,
    'venue/batch_close_timed': 3,
    'venue/recover_all': 3,
    'support/customer_qq_set': 3,
  };
  for (const r in expect) {
    if (!routes[r]) {
      errors.push(r + ' 路由缺失');
      continue;
    }
    if (routes[r].role !== expect[r]) {
      errors.push(r + ' role=' + routes[r].role + '，应为 ' + expect[r]);
    }
  }
  assert(errors.length === 0, '权限配置异常：\n' + errors.join('\n'));
});
