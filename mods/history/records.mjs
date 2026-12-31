import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {agent,canonical,home,identity,layout,localId,machineOf,record,sameProcess,sameTerminal,
  shell,snapshot,store,titleOf,withLock,write} from './lib.js';
import {explicitId,resume,verifyNative} from './session.js';
import {identifyHistory} from './metadata.mjs';

export const limit=200;
export function history(folder=join(home,'data','history')) {
  const file=join(folder,'recent.json');
  return {
    folder,
    read() {
      if(!existsSync(file))return {version:1,enabled:true,epoch:0,imported:false,active:{},recent:[]};
      const d=JSON.parse(readFileSync(file,'utf8'));
      if (d?.version!==1 || typeof d.enabled!=='boolean' || !Number.isSafeInteger(d.epoch) || !record(d.active) ||
          !Array.isArray(d.recent) || d.recent.some(e=>!e?.core || !e.id || typeof e.terminal!=='string' ||
            machineOf(e.terminal)!==e.machine || !Number.isSafeInteger(e.closed_at)))throw Error('历史记录格式异常，已暂停写入');
      return d;
    },
    save(d) {
      d.recent.length=Math.min(d.recent.length,limit);
      // Herdr can read at most 1 MiB per file. Long project paths are valid.
      while(d.recent.length && Buffer.byteLength(JSON.stringify(d,null,2))>=1024*1024)d.recent.pop();
      write(file,d);
    },
    health(data) {write(join(folder,'status.json'),{...data,pid:process.pid,at:Date.now()});},
    locked(fn) {
      mkdirSync(folder,{recursive:true});
      return withLock(join(folder,'history.lock.sqlite'),()=>fn(this.read()),1500);
    },
  };
}

export const system={snapshot,layout,now:Date.now,identify:identifyHistory,verify:verifyNative,
  parked:()=>store().readState().parked};

function location(t,view,parked,old) {
  const machine=machineOf(t.address),qualify=id=>id && machine?`${machine}/${localId(id)}`:id;
  const pane=view.panes.get(t.address),p=parked[t.address];
  const source=pane || (sameProcess(t,p)?p:null) || {};
  const space=source.space || qualify(t.labels?.['herdr.space']) || old?.space;
  const space_name=source.space_name || view.spaces.find(s=>s.id===space)?.name || (old?.space===space?old?.space_name:null);
  return {machine,space,space_name,tab:source.tab || qualify(t.labels?.['herdr.tab']) || old?.tab};
}
const key=t=>`${t.core}/${t.address}`;
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
const instance=t=>digest([t.core,t.address??t.terminal,t.created_ms,t.pid]);
function closed(item,at) {
  const {signature,checked_at,checked_state,shell_at,turn,...entry}=item;
  const id=digest([item.core,item.terminal,item.created_ms,item.foreground_pid,at]);
  return {...entry,id,closed_at:at,title:item.title||`${item.app} · ${item.terminal}`};
}
function observe(t,old,view,parked,now,io) {
  const info=identity(t),where=location(t,view,parked,old);
  const reports=Object.entries(t.records??{}).map(([id,r])=>[id,r?.app,r?.title]);
  const signature=digest([info,t.status?.session_id,t.foreground.argv,reports,t.turn]);
  const retry=!old?.session_id && (now-old?.checked_at>=60000 || old?.checked_state!==t.status.state);
  if(old?.signature===signature && !retry) {
    const {shell_at,...stable}=old;
    return {...stable,...where};
  }
  // Whitelist metadata. Neither terminal output nor arbitrary launch arguments
  // belong in the index. Missing tools or ambiguous identifiers still allow a row.
  let match;
  try {match=io.identify(t,undefined,true);} catch { /* metadata only */ }
  // A new header at the old path is not proof that the running Pi switched.
  // Retain the original UUID through failed lookups until Pi itself confirms.
  const previous=info.app==='pi' && sameProcess(t,old)?old.pi_id:null;
  if(previous && match?.pi_id!==previous && t.status?.session_id!==match?.pi_id)match=null;
  const pi_id=match?.pi_id??previous;
  return {...info,...where,terminal:t.address,signature,turn:t.turn,checked_at:now,
    checked_state:t.status.state,session_id:resume(info.app,match?.session_id)?match.session_id:null,...(pi_id?{pi_id}:{})};
}

// Prior to installation, finished PowerShell wrappers often retain only a
// positive turn count. Do not infer a conversation from directory or recency.
function importFinished(t,view,io) {
  if (!Number.isSafeInteger(t.finished_ms) || !t.created_ms || t.finished_ms<t.created_ms || !t.labels?.['herdr.space'] ||
      !(t.turn>0 || t.reported && t.status?.app)) return null;
  const exe=t.argv?.[0]?.split(/[\\/]/).at(-1)?.replace(/\.exe$/i,'');
  const known=['claude','codex','opencode','antigravity','pi'].includes(canonical(exe));
  const app=canonical(t.status?.app) || (known?canonical(exe):'Agent');
  const where=location(t,view,{});
  const direct=exe && canonical(exe)===app;
  const candidate={...t,status:{...t.status,app},foreground:{argv:direct?t.argv:[]}};
  const session_id=explicitId(candidate);
  const item={...where,terminal:t.address,core:t.core,created_ms:t.created_ms,pid:t.pid,app,cwd:t.cwd,
    title:titleOf(t)||`${where.space_name||app} · ${t.address}`,session_id,imported:true};
  try {
    if(app==='pi') {
      const match=io.identify(candidate,undefined,true);
      if(!match?.pi_id || !resume(app,match.session_id))item.session_id=null;
      else {item.session_id=match.session_id;item.pi_id=match.pi_id;}
    }
    if(item.session_id && !io.verify(item))item.session_id=null;
  } catch {item.session_id=null;}
  return closed(item,t.finished_ms);
}
function merge(previous,additions) {
  const seen=new Set();
  return [...additions,...previous].sort((a,b)=>b.closed_at-a.closed_at).filter(e=>{
    const id=e.session_id?JSON.stringify([e.core,e.app,e.pi_id??e.session_id]):e.id;
    if(seen.has(id))return false;
    seen.add(id);return true;
  }).slice(0,limit);
}

