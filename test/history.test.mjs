import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs,{mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {history,limit,scan} from '../mods/history/records.mjs';
import {perform} from '../mods/history/action.mjs';
import {eventTracker,relevant} from '../mods/history/worker.mjs';
function fixture(ctx) {
  const dir=mkdtempSync(join(tmpdir(),'herdr-history-test-'));
  ctx.after(()=>rmSync(dir,{recursive:true,force:true}));
  const files=history(dir),calls=[];
  let now=20000;
  const t={state:'live',reported:true,core:'core',address:'box/t7',pid:101,created_ms:1234,turn:3,cwd:'/shell',
    status:{app:'opencode',state:'working',title:'Work',msg:'private content'},labels:{'herdr.space':'sp1','herdr.tab':'tb1'},
    foreground:{pid:102,cwd:'/repo',name:'opencode',argv:['opencode','--prompt','private argument']}};
  const pane={space:'box/sp1',tab:'box/tb1',space_name:'Demo'};
  const world={cores:new Map([['box','core'],[null,'local']]),terminals:new Map([[t.address,t]]),finished:new Map(),complete:true};
  const view={spaces:[{id:'box/sp1',machine:'box',name:'Demo'}],panes:new Map([[t.address,pane]])};
  const io={launchFolder:dir,now:()=>now,snapshot:()=>structuredClone(world),layout:()=>structuredClone(view),parked:()=>({}),
    identify:(_t,_run,strict)=>{calls.push(['resolve',strict]);return {session_id:'ses_demo'};},verify:()=>true,
    app:(...args)=>{calls.push(args);return {terminal:'box/t9',space:'box/sp1',tab:'box/tb9'};},hc:args=>calls.push(args)};
  function finish() {
    world.terminals.delete(t.address);view.panes.delete(t.address);
    world.finished.set(t.address,{state:'finished',core:t.core,address:t.address,created_ms:t.created_ms,pid:t.pid,finished_ms:now});
  }
  return {dir,files,calls,t,view,world,io,pane,finish,advance:ms=>{now+=ms;},scan:()=>scan(files,io),
    act:(op,id)=>perform(op,id,files,io),recent:()=>files.read().recent};
}

test('recording uses the native ID while the agent lives and only shows an entry after confirmed exit',ctx=>{
  const f=fixture(ctx);assert.equal(f.scan().verified,1);f.scan();assert.deepEqual(f.calls,[['resolve',true]]);
  assert.deepEqual(f.recent(),[]);f.finish();f.scan();f.scan();const [row]=f.recent();
  assert.equal(f.recent().length,1);assert.equal(row.machine,'box');assert.equal(row.space_name,'Demo');
  assert.equal(row.closed_at,20000);assert.equal(row.cwd,'/repo');assert.equal(row.session_id,'ses_demo');
  assert.doesNotMatch(readFileSync(join(f.dir,'recent.json'),'utf8'),/private|msg|argv|--prompt/);
});
test('no false closes on detach, offline, different core, reused terminal or missing evidence',ctx=>{
  const f=fixture(ctx);f.scan();f.view.panes.clear();f.t.labels={};f.t.keep=false;f.scan();
  f.world.cores.delete('box');f.world.terminals.clear();f.world.complete=false;assert.equal(f.scan().status,'offline');
  f.finish();f.world.cores.set('box','replacement');f.scan();f.world.cores.set('box','core');
  const done=f.world.finished.get(f.t.address);done.created_ms++;f.scan();assert.equal(f.recent().length,0);
  done.created_ms--;f.scan();assert.equal(f.recent()[0].space,'box/sp1');
});
test('a parked agent can be recognized on the first scan without an open window',ctx=>{
  const f=fixture(ctx);f.t.labels={};f.io.layout=()=>{throw Error('closed');};
  f.io.parked=()=>({[f.t.address]:{...f.pane,core:'core',pid:101,foreground_pid:102,created_ms:1234}});
  f.scan();f.finish();f.scan();assert.equal(f.recent()[0].space_name,'Demo');
});
test('returning to the root shell requires confirmation and ignores child shells and temporary switches',ctx=>{
  const f=fixture(ctx);f.scan();const fg=f.t.foreground;
  f.t.foreground={pid:103,name:'pwsh.exe'};f.scan();f.advance(5000);f.scan();assert.deepEqual(f.recent(),[]);
  f.t.foreground.pid=f.t.pid;assert.equal(f.scan().confirmShell,true);f.advance(2100);f.t.foreground=fg;f.scan();
  f.t.foreground={pid:f.t.pid,name:'pwsh.exe'};f.scan();assert.deepEqual(f.recent(),[]);
  f.advance(2200);f.scan();assert.equal(f.recent()[0].title,'Work');f.finish();f.scan();assert.equal(f.recent().length,1);
});
test('a conversation change clears stale resume information, unverified records cannot launch',ctx=>{
  const f=fixture(ctx);f.scan();f.t.status.title='Unknown';f.io.identify=()=>null;f.scan();f.finish();f.scan();
  const [row]=f.recent();assert.equal(row.session_id,null);assert.equal(row.title,'Unknown');
  assert.throws(()=>f.act('open',row.id),/无法自动恢复/);assert.equal(f.calls.length,1);
});
test('a foreground PID change alone is not evidence that the terminal closed',ctx=>{
  const f=fixture(ctx);f.scan();f.t.foreground.pid++;f.scan();
  assert.deepEqual(f.recent(),[]);assert.equal(Object.values(f.files.read().active)[0].foreground_pid,f.t.foreground.pid);
  f.finish();f.scan();assert.equal(f.recent().length,1);assert.equal(f.recent()[0].terminal,f.t.address);
});
test('a new turn can invalidate a cached title match even with no PID or title change',ctx=>{
  const f=fixture(ctx);f.scan();f.t.turn++;f.io.identify=()=>null;
  assert.equal(f.scan().verified,0);f.finish();f.scan();assert.equal(f.recent()[0].session_id,null);
});
test('a replaced Pi header cannot silently change a running conversation or become trusted on retry',ctx=>{
  const f=fixture(ctx);f.t.status.app=f.t.foreground.name='pi';
  const path='/repo/a.jsonl';f.t.foreground.argv=['pi','--session',path];
  let uuid='pi_A';f.io.identify=()=>({session_id:path,pi_id:uuid});
  assert.equal(f.scan().verified,1);uuid='pi_B';f.t.turn++;
  assert.equal(f.scan().verified,0);f.advance(60001);assert.equal(f.scan().verified,0);
  f.finish();f.scan();assert.equal(f.recent()[0].session_id,null);
});
test('transient lookup failures retry without a new turn but do not retry on every event',ctx=>{
  const f=fixture(ctx);let attempts=0;f.io.identify=()=>++attempts===1?null:{session_id:'ses_retried'};
  f.scan();f.advance(3000);f.scan();assert.equal(attempts,1);
  f.advance(60000);assert.equal(f.scan().verified,1);f.finish();f.scan();assert.equal(f.recent()[0].session_id,'ses_retried');
});
test('background tasks, plain shells and hidden children are not collected',ctx=>{
  const f=fixture(ctx);f.t.parent='t1';f.view.panes.clear();assert.equal(f.scan().tracked,0);
  delete f.t.parent;f.t.foreground.name='pwsh.exe';assert.equal(f.scan().tracked,0);
  f.t.foreground.name='node';assert.equal(f.scan().tracked,0);assert.equal(f.calls.length,0);
});
test('initial backfill uses evidence of agent turns, respects retention and never resurrects a cleared row',ctx=>{
  const f=fixture(ctx);f.world.terminals.clear();
  for(let i=0;i<limit+8;i++)f.world.finished.set('t'+i,{state:'finished',address:'t'+i,core:'local',created_ms:10,
    turn:i?1:0,finished_ms:2000+i,labels:{'herdr.space':'sp1'},argv:['pwsh.exe','--session','ses_wrong']});
  f.scan();const rows=f.recent();assert.equal(rows.length,limit);assert.ok(rows.every(r=>r.imported && !r.session_id));
  assert.equal(rows[0].closed_at,2000+limit+7);assert.equal(rows.at(-1).closed_at,2008);
  f.act('forget',rows[0].id);f.scan();assert.equal(f.recent().length,limit-1);
  f.act('clear');f.scan();assert.deepEqual(f.recent(),[]);assert.equal(f.world.finished.size,limit+8);
});
test('reopening recreates only the original machine, uses the native command and does not replay an uncertain response',ctx=>{
  const f=fixture(ctx);f.scan();f.finish();f.scan();const [row]=f.recent();f.view.spaces=[];
  f.files.locked(data=>{data.recent[0].resume_argv=['do-not-run'];f.files.save(data);});
  assert.equal(f.act('open',row.id).action,'resume');assert.equal(f.calls.at(-1)[1],'space.new');
  const args=JSON.parse(f.calls.at(-1)[2]);assert.equal(args.machine,'box');assert.equal(args.folder,'/repo');
  assert.deepEqual(args.argv,['opencode','--session','ses_demo']);assert.throws(()=>f.act('open',row.id),/等待/);
  const live={...f.t,address:'box/t9',pid:999,created_ms:19999};f.world.terminals.set(live.address,live);
  f.view.panes.set(live.address,{...f.pane,tab:'box/tb9'});assert.equal(f.act('open',row.id).action,'focus');
  assert.deepEqual(f.calls.at(-1),['do','pane.focus','--terminal','box/t9']);
});
test('stale machine, missing transcript and a failed launch cannot open the wrong session',ctx=>{
  const f=fixture(ctx);f.scan();f.finish();f.scan();const [row]=f.recent();
  f.world.cores.delete('box');assert.throws(()=>f.act('open',row.id),/原机器/);
  f.world.cores.set('box','other');assert.throws(()=>f.act('open',row.id),/身份/);
  f.world.cores.set('box','core');f.io.verify=()=>false;assert.throws(()=>f.act('open',row.id),/原生历史/);
  f.io.verify=()=>true;f.io.app=()=>{throw Error('timeout');};assert.throws(()=>f.act('open',row.id),/timeout/);
  assert.throws(()=>f.act('open',row.id),/等待/);assert.equal(f.calls.length,1);
});
test('a matching agent which appears during verification is focused, not launched twice',ctx=>{
  const f=fixture(ctx);f.scan();f.finish();f.scan();const row=f.recent()[0];
  f.io.verify=()=>{
    const live={...f.t,address:'box/t8',pid:345,created_ms:19999};
    f.world.terminals.set(live.address,live);f.view.panes.set(live.address,{...f.pane,tab:'box/tb8'});return true;
  };
  assert.equal(f.act('open',row.id).action,'focus');assert.deepEqual(f.calls.at(-1),['do','pane.focus','--terminal','box/t8']);
});
test('new agents in the last snapshot after a slow layout read also win over launch',ctx=>{
  const f=fixture(ctx);f.scan();f.finish();f.scan();const row=f.recent()[0],read=f.io.layout;
  f.io.layout=()=>{
    const live={...f.t,address:'box/t8',pid:345,created_ms:19999};
    f.world.terminals.set(live.address,live);f.view.panes.set(live.address,{...f.pane,tab:'box/tb8'});return read();
  };
  assert.equal(f.act('open',row.id).action,'focus');assert.deepEqual(f.calls.at(-1),['do','pane.focus','--terminal','box/t8']);
});
test('the latest close of a session wins, same native IDs on other machines are distinct',ctx=>{
  const f=fixture(ctx);f.scan();f.finish();f.scan();
  f.advance(100);f.t.address='box/t8';f.world.terminals.set(f.t.address,f.t);f.scan();f.finish();f.scan();
  assert.equal(f.recent().length,1);assert.equal(f.recent()[0].terminal,'box/t8');
  f.advance(100);f.t.address='t8';f.t.core='local';f.world.terminals.set(f.t.address,f.t);f.scan();f.finish();f.scan();
  assert.deepEqual(f.recent().map(r=>r.machine),[null,'box']);
});
test('pause wins over a delayed scan and ensure never reenables recording',ctx=>{
  const f=fixture(ctx);f.io.identify=()=>{f.act('pause');return {session_id:'ses_demo'};};f.scan();
  assert.deepEqual(f.files.read().active,{});assert.equal(f.act('ensure').action,'paused');
  f.finish();assert.equal(f.scan(),null);f.act('start');f.scan();assert.deepEqual(f.recent(),[]);
  const run=f.calls[0];assert.ok(run.includes('--no-parent') && run.includes('herdr-history'));
  f.world.terminals.set('t1',{address:'t1',name:'herdr-history',argv:run.slice(run.indexOf('--')+1)});
  assert.equal(f.act('ensure').action,'running');assert.equal(f.calls.length,1);
});
test('malformed state is not silently erased',ctx=>{
  const f=fixture(ctx),file=join(f.dir,'recent.json');writeFileSync(file,'{}');
  assert.throws(()=>f.scan(),/格式/);assert.throws(()=>f.act('clear'),/格式/);assert.equal(readFileSync(file,'utf8'),'{}');
});
test('a transient Windows sharing violation retries only the atomic rename',{skip:process.platform!=='win32'},ctx=>{
  const f=fixture(ctx);f.scan();const original=fs.renameSync;let attempts=0;
  const rename=ctx.mock.method(fs,'renameSync',(from,to)=>{
    if(++attempts===1)throw Object.assign(Error('busy'),{code:'EPERM'});
    assert.equal(JSON.parse(readFileSync(to,'utf8')).recent.length,0);
    return original(from,to);
  });
  syncBuiltinESMExports();
  try {f.finish();f.scan();assert.equal(attempts,2);assert.equal(f.recent().length,1);}
  finally {rename.mock.restore();syncBuiltinESMExports();}
});
test('event filter handles snapshots and fact changes without waking on output, size or heartbeat',()=>{
  assert.ok(relevant({terminals:[]}));assert.ok(relevant({method:'missed'}));
  for(const type of ['created','turn','title','finished','status','removed'])assert.ok(relevant({method:'event',params:{type}}));
  for(const type of ['doc','size'])assert.ok(!relevant({method:'event',params:{type}}));
  assert.ok(!relevant({method:'heartbeat'}));
});
test('instant removal after exit needs a matching stream identity and explicit finish, not just disappearance',ctx=>{
  for(const kind of ['snapshot','created','reused','missing','other','removed']) {
    const f=fixture(ctx),tracker=eventTracker();f.scan();
    const event=(type,data)=>tracker.accept({method:'event',params:{terminal:f.t.address,type,data}});
    if(kind==='created')event('created',f.t);
    else tracker.accept({seq:1,terminals:[{...f.t,pid:kind==='reused'?888:f.t.pid}]});
    if(kind==='missing')tracker.accept({method:'missed'});
    if(kind!=='removed')event('finished',{finished_ms:f.io.now()});
    event('removed',{});f.world.terminals.clear();if(kind==='other')f.world.cores.set('box','new');
    scan(f.files,f.io,tracker.exits);
    assert.equal(f.recent().length,['snapshot','created'].includes(kind)?1:0,kind);
  }
});
test('a finished direct command with an ID can be imported only after a native history check',ctx=>{
  const f=fixture(ctx);f.finish();const t=f.world.finished.get(f.t.address);
  Object.assign(t,{turn:1,labels:f.t.labels,argv:['/bin/opencode','-s','ses_demo'],cwd:'/repo'});
  f.io.verify=item=>item.session_id==='ses_demo' && item.machine==='box';f.scan();
  assert.equal(f.recent()[0].session_id,'ses_demo');
});
test('importing a finished fork cannot mark the parent conversation as resumable',ctx=>{
  const f=fixture(ctx);f.finish();const t=f.world.finished.get(f.t.address);
  Object.assign(t,{turn:1,labels:f.t.labels,argv:['claude','--resume','12345678-abcd-4321-abcd-123456789abc','--fork-session'],cwd:'/repo'});
  f.scan();assert.equal(f.recent()[0].session_id,null);
});
test('a confirmed exit survives a temporary disconnect and is consumed only for its original core',ctx=>{
  const f=fixture(ctx),tracker=eventTracker();f.scan();tracker.accept({terminals:[f.t]});
  tracker.accept({method:'event',params:{type:'finished',terminal:f.t.address,data:{finished_ms:f.io.now()}}});
  f.world.terminals.clear();f.world.cores.delete('box');f.world.complete=false;
  scan(f.files,f.io,tracker.exits);tracker.exits.clear();assert.deepEqual(f.recent(),[]);
  f.world.complete=true;f.world.cores.set('box','replacement');f.scan();assert.deepEqual(f.recent(),[]);
  f.advance(30000);f.world.cores.set('box','core');f.scan();f.scan();
  assert.equal(f.recent().length,1);assert.equal(f.recent()[0].closed_at,20000);assert.deepEqual(f.files.read().active,{});
});
test('an immediate restart waits for the retiring recorder before enabling the new one',ctx=>{
  const f=fixture(ctx);f.scan();f.act('start');const run=f.calls.at(-1);
  f.world.terminals.set('t1',{address:'t1',name:'herdr-history',argv:run.slice(run.indexOf('--')+1)});
  f.act('pause');f.io.hc=args=>{
    if(args[0]==='wait') {assert.equal(f.files.read().enabled,false);assert.equal(args[1],'t1');f.world.terminals.delete('t1');}
    f.calls.push(args);
  };
  assert.equal(f.act('start').action,'start');assert.equal(f.files.read().enabled,true);
  assert.deepEqual(f.calls.slice(-2).map(a=>a[0]),['wait','run']);
});

test('retained exits missed between snapshots are added once without resurrecting removals',ctx=>{
  const f=fixture(ctx);f.world.terminals.clear();f.scan();f.advance(2000);
  f.world.finished.set('box/t9',{address:'box/t9',core:'core',pid:555,created_ms:21000,finished_ms:21500,
    labels:f.t.labels,turn:2,argv:['pwsh'],cwd:'/repo'});
  f.scan();assert.equal(f.recent().length,1);assert.equal(f.recent()[0].session_id,null);
  f.act('forget',f.recent()[0].id);f.scan();assert.deepEqual(f.recent(),[]);
  f.act('pause');f.advance(5000);f.world.finished.set('box/t12',{...f.world.finished.get('box/t9'),address:'box/t12',finished_ms:24500});
  f.act('start');f.scan();assert.deepEqual(f.recent(),[]);
});

test('a terminal already recorded on shell return does not create a second entry at exit',ctx=>{
  const f=fixture(ctx);f.scan();f.t.foreground={pid:f.t.pid,name:'pwsh'};f.scan();f.advance(2200);f.scan();
  f.advance(10000);f.finish();Object.assign(f.world.finished.get(f.t.address),{turn:3,labels:f.t.labels});f.scan();
  assert.equal(f.recent().length,1);assert.equal(f.recent()[0].session_id,'ses_demo');
});

test('closing a pre-resume shell cannot import a conversation that ended during pause',ctx=>{
  const f=fixture(ctx);f.scan();f.act('pause');f.advance(3000);
  f.t.foreground={pid:f.t.pid,name:'pwsh'};f.t.status.session_id='ses_demo';
  f.act('start');f.scan();f.advance(5000);f.finish();
  Object.assign(f.world.finished.get(f.t.address),{turn:3,reported:true,status:f.t.status,labels:f.t.labels});
  f.scan();assert.deepEqual(f.recent(),[]);
});
test('an agent still observed after resume can be recorded even in a pre-existing shell',ctx=>{
  const f=fixture(ctx);f.scan();f.act('pause');f.advance(3000);f.act('start');f.scan();
  f.advance(5000);f.finish();f.scan();assert.equal(f.recent()[0].session_id,'ses_demo');
});
test('retained Pi exits can resolve a reported UUID with strict file verification',ctx=>{
  const f=fixture(ctx),uuid='12345678-abcd-4321-abcd-123456789abc';f.finish();
  Object.assign(f.world.finished.get(f.t.address),{turn:1,labels:f.t.labels,argv:['pwsh'],cwd:'/repo',
    reported:true,status:{app:'pi',session_id:uuid}});
  f.io.identify=(t,run,strict)=>strict && t.status.session_id===uuid?{session_id:'/repo/session.jsonl',pi_id:uuid}:null;
  f.io.verify=row=>row.pi_id===uuid && row.session_id==='/repo/session.jsonl';
  f.scan();assert.equal(f.recent()[0].session_id,'/repo/session.jsonl');assert.equal(f.recent()[0].pi_id,uuid);
});
