/**
 * 商品款号判据 —— ★★ 唯一真源 ★★（2026-11-12 收敛；2026-12-11 加标签词共享配置）
 *
 * 一份规则，七个页面共用：
 *   · 中控台小黄车      src/live/copy-code.js
 *   · 罗盘商品表        src/live/compass-table.js
 *   · 罗盘直播明细      src/live/live-detail.js
 *   · 直播大屏          src/live/live-screen.js
 *   · 微信小店列表      src/content/wx-goods-tools.js
 *   · 达人橱窗          src/content/wx-window.js
 *   · 视频号在售        src/content/wx-onsale-copy.js
 *
 * 【为什么要收敛】
 *   这些页面取的都是**同一批商品名**（平台同一套数据，只是换了表格壳），
 *   原先各自抄了一份 `isCodeLike` / `guessFromName` / 「货号 xxx」正则 —— 正则逐字相同。
 *   抄多份的代价在 2026-11-12 兑现了：修 #137（3 位款号 S28 取不到）时只改了一处，
 *   另外几处照旧坏着，表现为「中控台能取到、罗盘取不到」这种跨页不一致，
 *   排查时极易误判成平台改版。
 *   ⇒ 判据只留这一份；各模块只负责**在这张页面上读哪段文本**（那是页面差异，
 *     本来就该各写各的：有的走 textContent，有的要剔除自家按钮的文案）。
 *
 * 【标签词共享配置（2026-12-11）】
 *   平台对「货号」的叫法不一（货号 / 款号 / 商品编码 / 商家编码 / SKU编码），
 *   叫法进共享表 DYC_CODE_LABELS，新平台用 dycAddCodeLabels('新叫法') 追加，
 *   不改判据、不抄正则。详见「二·五」节与 docs/货号识别规则-共享说明.md。
 *
 * 【改动纪律】
 *   改这里 = 同时改全部消费方页面。改完必须跑：
 *     node scripts/自测-货号款号形态.js
 *   它除了验行为，还静态检查各模块里**不许再出现**判据实现（防止有人顺手抄回去）。
 *
 * 【加载顺序】
 *   必须在所有消费方模块之前加载（见 manifest.json 各 content_scripts 的 js 数组，
 *   微信组紧跟 dialog.js 之后、抖店组紧跟 flags.js 之后）。否则点按钮时取不到这些全局函数。
 *
 * 【为什么用 var / function 而不是 const / 对象封装】
 *   与 flags.js 同因：内容脚本是普通 <script> 语义，var + function 声明才稳落在
 *   全局对象上，后续脚本直接可见；老内核（360 极速浏览器X）上也没有模块系统可用。
 */

/* ==========================================================
 * 一、款号形态判据
 * ========================================================== */

/** 款号长度区间（含端点） */
var DYC_CODE_MIN = 3;
var DYC_CODE_MAX = 30;

/**
 * 纯尺码写法（不是款号）：2XL / 3XL / XXL / XL / S / XL/S 这类。
 *
 * 【为什么单独列一条】
 *   款号下限是 3 位，而 `2XL` / `3XL` 恰好是「3 位 + 含数字」，形态上会被当成款号
 *   复制出去，用户拿到手才发现是尺码。
 *
 * 【为什么用整串精确匹配，而不是「以 X 结尾就排除」】
 *   `6XL25` 是**真款号**（真机日志里命中过商品），任何前缀 / 包含式规则都会把它误杀。
 *   所以只排除**整串就是一个尺码**（含斜杠写多个尺码）的情况。
 */
var DYC_CODE_SIZE_ONLY = /^(?:X{0,3}[SML]|[2-6]XL)(?:\/(?:X{0,3}[SML]|[2-6]XL))*$/i;

/** 整串（含斜杠分段）是否只是尺码 */
function dycIsSizeOnly(s) {
  return !!s && DYC_CODE_SIZE_ONLY.test(s);
}

