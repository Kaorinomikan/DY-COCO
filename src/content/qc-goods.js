/**
 * 千川 · 商品名完整显示 + 复制货号 + 商品抽屉伪全屏
 * ============================================================
 * 用户需求（2026-12-10，三轮真机反馈累积）：
 *   ① 「把抖店的复制货号和展示商品全名的功能搬过来」「放到新的分类【千川】」
 *   ② 「抽屉加宽变成伪全屏吧，在最左边这里留一些空隙给 X 号就好了；
 *      没有自动折行，商品 ID 也没有完整展示」
 *   ③ 「抽屉没有出现全屏的样子，而且名字也错位了」
 *   ④ 「鼠标指向的时候，会上下变动，收窄扩张」
 *
 * 【前两版为什么失败 —— 记下来，别再踩】
 *   · 抽屉：诊断报告操作轨迹一直「0 个抽屉」。`.ovui-drawer` 是 static，定位在外层
 *     `.ovui-drawer__wrap`，按「贴右缘 + 非 static」去认必然漏。
 *     ⇒ 宽度改由**样式表直接命中类名**，认不出节点也照样生效。
 *   · 折行错位：真机把商品列从 286 挤到 236、单元格 254→204、行高 78→138。
 *     去掉 nowrap 后表格按 min-content 收缩，「能换行」变成「被挤成竖排」，
 *     按钮被挤到 x=581（跑到了别的列上）—— 用户说的「错位」就是这个。
 *     ⇒ 折行必须**同时钉死列宽**：商品列 420px。
 *   · 按钮：上一版为了同排把名称改成 display:inline、给单元格加 overflow:visible，
 *     flex 文本列一被改就整行重排 ⇒ 与第四条「鼠标一放上去上下抽动」是同一件事。
 *     ⇒ 按钮改成名称元素的**子节点**，跟着名称自己的换行走；不再动 display / overflow。
 *
 * 【现在：样式全部收敛到一张样式表，JS 只负责插按钮】
 *   qcNameWrap   → 商品列定宽 420 + 名称/ID 放开 nowrap 与 clamp（不动 overflow、不动 display）
 *   qcCopyCode   → 名称末尾塞一枚 56×20 的「货号」按钮（判据走 item-code.js 唯一真源）
 *   qcDrawerWide → .ovui-drawer / .ovui-drawer__wrap 铺到「视口宽 - 64px」，左侧留 X
 *   关开关 = 重写样式表 + 摘掉按钮，页面没有 inline 残留要还原。
 *
 * 【取值口径】① 官方档：名称／行内干净文本里有「货号 xxx」；
 *   ② 推算档：名称末尾款号（dycPickCodeFromName）；两档都没有只提示、不猜。
 *   读文本一律剔除自家节点（认 data 属性不认文案，2026-10-18 #96 事故）。
 * ============================================================
 */
