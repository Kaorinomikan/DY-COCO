/**
 * 【交互】调试入口 = 左侧「调」圆球 · 自检(2026-12-13)
 * ============================================================
 * 用户口径:
 *   「进入调试模式后左边侧边缩成一个『调』字,像悬浮球一样贴在左侧正中。
 *    鼠标不指它没反应,指它有动效;点开才是现在这个调试窗口。展开、收回
 *    都要有动效。不要再点消息盒子、在它上面弹一块大面板。」
 *   「点击面板外要自动收起。」
 *
 * 本自检用源码帕去钉住四件事(几何已退化成固定值,不再有拖动数学):
 *   ① 圆球的尺寸 / 贴边 / 悬停动效 / 待机静止;
 *   ② 面板固定在左中线,与消息盒子彻底解耦(不得复活拖动与盒子联动);
 *   ③ 开合动效走「左侧横向」而非纵向;
 *   ④ 三条收起路径:点面板外(mousedown 判外)、Esc、「收起」按钮;
 *   ⑤ 层级:调试面板 / 圆球高于消息盒子,低于确认弹窗(2026-12-16 用户定).
 * 全页层面的真实挂载行为见 `自测-全页消息调试.js`。
 *
 * 跑法:node scripts/自测-调试圆球.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'src/content/debug-panel.js'), 'utf8');

let pass = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fails.push(name + (extra ? '  → ' + extra : ''));
}

function sliceFn(src, name) {
  const header = 'function ' + name + '(';
  const i = src.indexOf(header);
  if (i < 0) throw new Error('找不到函数:' + name);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  throw new Error('函数体不闭合:' + name);
}

const BALL_CSS = (SRC.match(/var BALL_CSS = `([^]*?)`;/) || [])[1] || '';
const PANEL_CSS = (SRC.match(/var CSS = `([^]*?)`;/) || [])[1] || '';
const MSGBOX_CSS = fs.readFileSync(path.join(ROOT, 'src/content/msgbox.css'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(ROOT, 'src/content/style.css'), 'utf8');

/* ============ 一、圆球外形与位置 ============ */

