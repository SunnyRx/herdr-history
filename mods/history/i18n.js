import {english} from './english.js';

// Chinese is the source language of the original helper protocol. Keep old
// replies readable during upgrades, including when the UI switches mid-request.
export const defaultLanguage = 'en';
export const messages = {
  '本机':'Local', '远程':'Remote', '刷新':'Refresh', '取消':'Cancel', '返回':'Back',
  '处理中…':'Working…', '空闲':'Idle', '已完成':'Done', '工作中':'Working',
  '等待操作':'Needs input', '异常':'Error', '未知':'Unknown',
  '收藏':'Star', '已收藏':'Starred', '请在列表中选择要收藏的对话':'Choose a conversation to star.',
  'Favorites 暂不可用，已有收藏仍受保护。':'Favorites is unavailable. Existing stars are still protected.',
  'Favorites 不可用，请刷新':'Favorites is unavailable. Refresh and try again.',
  // AutoTidy also calls Favorites directly. Both views need the star replies.
  '当前终端没有可确认的前台 Agent':'No verified foreground agent in this terminal.',
  '找不到原工作空间':'Could not find the original workspace.',
  '会话已变化，请重新收藏':'The conversation changed. Star it again.',
  '已收藏，恢复前会核实原生历史':'Starred. Native history will be checked before resuming.',
  '已收藏当前进程。未确认会话 ID，退出后无法自动恢复':'Starred the live process. Without a verified session ID, it cannot be resumed after exit.',
  '操作未确认，请检查 Herdr 窗口、机器连接和存档文件':'Could not confirm the action. Check Herdr, the machine connection and the saved files.',
  '无法读取存档。请检查文件后刷新。':'Cannot read the saved data. Check the files and refresh.',
  '操作未确认，请检查 Node.js 和 Herdr':'Could not confirm the action. Check Node.js and Herdr.',
  'Herdr 窗口没有响应':'The Herdr window did not respond.', '未取得工作空间':'Could not read workspaces.',
  '终端列表不完整':'The terminal list is incomplete.', '终端地址不符':'The terminal address changed.',
  '数据文件已达 Herdr 的读取上限':'The data file reached Herdr’s size limit.',
  '正在处理其他请求，请稍后重试':'Another request is in progress. Try again shortly.',
  '收藏文件格式异常，已暂停操作':'Invalid favorites file. Operations are paused.',
  '停放记录需要核对，已暂停整理':'Check the parked terminal records. Cleanup is paused.',
  '无法确认原进程，已保留停放记录':'Could not verify the original process. The parking record was kept.',
  '窗格状态正在变化，请稍后刷新':'The pane is changing. Refresh in a moment.',
  '已取消关闭，等待工作空间接回终端':'Close canceled. Waiting for the workspace to reattach the terminal.',
  '已取消关闭，正在接回原工作空间':'Close canceled. Reconnecting to the original workspace.',
  '已接回原终端，前台进程已变化':'Reconnected to the terminal. Its foreground process changed.',
  '无法确认原会话 ID，只能在原进程存活时打开':'No verified session ID. Only the original running process can be opened.',
  'Pi 会话文件已变化，未打开其他对话':'The Pi session file changed. No other conversation was opened.',
  '仍有可能属于该对话的进程，暂时无法核实会话。请稍后重试':'A running process may belong to this conversation. Try again after it can be verified.',
  '原终端仍有前台任务，暂不重复启动':'The original terminal is busy. No second session was started.',
  '已请求恢复，正在等待 Agent 报告状态':'Resume requested. Waiting for the agent to report its status.',
  '原机器离线或身份已变更，未打开其他机器':'The original machine is offline or its identity changed. No other machine was used.',
  '未能在原机器核实原生历史，请检查会话文件和工具是否可用':'Could not verify native history on the original machine. Check the session files and CLI.',
  '原机器连接已变化，请刷新后重试':'The connection to the original machine changed. Refresh and try again.',
  '前台进程已变化，请刷新后重试':'The foreground process changed. Refresh and try again.',
  '未收到新终端地址，请先检查工作空间':'No new terminal address received. Check the workspace first.',
  '新终端的机器与原会话不符':'The new terminal is on a different machine from the original session.',
  '已在原机器请求恢复，请查看新标签页':'Resume requested on the original machine. Check the new tab.',
  ...english,
};

const chinese = new Map(Object.entries(messages).map(([zh,en])=>[en,zh]));
export function translator(language) {
  const zh=language==='zh';
  const tr=(source,...values)=>{
    if(typeof source==='function')return source(tr);
    const text=zh ? chinese.get(source) ?? source : Object.hasOwn(messages,source) ? messages[source] : source;
    if(!values.length)return text;
    return text.replace(/\{(\d+)\}/g,(_,i)=>String(values[i]));
  };
  tr.zh=zh;
  return tr;
}

// Only translate notices. Conversation titles, user input, machine names,
// identifiers, paths and confirmation stamps must pass through verbatim.
export function jsonReply(reply) {
  const tr=translator(defaultLanguage);
  const result={...reply};
  for(const key of ['message','warning'])if(result[key])result[key]=tr(result[key]);
  if(result.entries)result.entries=result.entries.map(e=>e.skip?{...e,skip:tr(e.skip)}:e);
  return JSON.stringify(result);
}
