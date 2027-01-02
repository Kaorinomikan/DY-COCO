/**
 * 自测 · 超级福袋（第 7/7 组：发福袋间隔滑条）
 * ============================================================
 * 2026-11-05 用户需求（原话）：
 *   「当打开按钮【自动发福袋】之后，他的下方常驻的一个灰色滑动条会恢复颜色，
 *    这个滑动条负责控制发福袋的间隔，可以从 0 分钟拖动到 5 分钟，最小刻度 1 分钟。
 *    当倒计时结束后，会自动数这个设定的时间，时间到了才会执行下一轮福袋，
 *    当然在这个前提下，依然遵守自动发福袋的流程，而不是倒计时结束立刻发福袋。」
 *
 * 拆成四类断言：
 *   ① 面板：常驻在开关下方、自绘、1~5 分钟（无 0 档）/ 60 秒一档、5 根刻度；
 *   ② 灰态：开关关着整组置灰且拖不动，打开即恢复颜色；
 *   ③ 取值：吸附到 1 分钟档、两端钳住、文本用整分钟；
 *   ④ 时序：倒计时结束后按设定值等待，到点才走原来的自动流程；
 *      默认 0 时行为与从前完全一致（不额外等）。
 *
 * 用法：
 *   NODE_PATH=<node_modules> node scripts/自测-超级福袋-7-发福袋间隔.js
 * 退出码 0 = 全绿；1 = 有用例失败。
 */
'use strict';

/* 被测源文件：--changed 的反查靠这一行（不写就会被漏跑 = 假绿） */
const SRC_UNDER_TEST = 'src/live/lucky-bag.js';

const B = require('./福袋自测公共.js');
const { ok, boot, bootBagPage, setText, summary } = B;

