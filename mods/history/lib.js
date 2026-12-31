// Only the Node helpers write the JSON files. The Herdr view reads them and
// receives directory change notifications, even when several tabs are open.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {compatible,favoritesFiles,favoritesIds,parseJson} from './companion.js';

export const home = resolve(import.meta.dirname, '../..');
export function favoritesInstalled(root=home) {
  return favoritesIds.some(id=>{
    try {
      const text=name=>{
        const path=join(root,'mods',id,name),file=statSync(path,{throwIfNoEntry:false});
        if(!file)return null;
        return file.isFile() && file.size>0 && file.size<=1024*1024?readFileSync(path,'utf8'):'';
      };
      return compatible(id,text('favorites.json'),favoritesFiles.map(text));
    } catch { return false; }
  });
}
export const isMain = url => !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(url);
export const machineOf = address => address.includes('/') ? address.split('/')[0] : null;
export const localId = id => id?.split('/').at(-1);
export const canonical = app => ({ 'claude-code': 'claude', agy: 'antigravity' })[app] ?? app;
export const cwdOf = t => t.foreground?.cwd || t.cwd;
export const titleOf = t => (t.status?.title || t.title || '').replace(/^OC\s*\|\s*/, '').trim();
export const detached = t => t.keep === false && t.labels && !t.labels['herdr.space'] && !t.labels['herdr.tab'];
export const attached = t => !!(t.keep === true && t.labels?.['herdr.space'] && t.labels?.['herdr.tab']);
export const isIdle = state => state === 'idle' || state === 'done';
export const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const shell = t => /^(bash|zsh|sh|dash|fish|nu|pwsh|powershell|cmd|shell)(\.exe)?$/i.test(t?.foreground?.name);

// Windows can retain an OSC status after returning to a shell. Require the
// foreground program to agree, including agents launched through an interpreter.
export function agent(t) {
  if (t?.state !== 'live' || !t.reported || !t.status?.app || !t.foreground?.pid) return false;
  const app = canonical(t.status.app);
  const name = t.foreground.name?.toLowerCase().replace(/\.exe$/, '');
  const names = { claude: ['claude', 'claude-code'], antigravity: ['agy', 'antigravity'],
    opencode: ['opencode', 'opencode2'], pi: ['pi'], codex: ['codex'] }[app] ?? [app];
  if (!name || shell(t)) return false;
  if (!/^(node|bun|deno|python3?)$/.test(name)) return Array.isArray(names) && names.includes(name);
  const path = (t.foreground.argv?.[1] || '').toLowerCase().replace(/\\/g,'/');
  const entries = {
    opencode: ['/node_modules/opencode-ai/bin/opencode', '/node_modules/@opencode/cli/bin/opencode'],
    pi: ['/node_modules/@mariozechner/pi-coding-agent/dist/cli.js',
      '/node_modules/@earendil-works/pi-coding-agent/dist/cli.js',
      '/.pi/agent/bin/pi-launcher.js'],
    codex: ['/node_modules/@openai/codex/bin/codex.js'],
    claude: ['/node_modules/@anthropic-ai/claude-code/cli.js'],
  }[app];
  return Array.isArray(entries) && entries.some(entry => path.endsWith(entry));
}

export function identity(t) {
  return { core: t.core, created_ms: t.created_ms, pid: t.pid, foreground_pid: t.foreground?.pid,
    app: canonical(t.status?.app), cwd: cwdOf(t), title: titleOf(t) };
}
export function sameTerminal(t, entry) {
  return !!(t && entry?.core && entry.created_ms && entry.pid && t.core === entry.core &&
    t.created_ms === entry.created_ms && t.pid === entry.pid);
}
export function sameProcess(t, entry) {
  return !!(sameTerminal(t,entry) && entry.foreground_pid && t.foreground?.pid === entry.foreground_pid);
}
export function sameConversation(t, entry) {
  return sameProcess(t, entry) && canonical(t.status?.app) === entry.app && cwdOf(t) === entry.cwd &&
    titleOf(t) === (entry.live_title ?? entry.title);
}
export const sessionEvidence=t=>JSON.stringify([t.status?.session_id,t.foreground?.argv,t.records]);
export function sameLiveAgent(current,previous) {
  return agent(current) && sameConversation(current,identity(previous)) && sessionEvidence(current)===sessionEvidence(previous);
}

function call(program, args, input, timeout = 12000) {
  return execFileSync(program, args, {input, timeout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    windowsHide: true, stdio: ['pipe','pipe','pipe'], env: { ...process.env, HERDR_APP_HOME: home } });
}
export function hc(args, timeout) { return call('hc', args, undefined, timeout); }
export function app(...args) {
  const result = JSON.parse(call('herdr-app', args));
  if (!record(result) || result.error) throw Error(result?.error || 'Herdr 窗口没有响应');
  return result;
}
export function layout() {
  const {spaces} = app('ls');
  if (!Array.isArray(spaces)) throw Error('未取得工作空间');
  const panes = new Map();
  for (const space of spaces) for (const tab of space.tabs) for (const p of tab.terminals) {
    panes.set(p.terminal, { space: space.id, space_name: space.name, tab: tab.id, pane: p.pane,
      visible: space.active && tab.active, status: p.status, app: canonical(p.app), children: p.sub_agents?.length });
  }
  return {spaces, panes};
}

