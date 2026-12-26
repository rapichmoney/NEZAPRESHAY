'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {plan} = require('../tools/plan.cjs');
const {readArchive} = require('../tools/asar.cjs');
const prefix = 'app/_next/static/chunks/';
const wrap = modules => '(self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[9],{'+modules+'}]);';
const resource = (id, url) => id+':function(module){class Renamed extends Base {async getFileInfo(options){return this.httpClient.get("'+url+'")} async getFileInfoBatch(options){return this.httpClient.get("'+url+'/batch")}}module.exports=Renamed}';
const one = resource(777,'get-file-info'), two = resource(123,'resources/v2/file-info');
const player = wrap('43:()=>{class AudioFile {get src(){return this.data.urls[0]+this.getQueryParamsString()+this.positionSec}get mirrorUrls(){return []}getQueryParamsString(){return new URLSearchParams()}}}');
function fixture(modules,extra={}) {
  const entries = new Map(Object.entries({'package.json':'{"name":"YandexMusic","version":"6.99.17"}',
    [prefix+'abc.js']:wrap(modules),[prefix+'new/layout.js']:player,...extra}));
  return {entries:new Map([...entries.keys()].map(k=>[k,{}])),read:key=>Buffer.from(entries.get(key))};
}
const run = archive => plan(archive,{tracks:[]},{auto:true});
test('new release: renamed assets, classes, parameters and reordered webpack modules',()=>{
  const result = run(fixture(two+','+one));
  assert.equal(result.detection,'structure');
  const context = {self:{},Base:class {}};
  vm.runInNewContext(result.changes.get(prefix+'abc.js').toString(),context);
  for (const id of [777,123]) {
    const module = {};
    context.self.webpackChunk_N_E[0][1][id](module);
    assert.doesNotMatch(String(module.exports.prototype.getFileInfo),/^async getFileInfo\(options\)/);
  }
  assert.match(result.changes.get(prefix+'new/layout.js').toString(),/retain/);
});
test('ambiguous and incomplete updates fail closed',()=>{
  assert.throws(()=>run(fixture(one)),/matches-1-0-1/);
  assert.throws(()=>run(fixture(one+','+two.replace('info\/batch','info\/other'))),/matches-1-0-1/);
  assert.throws(()=>run(fixture(one+','+two,{[prefix+'dup.js']:player})),/matches-1-1-2/);
  assert.throws(()=>run(fixture(one+','+two,{[prefix+'alt.js']:wrap(one)})),/matches-2-1-1/);
  assert.throws(()=>plan(fixture(one+','+two),{tracks:[]}));
});
test('installed client with unknown version and renamed chunks', {skip:!process.env.YMSP_TEST_ARCHIVE},()=>{
  const a=readArchive(process.env.YMSP_TEST_ARCHIVE);
  const names=new Map();let n=0;
  for(const [name,entry] of a.entries) if(name.startsWith(prefix)&&name.endsWith('.js')&&!entry.unpacked&&!entry.link) names.set(prefix+(++n)+'.js',name);
  const result=run({entries:new Map([...names.keys()].map(k=>[k,{}])),read:key=>key==='package.json'?Buffer.from('{"name":"YandexMusic","version":"7.1.23"}'):a.read(names.get(key))});
  assert.equal(result.changes.size,2);
});
