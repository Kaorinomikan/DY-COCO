/**
 * 调试面板(2026-10-16 从 clear-stock.js 迁出,独立成文件)
 *
 * 为什么独立成文件:
 *   原实现里 isDebugMode() / initDebugPanel() 定义在 clear-stock.js、
 *   mountDebugPanel() 定义在 main.js,而这两个文件**只注入商品列表页**。
 *   于是中控台开了调试模式只有橙色徽标、没有面板 —— 而中控台恰恰是功能最密集
 *   (搜索 / 序号定位 / 货号复制 / 上滑到顶 / 名称换行 / 隐藏元素)、最需要诊断的页面。
 *   独立成文件后两组都注入,面板自带挂载,不再依赖 main.js。
 *
 * 顺带修好一处既有失效:
 *   src/live/locate.js 的 debugLogProductIdentify() 里写着
 *     if (typeof isDebugMode === 'function' && !isDebugMode()) return;
 *   但中控台那组脚本里原本没有 isDebugMode ⇒ typeof 得 'undefined' ⇒ 条件短路 ⇒
 *   该门禁从来没拦住过任何东西。isDebugMode 随本文件进入中控台后,门禁才真正生效。
 *
 * 设计约束(2026-12-13 用户定:左侧「调」悬浮球,取代「点标记弹大窗」):
 *   ① **进入调试态只出圆球,不弹面板** —— 页面左侧正中挂一枚 44px 白底「调」圆球
 *      (半嵌:平时露出 30px),没有任何提示性动效;桌面待机完全静止,
 *      只有鼠标悬停才有位移与光环。开关打开 ≠ 现在就要看日志。
 *   ② **圆球是唯一入口,收起即回圆球** —— 点球展开面板,面板自带「收起」按钮;
 *      点面板外任何位置或按 Esc 也收起(点面板内部不收起)。面板不再从消息盒子
 *      位置弹出、不再与盒子高度联动 —— 两条路径彻底解耦。
 *   ③ **面板固定贴左中线,不可拖动** —— 左 10px、垂直居中、宽 340px,
 *      高度上限跟着视口走;取消 2026-11-01 的自由拖动,位置永远可预期。
 *   ④ 固定 px + Shadow DOM 隔离 —— 注入式控件不随页面缩放变大小,也不被页面 CSS 污染
 *   ⑤ 日志双写 —— 面板上实时可见(人看) + 进 __dycDiag 轨迹缓冲(报告带走,AI 看)。
 *      面板未打开期间产生的日志先进内存缓冲(限 200 条),打开时一次性回填 ——
 *      否则「点开之前发生的事」全丢,而恰恰那些是最需要看的。
 *   ⑥ 点左下角标记**只开合消息盒子**,不再顺带打开调试面板。
 *
 * 对外接口(挂到隔离世界的 window,供同组脚本调用):
 *   isDebugMode()          当前是否调试态
 *   debugLog(msg)          记一条调试日志(双写)
 *   dybDebugPanel.open()   挂载/展开面板(非调试态下无效)
 *   dybDebugPanel.close()  收起面板
 *   dybDebugPanel.isOpen() 面板是否已挂载
 */
