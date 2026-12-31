import {appendFileSync,renameSync,statSync} from 'node:fs';
import {join} from 'node:path';

// Never pass through raw errors, subprocess output or conversation metadata.
const events=new Set(['start','stop','scan','pending','confirm','hold','returned','finished','reconnect','health']);
const states=new Set(['ok','offline','paused','skipped','error']);
const codes=new Set(['ETIMEDOUT','EBUSY','EACCES','EPERM','ENOENT','ENOSPC','ERR_SQLITE_ERROR','EPIPE','ECONNRESET']);
export function diagnostics(folder) {
  const file=join(folder,'worker.jsonl');
  return (event,info={},error)=>{
    if(!events.has(event))return;
    try {
      const row={at:new Date().toISOString(),event};
      if(states.has(info.status))row.status=info.status;
      if(error)row.code=codes.has(error.code)?error.code:'other';
      if(typeof info.remote==='boolean')row.remote=info.remote;
      for(const k of ['tracked','verified','added','backfilled','discarded'])
        if(Number.isSafeInteger(info[k]))row[k]=info[k];
      const line=JSON.stringify(row)+'\n';
      if((statSync(file,{throwIfNoEntry:false})?.size??0)+Buffer.byteLength(line)>512*1024)
        renameSync(file,file+'.1');
      appendFileSync(file,line,{mode:0o600});
    } catch { /* Logging failures must not replay actions or stop recording. */ }
  };
}
