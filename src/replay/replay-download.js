/**
 * 直播回放下载 · 主流程
 * ============================================================
 * 抖音直播复盘与小红书运营版直播大屏共用的回放下载流程。
 *   原先还打算在电商罗盘直播大屏专业版也做下载，用户 2026-10-18 改了口径：
 *   **大屏不做下载**，只在播放器下方放一枚「跳转直播服务平台」。
 *   那一枚按钮由 replay-link.js 负责，不加载本文件（省掉 400KB 转封装库）。
 *
 * 【用户定的三条硬要求（2026-10-18）】
 *   ① 视频右上角一枚「下载回放」按钮；
 *   ② **整场一个文件**，不要一段一段；
 *   ③ 文件名含平台和开播时间，例如 `抖音_直播回放_2026.10.18_20点13分`；
 *   ④ 点击后**先出确认卡**（场次 / 时长 / 体积 / 清晰度 / 文件名），确认再下。
 *
 * 【「整场」到底靠什么保证 —— 这是本文件的核心，改动前务必读懂】
 *   判定「整场」的标准只有一条：
 *   **清单覆盖的总时长 ÷ 本场直播时长 ≥ 99%**。
 *
 *   候选清单按可靠性排序：
 *     ① VOD 清单（有 #EXT-X-ENDLIST）且总时长最长 —— 一次就是全场，最可靠；
 *     ② master 清单 → 取最高码率子清单，再按 ① 判；
 *     ③ 直链 MP4（少数场次平台直接给一个文件）—— 天然整场。
 *   全部候选都拉一遍清单、算时长，取最长的那条。这比「认 URL 特征」稳：
 *   平台改域名、改参数名都不影响。
 *
 *   ⚠️ **不做「边播边录」**。那需要用户把整场拖一遍，2 小时的直播要陪坐 2 小时。
 *      本文件的下载耗时只与网速有关，与用户有没有播放无关。
 *
 * 【为什么清单要「等一会儿再判」】
 *   播放器往往是先请求 master、再请求子清单，两条请求间隔几百毫秒。
 *   点按钮的瞬间可能只看到 master。所以点下去先等最多 3 秒（有新媒体地址
 *   就提前结束），把候选收齐再评估，避免「急着下，下了个 720p 半场」。
 *
 * 【安全与边界（写进代码，防止以后被越推越远）】
 *   · 只下**当前页面对应的这一场**，不做列表批量、不跟到别的 roomId；
 *   · 只存**当前账号有权观看**的内容，不做去水印、不改画面、不生成分享链接；
 *   · 一次只跑一个任务（第二个任务会提示「已有下载在进行」）。
 */
