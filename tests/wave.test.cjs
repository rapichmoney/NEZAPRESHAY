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
  const refresh = vm.runInNewContext('('+source.slice(source.indexOf('function waveStatus'),source.indexOf('function refresh()'))+')',{document,__ymSongPatch:patch});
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
