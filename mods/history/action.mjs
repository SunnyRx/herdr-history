import {join} from 'node:path';
import {jsonReply} from './i18n.js';
import {app,detail,hc,isMain,store} from './lib.js';
import {reopen,restore} from './bookmarks.js';
import {resume} from './session.js';
import {history,system} from './records.mjs';

const worker=join(import.meta.dirname,'worker.mjs');
const defaults={...system,app,detail,hc};
export function perform(action,target,files=history(),io=defaults) {
  return files.locked(data=>{
    const save=()=>files.save(data);
    if(action==='ensure' || action==='start') {
      if(!data.enabled && action==='ensure')return {action:'paused'};
      const recorder=()=>[...io.snapshot().terminals.values()].find(t=>!t.address.includes('/') && t.name==='herdr-history');
      const running=recorder();
      if(running && running.argv?.[1]!==worker)throw Error('另一任务占用了 herdr-history 名称');
      if(running && !data.enabled) {
        // Leave the pause visible until the old process has actually exited.
        try {io.hc(['wait',running.address,'--timeout','5','--json']);}catch { /* --rm may already have removed it */ }
        if(recorder())throw Error('旧记录器仍在退出，记录保持暂停，请稍后重试');
      } else if(running) {
        return {action:'running'};
      }
      if(!data.enabled){data.since=io.now();data.cursors={};}
      if(!data.enabled || !data.imported){data.enabled=true;save();}
      io.hc(['run','--bg','--no-parent','--no-notify','--rm','--name','herdr-history','--',process.execPath,worker,'--watch']);
      return {action:'start'};
    }
    if(action==='pause') {
      data.enabled=false;data.epoch++;data.active={};data.imported=true;save();
      return {action,message:'已暂停记录，已有历史仍可打开'};
    }
    if(action==='clear') {
      data.epoch++;data.imported=true;data.since=io.now();data.recent=[];save();
      return {action,message:'已清空列表，原生对话和收藏均保留'};
    }
    const item=data.recent.find(i=>i.id===target);
    if(!item)throw Error('这条记录已更新，请刷新');
    if(action==='forget') {
      data.recent=data.recent.filter(i=>i!==item);save();
      return {action,message:'已从列表移除，原生对话仍保留'};
    }
    if(action!=='open')throw Error('未知历史操作');
    if(!item.core || !item.cwd || !resume(item.app,item.session_id))throw Error('没有可核实的原会话 ID，无法自动恢复');
    return reopen(item,io.snapshot(),io,save,live=>{
      const shelf=store();
      if(!shelf.readState().parked[live.address])throw Error('该会话仍在运行，未找到对应窗格，请在 Herdr 中查看');
      return shelf.locked(()=>{
        const state=shelf.readState();
        return restore(live,state.parked[live.address],shelf,state,io);
      });
    });
  });
}

if(isMain(import.meta.url)) {
  try {console.log(jsonReply({ok:true,...perform(...process.argv.slice(2,4))}));}
  catch(e) {console.log(jsonReply({ok:false,message:e.status!=null || e.code?'操作未确认，请检查 Herdr、原机器和历史记录文件':e.message}));}
}
