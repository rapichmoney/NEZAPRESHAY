'use strict';
// Acorn 8.15.0, bundled for offline launches. Never evaluate client code during discovery.
const endpoints = ['get-file-info', 'resources/v2/file-info'];
const name = node => node?.name ?? node?.value;

function calls(method, endpoint) {
  if (!method?.value.async) return false;
  const stack = [method.value.body];
  while (stack.length) {
    const node = stack.pop();
    const callee = node.callee;
    if (node.type === 'CallExpression' && callee?.property?.name === 'get' &&
        callee.object?.property?.name === 'httpClient' && callee.object.object?.type === 'ThisExpression' &&
        node.arguments[0]?.value === endpoint) return true;
    if (/Function|Class/.test(node.type)) continue;
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) stack.push(...child.filter(item => item?.type));
      else if (child?.type) stack.push(child);
    }
  }
  return false;
}

function discover(archive) {
  const {parse} = require('./vendor/acorn/acorn.cjs');
  const hits = [[], []], players = [];
  for (const [file, entry] of archive.entries) {
    if (entry.unpacked || entry.link || !/^app\/_next\/static\/chunks\/.+\.js$/.test(file)) continue;
    const bytes = archive.read(file);
    if (!bytes.includes('getFileInfoBatch') && !bytes.includes('getQueryParamsString')) continue;
    const text = bytes.toString();
    if (text.includes('/* YandexMusic-SongPatch ')) throw Error('already-patched');
    const ast = parse(text, {ecmaVersion:'latest'});
    for (const statement of ast.body) {
      const push = statement.expression;
      if (push?.type !== 'CallExpression' || push.callee.property?.name !== 'push' ||
          push.callee.object?.left?.property?.name !== 'webpackChunk_N_E') continue;
      const modules = push.arguments[0]?.elements?.[1]?.properties || [];
      for (const prop of modules) {
        const body = prop.value?.body;
        if (body?.type !== 'BlockStatement') continue;
        for (const cls of body.body) {
          if (cls.type !== 'ClassDeclaration' || !cls.id) continue;
          const methods = new Map(cls.body.body.filter(m => m.type === 'MethodDefinition' && !m.static && !m.computed).map(m => [name(m.key), m]));
          if (cls.superClass && methods.has('getFileInfoBatch')) {
            endpoints.forEach((url, i) => {
              if (calls(methods.get('getFileInfo'), url) && calls(methods.get('getFileInfoBatch'), url+'/batch'))
                hits[i].push({file, at:cls.end, code:';__ymspRuntime.install('+cls.id.name+');'});
            });
          }
          const src = methods.get('src'), query = methods.get('getQueryParamsString');
          if (src?.kind !== 'get' || query?.kind !== 'method' || !methods.has('mirrorUrls')) continue;
          const getter = text.slice(src.start,src.end).replace(/\s/g,'');
          if (getter.includes('this.data.urls[0]') && getter.includes('this.getQueryParamsString()') &&
              getter.includes('this.positionSec') && text.slice(query.start,query.end).includes('URLSearchParams'))
            players.push({file, src:src.value.body.start+1, query:query.value.body.start+1});
        }
      }
    }
  }
  if ([...hits,players].some(group => group.length !== 1)) throw Error('matches-'+[...hits,players].map(g=>g.length).join('-'));
  const edits = hits.flat(), player = players[0], resource = edits[0].file;
  if (resource !== edits[1].file || resource === player.file || edits[0].at === edits[1].at) throw Error('unsupported-layout');
  return {resource,player:player.file,edits,source:player};
}
function insert(text, edits) {
  for (const {at,code} of [...edits].sort((a,b)=>b.at-a.at)) text = text.slice(0,at)+code+text.slice(at);
  return text;
}
module.exports = {discover,insert};