(function dycQcGoods() {
  'use strict';

  if (window.__dycQcGoodsLoaded) return;
  window.__dycQcGoodsLoaded = true;

  if (typeof dycReadFlags !== 'function' || typeof dycWatchFlags !== 'function' ||
      typeof dycPickCodeFromName !== 'function') {
    return;
  }
  if (!/^https:\/\/qianchuan\.jinritemai\.com\//.test(location.href)) return;

  var BTN_CLASS = 'dyc-qc-btn';
  var STYLE_ID = 'dyc-qc-style';
  var BTN_ATTR = 'data-dyc-qc-btn';

  /* 商品列宽度：原来 236~286 会把 60 字的名称挤成竖排；420 约等于「两行」，
     商品 ID（约 18 字）能整串占一行。只改这一个常量就能调宽窄。 */
  var COL_W = 420;
  /* 伪全屏左侧留白：给抽屉自己的关闭「X」留可点的位置（用户点名要的） */
  var DRAWER_GAP = 64;
  var DRAWER_MARK = 'data-dyc-qc-wide';
  var WRAP_MARK = 'data-dyc-qc-wide-wrap';
  var CONTENT_MARK = 'data-dyc-qc-wide-content';
  var CHILD_MARK = 'data-dyc-qc-child';

  var flags = null;
  var lastStat = '';
  var pending = false;
  var applyTimer = 0;

  /* ---------------- 样式表（唯一的样式入口） ---------------- */

  var BTN_CSS = [
    '.' + BTN_CLASS + ' {',
    '  all: initial;',
    '  display: inline-flex; align-items: center; justify-content: center;',
    /* 宽度固定 56px：flash 换文案时按钮不变宽，相邻内容不被推挤（同抖店口径） */
    '  width: 56px; height: 20px; padding: 0; flex: 0 0 auto;',
    '  margin-left: 6px; vertical-align: middle;',
    '  border: 1px solid #0075ff; border-radius: 4px;',
    '  background: #fff; color: #0075ff;',
    "  font: 12px/1 -apple-system, 'Microsoft YaHei', sans-serif;",
    '  white-space: nowrap !important; cursor: pointer; box-sizing: border-box;',
    '  opacity: .75; transition: opacity .15s, background .15s, color .15s;',
    '}',
    '.' + BTN_CLASS + ':hover { opacity: 1; background: #0075ff; color: #fff; }',
    '.' + BTN_CLASS + '.is-err { border-color: #86909c; color: #86909c; background: #fff; }',
    '.' + BTN_CLASS + '.is-err:hover { background: #86909c; color: #fff; }'
  ].join('\n');

  /* 商品列：定宽 + 放开 nowrap / clamp。
     刻意**不写** overflow 与 display ——
     上一版给单元格加 overflow:visible、给名称改 display:inline，
     鼠标悬停时操作区出现就整行重排（用户报的「上下变动、收窄扩张」）。
     `*:not(.dyc-qc-btn)` 是必须的，否则按钮自己的 nowrap 会被这条规则反压。 */
  var NAME_CSS = [
    'table.ovui-table th:nth-child(2),',
    'table.ovui-table td:nth-child(2),',
    'table.ovui-table col:nth-child(2) {',
    '  width: ' + COL_W + 'px !important;',
    '  min-width: ' + COL_W + 'px !important;',
    '  max-width: ' + COL_W + 'px !important;',
    '}',
    /* 列序也可能变：谁装着商品信息谁就是商品列（:has 不支持时自动忽略这条） */
    'table.ovui-table td:has(.product-info-cell) {',
    '  width: ' + COL_W + 'px !important;',
    '  min-width: ' + COL_W + 'px !important;',
    '  max-width: ' + COL_W + 'px !important;',
    '}',
    'table.ovui-table td:nth-child(2),',
    'table.ovui-table td:has(.product-info-cell) {',
    '  white-space: normal !important;',
    '  text-overflow: clip !important;',
    '}',
    /* 表格行放开定高：名称多行时跟着长高，不被 78px 的行裁掉 */
    'table.ovui-table tbody tr.ovui-tr { height: auto !important; }',
    'table.ovui-table td:nth-child(2) .product-info-cell,',
    'table.ovui-table td:has(.product-info-cell) .product-info-cell,',
    'table.ovui-table td:nth-child(2) .product-info-cell *:not(.' + BTN_CLASS + '),',
    'table.ovui-table td:has(.product-info-cell) .product-info-cell *:not(.' + BTN_CLASS + ') {',
    '  white-space: normal !important;',
    '  text-overflow: clip !important;',
    '  -webkit-line-clamp: unset !important;',
    '  max-height: none !important;',
    '}',
    /* flex 文本列默认 min-width:auto 会拒绝收缩 ⇒ 名称永远不换行，给 0 才肯折 */
    'table.ovui-table td:nth-child(2) .product-info-cell *,',
    'table.ovui-table td:has(.product-info-cell) .product-info-cell * { min-width: 0 !important; }'
  ].join('\n');

  /* 只放宽「拥有商品内容的最外层抽屉」。
     旧版命中所有 --right / __wrap，二三级抽屉也被拉满，父层全屏 wrap 又会盖住子层。
     现在由 syncDrawers() 给父层、父 wrap、父层自己的内容分别打标；后代/portal 子层不继承这些标记。 */
  var DRAWER_CSS = [
    '.ovui-drawer--right[' + DRAWER_MARK + '="1"] {',
    '  width: calc(100vw - ' + DRAWER_GAP + 'px) !important;',
    '  max-width: none !important;',
    '}',
    '.ovui-drawer__wrap[' + WRAP_MARK + '="1"] {',
    '  width: 100vw !important;',
    '  max-width: 100vw !important;',
    '}',
    '[' + CONTENT_MARK + '="1"] {',
    '  width: 100% !important;',
    '  max-width: none !important;',
    '}'
  ].join('\n');

  function buildCss() {
    var out = [BTN_CSS];
    if (flags.qcNameWrap !== false) out.push(NAME_CSS);
    if (flags.qcDrawerWide !== false) out.push(DRAWER_CSS);
    return out.join('\n');
  }

  function applyStyle() {
    var st = document.getElementById(STYLE_ID);
    if (!st) {
      st = document.createElement('style');
      st.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(st);
    }
    var css = buildCss();
    if (st.textContent !== css) st.textContent = css;
  }

  /* ---------------- 父子抽屉：只宽父层，后开子层置顶 ---------------- */

  var PRODUCT_OWN = '.product-table-box, .detail-product-tab, .ad-detail-wrapper, ' +
    '.detail-tabs-wrapper, .detail-tabs-content, .product-info-cell';
  var WIDE_CONTENT = '.ovui-drawer__body, .oc-drawer-body-wrap, .ad-detail-wrapper, ' +
    '.detail-tabs-wrapper, .detail-tabs-content, .product-table-box';
  var layerStates = [];
  var drawerTimer = 0;

  function ownNodes(drawer, selector) {
    var out = [];
    if (!drawer || !drawer.querySelectorAll) return out;
    var list;
    try { list = drawer.querySelectorAll(selector); } catch (e) { return out; }
    for (var i = 0; i < list.length; i++) {
      var owner = null;
      try { owner = list[i].closest('.ovui-drawer'); } catch (e2) { /* 忽略 */ }
      if (owner === drawer) out.push(list[i]);
    }
    return out;
  }

  function drawerForWrap(wrap) {
    var list = wrap.querySelectorAll('.ovui-drawer--right');
    for (var i = 0; i < list.length; i++) {
      try {
        if (list[i].closest('.ovui-drawer__wrap') === wrap) return list[i];
      } catch (e) { /* 忽略 */ }
    }
    return null;
  }

  function clearDrawerMarks() {
    var selector = '[' + DRAWER_MARK + '], [' + WRAP_MARK + '], [' +
      CONTENT_MARK + '], [' + CHILD_MARK + ']';
    var list = document.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) {
      list[i].removeAttribute(DRAWER_MARK);
      list[i].removeAttribute(WRAP_MARK);
      list[i].removeAttribute(CONTENT_MARK);
      list[i].removeAttribute(CHILD_MARK);
    }
  }

  function numericZ(el) {
    try {
      var n = parseInt(window.getComputedStyle(el).zIndex, 10);
      return isNaN(n) ? 0 : n;
    } catch (e) { return 0; }
  }

  function findState(el) {
    for (var i = 0; i < layerStates.length; i++) {
      if (layerStates[i].el === el) return layerStates[i];
    }
    return null;
  }

  function stateFor(el) {
    var found = findState(el);
    if (found) return found;
    var st = {
      el: el,
      z: el.style.getPropertyValue('z-index'),
      zp: el.style.getPropertyPriority('z-index'),
      position: el.style.getPropertyValue('position'),
      pp: el.style.getPropertyPriority('position'),
      baseZ: numericZ(el)
    };
    layerStates.push(st);
    return st;
  }

  function restoreProp(el, name, value, priority) {
    try {
      if (value) el.style.setProperty(name, value, priority || '');
      else el.style.removeProperty(name);
    } catch (e) { /* 尽力而为 */ }
  }

  function restoreLayer(st) {
    if (!st || !st.el) return;
    restoreProp(st.el, 'z-index', st.z, st.zp);
    restoreProp(st.el, 'position', st.position, st.pp);
    try { st.el.removeAttribute(CHILD_MARK); } catch (e) { /* 忽略 */ }
  }

  function follows(parent, child) {
    var a = parent.wrap || parent.drawer;
    var b = child.wrap || child.drawer;
    if (!a || !b || a === b) return a === b && parent.drawer !== child.drawer;
    try {
      if (a.contains(b) || parent.drawer.contains(child.drawer)) return true;
      return !!(a.compareDocumentPosition(b) & 4); // DOCUMENT_POSITION_FOLLOWING
    } catch (e) { return false; }
  }

  function syncDrawers() {
    clearDrawerMarks();
    if (!flags || flags.qcDrawerWide === false) {
      for (var x = layerStates.length - 1; x >= 0; x--) restoreLayer(layerStates[x]);
      layerStates = [];
      return;
    }

    var records = [];
    var wraps = document.querySelectorAll('.ovui-drawer__wrap');
    var i, drawer, wrap;
    for (i = 0; i < wraps.length; i++) {
      drawer = drawerForWrap(wraps[i]);
      if (drawer) records.push({ wrap: wraps[i], drawer: drawer, outer: false, parent: null });
    }
    /* 同一 wrap 里叠多个抽屉时，也要为每个抽屉各建一条记录。 */
    var drawers = document.querySelectorAll('.ovui-drawer--right');
    for (i = 0; i < drawers.length; i++) {
      var found = false;
      for (var j = 0; j < records.length; j++) if (records[j].drawer === drawers[i]) { found = true; break; }
      if (found) continue;
      try { wrap = drawers[i].closest('.ovui-drawer__wrap'); } catch (e) { wrap = null; }
      records.push({ wrap: wrap, drawer: drawers[i], outer: false, parent: null });
    }

    /* 第一遍只认最外层商品抽屉；后出现的商品抽屉即使也有商品内容，也只能当子层。 */
    for (i = 0; i < records.length; i++) {
      var r = records[i];
      var prior = null;
      for (var p = 0; p < i; p++) {
        if (records[p].outer && follows(records[p], r)) { prior = records[p]; break; }
      }
      if (prior || r.drawer.__dycQcWasChild || !ownNodes(r.drawer, PRODUCT_OWN).length) continue;
      r.outer = true;
      r.drawer.setAttribute(DRAWER_MARK, '1');
      if (r.wrap) r.wrap.setAttribute(WRAP_MARK, '1');
      var contents = ownNodes(r.drawer, WIDE_CONTENT);
      for (var c = 0; c < contents.length; c++) contents[c].setAttribute(CONTENT_MARK, '1');
    }

    /* 第二遍协调子层。独立 portal 调 wrap；同 wrap 嵌套只调 drawer，绝不动父 wrap。 */
    var desired = [];
    var top = 0;
    for (i = 0; i < records.length; i++) {
      var child = records[i];
      if (child.outer) { top = Math.max(top, numericZ(child.wrap || child.drawer)); continue; }
      var parent = null;
      for (var q = i - 1; q >= 0; q--) {
        if (records[q].outer && follows(records[q], child)) { parent = records[q]; break; }
      }
      if (!parent) continue;
      child.drawer.__dycQcWasChild = true;
      var separate = child.wrap && child.wrap !== parent.wrap;
      var target = separate ? child.wrap : child.drawer;
      var parentLayer = separate ? (parent.wrap || parent.drawer) : parent.drawer;
      var parentZ = numericZ(parentLayer);
      var old = findState(target);
      var platformZ = old ? old.baseZ : numericZ(target);
      var need = Math.max(parentZ + 1, top + 1);
      var z = Math.max(platformZ, need);
      target.setAttribute(CHILD_MARK, '1');
      if (z > platformZ) {
        old = old || stateFor(target);
        if (String(z) !== target.style.getPropertyValue('z-index') || !target.style.getPropertyPriority('z-index')) {
          target.style.setProperty('z-index', String(z), 'important');
        }
        var position = '';
        try { position = window.getComputedStyle(target).position; } catch (e4) { /* 忽略 */ }
        if (!separate && position === 'static') target.style.setProperty('position', 'relative', 'important');
        desired.push(old);
      } else if (old) {
        /* 平台已经把子层放对：撤掉扩展旧写入，不覆盖平台自己的层级。 */
        restoreLayer(old);
      }
      top = Math.max(top, parentZ, z);
    }
    for (i = layerStates.length - 1; i >= 0; i--) {
      if (desired.indexOf(layerStates[i]) < 0) {
        restoreLayer(layerStates[i]);
        layerStates.splice(i, 1);
      }
    }
  }

  function scheduleDrawers() {
    clearTimeout(drawerTimer);
    drawerTimer = setTimeout(function () {
      drawerTimer = 0;
      try { syncDrawers(); } catch (e) { /* 下轮变化时重试 */ }
    }, 40);
  }

  /* ---------------- 文本工具（认属性、不认文案） ---------------- */

  function isOurNode(el) {
    return !!el && el.nodeType === 1 && el.getAttribute && el.getAttribute(BTN_ATTR) !== null;
  }

  function textOf(root, limit) {
    if (!root) return '';
    var out = '';
    var budget = limit || 400;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var p = n.parentElement;
      if (p && isOurNode(p)) continue;
      var t = n.nodeValue;
      if (!t) continue;
      out += t;
      if (out.length > budget) break;
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  function removeButtons() {
    var btns = document.querySelectorAll('[' + BTN_ATTR + '="1"]');
    for (var i = 0; i < btns.length; i++) {
      try { btns[i].remove(); } catch (e) { /* 忽略 */ }
    }
  }

  /* ---------------- 名称定位 ---------------- */

  var NAME_HINT = /name|title|Name|Title/;

  /**
   * 找商品名元素：类名像 name/title 的优先，其次「文本最长的那片叶子」。
   * 排除「商品ID xxx」这类 ID 行与纯数字/金额，跳过自家按钮。
   */
  function pickNameEl(root) {
    if (!root || root.nodeType !== 1) return null;
    var i, el, t;

    var hinted = root.querySelectorAll('[class*="name"], [class*="Name"], [class*="title"], [class*="Title"]');
    var best = null;
    var bestLen = 0;
    for (i = 0; i < hinted.length; i++) {
      el = hinted[i];
      if (isOurNode(el)) continue;
      t = textOf(el, 260);
      if (t.length < 8 || t.length > 260) continue;
      if (/^(?:商品ID|ID)\s*[:：]?\s*\d/i.test(t)) continue;
      if (!NAME_HINT.test(String(el.className || ''))) continue;
      if (t.length > bestLen) { best = el; bestLen = t.length; }
    }
    if (best) return best;

    var all = root.querySelectorAll('*');
    var longBest = null;
    var longLen = 0;
    for (i = 0; i < all.length; i++) {
      el = all[i];
      if (isOurNode(el) || el.childElementCount) continue;
      t = textOf(el, 260);
      if (t.length < 8 || t.length > 260) continue;
      if (/^(?:商品ID|ID)\s*[:：]?\s*\d/i.test(t)) continue;
      if (/^[\d.,¥￥%\s:：-]+$/.test(t)) continue;
      if (t.length > longLen) { longBest = el; longLen = t.length; }
    }
    return longBest;
  }

  /* ---------------- 货号：取值 / 按钮 ---------------- */

  function readCode(nameEl) {
    var text = textOf(nameEl, 400);
    var tail = text.slice(-24);
    var row = null;
    if (nameEl && nameEl.closest) {
      row = nameEl.closest('tr') || nameEl.closest('.ovui-drawer');
    }
    var scope = text;
    if (row) scope = text + '\n' + textOf(row, 3000);

    if (typeof dycFindOfficialInText === 'function') {
      var official = dycFindOfficialInText(scope);
      if (official) return { code: official, from: 'official', tail: tail };
    }
    var guess = dycPickCodeFromName(text);
    return { code: guess, from: guess ? 'guess' : 'none', tail: tail };
  }

  function copyText(text, done) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { done(true); },
          function () { done(fallbackCopy(text)); }
        );
        return;
      }
    } catch (e) { /* 落到兜底 */ }
    done(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function say(message, type, opts) {
    try {
      if (typeof toast === 'function') {
        var o = {};
        for (var k in (opts || {})) {
          if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
        }
        o.keepHistory = false;
        o.source = o.source || '千川货号';
        toast(message, type, o);
      }
    } catch (e) { /* 消息条不在也不影响复制 */ }
  }

  function flash(btn, text, isErr) {
    if (btn.__dycOrigText == null) btn.__dycOrigText = btn.textContent;
    btn.textContent = text;
    if (isErr) btn.classList.add('is-err'); else btn.classList.remove('is-err');
    clearTimeout(btn.__dycTimer);
    btn.__dycTimer = setTimeout(function () {
      btn.textContent = btn.__dycOrigText;
      btn.classList.remove('is-err');
    }, 1500);
  }

  function noteDiag(action, detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note(action, detail, result);
    } catch (e) { /* 诊断失败不许影响主流程 */ }
  }

  function makeButton() {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BTN_CLASS;
    btn.textContent = '货号';
    btn.setAttribute(BTN_ATTR, '1');
    btn.title = '点击复制货号 · 平台有货号取官方值，没有则取商品名末尾款号';
    btn.addEventListener('click', function (e) {
      /* 只停自己这枚按钮的冒泡：行本身有「点开商品抽屉」的链路 */
      e.preventDefault();
      e.stopPropagation();
      var nameEl = btn.__dycNameEl;
      if (!nameEl || !nameEl.isConnected) nameEl = btn.parentElement;
      var r = readCode(nameEl);
      noteDiag('货号取值', '尾[' + r.tail + ']｜档=' + r.from, r.code || '无货号');
      if (!r.code) {
        btn.title = '这一行没找到货号 —— 平台没展示货号，商品名末尾也不是款号（只认名称末尾）';
        flash(btn, '无货号', true);
        say('这一行没找到货号', 'warning', {});
        return;
      }
      btn.title = '货号：' + r.code +
        (r.from === 'guess' ? '（按商品名末尾推算，不是平台货号）' : '（平台货号）');
      copyText(r.code, function (ok) {
        flash(btn, ok ? '已复制' : '复制失败', !ok);
        if (ok) say(r.code, 'success', { count: '已复制', standalone: true });
        else say('复制失败，请重试', 'warning', {});
      });
    });
    return btn;
  }

  /**
   * 按钮放进名称元素**内部**末尾。
   *
   * 为什么不放名称外面（上一版做法）：放外面就得把名称改成 display:inline 才能同排，
   * 千川文本列是 flex，一改整行错位、悬停时来回抽动。
   * 放进名称内部，按钮跟着名称自己的换行走，永远不越出商品单元格，也不改任何布局属性。
   */
  function ensureButton(nameEl) {
    if (!nameEl || nameEl.nodeType !== 1) return null;
    var scope = null;
    try {
      scope = nameEl.closest('tr') || nameEl.closest('.ovui-drawer') || nameEl.parentElement;
    } catch (e) { scope = nameEl.parentElement; }

    var existing = scope && scope.querySelector('[' + BTN_ATTR + '="1"]');
    var btn = existing || makeButton();
    btn.__dycNameEl = nameEl;
    if (!existing) nameEl.appendChild(btn);
    return btn;
  }

  /* ---------------- 一轮应用 ---------------- */

  function productCell(row) {
    return row.querySelector('.product-info-cell') ||
      row.querySelector('.product-info-main') ||
      row.querySelector('[class*="product-info"]') ||
      row.querySelector('[class*="goods-info"]');
  }

  function apply() {
    if (!flags) return;
    applyStyle();
    syncDrawers();

    var rows = document.querySelectorAll('tr');
    var total = 0;
    var withBtn = 0;
    for (var i = 0; i < rows.length; i++) {
      var cell = productCell(rows[i]);
      if (!cell) continue;
      total++;
      if (flags.qcCopyCode !== false) {
        var nameEl = pickNameEl(cell);
        if (nameEl && ensureButton(nameEl)) withBtn++;
      }
    }

    /* 抽屉内的货号按钮：宽度靠样式表，不依赖这里认没认出抽屉；
       认不出来只是少一枚抽屉内按钮，主功能不受影响。 */
    if (flags.qcCopyCode !== false) {
      var zones = document.querySelectorAll('.ovui-drawer .product-table-box, .ovui-drawer .detail-product-tab');
      for (var j = 0; j < zones.length; j++) {
        var dn = pickNameEl(zones[j]);
        if (dn && ensureButton(dn)) withBtn++;
      }
    }

    var sig = total + '行/' + withBtn + '按钮';
    if (sig !== lastStat) {
      lastStat = sig;
      noteDiag('千川货号', '商品行 ' + total + ' 行', withBtn + ' 枚货号按钮');
    }
  }

  function schedule() {
    if (pending) return;
    pending = true;
    clearTimeout(applyTimer);
    applyTimer = setTimeout(function () {
      pending = false;
      try { apply(); } catch (e) { /* 单轮失败等下轮重试 */ }
    }, 160);
  }

  /* ---------------- 启动 ---------------- */

  function onFlags(next) {
    flags = next || {};
    removeButtons();     // 先摘干净再按新值重建（幂等，不叠按钮）
    apply();
  }

  try {
    dycReadFlags().then(onFlags, function () { onFlags({}); });
  } catch (e) { onFlags({}); }

  try {
    dycWatchFlags(function (next) { onFlags(next); });
  } catch (e2) { /* 离线自测时没有扩展环境 */ }

  try {
    var mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true });
    /* 平台有时只切 class/style 来关二三级抽屉，不增删节点；单独观察，避免重扫商品表。 */
    var drawerMo = new MutationObserver(scheduleDrawers);
    drawerMo.observe(document.body, {
      subtree: true, attributes: true,
      attributeFilter: ['class', 'style', 'open', 'aria-hidden']
    });
  } catch (e3) { /* 老内核没有 MutationObserver 时靠下面的兜底定时器 */ }

  setInterval(schedule, 2500);
  window.addEventListener('resize', schedule);
})();
