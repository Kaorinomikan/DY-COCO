/**
 * 视频号助手中控台 · 回评助手（评论关键词自动回复 + 常用语）
 * ============================================================
 * 默认关闭：只在用户手动打开菜单开关、再在评论卡上手动点亮按钮之后才工作。
 * 「实验性 · 推荐不要使用」这件事**只写在更新日志里**（RELEASE_NOTES），
 *   按钮、面板、开关名、说明文字上一律不出现 —— 用户 2026-12-12 纠正：
 *   「不要在我的功能上面写这些东西，我只是说想让你最终在更新日志那里写」。
 * 平台的评论结构与「回复某条」的入口随时会改，本功能靠页面文本判据找位置，
 *   改了就可能回不出、或者回错位置。
 *
 * 【这个功能做什么】
 *   ① 一条内容一张卡（用户 2026-12-12 定）：关键词（空格隔开，每个带叉，可留空）
 *      + 一段回复话。左边勾勾 = 启用自动回复，勾上才会按词自动回。
 *      平时点这条的话，直接填进输入框，自己改完再发（只填不发）。
 *   ② 改内容走「编辑」：点一次整页都变成可改，点「完成」才落库；
 *      点「取消」全不作数；没保存就想走，先问一句要不要放弃。
 *   ③ 自动回复一律走楼中楼（回复该条评论），找不到回复入口就整条放弃、
 *      绝不退化成公开发言（用户 2026-12-11 定）。
 *   ④ 同一个人的冷却按「人」算：15 秒内只回一次，条目之间不独立计时。
 *   ⑤ 刷新、重进、菜单关掉再开都不把旧评论当新评论回（拍基线 + 观察期）。
 *      「同一个问题再用短句答」这套已按用户 2026-12-12 要求整块删掉。
 *
 * 【两级闸门（用户 2026-12-11 定）】
 *   菜单开关 dybFeatures.liveKeywordReply：
 *     关 ⇒ 按钮不出现在页面上，什么都不读、不建基线；
 *     开 ⇒ 按钮出现，但默认是「暂停」橙灯，仍不读评论。
 *   按钮右段「开启」：点了才进入监视，绿灯，状态有记忆。
 *
 * 【存储（只用 chrome.storage.local，绝不 sync）】
 *   dybLiveReply       {v:1, active, items:[{id,text,kws,group,on}], settings}
 *   dybLiveReplySent   本场两张表（指纹 / 同人冷却），下播或换场清空
 *   dybLiveReplyLog    最近 200 条回评日志
 *   dybLiveReplyBlock  黑名单 [{name, auto}]，auto:true = 本账号，不可删
 *
 * 【作用页】只有 channels.weixin.qq.com/platform/live/liveBuild。
 *   评论卡在 wujie 微前端的 shadow 根里，所以控件一律自建 host + Shadow DOM，
 *   挂在评论卡标题行内部（跟卡走，三档布局换成左列也跟着走）。
 */