(function () {
  'use strict';

  var W = window.__DYC_REPLAY_WRITER__;
  var UI = window.__DYC_REPLAY_UI__;
  var M3 = window.__DYC_M3U8__;
  var NET = window.__DYC_REPLAY_NET__;
  var META = window.__DYC_REPLAY_META__;
  // 防误点守护（关页确认 / 顶栏拦截 / 标题进度）是 2026-10-21 新增的软依赖：
  // 它缺席时下载本身必须照常能跑，所以不进下面的硬依赖检查。
  var GUARD = window.__DYC_REPLAY_GUARD__ || null;

  if (!W || !UI || !M3 || !NET || !META) return;   // 依赖缺失：静默退出，不报错刷屏

  var CONC_MIN = 2;             // 撞限流后最多退到 2 条，再少就太慢
  var CONC_START = 3;           // 起点与旧版一致（已验证不触发平台校验），不冒进
  var CONC_MAX = 10;            // 2026-10-21 用户要「实打实提速」：抖音 CDN 走 HTTP/2，
                                // 单连接多路复用，「同源 6 连接」是 HTTP/1.1 时代的限制，
                                // 不再构成天花板 —— 提到 10 实打实抢带宽；撞限流
                                // (429/503/509) 自动降档 + 冷却的保险丝仍在，见 doWrite。
  var CONC_UP_AFTER = 6;        // 连续成功这么多片才试探 +1（原 12：从 3 爬到 10 要
                                // 84 片 ≈ 两三分钟，太磨叽；6 片/次 ≈ 一分钟到位，
                                // 升猛了有降档保险丝兜底）
  var CONC_COOLDOWN = 90000;    // 撞过限流后 90 秒内不再升档
  var BUFFER_MAX = 12;          // 「已发出未消费」的分片上限（领先写入指针的最大距离）。
                                // TS 片约 2~4MB，12 片 ≈ 30~50MB 内存峰值，可接受；
                                // 再大只会白白攒内存，再小写盘一慢就饿着网络。
  var BUFFER_BYTES = 32 * 1024 * 1024; // 收包缓存预算；当前顺序片必须能继续，避免互等
  var BUFFER_RESERVE = 2 * 1024 * 1024; // 首片大小未知时的请求预留量
  var PREP_MS = 6000;           // 所有候选共享的准备时限
  var RETRY_BASE_MS = 60000;    // 自动重试的首次等待（用户 2026-11-21 反馈 30 秒太密）
  var RETRY_MAX_MS = 300000;    // 连续失败的等待上限，避免无限翻倍
  /* 自动重试默认开（用户 2026-11-30 定）：下载一开始就勾上，断连或限速后自己从断点续。
   * 这个开关只活在「本页 · 本次下载」：不写 chrome.storage、不发消息广播，
   * 所以同时开着几个下载页，各勾各的互不牵连；刷新或重开页面一律回到默认开启。 */
  var AUTO_RETRY_DEFAULT = true;
  var CONC_PROBE_MS = 20000;    // 小红书重试恢复后的单路探活时长，期内不升档
  var SEG_RETRY = 3;            // 单片最多重试次数
  var SEG_IDLE_MS = 12000;      // 单片连续无数据才超时，持续收包的大分片不会被打断
  var CONC_SAMPLE_MS = 4000;    // 用真实吞吐量评估升档效果
  var CONC_PAUSE_MS = 15000;    // 升档无收益时退回并稍后再试
  var GATHER_MS = 3000;         // 收候选的最长等待
  var MIN_COVERAGE = 0.99;      // 「整场齐了」的门槛
  var WARN_COVERAGE = 0.5;      // 低于此值视为明显不是整场，禁止下载
  var SPEED_WIN_MS = 2000;      // 两秒滑动窗，兼顾稳定与对断流的响应
  var UI_REFRESH_MS = 500;      // 用户要求更快看到速度与剩余时间变化

  /* ---------- 下载中防误点（2026-10-21 用户需求）----------
   * 用户原话：正在下载时不小心点到其他网页或同网页的其他分页，
   * 要防止误点，不然下载就白费了。四道防线：
   *   ① 关页 / 刷新 / 真跳转 → GUARD.begin 挂 beforeunload 弹系统确认框；
   *   ② 顶栏切分页 → GUARD 在捕获阶段 confirm（见 replay-guard.js）；
   *   ③ 标签页标题实时进度 → GUARD.progress，防「忘了自己在下载」；
   *   ④ 停滞自检 → 切到后台被内核挂起（360 这类省电策略）或断网时，
   *      下载会「活着但不动」，用户根本无从发现。超过 STALL_MS 无进展
   *      就主动停掉并把状态报出来，按钮复位，不再让人对着卡死的进度猜。
   * 另有 BUSY_KEY：sessionStorage 记「正在下载」。真导航（刷新 / 跳转）
   * 会杀掉下载但留着这个标记 —— 回来时据此报「上次下载未完成」，
   * 不然用户回来只看到一枚安静的按钮，根本不知道刚才白下了。 */
  var STALL_MS = 30000;         // 网络收包和写盘均无进展才判停滞
  var STALL_CHECK_MS = 10000;   // 停滞巡检周期
  var BUSY_KEY = '__dycReplayBusy';

  var flags = {};
  var state = {
    running: false,
    reading: false,
    control: null,
    aborted: false,
    session: null,            // 已解析好的下载计划（点过一次就复用，避免重复拉清单）
    dlName: null              // 当前下载的文件名（含扩展名）：按钮壳重建时恢复进度卡用
  };

  /* ==========================================================
   * 一、页面判定
   * ========================================================== */

  /**
   * 是不是「直播服务平台」的回放复盘页。
   *
   * 两个域名都算（用户 2026-10-18 反馈：在直播服务平台上没看到下载按钮）：
   *   · anchor.douyin.com  —— 主播后台，复盘页在 /anchor/review
   *   · liveservice.douyin.com/… —— 直播服务平台主站，跳转按钮就是去这里。
   *     这一站首页是门户导航（没有回放），所以只在**路径像复盘页**或
   *     **页面上已经有 video** 时才认，免得在门户上凭空多一枚按钮。
   *
   * ⚠️ anchor 侧用 `location.href` 判（不是 pathname）：平台这套后台既用过
   *    路径路由，也可能把视图挂在 hash 上，只看 pathname 会漏。
   *    `/anchor/review` 这个片段在 anchor 域里够特异，不会误伤别的页面。
   */
  function pageKind() {
    var h = location.hostname;
    // href 优先；个别环境（离线自测桩 / 受限上下文）拿不到 href 就退回 pathname
    var href = location.href || location.pathname || '';
    var patterns = window.DYC_PAGE_PATTERNS;
    if (patterns && patterns.xhsReplayPage && patterns.xhsReplayPage.test(href)) return 'xhs';
    if (h === 'anchor.douyin.com') {
      if (/\/anchor\/review/i.test(href)) return 'anchor';
      return '';
    }
    if (h === 'liveservice.douyin.com') {
      if (/review|replay|playback/i.test(href)) return 'anchor';
      if (document.querySelector('video')) return 'anchor';
    }
    return '';
  }

  var XHS_PLAYER = '.video-area';

  function xhsSessionHeader() {
    var area = document.querySelector(XHS_PLAYER);
    var info = document.querySelector('.live-databoard-menu .live-info');
    if (!area || !area.getClientRects().length || !info) return '';
    var text = info.textContent.trim();
    return /^已结束/.test(text) ? text : '';
  }

  function xhsRoomId() {
    var id = new URL(location.href).searchParams.get('roomId');
    return /^\d+$/.test(id || '') ? id : '';
  }

  /* 开关按平台独立（2026-12-13 用户令）：
   *   抖音页只认 dyReplayDownload，小红书页只认 xhsReplayDownload。
   *   没有对应新键时退回旧键 replayDownload —— 覆盖两种现场：
   *   ① 老存档尚未经 dycNormalizeFlags 迁移；
   *   ② 离线自测只注入了旧键。
   * 一旦新键存在就以新键为准，绝不让旧键盖掉用户在新开关上的选择。 */
  function flagOn(kind) {
    var key = kind === 'xhs' ? 'xhsReplayDownload' : 'dyReplayDownload';
    if (flags[key] !== undefined) return flags[key] !== false;
    return flags.replayDownload !== false;
  }

  function enabled() {
    var kind = pageKind();
    if (!kind) return false;
    if (!flagOn(kind)) return false;
    return kind === 'xhs' ? !!(xhsRoomId() && xhsSessionHeader()) : true;
  }

  /* ==========================================================
   * 二、本场时间 / 时长 / 文件名
   *
   * 这三件事全部委托 replay-meta.js —— 它们都是「从页面文本抠字」，
   * 错一个字就全错（文件名错、整场基准错），所以单独一个文件配逐条自测。
   * 下载流程从当前页面类型补上文件名的平台前缀。
   * ========================================================== */

  function readSessionDuration() { return META.sessionDuration(); }

  function pad2(n) { return META.pad2(n); }

  /* ==========================================================
   * 三、收候选清单 → 解析 → 选出「最像整场」的那一条
   * ========================================================== */

  // 音频专用清单的常见命名：页面播放器常把音轨单列一条（audio.m3u8 / only_audio=1）
  var AUDIO_URL_RE = /(?:^|[\/_.\-=])(?:audio|audio_only|audioonly|only_audio|onlyaudio|aac|music)(?:[\/_.\-?&=]|$)/i;

  function looksAudioUrl(u) { return AUDIO_URL_RE.test(String(u || '')); }

  function sleep(ms, signal) {
    return new Promise(function (resolve, reject) {
      function abort() {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', abort);
        reject(new Error('已取消'));
      }
      var timer = setTimeout(function () {
        if (signal) signal.removeEventListener('abort', abort);
        resolve();
      }, ms);
      if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort);
      }
    });
  }

  /** 等新媒体地址出现（最多 GATHER_MS），让候选收齐一点 */
  function gather() {
    return new Promise(function (resolve) {
      var done = false;
      var un = NET.watch(function () { /* 只用来提前结束等待 */ if (!done) { done = true; } });
      var startedAt = Date.now();
      (function tick() {
        if (done || Date.now() - startedAt >= GATHER_MS) {
          un();
          resolve();
          return;
        }
        setTimeout(tick, 250);
      })();
    });
  }

  /**
   * 评估一条候选：拉清单、算总时长、抓档位信息。
   * 空清单返回 null，请求异常保留给上层诊断。
   */
  function evaluate(cand, signal) {
    if (cand.kind === 'mp4') {
      return NET.headSize(cand.url, { signal: signal }).then(function (size) {
        return {
          url: cand.url, type: 'mp4', total: 0, segments: [],
          bytes: size, quality: '原始文件', vod: true, key: null, map: null
        };
      });
    }
    if (cand.kind === 'dash') return Promise.resolve(null);   // DASH 暂不支持

    return M3.load({ fetchText: function (url) {
      return NET.fetchText(url, { timeoutMs: PREP_MS, signal: signal });
    } }, cand.url).then(function (r) {
      if (!r || r.kind !== 'media') return null;
      if (!r.segments.length) return null;
      var v = pickVariant(r.variants, r.picked);
      return {
        url: cand.url,
        type: 'hls',
        total: r.total,
        segments: r.segments,
        map: r.map,
        key: r.key,
        unsupported: r.unsupported,
        vod: r.vod,
        variants: r.variants || null,
        picked: r.picked || null,
        quality: qualityText(r.variants, r.picked),
        // 码率 / 分辨率：候选之间比「清晰度」用（原来只比时长，会挑到低码率档）
        bandwidth: v ? v.bandwidth : 0,
        height: v ? v.height : 0,
        // 纯音频候选：URL 叫 audio / 只有一档且 CODECS 是 mp4a.*
        audioOnly: looksAudioUrl(cand.url) || (!!v && v.video === false),
        videoCodec: v ? (v.video ? 'video' : 'audio') : '',
        bytes: 0
      };
    }).catch(function (err) { return { readError: err }; });
  }

  /** 取 picked 对应的档位（找不到就取最高档） */
  function pickVariant(variants, picked) {
    if (!variants || !variants.length) return null;
    for (var i = 0; i < variants.length; i++) {
      if (variants[i].url === picked) return variants[i];
    }
    return variants[0];
  }

  function qualityText(variants, picked) {
    if (!variants || !variants.length) return '页面默认';
    var v = pickVariant(variants, picked);
    var s = v.height ? (v.height + 'P')
      : (v.bandwidth ? Math.round(v.bandwidth / 1000) + ' kbps' : '页面默认');
    if (variants.length > 1) {
      // 口径跟着选档规则走（2026-10-19 改为「分辨率优先」）：
      // 别再说「已取最高 H.264 档」—— 1080p 的 HEVC 现在也算最高档，
      // 那句话会让人以为自己拿到的是降级版本。
      var topH = 0;
      for (var i = 0; i < variants.length; i++) {
        topH = Math.max(topH, variants[i].height || 0);
      }
      var isTop = (v.height || 0) >= topH;
      s += '（共 ' + variants.length + ' 档，' + (isTop ? '已取最高清晰度' : '还有更高档') + '）';
    }
    return s;
  }

  /**
   * 从所有候选里挑最好的一条。
   * 排序优先级：① 有 VOD 标记 ＞ 没有；② 总时长更长者优先。
   * 注意：**必须先把候选全部评估完再排序** —— 先到的不一定是最全的，
   * 先到先得正是「只下了前半场」这类问题的根源。
   */
  /**
   * 从所有候选里挑最好的一条。
   * 排序优先级：① 有 VOD 标记 ＞ 没有；② 总时长更长者优先。
   *
   * ⚠️ 两个刻意的设计：
   *   1. **必须先把候选全部评估完再排序** —— 先到的不一定是最全的，
   *      「先到先得」正是「只下了前半场」这类问题的根源。
   *   2. 返回 `{ best, unsupported }` 而不是单个对象：当所有候选都因
   *      「加密方式不支持」被筛掉时，必须把那条原因**带出来**给用户看，
   *      而不是笼统说一句「读不出清单」—— 用户会反复重试一个永远不成功的操作。
   */
  function pickBest(cands) {
    if (!cands.length) return Promise.resolve({ best: null, ranked: [], unsupported: '' });
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timedOut = false;
    var deadline = ctl ? setTimeout(function () {
      timedOut = true;
      ctl.abort();
    }, PREP_MS) : 0;
    return Promise.all(cands.map(function (c) {
      return evaluate(c, ctl ? ctl.signal : undefined).then(function (r) {
        if (r) r.firstSeen = c.t;
        return r;
      });
    })).then(function (rs) {
      clearTimeout(deadline);
      var ok = rs.filter(function (r) {
        return r && r.segments && r.segments.length && !r.unsupported;
      });
      var direct = rs.filter(function (r) { return r && r.type === 'mp4'; });

      // 被「加密方式不支持」挡掉的，留一条原因
      var blocked = rs.filter(function (r) { return r && r.unsupported; });
      var reason = blocked.length ? blocked[0].unsupported : '';

      if (!ok.length) {
        var only = direct.length ? direct[0] : null;
        var failed = rs.find(function (r) { return r && r.readError; });
        return { best: only, ranked: only ? [only] : [], unsupported: reason,
                 readError: failed && failed.readError, timedOut: timedOut };
      }

      /* 排序口径（2026-10-18 改）：**先保画面，再保清晰度，最后才看时长**。
         原来只比「有无 VOD」和「总时长」—— 纯音频清单的时长同样覆盖整场，
         会跟视频流打平，然后按候选到达顺序胜出 ⇒ 用户下到没画面的文件。
         现在：带画面的 > 时长更全 > 码率更高 > 分辨率更高。 */
      ok.sort(function (a, b) {
        if (!!a.audioOnly !== !!b.audioOnly) return a.audioOnly ? 1 : -1;
        if (a.vod !== b.vod) return a.vod ? -1 : 1;
        if ((a.bandwidth || 0) !== (b.bandwidth || 0)) return (b.bandwidth || 0) - (a.bandwidth || 0);
        if ((a.height || 0) !== (b.height || 0)) return (b.height || 0) - (a.height || 0);
        return b.total - a.total;
      });
      return { best: ok[0], ranked: ok, unsupported: reason };
    });
  }

  /* ==========================================================
   * 三·五、这条流到底有没有画面（2026-10-18 用户实测踩坑后补）
   *
   * 用户报：「几百兆、没有图像，全是声音」。两种成因都很现实：
   *   ① 页面播放器把音轨单列一条清单，被我们当成主候选（时长同样覆盖整场）；
   *   ② 视频是 **H.265（HEVC）**，而 mux.js 只认 H.264 —— 转封装时视频轨被整条丢掉，
   *      输出只剩音频，文件自然只有几百兆。
   * 所以选流之后、出确认卡之前，先抓 128KB 看一眼真实轨道：
   *   · 纯音频 → 换下一条候选，全都不行就明确报错（绝不给人一个没画面的文件）；
   *   · H.265（且是 TS）→ 换 H.264 候选，换不到就拦下并说明原因；
   *   · H.265 但源是 fMP4 → 直通字节即可，画面正常，放行。
   * 探不到（分片加密、CDN 不认 Range）一律不拦 —— 宁可照旧，也不能把能下的拦死。
   * ========================================================== */

  var PROBE_BYTES = 131072;     // 128KB：够覆盖 TS 的 PMT 或 fMP4 的 moov
  var PROBE_TOP = 3;            // 最多探前 3 条候选，别每条都拉一次

  /** 在字节里找 ASCII（只扫前 limit 字节，避免整片遍历） */
  function findAscii(buf, s, limit) {
    var n = Math.min(buf.length, limit == null ? buf.length : limit) - s.length;
    var c0 = s.charCodeAt(0);
    for (var i = 0; i <= n; i++) {
      if (buf[i] !== c0) continue;
      var j = 1;
      for (; j < s.length; j++) if (buf[i + j] !== s.charCodeAt(j)) break;
      if (j === s.length) return i;
    }
    return -1;
  }

  /**
   * TS：读 PMT 的 stream_type。
   *   0x1B=H.264 / 0x24=H.265 / 0x0F=AAC / 0x11=LATM / 0x03·0x04=MPEG 音频
   * @returns {?{container, video, audio}}
   */
  function tsTracks(buf) {
    var n = buf.length;
    var start = -1;
    for (var i = 0; i + 188 * 2 < n && i < 188 * 4; i++) {
      if (buf[i] === 0x47 && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) { start = i; break; }
    }
    if (start < 0) return null;

    var out = { container: 'ts', video: '', audio: false };
    for (var p = start; p + 188 <= n; p += 188) {
      if (buf[p] !== 0x47) continue;
      if (!(buf[p + 1] & 0x40)) continue;              // 只认 payload_unit_start
      var afc = (buf[p + 3] >> 4) & 0x3;
      if (afc === 0 || afc === 2) continue;            // 无 payload（纯调整字段/空包）
      var off = p + 4;
      if (afc === 3) off += 1 + buf[p + 4];
      if (off + 3 >= p + 188) continue;
      var sec = off + 1 + buf[off];                    // 跳过 pointer_field
      if (sec + 12 > p + 188) continue;
      if (buf[sec] !== 0x02) continue;                 // table_id 0x02 = PMT
      var secLen = ((buf[sec + 1] & 0x0f) << 8) | buf[sec + 2];
      var pil = ((buf[sec + 10] & 0x0f) << 8) | buf[sec + 11];
      var q = sec + 12 + pil;
      var end = Math.min(sec + 3 + secLen - 4, p + 188);   // 去掉 CRC32
      while (q + 5 <= end) {
        var st = buf[q];
        var esLen = ((buf[q + 3] & 0x0f) << 8) | buf[q + 4];
        if (st === 0x1b) out.video = 'h264';
        else if (st === 0x24) out.video = out.video || 'h265';
        else if (st === 0x0f || st === 0x11 || st === 0x03 || st === 0x04) out.audio = true;
        q += 5 + esLen;
      }
      return out;                                      // 一张 PMT 就够
    }
    return null;
  }

  /** fMP4 / MP4：看 moov 里的 handler 与采样描述（avc1 / hvc1 / soun …） */
  function fmp4Tracks(buf) {
    var out = { container: 'fmp4', video: '', audio: false };
    var has = function (s) { return findAscii(buf, s, 262144) >= 0; };
    if (has('avc1') || has('avc3') || has('avcC')) out.video = 'h264';
    else if (has('hvc1') || has('hev1') || has('hvcC')) out.video = 'h265';
    else if (has('av01') || has('vp09')) out.video = 'other';
    else if (has('vide')) out.video = 'other';
    out.audio = has('soun') || has('mp4a');
    return out;
  }

  function probeContainer(buf) {
    if (!buf || !buf.length) return null;
    if (findAscii(buf, 'ftyp', 64) >= 0) return fmp4Tracks(buf);
    return tsTracks(buf);
  }

  /** 抓 init 段（优先，含 moov）或第一片，只看头部 128KB */
  function probeTracks(plan) {
    if (!plan || plan.type !== 'hls') return Promise.resolve(null);
    var url = (plan.map && plan.map.url) || (plan.segments[0] && plan.segments[0].url);
    if (!url) return Promise.resolve(null);
    return NET.fetchBuf(url, { range: 'bytes=0-' + (PROBE_BYTES - 1), timeoutMs: 3000 })
      .then(function (buf) { return probeContainer(buf); })
      .catch(function () { return null; });          // 探不到不阻断
  }

  /**
   * 判定这条流能不能出画面。
   *
   * 【为什么 TS 里的非 H.264 现在也放行（2026-10-19 改口径）】
   *   旧口径把「TS + H.265」判成 codec 直接拦下，理由是 mux.js 只认 H.264、
   *   硬转会只剩声音。但用户实测那场**只有一条 H.265 候选、没有可切的 H.264 档**，
   *   拦下 = 永远下不了。而 TS 分片本来就是可首尾相接的连续流：
   *   原样拼成 `.ts` 画质零损失，PotPlayer / VLC / 剪映都能播。
   *   所以判成 `ts-pass`（字节直通），**不经过 mux.js**，由 doWrite 分流。
   *
   * @returns {'ok'|'ts-pass'|'audio'|'unknown'}
   */
  function verdict(t) {
    if (!t) return 'unknown';
    if (t.video === 'h264') return 'ok';
    // 有视频轨但不是 H.264：fMP4 直通（容器本身就是 mp4），TS 原样拼成 .ts
    if (t.video) return t.container === 'fmp4' ? 'ok' : 'ts-pass';
    if (t.audio) return 'audio';
    return 'unknown';
  }

  /** 「H.264 + AAC」这种给人看的字样 */
  function trackText(t) {
    if (!t) return '';
    var v = t.video === 'h264' ? 'H.264'
      : t.video === 'h265' ? 'H.265'
      : t.video ? '非 H.264' : '';
    var a = t.audio ? 'AAC' : '';
    if (!v && !a) return '';
    return (v || '无画面') + (a ? ' + ' + a : '') + (t.container ? ' · ' + t.container.toUpperCase() : '');
  }

  /**
   * 依次探候选，挑第一条「能出画面」的。
   * @returns {Promise<{plan:?object, reason?:string}>}
   */
  function choosePlayable(ranked) {
    var list = (ranked || []).slice(0, PROBE_TOP);
    var i = 0, sawAudio = false;

    function next() {
      if (i >= list.length) {
        if (sawAudio) {
          return Promise.resolve({
            plan: null,
            reason: '只抓到音频流，先让播放器出画面再点下载',
            detail: '只抓到了音频流（没有画面）。请点一下播放器让它真正播起来（出现画面），再点下载。'
          });
        }
        return Promise.resolve({ plan: list[0] || null });   // 什么都没探到：按原判走
      }
      var p = list[i++];
      if (p.audioOnly) { sawAudio = true; return next(); }
      return probeTracks(p).then(function (t) {
        var v = verdict(t);
        if (v === 'audio') { sawAudio = true; return next(); }
        p.tracks = t;
        // TS 里的非 H.264（典型是 H.265）：不转封装，按顺序原样拼成 .ts。
        // 扩展名必须跟着实际容器走 —— 写成 .mp4 是骗人，播放器一放就废。
        if (v === 'ts-pass') {
          p.passthrough = true;
          p.ext = '.ts';
        }
        return { plan: p };
      });
    }
    return next();
  }

  /** 估算体积：抽样 HEAD 若干分片取平均，× 片数 */
  function estimateBytes(plan) {
    if (plan.type === 'mp4') return Promise.resolve(plan.bytes || 0);
    var segs = plan.segments;
    if (plan.bandwidth > 0 && plan.total > 0) {
      return Promise.resolve(Math.round(plan.bandwidth * plan.total / 8));
    }
    var picks = [];
    var n = segs.length;
    var sampleCount = plan.xhs ? 1 : 6;
    var step = Math.max(1, Math.floor(n / sampleCount));
    for (var i = 0; i < n && picks.length < sampleCount; i += step) picks.push(segs[i]);
    if (!picks.length) return Promise.resolve(0);

    return Promise.all(picks.map(function (s) {
      // 有字节范围就能直接算，省一次网络请求
      if (s.byterange) {
        var len = parseInt(String(s.byterange).split('@')[0], 10);
        if (isFinite(len) && len > 0) return Promise.resolve(len);
      }
      return NET.headSize(s.url, { timeoutMs: 1000 });
    })).then(function (sizes) {
      var valid = sizes.filter(function (x) { return x > 0; });
      if (!valid.length) return 0;
      var avg = valid.reduce(function (a, b) { return a + b; }, 0) / valid.length;
      var mapSize = 0;
      if (plan.map) {
        var ml = plan.map.byterange ? parseInt(String(plan.map.byterange).split('@')[0], 10) : 0;
        mapSize = isFinite(ml) ? ml : 0;
      }
      return Math.round(avg * n + mapSize);
    });
  }

  /**
   * 组装下载计划：候选评估 + 覆盖率校验 + 体积估算。
   * @returns {Promise<{plan, coverage, expected, bytes, blocked, warn}>}
   */
  function buildSession(xhs) {
    var cands = NET.media();
    if (xhs) {
      // 播放器请求的清单以当前场次的 roomId 和下划线开头。
      cands = cands.filter(function (c) {
        if (c.kind !== 'hls') return false;
        var filename = new URL(c.url).pathname.split('/').pop();
        return filename.indexOf(xhs.roomId + '_') === 0 && /\.m3u8$/i.test(filename);
      });
    }
    dlog('嗅到媒体候选 ' + cands.length + ' 条');
    if (!cands.length) {
      // noMedia 是给上层看的标记：这类失败可以靠「替用户播一下」自愈，
      // 而清单过期 / 加密不支持之类不行，别乱重试。
      return Promise.resolve({
        plan: null, noMedia: true,
        reason: '还没有回放数据，先点一下播放再下载',
        detail: '页面上还没有出现回放数据。请先让回放播起来（点一下播放），再点下载。'
      });
    }

    return pickBest(cands).then(function (picked) {
      if (!picked.ranked || !picked.ranked.length) {
        // 有「加密方式不支持」这种具体原因时优先给具体原因 —— 笼统的
        // 「读不出来」会让人反复重试一个永远不成功的操作。
        var readFailure = xhs && !picked.unsupported && xhsPlaylistFailure(picked);
        if (readFailure) dlog('清单读取失败 · ' + readFailure);
        return {
          plan: null,
          retryable: !!readFailure,
          reason: picked.unsupported || (readFailure && clip(readFailure, 22)) || '清单读不出来，刷新页面再试',
          detail: picked.unsupported || readFailure
            || '检测到媒体地址，但清单读不出来（可能已过期或格式不受支持）。请刷新页面后再试。'
        };
      }

      // 选流不能只看时长：先确认「这条流有画面」（见「三·五」）
      return choosePlayable(picked.ranked).then(function (ch) {
        // 把「比了哪些、选了哪条」写进诊断报告 —— 出问题时这是唯一能复盘的依据
        picked.ranked.slice(0, 5).forEach(function (p) {
          dlog('候选 ' + (xhs ? '小红书清单' : shortUrl(p.url))
            + ' · ' + (p.audioOnly ? '疑似纯音频' : '视频')
            + ' · ' + (p.total ? Math.round(p.total) + 's' : '时长未知')
            + (p.height ? ' · ' + p.height + 'P' : '')
            + (p.bandwidth ? ' · ' + Math.round(p.bandwidth / 1000) + 'kbps' : '')
            + (p.vod ? ' · VOD' : ''));
        });
        if (!ch.plan) {
          dlog('没有可用流：' + ch.reason);
          return { plan: null, reason: ch.reason, detail: ch.detail || '' };
        }
        var plan = ch.plan;
        if (xhs) plan.xhs = true;
        dlog('选定流 ' + (xhs ? '小红书清单' : shortUrl(plan.url)) + ' · ' + (plan.quality || '默认')
          + (plan.passthrough ? ' · TS 原样直通 → ' + (plan.ext || '.ts') : '')
          + (plan.tracks ? ' · 轨道 ' + trackText(plan.tracks) : ' · 轨道未探到（不拦）'));

        // sessionDuration 内部已含「读不到就退播放器 duration」的兜底
        var expected = xhs ? xhs.duration : readSessionDuration() || 0;
        var coverage = 1;
        var warn = '';
        var blocked = false;

        if (plan.type === 'hls' && expected > 0 && plan.total > 0) {
          coverage = plan.total / expected;
          if (coverage < MIN_COVERAGE) {
            var pct = Math.round(coverage * 100);
            if (coverage < WARN_COVERAGE) {
              blocked = true;
              warn = '当前只获取到本场约 ' + pct + '% 的内容，暂无法下载。请先播放回放，待清单加载后重试。';
            } else {
              warn = '当前可下载约 ' + pct + '% 的回放，内容可能不完整。';
            }
          }
        }

        // H.265 直通时文件是能播的，但 Windows 自带播放器不带 HEVC 解码器，
        // 表现就是「只有声音、没有画面」—— 正是用户 2026-10-18 报的现象，先说清楚。
        // 2026-10-19：TS + H.265 改为字节直通成 `.ts`（不再拦），提示同步改口径。
        var vcodec = plan.tracks && plan.tracks.video;
        var trackNote = '';
        if (vcodec === 'h265') {
          trackNote = '若打开后没有画面，请换用支持 H.265 的播放器。';
        } else if (plan.passthrough) {
          trackNote = '此回放将保存为 TS 文件，请使用支持相应编码的播放器。';
        }

        return estimateBytes(plan).then(function (bytes) {
          dlog('覆盖率 ' + Math.round(coverage * 100) + '%（清单 '
            + Math.round(plan.total) + 's / 本场 ' + Math.round(expected) + 's）'
            + ' · ' + plan.segments.length + ' 段 · 估算 ' + (bytes ? UI.fmtBytes(bytes) : '未知'));
          return { plan: plan, coverage: coverage, expected: expected, bytes: bytes,
                   blocked: blocked, warn: warn, playbackNote: trackNote, trackText: trackText(plan.tracks),
                   ext: plan.ext || '.mp4' };
        });
      });
    });
  }

  function xhsPlaylistFailure(picked) {
    var err = picked.readError;
    if (picked.timedOut || (err && err.name === 'TimeoutError')) return '读取回放清单超时，请稍后重试。';
    if (!err) return '';
    if (err.status === 429) return '回放清单请求过多（HTTP 429），请稍后重试。';
    if (err.status === 401 || err.status === 403 || err.status === 404) {
      return '服务器拒绝或找不到回放清单（HTTP ' + err.status + '），请刷新页面再试。';
    }
    if (Number.isInteger(err.status)) return '回放清单请求失败（HTTP ' + err.status + '），请稍后重试。';
    return '无法连接回放服务器，请检查网络后重试。';
  }

  /* ==========================================================
   * 四、解密（只有 AES-128 才走这条路）
   * ========================================================== */

  function hexToBytes(hex) {
    var s = String(hex || '').replace(/^0x/i, '');
    var out = new Uint8Array(s.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  }

  /** 没有 IV 时按 HLS 规范用分片序号拼 16 字节大端 */
  function ivFromSeq(seq) {
    var iv = new Uint8Array(16);
    var n = seq >>> 0;
    iv[12] = (n >>> 24) & 0xff;
    iv[13] = (n >>> 16) & 0xff;
    iv[14] = (n >>> 8) & 0xff;
    iv[15] = n & 0xff;
    return iv;
  }

  var keyCache = Object.create(null);

  function getKey(url, ctl) {
    if (keyCache[url]) return Promise.resolve(keyCache[url]);
    return networkTask(ctl, function (signal) {
      return NET.fetchBuf(url, { timeoutMs: SEG_IDLE_MS, signal: signal });
    }).then(function (buf) {
      // AES-128 的密钥固定 16 字节；不足说明平台用了非常规长度，直接判失败
      if (!buf || buf.byteLength !== 16) throw new Error('密钥长度异常（' + (buf && buf.byteLength) + ' 字节）');
      keyCache[url] = buf;
      return buf;
    });
  }

  function decryptAes128(data, keyBytes, ivBytes) {
    if (!window.crypto || !window.crypto.subtle) {
      return Promise.reject(new Error('当前内核不支持 Web Crypto，无法解密加密回放'));
    }
    // HLS 的 AES-128 是 CBC + PKCS7 填充；subtle 只认「无填充」的原始块，
    // 所以这里按 16 字节整块解密，再手工去填充。
    return window.crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt'])
      .then(function (k) {
        return window.crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivBytes }, k, data);
      })
      .then(function (out) {
        return new Uint8Array(out);
      });
  }

  /* ==========================================================
   * 五、取片 → 转封装 → 落盘
   *
   * 并发 3→10 自适应，按序写入；未消费分片不超过 BUFFER_MAX。
   * ========================================================== */

  function fetchSegment(seg, plan, ctl, flow) {
    var opts = { timeoutMs: SEG_IDLE_MS };
    opts.onData = function (size) {
      if (flow) flow.onData(size);
      if (ctl && ctl.onData) ctl.onData(size);
    };
    if (flow) opts.beforeRead = flow.beforeRead;
    if (seg.byterange) {
      var parts = String(seg.byterange).split('@');
      var len = parseInt(parts[0], 10);
      var off = parts.length > 1 ? parseInt(parts[1], 10) : 0;
      if (isFinite(len) && len > 0) {
        opts.range = 'bytes=' + off + '-' + (off + len - 1);
      }
    }
    if (ctl && ctl.abortCtl) opts.signal = ctl.abortCtl.signal;

    return networkTask(ctl, function (signal) {
      if (signal) opts.signal = signal;
      function fetchNow() { return NET.fetchBuf(seg.url, opts); }
      return flow && flow.requestSlot ? flow.requestSlot(signal, fetchNow) : fetchNow();
    }, flow && flow.reset, flow && flow.onRateLimited, flow && flow.label).then(function (buf) {
      if (!plan.key || plan.key.method !== 'AES-128') return buf;
      return getKey(plan.key.url, ctl).then(function (k) {
        var iv = plan.key.iv ? hexToBytes(plan.key.iv) : ivFromSeq(seg.seq);
        return decryptAes128(buf, k, iv);
      });
    });
  }

  function waitReady(ctl) {
    return ctl.recovery ? ctl.recovery.wait() : Promise.resolve();
  }

  // shortcut: 进度与转封装状态仅保留在当前页面，跨刷新续传需另做持久检查点。
  function createRecovery(ctl, changed) {
    var pending = [];
    var requests = new AbortController();
    var retryTimer = 0;
    var serverUntil = 0;
    var canAutoRetry = false;
    var fails = 0;               // 连续「重试后仍未取到任何分片」的次数，有片成功即归零

    function isOffline() { return window.navigator && window.navigator.onLine === false; }

    /**
     * 自动重试的等待时长：60 秒起步，每连续失败一轮翻倍，封顶 5 分钟。
     *
     * 用户 2026-11-21 反馈：小红书被掐断后固定 30 秒重试，连着好几分钟
     * 一次都没续上。平台侧是「短时封禁」，越敲越久；旧版 90 秒冷却反而更容易
     * 恢复。所以既不能太密，也不能一上来就等 5 分钟 —— 用翻倍把两头都照顾到。
     */
    function autoDelay() {
      var n = fails > 0 ? fails - 1 : 0;
      return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, Math.min(n, 4)));
    }

    function clearRetryTimer() {
      clearTimeout(retryTimer);
      retryTimer = 0;
      recovery.retryAt = 0;
    }

    function scheduleRetry() {
      clearRetryTimer();
      var auto = recovery.enabled() && recovery.autoRetry && canAutoRetry;
      recovery.autoRetryPending = auto;
      var now = Date.now();
      var retryAt = Math.max(serverUntil, auto ? now + autoDelay() : 0);
      recovery.mode = retryAt > now ? 'cooldown' : isOffline() ? 'offline' : 'retry';
      if (recovery.mode === 'cooldown') {
        recovery.retryAt = retryAt;
        retryTimer = setTimeout(afterRetryWait, Math.min(retryAt - now, 2147483647));
      }
      changed();
    }

    function afterRetryWait() {
      var remaining = recovery.retryAt - Date.now();
      if (remaining > 0) {
        retryTimer = setTimeout(afterRetryWait, Math.min(remaining, 2147483647));
        return;
      }
      clearRetryTimer();
      if (recovery.enabled() && recovery.autoRetry && canAutoRetry && !isOffline()) recovery.resume();
      else scheduleRetry();
    }

    var recovery = {
      mode: '', reason: '', retryAt: 0, autoRetry: AUTO_RETRY_DEFAULT, xhs: ctl.xhs,
      attempts: 0,               // 第几次自动重试（只用于卡片显示，不设上限）
      refresh: changed,
      enabled: function () { return flags.replayResume !== false; },
      signal: function () { return requests.signal; },
      wait: function () {
        if (ctl.aborted) return Promise.reject(new Error('已取消'));
        if (!recovery.mode) return Promise.resolve();
        return new Promise(function (resolve, reject) { pending.push({ resolve: resolve, reject: reject }); });
      },
      setAutoRetry: function (on) {
        if (recovery.autoRetry === on) return;
        recovery.autoRetry = on;
        if (recovery.mode && recovery.mode !== 'paused') scheduleRetry();
        else changed();
      },
      pause: function () {
        if (ctl.aborted || ctl.failed || !recovery.enabled() || recovery.mode) return;
        recovery.mode = 'paused';
        requests.abort();
        changed();
      },
      fail: function (reason, retryable, delay) {
        if (ctl.aborted || ctl.failed || !recovery.enabled() || recovery.mode) return;
        recovery.reason = reason;
        canAutoRetry = retryable;
        if (retryable) { fails++; recovery.attempts = fails; }
        serverUntil = Date.now() + (delay || 0);
        scheduleRetry();
        requests.abort();
      },
      /** 有分片真正取回来 = 封禁已解除，后续再断从头计时，不继承长等待 */
      noteOk: function () { if (fails) { fails = 0; recovery.attempts = 0; } },
      /** @param {boolean} [manual] 用户点「重试继续 / 继续」时传入，重置递增等待 */
      resume: function (manual) {
        if (ctl.aborted || ctl.failed || (retryTimer && recovery.enabled())) return;
        var wasFailure = !!recovery.mode && recovery.mode !== 'paused';
        clearRetryTimer();
        if (manual) { fails = 0; recovery.attempts = 0; }
        if (recovery.enabled() && isOffline()) {
          recovery.reason = '当前网络已断开';
          canAutoRetry = true;
          scheduleRetry();
          return;
        }
        serverUntil = 0;
        canAutoRetry = false;
        if (requests.signal.aborted) requests = new AbortController();
        recovery.mode = ''; recovery.reason = '';
        // 因故障恢复（而非用户暂停后继续）时，先把并发压回单路探活：
        // 封禁刚解除就一次补满，等于把刚恢复的窗口再撞回去。
        if (wasFailure && typeof ctl.onResume === 'function') {
          try { ctl.onResume(); } catch (e) { /* 探活失败不该拦住恢复 */ }
        }
        pending.splice(0).forEach(function (p) { p.resolve(); });
        changed();
      },
      dispose: function () {
        clearRetryTimer();
        requests.abort();
        pending.splice(0).forEach(function (p) { p.reject(new Error('已取消')); });
        if (window.removeEventListener) {
          window.removeEventListener('offline', offline);
          window.removeEventListener('online', online);
        }
        if (ctl.abortCtl) ctl.abortCtl.signal.removeEventListener('abort', cancel);
      }
    };
    function offline() {
      if (recovery.mode === 'retry') {
        recovery.mode = 'offline';
        changed();
      } else {
        recovery.fail('当前网络已断开', true);
      }
    }
    function online() {
      if (recovery.mode === 'offline') scheduleRetry();
    }
    function cancel() { recovery.dispose(); }
    if (window.addEventListener) {
      window.addEventListener('offline', offline);
      window.addEventListener('online', online);
    }
    if (ctl.abortCtl) ctl.abortCtl.signal.addEventListener('abort', cancel);
    return recovery;
  }

  function networkTask(ctl, job, reset, limited, label) {
    var recovery = ctl && ctl.recovery;
    if (!recovery) return job(ctl && ctl.abortCtl && ctl.abortCtl.signal);
    function go() {
      return recovery.wait().then(function () {
        if (ctl.aborted || ctl.failed) throw new Error('已取消');
        if (recovery.enabled() && window.navigator && window.navigator.onLine === false) {
          recovery.fail('当前网络已断开', true); return go();
        }
        return job(recovery.signal()).catch(function (err) {
          if (reset) reset();
          if (ctl.aborted || ctl.failed || (err && err.resumeUnsafe)) throw err;
          if (recovery.mode) return go();
          if (!recovery.enabled()) throw err;
          if (window.navigator && window.navigator.onLine === false) {
            recovery.fail('当前网络已断开', true); return go();
          }
          var st = err && err.status;
          var serviceBusy = st === 429 || st === 503 || st === 509;
          var temporary = !st || st === 408 || st === 429 || (st >= 500 && st <= 599);
          if (limited && (serviceBusy || (ctl.xhs && temporary))) limited();
          var delay = Math.max(st === 429 ? RETRY_BASE_MS : 0, (err && err.retryAfterMs) || 0);
          var reason = st ? '分片请求失败（HTTP ' + st + '）' : '网络连接中断或超时';
          // 取证用（2026-11-21）：真机只留「网络中断或超时」一句，分不清是
          // 断连、超时还是 4xx/5xx。写进调试面板即会进诊断报告的「操作轨迹」。
          // 消息里的地址用全角括号包裹，先摘掉，避免把带签名的 URL 抄进报告。
          dlog((label ? '分片 ' + label + ' ' : '') + '请求失败 · ' + ((err && err.name) || 'Error')
            + (st ? ' · HTTP ' + st : '')
            + (err && err.message ? ' · ' + clip(String(err.message).replace(/（[^）]*）/g, ''), 40) : ''));
          recovery.fail(reason, temporary, delay);
          return go();
        });
      });
    }
    return go();
  }

  /**
   * 跑完整下载。
   * @param {object} plan
   * @param {string} fileName 不含扩展名（扩展名按容器定，见下面的 ext）
   */
  /**
   * @param {object} plan    下载计划
   * @param {string} fileName 文件名（不含扩展名）
   * @param {number} [_estBytes] 整场体积估算。
   *        ⚠️ 2026-10-18 起**不再用于进度显示**：估算靠抽样 HEAD，而 CDN 可能把
   *        整个资源的长度回给 HEAD，实测估出过 6.8 GB（实际才百来 MB）。
   *        进度卡的左栏改成「已下载字节 · 已完成段数」，两个都是实测值，
   *        不会再跟百分比打架。参数保留只为不动调用方与确认卡（卡里仍显示「约 X」）。
   */
  function runDownload(plan, fileName, _estBytes) {
    var ctl = { aborted: false, abortCtl: (typeof AbortController === 'function') ? new AbortController() : null, stalled: false };
    ctl.xhs = plan.xhs === true;
    state.aborted = false;
    state.running = true;

    // 扩展名跟着实际容器走：H.265 的 TS 只能原样拼成 .ts，其余都是 .mp4
    var ext = plan.ext || '.mp4';

    UI.setAbortHandler(function () {
      ctl.aborted = true;
      state.aborted = true;
      if (ctl.abortCtl) { try { ctl.abortCtl.abort(); } catch (e) {} }
    });
    UI.setBtn('busy', '下载中');
    UI.showProgress(fileName + ext, { xhs: ctl.xhs, autoRetry: AUTO_RETRY_DEFAULT });

    // ---- 防误点守护 + 「正在下载」标记 ----
    // dlName 在按钮壳被平台拆掉重建时（attach）用来静默恢复进度卡；
    // BUSY_KEY 在真导航杀掉下载后仍会留着，回来时报「上次下载未完成」。
    state.dlName = fileName + ext;
    if (GUARD) GUARD.begin();
    try { sessionStorage.setItem(BUSY_KEY, fileName + ext); } catch (e) { /* 隐私模式等场景写不进就放弃 */ }

    dlog('开始下载：' + fileName + ext + ' · ' + plan.segments.length + ' 段 · '
      + plan.type + (plan.map ? ' · fMP4 直通' : (plan.passthrough ? ' · TS 原样直通' : ' · TS 转封装')));

    var startedAt = Date.now();
    // 速度采样：滑动窗口样本队列 [{t: 采样时刻, b: 该时刻累计字节}]，
    // 读数 = 窗口两端字节差 ÷ 时长。变量说明见 onProgress 内注释。
    var samples = [];
    var lastSpeed = 0;        // 速度采样值要"保持"，见下面 onProgress 的注释
    var lastPct10 = -10;      // 诊断日志按整十百分比打，避免刷屏

    var stallLast = 0;
    var stallTimer = 0;
    var lastUiAt = 0;         // 上次刷新进度卡 / 标题的时刻（UI_REFRESH_MS 节流用，#110）
    var progressTimer = 0;
    var networkBytes = 0;
    var snapshot = { done: 0, total: plan.type === 'mp4' ? (plan.bytes || 0) : plan.segments.length,
      bytes: 0, conc: 0 };
    ctl.phase = '下载数据';
    if (typeof AbortController === 'function') {
      ctl.recovery = createRecovery(ctl, function () {
        stallLast = Date.now();
        samples = [{ t: stallLast, b: networkBytes }]; lastSpeed = 0;
        dlog('下载恢复状态：' + (ctl.recovery.mode || '继续下载')
          + (ctl.recovery.mode === 'cooldown' ? ' · ' + ctl.recovery.reason : ''));
        renderProgress(true);
      });
      state.control = ctl.recovery;
      if (UI.setPauseHandler) UI.setPauseHandler(function () {
        if (!ctl.recovery.enabled() || ctl.phase === '保存文件') return;
        if (ctl.recovery.mode) ctl.recovery.resume(true);
        else ctl.recovery.pause();
      });
      if (UI.setAutoRetryHandler) UI.setAutoRetryHandler(function (on) {
        if (ctl.phase !== '保存文件' && ctl.recovery.enabled()) ctl.recovery.setAutoRetry(on);
      });
    }
    ctl.onData = function (size) {
      if (ctl.aborted || ctl.failed) return;
      networkBytes += size;
      stallLast = Date.now();
    };

    /**
     * 停滞巡检：写盘真正开始后才启动 —— 挑保存位置的对话框可能开很久，
     * 那不算停滞。发现超过 STALL_MS 无进展就主动停掉，走 catch 的
     * stalled 分支把状态报清楚，别让人对着卡死的进度猜。
     */
    function startStallWatch() {
      stallLast = Date.now();
      samples.push({ t: stallLast, b: networkBytes });
      progressTimer = setInterval(renderProgress, UI_REFRESH_MS);
      stallTimer = setInterval(function () {
        if (!state.running || ctl.aborted) return;
        if (ctl.recovery && ctl.recovery.mode) return;
        if (Date.now() - stallLast < STALL_MS) return;
        if (ctl.recovery && ctl.recovery.enabled() && /^下载/.test(ctl.phase)) {
          ctl.recovery.fail('网络长时间无进展', true); return;
        }
        ctl.stalled = true;
        ctl.aborted = true;
        state.aborted = true;
        if (ctl.abortCtl) { try { ctl.abortCtl.abort(); } catch (e) {} }
      }, STALL_CHECK_MS);
    }

    /** 收尾三件事（成功 / 失败 / 取消都要走）：停巡检、摘守护、清「正在下载」标记 */
    function cleanup() {
      if (ctl.recovery) ctl.recovery.dispose();
      state.control = null;
      if (UI.setPauseHandler) UI.setPauseHandler(null);
      if (UI.setAutoRetryHandler) UI.setAutoRetryHandler(null);
      if (stallTimer) { clearInterval(stallTimer); stallTimer = 0; }
      if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
      if (GUARD) GUARD.end();
      state.dlName = null;
      try { sessionStorage.removeItem(BUSY_KEY); } catch (e) { /* 尽力而为 */ }
    }

    /**
     * @param {number} done  已完成分片（HLS）或已下载字节（MP4）
     * @param {number} total 总片数 / 总字节
     * @param {number} bytes 已写入字节
     * @param {number} [conc] 当前并发档位（HLS 才有）
     */
    function onProgress(done, total, bytes, conc) {
      snapshot = { done: done, total: total, bytes: bytes, conc: conc };
      stallLast = Date.now();
      renderProgress(done === total && total > 0);
    }

    // 固定时钟采样网络收包；无新数据时速度会降下来，不冻结上一次读数。
    function renderProgress(force) {
      if (ctl.aborted || ctl.failed) return;
      var done = snapshot.done, total = snapshot.total, bytes = snapshot.bytes, conc = snapshot.conc;
      var ratio = total ? done / total : 0;
      var now = Date.now();

      if (!force && now - lastUiAt < UI_REFRESH_MS) return;
      lastUiAt = now;
      // 收包速度取最近两秒平均，计时器继续刷新时空窗会自然回落到零。
      samples.push({ t: now, b: networkBytes });
      while (samples.length > 2 && samples[1].t <= now - SPEED_WIN_MS) samples.shift();
      var s0 = samples[0];
      var span = now - s0.t;
      if (span >= UI_REFRESH_MS) {
        lastSpeed = (networkBytes - s0.b) / (span / 1000);
      }

      if (GUARD) GUARD.progress(total > 0 ? ratio * 100 : -1);

      // 左栏：已下载字节 + 段进度。**两个数都来自实际，不再放体积估算**。
      //   为什么去掉「/ 估算总量」：估算靠抽样 HEAD，而抖音 CDN 对 HEAD 可能
      //   回整个资源的长度，实测能估到 6.8 GB（实际才百来 MB）。
      //   百分比是按段数算的，两者口径不同，并排放会出现「10% 却只有
      //   10 MB / 6.8 GB」这种自相矛盾的读数（用户 2026-10-18 截图反馈）。
      var left = UI.fmtBytes(bytes);
      if (total && plan.type !== 'mp4') left += ' · ' + done + '/' + total + ' 段';

      // 下载和顺序处理可重叠：扣掉已收缓存，取网络与处理两个瓶颈中较慢的耗时。
      var speedText = lastSpeed > 0 ? UI.fmtBytes(lastSpeed) + '/s' : '0 B/s';
      var eta = remainingSeconds(ctl.transfer, lastSpeed);
      var etaText = eta === null ? '剩余时间估算中' : '剩余 ' + fmtEta(eta);
      if (ctl.phase === '保存文件') etaText = '正在保存文件';
      // 状态与并发放标题行，速度与剩余时间保持一行。
      var badge = ctl.phase + (conc ? ' · ' + conc + ' 线程' : '');

      var mode = ctl.recovery && ctl.recovery.mode;
      if (mode) {
        // 无限重试时不设上限，但要把「第几次」露出来，否则连着几次失败看起来像卡死。
        var waitLabel = ctl.recovery.autoRetryPending && ctl.recovery.attempts > 0
          ? '等待自动重试 · 第 ' + ctl.recovery.attempts + ' 次' : '等待自动重试';
        badge = mode === 'paused' ? '已暂停' : mode === 'offline' ? '等待网络恢复' :
          mode === 'cooldown' ? (ctl.recovery.autoRetryPending ? waitLabel : '冷却中') : '等待重试';
        speedText = '0 B/s';
        etaText = mode === 'offline' ? '联网后可点击重试' :
          mode === 'paused' ? '进度已保留，请保持页面打开' :
          mode === 'cooldown' ? (ctl.recovery.autoRetryPending ? '下次重试 ' : '冷却剩余 ')
            + fmtEta(Math.max(0, (ctl.recovery.retryAt - Date.now()) / 1000)) :
          '进度已保留，点击重试继续';
      }

      UI.setProgress(ratio, { left: left, speed: speedText, eta: etaText, badge: badge,
        mode: mode || '', recoverable: !!(ctl.recovery && ctl.recovery.enabled()),
        autoRetry: !!(ctl.recovery && ctl.recovery.autoRetry),
        autoRetryPending: !!(mode === 'cooldown' && ctl.recovery.autoRetryPending),
        saving: ctl.phase === '保存文件',
        reason: ctl.recovery && ctl.recovery.reason });

      // 诊断日志：每跨过 10% 记一条（含并发档位），排查「怎么这么慢」时够用
      var pct10 = Math.floor(ratio * 10) * 10;
      if (pct10 >= 10 && pct10 > lastPct10) {
        lastPct10 = pct10;
        dlog('进度 ' + pct10 + '% · ' + done + '/' + total + ' 段 · ' + left
          + (conc ? ' · ' + conc + ' 线程' : ''));
      }
    }

    // 【口径 C（2026-10-21 用户定）：凡没下完的一律删半成品】
    // savedHandle = 本次保存句柄；preSize = 下载前文件大小。
    // preSize 只为一条规则服务：**只删「本次新建」的文件** —— 覆盖已有文件
    // 保存时（preSize > 0）一律不删，删了等于把用户原来的文件也端了。
    // 同页恢复期间保持写入流；只有最终放弃或无法恢复的错误才进入清理。
    var savedHandle = null;
    var preSize = -1;

    return W.pickTarget(fileName, ext).then(function (target) {
      if (!target) throw new Error('未选择保存位置');
      savedHandle = target.handle;
      // 探测下载前的文件大小；个别内核 / 桩环境拿不到就记 -1（视为不删，保守）
      return (target.handle && typeof target.handle.getFile === 'function'
        ? target.handle.getFile().then(function (f) { return f && f.size; })
        : Promise.resolve(null)
      ).catch(function () { return null; }).then(function (size0) {
        preSize = (size0 === null || size0 === undefined) ? -1 : size0;
        return W.openSink(target.handle, function (phase) {
          ctl.phase = phase;
          if (phase === '保存文件') renderProgress(true);
        }).then(function (sink) {
          startStallWatch();
          return Promise.resolve().then(function () {
            return doWrite(sink, plan, ctl, onProgress);
          }).then(function (bytes) {
            if (ctl.aborted) throw new Error('已取消');
            return sink.close().then(function (written) {
              return { bytes: written || bytes, name: target.name || (fileName + ext), how: target.how };
            });
          }).catch(function (err) {
            ctl.failed = true;
            if (ctl.abortCtl) ctl.abortCtl.abort();
            return sink.abort().then(function () { throw err; });
          });
        });
      });
    }).then(function (res) {
      cleanup();
      state.running = false;
      UI.setBtn('idle');
      dlog('下载完成：' + res.name + ' · ' + UI.fmtBytes(res.bytes));
      UI.finishProgress('ok', '已保存 ' + res.name, UI.fmtBytes(res.bytes) + ' ｜ 整场完成');
      say('已保存 ' + res.name, 'success', UI.fmtBytes(res.bytes));
    }).catch(function (err) {
      cleanup();
      state.running = false;
      UI.setBtn('idle');
      var msg = (err && err.message) || String(err);
      dlog('下载中断：' + msg + (ctl.stalled ? '（停滞自检）' : ctl.aborted ? '（用户取消）' : ''));

      // ---- 删半成品（口径 C）----
      // 放行条件：句柄在手 + 下载前是新建/空文件（preSize === 0）+ 不是
      // 「未选保存位置」（那时文件压根没创建）。删除失败或老内核没有
      // remove() 都只影响文案（「已保留」），不许把主消息顶掉。
      var isNoTarget = /未选择保存位置/.test(msg);
      var deletable = savedHandle && preSize === 0 && !isNoTarget;
      return (deletable ? W.removeFile(savedHandle) : Promise.resolve(false))
        .catch(function () { return false; })
        .then(function (deleted) {
          // 停滞分支必须放在「已取消」之前：停滞时 ctl.aborted 也被置了 true
          if (ctl.stalled) {
            UI.finishProgress('bad', '下载停滞，已停止',
              '半成品' + (deleted ? '已删除' : '已保留到保存位置') + '；'
              + Math.round(STALL_MS / 1000) + ' 秒无进展，多为切到后台被挂起或网络中断；请重新下载');
            say('下载停滞，已自动停止', 'error', '',
              '回放下载超过 ' + Math.round(STALL_MS / 1000) + ' 秒无进展，已自动停止'
              + (deleted ? '并删除了半成品文件。' : '（半成品文件已保留在保存位置）。')
              + '常见原因：页面切到后台被浏览器省电挂起、或网络中断。请重新下载。');
          } else if (ctl.aborted || /已取消|aborted|AbortError/i.test(msg)) {
            UI.finishProgress('warn', '已取消', '半成品'
              + (deleted ? '已删除' : '已保留到保存位置，可手动删除'));
            say('已取消下载', 'warning', '', deleted
              ? '已取消下载，半成品文件已删除，磁盘不留垃圾。'
              : '已取消下载；当前内核不支持自动删除（或为覆盖保存），半成品文件已保留在保存位置，可手动删除。');
          } else if (isNoTarget) {
            UI.hideProgress();
            say('未选择保存位置，已取消', 'warning');
          } else {
            UI.finishProgress('bad', '下载失败',
              (deleted ? '半成品已删除；' : '') + msg);
            // 条上只留一句（e.message 有时是两三句，比如容器不支持那个），
            // 完整原因进盒子 —— 用户 2026-10-19：「报错的提示词太长了」
            say('下载失败：' + clip(msg, 22), 'error', '',
              '下载失败：' + msg + (deleted ? '（半成品文件已删除）' : ''));
          }
        });
    });
  }

  function fmtEta(sec) {
    var s = Math.max(1, Math.ceil(sec));
    var h = Math.floor(s / 3600);
    var m = Math.floor(s % 3600 / 60);
    return (h ? h + '时' : '') + (h || m ? m + '分' : '') + (s % 60) + '秒';
  }

  function remainingSeconds(t, networkRate) {
    if (!t || !t.expected) return null;
    var networkLeft = t.complete ? 0 : Math.max(0, t.expected - t.received);
    var writeLeft = Math.max(0, t.expected - t.written);
    if (networkLeft > 0 && networkRate <= 0) return null;
    if (writeLeft > 0 && (!t.written || !t.writeMs)) return null;
    var writeMs = t.writeMs + (t.writeStartedAt ? Date.now() - t.writeStartedAt : 0);
    return Math.max(networkLeft ? networkLeft / networkRate : 0,
      writeLeft ? writeLeft * writeMs / (t.written * 1000) : 0);
  }

  /** 真正写盘：按 plan 类型分流 */
  function doWrite(sink, plan, ctl, onProgress) {
    var transfer = ctl.transfer = { received: 0, expected: plan.bytes || 0,
      written: 0, writeMs: 0, complete: false };
    function wrote(size, since) {
      transfer.written += size;
      transfer.writeMs += Math.max(1, Date.now() - since);
      transfer.writeStartedAt = 0;
    }
    if (plan.type === 'mp4') {
      // 整场就是一个文件：流式读、边读边写
      var got = 0;
      var total = plan.bytes || 0;
      var source = {};
      return networkTask(ctl, function (signal) {
        if (got && got === source.total) return Promise.resolve(got);
        return NET.streamTo(plan.url, function (chunk, received, length) {
          if (ctl.aborted) throw new Error('已取消');
          if (length) { total = length; transfer.expected = length; }
          return waitReady(ctl).then(function () {
            var since = Date.now();
            transfer.writeStartedAt = since;
            return sink.write(chunk).then(function () {
              wrote(chunk.byteLength, since);
              got += chunk.byteLength;
              onProgress(got, total || 0, got);
              ctl.phase = '下载数据';
            });
          }).catch(function (err) {
            // 写盘失败不能作为网络错误重试，防止重复写入。
            err.resumeUnsafe = true; throw err;
          });
        }, signal, function (size) {
          transfer.received += size;
          if (ctl.onData) ctl.onData(size);
        }, { offset: got, source: source, timeoutMs: SEG_IDLE_MS });
      }, function () { transfer.received = got; }).then(function (n) {
        transfer.complete = true;
        transfer.expected = n || got;
        onProgress(1, 1, n || got);
        return n || got;
      });
    }

    // HLS：按分片形态选「直通」还是「转封装」
    //
    // 直通有两类：
    //   · fMP4（有 EXT-X-MAP）—— 分片本身就是 mp4 段，直接拼；
    //   · TS + 非 H.264（典型 H.265，见 verdict 的注释）—— mux.js 只认 H.264，
    //     过它会把视频轨整条丢掉，只剩声音。所以字节直通、原样拼成 .ts，
    //     画质零损失，交给 PotPlayer / VLC / 剪映这类认得 HEVC 的播放器。
    // 只有「TS + H.264」才值得转封装：换来 Windows 双击能播的标准 MP4。
    var isFmp4 = !!plan.map;
    var passthrough = isFmp4 || !!plan.passthrough;
    var stream = null;
    /* 只在 TS 转封装前确保 mux.min.js 已注入（直通流零加载）；后续 writeLoop 全部挂在 initP.then 之后 */
    var initP = ensureMuxForDownload(passthrough).then(function () {
      try {
        stream = passthrough ? W.createMp4Stream(sink) : W.createTsStream(sink);
      } catch (e) {
        return Promise.reject(e);
      }

      var innerP = Promise.resolve();
      if (isFmp4 && plan.map) {
        innerP = fetchSegment({ url: plan.map.url, byterange: plan.map.byterange, seq: -1 }, plan, ctl)
          .then(function (buf) { return waitReady(ctl).then(function () { return stream.init(buf); }); });
      }

      return innerP;
    });

    var n = plan.segments.length;
    var inflight = Object.create(null);
    var bytesWritten = 0;
    var heldBytes = 0;
    var segmentBytes = Object.create(null);
    var fetchedBytes = 0, fetchedCount = 0;
    var waiting = [];

    function estimateSegment(i) {
      var seg = plan.segments[i];
      var range = seg.byterange && parseInt(String(seg.byterange).split('@')[0], 10);
      return range > 0 ? range : (fetchedCount ? fetchedBytes / fetchedCount
        : plan.bandwidth && seg.duration ? plan.bandwidth * seg.duration / 8 : BUFFER_RESERVE);
    }

    function updateTransfer() {
      transfer.received = transfer.written + heldBytes;
      transfer.expected = fetchedCount ? fetchedBytes / fetchedCount * n : 0;
      transfer.complete = fetchedCount === n;
    }

    function wakeReaders() { waiting.slice().forEach(function (wake) { wake(); }); }

    function releaseSegment(i) {
      heldBytes -= segmentBytes[i] || 0;
      segmentBytes[i] = 0;
      updateTransfer();
      wakeReaders();
    }

    function waitForSpace(i, signal) {
      // 顺序片始终可读，否则后片占满缓存时会和写入端互等。
      // 单个超大顺序片与每个请求的一块收包可临时超预算；禁止整场积攒。
      if (heldBytes < BUFFER_BYTES || i === writePtr || !signal || signal.aborted) return;
      return new Promise(function (resolve) {
        function wake() {
          signal.removeEventListener('abort', wake);
          waiting.splice(waiting.indexOf(wake), 1);
          resolve();
        }
        waiting.push(wake);
        signal.addEventListener('abort', wake);
      }).then(function () { return waitForSpace(i, signal); });
    }

    // 每档至少观察四秒、六片；升档吞吐量未提高 5% 就退回并冷却。
    // 限流立刻降档，并保留九十秒冷却。
    var conc = CONC_START;
    var okStreak = 0;
    var hitAt = 0;
    var sampleAt = Date.now();
    var sampleBytes = 0;
    var baselineRate = 0;
    var trialFrom = 0;
    var pauseUntil = 0;
    var activeRequests = 0;
    var requestQueue = [];
    var requestWakePending = false;

    // 恢复时，已经排进调度器的旧分片也要遵守新并发数，并优先给最早的未写分片。
    function wakeRequests() {
      if (requestWakePending) return;
      requestWakePending = true;
      Promise.resolve().then(function () {
        requestWakePending = false;
        requestQueue.sort(function (a, b) { return a.index - b.index; });
        while (activeRequests < conc && requestQueue.length) requestQueue.shift().start();
      });
    }

    function requestSlot(index, signal, run) {
      return new Promise(function (resolve, reject) {
        if (signal && signal.aborted) { reject(new Error('请求已暂停')); return; }
        function abort() {
          var pos = requestQueue.indexOf(item);
          if (pos >= 0) requestQueue.splice(pos, 1);
          reject(new Error('请求已暂停'));
        }
        var item = { index: index, start: function () {
          if (signal) signal.removeEventListener('abort', abort);
          activeRequests++;
          Promise.resolve().then(run).then(resolve, reject).finally(function () {
            activeRequests--;
            wakeRequests();
          });
        } };
        requestQueue.push(item);
        if (signal) signal.addEventListener('abort', abort, { once: true });
        wakeRequests();
      });
    }

    // 故障恢复后的软启动（只对小红书）：先单路探活，探活期内不升档。
    // 依据 2026-11-21 真机：4 路重试连续几分钟都是「续上几片又被掐断」，
    // 每次恢复立刻补满并发，等于自己把限速窗口续上。
    ctl.onResume = function () {
      if (!ctl.xhs) return;
      conc = 1;
      okStreak = 0;
      trialFrom = 0;
      pauseUntil = Date.now() + CONC_PROBE_MS;
      dlog('限速重试恢复：先单路探活，20 秒后再按吞吐升档');
    };

    function onRateLimited() {
      hitAt = Date.now();
      okStreak = 0;
      // 小红书允许降到 1 路（探活档）；抖音仍守住 2 路的下限。
      // 注意不能让「降档」把探活档抬回 2：撞限流时加并发是最差的选择。
      conc = ctl.xhs ? Math.max(1, Math.floor(conc / 2)) : Math.max(CONC_MIN, conc - 1);
      trialFrom = 0;
      baselineRate = 0;
      sampleBytes = 0;
      sampleAt = hitAt;
      pauseUntil = hitAt + CONC_COOLDOWN;
    }

    function onSegmentOk(size) {
      okStreak++;
      sampleBytes += size;
      var now = Date.now();
      var elapsed = now - sampleAt;
      if (okStreak < CONC_UP_AFTER || elapsed < CONC_SAMPLE_MS) return;
      var rate = sampleBytes * 1000 / elapsed;
      okStreak = 0;
      sampleBytes = 0;
      sampleAt = now;
      if (trialFrom && rate < baselineRate * 1.05) {
        dlog('并发 ' + conc + '→' + trialFrom + '：升档吞吐量无明显收益，暂缓加速');
        conc = trialFrom;
        trialFrom = 0;
        baselineRate = 0;
        pauseUntil = now + CONC_PAUSE_MS;
        return;
      }
      trialFrom = 0;
      baselineRate = rate;
      if (conc >= CONC_MAX || now < pauseUntil) return;
      trialFrom = conc;
      conc++;
      if (ctl.xhs) wakeRequests();
      dlog('并发 ' + trialFrom + '→' + conc + '：当前吞吐量 ' + UI.fmtBytes(rate) + '/s，试探升档');
    }

    /**
     * 取一片，带重试。
     *
     * 一场下来几百片，任何一片偶发 5xx / 连接重置都会让整场白下 ——
     * 对用户来说「慢」还不如「重来」疼。所以单片最多试 SEG_RETRY 次，
     * 退避 250 / 1000 / 2250 毫秒（attempt² × 250）。
     * 限定类状态码（429/503/509）另外触发降档。
     */
    function fetchOne(i) {
      var attempt = 0;
      function go() {
        if (ctl.aborted || ctl.failed) return Promise.reject(new Error('已取消'));
        return fetchSegment(plan.segments[i], plan, ctl, {
          onData: function (size) {
            segmentBytes[i] = (segmentBytes[i] || 0) + size;
            heldBytes += size;
            updateTransfer();
          },
          beforeRead: function (signal) { return waitForSpace(i, signal); },
          reset: function () { releaseSegment(i); },
          onRateLimited: onRateLimited,
          label: (i + 1) + '/' + n,
          requestSlot: ctl.xhs ? function (signal, run) { return requestSlot(i, signal, run); } : null
        }).catch(function (err) {
          releaseSegment(i);
          if (ctl.aborted || ctl.failed) throw err;
          if (ctl.recovery && ctl.recovery.enabled()) throw err; // 解密错误不可盲目重试。
          var st = err && err.status;
          if (st === 429 || st === 503 || st === 509) onRateLimited();
          if (st === 401 || st === 403 || st === 404) throw err;
          if (attempt >= SEG_RETRY) throw err;
          attempt++;
          return sleep(250 * attempt * attempt, ctl.abortCtl ? ctl.abortCtl.signal : undefined).then(go);
        });
      }
      return go();
    }

    var nextFetch = 0;      // 下一个要发出的片号
    var writePtr = 0;       // 下一个要写入的片号
    var nInflight = 0;      // 请求未完成的片数（含重试中；已到手等写入的不算）

    /**
     * 取一片并登记进 inflight。两个与旧写法的关键差异：
     *   ① **失败不 delete 也不裸挂 rejection**：errback 把失败当场消化成
     *      {ok:false, e} 结构化结果存回 inflight[i] —— 失败片从「请求失败」
     *      到「writeLoop 按序推进到它」中间有个窗口（写入循环还在写前面的
     *      片），若挂裸 rejected promise，这段窗口无人认领，浏览器控制台会
     *      报 unhandledrejection。转成普通值后失败照样在写入循环里冒泡、
     *      打断下载，但全程没有无主 rejection。
     *   ② 成功也包成 {ok:true, v}，写入循环按统一结构消费。
     */
    function get(i) {
      if (inflight[i]) return inflight[i];
      nInflight++;
      inflight[i] = fetchOne(i).then(function (buf) {
        nInflight--;
        // 兼容仅能回报整片大小的取片实现。
        if (!segmentBytes[i]) { segmentBytes[i] = buf.byteLength; heldBytes += buf.byteLength; }
        fetchedBytes += segmentBytes[i];
        fetchedCount++;
        updateTransfer();
        if (ctl.recovery && ctl.recovery.noteOk) ctl.recovery.noteOk();
        onSegmentOk(buf.byteLength);
        schedule();          // 一片到手腾出一个在飞名额（升档后也能立刻多补）
        return { ok: true, v: buf };
      }, function (err) {
        nInflight--;
        schedule();          // 失败同样腾名额；abort 后 schedule 自会闭嘴
        return { ok: false, e: err };
      });
      return inflight[i];
    }

    /* ---- 调度器：fetch 与写入解耦（2026-10-21 实打实提速）----
     * 旧写法 loop(i)：写完第 i 片才把窗口 [i, i+conc) 往前推 —— 写盘一慢
     * （FSA 磁盘 IO 与 mux.js 转封装都在主线程排队），窗口只出不进，
     * 在飞请求数一路掉到 0，带宽整段空转。读数上的表现就是「速度忽快忽慢」。
     *
     * 新写法把两件事拆开：
     *   · schedule() 只管发请求：在飞 < conc 且「已发出未消费」领先 writePtr
     *     不足 BUFFER_MAX 片（内存上限）。每当「任何一片到手 / 失败」或
     *     「写完一片」都补发 —— 网络只要还有名额就永远满载；
     *   · writeLoop(i) 只管按序消费：等 inflight[i] 到手 → 写 → 推进。
     *     写入多慢都不拖累取片。
     *
     * 失败如何冒泡：某片重试耗尽后 inflight[i] 保存失败结果，
     * writeLoop 消费到它就整体 reject —— 取片失败一定会打断下载，
     * 不会因为解耦而被吞掉。
     */
    function schedule() {
      if (ctl.aborted || ctl.failed) return;
      if (ctl.recovery && ctl.recovery.mode) return;
      while (nextFetch < n && nextFetch - writePtr < BUFFER_MAX && nInflight < conc) {
        var reserve = estimateSegment(nextFetch);
        if (nextFetch !== writePtr && heldBytes + (nInflight + 1) * reserve > BUFFER_BYTES) break;
        get(nextFetch++);
      }
    }

    function writeLoop(i) {
      if (ctl.aborted) return Promise.reject(new Error('已取消'));
      if (i >= n) return stream.end().then(function (b) { return b || bytesWritten; });
      ctl.phase = '下载分片';
      var since = 0;
      var inputSize = 0;
      return waitReady(ctl).then(function () {
        schedule();
        return inflight[i];
      }).then(function (r) {
        if (ctl.aborted) throw new Error('已取消');
        if (!r.ok) throw r.e;          // 失败片在这里冒泡打断整场下载
        return waitReady(ctl).then(function () {
          inputSize = segmentBytes[i];
          since = Date.now();
          transfer.writeStartedAt = since;
          return stream.write(r.v);
        });
      }).then(function () {
        wrote(inputSize, since);
        inflight[i] = null;
        writePtr = i + 1;
        releaseSegment(i);
        bytesWritten = sink.bytes;
        onProgress(i + 1, n, bytesWritten, conc);
        schedule();          // 写完腾出缓冲名额，立刻补发
        return writeLoop(i + 1);
      });
    }

    return initP.then(function () { schedule(); return writeLoop(0); });
  }

  /* ==========================================================
   * 六、按钮点击 → 确认卡 → 下载
   * ========================================================== */

  /**
   * 无声音地「唤醒」一次播放器，让页面自己去请求回放清单。
   *
   * 【为什么需要这一步】
   *   用户 2026-10-18 的明确要求：不点开播放也能直接唤起下载。
   *   但清单只能从**页面自己发出的网络请求**里嗅到 —— 页面不播就不请求，
   *   我们再怎么找也找不到地址。所以这里替用户点一下：
   *   静音 → play() → 1.8 秒后暂停 → 还原播放进度与静音状态。
   *   对用户来说画面动一下、没有声音；换来的是「不点播放也能下」。
   *
   * @returns {Promise<boolean>} 是否真的唤醒过（没有 video / 已在播 → false）
   */
  function wakePlayer(xhs) {
    var v = xhs ? document.querySelector(XHS_PLAYER + ' video') : UI.mainVideo();
    if (!v || !v.paused) return Promise.resolve(false);

    var wasMuted = v.muted;
    var at = v.currentTime || 0;
    var p;
    try {
      v.muted = true;
      p = v.play();
    } catch (e) {
      try { v.muted = wasMuted; } catch (e2) { /* 还原失败不影响主流程 */ }
      return Promise.resolve(false);
    }

    return Promise.resolve(p).then(function () {
      return new Promise(function (resolve) {
        setTimeout(function () {
          try { v.pause(); } catch (e) { /* 已销毁就算了 */ }
          try { if (at > 0.2) v.currentTime = at; } catch (e) { /* 直播流不可 seek */ }
          try { v.muted = wasMuted; } catch (e) { /* 同上 */ }
          resolve(true);
        }, 1800);
      });
    }).catch(function () {
      try { v.muted = wasMuted; } catch (e) { /* 忽略 */ }
      return Promise.resolve(false);
    });
  }

  function onDownloadClick() {
    if (state.running) {
      // 下载进行中，按钮的职责变成「详情开关」（2026-10-18 用户定：
      // 详情框整合进按钮，最小化形态就是按钮本身）—— 点一下开、再点一下收。
      // 不再提示「已有下载在进行」：那句话在旧版（卡片钉在右下角）才有意义，
      // 现在点按钮就是去看进度，不该被打断。
      if (UI.toggleProgress) UI.toggleProgress();
      return;
    }

    if (!enabled() || state.reading) return;
    var xhs = null;
    if (pageKind() === 'xhs') {
      xhs = META.xhsSession(xhsSessionHeader());
      xhs.roomId = xhsRoomId();
      if (!xhs.duration) {
        say('还没读到开播时长，请稍后重试', 'warning');
        return;
      }
    }

    function isCurrentSession() {
      return !xhs || (pageKind() === 'xhs' && xhs.roomId === xhsRoomId() && enabled());
    }

    function read() {
      return isCurrentSession() ? buildSession(xhs) : null;
    }

    state.reading = true;
    UI.setBtn('busy', '正在读取');
    UI.hideCard();
    dlog('点击下载按钮 · 页面=' + pageKind() + ' · ' + location.hostname + location.pathname);

    gather().then(read).then(function (res) {
      if (!res || res.plan || !res.noMedia || !isCurrentSession()) return res;
      // 一条媒体地址都没抓到 ⇒ 页面可能还没开始拉流。
      // 替用户静音播一下就自愈，省得他「先点播放、再回来点下载」。
      UI.setBtn('busy', '正在加载回放');
      return wakePlayer(xhs).then(function (woke) {
        if (!woke) return res;
        return gather().then(read);
      });
    }).then(function (res) {
      UI.setBtn('idle');
      if (!res || !isCurrentSession()) return;

      if (!res.plan) {
        if (!res.retryable) UI.setBtn('dead', '未找到回放');
        say(res.reason || '没有找到可下载的回放', 'error', '', res.detail || '');
        return;
      }

      state.session = res;
      var st = xhs ? xhs.time : META.sessionTime();
      var t = st.when;
      var expected = res.expected || res.plan.total || 0;

      UI.showCard({
        timeText: st.fromPage ? (t.y + '-' + pad2(t.m) + '-' + pad2(t.d) + ' ' + pad2(t.hh) + ':' + pad2(t.mm)) : '未获取',
        durationSec: expected || res.plan.total,
        bytes: res.bytes,
        segCount: res.plan.segments.length,
        qualityText: res.plan.height ? res.plan.height + 'P' : '',
        tracks: res.plan.tracks,
        encrypted: !!(res.plan.key && res.plan.key.method === 'AES-128'),
        playbackNote: res.playbackNote,
        ext: res.ext || '.mp4',
        fileName: META.fileNameFor(t, xhs ? '小红书' : '抖音'),
        warn: res.warn,
        warnBad: res.blocked,
        blocked: res.blocked
      }, function (name) {
        // 用户可能在输入框里改了名；最终以他的为准
        if (isCurrentSession()) runDownload(res.plan, name, res.bytes);
      });
    }).catch(function (err) {
      UI.setBtn('idle');
      var errMsg = (err && err.message) || String(err);
      dlog('读取回放失败：' + errMsg);
      say('读取回放失败：' + clip(errMsg, 22), 'error', '', '读取回放失败：' + errMsg);
    }).finally(function () {
      state.reading = false;
    });
  }

  /**
   * 诊断日志：进调试面板 + 诊断内核的报告。
   *
   * 2026-10-19 用户报「没法复制诊断结果」时才发现：回放模块**一条日志都没打**，
   * 即使面板能打开也全是空的，报告里没有证据 —— 等于白抓。
   * 这里只打「判定依据」：候选、选中哪条、轨道、覆盖率、起止与错误；
   * 每片进度只打整十百分比，避免把面板刷爆。
   */
  function dlog(msg) {
    try {
      if (typeof window.debugLog === 'function') window.debugLog('[回放] ' + msg);
    } catch (e) { /* 面板不在场就算了，日志不该影响下载 */ }
  }

  /** 日志里的地址去掉 query（token 之类既不安全也太长），只留尾部便于对号 */
  function shortUrl(u) {
    var s = String(u || '').split('?')[0];
    return s.length > 64 ? '…' + s.slice(-64) : s;
  }

  /**
   * 条上只留一句。
   *
   * 用户 2026-10-19：「报错的提示词太长了」—— 消息条在左下角只有一行宽，
   * 几十个字必然被截成「…」，还不如一开始就短。所以进条的一律压到一句，
   * 完整原因走第 4 个参数进消息盒子（盒子里每条有 6 行可用）。
   * @param {string} s
   * @param {number} n 上限字数（含省略号）
   */
  function clip(s, n) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  /**
   * 提示：条上短文案、盒子存全文，两处都按三段式（来源 ｜ 值 ｜ 结果数）。
   *
   * UI.say 会优先调 dialog.js 的 setStatus —— 回放页的 manifest 已带
   * dialog.js + msgbox.css，用的是同一套消息盒子；只有 setStatus 不在场时
   * 才退回 UI 自渲染的轻提示。
   * ⚠️ 旧注释说「回放页没 style.css，调 setStatus 会变成裸文字」，那是
   *    2026-10-18 拆文件之前的事，别按旧结论改回自渲染。
   *
   * @param {string} text 条上的短文案
   * @param {string} type
   * @param {string} [count] 三段式结果数
   * @param {string} [full] 进消息盒子的完整文案（不传就与 text 相同）
   */
  function say(text, type, count, full) {
    UI.say(text, type, { source: '回放下载', count: count || '', full: full || '' });
  }

  /* ==========================================================
   * 七、启动 / 停用
   * ========================================================== */

  var remountTimer = null;

  /** 按钮壳是否还在页面上（SPA 切场次时会被平台连播放器一起重建掉） */
  function hostAlive() {
    var el = document.getElementById('dyc-replay-host');
    return !!(el && document.contains(el));
  }

  function attach() {
    UI.mount(pageKind() === 'xhs' ? XHS_PLAYER : undefined);
    UI.setBtn(state.running ? 'busy' : 'idle', state.running ? '下载中' : undefined);
    UI.onBtnClick(onDownloadClick);
    // 平台切页 / 换场次会把按钮壳连进度卡一起拆掉重建。下载还在跑时必须把
    // 详情卡静默重建（收起态、内容骨架齐全），否则点按钮 toggleProgress
    // 打开的是一张空卡甚至毫无反应 —— 用户 2026-10-21 实测「切到顶栏其他
    // 分页，回来按钮点不开、不知道有没有在运行」正是这条链。
    // 数据不用手填：onProgress 每片都回调，下一次回调就把新卡填到当前进度。
    if (state.running && state.dlName && typeof UI.showProgress === 'function') {
      UI.showProgress(state.dlName, { silent: true, xhs: state.control && state.control.xhs,
        autoRetry: state.control && state.control.autoRetry });
    }
  }

  /** 上一次 tick 见到的路由：用于「切走又没被拦住」时补一句状态（初值 null = 尚未记录） */
  var lastRoute = null;

  /** 轮询体：每 2 秒对一次「现在该不该有按钮 / 按钮还在不在」 */
  function tick() {
    // 路由对比：guard 的顶栏 confirm 拦不住的切页（键盘快捷键 / 平台绕开
    // 事件系统）会走到这里 —— 下载还在跑就报一句，用户不用切回复盘页才知道。
    // lastRoute 为 null（首次）只记录不报；confirm 拦成功时路由没变，也不会报。
    var routeNow = location.href;
    if (lastRoute !== null && routeNow !== lastRoute && pageKind() === 'xhs') UI.hideCard();
    if (state.running && lastRoute !== null && routeNow !== lastRoute) {
      say('已切换页面，下载仍在进行', 'info', '勿关此页');
    }
    lastRoute = routeNow;

    if (!enabled()) {
      if (hostAlive()) UI.unmount();
      syncStatusBar(false);
      return;
    }
    syncStatusBar(true);
    if (!hostAlive()) attach();
    // host 在、但播放器可能刚渲染出来 / 刚换场次 ⇒ 顺手重算一次落点，
    // 否则按钮会停在上一次的位置（比如一直贴在视口兜底位）。
    else if (typeof UI.positionHost === 'function') UI.positionHost();
  }

  /**
   * 支持页的消息与调试入口常驻；回放模块只控制自己的下载按钮。
   */
  function syncStatusBar(on) {
    if (on || (typeof dycIsSupportedPage === 'function' && dycIsSupportedPage(location.href))) {
      if (document.getElementById('dyb-status-bar')) return;
      if (document.body && typeof ensureStatusBar === 'function') {
        try { ensureStatusBar(); } catch (e) { /* 尽力而为 */ }
      }
      return;
    }
    var bar = document.getElementById('dyb-status-bar');
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
  }

  /* ---------- SPA 路由切换：立刻对一次，不等那 2 秒 ----------
   * 这套后台切页不触发任何导航事件，只调 history.pushState / replaceState。
   * 2 秒轮询是兜底；但用户点一下顶部按钮，按钮就该「立刻」出来，
   * 所以把两个 history 方法包一层，切完就催一拍（80ms 去抖，等页面渲染完）。
   * 只包一次：`__dycReplayHooked` 防重复注入时叠加。
   */
  var routeTimer = 0;

  function scheduleTick() {
    if (routeTimer) return;
    routeTimer = setTimeout(function () { routeTimer = 0; tick(); }, 80);
  }

  function hookRoute() {
    // 整体 try 包住：history / addEventListener 都是「有最好、没有也不致命」的
    // 加速手段，真拿不到就只靠 2s 轮询，功能不能因此挂掉。
    try {
      ['pushState', 'replaceState'].forEach(function (k) {
        var orig = history[k];
        if (typeof orig !== 'function' || orig.__dycReplayHooked) return;
        var wrapped = function () {
          var r = orig.apply(this, arguments);
          scheduleTick();
          return r;
        };
        wrapped.__dycReplayHooked = true;
        try { history[k] = wrapped; } catch (e) { /* history 被冻结 */ }
      });
      window.addEventListener('popstate', scheduleTick);
      window.addEventListener('hashchange', scheduleTick);
    } catch (e) {
      /* 环境不支持：轮询兜底 */
    }
  }

  /**
   * 建轮询（幂等）。
   *
   * ⚠️ **必须无条件建**，不能只在「此刻生效」时建 —— 这是 2026-10-18 用户
   * 反馈「第一次进入这个页面不会出现下载按钮」的根因：
   *   直播服务平台是 SPA，先进门户/列表再点进回放；首帧那一刻页面上还没有
   *   video，`pageKind()` 判不出来 ⇒ enabled() 为 false ⇒ 旧代码直接不 start()
   *   ⇒ 轮询压根没建 ⇒ 等播放器真渲染出来时，没有任何东西会去补挂按钮。
   *   只有刷新一次、赶上 video 已存在的时机，按钮才出现 —— 正是用户描述的
   *   「第一次进入没有、刷新才有」。
   *
   * 用低频轮询（2s）而不是 MutationObserver：页面 DOM 变动太频繁，
   * observer 回调里做查询是明确的性能反模式（perf-check R8），
   * 而这里只需要「按钮还在不在」，2 秒粒度完全够。
   */
  function ensurePoll() {
    if (remountTimer) return;
    remountTimer = setInterval(tick, 2000);
  }

  function start() {
    ensurePoll();
    hookRoute();
    tick();
  }

  var prevOn = null;    // 上一次的下载开关值；null = 还没读到初始态

  /* 「上次下载未完成」回执：真导航（刷新 / 跳转）会杀掉页面里的下载，
   * 但 sessionStorage 的 BUSY_KEY 标记来不及清 —— 回来时据此报一句，
   * 不然用户只看到一枚安静的按钮，根本不知道刚才的下载已经白下了。
   * 标记在下载收尾（成功 / 失败 / 取消）时都会被清掉，只有「页面死了」
   * 这种来不及收尾的情况才会留到这里。延迟 1.2s 是等消息盒子建好。 */
  (function () {
    try {
      var unfinished = sessionStorage.getItem(BUSY_KEY);
      if (unfinished) {
        sessionStorage.removeItem(BUSY_KEY);
        setTimeout(function () {
          say('上次下载未完成：' + clip(unfinished, 14), 'warning', '',
            '上一次的回放下载（' + unfinished + '）没有完成 —— 页面刷新或跳转会导致下载中断。请重新下载。');
        }, 1200);
      }
    } catch (e) { /* sessionStorage 不可用（隐私模式等）就跳过 */ }
  })();

  dycReadFlags().then(function (f) {
    flags = f;
    // 初始态按**当前页面所属平台**的那个开关算（见 flagOn）：
    // 抖音复盘页读 dyReplayDownload，小红书运营版大屏读 xhsReplayDownload。
    var on = !pageKind() ? false : flagOn(pageKind());
    // 初始态在这里记下来：否则 prevOn 一直是 null，页面加载后**第一次**
    // 拨开关会被当成「首次读」而静默（回声被吃掉，用户以为没生效）。
    if (prevOn === null) prevOn = on;
    // 建轮询这件事与 on 无关（理由见 ensurePoll 的长注释），tick 自己会判。
    start();
  });

  dycWatchFlags(function (f) {
    var resumeWasOn = flags.replayResume !== false;
    flags = f;
    // 关闭恢复开关时释放等待，保留现有下载；后续失败沿用原来的结束流程。
    if (state.control && resumeWasOn !== (flags.replayResume !== false)) {
      if (flags.replayResume === false) state.control.resume();
      else state.control.refresh();
    }
    // 同上：只看本页所属平台的那枚开关，另一平台的开关拨动与本页无关。
    var kind = pageKind();
    var now = kind ? flagOn(kind) : false;
    if (now === prevOn) return;
    var initialized = prevOn !== null;
    prevOn = now;
    if (!kind) return;
    if (initialized) UI.say(now ? '已开启' : '已关闭', 'info', { source: '回放下载' });
    if (now) start();
    else tick();
  });

  // 首屏兜底：文档解析 / 播放器渲染都可能比脚本慢，多敲几次「现在该挂了吗」。
  // 轮询已是主力，这里只补前面几百毫秒的空窗，让按钮尽早出现。
  [200, 600, 1200, 3600].forEach(function (ms) {
    setTimeout(tick, ms);
  });

  /* 离线自测钩子（生产路径不受影响）。
   * 并发自适应、单片重试、进度口径这三件事全在 doWrite 的闭包里，
   * 不导出就只能靠真机观察 —— 而这三处恰恰最容易悄悄改坏。
   * 只有自测脚本会先注入 window.__DYC_REPLAY_DEBUG__ 再加载本文件。 */
  if (window.__DYC_REPLAY_DEBUG__) {
    window.__DYC_REPLAY_TEST__ = {
      doWrite: doWrite,
      remainingSeconds: remainingSeconds,
      fmtEta: fmtEta,
      estimateBytes: estimateBytes,
      buildSession: buildSession,
      runDownload: runDownload,
      fetchSegment: fetchSegment,
      pageKind: pageKind,
      enabled: enabled,
      // 轨道探测与选流（2026-10-18 加：用户下到没画面的文件后要能离线自证）
      probeContainer: probeContainer,
      tsTracks: tsTracks,
      fmp4Tracks: fmp4Tracks,
      verdict: verdict,
      trackText: trackText,
      looksAudioUrl: looksAudioUrl,
      evaluate: evaluate,
      pickBest: pickBest,
      choosePlayable: choosePlayable
    };
  }

  /* 按需加载 mux.min.js：已在场直接通过；并发请求共用 Promise；失败清缓存允许重试，
   * 返回 false 后由 createTsStream 抛原有明确报错（不静默）。 */
  var muxLoadPromise = null;
  function hasMuxVendor() {
    try { return !!(window.muxjs && window.muxjs.mp4 && window.muxjs.mp4.Transmuxer); }
    catch (e) { return false; }
  }
  function ensureMuxJs() {
    if (hasMuxVendor()) return Promise.resolve(true);
    if (muxLoadPromise) return muxLoadPromise;
    muxLoadPromise = new Promise(function (resolve) {
      var settled = false;
      function finish() { if (settled) return; settled = true; resolve(hasMuxVendor()); }
      var timer = setTimeout(finish, 10000);
      try {
        chrome.runtime.sendMessage({ type: 'dyc:ensureMuxJs' }, function () {
          try { void chrome.runtime.lastError; } catch (e0) {}
          clearTimeout(timer);
          finish();
        });
      } catch (e) { clearTimeout(timer); finish(); }
    }).then(function (ok) {
      if (!ok) muxLoadPromise = null;
      return ok;
    });
    return muxLoadPromise;
  }
  function ensureMuxForDownload(passthrough) {
    if (passthrough || hasMuxVendor()) return Promise.resolve();
    return ensureMuxJs().then(function () {});
  }
})();
