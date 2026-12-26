// The UI and the Node helpers must agree on which installation can accept a star.
export const favoritesIds=['favorites','attic'];
const originalFiles=['mod.json','package.json','main.js','action.mjs','panel.js','id.js','lib.js','bookmarks.js','session.js','companion.js'];
const localeFiles=['language.js','i18n.js','english.js'];
export const favoritesFiles=[...originalFiles,...localeFiles];
export const parseJson=text=>JSON.parse(typeof text==='string'?text.replace(/^\uFEFF/,''):text);
// FNV-1a over normalized text catches truncated files and mixed releases.
// Both GPUI and Node can check a build without executing the other plugin.
export function fileStamp(text) {
  const s=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  let hash=2166136261;
  for(let i=0;i<s.length;i++)hash=Math.imul(hash^s.charCodeAt(i),16777619);
  return (hash>>>0).toString(16);
}
export function compatible(id,markerText,files) {
  const marker=parseJson(markerText),manifest=parseJson(files[0]);
  if(marker?.protocol!=='herdr-favorites' || marker.version!==1 || !Array.isArray(manifest?.palette) ||
    !manifest.palette.some(p=>p?.command==='mod.open' && p.args?.name===id))return false;
  // Pre-localization v1 packages had ten files and no locale imports. Never
  // accept a partially copied localized package as the earlier release.
  const original=localeFiles.every((name,i)=>!Object.hasOwn(marker.files??{},name) &&
    files[originalFiles.length+i]==null && !files.some(text=>text?.includes(name)));
  const required=original?originalFiles:favoritesFiles;
  return required.every((name,i)=>!!files[i] && marker.files?.[name]===fileStamp(files[i]));
}