(function () {
  'use strict';

  if (window.__DYB_DEBUG_PANEL__) return;        // 防重复注入
  window.__DYB_DEBUG_PANEL__ = true;

  // ⚠️ 这个 id 是契约,不要改:
  //    · row-scan.js 靠 closest('#dyb-debug-panel') 跳过扩展自身节点
  //    · flags.js 的 DYC_DIAG_WIDGET_NAMES 靠它显示中文名
  //    · diag.js 的 collectWidgets 靠 [id^="dyb-"] 扫到它
  //    · 走 Shadow DOM 后,id 留在 host 上,上面三处照旧有效
  var HOST_ID = 'dyb-debug-panel';

  /* ==========================================================
   * 一、调试态判定
   * ========================================================== */

  // 先按 URL 判定(同步、立即可用),再异步用 storage 修正。
  //
  // 修正值必须**缓存**下来 —— 不能直接判断 get() 的返回值:
  // MV3 的 chrome.storage.local.get 在不传回调时返回 Promise,
  // 对 Promise 取 .dybDebug 永远是 undefined,等于这段逻辑从来没生效过
  // (历史实现就是这么写的,26.10.11.3 一并修正)。
  var dybDebugOn = /[?&]dyb_debug=1/.test(location.href);
  try {
    chrome.storage.local.get('dybDebug', function (r) {
      if (chrome.runtime.lastError) return;
      dybDebugOn = !!(r && r.dybDebug);
      scheduleMark();

      // ⚠️ 这里**只补标记与圆球,不挂面板**。
      // 进入调试态 ≠ 现在就要看日志:面板仍然要用户点左侧圆球才展开。
      // 圆球由 scheduleMark → ensureBall 补齐,面板交给 openPanel。
    });
  } catch (e) {
    console.warn('[DYB] 读取调试开关失败,沿用 URL 判定');
  }

  /* ---------- 开关即时生效(2026-10-16;2026-12-13 改「圆球常驻」) ----------
   * 弹窗拨开关**不再改写页面地址** —— 那会让整页重载,正在填的表单、
   * 滚动位置、页面状态全丢(用户明确不要这个副作用)。
   * 改为由本脚本订阅开关变化,就地生效:
   *   开 → 补标记、挂圆球,**不弹面板**。标记由 anchor.js 自己变橙。
   *   关 → 摘掉面板与圆球(已经展开的一并收掉)。
   *
   * 关闭时若地址里还留着 dyb_debug=1,顺手静默摘掉 —— 不导航、不刷新。
   * 不摘的话「地址带参数」本身就是调试态来源,圆球摘了会被判定重新挂上,
   * 开关看起来就关不掉。
   */
  try {
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== 'local' || !changes || !changes.dybDebug) return;
        dybDebugOn = !!changes.dybDebug.newValue;

        /* 2026-10-18 用户定「检查一下其他按钮有没有漏设计弹提示」:
         * 调试模式原先**完全不出声** —— 拨开/关掉只看到橙色标记切换,
         * 左下角一条提示都没有,与其他 14 个开关不一致。
         * 提示放在**页面侧**(而不是弹窗里),因为它要对「在弹窗里拨」和
         * 「别的标签页拨」两种情形都生效;anchor.js 也在订阅同一个键,
         * 但那里只换标记、不发声,不会重复。
         *
         * ⚠️ 2026-12-13 起入口换成左侧圆球:这里只补标记与圆球,**不弹面板** ——
         *    所以下面是 `scheduleMark(); ensureBall(); return;`,不是 `boot()`。
         */
        if (typeof toast === 'function') {
          toast(dybDebugOn ? '已开启' : '已关闭', 'info', { source: '调试模式' });
        }

        if (dybDebugOn) { scheduleMark(); ensureBall(); return; }   // 开:补标记与圆球,不弹面板

        clearUrlParam();
        ensureMark();
        if (!isDebugMode()) { teardown(); removeBall(); }
      });
    }
  } catch (e) {
    console.warn('[DYB] 订阅调试开关失败,关闭时仍需手动刷新');
  }

  /** 静默摘掉地址里的 dyb_debug=1(不导航、不刷新页面) */
  function clearUrlParam() {
    if (!/[?&]dyb_debug=1/.test(location.href)) return;
    try {
      var u = new URL(location.href);
      u.searchParams.delete('dyb_debug');
      var out = u.toString();
      if (out.charAt(out.length - 1) === '?') out = out.slice(0, -1);
      history.replaceState(null, '', out);
    } catch (e) {
      console.warn('[DYB] 清理地址调试参数失败');
    }
  }

  /** 摘掉调试面板。幂等:没挂过就当无事发生。
   *  必须同时把 shadow 置空 —— 否则 $() 会在已脱离文档的 Shadow 树上
   *  找元素,后续 debugLog 写进一棵看不见的树里,面板重新打开时日志缺失。
   *
   *  2026-12-13:面板位置固定、不可拖动,这里不再需要保留/忘记位置;
   *  圆球由 showBall()/removeBall() 单独负责,不随面板节点一起摘。 */
  function teardown() {
    unbindResize();                  // 视口变化的高度上限监听一并收掉
    var host = document.getElementById(HOST_ID);
    if (host && host.parentNode) host.parentNode.removeChild(host);
    shadow = null;
    hostEl = null;
    closing = false;
  }

  function isDebugMode() {
    // 两处任一为真即算调试模式(与改造前同口径):
    //   storage —— 弹窗开关,拨完由上面的订阅即时生效,不需要刷新
    //   URL     —— 用户手输参数进入,或点过弹窗的「加参数并刷新」
    return dybDebugOn || /[?&]dyb_debug=1/.test(location.href);
  }

  /* ==========================================================
   * 二、面板样式
   * ========================================================== */

  // 选择器一律单行写 —— 降级模式(见 buildHost)要靠正则给每条规则加 host 前缀。
  //
  // 配色(2026-12-11 用户第三轮定稿「方案 I」):
  //   ①「真正出现文字的地方必须纯白」—— 面板底、标题栏底、日志区底、降级文本框底
  //      一律 #ffffff,不许整块染浅色(前几版浅蓝/浅绿/浅紫整块染底被否)。
  //   ②颜色只放在不当文字载体的地方 —— 顶部一条 2px 紫渐变细线、标题前小方块、
  //      「已开启」徽标、主按钮、各级描边。
  //   ③色相刻意避开消息盒子(米白 + 靛蓝头),用紫 #6d4fd6,同屏不混。
  //   更早被否的两版:深灰底(#22252c)终端配色;白底 + 靛蓝(与消息盒子同色系)。
  //
  // 开合动效(2026-12-13 用户定「从圆球展开、收起回圆球」):
  //   以**左侧中线**为原点,横向展开/收回 —— 淡入淡出 + 从左侧 14px 归位 +
  //   0.96 → 1,不再有任何纵向位移(2026-12-11 用户否掉过「下坠」)。
  //   收起走同一路径反向,面板收完才摘节点,圆球随后回弹出现。
  var CSS = `
.panel {
  all: initial;
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-height: 520px;
  max-height: var(--dyb-panel-max, 520px);
  overflow-y: auto;
  background: #ffffff;
  color: #1f2329;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
  font-size: 12px;
  line-height: 1.7;
  padding: 0 14px 14px;
  border: 1px solid #e5e0f2;
  border-radius: 14px;
  box-shadow: 0 18px 38px rgba(52,35,96,.16), 0 2px 8px rgba(52,35,96,.06);
  transform-origin: left center;
  transition: opacity .2s ease, transform .22s cubic-bezier(.2,.8,.2,1);
}
/* 顶部紫渐变细线:绝对定位,压在标题栏白底之上,不占文字空间 */
.panel::before {
  content: ''; position: absolute; left: 0; right: 0; top: 0; height: 2px;
  background: linear-gradient(90deg, #6d4fd6, #b39bee);
}
/* 展开起点:挂载后先落在这个状态,强制一次重排再切 .is-in,让过渡真正跑起来 */
.panel.is-entering {
  opacity: 0;
  transform: translateX(-14px) scale(.96);
}
.panel.is-in {
  opacity: 1;
  transform: none;
}
/* 收起:同一条路径反向,过渡更短(收比开快,手感才不拖) */
.panel.is-closing {
  opacity: 0;
  transform: translateX(-14px) scale(.96);
  transition: opacity .16s ease, transform .18s cubic-bezier(.4,0,.6,1);
}
.panel * { box-sizing: border-box; }
.head {
  flex: none;
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; margin: 0 -14px 11px; padding: 12px 14px;
  background: #ffffff;
  border-bottom: 1px solid #f1eef9;
  border-radius: 13px 13px 0 0;
  user-select: none; -webkit-user-select: none;
}
.title { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; letter-spacing: .2px; }
.title::before { content: ''; flex: none; width: 7px; height: 7px; border-radius: 2px; background: #6d4fd6; }
.active {
  font-size: 10px; font-weight: 500; line-height: 16px; padding: 0 7px;
  color: #6d4fd6; border: 1px solid rgba(109,79,214,.3); border-radius: 999px;
  margin-left: 2px; white-space: nowrap;
}
.close {
  flex: none; display: flex; align-items: center; gap: 3px;
  height: 26px; padding: 0 9px 0 10px; font-size: 12px;
  cursor: pointer; background: transparent; color: #7c8595;
  border: 1px solid #e7e1f5; border-radius: 8px; font-family: inherit;
  line-height: 1;
}
.close svg { width: 12px; height: 12px; display: block; }
.close:hover { background: #f5f3fc; color: #1f2329; border-color: #ded6f2; }
.hint { flex: none; color: #8a93a3; font-size: 11px; margin-bottom: 9px; }
.log {
  flex: 1 1 auto; min-height: 60px; max-height: 200px; overflow-y: auto;
  padding: 9px 12px; background: #ffffff; border-radius: 10px;
  border: 1px solid #f1eef9; color: #2b3140; line-height: 1.8;
  font-family: Consolas, Monaco, "Microsoft YaHei", monospace;
  overflow-wrap: anywhere; word-break: break-word; scrollbar-width: thin;
  scrollbar-color: #d8d2ec transparent;
}
.log-line { display: flex; align-items: baseline; gap: 8px; }
.log-time { flex: none; color: #9aa3b3; font-variant-numeric: tabular-nums; }
.log-text { min-width: 0; white-space: pre-wrap; }
.log .dim { color: #9aa3b3; }
.btns { flex: none; margin-top: 11px; display: flex; flex-wrap: wrap; gap: 8px; }
.btns button {
  flex: 1 1 128px; min-width: 0; padding: 6px 10px; font-size: 12px;
  cursor: pointer; background: #f7f5fd; color: #2b3140;
  border: 1px solid #e7e1f5; border-radius: 8px; font-family: inherit; line-height: 18px;
}
.btns button:hover { background: #f0edfa; border-color: #ded6f2; }
.btns #dyb-debug-report { color: #ffffff; background: #6d4fd6; border-color: #6d4fd6; font-weight: 600; }
.btns #dyb-debug-report:hover { background: #5c41c0; border-color: #5c41c0; }
.btns #dyb-debug-clear {
  flex: 0 0 auto; margin-left: auto; line-height: 18px;
  background: transparent; color: #8a93a3; border-color: transparent;
}
.btns #dyb-debug-clear:hover { background: #f5f3fc; color: #1f2329; }
.panel button:focus-visible { outline: 2px solid #6d4fd6; outline-offset: 2px; }
.btns button:disabled { opacity: .6; cursor: default; }
.msg {
  flex: none;
  margin-top: 12px; font-size: 12px; line-height: 1.6;
  color: #5c6678; overflow-wrap: anywhere;
}
.msg.ok { color: #12805c; }
.msg.err { color: #cf3f3f; }
.msg[hidden] { display: none; }
.fallback {
  flex: none;
  display: block; width: 100%; margin-top: 10px; min-height: 140px;
  background: #ffffff; color: #2b3140; border: 1px solid #e7e1f5;
  border-radius: 8px; padding: 12px; font-family: Consolas, Monaco, monospace; font-size: 12px;
  resize: vertical;
}
.fallback[hidden] { display: none; }
`;

  /** 降级用:给每条规则加 host 前缀,避免样式泄漏到页面 */
  function scopedCss() {
    return CSS.replace(/(^|\n)([^\n{}]+)\{/g, function (m, br, sel) {
      var s = sel.trim();
      if (!s) return m;
      return br + '#' + HOST_ID + ' ' + s + '{';
    });
  }

  /* ==========================================================
   * 二之二、左侧「调」圆球(2026-12-13)
   *
   * 为什么单独一枚宿主:
   *   面板是「点开才有」的临时节点(isOpen() 也以它为准),而圆球要在整个
   *   调试态里常驻。合成一个宿主会让 isOpen() 失真、日志也会往看不见的
   *   DOM 里写;分开之后缓冲逻辑一行都不用改。
   *
   * 位置:fixed、左 -14px、垂直居中 —— 半嵌进左边缘,平时露出 30px;
   *   悬停左移到 -4px 并轻微放大,离开即回位。待机不加任何呼吸/轮播动效,
   *   用户 2026-12-13 明确「不指它就不该有反应」。
   * ========================================================== */

  var BALL_ID = 'dyb-debug-ball';
  var ballHost = null;    // 圆球宿主
  var ballShadow = null;  // 圆球 Shadow 根;老内核降级为 null

  // 圆球样式写在 :host 上 —— 宿主本身就是那颗球,不必再套一层容器。
  // 与面板同一套配色:白底 + 紫描边 + 紫字,文字区保持纯白。
  var BALL_CSS = `
:host {
  all: initial;
  position: fixed;
  left: -14px;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  border-radius: 50%;
  box-sizing: border-box;
  z-index: 2147483646;
  display: block;
  transition: left .18s cubic-bezier(.2,.8,.2,1),
              transform .18s cubic-bezier(.2,.8,.2,1),
              opacity .16s ease;
}
:host(:hover) { left: -4px; transform: translateY(-50%) scale(1.05); }
:host(:active) { transform: translateY(-50%) scale(.97); }
:host(.is-hidden) { opacity: 0; pointer-events: none; transform: translateY(-50%) scale(.86); }
:host(.is-pop) { animation: dyb-ball-pop .16s ease; }
:host::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: 50%;
  border: 1px solid rgba(109,79,214,.5);
  opacity: 0;
  pointer-events: none;
}
:host(:hover)::after { animation: dyb-ball-ring 1.6s ease-out infinite; }
@keyframes dyb-ball-ring {
  0%   { opacity: .55; transform: scale(1); }
  70%  { opacity: 0;   transform: scale(1.52); }
  100% { opacity: 0;   transform: scale(1.52); }
}
@keyframes dyb-ball-pop {
  from { opacity: 0; transform: translateY(-50%) scale(.86); }
  to   { opacity: 1; transform: translateY(-50%) scale(1); }
}
.ball {
  all: unset;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  border-radius: 50%;
  background: #ffffff;
  border: 1px solid #e7e1f5;
  color: #6d4fd6;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  box-shadow: 0 4px 12px rgba(52,35,96,.14), 0 1px 3px rgba(52,35,96,.06);
  transition: box-shadow .18s ease, border-color .18s ease, color .18s ease;
}
:host(:hover) .ball {
  color: #5c41c0;
  border-color: #d9cff2;
  box-shadow: 0 8px 20px rgba(52,35,96,.20), 0 2px 6px rgba(52,35,96,.08);
}
.ball:focus-visible { outline: 2px solid #6d4fd6; outline-offset: 2px; }
`;

  /** 建圆球宿主(不挂载)。老内核不支持 Shadow DOM 时退化成行内样式节点。 */
  function buildBall() {
    var host = document.createElement('div');
    host.id = BALL_ID;
    host.setAttribute('data-dyc-skip', '1');

    var root = null;
    try {
      ballShadow = host.attachShadow({ mode: 'open' });
      var style = document.createElement('style');
      style.textContent = BALL_CSS;
      ballShadow.appendChild(style);
      root = ballShadow;
    } catch (e) {
      ballShadow = null;
      // 降级:没有 Shadow 就用行内样式保住「白底紫字圆球 + 可点」,
      // 悬停动效与光环放弃 —— 隔离性降级,但入口不能丢。
      host.style.cssText = 'position:fixed;left:-14px;top:50%;width:44px;height:44px;'
        + 'margin-top:-22px;border-radius:50%;background:#fff;border:1px solid #e7e1f5;'
        + 'color:#6d4fd6;font:600 17px/44px -apple-system,"Microsoft YaHei",sans-serif;'
        + 'text-align:center;cursor:pointer;z-index:2147483646;'
        + 'box-shadow:0 4px 12px rgba(52,35,96,.14)';
      host.textContent = '调';
      host.addEventListener('click', function () { openPanel(); });
      console.warn('[DYB] Shadow DOM 不可用,调试圆球降级为普通节点');
      return host;
    }

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ball';
    btn.textContent = '调';
    btn.title = '调试';
    btn.setAttribute('aria-label', '调试面板');
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openPanel();
    });
    root.appendChild(btn);
    return host;
  }

  /** 确保圆球在场(调试态下)。未就绪 / 非调试态静默返回 null。 */
  function ensureBall() {
    if (!isDebugMode()) return null;
    if (!document.body) return null;
    var mounted = document.getElementById(BALL_ID);
    if (mounted) { ballHost = mounted; return mounted; }
    try {
      ballHost = buildBall();
      document.body.appendChild(ballHost);
    } catch (e) {
      ballHost = null;
      console.warn('[DYB] 调试圆球创建失败', e);
      return null;
    }
    // 被平台弹层盖住时让位(可逆),避免挡在别人的弹窗上;面板本身不受管,
    // 因为调试时常要看「弹层打开时」的日志,不能被自己的让位规则藏掉。
    try {
      var g = window.dycOverlayGuard;
      if (g && typeof g.bind === 'function') g.bind(ballHost, { mode: 'hide' });
    } catch (e) { /* 没有共享层不影响圆球 */ }
    return ballHost;
  }

  function removeBall() {
    var host = document.getElementById(BALL_ID);
    try {
      var g = window.dycOverlayGuard;
      if (g && typeof g.unbind === 'function' && host) g.unbind(host);
    } catch (e) { /* 忽略 */ }
    if (host && host.parentNode) host.parentNode.removeChild(host);
    ballHost = null;
    ballShadow = null;
  }

  /** 面板展开时球缩没(不摘节点,收起时原地回来) */
  function hideBall() {
    var host = document.getElementById(BALL_ID) || ballHost;
    if (host) host.classList.add('is-hidden');
  }

  /** 面板收起后球回弹出现 */
  function showBall(pop) {
    var host = ensureBall();
    if (!host) return;
    host.classList.remove('is-hidden');
    if (pop) {
      host.classList.remove('is-pop');
      void host.offsetWidth;   // 强制重排,连点也能重放一次回弹
      host.classList.add('is-pop');
      setTimeout(function () { host.classList.remove('is-pop'); }, 220);
    }
  }

  /* ==========================================================
   * 三、构建面板
   * ========================================================== */

  var shadow = null;   // Shadow DOM 根;老内核降级时为 null
  var hostEl = null;   // 面板宿主节点;未挂载为 null

  /** 统一查找面板内元素 —— 两种模式下都能用 */
  function $(id) {
    var root = shadow || document.getElementById(HOST_ID);
    return root ? root.querySelector('#' + id) : null;
  }

  function buildHost() {
    var host = document.createElement('div');
    host.id = HOST_ID;
    // 自家 UI 根上带 data-dyc-skip：调试日志里的文本（常含「商品ID」等词）
    // 不许被锚点扫描认成平台搜索框（2026-12-11 消息盒子事故）
    host.setAttribute('data-dyc-skip', '1');

    // 位置(2026-12-13 用户定「贴左中线」):
    //   左 10px、垂直居中、宽 340px,与消息盒子彻底解耦 —— 不再量盒子高度,
    //   盒子开合 / 消息条变多都不带动面板。高度上限由 limitPanelHeight() 按视口算。
    //
    // z-index 与圆球同层,刻意比状态条(2147483647)低 1:
    //   消息条从标记背后往右滑出,长的会越到面板这片区域。让消息条压在上面,
    //   它会像 toast 一样飘过面板;若反过来(面板更高),消息条就被面板切掉半截,
    //   看着像渲染坏了。面板本身仍可点,只是让出路权。
    host.style.cssText = [
      'position:fixed', 'left:10px', 'top:50%',
      'transform:translateY(-50%)',
      'width:340px', 'max-width:calc(100vw - 20px)',
      'z-index:2147483646'
    ].join(';');

    var root;
    var style = document.createElement('style');
    try {
      shadow = host.attachShadow({ mode: 'open' });
      style.textContent = CSS;
      root = shadow;
    } catch (e) {
      // 老内核不支持 Shadow DOM:降级为普通节点,样式加 host 前缀防泄漏。
      // 隔离性降级(仍可能被页面的 !important 规则压到),但面板至少可用。
      shadow = null;
      style.textContent = scopedCss();
      root = host;
      console.warn('[DYB] Shadow DOM 不可用,调试面板降级为普通节点');
    }
    root.appendChild(style);

    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = ''
      + '<div class="head">'
      +   '<span class="title">调试模式<span class="active">已开启</span></span>'
      // 收起按钮(2026-12-13):箭头改为**向左**的折角,与「收回左侧圆球」同向。
      //   原先的向下箭头是配「面板瘪回盒子」那版语义的,已随旧交互一起作废。
      +   '<button type="button" class="close" id="dyb-debug-close" title="收起面板">收起'
      +     '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"'
      +     ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4L6 8l4 4"/></svg>'
      +   '</button>'
      + '</div>'
      + '<div class="hint">日志实时显示 · 点面板外或「收起」回到圆球</div>'
      + '<div class="log" id="dyb-debug-log" role="log" aria-label="调试日志"></div>'
      + '<div class="btns">'
      // 2026-11-30 用户定:诊断报告与页面结构**合成一键**。
      // 原先两枚按钮(复制诊断报告 / 导出页面结构)每次都要先后点、分别发,
      // 用户原话「我希望能够做到一键提取诊断信息」—— 合并后一次采集、一段文本。
      +   '<button type="button" id="dyb-debug-report">复制诊断信息</button>'
      +   '<button type="button" id="dyb-debug-netarm">开始接口取样 30 秒</button>'
      +   '<button type="button" id="dyb-debug-clear">清空日志</button>'
      + '</div>'
      + '<div class="msg" id="dyb-debug-msg" hidden></div>'
      + '<textarea class="fallback" id="dyb-debug-fallback" readonly hidden></textarea>';
    root.appendChild(panel);

    return host;
  }

  /* ==========================================================
   * 四、日志:双写
   * ========================================================== */

  /**
   * 面板未打开期间的日志缓冲(2026-10-18)。
   *
   * 面板是「点圆球才展开」的(2026-12-13 起入口由左下角标记换成左侧圆球),
   * 于是存在一个空档:开关刚拨开、圆球还没被点时,各模块已经在调 debugLog 了。
   * 如果只往 DOM 写,那批日志全部落空 ——
   * 而它们往往正是「为什么面板没出来 / 刚才那步为什么失败」的证据。
   * 故未挂载时先进内存队列(上限 LOG_BUF_MAX 条,超出丢最旧),
   * openPanel() 时一次性回填。
   */
  var LOG_BUF_MAX = 200;
  var logBuf = [];

  function appendLogLine(box, text) {
    // 用 textContent 追加而非 innerHTML += —— 页面上的商品标题可能含尖括号,
    // 拼进 innerHTML 会被解析成标签,日志内容随之错乱或整块消失。
    var line = document.createElement('div');
    line.className = 'log-line';
    var time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = new Date().toLocaleTimeString();
    var message = document.createElement('span');
    message.className = 'log-text';
    message.textContent = text;
    line.appendChild(time);
    line.appendChild(message);
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  /**
   * 记一条调试日志。
   *
   * 双写的理由:面板上的日志是「给人看的实时流水」,刷新即清;
   * 诊断内核的轨迹缓冲是「给 AI 分析用的证据链」,会随报告带走。
   * 只写面板 ⇒ 报告里什么都没有;只写内核 ⇒ 用户看不见实时反馈。
   */
  function debugLog(msg) {
    // ① 面板上实时可见(未挂载时进缓冲,见 logBuf)
    var box = $('dyb-debug-log');
    if (box) {
      appendLogLine(box, msg);
    } else {
      logBuf.push(String(msg));
      if (logBuf.length > LOG_BUF_MAX) logBuf.shift();
    }

    // ② 进诊断内核的轨迹缓冲
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('调试日志', String(msg));
    } catch (e) { /* 记不上不影响主流程 */ }

    console.log('[DYB-DBG]', msg);
  }

  /** 把缓冲里的历史日志一次性倒进面板(打开面板时调用)。
   *  空态由 openPanel 紧接着写入的「调试面板已打开」一行承担,
   *  不再单独放「等待操作」占位 —— 两行叠在一起反而像重复提示。 */
  function flushLogBuf() {
    var box = $('dyb-debug-log');
    if (!box || !logBuf.length) return;
    logBuf.forEach(function (t) { appendLogLine(box, t); });
    logBuf = [];
  }

  /* ==========================================================
   * 五、剪贴板:三级兜底
   * ========================================================== */

  /** 最后一级:展开一个只读文本域,让用户自己全选复制 */
  function showFallback(text) {
    var fb = $('dyb-debug-fallback');
    if (!fb) return;
    fb.value = text;
    fb.hidden = false;
    try {
      fb.focus();
      fb.select();
    } catch (e) {}
    // 明确告诉用户「下一步做什么」—— 只展开一个框、不说话,
    // 用户会以为复制成功或干脆没反应（2026-10-19 的反馈就是这么来的）
    say('已全选：按 Ctrl+C 复制，或右键「复制」', 'err');
  }

  /** 第二级:execCommand —— 老内核上 clipboard API 不可用时的常规手段 */
  function legacyCopy(text) {
    var prev = null;
    try { prev = document.activeElement; } catch (e0) {}
    var ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand('copy');
      return !!ok;
    } catch (e) {
      return false;
    } finally {
      try { if (ta && ta.parentNode) ta.parentNode.removeChild(ta); } catch (e2) {}
      // 复制完把焦点还给用户原来在的地方（否则面板按钮会失焦、再点要重新找）
      try { if (prev && prev.focus) prev.focus(); } catch (e3) {}
    }
  }

  /**
   * 复制文本,结果经回调返回。
   *
   * ⚠️ 顺序是 2026-10-19 改的，别改回去：
   *   **必须先同步走 execCommand，再试 clipboard API。**
   *   原来先调 `navigator.clipboard.writeText(...).then(...)`，失败才在 **Promise 回调**里
   *   调 execCommand —— 那时用户手势（transient activation）已经过期，
   *   浏览器会静默拒绝，`execCommand` 返回 false 甚至返回 true 但剪贴板是空的。
   *   用户看到的就是「点了复制，什么都没发生」。
   *   同步调用链里 execCommand 才是稳的；clipboard API 只作第二选择。
   */
  function copyText(text, cb) {
    if (legacyCopy(text)) { cb(true); return; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { cb(true); },
          function () { cb(false); }
        );
        return;
      }
    } catch (e) { /* 落到失败分支 */ }
    cb(false);
  }

  /* ==========================================================
   * 六、按钮行为
   * ========================================================== */

  // 合并后只有一个按钮(2026-11-30):诊断报告 + 页面结构一起出、一次复制。
  var BTN_REPORT_TEXT = '复制诊断信息';
  // 页面结构探针的超时。原先单按钮是 12 秒;合并后要连同诊断报告一起等,
  // 8 秒已足够(探针本身是同步遍历 DOM),再长只会让用户以为点了没反应。
  var PROBE_TIMEOUT = 8000;

  /**
   * 组装完整报告文本 = 诊断内核报告 + 页面专属附加段(2026-10-21 新增)。
   * 附加段：库存清零·网络监听(stock-net-probe.js) / 微信商品链接取源
   * (wx-goods-tools.js, 2026-10-31 接入 —— 接口取样与主世界桥在不在场，只看
   *  「点了按钮之后有没有弹出面板」是查不出来的，必须让报告自己说话)。
   * 附加段拿不到/生成失败都不影响主报告 —— 报告的价值永远不押在附加段上。
   */
  function buildReport(d) {
    return Promise.resolve(d.report()).then(function (text) {
      var out = text;
      var extras = [window.__DYC_STOCK_PROBE__, window.__DYC_WX_LINK__];
      for (var i = 0; i < extras.length; i++) {
        try {
          var p = extras[i];
          if (p && typeof p.reportSection === 'function') {
            var sec = p.reportSection();
            if (sec) out += sec;
          }
        } catch (e) { /* 单个附加段失败静默,其余与主报告照常给 */ }
      }
      return out;
    });
  }

  /** 面板上的结果提示行（合并后：一键诊断的成功/失败也走这里，复制失败仍走文本框兜底） */
  function say(text, kind) {
    var box = $('dyb-debug-msg');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'msg' + (kind ? ' ' + kind : '');
    box.hidden = !text;
    clearTimeout(box._timer);
    // 成功提示 4 秒后自动隐去;失败提示常驻,用户要能看清原因
    if (text && kind === 'ok') {
      box._timer = setTimeout(function () { box.hidden = true; }, 4000);
    }
  }

  /**
   * 采集页面结构（2026-11-30 由 runProbe 拆出，供「一键诊断」复用）
   *
   * 与弹窗那个入口是**同一支探针**(src/content/page-probe.js)，链路要点：
   *   ① 内容脚本没有 chrome.scripting ⇒ 必须请后台代注入(dyc:probePage);
   *   ② 探针采完到不了 chrome.runtime.onMessage，它直接回调
   *      window.__dycProbeSink —— 同一隔离世界，window 是同一个对象;
   *   ③ sink 必须在发消息**之前**挂好，否则探针跑得快时漏接。
   *
   * 回调 cb({ok:true,text}) 或 cb({ok:false,error})，**只回调一次**。
   */
  function collectStructure(cb) {
    var done = false;
    var timer = null;

    function finish(res) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // 只摘自己挂的 sink：并发时别把别人的接收口清掉
      if (window.__dycProbeSink === finish) window.__dycProbeSink = null;
      cb(res);
    }

    // ③ 先挂接收口，再发消息
    window.__dycProbeSink = finish;

    // ② 兜底：探针万一没回话，不能永远等
    timer = setTimeout(function () {
      finish({ ok: false, error: '页面结构读取超时' });
    }, PROBE_TIMEOUT);

    try {
      chrome.runtime.sendMessage({ type: 'dyc:probePage' }, function (r) {
        // 读掉 lastError，否则控制台会蹦一条「Receiving end does not exist」
        var err = chrome.runtime.lastError;
        if (err) {
          finish({ ok: false, error: '扩展后台未响应，请刷新页面后重试' });
          return;
        }
        // 后台只是「已注入」的回执，真正的报告走 sink 那条路 —— 这里不 finish。
        // 但注入本身失败(权限/内核不支持)必须当场报，否则只能等超时。
        if (r && r.ok === false) {
          finish({ ok: false, error: r.error || '注入页面结构探针失败' });
        }
      });
    } catch (e) {
      finish({ ok: false, error: '无法与扩展后台通信' });
    }
  }

  /**
   * 一键诊断（2026-11-30 用户定）：诊断报告 + 页面结构并行采集，
   * 拼成**一段文本**交给剪贴板。
   *
   * 为什么并行：两者互不依赖。串行会让用户多等一倍（结构探针最坏 8 秒）。
   *
   * 为什么结构失败也要出结果：诊断报告是主证据（操作轨迹、开关、报错），
   * 页面结构只是适配用的补充。结构采不到就写一行原因，**不能让整次复制失败**。
   *
   * 返回 Promise<string>；只有「诊断内核不在场」才 reject（那是真没法采）。
   */
  function collectBundle() {
    return new Promise(function (resolve, reject) {
      var d = window.__dycDiag;
      if (!d || typeof d.report !== 'function') {
        reject(new Error('本页诊断内核未就绪，请刷新页面后重试'));
        return;
      }

      var reportText = null;
      var reportWhy = '';
      var structText = null;
      var structWhy = '';
      var left = 2;

      function join() {
        if (--left) return;
        var head = reportText != null
          ? reportText
          : '（诊断报告生成失败' + (reportWhy ? '：' + reportWhy : '') + '）';
        var tail;
        if (structText != null) {
          tail = structText;
        } else {
          tail = '# 页面结构未取到\n\n原因：' + (structWhy || '未知')
            + '\n\n（可刷新页面后重试；上半部分诊断报告是完整的。）';
        }
        resolve(head + '\n\n---\n\n' + tail);
      }

      buildReport(d).then(function (t) { reportText = t; join(); },
        function (e) { reportWhy = (e && e.message) || ''; join(); });

      collectStructure(function (res) {
        if (res && res.ok) structText = res.text;
        else structWhy = (res && res.error) || '采集失败';
        join();
      });
    });
  }

  function bindButtons() {
    var btnReport = $('dyb-debug-report');
    var btnClear = $('dyb-debug-clear');
    var btnClose = $('dyb-debug-close');
    var btnNetArm = $('dyb-debug-netarm');

    // 公共组件负责注入探针。脚本未完整加载时隐藏入口，以免按钮无法使用。
    var netProbe = window.__DYC_STOCK_PROBE__;
    if (btnNetArm && !(netProbe && typeof netProbe.arm === 'function')) {
      btnNetArm.style.display = 'none';
    }

    if (btnClose) {
      btnClose.addEventListener('click', function () {
        closePanel();
      });
    }

    if (btnNetArm && netProbe && typeof netProbe.arm === 'function') {
      btnNetArm.addEventListener('click', async function () {
        btnNetArm.disabled = true;
        say('正在准备接口取样…');
        try {
          if (await netProbe.arm(30000)) {
            say('接口取样已开始，请在 30 秒内操作，再复制诊断信息。', 'ok');
          } else {
            say('接口取样启动失败，请刷新页面后重试。', 'err');
          }
        } catch (e) {
          say('接口取样启动失败，请刷新页面后重试。', 'err');
        } finally {
          btnNetArm.disabled = false;
        }
      });
    }

    if (btnReport) {
      btnReport.addEventListener('click', function () {
        var self = this;
        if (self.__busy) return;

        // 内核不在场是**可能发生的**(扩展刚更新、本页还没刷新),如实提示,不假装成功。
        var d = window.__dycDiag;
        if (!d || typeof d.report !== 'function') {
          showFallback(
            '诊断内核未就绪。\n\n'
            + '常见原因:扩展刚更新,本页还是旧代码。刷新页面后重试即可。'
          );
          return;
        }

        self.__busy = true;
        self.disabled = true;
        self.textContent = '正在采集…';
        say('');

        collectBundle().then(function (text) {
          copyText(text, function (ok) {
            self.disabled = false;
            self.__busy = false;
            if (ok) {
              self.textContent = '已复制 ✓';
              say('已复制到剪贴板，粘贴给助手即可', 'ok');
            } else {
              // 复制失败不算失败 —— 把报告展开,用户手选一样能带走
              self.textContent = '已展开 ↓';
              showFallback(text);
            }
            setTimeout(function () { self.textContent = BTN_REPORT_TEXT; }, 2000);
          });
          debugLog('一键诊断成功(' + (text || '').length + ' 字符，含页面结构)');
        }, function (e) {
          self.disabled = false;
          self.__busy = false;
          self.textContent = BTN_REPORT_TEXT;
          var why = (e && e.message) || '诊断内核未就绪';
          say(why, 'err');
          debugLog('一键诊断失败:' + why);
        });
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', function () {
        var box = $('dyb-debug-log');
        if (box) box.innerHTML = '<span class="dim">已清空</span>';
        logBuf = [];   // 缓冲一并清,否则重开面板又把旧日志倒回来
        say('');       // 结果提示行也一起清,免得留着一条过期的「已复制」

        // 必须同时清诊断内核的缓冲 —— 否则面板清了、报告里还带着旧轨迹,
        // 两边对不上,用户会以为是 bug。
        try {
          var d = window.__dycDiag;
          if (d && typeof d.clear === 'function') d.clear();
        } catch (e) {}

        var fb = $('dyb-debug-fallback');
        if (fb) { fb.hidden = true; fb.value = ''; }
      });
    }
  }

  /* ==========================================================
   * 七、面板几何(2026-12-13)
   *
   * 面板固定贴左中线,不再有自由拖动、也不跟消息盒子联动:
   *   · 位置写在宿主行内样式里(left:10px; top:50%; translateY(-50%))
   *   · 这里只负责高度上限 = min(520, 视口高 - 48),保证上下各留一点空隙
   *   · 视口变化只需重算上限,不重新定位(位置本来就是 CSS 百分比)
   *
   * 取消拖动是评审稿里定下的取舍:圆球固定在左中,面板跟它绑定后位置永远
   * 可预期;旧版「整条标题栏是手柄」随之作废,标题栏不再有移动手势。
   * ========================================================== */

  var PANEL_MAX_H = 520;

  function limitPanelHeight() {
    if (!hostEl) return;
    var room = Math.max(260, window.innerHeight - 48);
    var h = Math.min(PANEL_MAX_H, room);
    try { hostEl.style.setProperty('--dyb-panel-max', h + 'px'); } catch (e) {}
  }

  function onWinResize() {
    limitPanelHeight();
  }

  function bindResize() {
    window.removeEventListener('resize', onWinResize);
    window.addEventListener('resize', onWinResize);
  }

  function unbindResize() {
    window.removeEventListener('resize', onWinResize);
  }

  /* ==========================================================
   * 八、挂载(圆球常驻 + 面板懒挂载,2026-12-13 改)
   *
   * 进入调试态:左侧挂圆球(ensureBall),面板不出现。
   * 点圆球:openPanel 挂面板并回填缓冲日志;点收起 / 面板外 / Esc:收回圆球。
   *
   * 与 2026-10-18 旧口径的差别只有入口位置:仍然「不自动弹面板」,
   * 「打日志」与「看日志」仍然解耦 —— 未展开期间 debugLog 照常写进
   * 诊断内核与内存缓冲,展开时一次性回填,证据链不缺段。
   * ========================================================== */

  /* ---------- 兜底标记(2026-10-19) ----------
   * 圆球由本文件自己建(ensureBall,覆盖全部支持页);这里补的是**左下角标记**:
   * 标记原本只由 anchor.js 建 —— 可 anchor.js 只注入抖店与罗盘那几条条目,
   * **直播回放两页(anchor.douyin.com / liveservice.douyin.com)没有它**。
   * 结果那两页即便调试态为真,页面左下角什么也没有(用户 2026-10-19:
   * 「这个页面是不是抓不到调试模式,我开不了调试模式也没法给你反馈这个页面」)。
   *
   * 这里补一个兜底:调试态下若页面上没有标记,就自己建一条最小状态条 + 标记。
   *   · 只建标记,**不弹面板** —— 圆球才是面板入口
   *   · 幂等;0 / 800 / 2500ms 各试一次 —— SPA 首屏晚、容器也可能被重建
   *   · 页面已有 #dyb-status-bar(dialog.js 可能先建了)时只补标记 / 补类,
   *     不重复建容器 —— 重复建会出现两个标记
   */
  function ensureMark() {
    if (!document.body) return;

    var bar = document.getElementById('dyb-status-bar');
    if (!isDebugMode()) {
      if (bar) {
        bar.classList.remove('dyb-status-bar--debug');
        var normalBadge = bar.querySelector('.dyb-badge');
        if (normalBadge) {
          normalBadge.classList.remove('dyb-badge--debug');
          normalBadge.classList.add('dyb-badge--normal');
          normalBadge.textContent = 'DY-COCO';
        }
      }
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'dyb-status-bar';
      bar.setAttribute('data-dyc-skip', '1');
      bar.className = 'dyb-status-bar--debug';
      var fresh = document.createElement('div');
      fresh.className = 'dyb-badge dyb-badge--debug';
      fresh.textContent = 'DY-COCO(调试模式)';
      bar.appendChild(fresh);
      document.body.appendChild(bar);
      return;
    }

    bar.classList.add('dyb-status-bar--debug');
    var badge = bar.querySelector('.dyb-badge');
    if (!badge) return;
    badge.classList.add('dyb-badge--debug');
    badge.classList.remove('dyb-badge--normal');
    // dialog.js 兜底建的标记文本是「DY-COCO」,换不换都不影响点击,
    // 但调试态下写清楚能少一次「我到底开没开」的疑问
    if (badge.textContent === 'DY-COCO') badge.textContent = 'DY-COCO(调试模式)';
  }

  function scheduleMark() {
    ensureMark();
    ensureBall();
    setTimeout(function () { ensureMark(); ensureBall(); }, 800);
    setTimeout(function () { ensureMark(); ensureBall(); }, 2500);
  }

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleMark);
    } else {
      scheduleMark();
    }
  } catch (e) {
    console.warn('[DYB] 圆球 / 兜底标记创建失败', e);
  }

  /** 展开面板并回填缓冲日志。非调试态 / 已挂载 / body 未就绪时静默返回。
   *  2026-12-13 起唯一入口是左侧「调」圆球;面板挂载后先落 .is-entering,
   *  强制一次重排再切 .is-in,保证「从左侧展开」的过渡真的跑起来。 */
  function openPanel() {
    if (!isDebugMode()) return false;
    // 内容脚本在 document_idle 时注入,此刻 body 已存在;
    // 但为防抖店改版时机变化,这里做个兜底。
    if (!document.body) return false;

    // 幂等:已挂载就什么都不做
    if (document.getElementById(HOST_ID)) return true;

    try {
      hostEl = buildHost();
    } catch (e) {
      // 构建中途抛异常时,shadow 可能已经指向一棵没挂进文档的树 ——
      // 不置空的话 debugLog 会一直往看不见的树里写,面板重开日志就断档了
      shadow = null;
      hostEl = null;
      console.warn('[DYB] 调试面板构建失败', e);
      return false;
    }

    document.body.appendChild(hostEl);
    hideBall();

    var root = shadow || hostEl;
    var panel = root.querySelector('.panel');
    if (panel) {
      panel.classList.add('is-entering');
      void panel.offsetWidth;              // 强制重排:让起点样式先落地
      panel.classList.remove('is-entering');
      panel.classList.add('is-in');
    }

    limitPanelHeight();

    // 面板内点击不外溢(2026-10-18):dialog.js 在 document 上挂「点盒子外面
    // 就收起消息盒子」的监听,而面板本身就在盒子外面 —— 用户点面板的
    // 「复制诊断信息」时消息盒子会顺手收掉,看着像误操作。
    // 冒泡阶段在 host 处截住即可:document 的监听晚于 host 触发。
    hostEl.addEventListener('click', function (ev) { ev.stopPropagation(); });

    bindButtons();
    bindResize();
    flushLogBuf();
    debugLog('调试面板已打开');
    return true;
  }

  /** 收起面板(「收起」按钮 / 点面板外 / Esc)。调试态不变,后续日志重新进缓冲。
   *  2026-12-13:先播 180ms 的横向回收再摘节点,随后圆球回弹出现。
   *  重复触发安全:收起进行中再点只当一次。 */
  var CLOSE_ANIM_MS = 180;
  var closing = false;

  function closePanel() {
    var host = document.getElementById(HOST_ID);
    if (!host) { showBall(false); return; }
    if (closing) return;

    var root = shadow || host;
    var panel = root.querySelector('.panel');
    if (!panel) { teardown(); showBall(true); return; }

    closing = true;
    panel.classList.remove('is-in');
    panel.classList.add('is-closing');
    setTimeout(function () {
      closing = false;
      teardown();
      // 面板已看过的日志不必在下次打开时重复倒一遍;
      // 已进诊断内核的部分不受影响(报告照旧带着)。
      logBuf = [];
      showBall(true);
    }, CLOSE_ANIM_MS);
  }

  function panelOpen() {
    return !!document.getElementById(HOST_ID);
  }

  /* ---------- 收起手势:点面板外 / Esc(2026-12-13) ----------
   * 为什么用 mousedown 而不是 click:在日志区拖选文字、松手落到面板外时,
   * click 会被派到两边的公共祖先上 —— 那一下不是「点外面」,不该收起。
   * 面板内部、圆球本身一律排除。
   *
   * 点左下角标记不再打开面板(2026-12-13):那一下只交给 dialog.js
   * 开合消息盒子;若面板正开着,mousedown 会先把它收回圆球。
   */
  function onDocMouseDown(e) {
    if (!panelOpen()) return;
    var t = e.target;
    if (!t) return;
    var host = document.getElementById(HOST_ID);
    if (host && (host === t || host.contains(t))) return;
    var ball = document.getElementById(BALL_ID);
    if (ball && (ball === t || ball.contains(t))) return;
    closePanel();
  }

  function onDocKeyDown(e) {
    if (e.key !== 'Escape' || !panelOpen()) return;
    closePanel();
  }

  try {
    document.addEventListener('mousedown', onDocMouseDown, true);
    document.addEventListener('keydown', onDocKeyDown, true);
  } catch (e) {
    console.warn('[DYB] 绑定调试面板收起手势失败', e);
  }

  /* ==========================================================
   * 九、对外接口(挂到隔离世界的 window,同组脚本可见)
   * ========================================================== */

  // clear-stock.js 里有约 20 处裸调用 debugLog(...);
  // locate.js 里用 typeof isDebugMode === 'function' 做门禁。
  // 两者都在同组的隔离世界里,挂上即可,不必改它们的调用点。
  window.isDebugMode = isDebugMode;
  window.debugLog = debugLog;

  // 面板开关给同组脚本 / 控制台留口子(面板仍是懒挂载,
  // 调试时需要不点圆球也能打开)。
  window.dybDebugPanel = {
    open: openPanel,
    close: closePanel,
    isOpen: panelOpen
  };

  /* ==========================================================
   * 十、响应弹窗的「复制诊断信息」请求(2026-10-16 新增;2026-11-30 改为合并包)
   *
   * 弹窗里那枚按钮是**遥控入口** —— 它不自己采集:
   * 弹窗侧按需注入脚本采到的只是「此刻」的静态快照,拿不到页面里
   * 累积的操作轨迹。这里收到请求后由**页面侧**跑一遍 collectBundle(),
   * 诊断报告 + 页面结构一次给全,轨迹一条不少。
   *
   * 监听**无条件注册**:本页没开调试态时也收得到,好回一句人话,
   * 而不是让弹窗收到「接收端不存在」的英文报错。
   *
   * ⚠️ sendResponse 是异步的(要读 storage + 等结构探针),所以监听器
   *    必须 return true 保持通道,否则消息端口会被提前关掉。
   * ========================================================== */

  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || msg.type !== 'dyc:requestReport') return;

      var d = window.__dycDiag;
      if (!d || typeof d.report !== 'function') {
        sendResponse({ ok: false, error: '本页诊断内核未就绪，请刷新页面后重试' });
        return;
      }

      // 本页没进调试态 ⇒ 面板没挂、也没人调 debugLog,轨迹必然是空的。
      // 按用户 2026-10-16 定下的口径**不做降级**,让用户先去把开关拨开。
      if (!isDebugMode()) {
        sendResponse({ ok: false, error: '本页未处于调试态：请先在弹窗里打开调试模式，再点复制' });
        return;
      }

      try {
        collectBundle().then(function (text) {
          sendResponse({ ok: true, text: text });
        }, function (e) {
          sendResponse({ ok: false, error: (e && e.message) || '诊断信息生成失败' });
        });
      } catch (e) {
        sendResponse({ ok: false, error: '诊断信息生成失败' });
      }

      return true;   // 异步回话:保持消息通道打开
    });
  } catch (e) {
    console.warn('[DYB] 注册诊断信息请求监听失败', e);
  }
})();
