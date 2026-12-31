import { canonical, cwdOf, hc, machineOf, titleOf } from './lib.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const opencodeId = /^ses_[a-z0-9_-]+$/i;
export function resume(app, id) {
  if (typeof id !== 'string' || /[\x00-\x1f]/.test(id)) return null;
  switch (canonical(app)) {
    case 'opencode': return opencodeId.test(id) ? ['opencode', '--session', id] : null;
    case 'claude': return uuid.test(id) ? ['claude', '--resume', id] : null;
    case 'codex': return uuid.test(id) ? ['codex', '--no-daemon', 'resume', id] : null;
    case 'antigravity': return uuid.test(id) ? ['agy', '--conversation', id] : null;
    case 'pi': return /^(?:\/|[a-z]:[\\/]).+\.jsonl$/i.test(id) ? ['pi', '--session', id] : null;
    default: return null;
  }
}

// A secondary OSC record can contradict an identity, but a matching title
// alone cannot tell us which of two conversations has the foreground.
export function selectors(t) {
  const app = canonical(t.status?.app);
  const ids=new Set(),secondary=new Set();
  const reported=t.status?.session_id;
  const args=t.foreground?.argv??[];
  const flags = { opencode: ['--session','-s'], claude: ['--resume','-r','--session-id'],
    antigravity: ['--conversation'], pi: ['--session'], codex: ['resume','fork'] }[app] ?? [];
  let fork=false;
  for(let i=1;i<args.length && args[i]!=='--';i++) {
    const arg=args[i];
    if((app==='claude' && arg==='--fork-session') || (app==='opencode' && arg==='--fork') ||
       (app==='codex' && arg==='fork'))fork=true;
    if(fork && app==='codex' && resume(app,arg))ids.add(arg);
    for(const flag of flags) {
      const value=arg===flag?args[i+1]:arg.startsWith(flag+'=')?arg.slice(flag.length+1):null;
      if(resume(app,value))ids.add(value);
    }
  }
  const unconfirmedFork=fork && (!resume(app,reported) || ids.has(reported));
  if(fork)ids.clear();
  if(resume(app,reported))ids.add(reported);
  for(const [id,r] of Object.entries(t.records??{})) {
    if(titleOf(t) && r?.title===titleOf(t) && canonical(r.app)===app && resume(app,id))secondary.add(id);
  }
  const candidates=new Set([...ids,...secondary]);
  return {id:[...ids][0],secondary,candidates,conflict:unconfirmedFork || candidates.size>1};
}
export function explicitId(t) {
  const {id,conflict}=selectors(t);
  return conflict?null:id??null;
}

const piPath=path=>/^[a-z]:[\\/]/i.test(path)?path.replace(/\\/g,'/').toLowerCase():path;
// A possible match is enough to keep a process safe or defer a duplicate
// launch. It is never enough to focus a pane or authorize a saved close.
export function possibleMatch(t,item) {
  const {candidates}=selectors(t);
  if(item.app!=='pi')return candidates.has(item.session_id);
  return !!(item.pi_id && (t.status?.session_id===item.pi_id || t.records?.[item.pi_id])) ||
    [...candidates].some(id=>piPath(id)===piPath(item.session_id));
}

