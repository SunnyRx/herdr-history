import {spawn} from 'node:child_process';
import {existsSync,watch} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {isMain} from './lib.js';
import {defaultLanguage,translator} from './i18n.js';
import {history,scan} from './records.mjs';
import {diagnostics} from './diagnostics.mjs';

export function relevant(event) {
  if (Array.isArray(event.terminals) || event.method==='missed')return true;
  return event.method==='event' && !['size','doc'].includes(event.params?.type);
}

// A finished event carries time and address but no PID. Remember the minimal
// identity from this stream's snapshot/creation so --rm terminals can still
// be matched even if Core has already removed the finished row at scan time.
export function eventTracker() {
  const live=new Map(),exits=new Map();
  function remember(t) {
    if(t?.state==='live' && t.address && t.pid && t.created_ms)
      live.set(t.address,{pid:t.pid,created_ms:t.created_ms});
  }
  return {exits,accept(event) {
    const p=event.params;
    if(Array.isArray(event.terminals) || event.method==='missed') {
      live.clear();
      for(const t of event.terminals??p?.terminals??[])remember(t);
    } else if(event.method==='event' && p?.terminal) {
      const t=live.get(p.terminal);
      if(p.type==='finished' && t && Number.isSafeInteger(p.data?.finished_ms) && p.data.finished_ms>=t.created_ms)
        exits.set(p.terminal,{...t,finished_ms:p.data.finished_ms});
      if(['finished','removed','lost','restarted','created'].includes(p.type))live.delete(p.terminal);
      if(['created','restarted'].includes(p.type))remember(p.data);
    }
  }};
}

// A single event subscription per installation, independent of the visible
// panel. Reconcile on reconnect and occasionally for silent shell returns.
function run() {
  const files=history(),events=eventTracker();
  const log=diagnostics(files.folder);
  let pending,periodic,watcher,stream,reconnect,stopped=false,lastHealth=0,lastState;
  const stop=()=>{
    if(stopped)return;
    log('stop');
    stopped=true;
    clearTimeout(pending);clearInterval(periodic);clearTimeout(reconnect);
    watcher?.close();stream?.kill();
  };
  const schedule=(ms=350)=>{
    if(stopped || pending)return;
    pending=setTimeout(reconcile,ms);
  };
  const reconcile=()=>{
    pending=null;
    if(!existsSync(join(import.meta.dirname,'mod.json')))return stop();
    let info,failure;
    try {info=scan(files,undefined,events.exits);events.exits.clear();} catch(e) {info={status:'error'};failure=e;}
    if(!info)return stop();
    if(info.confirmShell)schedule(2100);
    if(info.added || info.discarded || JSON.stringify(info)!==lastState || Date.now()-lastHealth>=45000) {
      log('scan',info,failure);
      try {files.health(info);lastHealth=Date.now();lastState=JSON.stringify(info);} catch(e) {log('health',{status:'error'},e);}
    }
  };
  const subscribe=()=>{
    if(stopped)return;
    stream=spawn('hc',['events','--json'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
    const lines=createInterface({input:stream.stdout,crlfDelay:Infinity});
    lines.on('line',line=>{
      try {
        const event=JSON.parse(line);
        events.accept(event);
        if(relevant(event))schedule();
      } catch {schedule();}
    });
    stream.on('error',()=>schedule());
    stream.on('close',()=>{if(!stopped){log('reconnect');reconnect=setTimeout(subscribe,5000);}});
  };
  files.locked(()=>{});
  log('start');
  try {
    watcher=watch(files.folder,(_,name)=>{
      if(name && name!=='recent.json')return;
      try {if(!files.read().enabled)stop();} catch { /* Report on next scan. */ }
    });
    watcher.on('error',()=>watcher.close());
  } catch { /* periodic scan checks enabled as well */ }
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  periodic=setInterval(()=>schedule(0),60000);
  subscribe();schedule(0);
}

if(isMain(import.meta.url)) {
  if(process.argv[2]==='--watch')run();
  else throw Error(translator(defaultLanguage)('使用 node action.mjs start 启动记录'));
}
