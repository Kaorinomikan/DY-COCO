/**
 * 反馈浮层 · 页面内右上角小面板(B 修改版,2026-10-12 用户定)
 *
 * 形态:不占整条右缘,只占右上角 —— 面板固定在视口右上、
 *       宽 340px、高自适应(最高 78vh 内部滚动),无遮罩、不压暗页面。
 * 开关:popup 点「反馈」→ background 注入本脚本 → 面板展开;
 *       点 X 关闭;再次点反馈 = 重新注入并打开(已注入则直接切换显隐)。
 * 截图:① Ctrl+V 粘贴;② 面板上「截屏」小按钮 → 由 background 用
 *       captureVisibleTab 直截当前页(需 background 转发);最多 3 张。
 * 崩溃防护(2026-10-12 用户实测):旧版小窗「失焦即关」导致第三方截图工具
 *       取屏时被误判为点击屏幕外、面板直接闪退 —— 浮层方案天然不存在
 *       window 失焦问题,面板常驻直到用户主动关闭。
 * 样式隔离:Shadow DOM + all:initial,固定 px,不随页面缩放(个性化第 15 条)。
 */
(function () {
  'use strict';

  if (window.__dycFeedbackPanel) {
    window.__dycFeedbackPanel.toggle(true);
    return;
  }

  var VER = (typeof chrome !== 'undefined' && chrome.runtime)
    ? (chrome.runtime.getManifest().version || '') : '';
  var MAX_SHOTS = 3;
  var DRAFT_KEY = 'dycFeedbackDraft';
  var LEGACY_DRAFT_KEY = 'dyc_fb_draft2';
  var draftQueue = Promise.resolve();
  var draftRevision = 0;
  var draftEpoch = 0;
  var draftCleared = false;
  // 邮件用缩略图规格（2026-10-13 新增）：长边 600、JPEG 质量 0.65，超 120KB 再降到 0.5。
  // 为什么要单独存一份：原图 base64 可达 40 万字符，日报邮件承载不了；
  // 缩略图约 20~50KB，600px 又与邮件正文宽度（约 560px）基本一致，邮件里显示不糊。
  var THUMB_EDGE = 600;
  var THUMB_LIMIT = 120 * 1024;

  // 扩展升级/重载后旧隔离世界被销毁,但注入的 host DOM 仍留在页面里,
  // 表现为「一个关不掉的幽灵面板 + 新面板叠在一起」。启动时先清掉自己的旧 host。
  var staleHost = document.getElementById('dyc-fb-host');
  if (staleHost && staleHost.parentNode) staleHost.parentNode.removeChild(staleHost);

  var host = document.createElement('div');
  host.id = 'dyc-fb-host';
  host.style.cssText = 'position:fixed;top:0;right:0;z-index:2147483647;width:0;height:0;';
  var shadow = host.attachShadow({ mode: 'open' });

  var style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; }',
    '* { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif; }',
    '.panel {',
    '  all: initial;',
    '  position: fixed; top: 12px; right: 12px;',
    '  width: 340px; max-height: 78vh;',
    '  display: flex; flex-direction: column;',
    '  background: #ffffff; color: #1f2329; font-size: 13px;',
    '  border: 1px solid #e5e6eb; border-radius: 12px;',
    '  box-shadow: 0 8px 40px rgba(29,33,41,.18);',
    '  overflow: hidden;',
    '  animation: dycfb-in .22s ease-out;',
    '}',
    '@keyframes dycfb-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }',
    '.panel.closing { opacity: 0; transform: translateY(-8px); transition: all .16s ease-in; }',
    // 头部(#106 · 2026-10-24 迭代):「反馈/更新日志」双 Tab 平分一行,✕ 固定右端 24px。
    '.head { display: flex; align-items: stretch; padding: 0 8px; flex-shrink: 0; }',
    '.tab { flex: 1 1 0; text-align: center; font-size: 13px; color: #86909c; cursor: pointer;',
    '  padding: 12px 0 9px; position: relative; user-select: none; }',
    '.tab.on { color: #1f2329; font-weight: 600; }',
    '.tab.on::after { content: ""; position: absolute; left: 22%; right: 22%; bottom: 0;',
    '  height: 2px; background: #ff7d00; border-radius: 1px; }',
    '.head .xbtn { flex: 0 0 24px; align-self: center; margin-bottom: 8px; }',
    // 版本号行:Tab 行下常驻一行小灰字,两个视图共用(拍板 ②)。
    '.verline { flex-shrink: 0; font-size: 10px; color: #86909c; padding: 3px 14px;',
    '  border-bottom: 1px solid #f2f3f5; }',
    '.xbtn { width: 24px; height: 24px; border: none; background: transparent; color: #86909c;',
    '  font-size: 14px; line-height: 1; cursor: pointer; border-radius: 4px; }',
    '.xbtn:hover { background: #f2f3f5; color: #1f2329; }',
    '.body { flex: 1; overflow-y: auto; padding: 12px 14px; }',
    '.field { margin-bottom: 11px; }',
    '.field label { display: block; font-size: 12px; color: #4e5969; margin-bottom: 5px; }',
    '.req { color: #f53f3f; }',
    '.types { display: flex; gap: 6px; flex-wrap: wrap; }',
    '.type-btn { padding: 4px 12px; border: 1px solid #d9dce1; border-radius: 5px; font-size: 12px;',
    '  color: #1f2329; background: #fff; cursor: pointer; }',
    '.type-btn.on { border-color: #ff7d00; color: #ff7d00; background: #fff7f0; }',
    'textarea, input[type=text] { width: 100%; border: 1px solid #d9dce1; border-radius: 6px;',
    '  padding: 7px 9px; font-size: 12px; color: #1f2329; font-family: inherit; background: #fff; }',
    'textarea { min-height: 72px; resize: vertical; }',
    'textarea:focus, input:focus { outline: none; border-color: #ff7d00; }',
    '.shot-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }',
    '.shot-bar .lb { font-size: 12px; color: #4e5969; }',
    '.cap-btn { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px;',
    '  border: 1px solid #d9dce1; border-radius: 5px; background: #fff; color: #1f2329;',
    '  font-size: 11px; cursor: pointer; }',
    '.cap-btn:hover { border-color: #ff7d00; color: #ff7d00; }',
    '.cap-btn[disabled] { color: #c9cdd4; border-color: #e5e6eb; cursor: default; }',
    '.cap-hint { font-size: 10px; color: #86909c; }',
    '.thumbs { display: flex; gap: 6px; flex-wrap: wrap; }',
    '.thumb { position: relative; width: 92px; height: 62px; border: 1px solid #e5e6eb;',
    '  border-radius: 6px; overflow: hidden; background: #f7f8fa; }',
    '.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }',
    '.thumb .rm { position: absolute; top: 2px; right: 2px; width: 16px; height: 16px;',
    '  border-radius: 50%; background: rgba(29,33,41,.55); color: #fff; font-size: 10px;',
    '  line-height: 16px; text-align: center; cursor: pointer; }',
    '.thumb .rm:hover { background: #f53f3f; }',
    '.drop { border: 1px dashed #c9cdd4; border-radius: 6px; padding: 9px; text-align: center;',
    '  color: #86909c; font-size: 11px; line-height: 1.6; cursor: pointer; }',
    '.drop:hover { border-color: #ff7d00; color: #4e5969; }',
    '.note { padding: 7px 9px; background: #f7f8fa; border-radius: 6px; font-size: 10px;',
    '  color: #4e5969; line-height: 1.6; margin-bottom: 10px; }',
    '.foot { display: flex; align-items: center; gap: 8px; padding: 9px 14px; border-top: 1px solid #f2f3f5; flex-shrink: 0; }',
    '.msg { flex: 1; font-size: 11px; min-height: 14px; line-height: 1.5; }',
    '.msg.ok { color: #00b42a; } .msg.err { color: #f53f3f; }',
    '.btn { padding: 5px 14px; border-radius: 5px; font-size: 12px; cursor: pointer; border: 1px solid #d9dce1; background: #fff; color: #1f2329; }',
    '.btn.main { border-color: #ff7d00; background: #ff7d00; color: #fff; }',
    '.btn.main:hover { background: #e56f00; }',
    '.btn.main[disabled] { background: #fbc899; border-color: #fbc899; cursor: default; }',
    '.done { text-align: center; padding: 40px 20px; display: none; }',
    '.done .ic { width: 40px; height: 40px; border-radius: 50%; background: #e8ffea; margin: 0 auto;',
    '  display: flex; align-items: center; justify-content: center; }',
    '.done h2 { font-size: 14px; font-weight: 500; margin-top: 10px; }',
    '.done p { font-size: 11px; color: #86909c; margin-top: 5px; line-height: 1.7; }',
    '.diag { margin-bottom: 10px; padding: 8px 9px; background: #f7f8fa; border-radius: 6px; }',
    '.diag-top { display: flex; align-items: center; gap: 6px; }',
    '.diag-ck { display: flex; align-items: center; gap: 5px; font-size: 11px; color: #1f2329; cursor: pointer; }',
    '.diag-ck input { margin: 0; width: 12px; height: 12px; flex-shrink: 0; }',
    '.diag-sum { flex: 1; font-size: 10px; color: #86909c; text-align: right; overflow: hidden;',
    '  text-overflow: ellipsis; white-space: nowrap; }',
    '.diag-view { flex-shrink: 0; font-size: 10px; color: #ff7d00; cursor: pointer; }',
    '.diag-view:hover { text-decoration: underline; }',
    // 问号（2026-11-30 新增）：一枚小圆点，点开/收起「会获取什么」的说明。
    // 刻意放在 <label> 外面 —— 在 label 里点它会把勾选一起切掉（弹窗那边踩过）。
    '.diag-help { flex-shrink: 0; width: 13px; height: 13px; border-radius: 50%; background: #c9cdd4;',
    '  color: #fff; font-size: 9px; line-height: 13px; text-align: center; font-weight: 500;',
    '  cursor: pointer; user-select: none; -webkit-user-select: none; }',
    '.diag-help:hover, .diag-help.on { background: #ff7d00; }',
    '.diag-help:focus { outline: 2px solid #ffd8a8; outline-offset: 1px; }',
    // 说明用**内联展开**而不是浮动气泡：面板是窄浮层，气泡往上/往下都可能被
    // 滚动容器裁掉；内联展开永远完整可见，也不用再算一次坐标。
    '.diag-tip { margin-top: 6px; padding: 6px 8px; background: #fff; border: 1px solid #e5e6eb;',
    '  border-radius: 5px; font-size: 10px; color: #4e5969; line-height: 1.7; }',
    '.diag-tip[hidden] { display: none; }',
    '.diag-box { margin: 7px 0 0; max-height: 150px; overflow: auto; padding: 7px 8px;',
    '  background: #fff; border: 1px solid #e5e6eb; border-radius: 5px;',
    '  font: 10px/1.55 Consolas, "Courier New", monospace; color: #4e5969;',
    '  white-space: pre-wrap; word-break: break-all; }',
    // 视图容器(#106 迭代):两个 Tab 各自一个 view,切换 = hidden 切换,DOM 状态互不干扰。
    '.view { flex: 1; min-height: 0; display: flex; flex-direction: column; }',
    '.view[hidden] { display: none; }',
    /* 更新日志视图(#106 · 2026-10-24 并入;2026-12-10 重排)。
       一张版卡 = 「版本号行 → 一句话总览 → 要点」。去掉卡片外框,用细分隔线分版;
       总览永远显示 —— 它是这一版的总括,要点只讲其中几处(用户 2026-12-10:
       只看要点就只剩最后一步做了什么,看不出这一版整体变了什么)。
       要点统一「圆点 + 加粗短标题：说明」同一行,没有短标题的旧条目按整句排;
       不再给要点编号,也不用「标题一行、说明一行」—— 那样一张卡要占满整屏。 */
    '.cl-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 14px 8px; }',
    '.cl-status { font-size: 11px; color: #a9aeb8; line-height: 1.6; padding: 6px 0 2px; }',
    '.cl-status.err { color: #f53f3f; }',
    '.cl-card { padding: 12px 0 13px; border-bottom: 1px solid #f2f3f5; }',
    '.cl-card[data-cl-state="loading"], .cl-card[data-cl-state="error"], .cl-card[data-cl-state="missing"] { padding: 9px 0 10px; }',
    '.cl-head { display: flex; align-items: center; gap: 8px; }',
    '.cl-no { font-size: 12.5px; font-weight: 600; color: #1f2329; }',
    '.cl-date { margin-left: auto; font-size: 11px; color: #a9aeb8; }',
    '.cl-now { flex-shrink: 0; font-size: 10px; line-height: 16px; color: #fff; background: #ff7d00;',
    '  border-radius: 8px; padding: 0 7px; }',
    '.cl-sum { margin-top: 7px; font-size: 13px; font-weight: 500; color: #1f2329; line-height: 1.65; }',
    '.cl-list { margin: 8px 0 0; padding: 0; list-style: none; }',
    '.cl-list li { margin-top: 6px; font-size: 12.5px;', '  color: #4e5969; line-height: 1.7; }',
    '.cl-list b { font-weight: 600; color: #1f2329; }',
    '.cl-list b::after { content: "："; font-weight: 400; color: #86909c; }',
    /* 平台标注(用户 2026-12-10 定方案 A):要点前的「图标 + 平台名」小标签;
       版本号后面顺带列出这一版涉及的平台图标。2026-12-13 起通用/其他也有同款
       中性标签,没标平台的旧日志归「通用」——不留裸圆点。 */
    '.cl-plat { display: inline-flex; align-items: center; height: 17px; padding: 0 5px 0 3px;',
    '  border-radius: 4px; font-size: 10.5px; line-height: 17px; font-weight: 500; margin-right: 5px;',
    '  vertical-align: 1px; white-space: nowrap; }',
    '.cl-plat img { display: block; width: 11px; height: 11px; border-radius: 3px; margin-right: 3px;',
    '  flex: none; transform: translateY(0.5px); }',
    '.cl-picos { display: inline-flex; align-items: center; gap: 3px; }',
    '.cl-picos img { display: block; width: 13px; height: 13px; border-radius: 3px; }',
    '.cl-miss { font-size: 11px; color: #86909c; margin-top: 4px; line-height: 1.6; }',
    '.cl-foot { font-size: 11px; color: #86909c; line-height: 1.7; margin-top: 2px; }',
    '.cl-foot a { color: #ff7d00; text-decoration: none; cursor: pointer; }',
    '.cl-foot a:hover { text-decoration: underline; }',
    '.cl-more { font-size: 11px; color: #86909c; text-align: center; padding: 4px 0 10px; line-height: 1.6; }',
    '.cl-retry { text-align: center; padding: 6px 0 2px; }'
  ].join('\n');

  var panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML =
    '<div class="head">' +
      '<div class="tab on" data-tab="feedback">反馈</div>' +
      '<div class="tab" data-tab="changelog">更新日志</div>' +
      '<button class="xbtn" data-x title="关闭">✕</button>' +
    '</div>' +
    '<div class="verline" data-verline></div>' +
    '<div class="view" data-view="feedback">' +
    '<div class="body" data-form>' +
      '<div class="field"><label>反馈类型 <span class="req">*</span></label>' +
        '<div class="types" data-types>' +
          '<span class="type-btn on" data-v="功能问题">功能问题</span>' +
          '<span class="type-btn" data-v="功能建议">功能建议</span>' +
          '<span class="type-btn" data-v="其他">其他</span>' +
        '</div></div>' +
      '<div class="field"><label>问题描述 <span class="req">*</span></label>' +
        '<textarea data-content placeholder="请描述你遇到的问题或想提的建议，越具体越好"></textarea></div>' +
      '<div class="field"><label>截图（可选，最多 3 张）</label>' +
        '<div class="shot-bar">' +
          '<button class="cap-btn" data-cap>' +
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M4 8h3l2-3h6l2 3h3v11H4V8z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.2" stroke="currentColor" stroke-width="1.8"/></svg>' +
            '截屏</button>' +
          '<button class="cap-btn" data-paste>' +
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><rect x="5" y="4" width="14" height="17" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M9 4V2.8A1.8 1.8 0 0 1 10.8 1h2.4A1.8 1.8 0 0 1 15 2.8V4" stroke="currentColor" stroke-width="1.8"/></svg>' +
            '粘贴截图</button>' +
          '<span class="cap-hint">用系统截图工具后点此一键贴入</span>' +
        '</div>' +
        '<div class="thumbs" data-thumbs></div>' +
        '<div class="drop" data-drop style="margin-top:6px;">点击选择图片，或直接 Ctrl+V 粘贴截图<br>大图会自动压缩</div>' +
        '<input type="file" data-file accept="image/*" hidden>' +
      '</div>' +
      '<div class="field"><label>联系方式（可选）</label>' +
        '<input type="text" data-contact placeholder="微信号 / 手机号，方便我们回访"></div>' +
      // 诊断信息行（2026-10-13 用户评审定：显示、默认开、可取消）
      // 2026-11-30 用户定：原「附带诊断信息」+「导出页面结构」两行**合成一行** ——
      // 反馈人看不懂两个勾选项的区别，也不需要分两次做决定。
      // 一行一个勾（默认勾上、可取消）+ 一枚问号说明「会获取什么」。
      '<div class="diag">' +
        '<div class="diag-top">' +
          '<label class="diag-ck"><input type="checkbox" data-diag checked><span>附带诊断信息</span></label>' +
          '<span class="diag-help" data-diag-help tabindex="0" role="button" aria-expanded="false" aria-label="查看会获取哪些信息">?</span>' +
          '<span class="diag-sum" data-diag-sum></span>' +
          '<span class="diag-view" data-diag-view>查看</span>' +
        '</div>' +
        '<div class="diag-tip" data-diag-tip hidden>会一并发送：扩展版本、浏览器、当前页面地址（参数已打码）、开关状态、报错与操作记录，以及页面结构（只记标签与样式名，按钮文字最多 20 字；输入框里的内容不采集）。默认勾选，可随时取消。</div>' +
        '<pre class="diag-box" data-diag-box hidden></pre>' +
      '</div>' +
      '<div class="note">提交时附带扩展版本与勾选的附加信息（页面地址打码、输入内容不采集；点问号可看具体内容）。草稿保存于扩展，重启后可恢复；保存失败会提示。</div>' +
    '</div>' +
    '<div class="foot" data-foot>' +
      '<span class="msg" data-msg></span>' +
      '<button class="btn main" data-submit>提交反馈</button>' +
    '</div>' +
    '<div class="done" data-done>' +
      '<div class="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M5 12.5L10 17.5L19 7.5" stroke="#00b42a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
      '<h2>反馈已提交</h2><p>感谢你的反馈！我们每天会汇总查看。</p>' +
    '</div>' +
    '</div>' +
    '<div class="view" data-view="changelog" hidden>' +
      '<div class="cl-body">' +
        '<div class="cl-status" data-cl-status></div>' +
        '<div data-cl-list></div>' +
      '</div>' +
    '</div>';

  shadow.appendChild(style);
  shadow.appendChild(panel);
  document.documentElement.appendChild(host);

  var $ = function (sel) { return panel.querySelector(sel); };
  var elMsg = $('[data-msg]');
  var elThumbs = $('[data-thumbs]');
  var elDrop = $('[data-drop]');
  var elFile = $('[data-file]');
  var elCap = $('[data-cap]');
  var elSubmit = $('[data-submit]');
  var elDiagCk = $('[data-diag]');
  var elDiagSum = $('[data-diag-sum]');
  var elDiagView = $('[data-diag-view]');
  var elDiagBox = $('[data-diag-box]');
  var elDiagHelp = $('[data-diag-help]');
  var elDiagTip = $('[data-diag-tip]');

  var state = {
    type: '功能问题',
    // [{dataURI, thumb, from, w, h}] —— from/w/h 供诊断包的 shots 元信息使用
    shots: [],
    submitting: false,
    capturing: false
  };
  $('[data-verline]').textContent = VER ? 'v' + VER : '';

  /* ---------- 草稿 ---------- */
  function draftStorage(method, value) {
    return new Promise(function (resolve, reject) {
      try {
        chrome.storage.local[method](value, function (result) {
          var err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message || '草稿存储失败'));
          else resolve(result);
        });
      } catch (e) { reject(e); }
    });
  }
  function queueDraft(job, failure) {
    draftQueue = draftQueue.then(job).catch(function () {
      showMsg(failure, 'err');
      if (draftCleared) $('[data-foot]').style.display = '';
    });
    return draftQueue;
  }
  function removeLegacyDraft() {
    try { localStorage.removeItem(LEGACY_DRAFT_KEY); } catch (e) {}
  }
  function saveDraft() {
    draftCleared = false;
    draftRevision++;
    var epoch = draftEpoch;
    var d = {
      type: state.type,
      content: $('[data-content]').value,
      contact: $('[data-contact]').value,
      shots: state.shots.map(function (s) { return { d: s.dataURI, t: s.thumb || '' }; })
    };
    return queueDraft(function () {
      if (epoch !== draftEpoch) return;
      var values = {}; values[DRAFT_KEY] = d;
      return draftStorage('set', values).then(removeLegacyDraft);
    }, '草稿未保存，仍可提交反馈');
  }
  function restoreDraft() {
    var revision = draftRevision;
    var epoch = draftEpoch;
    return queueDraft(function () {
      return draftStorage('get', DRAFT_KEY).then(function (values) {
        if (epoch !== draftEpoch) return;
        var d = values && values[DRAFT_KEY];
        var raw = null;
        try { raw = localStorage.getItem(LEGACY_DRAFT_KEY); } catch (e) {}
        var migrated = Promise.resolve();
        if (!d && raw) {
          try { d = JSON.parse(raw); } catch (e) { return; }
          if (!d || typeof d !== 'object' || Array.isArray(d)) return;
          var next = {}; next[DRAFT_KEY] = d;
          migrated = draftStorage('set', next).then(removeLegacyDraft);
        } else if (d && raw) {
          // 共享草稿已存在时保留它，确认扩展写入成功后再清旧副本。
          var current = {}; current[DRAFT_KEY] = d;
          migrated = draftStorage('set', current).then(removeLegacyDraft);
        }
        return migrated.catch(function () {
          showMsg('草稿未保存，仍可提交反馈', 'err');
        }).then(function () {
          if (!d || epoch !== draftEpoch || revision !== draftRevision) return;
          state.type = d.type || '功能问题';
          panel.querySelectorAll('.type-btn').forEach(function (b) {
            b.classList.toggle('on', b.getAttribute('data-v') === state.type);
          });
          $('[data-content]').value = d.content || '';
          $('[data-contact]').value = d.contact || '';
          state.shots = [];
          (Array.isArray(d.shots) ? d.shots : []).slice(0, MAX_SHOTS).forEach(function (u) {
            if (typeof u === 'string') addShot(u, true);
            else addShot(u && u.d, true, (u && u.t) || '');
          });
          renderThumbs();
        });
      });
    }, '草稿未恢复，仍可填写反馈');
  }
  function clearDraft() {
    draftRevision++;
    draftEpoch++;
    draftCleared = true;
    return queueDraft(function () {
      return draftStorage('remove', DRAFT_KEY).then(removeLegacyDraft);
    }, '反馈已提交，草稿清理失败');
  }

  /* ---------- 消息 ---------- */
  function showMsg(text, cls) {
    elMsg.textContent = text || '';
    elMsg.className = 'msg' + (cls ? ' ' + cls : '');
  }

  /* ---------- 勾选项复位（#107 · 2026-10-23；2026-11-30 合并为一行） ----------
     诊断信息（含页面结构）默认勾上；「每次打开面板」都要回到这个默认态。
     之前只有 HTML 里的 checked 属性管第一次渲染，之后用户取消勾选的状态
     会一直留着（草稿只存类型 / 描述 / 联系方式 / 截图，不存勾选）——
     于是「上一次没勾、这一次想勾」的人每次都得手动补勾。
     说明气泡也一并收起：留着上一次展开的说明，面板会显得没复位。 */
  function resetChecks() {
    if (elDiagCk) elDiagCk.checked = true;
    setTip(false);
  }

  /** 问号说明的展开/收起（2026-11-30）：内联展开，不用浮动气泡。 */
  function setTip(on) {
    if (!elDiagTip || !elDiagHelp) return;
    elDiagTip.hidden = !on;
    elDiagHelp.classList.toggle('on', !!on);
    elDiagHelp.setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  /* ---------- 表单复位（2026-10-13 修「成功页粘住、内容清不掉」） ----------
     提交成功后、以及每次打开面板前都走这里：描述 / 联系方式 / 截图 / 类型
     全部清空，表单区与底栏恢复显示，「反馈已提交」页收回。
     之前的写法只调 clearDraft()（只清 localStorage 草稿），DOM 原样留着 ——
     于是成功页一旦出现就再没有复位过：面板是常驻页面里的，只要该标签页不刷新，
     用户关掉面板、关掉浏览器窗口后再点「反馈」（走 dyc:fbToggle 复用同一份面板），
     看到的仍然是那张成功页。 */
  function resetForm() {
    state.type = '功能问题';
    resetChecks();                        // 勾选项一并回到默认（#107）
    panel.querySelectorAll('.type-btn').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-v') === '功能问题');
    });
    $('[data-content]').value = '';
    $('[data-contact]').value = '';
    elFile.value = '';
    state.shots = [];
    renderThumbs();                       // 顺带把 elDrop 的显隐也复位
    $('[data-done]').style.display = 'none';
    $('[data-form]').style.display = '';
    $('[data-foot]').style.display = '';
    elSubmit.disabled = false;
    state.submitting = false;
    showMsg('');
  }
  function isDoneShown() { return $('[data-done]').style.display === 'block'; }

  // 开始写新内容时把上一次的成功/失败提示收掉（不然「反馈已提交」会一直挂在底栏）
  ['[data-content]', '[data-contact]'].forEach(function (sel) {
    $(sel).addEventListener('input', function () {
      if (elMsg.textContent) showMsg('');
      saveDraft();
    });
  });

  /* ---------- 截图管理 ---------- */
  function addShot(dataURI, silent, thumb, from, dims) {
    if (state.shots.length >= MAX_SHOTS) { showMsg('最多放 3 张截图', 'err'); return false; }
    if (!dataURI) return false;
    state.shots.push({
      dataURI: dataURI,
      thumb: thumb || '',
      // 来源(capture/paste/file)、最终像素 —— 诊断包要如实报告截图的出处与规格
      from: from || 'unknown',
      w: (dims && dims.w) || 0,
      h: (dims && dims.h) || 0
    });
    renderThumbs();
    if (!silent) saveDraft();
    return true;
  }
  function removeShot(i) {
    state.shots.splice(i, 1);
    renderThumbs();
    saveDraft();
  }
  function renderThumbs() {
    elThumbs.innerHTML = '';
    state.shots.forEach(function (s, i) {
      var t = document.createElement('div');
      t.className = 'thumb';
      var img = document.createElement('img');
      img.src = s.dataURI;
      img.title = '点击放大预览';
      img.addEventListener('click', function () { previewShot(s.dataURI); });
      var rm = document.createElement('span');
      rm.className = 'rm';
      rm.textContent = '✕';
      rm.title = '移除';
      rm.addEventListener('click', function () { removeShot(i); });
      t.appendChild(img);
      t.appendChild(rm);
      elThumbs.appendChild(t);
    });
    elDrop.style.display = state.shots.length >= MAX_SHOTS ? 'none' : '';
  }
  function previewShot(dataURI) {
    var pv = document.createElement('div');
    pv.id = 'dyc-fb-pv';   // 截屏前要按 id 把它一起藏起来(它挂在 documentElement 下,不在宿主里)
    pv.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;' +
      'background:rgba(29,33,41,.72);display:flex;align-items:center;justify-content:center;cursor:zoom-out;';
    var img = document.createElement('img');
    img.src = dataURI;
    img.style.cssText = 'max-width:86vw;max-height:86vh;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,.4);';
    pv.appendChild(img);
    document.documentElement.appendChild(pv);
    pv.addEventListener('click', function () { pv.remove(); });
  }

  function takeShot(dataURI, from) {
    if (state.shots.length >= MAX_SHOTS) return showMsg('最多放 3 张截图', 'err');
    // 压缩并做「取更小者」取舍(沿用旧口径)，同时产出一张邮件用缩略图
    var epoch = draftEpoch;
    compressShot(dataURI, function (err, out, origLen, thumb, dims) {
      if (epoch !== draftEpoch) return;
      if (err) return showMsg(err, 'err');
      if (addShot(out, false, thumb, from, dims)) {
        var kb = Math.round((out.length * 0.75) / 1024);
        var oKB = Math.round((origLen * 0.75) / 1024);
        showMsg('已添加截图(' + oKB + 'KB → ' + kb + 'KB' + (out === dataURI ? ',原图已足够小' : '') + ')', 'ok');
      }
    });
  }

  /** 生成邮件用缩略图（长边 600，质量 0.65；仍超 120KB 再降一档）。 */
  function makeThumb(img) {
    var longEdge = Math.max(img.width, img.height);
    var ratio = longEdge > THUMB_EDGE ? THUMB_EDGE / longEdge : 1;
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * ratio));
    cv.height = Math.max(1, Math.round(img.height * ratio));
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    var out = cv.toDataURL('image/jpeg', 0.65);
    if (out.length > THUMB_LIMIT) out = cv.toDataURL('image/jpeg', 0.5);
    return out;
  }

  function compressShot(dataURI, done) {
    var img = new Image();
    img.onload = function () {
      // 2026-10-12 用户反馈「压缩太狠很糊」,三处放宽:
      //   长边 1600→2400(高分屏截图不再缩得面目全非)
      //   首档质量 0.85→0.92,降档序列同步放缓(0.92→0.8→0.65)
      //   入库上限 2MB→4MB(云端 TEXT 列容量足够,XML 日报里引用路径不受影响)
      var MAX = 2400;
      var thumb = makeThumb(img);          // 邮件专用小图，与入库原图分开
      var longEdge = Math.max(img.width, img.height);
      var ratio = longEdge > MAX ? MAX / longEdge : 1;
      var cv = document.createElement('canvas');
      cv.width = Math.round(img.width * ratio);
      cv.height = Math.round(img.height * ratio);
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      var qualities = [0.92, 0.8, 0.65];
      var LIMIT = 4 * 1024 * 1024;
      var i = 0;
      var attempt = function () {
        var out = cv.toDataURL('image/jpeg', qualities[i]);
        if (out.length <= LIMIT || i === qualities.length - 1) {
          if (out.length > LIMIT) return done('图片压缩后仍超 4MB,请截小一点再发', null, 0);
          var keep = out.length < dataURI.length ? out : dataURI;
          // 如实报告「最终入库那张」的像素:保留原图时就是原图尺寸
          done(null, keep, dataURI.length, thumb, keep === dataURI
            ? { w: img.width, h: img.height }
            : { w: cv.width, h: cv.height });
          return;
        }
        i++;
        attempt();
      };
      attempt();
    };
    img.onerror = function () { done('图片解析失败,请换一张', null, 0); };
    img.src = dataURI;
  }

  /* ---------- 截图期间「把反馈界面从画面上彻底拿掉」 ---------- */
  // 2026-10-13 四次修(用户报「截图还是截到了反馈界面」)：
  // 只把 panel 设成 display:none、紧接着就发消息去抓帧，是不够的 ——
  // display:none 只是改了样式，浏览器要等下一次合成才真正把它从画面里去掉；
  // 而老内核(360 极速浏览器X)的 captureVisibleTab 常常把「上一帧」交回来，
  // 于是抓到的仍是没藏起来的面板。
  // 现在分三道保险(第③道在 service-worker 的 captureVisibleTabSafe)：
  //   ① 藏的范围放宽到「扩展自己的全部 UI」—— 不只是本面板，还包括大图预览层、
  //      左下角 DY-COCO 品牌标记、历史盒子，以及以后任何以 dyb-/dyc- 命名的注入元素。
  //      做法是「按前缀逐个隐藏 + 记下原值」，而不是往 head 插 <style>：
  //      内联 style 属性不受页面 CSP 对 style-src 的约束，抖店这类严格 CSP 页面也稳。
  //   ② 显式等两帧 + 220ms 再发消息(见 waitPaint)，确保合成真的发生过了。
  var captureHidden = null;
  function hideForCapture() {
    if (captureHidden) return;
    captureHidden = [];
    var list = document.querySelectorAll(
      '[id^="dyb-"],[id^="dyc-"],[class^="dyb-"],[class*=" dyb-"],[class^="dyc-"],[class*=" dyc-"]'
    );
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      captureHidden.push([el, el.style.display]);
      el.style.display = 'none';
    }
  }
  function showForCapture() {
    if (!captureHidden) return;
    for (var i = 0; i < captureHidden.length; i++) {
      var el = captureHidden[i][0];
      var prev = captureHidden[i][1];
      if (el && el.parentNode) el.style.display = prev;
    }
    captureHidden = null;
  }

  /** 后台透传过来的英文权限报错对用户没意义,翻成可照做的中文提示。 */
  function friendlyErr(msg) {
    var m = msg || '';
    if (/activeTab|<all_urls>/i.test(m)) {
      return '截屏权限已失效，请重新点一次扩展图标（或刷新页面）后再试';
    }
    return m;
  }

  /** 等浏览器真正重绘一帧再回调(双 rAF + 一段缓冲),老内核不支持 rAF 时退化为定时器。 */
  function waitPaint(cb) {
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 17); };
    raf(function () {
      raf(function () {
        setTimeout(cb, 220);
      });
    });
  }

  /* ---------- 唤起截图(captureVisibleTab 经 background 转发) ---------- */
  // 2026-10-12 用户定:点截屏时不能把反馈面板自己截进去。
  elCap.addEventListener('click', function () {
    if (state.capturing) return;
    if (state.shots.length >= MAX_SHOTS) return showMsg('最多放 3 张截图', 'err');
    state.capturing = true;
    elCap.disabled = true;
    hideForCapture();                       // ① 先藏(含宿主与预览层)
    showMsg('正在截取当前页面…');

    // 2026-10-13 用户报「点完久久不回来」：恢复面板原本只写在 sendMessage 的回调里，
    // 老内核上后台不回调（或 SW 被回收后没应答）时，面板就一直藏在 display:none 里，
    // 页面上再也找不到反馈入口。兜底计时器保证「后台答不答，面板一定会回来」。
    var restored = false;
    function restorePanel() {
      if (restored) return;
      restored = true;
      showForCapture();
      state.capturing = false;
      elCap.disabled = false;
    }
    var guard = setTimeout(function () {
      if (restored) return;
      restorePanel();
      showMsg('截屏没有响应，可再点一次；若反复失败请改用 Ctrl+V 粘贴截图', 'err');
    }, 9000);

    // ② 等画面真的更新了再去抓，否则老内核会交回「藏起来之前」的那一帧
    waitPaint(function () {
      chrome.runtime.sendMessage({ type: 'dyc:captureScreenshot' }, function (res) {
        clearTimeout(guard);
        // 无论成败,先恢复(截图已经拍完了,不影响画面)；重复调用是幂等的
        restorePanel();
        if (chrome.runtime.lastError || !res || !res.ok) {
          showMsg('截屏失败:' + friendlyErr((res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || '未知原因'), 'err');
          return;
        }
        if (res.error) {
          showMsg('截屏失败：' + friendlyErr(res.error), 'err');
          return;
        }
        takeShot(res.dataURI, 'capture');
      });
    });
  });

  /* ---------- 粘贴截图按钮:一键读剪贴板图片(2026-10-12 用户定) ---------- */
  var elPaste = $('[data-paste]');
  elPaste.addEventListener('click', function () {
    if (state.shots.length >= MAX_SHOTS) return showMsg('最多放 3 张截图', 'err');
    showMsg('正在读取剪贴板…');
    // Clipboard API 读图片需要页面处于焦点(浮层是页面内元素,满足);
    // navigator.clipboard.read 在抖店后台 https 环境可用。
    navigator.clipboard.read().then(function (items) {
      var imgItem = null;
      for (var i = 0; i < items.length; i++) {
        var t = items[i].types || [];
        for (var j = 0; j < t.length; j++) {
          if (t[j].indexOf('image/') === 0) { imgItem = items[i]; break; }
        }
        if (imgItem) break;
      }
      if (!imgItem) {
        showMsg('剪贴板里没有图片;先用截图工具截图(或复制图片),再点本按钮', 'err');
        return;
      }
      var mime = imgItem.types.filter(function (t) { return t.indexOf('image/') === 0; })[0];
      return imgItem.getType(mime);
    }).then(function (blob) {
      if (!blob) return;   // 上一步已报错
      var fr = new FileReader();
      fr.onload = function () {
        showMsg('已从剪贴板贴入截图', 'ok');
        takeShot(fr.result, 'paste');
      };
      fr.onerror = function () { showMsg('剪贴板图片读取失败', 'err'); };
      fr.readAsDataURL(blob);
    }).catch(function (err) {
      var msg = (err && err.message) || String(err || '');
      if (/denied|NotAllowed/i.test(msg)) {
        showMsg('浏览器没给剪贴板读取权限;可改用 Ctrl+V 直接粘贴到面板', 'err');
      } else if (/focus/i.test(msg)) {
        showMsg('请先点一下页面再点「粘贴截图」', 'err');
      } else {
        showMsg('读取剪贴板失败:' + (msg || '未知原因') + ';可改用 Ctrl+V', 'err');
      }
    });
  });

  /* ---------- 选择 / 粘贴(Ctrl+V) ---------- */
  elDrop.addEventListener('click', function () {
    if (state.shots.length < MAX_SHOTS) elFile.click();
  });
  elFile.addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.type.indexOf('image/') !== 0) return showMsg('只支持图片文件', 'err');
    if (f.size > 20 * 1024 * 1024) return showMsg('图片超过 20MB,请换一张小些的', 'err');
    var fr = new FileReader();
    fr.onload = function () { takeShot(fr.result, 'file'); };
    fr.onerror = function () { showMsg('图片读取失败,请换一张', 'err'); };
    fr.readAsDataURL(f);
    elFile.value = '';
  });
  document.addEventListener('paste', function (e) {
    if (!panel.isConnected) return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) {
          var fr = new FileReader();
          fr.onload = function () { takeShot(fr.result, 'paste'); };
          fr.readAsDataURL(f);
        }
        e.preventDefault();
        return;
      }
    }
  }, true);

  /* ---------- 类型选择 ---------- */
  $('[data-types]').addEventListener('click', function (e) {
    var btn = e.target.closest('.type-btn');
    if (!btn) return;
    state.type = btn.getAttribute('data-v');
    panel.querySelectorAll('.type-btn').forEach(function (b) {
      b.classList.toggle('on', b === btn);
    });
    saveDraft();
  });

  /* ---------- 顶部双 Tab(#106 · 2026-10-24 迭代) ----------
     反馈 / 更新日志两个视图互不干扰:切换只是 hidden 切换,表单写一半切去
     日志再切回,内容原样保留(成功页同理)。每次 open() 回到「反馈」,
     除非调用方明确要落在日志(dyc:openFeedback mode:'changelog')。 */
  function setTab(t) {
    panel.querySelectorAll('.tab').forEach(function (el) {
      el.classList.toggle('on', el.getAttribute('data-tab') === t);
    });
    panel.querySelectorAll('.view').forEach(function (el) {
      el.hidden = el.getAttribute('data-view') !== t;
    });
    if (t === 'changelog') loadChangelog(false);
  }
  panel.querySelectorAll('.tab').forEach(function (el) {
    el.addEventListener('click', function () {
      setTab(el.getAttribute('data-tab'));
    });
  });

  /* ---------- 更新日志视图(#106 · 2026-10-24 并入) ----------
     数据一律由后台代拉(content script 的 fetch 以宿主页为源,会被页面 CSP 拦),
     这边只管渲染:Port(dyc-changelog) 收 {progress|done|error} 三种事件。
     渲染口径与原独立日志页一致:单版失败该卡占位,整表失败出重试按钮。
     ★ #132(2026-11-07 用户口径):一次只展开 5 个版本,滑到底自动再展开 5 个;
       未展开的版本不向后台要日志 —— 每个未缓存标签都要烧一次 API 配额,
       按需取能省下大半。 */
  var clPort = null;
  var CL_PAGE_SIZE = 5;      // 首屏与每次续展的版本数(#132)
  var clAll = [];            // 全量版本数据(done 快照;patch 原地更新)
  var clShown = 0;           // 已展开的卡片数
  var clCur = '';            // 当前版本 tag(带 v 前缀),渲染「当前版本」角标用
  var clWebUrl = '';         // 仓库标签页链接(footer 用)
  var clLastMoreAt = 0;      // 滚动事件防抖

  function clCleanup(port) {
    if (clPort === port) clPort = null;
    try { port.disconnect(); } catch (e) { /* 已断则忽略 */ }
  }

  function clEsc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** ISO → YYYY-MM-DD;解析不出返回空串,卡上不显示日期。 */
  function clFmtDate(iso) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return '';
    var d = new Date(t);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function loadChangelog(fresh) {
    if (clPort) clCleanup(clPort);
    var elStatus = $('[data-cl-status]');
    var elList = $('[data-cl-list]');
    elStatus.className = 'cl-status';
    elStatus.textContent = '正在读取版本列表…';
    elList.innerHTML = '';
    var port = clPort = chrome.runtime.connect({ name: 'dyc-changelog' });
    var started = false;
    port.onMessage.addListener(function (m) {
      if (!m) return;
      // 2026-11-06 起是四段式：done（首屏，含读取中占位）→ progress/patch
      // （边拉边补）→ complete（收尾）。所以 done 之后不能断开，否则补全的
      // 历史版本永远进不来。
      if (m.type === 'progress') {
        refreshClStatus(elStatus);
        return;
      }
      if (m.type === 'done') {
        started = true;
        renderChangelog(elStatus, elList, m.data || {});
        return;
      }
      if (m.type === 'patch') {
        if (started) patchChangelog(elStatus, elList, m);
        return;
      }
      if (m.type === 'complete') {
        started = true;
        /* ★ #132:complete 不再断开 Port —— 「滑到底再展开」还要按批向后台要日志。
           Port 的清理交给 loadChangelog 重开 / 面板 close()。 */
        refreshClStatus(elStatus, elList);
        return;
      }
      if (m.type === 'error') {
        started = true;
        clFail(elStatus, elList, m.message || '后台响应异常');
        clCleanup(port);
      }
    });
    port.onDisconnect.addListener(function () {
      if (clPort === port) clPort = null;
      if (!started) {
        clFail(elStatus, elList, '后台连接中断（扩展可能刚更新过）');
      }
    });
    port.postMessage({ cmd: 'get', fresh: !!fresh });
    /* #132:滚动到底 → 再展开下一批。滚动容器是列表的父级(.cl-body),
     * 只在首次绑定(loadChangelog 会被反复调用,重复绑会叠加触发)。 */
    var elScroll = elList.parentNode;
    if (elScroll) elScroll.__dycClTop = elScroll.scrollTop;
    if (elScroll && !elScroll.__dycClScroll) {
      elScroll.__dycClScroll = true;
      elScroll.addEventListener('scroll', function () {
        var top = elScroll.scrollTop;
        var downward = top > elScroll.__dycClTop;
        elScroll.__dycClTop = top;
        if (downward && top + elScroll.clientHeight >= elScroll.scrollHeight - 1) {
          clLoadMore(elStatus, elList);
        }
      });
    }
  }

  function clFail(elStatus, elList, why) {
    elStatus.className = 'cl-status err';
    elStatus.textContent = '读取失败：' + why;
    elList.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'cl-retry';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = '重试';
    btn.addEventListener('click', function () { loadChangelog(true); });
    box.appendChild(btn);
    elList.appendChild(box);
  }

  /** 要点拆成「短标题 + 说明」：只有开头是 ≤14 字、不含逗号分号的短语时才算短标题;
      其余(旧版整句、带括注的长标题)整句照排,不硬拆 —— 以前一律按第一个句号切,
      半个句子被加粗成标题,是排版看着乱的原因之一。 */
  function clSplitItem(text) {
    var t = String(text == null ? '' : text);
    var m = /^(.{2,14}?)[。：:]\s*(.+)$/.exec(t);
    if (m && !/[，,；;]/.test(m[1])) return { title: m[1], detail: m[2] };
    return { title: '', detail: t };
  }

  /* 平台标签用的名字与配色,与弹窗平台切换一致,只分抖音 / 微信 / 小红书。
     图标是 icons/platforms/*.png 的 base64:面板注入在别人网页的 Shadow DOM 里,
     直接写扩展内路径会被页面的安全策略拦掉,只能内嵌(三张合计不到 4KB)。 */
  var CL_PLAT = {
    dy: { name: '抖音', color: '#222633', bg: '#f2f3f5', icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAC40lEQVR4nMVXTWgTQRT+dptqaQ6ZQxQESQYLUhBpb0UpdvHgRdAI4kGU1otQsNBjD5bEmx60Ld4EbSpeZaW2eCi68ebJBOzBS5s0gqBWdyOthcT2yc6m3cRskt38tB88NpmZN983b9/svAEscAAaAB0A7YOpRU4Bvo/EpabvilCbmihvlNvkhBd/DU2vJG+QupOn9M62ZbNvSMWAlyigaQHaToH2oG+Qzq659pfRajA/WPQGFARdu1BLI1CEFn3sdg60RYCJ6OxTQjh0cAJMmAnKf3ypujtktBkRqRPp4HEkT5yFioGKfrnljJnvjs398COCYxXtPleTsgDQdxoIh4BAAJhfBNayzmPn3sHIfBU7Afxo3al9dYnHRi1jATBI4JIEnpORef4CKeQc3VJxFXPxGUSVq+B9p4B+DqQyHgWEQ8DSAsBDUKQORDu6oEjF4fJJxNGDW/hY1T2OLOKJR1ASQRH6PpgL6HQpIGyTT3V0YVw+jEaRwLqwapAdW1tE7ga+ipab1wX5iHzIJjc2gZkFYPq19Zv52yjg8kXxiJau/Mp9ILEsQjmDFaSMXBsFnBtERPKBS8W3k1gWZiZVraRrFHJFCwvY2W7i/bJ43MPnlpM7CzByYLnfJYL8IvQZ/HHeLRX+m00KWMtaH6BdDJ8HZ0ecvS9Z+VKGKh8c9wLmF2GQOCUtMD/41B1wdJePGxoEJifAIduvzFx9Ku0crRqgMguHSCls0P9IpleJP3xgHatLC+IYZvkcab/W7UGzb4kQoWHUrQHq1ANjo5TUf1aIMIvO2N8tGilsUnR7S/y3O78R8duUxgWvNQUcO5RnT8g19A1B3sDqqaoA02KxWH1y7dMeeQy9jVRVqDlgnJ8hffolUXKVdF23w61+IFLuCmLTxtHTUEknFS8HrFaWmjsghl4MIVi2GwwUMIcsprHiOfNLoXlRzNBJHN3Cmi5ogVfWAg/4crororlLqjdiM+qC/B+hgHRK+5GsIgAAAABJRU5ErkJggg==' },
    wx: { name: '微信', color: '#18a967', bg: '#e9f8f0', icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAC7UlEQVR4nO2WQUhUURSG/3NnHMecTSGiM4M5OJiESzetQgmqKVEnaKOuQiJahYtWgi0iWrhrExG5kHKRUyJmRGTSMm0hEiJjjvneJMMQLiRmJr0n7jiio+89Xzrqov7Vfff+53z/e9yZe4F/XWTX6B/xBznDTSBuBDjIQBlA5RurnCAgCVAUTOPkog9asxY9cIDgm6Arlf7VIZm7wThrN2yu81dB1OcuPjEQDUUzfx3A98rXwSz7wMi95T5FSBCJbr1NH7AVoHbEW7b6G0/A3Hog8C4SvfYUoWuuOZ40DVA9Wl2RSWXGAa4rKHwLN+tyuxpjV2LLuwIEhgPl6bX0xOHBt0IUO4vPL7QsJNST2JzOrKefWcGJaAWAtEGQOa+JuG6DtSGxteE4ZAgGZQQ5Luvh+EmCOE1E0xYhp5VHeVWNqjWMwBxSzGyAXu4VkPzQNC/hpRbW3qqxfk3XmNFj6mX0KI8aqxpVa/4h+IFii6fDjy8w2GtuzH90WPxz7FrbUZvPZ79iCynRbm7L7tLrvojvqhoHRgNVErhv5lVryqPGqkbVWvWWktrJF6n8zIwGK2MuySoAj9VbbSYGsAqGZ8+WhEknA9nEe8pGw5xPyZZXsYXtxoci8qifYezY8IAmiMjWsXkYYkZMgGjiuAIQ0ZjaA/0ESh09HWtuuJ8LPaz/BDB49HwMzofnE9mzwE0ldwEsHx2dkiXu0jtqmA2gkjiJOu3fEA8CBwSJm9FQNJl3HH8Px9+D6bbNI3f/cKYurU2LbJvKl3+ospVBLxjsRgGV3eiCbulten/+vIH8Ef8lyetjKJwmi8jVuRhenN25IIzcUsiZgmDV1VzQjdpTZ84ZwZWchnWSmnjbsUegOAhfGFwPRrUlk2gO4I9CYGip9cc7Nachbup3Gk0y+GKu2QpA9yqqKh5NNUytqbmaSE15ilL1TFxGTKcgs3fApIBMsMPxballyZxmFBgG8ka8n4gxU+pCz857/H+hwPoDItcX42NGyrEAAAAASUVORK5CYII=' },
    xhs: { name: '小红书', color: '#ef3457', bg: '#ffeced', icon: 'data:image/png;base64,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' },
    // 通用 / 其他：非单一平台的中性标记，灰底四点阵图标，与三个平台标签同一套形态
    all: { name: '通用', color: '#4e5969', bg: '#f2f3f5', icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAMoSURBVHhe7Zu/b9NAFMc9MjJ2ZGRkZORPYGRkZGRk7MbIn8DYMSNjJ+Q4seM255DQNqSlpUGAAAmoUUkxPKeJyDv/uCd/I2FfnvRZbOerd987312efI4jDM+L7rhddc/1o4deoLb/Fygfyovy4zlXit3dyY20sb1oxwtU7AVRUhNaXrf/KAzDm7xNxkEC7UBNM8RrQ9uPvrR99Zg6krcvN8g1L4hcLlZzhm44vMXbqgU95PnRJEOg9tBooHmCt3kZac83tPELyISXfv82b3s62TVw2GfjRxNtcqSJQnuw2Txb6f26z/ZyVOx50VZqAC13+gPNpxMMni6G/wt+0xKG12t+rXZ4UJy2v3+XX7QJp+337/OLNmHj8reCM/87qd+whbUY4O8Nk+HBJKXXH2n3TUHpFAE1YH9wmPy4iBMel5e/ktHhsfZ8HigdE2AGjI/Pkqur3zznlTg7/6D9joPSMQVigHp1VJr0Iop6EKUjAWJAHP/k+eUGDeNuONA0kDoSKhuwp17z3EpjMBqvTUdKZQMOxic8r9I4OZ2uTUdKZQNo0pLG23fv16YjpbIBNHFJg3p7XTpSKhtAzGYznltu0Cyft6lB6UiAGCAZvkVrOEpHAsQA4tPnrzxHLb59vyhdulA6psAMIGhSytvInE8/GieN0jEBagBB6zlNTjREiaM3p+nenj9XBkqnDLgBdWNjwMaAjQF4A1CVHJROEVADUJUclI4JMANQlRyUjikQA1CVHJSOBIgBqEoOSkdCZQNQlRyUjpTKBqAqOSgdKZUNkPyFXURWJQelI6WyAahKDkpHSmUDCFQlB6UjAWKAZPgWreEoHQkQAwhUJQelYwrMAAJVyUHpmAA1gEBVclA6ZcANqBsbA1y//4RftAnH7agH/KJNOOk5m4wbtkCHoLb4RZuYfyxtyzkBBn0hf22AnStBJxg8nxuQvgYWfjD97xlDOkGhPdBsWsvGL0aBPadGVJx5cGr+6XzzXwXa+/C2L2O+MWqyCWqbt1kL2hzR+Tr9x3VGxYU9zyNdGdID01yolrQy33mToKWC1su6TZDpCO5FO4VHZf/GH79encauzQAwAAAAAElFTkSuQmCC' },
    other: { name: '其他', color: '#4e5969', bg: '#f2f3f5', icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAMoSURBVHhe7Zu/b9NAFMc9MjJ2ZGRkZORPYGRkZGRk7MbIn8DYMSNjJ+Q4seM255DQNqSlpUGAAAmoUUkxPKeJyDv/uCd/I2FfnvRZbOerd987312efI4jDM+L7rhddc/1o4deoLb/Fygfyovy4zlXit3dyY20sb1oxwtU7AVRUhNaXrf/KAzDm7xNxkEC7UBNM8RrQ9uPvrR99Zg6krcvN8g1L4hcLlZzhm44vMXbqgU95PnRJEOg9tBooHmCt3kZac83tPELyISXfv82b3s62TVw2GfjRxNtcqSJQnuw2Txb6f26z/ZyVOx50VZqAC13+gPNpxMMni6G/wt+0xKG12t+rXZ4UJy2v3+XX7QJp+337/OLNmHj8reCM/87qd+whbUY4O8Nk+HBJKXXH2n3TUHpFAE1YH9wmPy4iBMel5e/ktHhsfZ8HigdE2AGjI/Pkqur3zznlTg7/6D9joPSMQVigHp1VJr0Iop6EKUjAWJAHP/k+eUGDeNuONA0kDoSKhuwp17z3EpjMBqvTUdKZQMOxic8r9I4OZ2uTUdKZQNo0pLG23fv16YjpbIBNHFJg3p7XTpSKhtAzGYznltu0Cyft6lB6UiAGCAZvkVrOEpHAsQA4tPnrzxHLb59vyhdulA6psAMIGhSytvInE8/GieN0jEBagBB6zlNTjREiaM3p+nenj9XBkqnDLgBdWNjwMaAjQF4A1CVHJROEVADUJUclI4JMANQlRyUjikQA1CVHJSOBIgBqEoOSkdCZQNQlRyUjpTKBqAqOSgdKZUNkPyFXURWJQelI6WyAahKDkpHSmUDCFQlB6UjAWKAZPgWreEoHQkQAwhUJQelYwrMAAJVyUHpmAA1gEBVclA6ZcANqBsbA1y//4RftAnH7agH/KJNOOk5m4wbtkCHoLb4RZuYfyxtyzkBBn0hf22AnStBJxg8nxuQvgYWfjD97xlDOkGhPdBsWsvGL0aBPadGVJx5cGr+6XzzXwXa+/C2L2O+MWqyCWqbt1kL2hzR+Tr9x3VGxYU9zyNdGdID01yolrQy33mToKWC1su6TZDpCO5FO4VHZf/GH79encauzQAwAAAAAElFTkSuQmCC' }
  };

  /** 要点前缀的平台小标签；没标平台(旧日志)也归「通用」,不再留裸圆点。 */
  function clPlatHtml(plat) {
    var p = CL_PLAT[plat] || CL_PLAT.all;
    return '<span class="cl-plat" style="color:' + p.color + ';background:' + p.bg + '"><img src="'
      + p.icon + '" alt="">' + p.name + '</span>';
  }

  /** 这一版涉及哪些平台(版本号后面的小图标),固定按 微信 → 抖音 → 小红书 排。
      只认这三个真平台:通用/其他不指明是哪个站,混进去会被当成第四个平台;
      没标平台的旧日志也不进这排(2026-12-10 口径:不猜平台)。 */
  function clPlatSet(r) {
    var plats = (r.notes && r.notes.plats) || [];
    var out = [];
    ['wx', 'dy', 'xhs'].forEach(function (id) {
      if (plats.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id);
    });
    return out;
  }

  /** 单个版本卡片的正文 HTML。render 与 patch 共用，避免两处口径漂移。 */
  function clBodyHtml(r) {
    if (r.notes) {
      var h = '';
      var plats = r.notes.plats || [];
      if (r.notes.summary) h += '<div class="cl-sum">' + clEsc(r.notes.summary) + '</div>';
      if (r.notes.items && r.notes.items.length) {
        h += '<ul class="cl-list">';
        for (var k = 0; k < r.notes.items.length; k++) {
          var p = clSplitItem(r.notes.items[k]);
          var tag = clPlatHtml(plats[k]);
          h += '<li' + (tag ? ' class="has-plat"' : '') + '>' + tag
            + (p.title ? '<b>' + clEsc(p.title) + '</b>' : '') + clEsc(p.detail) + '</li>';
        }
        h += '</ul>';
      }
      return h;
    }
    if (r.loading) return '<div class="cl-miss">读取中…</div>';
    if (r.error) return '<div class="cl-miss">日志拉取失败：' + clEsc(r.error) + '</div>';
    return '<div class="cl-miss">该版本未附日志说明</div>';
  }

  /** 卡片状态：ok / loading / error / missing，用于统计与样式。 */
  function clStateOf(r) {
    if (r.notes) return 'ok';
    if (r.loading) return 'loading';
    if (r.error) return 'error';
    return 'missing';
  }

  /** 只统计已展开版本的结果，未查看的版本不计入读取状态。 */
  function refreshClStatus(elStatus) {
    var ok = 0, missing = 0, err = 0;
    for (var i = 0; i < clShown; i++) {
      var s = clStateOf(clAll[i]);
      if (s === 'ok') ok++;
      else if (s === 'error') err++;
      else if (s === 'missing') missing++;
    }
    var parts = [];
    if (ok) parts.push(ok + ' 个附日志');
    if (missing) parts.push(missing + ' 个未附日志');
    if (err) parts.push(err + ' 个拉取失败');
    elStatus.className = 'cl-status';
    if (!clAll.length) {
      elStatus.textContent = '没能读到任何版本的日志说明';
      return;
    }
    elStatus.textContent = '已展开 ' + clShown + ' / 共 ' + clAll.length + ' 个版本'
      + (parts.length ? ' · ' + parts.join(' · ') : '');
  }

  /** 单张版本卡(#132 从 renderChangelog 抽出:首屏与续展共用同一构建代码)。 */
  function clCardEl(r) {
    var card = document.createElement('section');
    card.className = 'cl-card';
    card.setAttribute('data-cl-tag', r.tag);
    card.setAttribute('data-cl-state', clStateOf(r));
    var picos = clPlatSet(r).map(function (id) {
      return '<img src="' + CL_PLAT[id].icon + '" alt="' + CL_PLAT[id].name + '">';
    }).join('');
    card.innerHTML = '<div class="cl-head">'
      + '<span class="cl-no">' + clEsc(r.tag) + '</span>'
      + (picos ? '<span class="cl-picos">' + picos + '</span>' : '')
      + (r.tag === clCur ? '<span class="cl-now">当前版本</span>' : '')
      + (r.date ? '<span class="cl-date">' + clEsc(clFmtDate(r.date)) + '</span>' : '')
      + '</div>'
      + '<div class="cl-main">' + clBodyHtml(r) + '</div>';
    return card;
  }

  /** 往列表末尾追加下一批卡片,返回本批 tag(供向后台按需拉日志)。 */
  function clAppend(elList, n) {
    var tags = [];
    var end = Math.min(clShown + n, clAll.length);
    for (var i = clShown; i < end; i++) {
      elList.appendChild(clCardEl(clAll[i]));
      tags.push(clAll[i].tag);
    }
    clShown = end;
    return tags;
  }

  /** 列表末尾的提示条:还有存货就提示往下滑,见底了就说见底了。 */
  function clMoreNote(elList) {
    var note = elList.querySelector('[data-cl-more]');
    if (!note) {
      note = document.createElement('div');
      note.className = 'cl-more';
      note.setAttribute('data-cl-more', '');
    }
    note.textContent = clShown >= clAll.length
      ? '已经到最早的版本了'
      : '继续向下滑动，展开更早的版本（每次 ' + CL_PAGE_SIZE + ' 个）';
    elList.appendChild(note);          // appendChild 会把它挪到当前末尾
  }

  /** 滑到底 → 再展开一批,并向后台按需拉这批版本的日志(#132)。 */
  function clLoadMore(elStatus, elList) {
    if (!clAll.length || clShown >= clAll.length) return;
    var now = Date.now();
    if (now - clLastMoreAt < 150) return;    // 滚动事件高频,防抖
    clLastMoreAt = now;
    var tags = clAppend(elList, CL_PAGE_SIZE);
    clMoreNote(elList);
    refreshClStatus(elStatus, elList);
    if (clPort && tags.length) {
      try { clPort.postMessage({ cmd: 'more', tags: tags }); } catch (e) { /* 断了就算了 */ }
    }
  }

  /** 浅拷贝一个版本条目(#132):done 快照归调用方所有,我们持有自己的副本;
   *  之后 patch 原地替换 clAll 元素,也不会动到别人的数据。 */
  function clCloneItem(r) {
    return {
      tag: r.tag, date: r.date,
      notes: r.notes ? {
        summary: r.notes.summary, items: (r.notes.items || []).slice(), plats: (r.notes.plats || []).slice()
      } : null,
      loading: !!r.loading, error: r.error || '', missing: !!r.missing, fromCache: !!r.fromCache
    };
  }

  function renderChangelog(elStatus, elList, data) {
    clAll = (data.items || []).map(clCloneItem);
    clShown = 0;
    clCur = 'v' + (data.localVersion || VER);
    clWebUrl = data.webUrl || '';
    elList.innerHTML = '';
    clAppend(elList, data.pageSize || CL_PAGE_SIZE);
    clMoreNote(elList);
    var foot = document.createElement('div');
    foot.className = 'cl-foot';
    foot.innerHTML = '以上是每个版本的主要变化，完整记录见 <a data-cl-gitee>仓库发布页</a>。';
    foot.querySelector('a').addEventListener('click', function () {
      if (clWebUrl) {
        try { window.open(clWebUrl, '_blank'); } catch (e) { /* 页面拦就拦了 */ }
      }
    });
    elList.appendChild(foot);
    refreshClStatus(elStatus, elList);
  }

  /**
   * 单版结果到达 → 先更新全量数据,再就地替换那张卡(2026-11-06,#132 调整)。
   * 为什么不用整表重绘:68 张卡整表重绘会丢滚动位置、也让「边拉边补」
   * 看起来一直在闪。按 tag 定位单卡替换;未展开的版本只更新 clAll,
   * 等滑到它时按最新数据渲染。
   */
  function patchChangelog(elStatus, elList, m) {
    var tag = String(m.tag || '');
    if (!tag) return;
    var idx = -1;
    for (var i = 0; i < clAll.length; i++) {
      if (clAll[i].tag === tag) { idx = i; break; }
    }
    if (idx < 0) return;
    clAll[idx] = {
      tag: tag,
      date: clAll[idx].date,
      notes: m.notes || null,
      loading: false,
      error: m.error || '',
      missing: !!m.missing
    };
    var cards = elList.querySelectorAll('.cl-card');
    var card = null;
    for (var j = 0; j < cards.length; j++) {
      if (cards[j].getAttribute('data-cl-tag') === tag) { card = cards[j]; break; }
    }
    if (!card) { refreshClStatus(elStatus, elList); return; }
    card.setAttribute('data-cl-state', clStateOf(clAll[idx]));
    var body = card.querySelector('.cl-main');
    if (body) body.innerHTML = clBodyHtml(clAll[idx]);
    refreshClStatus(elStatus, elList);
  }

  /* ---------- 开 / 关 ---------- */
  function open(mode) {
    // 2026-10-13：上次提交完留下的「反馈已提交」页在这里收回。
    // 面板是常驻页面里的，不刷新标签页就永远不会自己复位（用户实测：
    // 关掉面板、关掉浏览器窗口后再点反馈，看到的还是那张成功页）。
    if (isDoneShown()) resetForm();
    if (!state.submitting) restoreDraft();
    resetChecks();         // 勾选项每次打开都恢复默认勾选（#107）——
                           // 只靠 resetForm 不够：那条路只有「成功页出现后」才走，
                           // 取消勾选→关面板→再开（不经提交）也必须回到默认。
    refreshSum();          // 轨迹/报错 + 页面元素数随页面状态变，每次打开刷新一行
    // 上一次点开过的预览也收回 —— 勾选都复位了，内容却还摊着会显得没对齐
    elDiagBox.hidden = true;
    elDiagView.textContent = '查看';
    previewOn = false;
    // 双 Tab(#106 迭代):每次打开都明确落位 —— 缺省「反馈」,
    // 弹窗「更新日志」入口经 dyc:fbToggle mode:'changelog' 落在日志页。
    setTab(mode === 'changelog' ? 'changelog' : 'feedback');
    panel.classList.remove('closing');
    panel.style.display = 'flex';
  }
  function close() {
    if (clPort) clCleanup(clPort);   // 日志拉取若还在飞,断开 Port,别拖着后台常驻
    panel.classList.add('closing');
    setTimeout(function () {
      panel.style.display = 'none';
      panel.classList.remove('closing');
    }, 170);
  }
  $('[data-x]').addEventListener('click', close);

  /* ---------- 诊断信息（2026-10-13 新增 · 反馈诊断包第 3 层入口） ----------
     用户评审口径：面板显示这一行、**默认勾选**、可取消、可展开查看将要发出的内容。
     采集内核是 src/content/diag.js（window.__dycDiag）。它有可能不在场 ——
     扩展刚更新完、页面还开着的旧标签页就是这种情况（manifest 只在页面加载时注入，
     后台注入面板时会补一份，但补不上时不能假装采集成功）。所以这里如实提示。 */

  function diagApi() { return window.__dycDiag || null; }

  function shotMeta() {
    return state.shots.map(function (s) {
      var m = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(s.dataURI || '');
      return {
        from: s.from || 'unknown',          // capture 拍屏 / paste 粘贴 / file 选文件
        fmt: m ? m[1] : 'unknown',          // 真实格式：拍屏是 jpeg，粘贴进来的可能是 png
        w: s.w || 0,
        h: s.h || 0,
        kb: Math.round(((s.dataURI || '').length * 0.75) / 1024)
      };
    });
  }

  /** 汇总行（2026-11-30 合并）：轨迹/报错 + 页面元素数，一眼知道将带上多少 */
  function refreshSum() {
    var d = diagApi();
    if (!d) { elDiagSum.textContent = '采集内核未就绪'; return; }
    var parts = [];
    if (typeof d.countText === 'function') parts.push(d.countText());
    if (typeof d.domCountText === 'function') parts.push(d.domCountText());
    elDiagSum.textContent = parts.join(' · ') || '采集内核未就绪';
  }

  /** 采集诊断快照 → Promise<对象|null>；任何失败都 resolve(null)，绝不阻断提交 */
  function collectDiag(want) {
    return new Promise(function (resolve) {
      if (!want) return resolve(null);
      var d = diagApi();
      if (!d || typeof d.snapshot !== 'function') return resolve(null);
      var fin = false;
      var timer = setTimeout(function () { done(null); }, 1500);   // 采集超时也要能提交
      function done(v) {
        if (fin) return;
        fin = true;
        clearTimeout(timer);
        resolve(v);
      }
      var extra = { shots: shotMeta() };
      function go() { d.snapshot(extra).then(done, function () { done(null); }); }
      // 后台错误单独取一份并进来 —— 后台是另一个上下文，页面侧看不见它的异常
      try {
        chrome.runtime.sendMessage({ type: 'dyc:diagCollectSW' }, function (res) {
          if (!chrome.runtime.lastError && res && res.ok && res.errors && res.errors.length) {
            extra.swErrors = res.errors;
          }
          go();
        });
      } catch (e) { go(); }
    });
  }

  /* ---------- 问号说明（2026-11-30 新增） ----------
     用户定：反馈人不需要看懂两个勾选项，只需要知道「大概会获取什么」。
     所以只留一枚问号，点开内联说明；不需要勾选、不需要二次确认。 */
  elDiagHelp.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    setTip(elDiagTip.hidden);
  });
  elDiagHelp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setTip(elDiagTip.hidden);
    }
  });

  /* ---------- 合并预览（2026-11-30） ----------
     原先是「诊断」「页面结构」两个查看按钮；合并后一个「查看」，
     两段按「【诊断信息】/【页面结构】」分节展示，实际发送的内容一眼可查。
     知情权是 2026-10-22 定下的口径，合并按钮不等于取消它。 */
  var previewOn = false;
  elDiagView.addEventListener('click', function () {
    if (previewOn) {
      elDiagBox.hidden = true;
      previewOn = false;
      elDiagView.textContent = '查看';
      return;
    }
    var d = diagApi();
    if (!d) {
      showMsg('诊断采集内核未在当前页面生效（通常是扩展刚更新、页面还没刷新），本条将不带诊断信息', 'err');
      return;
    }
    elDiagView.textContent = '读取中…';
    Promise.all([collectDiag(true), collectDomStruct(true)]).then(function (got) {
      var diagSnap = got[0];
      var domSnap = got[1];
      if (!diagSnap && !domSnap) {
        elDiagView.textContent = '查看';
        showMsg('诊断信息读取失败', 'err');
        return;
      }
      var parts = ['【诊断信息】'];
      parts.push(diagSnap ? JSON.stringify(diagSnap, null, 2) : '（未取到）');
      parts.push('');
      parts.push('【页面结构】');
      parts.push(domSnap ? d.domTreeText(domSnap) : '（未取到）');
      elDiagBox.textContent = parts.join('\n');
      elDiagBox.hidden = false;
      previewOn = true;
      elDiagView.textContent = '收起';
    });
  });

  /** 采集页面结构 → Promise<对象|null>；任何失败都 resolve(null)，绝不阻断提交 */
  function collectDomStruct(want) {
    return new Promise(function (resolve) {
      if (!want) return resolve(null);
      var d = diagApi();
      if (!d || typeof d.domStructure !== 'function') return resolve(null);
      d.domStructure().then(function (r) {
        resolve(r && r.ok ? r : null);
      }, function () { resolve(null); });
    });
  }

  /* ---------- 提交（交后台转发） ---------- */
  // 2026-10-12 修：面板不再自己调云 SDK。
  // 原因：content script 发出的 fetch 以「宿主页面」为源、受 CORS 约束，而云端网关
  // 不响应 OPTIONS 预检（实测 403 且不回 Access-Control-Allow-*），SDK 又必然带
  // application/json + 自定义头两个非简单头 → 一定触发预检 → 页面内直连必然被拦。
  // 所以把记录整条发给后台，由后台（有 host_permissions，跨源不受此限）写入。
  // 截图的 base64 会一起过消息通道；单张已在前面压到 ≤4MB。
  elSubmit.addEventListener('click', function () {
    if (state.submitting) return;
    var content = $('[data-content]').value.trim();
    if (!content) return showMsg('请先填写问题描述', 'err');
    if (content.length < 5) return showMsg('描述太短啦,至少写 5 个字,越具体越容易处理', 'err');
    if (new Set(content.split('')).size < 4) return showMsg('请描述具体内容,不要重复同一个字符哦', 'err');
    // 2026-10-13 用户定：连发间隔由 10 分钟收紧到 10 秒 —— 只为挡住误触连点，
    // 不再长时间禁止（10 分钟对「漏写了一句话想补发」太苛刻）。
    var lastTs = 0;
    try { lastTs = Number(localStorage.getItem('dyc_fb_last') || 0); } catch (e) {}
    if (Date.now() - lastTs < 10 * 1000) {
      var left = Math.ceil((10 * 1000 - (Date.now() - lastTs)) / 1000);
      return showMsg('刚提交过一条,请 ' + left + ' 秒后再发', 'err');
    }

    state.submitting = true;
    elSubmit.disabled = true;
    showMsg('正在提交…');

    function fail(text) {
      state.submitting = false;
      elSubmit.disabled = false;
      showMsg('提交失败:' + text, 'err');
    }

    // 诊断包与页面结构在这里采集：**同一个勾**说了算（2026-11-30 合并）；
    // 采不到 / 超时都不阻断提交 —— 反馈本身永远优先。
    // 两项并行采集（诊断 1.5s / 结构 3s 各有超时，总等待取最坏一项）。
    var wantAttach = !!(elDiagCk && elDiagCk.checked);
    Promise.all([
      collectDiag(wantAttach),
      collectDomStruct(wantAttach)
    ]).then(function (got) {
      var diagSnap = got[0];
      var domSnap = got[1];
      var rec = {
        type: state.type,
        content: content,
        contact: $('[data-contact]').value.trim() || null,
        version: VER || null,
        browser: navigator.userAgent,
        screenshot_data: state.shots.length ? state.shots[0].dataURI : null,
        screenshot_data2: state.shots.length > 1 ? state.shots[1].dataURI : null,
        screenshot_data3: state.shots.length > 2 ? state.shots[2].dataURI : null,
        // 邮件用缩略图（2026-10-13 新增列）：日报靠这三列把图内嵌进邮件正文，
        // 原图太大（单张 base64 可达 40 万字符）邮件根本承载不了。
        screenshot_thumb1: state.shots[0] ? (state.shots[0].thumb || null) : null,
        screenshot_thumb2: state.shots[1] ? (state.shots[1].thumb || null) : null,
        screenshot_thumb3: state.shots[2] ? (state.shots[2].thumb || null) : null
      };
      // 诊断快照（2026-10-13 新增）：取消勾选时整条**不带**这个字段，
      // 让云端的 diag 保持默认空对象，一眼能看出「这条没带体检报告」。
      if (diagSnap) rec.diag = diagSnap;
      // 页面结构（2026-10-22 新增）：取消勾选时整条不带这个字段（同 diag 口径）
      if (domSnap) rec.page_structure = domSnap;

      try {
        chrome.runtime.sendMessage({ type: 'dyc:submitFeedback', record: rec }, function (res) {
          if (chrome.runtime.lastError) return fail(chrome.runtime.lastError.message || '扩展连接已断开');
          if (!res || !res.ok) return fail((res && res.error) || '未知原因');
          try { localStorage.setItem('dyc_fb_last', String(Date.now())); } catch (e) {}
          clearDraft();
          // 2026-10-14 用户定（**推翻 10-13 的「清空 + 保留可继续写」**）：
          // 「反馈功能反馈完就显示反馈结果，然后应该关掉而不是切入新的反馈页面」。
          // 成功页停 1.2 秒给出「已提交」的确认感，随后整体收起；
          // 表单在后台静默复位，下次点开（open() 里对 isDoneShown() 同样复位）是干净的。
          $('[data-form]').style.display = 'none';
          $('[data-foot]').style.display = 'none';
          $('[data-done]').style.display = 'block';
          setTimeout(function () {
            if (elMsg.textContent === '反馈已提交，草稿清理失败') return;
            resetForm();
            close();
          }, 1200);
        });
      } catch (e) {
        // 扩展刚被更新/重载时，页面里旧注入的脚本会失去消息通道，同步抛错
        fail('扩展已更新，请刷新页面后重试');
      }
    });
  });

  /* ---------- 启动 ---------- */
  restoreDraft();
  // 首次注入走的是这条启动路径（不是 open()）：这里不刷一次，汇总行就是空白。
  // 实测踩到过 —— 用户点反馈看到的第一眼就是空的，只有二次点开才有内容。
  refreshSum();
  panel.style.display = 'flex';

  // 二次唤起:popup 再点「反馈」时,background 先发本消息试探;
  // 已注入则这里直接展开(抛"已打开"错误让 SW 判定走 sendMessage 成功路径)。
  chrome.runtime.onMessage.addListener(function (msg, s, sendResponse) {
    if (msg && msg.type === 'dyc:fbToggle') {
      open(msg.mode);
      sendResponse({ ok: true });
    }
    return false;
  });

  window.__dycFeedbackPanel = {
    toggle: function (show) {
      if (show) open();
      else panel.style.display = panel.style.display === 'none' ? (open(), '') : close();
    },
    open: open,
    close: close
  };
})();