// Run on the terminal's own machine. Return matching metadata only. Session
// databases are opened read-only. Never use the newest file as a fallback.
const lookup = String.raw`
import os,sys,json,sqlite3,re
from pathlib import Path
app,cwd,title,ms,pid,strict,explicit,by_id,pi_uuid=json.loads(sys.argv[1])
home=Path.home()
def norm(p):
    if not p: return None
    if os.name=='nt' and p.startswith('\\\\?\\') and len(p)>6 and p[5]==':': p=p[4:]
    return os.path.normcase(os.path.normpath(p))
found=set()
stored=set()
pi_ids={}
def nonempty(p): return p.is_file() and p.stat().st_size>0
def consider(sid,path,name):
    if not sid or norm(path)!=norm(cwd): return False
    if (sid!=explicit if by_id else not title or name!=title): return False
    found.add(sid)
    return True
def load(path):
    with path.open(encoding='utf-8') as f: return json.load(f)
def database(file): return sqlite3.connect(file.resolve().as_uri()+'?mode=ro',uri=True,timeout=1)
field,value=('id',explicit) if by_id else ('title',title)
if app=='opencode' and value:
    root=Path(os.getenv('XDG_DATA_HOME') or home/'.local/share')/'opencode'
    file=root/'opencode.db'
    if file.is_file():
        db=database(file)
        tables={r[0] for r in db.execute("select name from sqlite_master where type='table'")}
        for table in ['session_v2','session']:
            if table not in tables: continue
            messages='session_message' if table=='session_v2' else 'message'
            for row in db.execute('select id,directory,title from '+table+' where '+field+'=? and parent_id is null',(value,)):
                if not consider(*row) or not strict or messages not in tables: continue
                if db.execute('select 1 from '+messages+' where session_id=? limit 1',(row[0],)).fetchone(): stored.add(row[0])
        db.close()
    if not found:
        for f in (root/'storage/session').glob('*/*.json'):
            try: r=load(f)
            except (ValueError,OSError): continue
            sid=r.get('id')
            if not r.get('parentID') and consider(sid,r.get('directory'),r.get('title')) and strict and re.fullmatch(r'ses_[a-zA-Z0-9_-]+',sid):
                if any(nonempty(p) for p in (root/'storage/message'/sid).glob('*.json')): stored.add(sid)
elif app=='pi' and (ms or explicit or pi_uuid):
    root=Path(os.getenv('PI_CODING_AGENT_DIR') or home/'.pi/agent')/'sessions'
    pattern='*/*'+pi_uuid+'*.jsonl' if pi_uuid else '*/*.jsonl'
    paths=[Path(explicit)] if explicit else root.glob(pattern)
    for f in paths:
        try:
            if not f.is_file() or (not explicit and not pi_uuid and abs(f.stat().st_mtime*1000-ms)>500): continue
            with f.open(encoding='utf-8') as stream:
                header=json.loads(stream.readline(16384))
                if pi_uuid and header.get('id')!=pi_uuid: continue
                if header.get('type')=='session' and header.get('id') and (explicit or header['id'] in f.name) and norm(header.get('cwd'))==norm(cwd):
                    found.add(str(f))
                    pi_ids[str(f)]=header['id']
                    if strict and stream.read(1): stored.add(str(f))
        except (OSError,ValueError,TypeError): continue
elif app=='claude':
    root=Path(os.getenv('CLAUDE_CONFIG_DIR') or home/'.claude')
    current=root/'sessions'/(str(pid)+'.json')
    if by_id: found.add(explicit)
    elif current.is_file():
        r=load(current)
        if r.get('pid')==pid and norm(r.get('cwd'))==norm(cwd) and r.get('sessionId'): found.add(r['sessionId'])
    if not found and title and (root/'history.jsonl').is_file():
        with (root/'history.jsonl').open(encoding='utf-8') as f:
            for line in f:
                try: r=json.loads(line)
                except ValueError: continue
                consider(r.get('sessionId'),r.get('project'),r.get('display'))
    if strict:
        for sid in found:
            if re.fullmatch(r'[a-fA-F0-9-]{36}',sid) and any(nonempty(d/(sid+'.jsonl')) for d in (root/'projects').glob('*')): stored.add(sid)
elif app=='codex' and value:
    root=Path(os.getenv('CODEX_HOME') or home/'.codex')
    for f in root.glob('state_*.sqlite'):
        db=database(f)
        fields='id,cwd,title,rollout_path' if strict else 'id,cwd,title'
        for row in db.execute('select '+fields+' from threads where '+field+'=?',(value,)):
            if consider(*row[:3]) and strict and row[3] and nonempty(Path(row[3])): stored.add(row[0])
        db.close()
# Missing history must not make two originally ambiguous titles look unique.
if strict:
    if not explicit and len(found)!=1: found.clear()
    found.intersection_update(stored)
print(json.dumps([[p,pi_ids[p]] for p in sorted(found)] if app=='pi' else sorted(found)))
`;

