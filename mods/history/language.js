import {div} from 'gpui-kit';
import {checking,shared,setShared} from 'herdr';
import {defaultLanguage,translator} from './i18n.js';

const key='herdr.sessionMods.language';
const en=translator('en'),zh=translator('zh');
export function uiText() {
  const saved=shared(key);
  const language=saved==='en'||saved==='zh'?saved:defaultLanguage;
  return language==='zh'?zh:en;
}

export function languageButton(t,tr) {
  const label=tr.zh?'切换到英文（适用于三个会话插件）':'Switch all three session mods to Chinese';
  return div().id('session-language').flex_none().px(6).py(4).rounded(5)
    .text_size(12).text_color(t.accent).cursor_pointer().tooltip(label).accessibility_label(label)
    .hover(s=>s.bg(t.hover)).on_click((_,cx)=>{
      cx.stop_propagation();
      if(!checking())setShared(key,tr.zh?'en':'zh');
    }).child(tr.zh?'EN':'中文');
}
