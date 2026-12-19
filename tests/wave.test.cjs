const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../src/external-player.js'),'utf8');
test('wave label follows exact loaded source and disappears on fallback or title transition', () => {
  let mark;
  const title = {children:[{textContent:'Song'}],dataset:{},removeAttribute(){},append(node){node.parentElement=this;mark=node;}};
  const document = {head:{append(){}},querySelector:q=>q.startsWith('style')?null:mark,
    createElement:()=>({dataset:{},setAttribute(){},remove(){mark=null;this.parentElement=null;}})};
  const patch = {sourceInfo:(id,url)=>id==='42' && url==='blob:loaded'};
  const refresh = vm.runInNewContext('(()=>{'+source.slice(source.indexOf('function loadedLabel'),source.indexOf('function refresh()'))+'return waveStatus})()',{document,__ymSongPatch:patch});
  const entity = {data:{meta:{id:'42',title:'Song'}},mediaSourceData:{data:{urls:['blob:loaded']}}};
  refresh(title,entity);
  const first = mark;
  assert.ok(first);
  refresh(title,entity);
  assert.equal(first,mark);
  entity.mediaSourceData.data.urls[0]='https://official.invalid';
  refresh(title,entity);
  assert.equal(mark,null);
  entity.mediaSourceData.data.urls[0]='blob:loaded';
  title.children[0].textContent='Next';
  refresh(title,entity);
  assert.equal(mark,null);
});
for (const fullscreen of [false, true]) test((fullscreen ? 'fullscreen' : 'bottom bar') + ' requires matching active source, removes stale labels and avoids duplicates', () => {
  let mark;
  const container = {append(label){assert.ok(!mark);mark=label;label.parentElement=this;}};
  const title = {href:'https://music.yandex.ru/album?trackId=42',closest:()=>container};
  const document = {querySelector:q=>q.includes('TRACK_TITLE')?title:mark,
    createElement:()=>({dataset:{},style:{},firstElementChild:{style:{}},setAttribute(){},remove(){mark=null;}})};
  const patch = {sourceInfo:(id,url)=>url==='blob:active'?{id}:null};
  const refresh = vm.runInNewContext('(()=>{'+source.slice(source.indexOf('function loadedLabel'),source.indexOf('function waveStatus'))+'return barStatus})()',{document,URL,location:{href:title.href},__ymSongPatch:patch});
  const entity = {data:{meta:{id:'42'}},mediaSourceData:{data:{urls:['blob:active']}}};
  refresh(entity,fullscreen);refresh(entity,fullscreen);assert.ok(mark);
  assert.equal(mark.dataset[fullscreen ? 'ymspFullscreenMark' : 'ymspTrackMark'],'');
  assert.match(mark.innerHTML,/Без цензуры/);
  title.href='https://music.yandex.ru/album?trackId=43';
  refresh(entity,fullscreen);assert.equal(mark,null);
  entity.data.meta.id='43';refresh(entity,fullscreen);assert.ok(mark);
  entity.mediaSourceData.data.urls[0]='https://official.invalid';
  refresh(entity,fullscreen);assert.equal(mark,null);
});