(async function main() {
  console.log('===== 超级福袋 · 第 7 组（发福袋间隔） =====');

  /* ============================================================
   * ① 面板结构：常驻在「自动发福袋」开关正下方
   * ============================================================ */
  let bp = await bootBagPage();
  bp.api.togglePanel();
  const sh = bp.doc.getElementById('dyb-bag-panel').shadowRoot;

  const gw = sh.querySelector('.gwrap');
  ok(!!gw, '① 面板里有「发福袋间隔」这一组');
  ok(!!gw && gw.previousElementSibling &&
     gw.previousElementSibling.className === 'arow',
     '① 位置在「自动发福袋」开关行的正下方（用户：「他的下方常驻」）');
  ok(/发福袋间隔/.test(gw ? gw.textContent : ''), '① 行标题写「发福袋间隔」');

  const gtk = sh.querySelector('.gtk');
  ok(!!gtk && !sh.querySelector('.gtk input[type=range]'),
     '① 滑条是自绘的（老内核原生 range 按整数跳，且画不出 30 秒刻度）');
  ok(!!gtk && gtk.getAttribute('role') === 'slider', '① 有 slider 语义（无障碍）');
  ok(!!gtk && gtk.getAttribute('aria-valuemin') === '60' &&
     gtk.getAttribute('aria-valuemax') === '300' &&
     gtk.getAttribute('aria-valuenow') === '60',
     '① 量程 60~300 秒（1~5 分钟无 0 档）、默认 60 秒（1 分钟）');

  const gmarks = sh.querySelectorAll('.gmk');
  ok(gmarks.length === 5,
     '① 最小刻度 1 分钟：1~5 分钟共 5 根刻度（不再有 0 刻度，实际 ' + gmarks.length + ' 根）');
  const gfirst = gmarks[0], glast = gmarks[gmarks.length - 1];
  /* 刻度端点与圆钮圆心共用 trackPos() 坐标系：首尾不再压在轨道极点上，
   * 而是和圆钮一样两端各缩 inset（2026-11-08「最左边突出」的回归点）。 */
  const gInsetPx = bp.api.slideGeom().inset + 'px';
  ok(!!gfirst && !!glast && gfirst.style.left.indexOf(gInsetPx) > -1 &&
     glast.style.left.indexOf(gInsetPx) > -1,
     '① 首尾刻度内缩 ' + gInsetPx + '（与圆钮圆心同一坐标系，不压轨道极点）');

  const glabs = sh.querySelector('.glabs');
  const gLabSpans = glabs ? Array.prototype.slice.call(glabs.querySelectorAll('span')) : [];
  ok(gLabSpans.map(function (s) { return s.textContent; }).join(',') === '1,2,3,4,5',
     '① 5 根刻度下方依次标数字 1、2、3、4、5（实际：' + (glabs ? glabs.textContent : '') + '）');
  /* 对齐防回归：标签必须在 margin 已缩进 inset 的容器里写纯百分比 p%，不能再叠加 trackPos 的 18px 内缩 */
  const gMarkRatios = Array.prototype.slice.call(gmarks).map(function (m) {
    const mt = /([\d.]+)\s*\*/.exec(m.style.left) || /\*\s*([\d.]+)/.exec(m.style.left);
    return mt ? parseFloat(mt[1]) : NaN;
  });
  const gLabPurePct = gLabSpans.every(function (s) { return s.style.left.indexOf('px') === -1 && /%$/.test(s.style.left); });
  const gLabAligned = gLabSpans.length === gMarkRatios.length && gLabSpans.every(function (s, i) {
    return Math.abs(parseFloat(s.style.left) / 100 - gMarkRatios[i]) < 1e-4;
  });
  ok(gLabPurePct && gLabAligned,
     '① 每个数字标签与对应刻度百分比严格一致且无二次内缩（纯百分比=' + gLabPurePct + '，对齐=' + gLabAligned + '）');

  /* ============================================================
   * ② 灰态：关着 = 灰且拖不动；打开 = 恢复颜色（用户的核心要求）
   * ============================================================ */
  ok(gw.classList.contains('off'), '② 面板刚打开（自动发福袋关着）时是灰的');
  ok(/最小 1 分钟/.test(gw.textContent) && /不会结束就立即连发/.test(gw.textContent),
     '② 问号提示写明「最小 1 分钟、不会结束就立即连发」（去 0 档口径）');
  ok(gtk.getAttribute('aria-disabled') === 'true' && gtk.getAttribute('tabindex') === '-1',
     '② 灰态同时不可聚焦（键盘也调不了）');
  ok(gw.classList.contains('off') && /\.gwrap\.off \.gfill\{background:#d9d4cb\}/.test(
    sh.querySelector('style').textContent),
     '② 灰态是把填充/圆钮一起退成灰（不只是整体降透明）');

  /* 灰态拖不动：按下不启动拖拽，值不变 */
  bp.api.gapTo(1025);
  ok(bp.api.gapState().live === false && bp.api.gapSec() === 60,
     '② 灰态下拖不动（值仍是默认 1 分钟 = 60 秒）');

  bp.api.setAutoForTest(true);
  ok(!gw.classList.contains('off'), '② 打开「自动发福袋」后恢复颜色');
  ok(gtk.getAttribute('aria-disabled') === 'false' && gtk.getAttribute('tabindex') === '0',
     '② 恢复颜色后同时可聚焦');

  bp.api.setAutoForTest(false);
  ok(gw.classList.contains('off'), '② 再关掉开关，又变回灰的（常驻不消失）');

  /* ============================================================
   * ③ 取值：1 分钟（60 秒）吸附 + 两端钳住 + 文本格式
   * ============================================================ */
  bp.api.setAutoForTest(true);
  bp.api.setGapSec(70);
  ok(bp.api.gapSec() === 60, '③ 70 秒吸到 60 秒（1 分钟档）');
  bp.api.setGapSec(89);
  ok(bp.api.gapSec() === 60, '③ 89 秒吸到 60 秒（就近 1 分钟刻度）');
  bp.api.setGapSec(91);
  ok(bp.api.gapSec() === 120, '③ 91 秒吸到 120 秒（就近 2 分钟刻度）');
  bp.api.setGapSec(999);
  ok(bp.api.gapSec() === 300, '③ 超上限钳到 300 秒（5 分钟）');
  bp.api.setGapSec(-20);
  ok(bp.api.gapSec() === 60, '③ 低于下限钳到 60 秒（最小 1 分钟）');
  bp.api.setGapSec(45);
  ok(bp.api.gapSec() === 60, '③ 45 秒（不足最小档）也抬到 60 秒，绝不落到 0');

  bp.api.setGapSec(120);
  ok(bp.api.panelGapValue().textContent === '2 分钟', '③ 120 秒显示「2 分钟」');
  bp.api.setGapSec(300);
  ok(bp.api.panelGapValue().textContent === '5 分钟', '③ 300 秒显示「5 分钟」');
  bp.api.setGapSec(0);
  ok(bp.api.gapSec() === 60 && bp.api.panelGapValue().textContent === '1 分钟',
     '③ 老存档 / 外部传 0 秒自动钳成 1 分钟（面板显示与实际生效一致，绝无 0 分钟）');

  /* 拖动映射：线性映射后吸附到整分钟档，任意落点存盘值都是 60 的倍数且夹在 0~300。 */
  bp.api.gapTo(1025);
  bp.api.gapEnd();
  ok(bp.api.gapSec() % 60 === 0 && bp.api.gapSec() >= 60 && bp.api.gapSec() <= 300 && bp.api.gapState().live === false,
     '③ 拖到轨道中部松手写盘为 1~5 分钟整分钟值（实际 ' + bp.api.gapSec() + ' 秒）且退出拖动态');
  bp.api.gapTo(910);                        // 最左（圆心 0）
  bp.api.gapEnd();
  ok(bp.api.gapSec() === 60, '③ 拖到最左 = 60 秒（1 分钟，绝不出现 0 秒档）');
  bp.api.gapTo(1140);                       // 最右（超出可用行程 → 钳到端点）
  bp.api.gapEnd();
  ok(bp.api.gapSec() === 300, '③ 拖到最右 = 300 秒');

  /* ============================================================
   * ④ 时序：倒计时结束后数着设定时间，到点才走原来的自动流程
   * ============================================================ */

  /* ④-a 默认最小 1 分钟（2027-01-02 用户拍板去掉 0 档）：
   * 重进后页面上已有待开始行时，先钉下间隔锚点等满 1 分钟再发，不立即抢发。 */
  let env = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  ok(env.api.gapSec() === 60, '④ 默认间隔 = 60 秒（最小档 1 分钟，没有 0 档）');
  env.tick();
  ok(env.clicks.s1 === 0, '④ 重进后读到待开始行先等间隔，不立即点「开始活动」');
  env.api.setRoundEndAtForTest(Date.now() - 65000);   // 已满 1 分钟
  env.tick();
  ok(env.clicks.s1 === 1, '④ 等满最小 1 分钟间隔后照常发下一轮');

  /* ④-h 最小 1 分钟实打实拦满 60 秒（哪怕「已结束」证据已到、基础 15/30 秒冷却早过期）。
   * 这正对旧版 0 档真机 bug：只要 anyDrawn（已结束）为真 30 秒闸就跳过，
   * 而 lastRunningAt 较早时 15 秒收尾冷却也已过期，就会 0 秒抢发。 */
  let env5 = await boot({ watch: true, auto: true, onStartClick: 'runningTimed',
    status: '活动进行中 距结束 00:30' });
  env5.tick();                                   // 读到进行中
  ok(env5.api.gapSec() === 60, '④ 最小档现场：间隔值是 60 秒（不可能为 0）');
  ok(env5.clicks.s1 === 0, '④ 进行中时不点（防双开闸先拦住）');
  env5.api.setTimingForTest({ afterDrawLag: 0, resumeQuiet: 0 });  // 故意把 15s/30s 基础冷却清零，专测滑条本身的间隔闸
  env5.api.expireDrawForTest();                   // 上一轮倒计时刚走完
  env5.api.setRoundEndAtForTest(Date.now() - 10000);  // 10 秒前结束（基础冷却也已过）
  setText(env5, 'st1', '● 活动待开始');
  env5.doc.getElementById('dlg').insertAdjacentHTML('beforeend', '<div class="x">已结束 活动</div>');
  env5.tick();
  ok(env5.clicks.s1 === 0 && env5.api.gapWait() > 40000 && env5.api.gapWait() <= 50000,
     '④ 最小 1 分钟档：哪怕已有「已结束」证据且基础冷却为 0，10 秒前结束仍不发，实打实等满 1 分钟');
  env5.api.passGapForTest();  // 间隔满 60 秒（清掉 10 秒前的已过期 rowDrawAt 等残留锚点）
  await B.waitBag(function () { env5.tick(); return env5.clicks.s1 === 1; }, 4000);
  ok(env5.clicks.s1 === 1, '④ 满 1 分钟间隔后照常自动开始下一轮');

  /* ④-b 间隔没到：不点 */
  env = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  env.api.setGapSec(120);                                  // 2 分钟
  env.api.setRoundEndAtForTest(Date.now() - 30000);        // 30 秒前刚结束
  env.tick();
  ok(env.clicks.s1 === 0,
     '④ 倒计时结束才 30 秒、设定 2 分钟 → 先等着，不发（用户：「时间到了才会执行下一轮」）');
  ok(env.messages.length === 0, '④ 等待期间不出声（等待不是异常，不刷屏）');

  /* ④-c 到点：放行 */
  env.api.setRoundEndAtForTest(Date.now() - 130000);       // 已过 2 分 10 秒
  env.tick();
  ok(env.clicks.s1 === 1, '④ 到点后发出下一轮');

  /* ④-d 到点也不跳过原流程：仍走「待开始可点」+ 防双开那道闸。
   * 页面里没有「开始活动」链接时，到点也不会瞎点。 */
  let env2 = await boot({ watch: true, auto: true, status: '活动已结束', withStart: false });
  env2.api.setGapSec(60);
  env2.api.setRoundEndAtForTest(Date.now() - 60000);
  env2.tick();
  ok(env2.clicks.s1 === 0, '④ 到点但没有可点的行 → 不点（到点不等于可以发）');

  /* ④-e 开关关着时，间隔不参与（纯监视模式绝不自动发） */
  let env3 = await boot({ watch: true, auto: false, onStartClick: 'runningTimed' });
  env3.api.setGapSec(60);
  env3.api.setRoundEndAtForTest(Date.now() - 600000);
  env3.tick();
  ok(env3.clicks.s1 === 0, '④ 自动发福袋关着时，间隔再久也不发（纯监视只读）');

  /* ④-f tick 自己维护起算锚点：读到「进行中 + 倒计时」就钉下到期时刻 */
  let env4 = await boot({ watch: true, auto: false });
  setText(env4, 'st1', '● 活动进行中 距结束 03:12');
  env4.tick();
  const anchor = env4.api.lastRoundEndAt();
  ok(anchor > Date.now() + 180000 && anchor < Date.now() + 200000,
     '④ 读到「距结束 03:12」→ 到期锚点约 +192 秒（实际 +' +
     Math.round((anchor - Date.now()) / 1000) + ' 秒）');

  /* ④-g 锚点只前进不后退：更短的读数不覆盖已记下的到期时刻。
   * （锚点在判据 unknown ↔ live 抖动时**故意不清**——清了间隔会时灵时不灵，
   *   这条用例锁住「不会因为读到更短的时间就把起算点往回拉」。） */
  setText(env4, 'st1', '● 活动进行中 距结束 01:00');
  env4.tick();
  ok(env4.api.lastRoundEndAt() === anchor,
     '④ 读到更短的倒计时不把锚点往回拉（起算点只前进）');

  /* ============================================================
   * ⑤ 等下一轮期间要有倒计时指示（2026-11-08 用户原话：
   * 「福袋在设定的间隔时间等待下一轮的时候也要有倒计时指示」）
   * ------------------------------------------------------------
   * 口径：等待窗口 = 上一轮倒计时到期（lastRoundEndAt）+ 设定间隔；
   *       与 tick 里那道间隔闸同一本账，显示层只读不算。
   * ============================================================ */
  let env6 = await bootBagPage();
  env6.api.togglePanel();
  const sh6 = env6.doc.getElementById('dyb-bag-panel').shadowRoot;
  env6.api.setAutoForTest(true);
  env6.api.setGapSec(120);                               // 2 分钟
  env6.api.setRoundEndAtForTest(Date.now() - 30000);     // 30 秒前刚结束
  env6.api.setGapSec(120);                               // 触发一次重绘
  const gw6 = env6.api.gapWait();
  ok(gw6 > 85000 && gw6 <= 91000,
     '⑤ 剩余量 = 120 − 30 ≈ 90 秒（实际 ' + Math.round(gw6 / 1000) + ' 秒）');
  ok(/^等 \d\d:\d\d$/.test(env6.api.badgeText()),
     '⑤ 圆钮显示「等 mm:ss」，不是干巴巴的「未开始」：' + env6.api.badgeText());
  const val6 = sh6.querySelector('.rl .val');
  const u6 = sh6.querySelector('.rl .u');
  ok(/^\d\d:\d\d$/.test(val6.textContent) && u6.style.display !== 'none',
     '⑤ 面板「下轮开始」这一行报间隔倒计时（不再写「未读到」）：' + val6.textContent);
  ok(val6.classList.contains('wait'),
     '⑤ 等待态单独一档字色（不会看成「福袋还剩这么多」）');

  /* ⑤-b 到点就不再报（发出去之后该由下一轮的倒计时接管）
   * 2026-11-10 改：这一档现在会接着报「确认节拍」的倒计时（下一次自动自查），
   * 或在没有排定时说「待确认」—— 两者都不再是「未开始」。本条要锁的仍是
   * **不再报间隔数字**，所以排除「未开始」这个唯一错误值。 */
  env6.api.setRoundEndAtForTest(Date.now() - 200000);    // 间隔已过
  ok(env6.api.gapWait() === 0 && env6.api.badgeText() !== '未开始',
     '⑤ 间隔走完 → 不再报间隔倒计时（转确认节拍「等 mm:ss」）：' + env6.api.badgeText());

  /* ⑤-c 0 档已取消：传 0 自动钳成 60 秒；结束已满 60 秒时不出 00:00 */
  env6.api.setGapSec(0);
  ok(env6.api.gapSec() === 60, '⑤ 设 0 被钳成 60 秒（面板与内部一致）');
  env6.api.setRoundEndAtForTest(Date.now() - 30000);
  ok(env6.api.gapWait() > 25000 && env6.api.gapWait() <= 31000,
     '⑤ 设 0 后按最小 1 分钟倒计时：30 秒前结束仍剩约 30 秒（不是 0 秒直发）');
  env6.api.setRoundEndAtForTest(Date.now() - 70000);
  ok(env6.api.gapWait() === 0 && env6.api.badgeText() !== '未开始'
     && env6.api.badgeText() !== '00:00',
     '⑤ 间隔走完后不报 00:00（转确认节拍「等 mm:ss」/「待确认」）：' + env6.api.badgeText());

  /* ⑤-d 福袋还在跑时不抢：这一行/圆钮该报福袋自己的剩余时间 */
  let env7 = await boot({ watch: true, auto: true, status: '活动进行中 距结束 03:00' });
  env7.api.setGapSec(300);
  env7.tick();
  ok(env7.api.gapWait() === 0, '⑤ 有福袋在跑时不算间隔（不抢它自己的倒计时）');
  ok(/^0[23]:\d\d$/.test(env7.api.badgeText()),
     '⑤ 圆钮仍报福袋剩余时间：' + env7.api.badgeText());

  /* ⑤-d-2 本轮在跑时，面板那一行的标签必须是「本轮开奖」（2026-11-10 真机误解）
   * 旧版一律挂「下轮开始」，可那一行报的是**本轮还剩多久开奖** ——
   * 用户把间隔设成 0，看到「下轮开始 14:37」就以为「还要等 14 分钟才发下一个」。
   * 断言只看标签语义，不绑具体秒数（那是环境相关的）。 */
  env7.api.togglePanel();
  const sh7 = env7.doc.getElementById('dyb-bag-panel').shadowRoot;
  const k7 = sh7.querySelector('.rl .k');
  const v7 = sh7.querySelector('.rl .val');
  ok(!!k7 && /本轮/.test(k7.textContent) && k7.textContent !== '下轮开始',
     '⑤ 本轮在跑时标签写「本轮开奖」（不再挂「下轮开始」）：' + (k7 ? k7.textContent : ''));
  ok(!!v7 && /^0[23]:\d\d$/.test(v7.textContent),
     '⑤ 同一行报的确实是本轮开奖倒计时：' + (v7 ? v7.textContent : ''));

  /* ⑤-e 自动发福袋关着时同样不报（等待只服务于自动续轮） */
  let env8 = await boot({ watch: true, auto: false });
  env8.api.setGapSec(300);
  env8.api.setRoundEndAtForTest(Date.now() - 30000);
  env8.tick();
  ok(env8.api.gapWait() === 0, '⑤ 自动发福袋关着 → 不做间隔倒计时');

  /* ============================================================
   * ⑤-f 确认节拍也要有倒计时（2026-11-10 用户原话：
   *     「福袋会自动开始，但是等待中没有指示，所以我不知道他在运作」）
   * ------------------------------------------------------------
   * 现场根因：正常运行里最长的等待是「每 N 分钟开一次抽屉读一眼」，
   * 它以前**没有任何显示出口** —— 圆钮只剩「未开始」，与「功能没启用」
   * 完全同形。这一节锁三处出口：圆钮 / 气泡 / 面板。
   * ============================================================ */
  let envC = await boot({ watch: true, auto: true, noRows: true, noDialog: true });
  envC.api.setAutoForTest(true);
  envC.api.setGapSec(0);                     // 这一层不加等，单独看确认节拍
  envC.api.setLiveEvidenceForTest();         // 闸开（等价「刚读到过进行中」）
  envC.api.setNextConfirmAtForTest(Date.now() + 120000);
  const cwC = envC.api.confirmWait();
  ok(cwC > 115000 && cwC <= 120000,
     '⑤ 确认节拍剩余 ≈ 2 分钟（实际 ' + Math.round(cwC / 1000) + ' 秒）');
  const btC = envC.api.badgeText();
  ok(/^等 0[12]:\d\d$/.test(btC),
     '⑤ 圆钮报「等 mm:ss」——等待中也看得出它在跑（不再与「未开始」同形）：' + btC);
  envC.api.paintBadgeForTest();              // 气泡是每秒重绘的，别真等 1 秒
  const shC = envC.doc.getElementById('dyb-bag-badge').shadowRoot;
  const tipC = shC && shC.querySelector('.tip');
  ok(!!tipC && /后自查一次/.test(tipC.textContent),
     '⑤ 悬停气泡写清「X 后自查一次」：' + (tipC ? tipC.textContent : '（无气泡）'));

  envC.api.togglePanel();
  const shP = envC.doc.getElementById('dyb-bag-panel').shadowRoot;
  const kC = shP.querySelector('.rl .k');
  const vC = shP.querySelector('.rl .val');
  /* 断言绑结构不绑文案：这一行标签以后怎么改措辞都行，但**不能**再自称
   * 「下轮开始」——那是在承诺「届时必发」，而确认节拍只是去看一眼。 */
  ok(!!kC && kC.textContent !== '下轮开始' && /^0[12]:\d\d$/.test(vC.textContent),
     '⑤ 面板那一行改口径（不再谎称「下轮开始」）且带倒计时：' +
     (kC ? kC.textContent : '') + ' ' + (vC ? vC.textContent : ''));

  /* ⑤-g 闸关（判据没确认在播）⇒「待确认」，仍不能退回「未开始」。
   * 这一档是用户真机里最常见的样子（liveRaw.state = unknown / streak 51）。 */
  let envD = await boot({ watch: true, auto: true, noRows: true, noDialog: true });
  envD.api.setAutoForTest(true);
  envD.api.setGapSec(0);
  envD.api.setGateClosedForTest();           // 判据 unknown 的真机现场：无在播证据
  envD.api.setNextConfirmAtForTest(0);       // 也没有排定的下次自查
  envD.api.setLiveStateForTest('unknown');   // liveRaw.state = unknown（报告现场）
  const btD = envD.api.badgeText();
  ok(btD === '待确认',
     '⑤ 判据认不出 + 没有排定自查 → 「待确认」（它还在守，只是没往下走）：' + btD);
  envD.api.paintBadgeForTest();
  const shD = envD.doc.getElementById('dyb-bag-badge').shadowRoot;
  const tipD = shD && shD.querySelector('.tip');
  ok(!!tipD && /暂不自动动作/.test(tipD.textContent),
     '⑤ 闸关时气泡说清「暂不自动动作」并给出手动出路：' +
     (tipD ? tipD.textContent : '（无气泡）'));

  /* ⑤-h 明确未开播（idle）仍写「未开始」—— 2026-11-03 的既定口径：
   * 圆钮照常露脸，人一眼看出它在待命等开播。两种「没动作」的原因不同，
   * 不能合并成一句话，所以这两档必须都在。 */
  envD.api.setLiveStateForTest('idle');
  ok(envD.api.badgeText() === '未开始',
     '⑤ 明确未开播仍写「未开始」（与「认不出」区分开）：' + envD.api.badgeText());

  /* ============================================================
   * ⑥ 两条滑条一套尺寸 + 端点留余量（2026-11-08 用户原话：
   * 「这两个设定的滑动条样式不一样，你重新优化一下，而且端末最尽头还有
   *   突出，不太对」）
   * ============================================================ */
  const geom = bp.api.slideGeom();
  /* 端点余量必须盖住「放大态半径 + 光环」：只按半径算的话圆钮本体在轨道内、
   * 那圈 box-shadow 照样压到轨道外 —— 2026-11-08「最左边还是会突出」就是它。 */
  const visualR = geom.thumbGrow / 2 + geom.halo;
  ok(geom.inset >= visualR + 2,
     '⑥ 端点余量：内缩 ' + geom.inset + 'px ≥ 视觉半径（' + geom.thumbGrow / 2 +
     'px 圆钮 + ' + geom.halo + 'px 光环）= ' + visualR + 'px，另留 2px');
  /* 左右同源：拖到最左/最右时圆钮位置都得是「两端各缩 inset」。
   * jsdom 不做布局、量不到像素，就验这两个表达式本身 —— 旧版左端算出来
   * 等于 0%（贴着轨道极点），右端却缩进了，一缩一不缩正是「只有最左边突出」。 */
  const thumbEl = bp.api.panelSlider().querySelector('.thumb');
  const insPx = geom.inset + 'px';
  bp.api.setCheckMin(3);  const leftMin = thumbEl.style.left;
  bp.api.setCheckMin(10); const leftMax = thumbEl.style.left;
  ok(leftMin !== '0%' && leftMax !== '100%' &&
     leftMin.indexOf(insPx) > -1 && leftMax.indexOf(insPx) > -1,
     '⑥ 两端都由 ' + insPx + ' 内缩、左右同一条式子（最左 ' + leftMin + '）');
  /* 两条滑条共用坐标系：间隔条的首尾刻度必须和主条圆钮的两个端点完全重合，
   * 否则「同一套几何」只是看着像，端点处仍会各缩各的。 */
  const gmAll = sh.querySelectorAll('.gmk');
  ok(gmAll.length > 1 && gmAll[0].style.left === leftMin &&
     gmAll[gmAll.length - 1].style.left === leftMax,
     '⑥ 间隔条首尾刻度与主条圆钮端点表达式完全一致（同一坐标系）');
  /* 断言「两条滑条的尺寸一致」而不是「选择器必须写成成对形式」：
   * 前者是用户看得见的结果（样式齐不齐），后者是实现细节，
   * 以后真拆开写也不该红。 */
  const css7 = sh.querySelector('style').textContent;
  const cssNum = function (re) { const m = re.exec(css7); return m ? +m[1] : -1; };
  const tkH = cssNum(/\.tk[^{]*\{[^}]*height:(\d+)px/);
  const gtkH = cssNum(/\.gtk[^{]*\{[^}]*height:(\d+)px/);
  const railH = cssNum(/\.rail[^{]*\{[^}]*height:(\d+)px/);
  const grailH = cssNum(/\.grail[^{]*\{[^}]*height:(\d+)px/);
  const thumbW = cssNum(/\.thumb[^{]*\{[^}]*width:(\d+)px/);
  const gthumbW = cssNum(/\.gthumb[^{]*\{[^}]*width:(\d+)px/);
  ok(tkH > 0 && tkH === gtkH && railH > 0 && railH === grailH &&
     thumbW > 0 && thumbW === gthumbW,
     '⑥ 两条滑条尺寸完全一致（行高 ' + tkH + '/' + gtkH + '、轨道 ' + railH + '/' +
     grailH + '、圆钮 ' + thumbW + '/' + gthumbW + '）');
  ok(railH === 8 && thumbW === geom.thumb && gthumbW === geom.thumb,
     '⑥ 发福袋间隔不再是小一号的轨道 / 圆钮（两条都是轨道 8、圆钮 ' +
     geom.thumb + '）');
  /* 旧版间隔条行高 24、主条 28；现在统一 28（上面已断言两者相等），
   * 这里只钉「.gtk 自己的行高不再是 24」，不去全文搜 24px ——
   * 圆钮放大态本来就是 24px，全文搜会把正常样式判成残留。 */
  ok(!/\.gtk\{[^}]*height:24px/.test(css7),
     '⑥ 旧的 24px 缩小版行高已删除（样式不齐的根源）');
  ok(css7.indexOf('0 0 0 5px') < 0,
     '⑥ 悬停光环由 5px 收到 4px（端点处这块外扩是「突出」的主因）');

  /* ============================================================
   * ⑦ 失败后的阶梯自查（2026-11-08 用户定稿）
   *   「自动发福袋的循环自检，如果失败了多久会再查一次，按照阶梯间隔
   *    帮我设计自查检测」→ 定稿：15/30/60/120/300 秒（5 档），用完后
   *    退成每 5 分钟一直查，直到读到结果 / 下播 / 手动停。
   * ============================================================ */
  let env9 = await boot({ watch: true, auto: true });
  const seq = [];
  for (let i = 0; i < 7; i++) seq.push(env9.api.retryFailForTest('resume'));
  ok(JSON.stringify(seq) === JSON.stringify([15000, 30000, 60000, 120000, 300000, 300000, 300000]),
     '⑦ 阶梯 = 15/30/60/120/300 秒，之后每 5 分钟一直兜底：' + seq.join(' / ') + '（毫秒）');
  ok(env9.api.retryState().step === 7,
     '⑦ 每失败一次推进一档（7 次失败 → 第 7 档）');
  ok(env9.api.retryState().left > 0, '⑦ 等待中：下一次自查还有 ' +
     Math.round(env9.api.retryState().left / 1000) + ' 秒');
  ok(/^等 \d\d:\d\d$/.test(env9.api.badgeText()),
     '⑦ 等待期圆钮显示「等 mm:ss」：' + env9.api.badgeText());

  env9.api.retryResetForTest();
  ok(env9.api.retryState().step === 0 && env9.api.retryState().left === 0,
     '⑦ 读到结果 / 切场 / 手动停 → 阶梯归零');

  /* ⑦-b 归零后再失败，从最短一档重新开始（不是从上次的第 7 档继续） */
  ok(env9.api.retryFailForTest('probe') === 15000,
     '⑦ 归零后重新从 15 秒起（新一场不背上一场的账）');

  /* ============================================================
   * ⑧ 刷新重进：确认「没有福袋在跑」→ 先等设定间隔，再继续发
   *   （2026-11-08 用户：「不做场次记忆……如果刷新重新进来，只要确认没有
   *    福袋进行，就开始等设定的间隔，就可以继续发了」）
   * ============================================================ */
  let env10 = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  env10.api.setGapSec(120);                 // 2 分钟
  ok(env10.api.lastRoundEndAt() === 0, '⑧ 铺垫：刚重载进来没有上一轮锚点');
  env10.tick();
  ok(env10.clicks.s1 === 0, '⑧ 确认没有在跑 → 不立刻发，先等间隔');
  const anchor10 = env10.api.lastRoundEndAt();
  ok(anchor10 > Date.now() - 3000 && anchor10 <= Date.now() + 1000,
    '⑧ 间隔起算点钉在「确认没有在跑」的这一刻（+0 秒，不是凭空跳过）');
  ok(env10.api.gapWait() > 100000,
    '⑧ 等待量 = 设定间隔（剩 ' + Math.round(env10.api.gapWait() / 1000) + ' 秒）');

  env10.api.setRoundEndAtForTest(Date.now() - 130000);   // 拨到间隔已过
  env10.tick();
  ok(env10.clicks.s1 === 1, '⑧ 间隔满了 → 照常发下一轮');

  /* ⑧-b 最小 1 分钟同样约束重进后的立即抢发（老存档 0 也按 1 分钟等） */
  let env11 = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  env11.api.setGapSec(0);                        // 模拟老存档存的 0
  ok(env11.api.gapSec() === 60, '⑧ 老存档 0 值读入后实际按 60 秒生效');
  env11.tick();
  ok(env11.clicks.s1 === 0, '⑧ 老存档 0 值重进后也不立即抢发，先等最小 1 分钟');
  env11.api.setRoundEndAtForTest(Date.now() - 65000);
  env11.tick();
  ok(env11.clicks.s1 === 1, '⑧ 等满这 1 分钟后照常自动发出下一轮');

  /* ⑧-c 上一轮确实还在跑（sessionStorage 里的 holdDrawAt 未到期）→ 锚点用它
   * 自己的到期时刻，不能被改写成「现在」（否则会把还在跑的那一轮当成刚结束，
   * 硬多等一个间隔）。bootBagPage 支持 opts.hold，boot 不支持，所以这里换页面。 */
  const hold12 = Date.now() + 10 * 60 * 1000;
  let env12 = await bootBagPage(null, {
    preOpen: true,
    hold: hold12,
    rowStatus: '<span id="ds12">● 活动待开始</span><a id="dstart">开始活动</a>'
  });
  env12.api.setAutoForTest(true);
  env12.api.setGapSec(120);
  env12.api.tick();
  ok(env12.api.lastRoundEndAt() >= hold12 - 3000,
    '⑧ 重进时上一轮还在跑 → 锚点仍是它自己的到期时刻，不是「现在」');
  ok(env12.clicks.dstart === 0, '⑧ 上一轮还在跑 → 不发（防双开闸照旧生效）');

  /* ============================================================
   * ⑨ 现场读数持久化（2026-11-08 用户：「可以做持久化，就是刚才读的读数，
   *   刷新后仍然记得，这也能降低重复发福袋的概率」）
   *   验三件事：有效档案能接回来、过期档案整份丢弃、进行中凭据过期不背书。
   *   真正的「重启浏览器」不好模拟，所以直接喂档案给恢复函数 ——
   *   恢复逻辑才是这条链路的风险点。
   * ============================================================ */
  let env13 = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  env13.api.setGapSec(120);
  const nowF = Date.now();
  ok(env13.api.applyFactForTest({
    at: nowF,
    hold: nowF + 5 * 60000,
    roundEnd: nowF - 30000,
    running: true,
    runningUntil: nowF + 5 * 60000,
    draw: 0,
    name: '抽奖活动'
  }) === true, '⑨ 有效档案能被接回来（返回 true）');
  ok(env13.api.lastRoundEndAt() === nowF - 30000,
    '⑨ 间隔起算锚点接回来了（不必按「现在」重算）');
  ok(env13.api.gapWait() === 0,
    '⑨ 档案说「还在跑」⇒ 不显示间隔倒计时（在跑时该报它自己的倒计时）');
  ok(env13.api.badgeText() === '进行中',
    '⑨ 「刚才有福袋在跑」被记住 → 圆钮显示进行中（不是未开始）');

  /* ⑨-a 档案里只有锚点（上一轮已结束）→ 间隔接着上次的数走 */
  let env13b = await boot({ watch: true, auto: true, onStartClick: 'runningTimed' });
  env13b.api.setGapSec(120);
  const nowG = Date.now();
  ok(env13b.api.applyFactForTest({
    at: nowG, hold: 0, roundEnd: nowG - 30000,
    running: false, runningUntil: 0, draw: 0, name: ''
  }) === true, '⑨ 只有结束锚点的档案同样能接回来');
  ok(env13b.api.gapWait() > 80000 && env13b.api.gapWait() <= 91000,
    '⑨ 间隔剩余 = 120 − 30 ≈ 90 秒（接着上次的数走）：' +
    Math.round(env13b.api.gapWait() / 1000) + ' 秒');
  ok(env13.win.sessionStorage.getItem('dycBagHoldDrawAt') !== null,
    '⑨ 到期时刻同时写进 sessionStorage（刷新这条快路径也接得上）');

  /* ⑨-b 超过 6 小时上限的档案整份丢弃（跨场残留不得冒充这一场） */
  ok(env13.api.applyFactForTest({
    at: nowF - 7 * 3600 * 1000,
    hold: nowF + 60000,
    roundEnd: nowF - 60000,
    running: true,
    runningUntil: nowF + 60000
  }) === false, '⑨ 超过 6 小时的档案整份丢弃');

  /* ⑨-c 进行中凭据已过期 → 不当成「还在跑」 */
  let env14 = await boot({ watch: true, auto: true });
  ok(env14.api.applyFactForTest({
    at: Date.now(),
    hold: 0,
    roundEnd: 0,
    running: true,
    runningUntil: Date.now() - 1000,
    draw: 0,
    name: ''
  }) === false, '⑨ 进行中凭据已过期 → 不恢复');
  /* 2026-11-10 改：判据 unknown 时段没有「未开始」这一档了 —— 有排定的下次
   * 自查就报「等 mm:ss」，没有就报「待确认」。本条要锁的是**不替过期凭据背书**，
   * 所以只接受这两种「没在跑」的表达，绝不放行「进行中」。 */
  ok(/^(?:待确认|等 \d\d:\d\d)$/.test(env14.api.badgeText()),
    '⑨ 圆钮不替过期读数背书（待确认 / 等下次自查）：' + env14.api.badgeText());

  /* ⑨-d 写盘内容：含写入时刻与间隔锚点（注入 storage 桩，验真实写入路径） */
  let env15 = await boot({ watch: true, auto: true });
  const bagStore = {};
  env15.win.chrome = {
    storage: {
      local: {
        get: function (k, cb) { const o = {}; o[k] = bagStore[k]; cb(o); },
        set: function (o) { Object.keys(o).forEach(function (k) { bagStore[k] = o[k]; }); },
        remove: function (k) { delete bagStore[k]; }
      }
    }
  };
  env15.api.setGapSec(60);
  env15.api.tick();
  env15.api.saveFactForTest();
  const savedFact = bagStore['dycBagFact'];
  ok(!!savedFact && typeof savedFact.at === 'number' && savedFact.roundEnd > 0,
    '⑨ 写盘：档案含写入时刻与间隔锚点（' + (savedFact ? Object.keys(savedFact).join(',') : '无') + '）');


  /* ============================================================
   * ⑩ 2027-01-02 定稿：刻度数字对齐 + 间隔等待期手动刷新纯读不打乱自动开始下一轮
   * ============================================================ */
  /* ⑩-a 确认间隔标签（3 / 5 推荐 / 10）同样纯百分比居中，不重复内缩 */
  bp.api.togglePanel();
  const shLab10 = sh;
  const cLabs = Array.prototype.slice.call(shLab10.querySelectorAll('.labs span'));
  const cMarks = Array.prototype.slice.call(shLab10.querySelectorAll('.mk'));
  const cRatios = cMarks.map(function (m) {
    const mt = /([\d.]+)\s*\*/.exec(m.style.left) || /\*\s*([\d.]+)/.exec(m.style.left);
    return mt ? parseFloat(mt[1]) : NaN;
  });
  ok(cLabs.length === 3 && cLabs.every(function (s) { return s.style.left.indexOf('px') === -1; }) &&
     Math.abs(parseFloat(cLabs[0].style.left) / 100 - cRatios[0]) < 1e-4 &&
     Math.abs(parseFloat(cLabs[1].style.left) / 100 - cRatios[2]) < 1e-4 &&
     Math.abs(parseFloat(cLabs[2].style.left) / 100 - cRatios[7]) < 1e-4,
     '⑩ 确认间隔「3 / 5 推荐 / 10」标签分别精确对准刻度 3、刻度 5（推荐）、刻度 10（不再「3 落在 4 上」）');

  /* ⑩-b 普通间隔等待期（phase=live）：点手动刷新当下不发、锚点不动，原间隔到点后照常自动开始下一轮 */
  let pB = await boot({ watch: true, auto: true, onStartClick: 'runningTimed', status: '活动待开始' });
  const realNow = Date.now;
  let offset = 0;
  pB.win.Date.now = function () { return realNow() + offset; };
  pB.api.setTimingForTest({ afterDrawLag: 0, resumeQuiet: 0 });
  pB.api.setGapSec(120);
  pB.api.setRoundEndAtForTest(realNow() - 30000);
  pB.api.setLiveEvidenceForTest();
  const anchorB = pB.api.lastRoundEndAt();
  pB.tick();
  ok(pB.clicks.s1 === 0, '⑩ 前置对照：设定 2 分钟等待才过 30 秒，普通周期拍暂不续发');
  pB.api.manualRefresh();
  await B.waitBag(function () { return !pB.api.snapshot().busy && !pB.api.ghostStateForTest().active; }, 5000);
  await B.sleep(50);
  const leftAfterRefresh = pB.api.gapWait();
  ok(pB.clicks.s1 === 0 && pB.api.lastRoundEndAt() === anchorB &&
     pB.api.snapshot().phase === 'live' && leftAfterRefresh > 80000 && leftAfterRefresh <= 90000,
     '⑩ 间隔等待期点手动刷新：当下不点「开始活动」、原间隔起算锚点不变、phase 保持 live、剩余等待不被重置（剩 ' + Math.round(leftAfterRefresh / 1000) + 's）');
  offset += 95000;    // 原间隔（30+120=150s 锚点）此刻已走过 125s+95s=220s 处，到点应放行
  pB.tick();
  ok(pB.clicks.s1 === 1, '⑩ 原设定的等待间隔到点后，自动发下一轮照常触发（没被手动刷新打乱）');
  pB.win.close();

  /* ⑩-c 同一等待期内连点两次手动刷新（越过 3s 防抖）：不触发 doStop 误停机、不改锚点，到点仍自动续 */
  let pC = await boot({ watch: true, auto: true, onStartClick: 'runningTimed', status: '活动待开始' });
  const realNowC = Date.now;
  let offsetC = 0;
  pC.win.Date.now = function () { return realNowC() + offsetC; };
  pC.api.setTimingForTest({ afterDrawLag: 0, resumeQuiet: 0 });
  pC.api.setGapSec(120);
  pC.api.setRoundEndAtForTest(realNowC() - 20000);     // 还剩约 100 秒
  pC.api.setLiveEvidenceForTest();
  const anchorC = pC.api.lastRoundEndAt();
  ok(pC.api.gapWait() > 90000, '⑩ 前置：正处于「等 mm:ss」设定的间隔倒计时窗口内');
  pC.api.manualRefresh();
  await B.waitBag(function () { return !pC.api.snapshot().busy; }, 5000);
  offsetC += 3500;       // 越过手动刷新 3 秒防抖
  pC.api.manualRefresh();
  await B.waitBag(function () { return !pC.api.snapshot().busy; }, 5000);
  await B.sleep(50);
  ok(pC.clicks.s1 === 0 && pC.api.lastRoundEndAt() === anchorC && pC.api.snapshot().phase === 'live' &&
     pC.api.gapWait() > 80000 && pC.api.gapWait() <= 100000,
     '⑩ 等待窗内连点两次手动刷新：两次都不点「开始活动」，phase 与原始间隔计时保持不变');
  offsetC += 110000;
  pC.tick();
  ok(pC.clicks.s1 === 1, '⑩ 两次手动刷新后原间隔到点，自动发下一轮仍照常触发');
  pC.win.close();

  summary();
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
