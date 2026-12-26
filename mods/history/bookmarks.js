import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {agent,attached,canonical,cwdOf,detached,home,identity,localId,machineOf,sameConversation,sameLiveAgent,sameProcess,sameTerminal,shell,titleOf} from './lib.js';
import {explicitId,possibleMatch,resume} from './session.js';

export function bookmark(t, location, session, now) {
  const machine = machineOf(t.address);
  const info = identity(t);
  const id=session?.session_id,argv=resume(info.app,id);
  const key = argv ? session.pi_id??id : `live/${t.address}/${t.created_ms}/${t.foreground.pid}/${info.title}`;
  return { ...info, id:`${t.core}/${info.app}/${key}`, terminal:t.address, machine,
    space: location.space, tab:location.tab, space_name:location.space_name,
    live_title:info.title, title:info.title || `${info.app} · ${t.address}`, snapshot_at:now,
    starred:true, session_id:argv ? id : null, ...(session?.pi_id?{pi_id:session.pi_id}:{}),can_resume:!!argv, resume_argv:argv };
}

export function hold(files, state, address, at) {
  const p = state.parked[address];
  if (!p) return;
  p.phase = 'held'; delete p.deadline;
  state.cooldown[address] = {core:p.core,at};
  files.writeState(state);
}

export function restore(t, p, files, state, io, manual=false) {
  // Bookmarks must not fall back to an unrelated foreground task or shell.
  const matches = manual ? sameTerminal : sameProcess;
  if (!p || !matches(t,p) || !p.space) throw Error('无法确认原进程，已保留停放记录');
  const address = t.address;
  hold(files,state,address,io.now());
  const pane = io.layout().panes.get(address);
  if (pane && attached(t)) {
    io.app('do','pane.focus','--terminal',address);
    return {action:'focus'};
  }
  const fresh = {...io.detail(address), core:t.core};
  if (fresh.state !== 'live' || !matches(fresh,p) || !detached(fresh)) throw Error('窗格状态正在变化，请稍后刷新');
  const labels = [`herdr.space=${localId(p.space)}`];
  if (p.tab) labels.push(`herdr.tab=${localId(p.tab)}`);
  io.hc(['label',address,...labels]);
  const after = io.detail(address);
  if (after.labels?.['herdr.space'] !== localId(p.space)) throw Error('已取消关闭，等待工作空间接回终端');
  const shown = io.layout().panes.has(address);
  if (shown) io.app('do','pane.focus','--terminal',address);
  return {action:shown ? 'focus' : 'restoring', message:sameProcess(t,p) ? '已取消关闭，正在接回原工作空间' : '已接回原终端，前台进程已变化'};
}

export function launch(item, spaces) {
  const argv=resume(item.app,item.session_id);
  if (!argv || !item.cwd) throw Error('无法确认原会话 ID，只能在原进程存活时打开');
  const machine=item.machine ?? null;
  const existing=spaces.find(s=>s.id===item.space && (s.machine??null)===machine);
  const base={folder:item.cwd,argv};
  if (existing) return ['tab.new',{...base,space:existing.id,name:item.title}];
  return ['space.new',{...base,machine:machine??'',name:item.space_name||item.app,tab:item.title}];
}