/**
 * 像款号吗：3~30 位，字母数字 / 连字符 / 下划线，**允许斜杠分段**（最多 3 段）。
 *
 * 【两条口径的来历】
 *   ① 下限 3 位。原正则 `{2,29}` 合计量词本来就是 3~30，但四个模块的
 *      `guessFromName` 又各写了一道 `length < 4`，把 3 位款号（如 `S28`）挡在门外
 *      —— 同一个串「被判为像款号」却在下一档被否掉，是纯口径不一致（#137 的根因）。
 *   ② 复合款号。平台会把两个款式挂在同一个链接上，为省字数只写一个合成串：
 *      `M609Y0544/0686`（= M609Y0544 + 同前缀补尾号的 0686）。用户要的是**整串**，
 *      所以斜杠必须算款号字符。
 *   ③ 段数上限 3：再多基本是误抓。名称里的「燕麦/乌木色」这类中文斜杠
 *      靠 ASCII 字符集天然排除，不需要额外规则。
 *
 * @param {string} s
 * @return {boolean}
 */
function dycIsCodeLike(s) {
  if (!s) return false;
  if (s.length < DYC_CODE_MIN || s.length > DYC_CODE_MAX) return false;
  return /^[A-Za-z0-9][A-Za-z0-9\-_]*(?:\/[A-Za-z0-9][A-Za-z0-9\-_]*){0,2}$/.test(s);
}

/* ==========================================================
 * 二、两档取号
 * ========================================================== */

/**
 * 名称末尾推算：末尾「≥3 位且含数字」的字母数字串（可含斜杠分段）。
 *
 * 这是**推算**，不是平台数据 —— 平台没在小黄车展示「货号」字段时只能这么取。
 * 名称末尾不是款号（比如以「夏季新款」「dress」结尾）时返回 ''，绝不瞎猜。
 *
 * 必须含数字：纯英文字尾（英文词 / 拼音）多半不是款号。
 *
 * @param {string} text 商品名文本（已折叠空白；调用方负责取到正确的元素）
 * @return {string} 款号；取不到返回 ''
 */
function dycPickCodeFromName(text) {
  var t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  var m = t.match(/([A-Za-z0-9][A-Za-z0-9\-_]*(?:\/[A-Za-z0-9][A-Za-z0-9\-_]*){0,2})\s*$/);
  if (!m) {
    // 真机名字常见「…A2321（赠腰带）」：款号后面挂一个括号说明，剥掉括号再取。
    m = t.match(/([A-Za-z0-9][A-Za-z0-9\-_]*(?:\/[A-Za-z0-9][A-Za-z0-9\-_]*){0,2})\s*[（(\[【][^）)\]】]{0,24}[）)\]】]\s*$/);
  }
  if (!m) return '';
  var cand = m[1];
  if (cand.length < DYC_CODE_MIN) return '';
  if (cand.length > DYC_CODE_MAX) return '';
  if (!/\d/.test(cand)) return '';
  if (dycIsSizeOnly(cand)) return '';
  return cand;
}

/* ==========================================================
 * 二·五、标签词共享配置 —— 各平台「货号」的叫法登记处
 * ==========================================================
 *
 * 【为什么要这一层】
 *   平台对「货号」的叫法不一：抖店叫「货号」，微信叫「商品编码 / 商家编码 /
 *   款号 / SKU编码」，将来新平台可能又是别的词。叫法属于**平台差异**，
 *   形态判据（长度 / 字符集 / 尺码排除）属于**全局规则** —— 后者只有一份，
 *   前者在这里集中登记，各模块按需取用。
 *
 * 【新平台怎么接】
 *   ① 平台的叫法已在表里 → 什么都不用做，dycCodeLabels() 直接返回；
 *   ② 平台有新叫法 → 调 dycAddCodeLabels('新叫法1|新叫法2') 补登记，
 *      不改判据、不抄正则；登记是幂等追加，重复词自动去重。
 *
 * 【顺序纪律】
 *   dycAddCodeLabels 必须在消费方取号（如 dycFindOfficialInText）之前调用 ——
 *   建议放在各平台模块的 IIFE 顶部声明区，与 flags 读取同一层。
 */

/** 共享标签词表（正则源片段，竖线分隔）。新叫法往这里追加。 */
var DYC_CODE_LABELS = '货号|款号|商品编码|商家编码|SKU\\s*编码|SKU编码';

/** 已登记集合（去重用，内部状态） */
var DYC_CODE_LABEL_SET = null;

/** 把标签词表拆成去重集合（懒初始化） */
function dycCodeLabelSet() {
  if (!DYC_CODE_LABEL_SET) {
    DYC_CODE_LABEL_SET = {};
    var parts = DYC_CODE_LABELS.split('|');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].replace(/^\s+|\s+$/g, '');
      if (p) DYC_CODE_LABEL_SET[p] = true;
    }
  }
  return DYC_CODE_LABEL_SET;
}

