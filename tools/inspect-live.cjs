'use strict';
const fs = require('./fs.cjs');
// Optional read-only QA over an explicitly enabled, loopback-only CDP port.
async function main() {
  const port = Number(process.argv[2] || 9231);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid loopback port');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find(item => item.type === 'page' && item.url.startsWith('music-application://desktop'));
  if (!target) throw Error('Yandex Music renderer not found');
  const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(); let seq = 0;
  socket.addEventListener('message', event => { const data = JSON.parse(event.data); const task = waiting.get(data.id); if (task) { waiting.delete(data.id); data.error ? task.reject(Error(data.error.message)) : task.resolve(data.result); } });
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  try {
    const audio = [];
    for (const expression of ['HTMLAudioElement.prototype', 'HTMLVideoElement.prototype']) {
      const prototype = await send('Runtime.evaluate', { expression, objectGroup: 'ymsp-qa' });
      const objects = await send('Runtime.queryObjects', { prototypeObjectId: prototype.result.objectId, objectGroup: 'ymsp-qa' });
      const inspected = await send('Runtime.callFunctionOn', { objectId: objects.objects.objectId,
        functionDeclaration: 'function(){return this.map(a=>{try{return {tag:a.tagName,paused:a.paused,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,sourceKind:(a.currentSrc||a.src||"").split(":")[0],readyState:a.readyState,error:a.error?.code||null,volume:a.volume,muted:a.muted,playbackRate:a.playbackRate}}catch{return null}}).filter(Boolean)}', returnByValue: true });
      if (inspected.exceptionDetails) throw Error(inspected.exceptionDetails.exception?.description || 'Media inspection failed');
      audio.push(...inspected.result.value.filter(media => media.sourceKind));
    }
    const patch = await send('Runtime.evaluate', { expression: '({patch:globalThis.__ymSongPatch?.snapshot(),player:document.querySelector(\'[data-test-id="PLAYERBAR_DESKTOP"]\')?.innerText,origin:location.origin,desktop:!!window.musicDesktop})', returnByValue: true });
    const report = { at: new Date().toISOString(), ...patch.result.value, audio };
    if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { await send('Runtime.releaseObjectGroup', { objectGroup: 'ymsp-qa' }); socket.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
