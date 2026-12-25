const fs=require('fs'),vm=require('vm'),assert=require('assert');
function fn(file,name){const s=fs.readFileSync(file,'utf8'),start=s.indexOf('function '+name+'('),end=s.indexOf('\n  }',start); assert(start>=0&&end>start); const c={};vm.runInNewContext(s.slice(start,end+4)+';this.f='+name,c); return c.f;}
const name='超长商品名称'.repeat(10)+'C1977';
let failed=0;
for(const [file,method,arg,want] of [
 ['src/content/channel-stock.js','extractChannelTitle',{textContent:name+' 渠道ID 123456789012'},name],
 ['src/content/channel-offline-delete.js','rowTitle',{textContent:name+' 渠道ID 123456789012'},name],
 ['src/live/search.js','shortKw','  '+name+'  ',name]]){
 try{assert.equal(fn(file,method)(arg),want)}catch(e){failed++;console.error(method+': '+e.message)}
}
const l=fs.readFileSync('src/live/locate.js','utf8');const c={};vm.runInNewContext(l.slice(l.indexOf('const NAME_PRICE_WORDS'),l.indexOf('// ==================== 卖点段切取'))+';this.f=getProductName',c);
try{assert.equal(c.f({innerText:name+' ID ￥99'}),name)}catch(e){failed++;console.error('getProductName: '+e.message)}
const loop=fs.readFileSync('src/live/auto-loop-lecture.js','utf8');
const rc={$$:()=>[],txt:r=>r.text,pageText:r=>r.text,insideExtNode:()=>false};
for(const n of ['cleanName','rowName']){const a=loop.indexOf('function '+n+'('),b=loop.indexOf('\n  }',a);vm.runInNewContext(loop.slice(a,b+4),rc);}
try{assert.equal(rc.rowName({text:name}),name)}catch(e){failed++;console.error('rowName: '+e.message)}

/* ★ 2026-12-21（反馈 #178 / #179）：rowName 取文本时整棵跳过我方 data-dyc-* 注入按钮，
 *  按钮闪字「已复制」不得混进商品名（判据是结构标记，不是文案）。 */
try {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><body>'
    + '<div id="row"><div id="mix">PM王囡囡 蓝色细闪做旧褶皱牛仔裤 NE1C1293W'
    + '<span data-dyc-code-btn="1">已复制</span><span>ID</span><span>高成交</span></div></div></body>');
  const doc = dom.window.document;
  const cut = (startMark, endMark) => {
    const a = loop.indexOf(startMark), b = loop.indexOf(endMark, a);
    assert(a >= 0 && b > a, startMark);
    return loop.slice(a, b + endMark.length);
  };
  const fnText = (n) => {
    const a = loop.indexOf('function ' + n + '('), b = loop.indexOf('\n  }', a);
    assert(a >= 0 && b > a, n);
    return loop.slice(a, b + 4);
  };
  const dctx = {
    document: doc,
    NodeFilter: dom.window.NodeFilter,
    $$: (sel, root) => Array.prototype.slice.call((root || doc).querySelectorAll(sel)),
    kindOfText: () => false
  };
  vm.createContext(dctx);
  vm.runInContext(cut('var EXT_MARKS = [', '];') + '\n'
    + ['isExtNode', 'insideExtNode', 'isPlatformTagNode', 'pageText', 'cleanName', 'rowName'].map(fnText).join('\n')
    + '\nthis.rowName = rowName; this.pageText = pageText;', dctx);
  const mix = doc.getElementById('mix');
  const cleanText = dctx.pageText(mix);
  assert(cleanText.indexOf('已复制') < 0, 'pageText 仍含我方按钮闪字: ' + cleanText);
  assert.equal(dctx.rowName(doc.getElementById('row')), 'PM王囡囡 蓝色细闪做旧褶皱牛仔裤 NE1C1293W');
} catch (e) { failed++; console.error('rowName(跳过注入按钮): ' + e.message); }

/* ★ 2026-12-23（反馈 #180 / #181）：平台「商品标签」节点（intelligentLabel* 类名）
 *  整棵跳过，不得进商品名；就算平台以后新增了词表外标签，结构排除也兜得住。 */