export function findLive(item,world,io) {
  const original=world.terminals.get(item.terminal);
  for (const t of new Set([original,...world.terminals.values()])) {
    if (!agent(t) || machineOf(t.address)!==(item.machine??null) || canonical(t.status.app)!==canonical(item.app)) continue;
    if (item.core && item.core!==t.core) continue;
    if (!item.session_id) {
      if (t===original && sameConversation(t,item)) return t;
      continue;
    }
    const possible=possibleMatch(t,item);
    const similar=(titleOf(t)===item.title || titleOf(t)===item.live_title) && cwdOf(t)===item.cwd;
    // Claude's per-process file can identify a renamed session in a new tab.
    const pointer=canonical(item.app)==='claude' && cwdOf(t)===item.cwd && !explicitId(t);
    if (t!==original && !possible && !similar && !pointer) continue;
    const resolved=io.identify(t);
    if (item.app==='pi') {
      if(item.pi_id && resolved?.pi_id===item.pi_id)return t;
      if(possible || resolved?.session_id===item.session_id)throw Error('Pi 会话文件已变化，未打开其他对话');
    } else if(resolved?.session_id===item.session_id) {
      return t;
    }
    if (!resolved && (sameProcess(t,item) || possible || similar))
      throw Error('仍有可能属于该对话的进程，暂时无法核实会话。请稍后重试');
  }
  if (original && !agent(original) && !(shell(original) && original.pid && original.foreground.pid===original.pid))
    throw Error('原终端仍有前台任务，暂不重复启动');
  return null;
}

const launchWindow=60000;
const waiting='已请求恢复，正在等待 Agent 报告状态';
// Separate plugin locks cannot serialize two clicks in different panels. Only
// a digest and timestamp are shared. The insert is atomic across Node helpers.
function reserveLaunch(item,core,now,folder=join(home,'data')) {
  const key=createHash('sha256').update(JSON.stringify([core,canonical(item.app),item.pi_id??item.session_id])).digest('hex');
  const db=new DatabaseSync(join(folder,'session-launches.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=1500; CREATE TABLE IF NOT EXISTS launches (key TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    db.prepare('DELETE FROM launches WHERE at<=?').run(now-launchWindow);
    if(!db.prepare('INSERT OR IGNORE INTO launches VALUES (?,?)').run(key,now).changes)throw Error(waiting);
  } finally {db.close();}
}

// A timeout can mean the app accepted the request but the client never saw
// its reply. Never replay stored argv or repeat a launch on an uncertain reply.
export function reopen(item,world,io,persist,reattach) {
  const machine=item.machine??null,core=world.cores.get(machine);
  if (!core || (item.core && item.core!==core)) throw Error('原机器离线或身份已变更，未打开其他机器');
  let live=findLive(item,world,io);
  if(!live) {
    if(item.launch_at && io.now()-item.launch_at<launchWindow)throw Error(waiting);
    if(!resume(item.app,item.session_id) || !item.cwd)throw Error('无法确认原会话 ID，只能在原进程存活时打开');
    if(!io.verify(item))throw Error('未能在原机器核实原生历史，请检查会话文件和工具是否可用');
  }
  let view=io.layout();
  if(!live) {
    const latest=io.snapshot();
    if(latest.cores.get(machine)!==core)throw Error('原机器连接已变化，请刷新后重试');
    live=findLive(item,latest,io);
    if(live && !view.panes.has(live.address))view=io.layout();
  }
  if (live) {
    const current=io.snapshot().terminals.get(live.address);
    if (!sameLiveAgent(current,live))
      throw Error('前台进程已变化，请刷新后重试');
    const pane=view.panes.get(live.address);
    const {title,...info}=identity(live);
    Object.assign(item,info,{terminal:live.address,live_title:title});
    if(pane)Object.assign(item,{space:pane.space,tab:pane.tab,space_name:pane.space_name});
    delete item.launch_at;
    persist();
    if (!pane) return reattach(live);
    io.app('do','pane.focus','--terminal',live.address);
    return {action:'focus'};
  }
  const [cmd,args]=launch(item,view.spaces);
  item.launch_at=io.now();
  reserveLaunch(item,core,item.launch_at,io.launchFolder);
  persist();
  const made=io.app('do',cmd,JSON.stringify(args));
  if (!made.terminal) throw Error('未收到新终端地址，请先检查工作空间');
  if (machineOf(made.terminal)!==machine) throw Error('新终端的机器与原会话不符');
  Object.assign(item,{terminal:made.terminal,core,space:made.space??args.space,
    tab:made.tab,launch_at:io.now(),pid:null,foreground_pid:null,created_ms:null});
  persist();
  return {action:'resume',message:'已在原机器请求恢复，请查看新标签页'};
}
