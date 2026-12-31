import {canonical,cwdOf,machineOf,titleOf} from './lib.js';
import {execute,identifySession,resume,selectors} from './session.js';

// History only. An inferred name must never authorize a destructive action.
const query=String.raw`
import os,sys,json,re,sqlite3,datetime,urllib.parse
from pathlib import Path
app,cwd,title,start,end=json.loads(sys.argv[1])
def norm(p):
    if not p: return None
    if os.name=='nt' and p.startswith('\\\\?\\') and len(p)>6 and p[5]==':': p=p[4:]
    return os.path.normcase(os.path.normpath(p))
def database(p): return sqlite3.connect(p.resolve().as_uri()+'?mode=ro',uri=True,timeout=1)
def workspace(uri):
    u=urllib.parse.urlsplit(uri)
    if u.scheme!='file' or u.netloc or u.query or u.fragment: return None
    p=urllib.parse.unquote(u.path,errors='strict')
    if os.name=='nt' and re.match('^/[a-zA-Z]:/',p): p=p[1:]
    return norm(p)
found=set(); valid=set()
if app=='antigravity':
    root=Path.home()/'.gemini/antigravity-cli'
    db=database(root/'conversation_summaries.db')
    sql='select conversation_id,workspace_uris,last_modified_time,step_count from conversation_summaries where title=? and non_top_level=0 and coalesce(parent_conversation_id,\'\')=\'\''
    for sid,uris,tm,steps in db.execute(sql,(title,)):
        paths=json.loads(uris or '[]')
        if len(paths)!=1 or workspace(paths[0])!=norm(cwd): continue
        found.add(sid)
        if not re.fullmatch('[0-9a-fA-F-]{36}',sid): continue
        f=root/'conversations'/(sid+'.db')
        dt=datetime.datetime.fromisoformat(re.sub(r'(\.\d{6})\d+',r'\1',tm.replace('Z','+00:00')))
        if dt.tzinfo and start<=dt.timestamp()*1000<=end and steps>0 and f.is_file() and f.stat().st_size: valid.add(sid)
    db.close()
elif app=='codex':
    root=Path(os.getenv('CODEX_HOME') or Path.home()/'.codex')
    suffix=' | '+os.path.basename(norm(cwd))
    label=title[:-len(suffix)] if os.path.normcase(title).endswith(suffix) else title
    for f in root.glob('state_*.sqlite'):
        db=database(f)
        if not {'name','updated_at_ms'}<={r[1] for r in db.execute('pragma table_info(threads)')}:
            db.close(); continue
        sql='select id,cwd,rollout_path,updated_at_ms from threads where title in (?,?) or name in (?,?)'
        for sid,path,file,tm in db.execute(sql,(label,title,label,title)):
            if norm(path)!=norm(cwd): continue
            found.add(sid)
            if not tm or not start<=tm<=end or not file or not Path(file).is_file(): continue
            with Path(file).open(encoding='utf-8') as stream:
                header=json.loads(stream.readline(1024*1024))
                if header.get('type')=='session_meta' and header.get('payload',{}).get('id')==sid and stream.read(1): valid.add(sid)
        db.close()
print(json.dumps(list(valid) if len(found)==1 else []))`;

export function matchMetadata(t,run=execute,end=Date.now()) {
  const app=canonical(t.status?.app),title=titleOf(t),cwd=cwdOf(t),start=t.created_ms;
  if(!['antigravity','codex'].includes(app) || !cwd || !title || /^(?:agy|antigravity|codex)(?: cli)?$|(?:…|\.\.\.)$/i.test(title) ||
      !Number.isSafeInteger(start) || start<=0 || !Number.isSafeInteger(end) || start>end)return null;
  const {id,conflict,secondary}=selectors(t);
  if(conflict || id || t.status?.session_id)return null;
  const args=t.foreground?.argv??[];
  if(args.some(a=>/^(?:--conversation(?:=|$)|resume$|fork$)/.test(a)))return null;
  const payload=JSON.stringify([app,cwd,title,start,end]);
  const bins=!machineOf(t.address) && process.platform==='win32'?['python','python3']:['python3','python'];
  for(const bin of bins) {
    try {
      const hits=JSON.parse(run(t,[bin,'-I','-S','-c',query,payload]));
      if(!Array.isArray(hits))continue;
      if(hits.length!==1 || !resume(app,hits[0]) || (secondary.size && !secondary.has(hits[0])))return null;
      return {session_id:hits[0]};
    } catch { /* Interpreter or native metadata unavailable. */ }
  }
  return null;
}

export function identifyHistory(t,run=execute,strict=false) {
  return identifySession(t,run,strict) ?? (strict?matchMetadata(t,run):null);
}