try {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><body>'
    + '<div id="row2"><div id="wrap2">PM王囡囡 紫金鱼戏水藻中式国风外套 ND1A0080'
    + '<span>ID</span>'
    + '<div class="intelligentLabelsNewWrapper-b16f4f">'
    + '<div class="intelligentLabelsBlock-b16f4f">商品标签:'
    + '<div class="intelligentLabel-f89bbc intelligentLabelActive-f89bbc">高点击率</div>'
    + '<div class="intelligentLabel-f89bbc">低支付率</div>'
    + '<div class="intelligentLabel-f89bbc">未来新标签</div>'
    + '</div></div></div></div></body>');
  const doc = dom.window.document;
  const cut = (startMark, endMark) => {
    const a = loop.indexOf(startMark), b = loop.indexOf(endMark, a);
    assert(a >= 0 && b > a, startMark);
    return loop.slice(a, b + endMark.length);
  };
  const fnText = (n) => {
    const a = loop.indexOf('function ' + n + '('), b = loop.indexOf('\n  }', a);
    assert(a >= 0 && b > a, n);
    return loop.slice(a, b + 4);
  };
  const dctx = {
    document: doc,
    NodeFilter: dom.window.NodeFilter,
    $$: (sel, root) => Array.prototype.slice.call((root || doc).querySelectorAll(sel)),
    kindOfText: () => false
  };
  vm.createContext(dctx);
  vm.runInContext(cut('var EXT_MARKS = [', '];') + '\n'
    + ['isExtNode', 'insideExtNode', 'isPlatformTagNode', 'pageText', 'cleanName', 'rowName'].map(fnText).join('\n')
    + '\nthis.rowName = rowName; this.pageText = pageText;', dctx);
  const row2 = doc.getElementById('row2');
  assert.equal(dctx.pageText(row2).indexOf('未来新标签') < 0, true, 'pageText 仍含平台标签节点');
  assert.equal(dctx.rowName(row2), 'PM王囡囡 紫金鱼戏水藻中式国风外套 ND1A0080');
} catch (e) { failed++; console.error('rowName(跳过平台标签节点): ' + e.message); }


/* ★ 2026-12-25（真机诊断 26.12.23.2）：平台标签区改用 tagArea / intelligentProductLabel /
 *  explainCardLabel 结构时，「高成交 专属渠道」不得混入商品名与消息盒子。 */
try {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><body>'
    + '<div id="row3" class="goodsItem-d7a4a8">'
    + '<div class="itemInfo-d7a4a8"><div class="right-d7a4a8">'
    + '<div class="rightContainer-d7a4a8">'
    + '<div id="title3" class="title-d7a4a8 titleLink-d7a4a8">【KIKI】（塑形t） 软糯气质塑型小衫弹力显瘦T- 261380</div>'
    + '<span class="rightId-d7a4a8">ID</span>'
    + '</div>'
    + '<div class="tagArea-d7a4a8"><div class="itemLabel-c52c50">'
    + '<div class="intelligentProductLabel-c52c50">'
    + '<div class="explainCardLabel-ea37d5">高成交</div>'
    + '<div class="explainCardLabel-ea37d5">专属渠道</div>'
    + '</div></div></div>'
    + '</div></div></div></body>');
  const doc = dom.window.document;
  const fnText = (n) => {
    const a = loop.indexOf('function ' + n + '('), b = loop.indexOf('\n  }', a);
    assert(a >= 0 && b > a, n);
    return loop.slice(a, b + 4);
  };
  const a = loop.indexOf('var EXT_MARKS = ['), b = loop.indexOf('];', a);
  const dctx = {
    document: doc,
    NodeFilter: dom.window.NodeFilter,
    $$: (sel, root) => Array.prototype.slice.call((root || doc).querySelectorAll(sel)),
    kindOfText: () => false
  };
  vm.createContext(dctx);
  vm.runInContext(loop.slice(a, b + 2) + '\n'
    + ['isExtNode', 'insideExtNode', 'isPlatformTagNode', 'pageText', 'cleanName', 'rowName'].map(fnText).join('\n')
    + '\nthis.rowName = rowName; this.pageText = pageText; this.cleanName = cleanName;', dctx);
  const row3 = doc.getElementById('row3');
  const cleanRowText = dctx.pageText(row3);
  assert.equal(cleanRowText.indexOf('高成交') < 0 && cleanRowText.indexOf('专属渠道') < 0, true, 'pageText 仍含标签区文字: ' + cleanRowText);
  assert.equal(dctx.rowName(row3), '【KIKI】（塑形t） 软糯气质塑型小衫弹力显瘦T- 261380');
  assert.equal(dctx.cleanName('（塑形t） 软糯气质塑型小衫弹力显瘦T- 261380 高成交 专属渠道'),
    '（塑形t） 软糯气质塑型小衫弹力显瘦T- 261380', 'cleanName 未循环剥掉 高成交 + 专属渠道 尾巴');
} catch (e) { failed++; console.error('rowName(tagArea/intelligentProductLabel 标签区): ' + e.message); }
if(failed)process.exit(1);console.log('PASS: channel stock, channel delete, search keyword, locate long names');