// Only the recorder updates active. UI operations can run while a remote
// lookup is pending. Merge with the latest list under the lock at commit.
export function scan(files=history(),io=system,exits=new Map()) {
  const before=files.read();
  if(!before.enabled)return null;
  const world=io.snapshot({all:true}),now=io.now(),active=structuredClone(before.active),additions=[];
  let view,parked;
  try {view=io.layout();} catch {view={spaces:[],panes:new Map()};}
  try {parked=io.parked();} catch {parked={};}
  // Keep the reconciliation boundary separate from the editable list. An
  // upgrade starts with a baseline, so old, deliberately removed rows stay gone.
  const since=before.since??(before.imported?now:0);
  const cursors={...before.cursors},returned=new Set(before.returned??[]);
  for(const [k,item] of Object.entries(active)) {
    const exit=exits.get(item.terminal);
    if(world.cores.get(item.machine)!==item.core) {
      // Cache a matched --rm exit inside the original Core's active record.
      // A disconnect alone never closes a conversation.
      if(!world.cores.has(item.machine) && exit?.pid===item.pid && exit.created_ms===item.created_ms)
        item.exit_at=exit.finished_ms;
      continue;
    }
    const live=world.terminals.get(item.terminal);
    const pending=exit??(item.exit_at?{pid:item.pid,created_ms:item.created_ms,finished_ms:item.exit_at}:null);
    delete item.exit_at;
    const ended=world.finished.get(item.terminal) ?? (!live && pending?{...pending,core:item.core}:null);
    if(sameTerminal(ended,item) && Number.isSafeInteger(ended.finished_ms)) {
      additions.push(closed(item,ended.finished_ms));delete active[k];
    } else if(sameTerminal(live,item) && shell(live) && live.foreground.pid===live.pid) {
      // A child shell invoked by an agent is not a return to the root shell.
      if(!item.shell_at)active[k]={...item,shell_at:now};
      else if(now-item.shell_at>=2000){
        additions.push(closed(item,item.shell_at));returned.add(instance(item));delete active[k];
      }
    } else if(live && !sameTerminal(live,item))delete active[k];
    else if(item.shell_at)delete active[k].shell_at;
  }
  // A short-lived agent can start and exit inside one event debounce window.
  // Compare every row with the *previous* cursor, including same-ms exits.
  const finished=[...world.finished.values()].filter(t=>Number.isSafeInteger(t.finished_ms) &&
    t.finished_ms>since && t.core && world.cores.get(machineOf(t.address))===t.core).sort((a,b)=>b.finished_ms-a.finished_ms);
  for(const t of finished) {
    const core=digest(t.core),id=instance(t),last=before.cursors?.[core];
    if(last && (t.finished_ms<last.at || t.finished_ms===last.at && last.ids.includes(id)))continue;
    const high=cursors[core];
    if(!high || t.finished_ms>high.at)cursors[core]={at:t.finished_ms,ids:[id]};
    else if(t.finished_ms===high.at)cursors[core]={at:high.at,ids:[...high.ids,id]};
    // A retained shell may still report a turn from before recording resumed.
    // Only agents observed live above can prove a later close in that shell.
    if(returned.delete(id) || t.created_ms<=since || sameTerminal(t,before.active[key(t)]) || additions.length>=limit)continue;
    const item=importFinished(t,view,io);
    if(item)additions.push(item);
  }
  for(const t of world.terminals.values()) {
    if(!agent(t) || !t.core || !t.created_ms || !t.pid || (t.parent && !view.panes.has(t.address)))continue;
    const k=key(t),old=active[k];
    // An agent may temporarily put another process in the foreground.
    active[k]=observe(t,old,view,parked,now,io);
  }
  const changed=before.since!==since || additions.length || JSON.stringify(before.active)!==JSON.stringify(active) ||
    JSON.stringify(before.cursors)!==JSON.stringify(cursors);
  let added=0,backfilled=0,discarded=0;
  if(changed)files.locked(data=>{
    if(!data.enabled || data.epoch!==before.epoch)return;
    data.active=active;data.imported=true;data.since=since;data.cursors=cursors;data.returned=[...returned].slice(-limit);
    const recent=merge(data.recent,additions);
    added=additions.filter(e=>recent.includes(e)).length;
    backfilled=additions.filter(e=>e.imported && recent.includes(e)).length;
    discarded=data.recent.length+additions.length-recent.length;
    data.recent=recent;
    files.save(data);
  });
  const items=Object.values(active);
  return {status:world.complete?'ok':'offline',tracked:items.length,verified:items.filter(e=>e.session_id).length,
    confirmShell:items.some(e=>e.shell_at),added,backfilled,discarded};
}