(function dycWxLiveReply() {
  'use strict';

  /* ==========================================================
   * 一、常量
   * ========================================================== */

  var FLAG = 'liveKeywordReply';
  var PAGE_RE = /^\/platform\/live\/liveBuild/;
  var HOST_ID = 'dyb-lr-trigger';
  var DLG_ID = 'dyb-lr-panel';
  var SK = {
    data: 'dybLiveReply',
    sent: 'dybLiveReplySent',
    log: 'dybLiveReplyLog',
    blk: 'dybLiveReplyBlock'
  };
  var OBSERVE_MS = 15000;      // 点亮之后先看 15 秒，这段时间里出现的评论不回
  var LOG_MAX = 200;
  var REPLY_MAX = 100;         // 中控台「发言」的字数上限，读不到输入框时按这个判

  /* 设置默认值：同人冷却 15 秒（用户 2026-12-11 定稿） */
  var DEFAULT_SETTINGS = {
    personCd: 15,
    gap: 8,          // 两条之间至少隔 8 秒，避免连着刷
    perMin: 3,       // 每分钟最多 3 条
    perLive: 60,     // 单场上限（本场不设单人上限，这里只兜全局）
    delay: 1500      // 发出前留 1.5 秒，期间点暂停可以直接取消
  };

  /* 首次打开时的示例内容：直接能用，也让人看懂「关键词留空=常用语」 */
  var SEED = [
    {
      id: 's1', kws: ['掉毛', '起球', '掉不掉'],
      text: '精梳棉 220g，正常洗不起球，放心拍～', group: '面料', on: true
    },
    {
      id: 's2', kws: ['机洗', '能洗吗'],
      text: '可以机洗，套洗衣袋、冷水羊毛档就行～', group: '洗涤', on: true
    },
    {
      id: 's3', kws: ['发货', '什么时候发'],
      text: '现货 48 小时内发出，拍下后订单里能看到物流～', group: '发货', on: true
    },
    {
      id: 's4', kws: ['价格', '多少钱'],
      text: '这款今天直播间到手 129，点 1 号链接就能拍～', group: '价格', on: false
    },
    {
      id: 's5', kws: [],
      text: '欢迎新来的姐妹，1 号链接就是刚讲的那款，点头像进主页看细节～',
      group: '常用语', on: true
    },
    {
      id: 's6', kws: [],
      text: '尺码拿不准的把身高体重发我，我按你平时穿的码给你选～',
      group: '常用语', on: true
    }
  ];

  /* ==========================================================
   * 二、运行时状态
   * ========================================================== */

  var state = {
    flags: null,
    on: false,                 // 菜单开关（是否装载）
    active: false,             // 按钮右段（是否在跑）
    data: null,                // dybLiveReply
    sent: null,                // dybLiveReplySent
    logs: [],
    blocks: [],
    card: null,                // 评论卡外壳
    cardRoot: null,            // 评论卡所在的 root（可能是 ShadowRoot）
    headEl: null,              // 评论卡标题行
    listEl: null,              // 评论列表容器
    inputEl: null,             // 底部输入框
    triggerHost: null,
    panelHost: null,
    panelOpen: false,
    panelTab: 'lib',
    filter: 'all',
    editMode: false,           // 整页编辑态：改动先落 draft，点「完成」才存
    draft: null,               // 编辑时的草稿副本（点「取消」整份丢掉）
    snap: '',                  // 进编辑态那一刻的快照，用来判「改没改过」
    focusKw: null,             // 下一拍把光标还给哪一条的关键词输入框
    focusText: null,           // 下一拍把光标还给哪一条的回话框
    watching: false,
    observer: null,
    mountTimer: 0,
    scanTimer: 0,
    baselineAt: 0,
    wasOn: null,
    lastNote: ''
  };

  /* ==========================================================
   * 三、小工具
   * ========================================================== */

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function now() { return Date.now(); }

  function txt(el) {
    if (!el) return '';
    return String(el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function rectOf(el) {
    try { return el.getBoundingClientRect(); } catch (e) { return null; }
  }

  function note(detail, result) {
    var k = detail + '|' + (result || '');
    if (k === state.lastNote) return;      // 同一条不重复刷屏
    state.lastNote = k;
    try {
      if (window.__dycDiag && window.__dycDiag.note) {
        window.__dycDiag.note('回评助手', detail, result || '');
      }
    } catch (e) { /* 记轨迹失败不影响主流程 */ }
  }

  function say(text) {
    try {
      if (typeof window.toast === 'function') {
        window.toast(text, 'success', { source: '回评助手', keepHistory: false });
      }
    } catch (e) { /* 没有提示层就静默 */ }
  }

  function uid() {
    return 'r' + now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /** 去掉空白与常见标点，用来比对「同一个问题」 */
  function normQ(s) {
    return String(s || '').replace(/[\s,，.。!！?？~～、:：;；"'“”‘’()（）]/g, '').toLowerCase();
  }

  /** 字符串哈希，给指纹用（不需要加密，只要够散） */
  function hash(s) {
    var h = 5381, i = 0;
    s = String(s || '');
    for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  /* ==========================================================
   * 四、存储
   * ========================================================== */

  function storageGet(keys) {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.get(keys, function (r) { resolve(r || {}); });
      } catch (e) { resolve({}); }
    });
  }

  function storageSet(obj) {
    return new Promise(function (resolve) {
      try { chrome.storage.local.set(obj, function () { resolve(); }); }
      catch (e) { resolve(); }
    });
  }

  function cloneSeed() {
    return SEED.map(function (it) {
      return {
        id: it.id, kws: it.kws.slice(), text: it.text,
        group: it.group, on: it.on
      };
    });
  }

  /** 读三份存储；没有内容库时用示例初始化 */
  function loadAll() {
    return storageGet([SK.data, SK.sent, SK.log, SK.blk]).then(function (r) {
      var data = r[SK.data];
      if (!data || !data.v) {
        data = { v: 1, active: false, items: cloneSeed(), settings: {} };
      }
      data.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
      if (!Array.isArray(data.items)) data.items = cloneSeed();

      var sent = r[SK.sent] || {};
      if (!sent.fp) sent.fp = {};
      if (!sent.cd) sent.cd = {};
      if (!sent.recent) sent.recent = [];
      if (!sent.startedAt) sent.startedAt = now();

      state.data = data;
      state.active = !!data.active;
      state.sent = sent;
      state.logs = Array.isArray(r[SK.log]) ? r[SK.log] : [];
      state.blocks = Array.isArray(r[SK.blk]) ? r[SK.blk] : [];

      /* 本账号默认进黑名单：认不出账号名时先留空，由面板里手动加 */
      if (!state.blocks.length) {
        state.blocks = [{ name: '本账号（自动识别）', auto: true }];
      }
      return { data: data, sent: sent, logs: state.logs, blocks: state.blocks };
    });
  }

  function saveData() {
    var o = {};
    o[SK.data] = state.data;
    return storageSet(o);
  }

  function saveSent() {
    var o = {};
    o[SK.sent] = state.sent;
    return storageSet(o);
  }

  function saveLogs() {
    var o = {};
    o[SK.log] = state.logs.slice(0, LOG_MAX);
    return storageSet(o);
  }

  function saveBlocks() {
    var o = {};
    o[SK.blk] = state.blocks;
    return storageSet(o);
  }

  /* ==========================================================
   * 五、页面探测（评论卡 / 标题行 / 列表 / 输入框 / 发送）
   *
   * 判据一律用**文本 + 几何**，不用平台类名：类名一周一改，
   * 而标题「评论 / 敏感词」、输入框占位「助手发言」、按钮「发送」
   * 这几个字是产品语义，改的时候会一起改，能立刻发现。
   * ========================================================== */

  /** 收集主文档 + 所有 shadow 根（wujie 微前端把三列放在影子树里） */
  function allRoots() {
    var out = [document];
    var queue = [document];
    var budget = 20000;
    while (queue.length > 0 && budget > 0) {
      var root = queue.shift();
      var els;
      try { els = root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length && budget > 0; i++) {
        budget--;
        var el = els[i];
        if (el.id && el.id.indexOf('dyb-') === 0) continue;   // 自己注入的节点不算
        if (el.shadowRoot) {
          out.push(el.shadowRoot);
          queue.push(el.shadowRoot);
        }
      }
    }
    return out;
  }

  /** 文本节点「敏感词」→ 向上爬到一张宽 240~620、高 > 180 的卡片 */
  function findCard() {
    var roots = allRoots();
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      var walker;
      try { walker = root.createTreeWalker(root, NodeFilter.SHOW_TEXT, null); } catch (e) { continue; }
      var n;
      while ((n = walker.nextNode())) {
        if (txt(n.parentElement) !== '敏感词') continue;
        var el = n.parentElement;
        for (var hop = 0; hop < 10 && el; hop++) {
          var r = rectOf(el);
          if (r && r.width >= 240 && r.width <= 700 && r.height > 180) {
            return { card: el, root: root };
          }
          el = el.parentElement;
        }
      }
    }
    return null;
  }

  /** 标题行：卡片里同时含「评论」「敏感词」的最小祖先，且高度 < 64 */
  function findHead(card) {
    var tabs = [];
    var walker;
    try { walker = card.ownerDocument.createTreeWalker(card, NodeFilter.SHOW_TEXT, null); } catch (e) { return null; }
    var n;
    while ((n = walker.nextNode())) {
      var t = txt(n.parentElement);
      if (t === '评论' || t === '敏感词') tabs.push(n.parentElement);
    }
    if (tabs.length < 2) return null;
    var a = tabs[0], b = tabs[1];
    var common = a;
    var found = null;
    while (common && common !== card) {
      if (common.contains(b)) { found = common; break; }
      common = common.parentElement;
    }
    if (!found) return null;
    /* 往上收，直到再上一层高度就超过 64 —— 这一层就是标题行 */
    var el = found;
    for (var hop = 0; hop < 5 && el && el !== card; hop++) {
      var r = rectOf(el);
      if (!r || r.height > 64) break;
      found = el;
      el = el.parentElement;
    }
    return found;
  }

  /** 列表容器：卡片里那些「高 24~120、宽 > 200」的兄弟行，取它们的共同父节点 */
  function findList(card, head) {
    var best = null, bestCount = 0;
    var all;
    try { all = card.querySelectorAll('div,ul,section'); } catch (e) { return null; }
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (head && (el === head || el.contains(head))) continue;
      if (el.querySelector('textarea,[contenteditable="true"]')) continue;
      var kids = el.children || [];
      var rows = 0;
      for (var j = 0; j < kids.length; j++) {
        var kr = rectOf(kids[j]);
        if (!kr) continue;
        if (kr.width > 200 && kr.height >= 18 && kr.height <= 140) rows++;
      }
      if (rows >= 2 && rows > bestCount) { best = el; bestCount = rows; }
    }
    return best;
  }

  function findInput(card) {
    var el = null;
    try {
      el = card.querySelector('textarea,[contenteditable="true"]') ||
        card.querySelector('input[placeholder*="发言"],input[placeholder*="回复"]');
    } catch (e) { el = null; }
    return el;
  }

  function findSend(card) {
    var all;
    try { all = card.querySelectorAll('button,div,span,a'); } catch (e) { return null; }
    for (var i = 0; i < all.length; i++) {
      if (txt(all[i]) !== '发送') continue;
      if (all[i].children && all[i].children.length > 1) continue;
      return all[i];
    }
    return null;
  }

  var probe = { card: null, root: null, head: null, list: null, input: null };

  function probeCard() {
    var hit = findCard();
    if (!hit) {
      probe = { card: null, root: null, head: null, list: null, input: null };
      return false;
    }
    if (hit.card !== probe.card) {
      probe.card = hit.card;
      probe.root = hit.root;
      probe.head = findHead(hit.card);
      probe.list = findList(hit.card, probe.head);
    }
    probe.input = findInput(probe.card) || probe.input;
    state.card = probe.card;
    state.cardRoot = probe.root;
    state.headEl = probe.head;
    state.listEl = probe.list;
    state.inputEl = probe.input;
    return true;
  }

  /** 卡片里所有「像一条评论」的行 */
  function rows() {
    if (!state.listEl) return [];
    var out = [];
    var kids = state.listEl.children || [];
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      var r = rectOf(el);
      if (!r || r.height < 16) continue;
      if (!txt(el)) continue;
      out.push(el);
    }
    return out;
  }

  /** 解析一条评论：昵称 / 内容 / 头像地址 */
  function parseRow(row) {
    var lines = String(row.innerText || '').split(/\n+/).map(function (s) { return s.trim(); })
      .filter(function (s) { return !!s; });
    var nick = '', text = '';
    if (lines.length >= 2) {
      nick = lines[0].replace(/[:：]\s*$/, '');
      text = lines.slice(1).join(' ');
    } else if (lines.length === 1) {
      var one = lines[0];
      var m = /^(.{1,20}?)[：:]\s*(.+)$/.exec(one);
      if (m) { nick = m[1]; text = m[2]; }
      else { nick = ''; text = one; }
    }
    /* 昵称里常带「粉丝团」等级等前后缀，去掉纯数字与符号头 */
    nick = nick.replace(/^[0-9\s·]+/, '').slice(0, 20);
    var img = null;
    try { img = row.querySelector('img'); } catch (e) { img = null; }
    var avatar = img ? (img.getAttribute('src') || '') : '';
    return { nick: nick, text: text, avatar: avatar, row: row };
  }

  function personKey(p) {
    if (p.avatar) return 'a:' + hash(p.avatar);
    if (p.nick) return 'n:' + p.nick;
    return 'x:' + hash(txt(p.row));
  }

  function fpOf(p) {
    return hash(p.nick + '|' + p.text);
  }

  /* ==========================================================
   * 六、匹配与闸门
   * ========================================================== */

  function settings() { return state.data.settings || DEFAULT_SETTINGS; }

  function isBlocked(p) {
    var nick = (p.nick || '').trim();
    if (!nick) return false;
    for (var i = 0; i < state.blocks.length; i++) {
      var name = String(state.blocks[i].name || '').replace('（自动识别）', '').trim();
      if (name && name.indexOf('本账号') < 0 && nick.indexOf(name) >= 0) return true;
    }
    return false;
  }

  /** 找出这条评论命中的规则：关键词逐个比对，取列表里第一条命中的 */
  function matchItem(text) {
    var q = normQ(text);
    if (!q) return null;
    var items = state.data.items || [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || it.on === false) continue;
      if (!it.kws || !it.kws.length) continue;    // 空关键词 = 常用语，不自动回
      for (var j = 0; j < it.kws.length; j++) {
        var kw = normQ(it.kws[j]);
        if (kw && q.indexOf(kw) >= 0) {
          return { item: it, kw: it.kws[j] };
        }
      }
    }
    return null;
  }

  /** 九道闸：返回 { ok:true, text } 或 { ok:false, reason } */
  function gate(p) {
    var s = settings();
    if (isBlocked(p)) return { ok: false, reason: '黑名单' };

    var fp = fpOf(p);
    if (state.sent.fp[fp]) return { ok: false, reason: '已经回过' };

    var hit = matchItem(p.text);
    if (!hit) return { ok: false, reason: '' };      // 没命中关键词：静默，不写日志

    var key = personKey(p);
    var last = state.sent.cd[key] || 0;
    if (now() - last < s.personCd * 1000) {
      var left = Math.ceil((s.personCd * 1000 - (now() - last)) / 1000);
      return { ok: false, reason: '同一个人 ' + left + ' 秒内已经回过一次' };
    }

    /* 全局节流：两条之间 8 秒；每分钟 3 条；单场 60 条 */
    var recent = (state.sent.recent || []).filter(function (t) { return now() - t < 60000; });
    if (recent.length >= s.perMin) return { ok: false, reason: '每分钟最多 ' + s.perMin + ' 条' };
    var lastAt = state.sent.recent && state.sent.recent.length
      ? state.sent.recent[state.sent.recent.length - 1] : 0;
    if (lastAt && now() - lastAt < s.gap * 1000) {
      return { ok: false, reason: '两条之间至少隔 ' + s.gap + ' 秒' };
    }
    if ((state.sent.count || 0) >= s.perLive) {
      return { ok: false, reason: '本场已经回了 ' + s.perLive + ' 条' };
    }

    var text = hit.item.text || '';
    if (!text) return { ok: false, reason: '这条规则没有回复内容' };
    if (text.length > REPLY_MAX) {
      return { ok: false, reason: '回复超过 ' + REPLY_MAX + ' 字，平台发不出去' };
    }

    return { ok: true, text: text, item: hit.item, kw: hit.kw, fp: fp, key: key };
  }

  /* ==========================================================
   * 七、执行：楼中楼回复
   *
   * 顺序：找这条的「回复」入口 → 点开 → 确认进入回复态 →
   *   写文字 → 点「发送」→ 确认已发出。
   * 任何一步不成立就**整条放弃**，绝不把文字丢进公开发言框。
   * ========================================================== */

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  /** 这条评论自己的「回复」入口（文本恰为「回复」，或 title/aria-label 提到回复） */
  function findOpener(row) {
    var all;
    try { all = row.querySelectorAll('*'); } catch (e) { return null; }
    var i;
    for (i = 0; i < all.length; i++) {
      if (txt(all[i]) === '回复') return all[i];
    }
    for (i = 0; i < all.length; i++) {
      var t = String(all[i].getAttribute && (all[i].getAttribute('title') || all[i].getAttribute('aria-label')) || '');
      if (t && t.indexOf('回复') >= 0) return all[i];
    }
    return null;
  }

  /** 输入框此刻是不是「正在回复某一条」（回复态） */
  function inReplyMode(p) {
    var el = state.inputEl || (state.card && findInput(state.card));
    if (!el) return false;
    var ph = String(el.getAttribute('placeholder') || '');
    if (ph.indexOf('回复') >= 0) return true;
    var val = String(el.value || el.textContent || '');
    if (val.indexOf('@') >= 0) return true;
    if (p && p.nick && val.indexOf(p.nick) >= 0) return true;
    return false;
  }

  function setInputText(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var proto = Object.getPrototypeOf(el);
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, text);
      else el.value = text;
    } else {
      el.textContent = text;
    }
    try {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) { /* 老浏览器只改值 */ }
  }

  function clearInput(el) {
    try { setInputText(el, ''); } catch (e) { /* ignore */ }
  }

  function replyTo(p, g) {
    return sleep(settings().delay).then(function () {
      if (!state.active) return { ok: false, reason: '已暂停，取消发送' };

      var opener = findOpener(p.row);
      if (!opener) return { ok: false, reason: '这条没找到「回复」入口，整条跳过' };
      try { opener.click(); } catch (e) { return { ok: false, reason: '点回复入口失败' }; }

      return sleep(400).then(function () {
        if (!state.active) return { ok: false, reason: '已暂停，取消发送' };
        var input = findInput(state.card) || state.inputEl;
        if (!input) return { ok: false, reason: '没找到输入框' };
        state.inputEl = input;
        if (!inReplyMode(p)) {
          clearInput(input);
          return { ok: false, reason: '没进入回复状态（怕变成公开发言），整条跳过' };
        }
        setInputText(input, g.text);
        return sleep(220).then(function () {
          if (!state.active) { clearInput(input); return { ok: false, reason: '已暂停，取消发送' }; }
          var send = findSend(state.card);
          if (!send) { clearInput(input); return { ok: false, reason: '没找到「发送」，整条跳过' }; }
          var before = String(input.value || '').trim();
          try { send.click(); } catch (e) { /* 下面用清空判定结果 */ }
          return sleep(500).then(function () {
            var after = String(input.value || '').trim();
            if (before && !after) return { ok: true };
            return { ok: false, reason: '点了发送但输入框没清空，可能没发出去' };
          });
        });
      });
    });
  }

  /* ==========================================================
   * 八、日志
   * ========================================================== */

  function pushLog(o) {
    state.logs.unshift({
      t: now(),
      who: o.who || '',
      kw: o.kw || '',
      text: o.text || '',
      kind: o.kind || 'ok',      // ok / skip / block（旧的 short 只留在历史日志里）
      reason: o.reason || ''
    });
    if (state.logs.length > LOG_MAX) state.logs.length = LOG_MAX;
    saveLogs();
    if (state.panelOpen) renderPane();
  }

  /* ==========================================================
   * 九、引擎：拍基线 → 观察期 → 逐条判定
   * ========================================================== */

  function stopScan() {
    if (state.observer) {
      try { state.observer.disconnect(); } catch (e) { /* ignore */ }
      state.observer = null;
    }
    if (state.scanTimer) { clearTimeout(state.scanTimer); state.scanTimer = 0; }
    state.watching = false;
  }

  function startScan() {
    stopScan();
    if (!state.active) return;
    if (!probeCard() || !state.listEl) {
      note('已点亮，但还没认出评论区', 'restore');
      return;
    }
    state.baselineAt = now();
    state.watching = true;

    /* 拍基线：此刻已经在屏幕上的评论一律记成「已处理」，
     * 这样刷新、重进、刚点开启时都不会把旧评论再回一遍。 */
    rows().forEach(function (row) {
      var p = parseRow(row);
      if (p.text) state.sent.fp[fpOf(p)] = 1;
    });
    saveSent();

    state.observer = new MutationObserver(function () {
      if (state.scanTimer) clearTimeout(state.scanTimer);
      state.scanTimer = setTimeout(scan, 400);
    });
    try {
      state.observer.observe(state.listEl, { childList: true, subtree: true, characterData: true });
    } catch (e) { /* 容器不支持观察就只靠轮询 */ }

    note('监视中（已拍基线 ' + rows().length + ' 条，观察 15 秒）', 'ok');
  }

  function scan() {
    state.scanTimer = 0;
    if (!state.active || !state.watching) return;
    if (!probeCard() || !state.listEl) return;

    var list = rows();
    for (var i = 0; i < list.length; i++) {
      var row = list[i];
      var p = parseRow(row);
      if (!p.text) continue;
      var fp = fpOf(p);
      if (state.sent.fp[fp]) continue;

      /* 观察期内出现的新评论：只记账，不回 —— 刚点开启那一刻进来的多半是历史 */
      if (now() - state.baselineAt < OBSERVE_MS) {
        state.sent.fp[fp] = 1;
        continue;
      }

      var g = gate(p);
      if (!g.ok) {
        state.sent.fp[fp] = 1;
        if (g.reason) {
          pushLog({
            who: p.nick, kw: '', text: p.text, kind: 'skip', reason: g.reason
          });
        }
        continue;
      }

      /* 记账放在发送前：同一条消息永远只尝试一次，避免失败后反复重试刷屏 */
      state.sent.fp[fp] = 1;
      state.sent.cd[g.key] = now();
      state.sent.recent = (state.sent.recent || []).concat([now()]).slice(-50);
      state.sent.count = (state.sent.count || 0) + 1;
      saveSent();

      (function (payload, guess) {
        replyTo(payload, guess).then(function (res) {
          if (res.ok) {
            pushLog({
              who: payload.nick, kw: guess.kw, text: guess.text, kind: 'ok'
            });
          } else {
            pushLog({
              who: payload.nick, kw: guess.kw, text: guess.text,
              kind: 'skip', reason: res.reason
            });
          }
        });
      })(p, g);
      return;   // 一次只处理一条，剩下的等下一拍（防止瞬间连发）
    }
  }

  /* ==========================================================
   * 十、触发器（评论卡标题行里的胶囊，方案 A 定稿）
   * ========================================================== */

  var TRIGGER_CSS = [
    ':host{all:initial}',
    '.pill{display:inline-flex;align-items:center;height:26px;box-sizing:border-box;',
    'border:1px solid #e3e7ed;border-radius:13px;background:#fff;overflow:hidden;',
    'font:12px/1 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;',
    'user-select:none;box-shadow:0 1px 2px rgba(20,25,35,.05)}',
    '.exp{display:inline-flex;align-items:center;gap:6px;padding:0 9px;cursor:pointer;color:#4f5765}',
    '.exp:hover{background:#f7f8fa}',
    '.led{width:6px;height:6px;border-radius:50%;background:#f0910a;',
    'box-shadow:0 0 0 2.5px rgba(240,145,10,.16);flex:0 0 auto}',
    '.nm{font-weight:600;letter-spacing:.2px;white-space:nowrap}',
    '.tgl{border:0;border-left:1px solid #eceff3;background:transparent;',
    'font:600 12px/1 inherit;color:#c0770f;padding:0 10px;height:100%;cursor:pointer;',
    'letter-spacing:.2px;white-space:nowrap}',
    '.tgl:hover{background:#fdf9f3}',
    '.on .led{background:#07c160;box-shadow:0 0 0 2.5px rgba(7,193,96,.16)}',
    '.on .tgl{color:#07954a}',
    '.on .tgl:hover{background:#f4fbf7}'
  ].join('');

  function buildTrigger() {
    if (!state.on) return;
    if (state.triggerHost && state.triggerHost.isConnected) {
      syncTrigger();
      return;
    }
    if (!probeCard() || !state.headEl) return;

    var host = document.createElement('div');
    host.id = HOST_ID;
    /* 铁律 15：注入控件尺寸固定 px、不随页面缩放；Shadow DOM 隔离平台样式 */
    host.style.cssText = 'display:inline-flex;margin-left:8px;vertical-align:middle;';
    var shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = [
      '<style>', TRIGGER_CSS, '</style>',
      '<div class="pill">',
      '  <span class="exp" data-act="panel"><i class="led"></i><span class="nm">回评助手</span></span>',
      '  <button class="tgl" data-act="toggle">开启</button>',
      '</div>'
    ].join('');

    shadow.addEventListener('click', function (e) {
      var t = e.target;
      var act = t && t.getAttribute ? t.getAttribute('data-act') : null;
      if (!act) {
        var up = t && t.closest ? t.closest('[data-act]') : null;
        act = up ? up.getAttribute('data-act') : null;
      }
      if (act === 'panel') togglePanel();
      if (act === 'toggle') toggleActive();
    });

    try {
      state.headEl.appendChild(host);
    } catch (e) { return; }

    state.triggerHost = host;
    syncTrigger();
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) {
      try { dycOverlayGuard.bind(host); } catch (e) { /* ignore */ }
    }
    note('按钮已挂到评论卡标题行', 'ok');
  }

  function removeTrigger() {
    if (state.triggerHost && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) {
      try { dycOverlayGuard.unbind(state.triggerHost); } catch (e) { /* ignore */ }
    }
    try {
      if (state.triggerHost && state.triggerHost.parentNode) {
        state.triggerHost.parentNode.removeChild(state.triggerHost);
      }
    } catch (e) { /* ignore */ }
    state.triggerHost = null;
  }

  function syncTrigger() {
    var host = state.triggerHost;
    if (!host || !host.shadowRoot) return;
    var pill = host.shadowRoot.querySelector('.pill');
    var tgl = host.shadowRoot.querySelector('.tgl');
    if (!pill || !tgl) return;
    pill.classList.toggle('on', !!state.active);
    tgl.textContent = state.active ? '暂停' : '开启';
    tgl.setAttribute('title', state.active ? '点一下暂停自动回复' : '点一下开始自动回复');
  }

  function toggleActive() {
    state.active = !state.active;
    state.data.active = state.active;
    saveData();
    syncTrigger();
    if (state.active) {
      if (!probeCard() || !state.listEl) {
        say('已开启，但还没认出评论区，先等页面加载完');
      } else {
        startScan();
        say('已开启：先看 15 秒，之后按规则自动回复');
      }
    } else {
      stopScan();
      say('已暂停：不再读评论，也不会自动回复');
    }
    if (state.panelOpen) renderPane();
  }

  /* ==========================================================
   * 十一、面板
   * ========================================================== */

  var PANEL_CSS = [
    ':host{all:initial}',
    '.dlg{width:420px;display:flex;flex-direction:column;box-sizing:border-box;',
    'background:#fff;border:1px solid #e3e6eb;border-radius:14px;overflow:hidden;',
    'box-shadow:0 18px 48px rgba(20,25,35,.18),0 2px 8px rgba(20,25,35,.08);',
    'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;color:#1f2329}',
    '.hd{display:flex;align-items:center;gap:8px;padding:12px 14px 10px;border-bottom:1px solid #eef0f3}',
    '.hd h3{font-size:13.5px;font-weight:700;margin:0;letter-spacing:.2px}',
    '.st{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:10px;',
    'font-size:11px;font-weight:700;background:#fff8ec;color:#b46a00;border:1px solid #f3e2c4}',
    '.st i{width:6px;height:6px;border-radius:50%;background:currentColor;display:block}',
    '.st.run{background:#f1fbf5;color:#12894f;border-color:#d3ebdd}',
    '.grow{flex:1}',
    '.ico{width:26px;height:26px;border-radius:7px;border:0;background:transparent;',
    'display:grid;place-items:center;color:#98a0ab;cursor:pointer;font-size:13px}',
    '.ico:hover{background:#f4f6f8;color:#4b5563}',
    '.tabs{display:flex;gap:2px;padding:8px 10px 0}',
    '.tabs button{border:0;background:transparent;font:600 12px/1 inherit;color:#7b8290;',
    'padding:8px 10px;border-radius:7px 7px 0 0;cursor:pointer;position:relative}',
    '.tabs button.on{color:#1f2329;background:#f7f8fa}',
    '.tabs button.on::after{content:"";position:absolute;left:10px;right:10px;bottom:0;height:2px;',
    'background:#e8442e;border-radius:2px}',
    '.bd{flex:1;min-height:0;overflow:auto;padding:10px 12px 12px}',
    '.hint{font-size:11px;line-height:1.7;color:#8b929e;margin:0 0 10px}',
    '.filters{display:flex;gap:6px;margin-bottom:10px}',
    '.filters button{border:1px solid #e6e8ec;background:#fff;font:600 11px/1 inherit;color:#7b8290;',
    'padding:5px 9px;border-radius:999px;cursor:pointer}',
    '.filters button.on{border-color:#f3cdc5;background:#fff6f4;color:#e8442e}',
    '.item{border:1px solid #e6e8ec;border-radius:10px;padding:9px 8px 9px 9px;display:flex;gap:8px;align-items:flex-start}',
    '.item+.item{margin-top:8px}',
    '.item.off{background:#fafbfc;border-style:dashed}',
    '.item.off .kw,.item.off .long{opacity:.5}',
    '.item.edit{border-color:#f3cdc5;background:#fffdfc}',
    '.pick{flex:0 0 auto;display:flex;align-items:center;padding-top:4px;cursor:pointer}',
    '.pick input{width:15px;height:15px;margin:0;accent-color:#e8442e;cursor:pointer}',
    '.pick input:disabled{cursor:not-allowed;opacity:.4}',
    '.mid{flex:1;min-width:0}',
    '.kw{display:flex;gap:5px;flex-wrap:wrap;align-items:center;margin-bottom:5px}',
    '.kw span{display:inline-flex;align-items:center;font-size:10.5px;padding:1px 2px 1px 7px;border-radius:5px;',
    'border:1px solid #e6e8ec;background:#fbfcfd;color:#4b5563}',
    '.kw span.first{border-color:#f3cdc5;background:#fff6f4;color:#b8412d;font-weight:600}',
    '.kw span.quick{border-color:#dbe4f0;background:#f5f8fc;color:#4a6b93;padding:1px 7px}',
    '.kw .kx{border:0;background:transparent;color:#c0a49d;font:600 12px/1 inherit;padding:0 3px 0 2px;cursor:pointer}',
    '.kw .kx:hover{color:#e8442e}',
    '.kw .kwadd{flex:1 1 88px;min-width:88px;border:0;background:transparent;font:11px/1.4 inherit;color:#1f2329;padding:2px 2px}',
    '.kw .kwadd:focus{outline:none}',
    '.kw .kwadd::placeholder{color:#b9c0ca}',
    '.long{font-size:12px;line-height:1.6;color:#1f2329;word-break:break-all;cursor:pointer;',
    'border-radius:6px;padding:2px 5px;margin-left:-5px}',
    '.long:hover{background:#f6f7f9}',
    '.ed{width:100%;box-sizing:border-box;border:1px solid #e6e8ec;border-radius:7px;background:#fff;',
    'padding:6px 7px;font:12px/1.6 inherit;color:#1f2329;resize:vertical;min-height:52px}',
    '.ed:focus{outline:none;border-color:#c9d0d9;box-shadow:0 0 0 3px rgba(232,68,46,.10)}',
    '.acts{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:3px}',
    '.acts button{border:0;background:transparent;font:600 11px/1 inherit;color:#8b929e;',
    'padding:4px 6px;border-radius:6px;cursor:pointer}',
    '.acts button:hover{background:#f4f6f8;color:#e8442e}',
    '.lrow{display:flex;gap:8px;align-items:flex-start;padding:9px 2px;border-bottom:1px dashed #eef0f3;font-size:12px}',
    '.lrow:last-child{border-bottom:0}',
    '.lrow .t{flex:0 0 42px;color:#a8aeb8;font-variant-numeric:tabular-nums;font-size:11.5px}',
    '.lrow .n{flex:0 0 52px;font-weight:600;color:#1f2329;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.lrow .d{flex:1;color:#5b6472;line-height:1.55;word-break:break-all}',
    '.bdg{flex:0 0 auto;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:5px;border:1px solid #e6e8ec;color:#7b8290;background:#fafbfc}',
    '.bdg.ok{color:#12894f;border-color:#d3ebdd;background:#f4fbf7}',
    '.bdg.short{color:#b46a00;border-color:#f3e2c4;background:#fffaf1}',
    '.bdg.skip{color:#8b929e}',
    '.blr{display:flex;align-items:center;gap:9px;padding:9px 2px;border-bottom:1px dashed #eef0f3;font-size:12.5px}',
    '.blr .nm{font-weight:600}',
    '.blr .tag{font-size:10.5px;color:#7b8290;border:1px solid #e6e8ec;border-radius:5px;padding:1px 6px}',
    '.blr .del{margin-left:auto;color:#a8aeb8;cursor:pointer;border:0;background:transparent;font-size:12px}',
    '.note{margin-top:10px;font-size:11px;line-height:1.7;color:#8b929e;background:#fafbfc;',
    'border:1px dashed #e6e8ec;border-radius:8px;padding:8px 10px}',
    '.ft{display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid #eef0f3}',
    '.ftg{display:flex;align-items:center;gap:8px;flex:1;min-width:0}',
    '.ftg .grow{flex:1}',
    '.ftg .edtip{font-size:10.5px;color:#b9c0ca}',
    '.btn{border:1px solid #e6e8ec;background:#fff;font:600 11.5px/1 inherit;color:#4b5563;',
    'padding:8px 11px;border-radius:8px;cursor:pointer}',
    '.btn:hover{border-color:#c9d0d9;background:#fbfcfd}',
    '.btn.pri{background:#e8442e;border-color:#e8442e;color:#fff}',
    '.btn.pri:hover{background:#d93b26;border-color:#d93b26}',
    '.empty{font-size:12px;color:#a8aeb8;text-align:center;padding:22px 0}',
    '.form{border:1px solid #e6e8ec;border-radius:10px;padding:10px;margin-bottom:10px;background:#fcfdfe}',
    '.form label{display:block;font-size:11px;color:#7b8290;margin:0 0 4px}',
    '.form input,.form textarea{width:100%;box-sizing:border-box;border:1px solid #e6e8ec;border-radius:7px;',
    'padding:7px 8px;font:12px/1.5 inherit;color:#1f2329;background:#fff;margin-bottom:8px;resize:vertical}',
    '.form .kwbox{display:flex;flex-wrap:wrap;gap:4px;align-items:center;border:1px solid #e6e8ec;',
    'border-radius:7px;background:#fff;padding:5px 6px;margin-bottom:8px;min-height:33px}',
    '.form .kwbox:focus-within{border-color:#c9d0d9;box-shadow:0 0 0 3px rgba(232,68,46,.10)}',
    '.form .kwbox input{flex:1 1 76px;width:auto;min-width:76px;margin:0;padding:2px 3px;border:0;',
    'background:transparent;box-shadow:none}',
    '.form .kwbox input:focus{outline:none;border:0;box-shadow:none}',
    '.kwbox .kchip{display:inline-flex;align-items:center;gap:2px;font-size:11px;font-weight:600;',
    'padding:2px 3px 2px 7px;border-radius:5px;border:1px solid #f3cdc5;background:#fff6f4;color:#b8412d}',
    '.kwbox .kx{border:0;background:transparent;color:#c98b7f;font:600 12px/1 inherit;padding:0 3px 0 2px;cursor:pointer}',
    '.kwbox .kx:hover{color:#e8442e}',
    '.form input:focus,.form textarea:focus{outline:none;border-color:#c9d0d9;box-shadow:0 0 0 3px rgba(232,68,46,.10)}',
    '.form .row2{display:flex;gap:8px}',
    '.form .row2>*{flex:1}',
    '.pop{position:absolute;right:12px;top:46px;width:250px;background:#fff;border:1px solid #e3e6eb;',
    'border-radius:10px;box-shadow:0 12px 32px rgba(20,25,35,.16);padding:12px;z-index:5}',
    '.pop h4{font-size:12px;font-weight:700;margin:0 0 10px}',
    '.field{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:9px;',
    'font-size:11.5px;color:#4b5563}',
    '.field input{width:64px;height:28px;border:1px solid #e6e8ec;border-radius:6px;text-align:center;',
    'font:600 12px inherit;color:#1f2329}',
    '.pop .tip{font-size:10.5px;color:#a8aeb8;line-height:1.6;margin:0}'
  ].join('');

  function fmtTime(ts) {
    var d = new Date(ts);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* 两个属性各管各的，不是二选一（用户 2026-12-12 定）：
     kws 有词 = 会按关键词自动回；q 不为 false = 能点一下填进输入框。
     一条内容可以两个都占，也可以只占一个。 */
  function isAuto(it) {
    return !!(it.kws && it.kws.length) && it.on !== false;
  }

  function renderPane() {
    if (!state.panelHost || !state.panelHost.shadowRoot) return;
    var sroot = state.panelHost.shadowRoot;
    var dlg = sroot.querySelector('.dlg');
    if (!dlg) return;

    var st = sroot.querySelector('.st');
    if (st) {
      st.className = 'st' + (state.active ? ' run' : '');
      st.innerHTML = '<i></i>' + (state.active ? '运行中' : '已暂停');
    }

    var body = sroot.querySelector('.bd');
    if (!body) return;
    body.innerHTML = '';

    if (state.panelTab === 'lib') body.appendChild(buildLibPane());
    else if (state.panelTab === 'log') body.appendChild(buildLogPane());
    else body.appendChild(buildBlockPane());

    /* 底栏的「编辑 / 新增 / 导入 / 导出」只属于第一页，别的页签收起来；
       编辑态换成「完成 / 取消」，同一个位置不堆两套按钮 */
    var ft = sroot.querySelector('.ft');
    if (ft) ft.style.display = state.panelTab === 'lib' ? '' : 'none';
    var gN = sroot.querySelector('.ftg.normal');
    var gE = sroot.querySelector('.ftg.editing');
    if (gN) gN.style.display = state.editMode ? 'none' : '';
    if (gE) gE.style.display = state.editMode ? '' : 'none';

    /* 设置浮层按需渲染（点 ⚙ 出现，点别处消失） */
    var pop = sroot.querySelector('.pop');
    if (pop) pop.remove();
    if (state.panelTab === 'lib' && state.showSettings) body.parentNode.appendChild(buildSettings());
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function buildLibPane() {
    var wrap = document.createDocumentFragment();
    var editing = !!state.editMode;
    var list = editing ? (state.draft || []) : (state.data.items || []);

    wrap.appendChild(el('p', 'hint', editing
      ? '编辑状态：关键词空格隔开、回车收下；改完点「完成」才存，点「取消」这些改动全不作数。'
      : '左边打勾才算启用自动回（同一个人 15 秒内只回一次）；点那句话就填进输入框，发不发你自己点。'));

    var filters = el('div', 'filters');
    [['all', '全部'], ['auto', '会自动回的'], ['off', '已停用']].forEach(function (f) {
      var b = el('button', state.filter === f[0] ? 'on' : '', f[1]);
      b.onclick = function () { state.filter = f[0]; renderPane(); };
      filters.appendChild(b);
    });
    wrap.appendChild(filters);

    var items = list.filter(function (it) {
      if (state.filter === 'auto') return isAuto(it);
      if (state.filter === 'off') return it.on === false;
      return true;
    });

    if (!items.length) {
      wrap.appendChild(el('div', 'empty', editing
        ? '这一页现在是空的，点下面「＋ 新增一条」写一条'
        : '还没有内容，点下面「＋ 新增一条」写一条'));
      return wrap;
    }

    var focusEl = null;

    items.forEach(function (it) {
      var row = el('div', 'item' + (it.on === false ? ' off' : '') + (editing ? ' edit' : ''));
      var kws = it.kws || [];

      /* 左：勾勾 = 启用自动回复（用户 2026-12-12 定）。没有关键词就没得自动回，勾灰着。 */
      var pick = el('label', 'pick');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = it.on !== false;
      pick.appendChild(box);
      if (!kws.length) {
        box.checked = false;
        box.disabled = true;
        pick.setAttribute('title', '先填关键词，才谈得上自动回');
      } else {
        pick.setAttribute('title', it.on === false ? '点一下启用自动回复' : '已启用自动回复，点一下停用');
        box.onchange = function () {
          it.on = !!box.checked;
          if (!editing) saveData();      // 编辑态先动草稿，点「完成」才落库
          renderPane();
        };
      }
      row.appendChild(pick);

      /* 中：关键词一排（编辑态每个带叉、末尾带输入框）+ 一段回话 */
      var mid = el('div', 'mid');
      var kw = el('div', 'kw');
      if (!kws.length && !editing) kw.appendChild(el('span', 'quick', '还没填关键词'));
      if (!kws.length && editing) kw.appendChild(el('span', 'quick', '没有关键词，只能点着填'));
      kws.forEach(function (k, i) {
        var chip = el('span', i === 0 ? 'first' : '', k);
        if (editing) {
          var x = el('button', 'kx', '×');
          x.type = 'button';
          x.setAttribute('title', '删掉「' + k + '」');
          x.onclick = function (e) {
            if (e && e.stopPropagation) e.stopPropagation();
            it.kws.splice(i, 1);
            state.focusKw = it.id;
            renderPane();
          };
          chip.appendChild(x);
        }
        kw.appendChild(chip);
      });

      if (editing) {
        var add = document.createElement('input');
        add.type = 'text';
        add.className = 'kwadd';
        add.placeholder = '关键词，空格隔开';
        add.onkeydown = function (e) {
          if (e.isComposing) return;                 // 中文输入法选词的回车不算收词
          if (e.key === ' ' || e.key === 'Enter' || e.key === ',' || e.key === '，') {
            if (!add.value.trim() && e.key !== 'Enter') { e.preventDefault(); return; }
            e.preventDefault();
            String(add.value).split(/[\s,，、/]+/).forEach(function (s) {
              s = s.trim();
              if (!s) return;
              it.kws = it.kws || [];
              if (it.kws.indexOf(s) < 0) it.kws.push(s);
            });
            state.focusKw = it.id;
            renderPane();
          }
        };
        kw.appendChild(add);
        if (state.focusKw === it.id) focusEl = add;
      }
      mid.appendChild(kw);

      if (editing) {
        var ta = document.createElement('textarea');
        ta.className = 'ed';
        ta.rows = 2;
        ta.value = it.text || '';
        ta.placeholder = '自动回的话，也是点一下填进输入框的那段';
        ta.oninput = function () { it.text = ta.value; };
        mid.appendChild(ta);
        if (state.focusText === it.id) focusEl = ta;
      } else {
        var lng = el('div', 'long', it.text || '（这段还是空的，点「编辑」补上）');
        lng.setAttribute('title', '点一下填进输入框，不替你发');
        lng.onclick = function () { prefill(it.text); };
        mid.appendChild(lng);
      }
      row.appendChild(mid);

      /* 右：只有编辑态放一个「删掉」；平时这一列不占位，点整条那句话就是填进输入框 */
      if (editing) {
        var acts = el('div', 'acts');
        var bDel = el('button', '', '删掉');
        bDel.setAttribute('title', '从这一页拿掉；点「取消」还能回来');
        bDel.onclick = function () {
          state.draft = (state.draft || []).filter(function (x) { return x !== it; });
          renderPane();
        };
        acts.appendChild(bDel);
        row.appendChild(acts);
      }

      wrap.appendChild(row);
    });

    if (focusEl) setTimeout(function () { try { focusEl.focus(); } catch (e) { /* ignore */ } }, 0);
    state.focusKw = null;
    state.focusText = null;
    return wrap;
  }

  /* 填进输入框但不发送（用户 2026-12-11 定「只预填不发送」）。
     任何一条都能填 —— 有没有关键词不影响手动发（用户 2026-12-12 定）。 */
  function prefill(text) {
    var input = findInput(state.card) || state.inputEl;
    if (!input) { say('没找到输入框，先在页面上点一下评论框'); return; }
    setInputText(input, text);
    say('已填进输入框，发不发你自己点发送');
  }

  /* ==========================================================
   * 编辑状态（用户 2026-12-12 定）
   *   一个「编辑」总开关，点了整页的条目都能改 —— 不是每行一个编辑按钮。
   *   改动先落在 state.draft 草稿上：点「完成」才写进 chrome.storage.local，
   *   点「取消」这些改动全不作数；没保存就想走，先弹一句问要不要放弃。
   * ========================================================== */

  function enterEdit() {
    state.editMode = true;
    state.draft = JSON.parse(JSON.stringify(state.data.items || []));
    state.snap = JSON.stringify(state.draft);
    try { window.addEventListener('beforeunload', onBeforeUnload, false); } catch (e) { /* ignore */ }
    renderPane();
  }

  /** 有没有真改过（比对草稿和进来时的快照） */
  function editDirty() {
    if (!state.editMode) return false;
    try { return JSON.stringify(state.draft) !== state.snap; } catch (e) { return true; }
  }

  /** 关页面、刷新时兜一道：有没保存的改动就先让浏览器问一句 */
  function onBeforeUnload(e) {
    if (!editDirty()) return;
    e = e || window.event;
    if (e) { e.preventDefault(); e.returnValue = ''; }
    return '';
  }

  function exitEdit(save, quiet) {
    var data = state.draft;
    state.editMode = false;
    state.draft = null;
    state.snap = '';
    try { window.removeEventListener('beforeunload', onBeforeUnload, false); } catch (e) { /* ignore */ }
    if (save) {
      var all = data || [];
      var keep = all.filter(function (it) { return it && (it.text || '').trim(); });
      state.data.items = keep;
      saveData();
      var dropped = all.length - keep.length;
      if (!quiet) say(dropped ? ('已保存；' + dropped + ' 条没写回话的丢掉了') : '已保存');
    } else if (!quiet) {
      say('已取消，刚才的改动没留下');
    }
    renderPane();
  }

  /** 离开这一页之前过一道：正在编辑且改过，就先问「要不要放弃」 */
  function guardEdit() {
    if (!state.editMode) return true;
    if (!editDirty()) { exitEdit(false, true); return true; }
    var ok = window.confirm('刚编辑的自动回复还没保存，离开就全丢了。要放弃这些修改吗？');
    if (ok) exitEdit(false, true);
    return ok;
  }

  /** 新增一条：直接在草稿最上面加一张空卡，光标落在回话那里 */
  function addItem() {
    if (!state.editMode) enterEdit();
    var it = { id: uid(), kws: [], text: '', group: '', on: false };
    state.draft = [it].concat(state.draft || []);
    state.filter = 'all';
    state.focusText = it.id;
    renderPane();
    var bd = state.panelHost && state.panelHost.shadowRoot
      ? state.panelHost.shadowRoot.querySelector('.bd') : null;
    if (bd) bd.scrollTop = 0;
  }
  function buildLogPane() {
    var wrap = document.createDocumentFragment();
    if (!state.logs.length) {
      wrap.appendChild(el('div', 'empty', '还没有记录。点上面「开启」之后，回过谁、跳过谁都会记在这里。'));
      return wrap;
    }
    state.logs.forEach(function (g) {
      var row = el('div', 'lrow');
      row.appendChild(el('div', 't', fmtTime(g.t)));
      row.appendChild(el('div', 'n', g.who || '—'));
      var d = el('div', 'd');
      d.textContent = g.kind === 'skip' ? (g.reason || '跳过') : g.text;
      row.appendChild(d);
      var bdg = el('span', 'bdg ' + (g.kind === 'skip' || g.kind === 'block' ? 'skip' : 'ok'),
        g.kind === 'skip' || g.kind === 'block' ? '跳过' : '已回');
      row.appendChild(bdg);
      wrap.appendChild(row);
    });
    return wrap;
  }

  function buildBlockPane() {
    var wrap = document.createDocumentFragment();
    state.blocks.forEach(function (b) {
      var row = el('div', 'blr');
      row.appendChild(el('span', 'nm', String(b.name || '').replace('（自动识别）', '')));
      if (b.auto) row.appendChild(el('span', 'tag', '本账号'));
      if (!b.auto) {
        var del = el('button', 'del', '移除');
        del.onclick = function () {
          state.blocks = state.blocks.filter(function (x) { return x !== b; });
          saveBlocks();
          renderPane();
        };
        row.appendChild(del);
      }
      wrap.appendChild(row);
    });

    var add = el('button', 'btn', '＋ 加一个人');
    add.style.marginTop = '10px';
    add.onclick = function () {
      var name = window.prompt('要拉黑的名字（就是评论区显示的那个昵称）');
      name = (name || '').trim();
      if (!name) return;
      state.blocks.push({ name: name, auto: false });
      saveBlocks();
      renderPane();
    };
    wrap.appendChild(add);

    var noteEl = el('div', 'note');
    noteEl.textContent = '名单里的人一律不回，评论照常显示，只是不接话。' +
      '同名的号先加进来：水军小号、对家的小号，免得被当成顾客回一遍；' +
      '输入框里那个回评的管理员号（你自己）也在名单里，自动回复就不会回到自己头上。' +
      '只认名字，不做「像不像自己人」的猜测 —— 认不出来就不回。';
    wrap.appendChild(noteEl);
    return wrap;
  }

  function buildSettings() {
    var pop = el('div', 'pop');
    pop.appendChild(el('h4', 'h4', '节奏'));

    var s = settings();
    function field(label, key, unit) {
      var f = el('div', 'field');
      f.appendChild(el('span', '', label));
      var inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.value = s[key];
      inp.onchange = function () {
        var v = parseInt(inp.value, 10);
        if (isNaN(v) || v < 0) v = DEFAULT_SETTINGS[key];
        state.data.settings[key] = v;
        saveData();
      };
      f.appendChild(inp);
      var u = el('span', '', unit || '秒');
      f.appendChild(u);
      pop.appendChild(f);
      return f;
    }
    field('同一个人多久才再回', 'personCd');

    var tip = el('p', 'tip', '15 秒是按「人」算的：他在冷却里再问别的，也先不回，免得像机器人。');
    pop.appendChild(tip);
    return pop;
  }

  function buildPanel() {
    if (!state.on) return;
    if (state.panelHost && state.panelHost.isConnected) { renderPane(); return; }

    var host = document.createElement('div');
    host.id = DLG_ID;
    host.style.cssText = 'position:fixed;z-index:2147483646;display:block;';
    var shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = [
      '<style>', PANEL_CSS, 'body{margin:0}', '</style>',
      '<div class="dlg" style="max-height:560px">',
      '  <div class="hd">',
      '    <h3>回评助手</h3>',
      '    <span class="st"><i></i>已暂停</span>',
      '    <div class="grow"></div>',
      '    <button class="ico" data-act="gear" title="设置">⚙</button>',
      '    <button class="ico" data-act="close" title="收起">✕</button>',
      '  </div>',
      '  <div class="tabs">',
      '    <button data-tab="lib" class="on">自动回复</button>',
      '    <button data-tab="bl">黑名单</button>',
      '    <button data-tab="log">日志</button>',
      '  </div>',
      '  <div class="bd"></div>',
      '  <div class="ft">',
      '    <div class="ftg normal">',
      '      <button class="btn" data-act="edit">编辑</button>',
      '      <button class="btn" data-act="add">＋ 新增一条</button>',
      '      <button class="btn" data-act="import">导入</button>',
      '      <button class="btn" data-act="export">导出</button>',
      '    </div>',
      '    <div class="ftg editing" style="display:none">',
      '      <button class="btn pri" data-act="done">完成</button>',
      '      <button class="btn" data-act="cancel">取消</button>',
      '      <button class="btn" data-act="add">＋ 新增一条</button>',
      '      <div class="grow"></div>',
      '      <span class="edtip">点「完成」才存下来</span>',
      '    </div>',
      '    <input type="file" accept=".txt,text/plain" style="display:none">',
      '  </div>',
      '</div>'
    ].join('');

    shadow.addEventListener('click', function (e) {
      var t = e.target;
      var act = t && t.getAttribute ? t.getAttribute('data-act') : null;
      var tab = t && t.getAttribute ? t.getAttribute('data-tab') : null;
      if (!act && t && t.closest) {
        var up = t.closest('[data-act]');
        act = up ? up.getAttribute('data-act') : null;
      }
      if (tab) {
        if (!guardEdit()) return;          // 正在编辑又有改动：先问要不要放弃
        state.panelTab = tab;
        shadow.querySelectorAll('.tabs button').forEach(function (b) {
          b.classList.toggle('on', b.getAttribute('data-tab') === tab);
        });
        renderPane();
        return;
      }
      if (act === 'close') { closePanel(); return; }
      if (act === 'gear') { state.showSettings = !state.showSettings; renderPane(); return; }
      if (act === 'edit') { enterEdit(); return; }
      if (act === 'done') { exitEdit(true); return; }
      if (act === 'cancel') { exitEdit(false); return; }
      if (act === 'add') { state.panelTab = 'lib'; addItem(); return; }
      if (act === 'export') { doExport(); return; }
      if (act === 'import') {
        var f = shadow.querySelector('input[type=file]');
        if (f) f.click();
        return;
      }
    });

    var file = shadow.querySelector('input[type=file]');
    if (file) file.onchange = function () { doImport(file); };

    document.body.appendChild(host);
    state.panelHost = host;
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) {
      try { dycOverlayGuard.bind(host); } catch (e) { /* ignore */ }
    }
    renderPane();
  }

  function removePanel() {
    if (state.panelHost && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) {
      try { dycOverlayGuard.unbind(state.panelHost); } catch (e) { /* ignore */ }
    }
    try {
      if (state.panelHost && state.panelHost.parentNode) {
        state.panelHost.parentNode.removeChild(state.panelHost);
      }
    } catch (e) { /* ignore */ }
    state.panelHost = null;
    state.panelOpen = false;
    state.showSettings = false;
  }

  function placePanel() {
    var host = state.panelHost;
    var trg = state.triggerHost;
    if (!host || !trg) return;
    var tr = rectOf(trg) || { left: 0, right: 420, bottom: 40 };
    var vw = window.innerWidth || 1700;
    var vh = window.innerHeight || 900;
    var w = 420;
    var left = tr.left;
    var rightSpace = vw - tr.left;
    /* 右边放不下就往左展开（评论卡在左列时就是这种情况） */
    if (rightSpace < w + 16) left = Math.max(8, tr.right - w);
    var top = tr.bottom + 6;
    var maxH = Math.min(560, vh - top - 16);
    if (maxH < 320) {
      maxH = Math.min(560, vh - 24);
      top = Math.max(8, vh - maxH - 8);
    }
    host.style.left = Math.round(left) + 'px';
    host.style.top = Math.round(top) + 'px';
    var dlg = host.shadowRoot && host.shadowRoot.querySelector('.dlg');
    if (dlg) dlg.style.maxHeight = Math.round(maxH) + 'px';
  }

  function togglePanel() {
    if (state.panelOpen) closePanel();
    else openPanel();
  }

  function openPanel() {
    buildPanel();
    placePanel();
    state.panelOpen = true;
    /* 点外部收起 */
    setTimeout(function () {
      document.addEventListener('mousedown', onDocDown, true);
    }, 0);
  }

  function closePanel() {
    if (!guardEdit()) return;          // 正在编辑又有改动：先问要不要放弃
    document.removeEventListener('mousedown', onDocDown, true);
    removePanel();
  }

  function onDocDown(e) {
    var host = state.panelHost;
    var trg = state.triggerHost;
    if (!host) return;
    var path = e.composedPath ? e.composedPath() : [];
    if (path.indexOf(host) >= 0) return;
    if (trg && path.indexOf(trg) >= 0) return;
    closePanel();
  }

  /* ==========================================================
   * 十二、导入导出（清单式 txt，UTF-8）
   * ========================================================== */

  function two(n) { return n < 10 ? '0' + n : '' + n; }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' +
      two(d.getHours()) + two(d.getMinutes());
  }

  function doExport() {
    var lines = [];
    lines.push('━━ 视频号 · 回评助手 · 规则备份 ━━');
    lines.push('# 导出时间：' + new Date().toLocaleString('zh-CN'));
    lines.push('# 格式：每条以【名字】开头，下面是「关键词 / 回复 / 分组」三行；关键词空格隔开');
    lines.push('');
    (state.data.items || []).forEach(function (it) {
      var name = (it.kws && it.kws[0]) ? it.kws[0] : (it.group || '常用语');
      lines.push('【' + name + '】');
      lines.push('关键词：' + (it.kws || []).join('，'));
      lines.push('回复：' + it.text);
      lines.push('分组：' + (it.group || ''));
      lines.push('');
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '规则-' + stamp() + '.txt';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    note('已导出 ' + (state.data.items || []).length + ' 条规则', 'ok');
  }

  function parseTxt(text) {
    var out = [];
    var cur = null;
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line || line.indexOf('#') === 0 || line.indexOf('━') === 0) return;
      var m = /^【(.+)】$/.exec(line);
      if (m) {
        cur = { id: uid(), name: m[1], kws: [], text: '', group: '', on: true };
        out.push(cur);
        return;
      }
      if (!cur) return;
      var p = /^(关键词|回复|分组)\s*[:：]\s*(.*)$/.exec(line);
      if (!p) return;    // 不认识的行直接跳过，不报错
      var v = p[2].trim();
      if (p[1] === '关键词') {
        /* 空格也算分隔：跟编辑框里「空格隔开就成多个词」同一口径 */
        cur.kws = v.split(/[\s,，、/]+/).map(function (s) { return s.trim(); })
          .filter(function (s) { return !!s; });
      } else if (p[1] === '回复') cur.text = v;
      else cur.group = v;
    });
    return out.filter(function (it) { return !!it.text; });
  }

  function doImport(fileInput) {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var items = parseTxt(reader.result);
      if (!items.length) { say('这个文件里没认出规则，格式见导出示例'); return; }
      var names = items.map(function (it) { return it.kws[0] || it.group || it.text.slice(0, 6); });
      var yes = window.confirm('读到 ' + items.length + ' 条：' + names.slice(0, 5).join('、') +
        (items.length > 5 ? ' 等' : '') + '\n\n点「确定」合并进现有 ' + (state.data.items || []).length + ' 条（重复的跳过）');
      if (!yes) return;
      var exist = {};
      (state.data.items || []).forEach(function (it) {
        exist[(it.kws || []).join('|') + '#' + it.text] = 1;
      });
      var added = 0;
      items.forEach(function (it) {
        var k = it.kws.join('|') + '#' + it.text;
        if (exist[k]) return;
        exist[k] = 1;
        state.data.items.push(it);
        added++;
      });
      saveData();
      renderPane();
      say('导入完成：新增 ' + added + ' 条，跳过重复 ' + (items.length - added) + ' 条');
    };
    reader.readAsText(f, 'utf-8');
    fileInput.value = '';
  }

  /* ==========================================================
   * 十三、装配与生命周期
   * ========================================================== */

  function mountTimerStop() {
    if (state.mountTimer) { clearInterval(state.mountTimer); state.mountTimer = 0; }
  }

  function mountTick() {
    if (!state.on || !isPage()) return;
    probeCard();
    if (!state.headEl) {
      /* 卡片还在渲染：这一拍什么都不做，等下一拍 */
      return;
    }
    if (!state.triggerHost || !state.triggerHost.isConnected) {
      buildTrigger();
    } else {
      syncTrigger();
    }
  }

  function start() {
    if (!state.on || !isPage()) return;
    mountTick();
    if (!state.mountTimer) state.mountTimer = setInterval(mountTick, 1500);
    if (state.active) startScan();
    note('已装载（' + (state.active ? '运行中' : '暂停') + '）', 'ok');
  }

  function stop(silent) {
    mountTimerStop();
    stopScan();
    closePanel();
    removeTrigger();
    if (!silent) note('已卸载（菜单开关关闭）', 'ok');
  }

  function sync() {
    var on = !!(state.flags && state.flags[FLAG]);
    if (state.wasOn !== null && state.wasOn !== on) {
      say(on ? '回评助手已加进页面' : '回评助手已从页面收走');
    }
    state.wasOn = on;
    state.on = on;

    if (on && isPage()) {
      start();
    } else if (!on) {
      stop(false);
    } else if (!isPage()) {
      stop(true);
    }
  }

  /* ---------- 启动 ---------- */

  if (!isPage()) return;

  loadAll().then(function () {
    if (typeof dycReadFlags === 'function') {
      dycReadFlags().then(function (f) {
        state.flags = f;
        sync();
      });
    }
    if (typeof dycWatchFlags === 'function') {
      dycWatchFlags(function (f) {
        state.flags = f;
        sync();
      });
    }

    /* 铁律 18：功能随页面进出。进 liveBuild 就装，离开就收，
     * 但**不**因为离开就改 active —— 记忆按用户要求保留。 */
    if (typeof dycWatchPageScope === 'function') {
      dycWatchPageScope(PAGE_RE, function (inside) {
        if (!inside) {
          stop(true);
          return;
        }
        if (state.on) start();
      });
    }

    /* 页面缩放：面板跟着按钮重新定位 */
    window.addEventListener('resize', function () {
      if (state.panelOpen) placePanel();
    });
  });

  /* 纯函数出口：自测脚本直接跑这三段真代码，不在自测里重写一份判据。
   * 只读、无副作用，不暴露任何写存储或点页面的能力。 */
  window.dycLiveReplyCore = {
    normQ: normQ,
    hash: hash,
    parseTxt: parseTxt,
    parseTxtName: function (s) { var a = parseTxt(s); return a.length; },
    settings: DEFAULT_SETTINGS
  };

  /* 诊断：报告此刻认出什么、卡在哪一步，方便真机确认选择器 */
  window.dycLiveReplyDiag = function () {
    probeCard();
    var list = rows();
    return {
      page: isPage(),
      on: state.on,
      active: state.active,
      hasCard: !!state.card,
      hasHead: !!state.headEl,
      hasList: !!state.listEl,
      rows: list.length,
      sample: list.slice(0, 3).map(function (r) { return parseRow(r); }).map(function (p) {
        return { nick: p.nick, text: String(p.text || '').slice(0, 40) };
      }),
      hasInput: !!findInput(state.card),
      items: (state.data && state.data.items || []).length,
      logs: state.logs.length
    };
  };
})();