/**
 * 取当前共享标签词表（正则源片段，竖线分隔，可直接拼进 RegExp）。
 * 各模块不自带叫法，一律从这里取 —— 新平台补叫法改这一处即可全局生效。
 * @return {string}
 */
function dycCodeLabels() {
  var set = dycCodeLabelSet();
  var out = [];
  for (var k in set) { if (Object.prototype.hasOwnProperty.call(set, k)) out.push(k); }
  return out.join('|');
}

/**
 * 平台侧补充新叫法（幂等追加，重复词自动去重）。
 * @param {string} labels 竖线分隔的新叫法，如 '款号|货品编号'
 * @return {string} 追加后的完整标签词表（便于调试打印）
 */
function dycAddCodeLabels(labels) {
  var set = dycCodeLabelSet();
  var parts = String(labels || '').split('|');
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].replace(/^\s+|\s+$/g, '');
    if (p) set[p] = true;
  }
  return dycCodeLabels();
}

/**
 * 官方「货号 xxx」提取：在一段**已剔除扩展节点**的页面文本里找平台写的货号。
 *
 * ⚠️ 输入必须不含我们自己注入的按钮文案（按钮就叫「货号」），否则会把右邻列
 *    的数字当货号复制走 —— 2026-10-18 反馈 #96 的真机事故（成交件数 340）。
 *    各模块的 textWithoutExt() 负责这件事，本函数只管从干净文本里取值。
 *
 * 字符集含 `/`：复合款号 `M609Y0544/0686` 在平台里也是一个整体（#137）。
 *
 * @param {string} text
 * @param {string} [labels] 可选标签词，竖线分隔；缺省用共享标签词表 dycCodeLabels()。
 * @return {string} 货号；没有返回 ''
 */
function dycFindOfficialInText(text, labels) {
  var t = String(text || '');
  if (!t) return '';
  var label = labels || dycCodeLabels();
  var m = t.match(new RegExp('(?:' + label + ')\\s*[:：]?\\s*([A-Za-z0-9\\-_\\/]{3,30})', 'i'));
  if (m && dycIsCodeLike(m[1])) return m[1];
  return '';
}

/* ==========================================================
 * 三、自检（只在控制台手动调用，不参与运行时）
 * ========================================================== */

/**
 * 在控制台跑 `dycCodeSelfCheck()` 可确认本文件已正确加载。
 * 加载顺序一旦写错（本文件没进来），这里会是 undefined —— 比按钮默默失灵好排查。
 */
function dycCodeSelfCheck() {
  // [串, isCodeLike 期望, 名称末尾推算期望]
  //   注意 2XL：**形态上像款号**（3 位 + 含数字），isCodeLike 判 true 是对的；
  //   拦住它的是推算档的尺码排除。这两档职责不同，别把期望写混。
  var cases = [
    ['S28', true, 'S28'],
    ['M609Y0544/0686', true, 'M609Y0544/0686'],
    ['6XL25', true, '6XL25'],
    ['NC1D0813', true, 'NC1D0813'],
    ['10086', true, '10086'],
    ['2XL', true, ''],
    ['燕麦/乌木色', false, '']
  ];
  var bad = [];
  for (var i = 0; i < cases.length; i++) {
    var code = cases[i][0];
    var wantOk = cases[i][1];
    var wantPick = cases[i][2];
    if (dycIsCodeLike(code) !== wantOk) bad.push(code + ' · isCodeLike');
    if (dycPickCodeFromName('某商品 ' + code) !== wantPick) bad.push(code + ' · pickFromName');
  }
  // 标签词共享配置：官方档带默认表能取到、追加叫法生效、追加幂等
  if (dycFindOfficialInText('款号：AB123') !== 'AB123') bad.push('款号 · 默认标签表');
  if (dycCodeLabels().indexOf('货品编号') < 0) {   // 允许先被别处追加过（幂等）
    var before = dycCodeLabels();
    if (dycAddCodeLabels('货品编号') !== before + '|货品编号') bad.push('标签表 · 追加');
  }
  if (dycFindOfficialInText('货品编号:XY99Z1') !== 'XY99Z1') bad.push('货品编号 · 追加后');
  return bad.length ? { ok: false, bad: bad } : { ok: true };
}