ok('圆球有独立 id,可被自家节点判定与诊断扫到', /var\s+BALL_ID\s*=\s*'dyb-debug-ball'/.test(SRC));
ok(':host 自带隔离(all: initial)', /:host \{\s*all:\s*initial;/.test(BALL_CSS));
ok('圆球 fixed 定位、垂直居中', /:host \{[^}]*position:\s*fixed;[^}]*top:\s*50%;[^}]*translateY\(-50%\)/s.test(BALL_CSS));
ok('圆球 44px 且半嵌左边缘(露出 30px)', /:host \{[^}]*left:\s*-14px;[^}]*width:\s*44px;[^}]*height:\s*44px/s.test(BALL_CSS));
ok('圆球层级压过页面(z-index 2147483646)', /z-index:\s*2147483646/.test(BALL_CSS));
ok('球心写着「调」', /btn\.textContent = '调'/.test(SRC));
ok('按钮可聚焦可读屏', /btn\.type = 'button'/.test(SRC) && /aria-label', '调试面板'/.test(SRC));

/* ============ 二、动效:待机静止,悬停才有反应 ============ */

ok('悬停右移 + 轻微放大', /:host\(:hover\) \{\s*left:\s*-4px;\s*transform:\s*translateY\(-50%\) scale\(1\.05\)/.test(BALL_CSS));
ok('悬停加深投影', /:host\(:hover\) \.ball \{[^}]*box-shadow:[^}]*rgba\(52,35,96,\.20\)/.test(BALL_CSS));
ok('悬停有外圈光环', /:host\(:hover\)::after \{[^}]*animation:\s*dyb-ball-ring/.test(BALL_CSS));
// 待机不许有循环动效:唯一允许的 infinite 就是悬停光环那一条
const infinite = (BALL_CSS.match(/infinite/g) || []).length;
ok('待机完全静止(循环动效只出现在悬停光环)', infinite === 1, 'infinite 处数=' + infinite);
ok('面板收起时球回弹出现(一次性 pop,不是循环)', /:host\(\.is-pop\) \{\s*animation:\s*dyb-ball-pop/.test(BALL_CSS)
  && /@keyframes dyb-ball-pop/.test(BALL_CSS));

/* ============ 三、面板定位与「去拖动 / 去盒子联动」 ============ */

ok('面板挂在左边 10px、视口垂直居中、340px 宽',
  /'position:fixed', 'left:10px', 'top:50%'/.test(SRC)
  && /'transform:translateY\(-50%\)'/.test(SRC)
  && /'width:340px'/.test(SRC));
ok('拖动数学已退场', !/function (scaleOf|clampPos|layoutPos|dragPos)\(/.test(SRC));
ok('不再量盒子高度定位', !/placeAboveBox|boxTopEdge|followBox/.test(SRC));
ok('不再记忆面板位置', !/var\s+pos\s*=\s*null;/.test(SRC) && !/keepPos/.test(SRC));
ok('标题栏不再是拖动把手', !/cursor:\s*move/.test(PANEL_CSS) && !/按住标题栏可拖动/.test(SRC));
ok('提示语与新交互一致', /点面板外或「收起」回到圆球/.test(SRC));

/* ============ 四、开合动效:左侧横向,不带纵向位移 ============ */

ok('展开起点:淡入 + 从左侧 14px 归位 + 0.96', /\.panel\.is-entering \{[^}]*opacity:\s*0;[^}]*translateX\(-14px\) scale\(\.96\)/.test(PANEL_CSS));
ok('展开终态:不透明、无位移', /\.panel\.is-in \{\s*opacity:\s*1;\s*transform:\s*none;/.test(PANEL_CSS));
ok('收起沿同一路径反向且更快', /\.panel\.is-closing \{[^}]*opacity:\s*0;[^}]*translateX\(-14px\)/.test(PANEL_CSS)
  && /transition:\s*opacity \.16s/.test(PANEL_CSS));
ok('面板动效不含纵向位移(用户否过「下坠」)', !/translateY/.test(PANEL_CSS));
ok('旧的「落进盒子」动效已作废', !/dyb-panel-in/.test(SRC));

const open = sliceFn(SRC, 'openPanel');
ok('展开前先让圆球缩没', /hideBall\(\);/.test(open));
ok('落起点 → 强制重排 → 切终态(过渡才会真跑)',
  /add\('is-entering'\);[\s\S]{0,200}void panel\.offsetWidth;[\s\S]{0,160}remove\('is-entering'\);[\s\S]{0,120}add\('is-in'\)/.test(open));

const close = sliceFn(SRC, 'closePanel');
ok('收起先播动效,再摘节点并让球回弹',
  /is-closing'\);/.test(close) && /CLOSE_ANIM_MS/.test(close) && /showBall\(true\);/.test(close));
ok('收起进行中重复调用只当一次', /if \(closing\) return;/.test(close));
ok('收起后清掉已看过的缓冲日志', /logBuf = \[\];/.test(close));

/* ============ 五、三条收起路径 ============ */

const mouse = sliceFn(SRC, 'onDocMouseDown');
ok('点面板外收起:面板内不误判', /host\.contains\(t\)/.test(mouse));
ok('点圆球本身不算「点外面」', /ball\.contains\(t\)/.test(mouse));
ok('用 mousedown 判外(拖选文字松手在外不算点外)', /panel\.classList|closePanel\(\);/.test(mouse)
  && SRC.includes("document.addEventListener('mousedown', onDocMouseDown, true)"));
ok('Esc 也能收回', /e\.key !== 'Escape'/.test(SRC)
  && /document.addEventListener\('keydown', onDocKeyDown, true\)/.test(SRC));
ok('「收起」按钮走同一条收起链路', /btnClose\.addEventListener\('click', function \(\) \{\s*closePanel\(\);/.test(sliceFn(SRC, 'bindButtons')));

/* ============ 六、入口与生命周期 ============ */

const ball = sliceFn(SRC, 'buildBall');
ok('点圆球开面板', /btn\.addEventListener\('click'[\s\S]{0,120}openPanel\(\);/.test(ball));
const ensure = sliceFn(SRC, 'ensureBall');
ok('只在调试态建球,幂等', /if \(!isDebugMode\(\)\) return null;/.test(ensure) && /getElementById\(BALL_ID\)/.test(ensure));
ok('球是 body 直接子节点(不受页面容器影响)', /document\.body\.appendChild\(ballHost\)/.test(ensure));
ok('挂载后补建圆球(0 / 800 / 2500ms 三拍)', (SRC.match(/ensureBall\(\);/g) || []).length >= 3);
ok('关掉调试模式摘球', /teardown\(\); removeBall\(\);/.test(SRC));
ok('点左下角标记不再打开面板', !/requestAnimationFrame\(function \(\) \{\s*\n\s*if \(!panelOpen\(\)\) openPanel\(\);/.test(SRC));

/* ============ 六之二、层级:调试框高于消息盒子 ============ */

const barZ = Number((MSGBOX_CSS.match(/#dyb-status-bar\s*\{[^}]*?z-index:\s*(\d+)/s) || [])[1]);
const panelZ = Number((sliceFn(SRC, 'buildHost').match(/'z-index:(\d+)'/) || [])[1]);
const ballZ = Number((BALL_CSS.match(/z-index:\s*(\d+)/) || [])[1]);
const dialogZ = Number((STYLE_CSS.match(/#dyb-dialog-root\s*\{[^}]*?z-index:\s*(\d+)/s) || [])[1]);
ok('调试面板层级高于消息盒子', panelZ > 0 && barZ > 0 && panelZ > barZ, '面板=' + panelZ + ' 盒子=' + barZ);
ok('调试圆球层级高于消息盒子', ballZ > 0 && ballZ > barZ, '圆球=' + ballZ + ' 盒子=' + barZ);
ok('确认弹窗仍高于调试面板', dialogZ > 0 && dialogZ > panelZ, '弹窗=' + dialogZ + ' 面板=' + panelZ);

/* ============ 汇总 ============ */

if (fails.length) {
  console.error('调试圆球自检失败 ' + fails.length + ' 项(通过 ' + pass + '):');
  fails.forEach((f) => console.error('  · ' + f));
  process.exit(1);
}
console.log('调试圆球自检全部通过(' + pass + ' 项)');