export function execute(t, argv) {
  const on = machineOf(t.address);
  try {
    // Use the installed mod directory locally and Core's home default remotely.
    // The project path is lookup data. It must not select tools or imports.
    const target=on?['--on',on]:['--cwd',import.meta.dirname];
    return hc(['exec','--timeout','9',...target,'--',...argv],11000);
  } catch { return null; }
}
function lookupSession(t,run,requireHistory,verify=false) {
  const app = canonical(t.status?.app);
  const title = titleOf(t);
  const {id:explicit,conflict,secondary}=selectors(t);
  if(conflict)return null;
  // A current native ID survives title changes. A launch argument alone may
  // be stale after an in-process switch, so still compare live metadata.
  const byId=verify || !!(explicit && explicit===t.status?.session_id && app!=='claude');
  if (!cwdOf(t)) return null;
  const piUuid=app==='pi' && uuid.test(t.status?.session_id)?t.status.session_id:null;
  if (requireHistory && !explicit && !piUuid && ['pi','antigravity'].includes(app)) return null;
  let hits = [];
  if (app === 'antigravity' && (title || byId) && (!explicit || requireHistory)) {
    const text = run(t, ['agy','conversations','list','--limit','0']) ?? '';
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([a-f\d-]{36})\s+[\d.]+\s+(?:MB|KB|GB|B)\s+\d{4}-\d\d-\d\d\s+\d\d:\d\d\s+\S+\s+(.+?)\s*$/i);
      if (m && (byId?m[1]===explicit:m[2]===title && !title.endsWith('…'))) hits.push(m[1]);
    }
  } else if (['opencode','pi','claude','codex'].includes(app)) {
    const payload = JSON.stringify([app, cwdOf(t), title, t.status_ms, t.foreground?.pid,requireHistory,explicit,byId,piUuid]);
    const python = !machineOf(t.address) && process.platform === 'win32' ? ['python','python3'] : ['python3','python'];
    for (const bin of python) {
      const result = run(t, [bin, '-I', '-S', '-c', lookup, payload]);
      if (!result?.trim().startsWith('[')) continue;
      try { const value=JSON.parse(result);if(Array.isArray(value)){hits=value;break;} } catch { /* try the other interpreter */ }
    }
  }
  if(app==='pi') {
    if(hits.length!==1 || !Array.isArray(hits[0]))return null;
    const [path,pi_id]=hits[0],reported=t.status?.session_id;
    if(!resume(app,path) || (explicit && piPath(explicit)!==piPath(path)) || typeof pi_id!=='string' || !pi_id ||
       (reported && piPath(reported)!==piPath(path) && reported!==pi_id))return null;
    return {session_id:path,pi_id};
  }
  if(explicit)return (!requireHistory && !hits.length) || hits.includes(explicit)?{session_id:explicit}:null;
  if(hits.length!==1 || !resume(app,hits[0]) || (secondary.size && !secondary.has(hits[0])))return null;
  return {session_id:hits[0]};
}
// Live identification must not opt into the saved-ID-only verification path.
export function identifySession(t,run=execute,requireHistory=false) {
  return lookupSession(t,run,requireHistory);
}
export function resolveSession(t,run=execute,requireHistory=false) {
  return identifySession(t,run,requireHistory)?.session_id??null;
}

// Once the terminal has closed, its PID and title may both have been reused.
// Only look up the recorded native ID, on its original machine.
export function verifyNative(item,run=execute) {
  if (!item.cwd || !resume(item.app,item.session_id) || machineOf(item.terminal)!==(item.machine??null)) return false;
  const t={address:item.terminal,cwd:item.cwd,status:{app:item.app,session_id:item.session_id}};
  const match=lookupSession(t,run,true,true);
  if(item.app==='pi')return !!item.pi_id && match?.pi_id===item.pi_id && piPath(match.session_id)===piPath(item.session_id);
  return match?.session_id===item.session_id;
}

// Conservative protection also covers sessions resumed outside Attic. If the
// native ID isn't observable, protect possible matches instead of guessing.
export function protectedBy(t, archive) {
  for (const s of Object.values(archive.items)) {
    if (!s.starred) continue;
    if (s.terminal === t.address) return true;
    if (canonical(s.app) !== canonical(t.status?.app)) continue;
    if (s.core ? s.core !== t.core : (s.machine ?? null) !== machineOf(t.address)) continue;
    if (!s.session_id) continue;
    if (possibleMatch(t,s) || s.title === titleOf(t) || s.live_title === titleOf(t)) return true;
    if (s.cwd === cwdOf(t) && !explicitId(t)) {
      const id = resolveSession(t);
      if (!id || id === s.session_id) return true;
    }
  }
  return false;
}