// The human CLI abbreviates `hc ls`. JSON-RPC gives a single full snapshot,
// including child lifetimes, process identities and remote machine IDs.
export function snapshot({all=false}={}) {
  const input = ['hello', 'terminal.list'].map((method,id) =>
    JSON.stringify({jsonrpc:'2.0', id, method, params:id===1 && all?{all:true}:{}}) + '\n').join('');
  const responses = call('hc', ['connect'], input).trim().split('\n').map(line => JSON.parse(line));
  const local = responses.find(r => r.id === 0)?.result?.core?.id;
  const list = responses.find(r => r.id === 1)?.result;
  if (!local || !Array.isArray(list?.terminals) || !Array.isArray(list.machines)) throw Error('终端列表不完整');
  const cores = new Map([[null,local]]);
  for (const m of list.machines) if (m.state === 'connected' && !m.temporary && m.id) cores.set(m.name,m.id);
  const terminals = new Map(),finished=new Map();
  for (const t of list.terminals) {
    t.core = cores.get(machineOf(t.address));
    if (t.state === 'live' && t.core) terminals.set(t.address, t);
    if (all && t.state==='finished' && t.core) finished.set(t.address,t);
  }
  // Temporary cores are not cleanup targets, but their children still count.
  const parents = list.terminals.filter(t=>t.state === 'live' && t.parent).map(t=>t.parent);
  return { cores, terminals, parents, finished, complete: list.machines.every(m => m.state === 'connected') };
}
export function detail(address) {
  const t = JSON.parse(hc(['get',address,'--json']));
  if (t?.address !== address) throw Error('终端地址不符');
  return t;
}

function read(file) { return parseJson(readFileSync(file,'utf8')); }
function validPark([address,p]) {
  if(!record(p) || p.address!==address || !p.core || !p.space || !p.app || !isIdle(p.status) ||
    ![p.created_ms,p.pid,p.foreground_pid,p.requested_at,p.status_ms].every(x=>Number.isSafeInteger(x) && x>0) ||
    !Number.isSafeInteger(p.turn) || (p.unread!==undefined && typeof p.unread!=='boolean'))return false;
  if(p.phase==='pending' || p.phase==='held')return p.deadline===undefined;
  return p.phase==='parked' && Number.isSafeInteger(p.parked_at) && p.parked_at>=p.requested_at &&
    Number.isSafeInteger(p.deadline) && p.deadline>p.parked_at &&
    (p.grace===undefined || (Number.isSafeInteger(p.grace) && p.grace>0));
}
export function write(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const text = JSON.stringify(data,null,2) + '\n';
  if (Buffer.byteLength(text) > 1024 * 1024) throw Error('数据文件已达 Herdr 的读取上限');
  writeFileSync(tmp, text, {mode:0o600, flush:true});
  // A Windows reader can briefly hold the destination without delete sharing.
  // Retry the atomic replacement only. Never unlink the last complete copy.
  for(let attempt=0;;attempt++) {
    try {renameSync(tmp,file);return;}
    catch(e) {
      if(process.platform!=='win32' || attempt>=4 || !['EPERM','EBUSY','EACCES'].includes(e.code))throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10*2**attempt);
    }
  }
}
// SQLite releases the writer lock even on a crash or power loss.
export function withLock(lock,fn,wait=0) {
  const db = new DatabaseSync(lock);
  try {
    if(wait)db.exec(`PRAGMA busy_timeout=${wait}`);
    try { db.exec('BEGIN IMMEDIATE'); }
    catch (e) { if (e.errcode === 5) throw Error('正在处理其他请求，请稍后重试'); throw e; }
    return fn();
  } finally { db.close(); }
}
export function store(folder = join(home, 'data', 'attic')) {
  const archive = join(folder, 'archive.json');
  const state = join(folder, 'reaper-state.json');
  const lock = join(folder, 'attic.lock.sqlite');
  return {
    favoritesInstalled,
    readArchive() {
      if (!existsSync(archive) && !existsSync(state)) return {version:1,items:{}};
      const data = read(archive);
      if (data?.version !== 1 || !record(data.items) || Object.entries(data.items).some(([id, x]) =>
        !record(x) || x.id !== id || typeof x.starred !== 'boolean' || !x.terminal || !x.app ||
        typeof x.terminal !== 'string' || machineOf(x.terminal) !== (x.machine ?? null))) {
        throw Error('收藏文件格式异常，已暂停操作');
      }
      return data;
    },
    readState() {
      if (!existsSync(state)) return {version:2,parked:{},cooldown:{}};
      const data = read(state);
      if (data?.version !== 2 || !record(data.parked) || !record(data.cooldown) ||
          !Object.entries(data.parked).every(validPark) ||
          !Object.values(data.cooldown).every(c=>record(c) && c.core && Number.isSafeInteger(c.at) && c.at>0))
        throw Error('停放记录需要核对，已暂停整理');
      return data;
    },
    writeArchive: data => write(archive, data), writeState: data => write(state, data),
    heartbeat: data => write(join(folder,'health.json'), data),
    // All shelf actions and destructive checks use this same short-lived lock.
    // A failed read never means "no stars". Only explicit setup initializes files.
    locked(fn) {
      mkdirSync(folder, {recursive:true});
      return withLock(lock,fn);
    },
    setupFavorites() {
      if (!existsSync(archive) && !existsSync(state)) write(archive, {version:1, items:{}});
      this.readArchive();
    },
    setup() {
      this.setupFavorites();
      if (!existsSync(state)) write(state, {version:2, parked:{}, cooldown:{}});
      this.readState();
    },
  };
}
