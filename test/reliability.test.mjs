import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,statSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {matchMetadata} from '../mods/history/metadata.mjs';
import {diagnostics} from '../mods/history/diagnostics.mjs';

const id='12345678-abcd-4321-abcd-123456789abc',other='23456789-abcd-4321-abcd-123456789abc';
function fixture(ctx) {
  const dir=mkdtempSync(join(tmpdir(),'herdr-meta-'));
  const databases=[];
  const open=file=>{const db=new DatabaseSync(file);databases.push(db);return db;};
  ctx.after(()=>{for(const db of databases)db.close();rmSync(dir,{recursive:true,force:true});});
  const cwd=join(dir,'sample project'),now=Date.now();
  const run=(_t,[bin,...args])=>execFileSync(bin,args,{encoding:'utf8',env:{...process.env,HOME:dir,USERPROFILE:dir,CODEX_HOME:dir}});
  const match=(app,title,argv=[])=>matchMetadata({address:'t7',cwd,status:{app,title},created_ms:now-5000,foreground:{argv}},run,now);
  return {dir,cwd,now,match,open};
}
test('Codex names with a directory suffix require matching metadata, a verified rollout header and no ambiguity',ctx=>{
  const {dir,cwd,now,match,open}=fixture(ctx),file=join(dir,'rollout.jsonl');
  const db=open(join(dir,'state_5.sqlite'));
  db.exec('CREATE TABLE threads(id,cwd,title,name,rollout_path,updated_at_ms)');
  const path=process.platform==='win32'?'\\\\?\\'+cwd:cwd;
  const insert=db.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?)');
  insert.run(id,path,'Something else','Review',file,now-10);
  const check=()=>match('codex','Review | sample project');
  const save=value=>writeFileSync(file,JSON.stringify({type:'session_meta',payload:{id:value}})+'\n{}\n');
  save(other);assert.equal(check(),null);save(id);assert.deepEqual(check(),{session_id:id});
  assert.equal(match('codex','Review | other'),null);
  assert.equal(match('codex','Review',['codex','fork',other]),null);
  insert.run(other,cwd,'Review','Another',null,now-100000);assert.equal(check(),null);
});
test('Antigravity requires a single top-level workspace match, activity during the terminal lifetime and stored steps',ctx=>{
  const {dir,cwd,now,match,open}=fixture(ctx),root=join(dir,'.gemini','antigravity-cli');
  mkdirSync(join(root,'conversations'),{recursive:true});
  const db=open(join(root,'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries(conversation_id,title,workspace_uris,last_modified_time,step_count,non_top_level,parent_conversation_id)');
  const insert=db.prepare('INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?,?)');
  const add=(sid,path,ms,sub=0)=>insert.run(sid,'Review',JSON.stringify([pathToFileURL(path).href]),new Date(ms).toISOString(),2,sub,'');
  const check=()=>match('antigravity','Review');
  writeFileSync(join(root,'conversations',id+'.db'),'test');
  add(other,dir,now-5);add(other,cwd,now-5,1);assert.equal(check(),null);
  add(id,cwd,now-10000);assert.equal(check(),null);
  db.prepare('UPDATE conversation_summaries SET last_modified_time=?').run(new Date(now-100).toISOString());
  assert.deepEqual(check(),{session_id:id});add(other,cwd,now-5);assert.equal(check(),null);
});
test('worker logs only include allowed fields and rotate without disrupting the worker',ctx=>{
  const {dir}=fixture(ctx),log=diagnostics(dir),file=join(dir,'worker.jsonl');
  log('scan',{title:'secret',tracked:2,verified:1,status:'error'},Object.assign(Error('secret'),{code:'ETIMEDOUT'}));
  log('secret');log('finished',{remote:true,terminal:'secret'},{code:'secret'});
  const text=readFileSync(file,'utf8');assert.doesNotMatch(text,/secret/);assert.match(text,/ETIMEDOUT/);
  writeFileSync(file,' '.repeat(512*1024));log('scan',{status:'ok'});
  assert.equal(statSync(file+'.1').size,512*1024);assert.equal(JSON.parse(readFileSync(file)).status,'ok');
  assert.doesNotThrow(()=>diagnostics(file)('scan'));
});
