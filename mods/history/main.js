import {View,div} from 'gpui-kit';
import {h_flex,v_flex,Input,InputState} from 'gpui-base';
import {appHome,checking,closeOverlay,exec,nextCommand,props,readTextFile,terminals,theme,watchFolder} from 'herdr';
import {languageButton,uiText} from './language.js';

const available=row=>!!(row.session_id && row.cwd && row.core && (row.app!=='pi' || row.pi_id));
const pad=n=>String(n).padStart(2,'0');
function day(d) {return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;}
export function filterHistory(rows,query,onlyReady) {
  const words=query.trim().toLowerCase().split(/\s+/);
  return rows.filter(r=>{
    if(onlyReady && !available(r))return false;
    const index=[r.title,r.space_name,r.cwd,r.machine,r.machine?'remote 远程':'local 本机',r.app,r.terminal,r.session_id,day(new Date(r.closed_at))]
      .filter(Boolean).join(' ').toLowerCase();
    return words.every(word=>index.includes(word));
  });
}

export default class History extends View {
  init(_values,cx) {
    this.focus=cx.focus_handle();this.rows=[];this.loading=true;this.enabled=true;this.generation=0;
    // Native placeholders are fixed at construction. Draw the translated hint
    // under the input so switching languages preserves focus and selection.
    this.input=InputState.new({value:''});
    this.input.on('change',(_,cx)=>{this.confirm=null;cx.notify();});
    this.input.on('submit',(_,cx)=>{
      const hits=filterHistory(this.rows,this.input.value(),this.onlyReady);
      if(!this.confirm && hits.length===1 && available(hits[0]))this.act('open',hits[0].id,cx);
    });
    if(checking())return;
    this.dir=appHome()+'/data/history';
    cx.spawn(async cx=>{
      try {
        // This is the only automatic action. Restored tab props never launch
        // a session, clear history or override an explicit pause.
        await this.request('ensure');
      } catch(e) {this.note=e.message;}
      await this.load(cx);
      try {
        for(;;) {
          const paths=await watchFolder(this.dir);
          if(!paths.length)break;
          if(paths.some(p=>p===this.dir || /(?:recent|status)\.json$/.test(p)))await this.load(cx);
        }
      } catch { /* Manual refresh remains available. */ }
    });
    cx.spawn(async cx=>{
      for(;;)if(await nextCommand()==='focus')this.input.focus();
    });
  }
  close() {this.input.release();}
  async request(action,target='') {
    const r=await exec('node',[appHome()+'/mods/history/action.mjs',action,target],{timeout:90000});
    if(r.code!==0)throw Error('请检查 Node.js 和 Herdr Core 是否可用');
    const result=JSON.parse(r.stdout);
    if(!result.ok)throw Error(result.message || '操作未确认，请刷新');
    return result;
  }
  async load(cx) {
    const generation=++this.generation;
    try {
      const [index,health]=await Promise.all(['recent','status'].map(k=>readTextFile(`${this.dir}/${k}.json`)));
      if(generation!==this.generation)return;
      const data=JSON.parse(index);
      if(data?.version!==1 || !Array.isArray(data.recent))throw Error();
      this.rows=data.recent;this.enabled=data.enabled;this.problem='';
      try {this.health=JSON.parse(health);} catch {this.health=null;}
    } catch {if(generation===this.generation)this.problem='暂时无法读取历史记录，请检查后刷新。';}
    if(generation===this.generation){this.loading=false;cx.notify();}
  }
  act(action,target,cx) {
    if(checking() || this.loading || this.busy)return;
    const overlay=props()?.overlay;
    this.busy=target || action;this.note='';this.confirm=null;cx.notify();
    cx.spawn(async cx=>{
      let dismiss=false;
      try {
        const result=await this.request(action,target);
        this.note=result.message || '';
        dismiss=['resume','focus'].includes(result.action);
      } catch(e) {this.note=e.message;}
      finally {await this.load(cx);this.busy=null;cx.notify();}
      if(dismiss && typeof overlay==='string' && overlay)closeOverlay(overlay);
    });
  }
  render() {
    const t=theme(),bare=props()?.bare===true,tr=uiText();
    const text=(s,color=t.muted,size=12)=>div().min_w(0).truncate().text_color(color).text_size(size).child(s);
    const button=(id,label,fn,color=t.accent)=>h_flex().id(id).h(26).px(6).rounded(5).items_center().flex_none()
      .text_size(12).text_color(color).cursor_pointer().accessibility_label(tr(label)).hover(s=>s.bg(t.hover))
      .on_click((_,cx)=>{cx.stop_propagation();if(!this.busy && !checking())fn(cx);}).child(tr(label));
    const change=(cx,fn)=>{fn();cx.notify();};
    const cancel=cx=>change(cx,()=>{this.confirm=null;});
    const rows=filterHistory(this.rows,this.input.value(),this.onlyReady);
    const page=v_flex().id('history').size_full().min_h(0).track_focus(this.focus).text_size(13)
      .when(!bare,e=>e.bg(t.popover))
      .on_key_down((e,cx)=>{if(e.key==='escape' && this.confirm){cancel(cx);cx.stop_propagation();}})
      .child(h_flex().flex_none().h(bare?34:46).px(14).gap(8).items_center()
        .child(text(bare?'History':tr('最近关闭的对话'),t.foreground,bare?12.5:16).font_semibold())
        .child(text(String(rows.length),t.dim)).child(div().flex_1())
        .child(languageButton(t,tr))
        .child(button('refresh','刷新',cx=>this.act('ensure','',cx),t.muted)));
    if(this.loading)return page.child(text(tr('正在读取历史记录…')).p(14));
    const hint=tr('搜索标题、工作空间、目录或机器');
    page.child(h_flex().flex_none().px(12).py(5).gap(5).items_center()
      .child(div().relative().h(32).flex_1().min_w(0).rounded(6).bg(t.background).border_1().border_color(t.input)
        .when(!this.input.value(),box=>box.child(h_flex().absolute().inset_0().items_center().px(10).child(text(hint))))
        .child(Input.new(this.input).size_full().px(9).text_color(t.foreground).text_size(12).accessibility_label(hint)))
      .when(!!this.input.value(),e=>e.child(button('reset','清除',cx=>change(cx,()=>this.input.set_value('')),t.muted))))
      .child(h_flex().flex_none().px(12).py(4).items_center().gap(5)
        .children([false,true].map(ready=>button(ready?'ready':'all',ready?'可恢复':'全部',cx=>change(cx,()=>{
          this.onlyReady=ready;this.confirm=null;
        }),!!this.onlyReady===ready?t.accent:t.muted).when(!!this.onlyReady===ready,b=>b.bg(t.accent+'1c')))))
      .when(!!(this.problem || this.note),e=>e.child(div().flex_none().px(14).py(6).text_size(12).text_color(t.blocked).child(tr(this.problem || this.note))));
    const list=v_flex().id('history-list').flex_1().min_h(0).px(12).overflow_y_scrollbar();
    if(!rows.length)list.child(v_flex().flex_none().p(6).pt(24).gap(8)
      .child(text(tr(this.rows.length?'没有匹配的对话':'还没有关闭记录'),t.foreground,13).font_medium())
      .child(div().text_size(12).text_color(t.muted).child(tr(this.rows.length?'试试其他关键词，或切换到「全部」。':
        this.enabled?'Agent 退出或终端关闭后会出现在这里。能确认原生会话 ID 的对话可以恢复。':'继续记录后，新关闭的对话会出现在这里。'))));
    const today=day(new Date()),yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);
    let group;
    for(const row of rows) {
      const date=new Date(row.closed_at),stamp=day(date),id=row.id;
      if(group!==stamp) {
        group=stamp;
        list.child(text(group===today?tr('今天'):group===day(yesterday)?tr('昨天'):group,t.dim,11.5).font_medium().flex_none().pt(12).pb(5).px(5));
      }
      const info=[row.machine || tr('本机'),row.space_name || row.cwd?.split(/[\\/]/).at(-1),row.app].filter(Boolean).join(' · ');
      const entry=v_flex().id('row-'+id).min_w(0).flex_none().py(8).px(6).gap(4).rounded(6).hover(s=>s.bg(t.raised))
        .tooltip([row.title,info,row.cwd,row.terminal,stamp].filter(Boolean).join(' · '))
        .child(h_flex().gap(6).items_center().child(text(row.title,t.foreground,13).flex_1().font_medium())
          .child(text(`${pad(date.getHours())}:${pad(date.getMinutes())}`,t.dim,11.5).flex_none()))
        .child(text(info,t.muted,11.5));
      const actions=h_flex().items_center().gap(4).h(26).flex_none();
      if(this.confirm===id)actions.child(text(tr('只移除这条记录？')).flex_1())
        .child(button('cancel-forget','取消',cancel,t.muted)).child(button('forget','移除',cx=>this.act('forget',id,cx),t.ansi1));
      else actions.child(available(row)?button('open-'+id,this.busy===id?'核实中…':'恢复对话',cx=>this.act('open',id,cx)).bg(t.accent+'15'):
        text(tr(row.imported?'仅记录 · 旧终端未保留会话 ID':'仅记录 · 未能核实原会话'),t.dim,11.5))
        .child(div().flex_1()).child(button('remove-'+id,'移除',cx=>change(cx,()=>{this.confirm=id;}),t.dim));
      list.child(entry.child(actions));
    }
    const task=terminals().find(t=>t.name==='herdr-history' && !t.address.includes('/') && t.state==='live');
    const h=this.health,ok=h && (!task?.pid || task.pid===h.pid) && Date.now()-h.at<150000;
    const status=tr(!this.enabled?'记录已暂停':!task?'记录未运行':!ok?'等待记录器同步':h.status==='error'?'上轮同步失败':
      h.status==='offline'?'记录中 · 部分机器离线':'记录中 · 跟踪 {0} 个会话',h?.tracked);
    const footer=v_flex().border_t(1).border_color(t.border).flex_none().px(12).py(8).gap(4);
    if(this.confirm==='clear')footer.child(div().text_color(t.blocked).text_size(12).child(tr('清空全部历史记录？原生对话和收藏会保留。')))
      .child(h_flex().justify_between().child(button('cancel-clear','取消',cancel,t.muted)).child(button('confirm-clear','确认清空',cx=>this.act('clear','',cx),t.ansi1)));
    else footer.child(h_flex().gap(2).items_center()
      .child(text(status,this.enabled && task && ok && h.status==='ok'?t.done:t.muted,11.5).flex_1())
      .child(this.enabled && task?button('pause','暂停',cx=>this.act('pause','',cx),t.muted):button('start','开始记录',cx=>this.act('start','',cx)))
      .when(!!this.rows.length,e=>e.child(button('clear','清空',cx=>change(cx,()=>{this.confirm='clear';}),t.muted))))
      .child(text(tr('保留最近 200 条 · 对话正文由原 Agent 保存'),t.dim,11));
    return page.child(list).child(footer);
  }
}
