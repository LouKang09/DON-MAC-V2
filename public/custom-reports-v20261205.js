(() => {
 'use strict';
 const root=document.getElementById('dmCustomReports');
 if(!root||window.donmacCustomReports)return;
 const $=id=>document.getElementById(id);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const clone=x=>JSON.parse(JSON.stringify(x));
 const uid=()=>globalThis.crypto?.randomUUID?.()||'r_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2);
 const format=(n,unit)=>unit==='PHP'?new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n||0)):Number(n||0).toLocaleString('en-PH',{maximumFractionDigits:3});
 const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const palette=['#095b3d','#4a9773','#e5b44e','#d97a70','#6689a4','#91b6a2','#9676a9','#8e9b57'];
 const periodNames={today:'Today',weekly:'Last 7 days',monthly:'Month to date',yearly:'Year to date',custom:'Custom range'};
 let allowed=false,epoch=0,request=0,model=null,saved=null,selected='',editing=false,dirty=false,busy=false,preview=null,message='',error=false,dragId='';
 const active=()=>model?.reports.find(r=>r.id===selected);
 const meta=id=>model?.catalog.find(m=>m.id===id);
 const requestApi=(path,opts)=>window.donmacScopedApi(path,opts);
 function clear(){
  epoch++;request++;allowed=false;model=null;saved=null;selected='';editing=false;dirty=false;busy=false;preview=null;message='';error=false;dragId='';root.replaceChildren();
 }
 function setAccess(ok){
  if(!ok){if(allowed||model)clear();return;}
  allowed=true;
 }
 function notice(text,failed=false){message=text;error=failed;const el=$('dmCrStatus');if(el){el.textContent=text;el.classList.toggle('dm-cr-error',failed);}}
 function changed(){dirty=true;preview=null;request++;notice('Unsaved changes. Preview or save your report.');render();}
 function chosenOptions(list,value){return list.map(([v,n])=>'<option value="'+esc(v)+'" '+(String(value)===String(v)?'selected':'')+'>'+esc(n)+'</option>').join('');}
 function filters(f,owner){
  const branches=[['all','All active branches'],...(model?.branches||[]).map(b=>[String(b.id),b.name])];
  if(!branches.some(b=>b[0]===f.branch))branches.push([f.branch,'Unavailable branch — select another']);
  const field=(name,markup)=>'<label><span>'+esc(name)+'</span>'+markup+'</label>';
  const attrs=' data-filter-owner="'+esc(owner)+'" ';
  return '<div class="dm-cr-filters">'+field('Branch','<select'+attrs+'data-field="branch">'+chosenOptions(branches,f.branch)+'</select>')+
   field('Timeline','<select'+attrs+'data-field="period">'+chosenOptions(Object.entries(periodNames),f.period)+'</select>')+
   (f.period==='custom'?field('From','<input type="date"'+attrs+'data-field="from" value="'+esc(f.from||today())+'" max="'+today()+'">')+field('To','<input type="date"'+attrs+'data-field="to" value="'+esc(f.to||today())+'" max="'+today()+'">'):'')+'</div>';
 }
 function table(rows,unit){
  return '<div class="dm-cr-table"><table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+esc(format(x.value,unit))+'</td></tr>').join('')+'</tbody></table></div>';
 }
 function stockTable(rows){
  return '<div class="dm-cr-table"><table><thead><tr><th>Ingredient</th><th>Branch</th><th>On hand</th><th>Reorder level</th><th>Recipe requirement</th><th>Status</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+esc(x.branch)+'</td><td>'+esc(format(x.stock))+' '+esc(x.uom)+'</td><td>'+esc(format(x.threshold))+'</td><td>'+esc(format(x.required))+'</td><td class="'+(x.low?'dm-cr-error':'')+'">'+esc(x.reason||'In stock')+'</td></tr>').join('')+'</tbody></table></div>';
 }
 function bars(rows,unit){
  const max=Math.max(1,...rows.map(x=>Math.abs(x.value)));
  return '<div class="dm-cr-bars">'+rows.map(x=>'<div><div class="dm-cr-bar-label"><span>'+esc(x.label)+'</span><b>'+esc(format(x.value,unit))+'</b></div><div class="dm-cr-track"><i style="width:'+Math.min(100,Math.abs(x.value)/max*100)+'%;background:'+(x.value<0?'#bd6259':'#22805a')+'"></i></div></div>').join('')+'</div>';
 }
 function pie(rows,unit){
  if(rows.some(x=>x.value<0))return '<p class="dm-cr-note">Pie charts cannot represent negative values. Showing a bar chart instead.</p>'+bars(rows,unit);
  const total=rows.reduce((a,x)=>a+Number(x.value||0),0);
  if(total<=0)return table(rows,unit);
  let angle=0;
  const arcs=rows.filter(x=>x.value>0).map((x,i)=>{const a=angle;angle+=x.value/total*100;return palette[i%palette.length]+' '+a+'% '+angle+'%';});
  return '<div class="dm-cr-pie-wrap"><div class="dm-cr-pie" style="background:conic-gradient('+arcs.join(',')+')"><div><small>Total shown</small><b>'+esc(format(total,unit))+'</b></div></div><div class="dm-cr-legend">'+rows.filter(x=>x.value>0).map((x,i)=>'<div><i style="background:'+palette[i%palette.length]+'"></i><span>'+esc(x.label)+'</span><b>'+esc((x.value/total*100).toFixed(1))+'%</b><small>'+esc(format(x.value,unit))+'</small></div>').join('')+'</div></div>';
 }
 function line(rows,unit){
  const max=Math.max(1,...rows.map(x=>x.value)),min=Math.min(0,...rows.map(x=>x.value)),x=i=>44+i*480/Math.max(1,rows.length-1),y=n=>178-(n-min)*150/(max-min);
  const pts=rows.map((r,i)=>x(i).toFixed(2)+','+y(r.value).toFixed(2)).join(' ');
  const ticks=[0,1,2,3,4].map(i=>{const n=min+(max-min)*i/4;return '<line x1="44" y1="'+y(n)+'" x2="524" y2="'+y(n)+'" stroke="#dce7df"/><text x="40" y="'+(y(n)+3)+'" text-anchor="end" font-size="9">'+esc(Math.round(n).toLocaleString('en-PH'))+'</text>';}).join('');
  const dots=rows.length<=60?rows.map((r,i)=>'<circle cx="'+x(i)+'" cy="'+y(r.value)+'" r="2.5" fill="#095b3d"><title>'+esc(r.label+' · '+format(r.value,unit))+'</title></circle>').join(''):'';
  return '<svg class="dm-cr-line" viewBox="0 0 550 205" role="img" aria-label="Daily sales line chart">'+ticks+'<polyline points="'+pts+'" fill="none" stroke="#095b3d" stroke-width="2.5"/>'+dots+'<text x="44" y="198" font-size="10">'+esc(rows[0]?.label||'')+'</text><text x="524" y="198" text-anchor="end" font-size="10">'+esc(rows.at(-1)?.label||'')+'</text></svg><details><summary>View data table</summary>'+table(rows,unit)+'</details>';
 }
 function dataMarkup(w){
  const m=meta(w.metric),d=preview?.widgets?.[w.id];
  if(!d)return '<p class="dm-cr-placeholder">Preview to load current POS records.</p>';
  let body;
  if(d.unavailable)body='<p class="dm-cr-placeholder">Not available</p>';
  else if(m.kind==='money'||m.kind==='count')body='<div class="dm-cr-value">'+esc(format(d.value,d.unit))+'</div>';
  else if(!d.rows?.length)body='<p class="dm-cr-placeholder">No matching records.</p>';
  else if(m.kind==='stock')body=stockTable(d.rows);
  else if(w.view==='bar')body=bars(d.rows,d.unit);
  else if(w.view==='pie')body=pie(d.rows,d.unit);
  else if(w.view==='line')body=line(d.rows,d.unit);
  else body=table(d.rows,d.unit);
  return '<p class="dm-cr-scope">'+esc(d.branch)+' · '+esc(m.kind==='stock'||['stock-count','missing-recipes','pending-supplies'].includes(w.metric)?'Current snapshot':d.from+' to '+d.to)+'</p>'+body+(d.note?'<p class="dm-cr-note">'+esc(d.note)+'</p>':'');
 }
 function widget(w,i,r){
  const m=meta(w.metric);if(!m)return '';
  const key=esc(w.id);
  return '<article class="dm-cr-widget" data-cr-widget="'+key+'" style="--cr-span:'+w.width+'">'+
   '<header><div><small>'+esc(m.group)+'</small><h3>'+esc(m.name)+'</h3></div>'+
   (editing?'<div class="dm-cr-widget-actions"><button type="button" draggable="true" class="dm-cr-grip" data-drag="'+key+'" aria-label="Drag to reorder">⋮⋮</button><button type="button" data-act="up" data-id="'+key+'" aria-label="Move earlier" '+(i===0?'disabled':'')+'>↑</button><button type="button" data-act="down" data-id="'+key+'" aria-label="Move later" '+(i===r.widgets.length-1?'disabled':'')+'>↓</button><button type="button" class="dm-cr-remove" data-act="remove" data-id="'+key+'" aria-label="Remove widget">×</button></div>':'')+'</header>'+
   (editing?'<div class="dm-cr-widget-settings"><label><span>Display</span><select data-widget="'+key+'" data-field="view">'+chosenOptions(m.views.map(x=>[x,x[0].toUpperCase()+x.slice(1)]),w.view)+'</select></label><label><span>Width</span><select data-widget="'+key+'" data-field="width">'+chosenOptions([[1,'Small'],[2,'Medium'],[3,'Full width']],w.width)+'</select></label><label class="dm-cr-check"><input type="checkbox" data-widget="'+key+'" data-field="override" '+(w.filter?'checked':'')+'> Individual filters</label></div>'+(w.filter?filters(w.filter,w.id):''):'')+
   dataMarkup(w)+'</article>';
 }
 function render(){
  if(!allowed)return;
  if(!model){root.innerHTML='<div class="card"><h2>My Reports</h2><p id="dmCrStatus" role="status">'+esc(message||'Loading your account reports…')+'</p><button type="button" data-act="reload">Retry</button></div>';return;}
  const r=active();if(!r)return;
  const groups=[...new Set(model.catalog.map(m=>m.group))];
  const library=groups.map(group=>'<optgroup label="'+esc(group)+'">'+model.catalog.filter(m=>m.group===group).map(m=>'<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>').join('')+'</optgroup>').join('');
  root.innerHTML='<div class="card dm-cr-top"><div class="dm-cr-title"><div><p class="eyebrow">BUSINESS · CUSTOM REPORTS</p><h2>My Reports</h2><p>Build your own franchise reporting workspace.</p></div><div class="dm-cr-toolbar"><button type="button" data-act="new">New report</button><button type="button" data-act="duplicate">Duplicate</button><button type="button" data-act="default" '+(model.defaultId===r.id?'disabled':'')+'>Set default</button><button type="button" data-act="delete" class="dm-cr-remove" '+(model.reports.length<=1?'disabled':'')+'>Delete</button></div></div>'+
   '<div class="dm-cr-selectline"><label><span>Saved reports</span><select id="dmCrSelected">'+chosenOptions(model.reports.map(x=>[x.id,x.name+(x.id===model.defaultId?' · Default':'')]),selected)+'</select></label>'+
   (editing?'<label><span>Report name</span><input id="dmCrName" maxlength="80" value="'+esc(r.name)+'"></label>':'<h3>'+esc(r.name)+'</h3>')+'</div>'+
   filters(r.filter,'report')+
   '<div class="dm-cr-toolbar"><button type="button" class="primary" data-act="edit">'+(editing?'Done editing':'Edit layout')+'</button><button type="button" data-act="preview" class="primary">Refresh preview</button><button type="button" data-act="save" class="primary" '+(!dirty?'disabled':'')+'>Save reports</button><button type="button" data-act="undo" '+(!dirty?'disabled':'')+'>Undo unsaved changes</button><button type="button" data-act="print" '+(!preview?'disabled':'')+'>Print / Save PDF</button></div>'+
   '<p id="dmCrStatus" role="status" class="'+(error?'dm-cr-error':'')+'">'+esc(message||(dirty?'Unsaved changes':'Saved layouts are isolated to your franchise.'))+'</p></div>'+
   (editing?'<div class="card dm-cr-library"><div><b>Widget library</b><p>Choose a metric, adjust its size, and drag or use arrows to reorder.</p></div><div class="dm-cr-toolbar"><select id="dmCrLibrary" aria-label="Choose widget">'+library+'</select><button class="primary" type="button" data-act="add" '+(r.widgets.length>=24?'disabled':'')+'>+ Add widget</button></div></div>':'')+
   '<div class="dm-cr-grid">'+r.widgets.map((w,i)=>widget(w,i,r)).join('')+'</div>'+
   (!r.widgets.length?'<div class="card dm-cr-placeholder">No widgets yet. Edit layout and add metrics from the library.</div>':'');
  root.querySelectorAll('button,input,select').forEach(el=>{if(busy){el.dataset.crBusy='1';el.disabled=true;}});
 }
 async function load(){
  if(!allowed||busy)return;const session=epoch;busy=true;notice('Loading saved reports…');render();
  try{const d=await requestApi('/api/custom-reports');if(session!==epoch||!allowed)return;model=d;saved=clone(d);selected=d.defaultId;dirty=false;editing=false;preview=null;notice('Report layouts loaded.');}
  catch(e){if(session===epoch)notice(e.message||'Unable to load reports.',true);}
  finally{if(session===epoch){busy=false;render();}}
  if(session===epoch&&model&&allowed)await refresh();
 }
 async function refresh(){
  if(!allowed||busy||!active())return;const session=epoch,seq=++request;busy=true;preview=null;notice('Loading report data…');render();
  try{const d=await requestApi('/api/custom-reports/preview',{method:'POST',body:{report:active()}});if(session!==epoch||seq!==request||!allowed)return;preview=d;notice('Updated '+new Date(d.generatedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila'})+(dirty?' · Layout not saved':''));}
  catch(e){if(session===epoch&&seq===request)notice(e.message||'Unable to load report data.',true);}
  finally{if(session===epoch){busy=false;render();}}
 }
 async function save(){
  if(!allowed||!model||!dirty||busy)return;const session=epoch;busy=true;notice('Saving report layouts…');render();
  try{const d=await requestApi('/api/custom-reports',{method:'PUT',body:{revision:model.revision,defaultId:model.defaultId,reports:model.reports}});if(session!==epoch||!allowed)return;model=d;saved=clone(d);dirty=false;notice('Saved to your franchise account.');}
  catch(e){if(session===epoch){if(e.status===403||e.status===401||e.status===503)preview=null;notice(e.message||'Could not save report layouts.',true);}}
  finally{if(session===epoch){busy=false;render();}}
 }
 function printReport(){
  if(!preview||!active())return;
  const win=window.open('','_blank');if(!win){notice('Allow pop-ups to print or save the report.',true);return;}
  const r=active();
  win.document.open();
  win.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+esc(r.name)+'</title><style>body{font:13px system-ui;color:#173e2b;margin:28px}h1,h2,h3{margin:8px 0}article{border:1px solid #d6e1d8;border-radius:8px;padding:12px;margin-bottom:12px;break-inside:avoid}table{border-collapse:collapse;width:100%;font-size:11px}td,th{border-bottom:1px solid #ddd;padding:7px;text-align:left}.dm-cr-value{font-size:28px;font-weight:bold}.dm-cr-note,.dm-cr-scope{font-size:11px;color:#52695b}.dm-cr-track{height:8px;background:#ddd}.dm-cr-track i{display:block;height:8px}.dm-cr-bar-label{display:flex;justify-content:space-between}.dm-cr-pie{width:140px;height:140px;border-radius:50%;display:grid;place-items:center;print-color-adjust:exact}.dm-cr-pie>div{background:white;border-radius:50%;width:95px;height:95px;display:grid;align-content:center;text-align:center;font-size:11px}.dm-cr-legend>div{display:flex;gap:8px}.dm-cr-legend i{width:9px;height:9px;display:inline-block;print-color-adjust:exact}.dm-cr-line{width:100%;max-height:200px}.dm-cr-error{color:#a63131}svg{max-width:100%}@media print{body{margin:0}article{break-inside:auto}}</style></head><body><h1>Don Macchiatos POS</h1><h2>'+esc(r.name)+'</h2><p>Generated '+esc(new Date(preview.generatedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila'}))+'</p>'+r.widgets.map(w=>'<article><h3>'+esc(meta(w.metric)?.name)+'</h3>'+dataMarkup(w)+'</article>').join('')+'</body></html>');
  win.document.close();win.opener=null;win.focus();win.print();
 }
 root.addEventListener('input',e=>{
  if(!allowed||busy||!active())return;
  if(e.target.id==='dmCrName'){active().name=e.target.value;dirty=true;notice('Unsaved changes.');const save=root.querySelector('[data-act="save"]'),undo=root.querySelector('[data-act="undo"]');if(save)save.disabled=false;if(undo)undo.disabled=false;}
 });
 root.addEventListener('change',e=>{
  if(!allowed||busy||!active())return;
  const el=e.target,r=active();
  if(el.id==='dmCrSelected'){selected=el.value;preview=null;render();refresh();return;}
  if(el.id==='dmCrName')return;
  if(el.dataset.filterOwner){const f=el.dataset.filterOwner==='report'?r.filter:r.widgets.find(w=>w.id===el.dataset.filterOwner)?.filter;if(!f)return;f[el.dataset.field]=el.value;if(el.dataset.field==='period'&&f.period==='custom'){f.from=f.from||today();f.to=f.to||today();}changed();return;}
  if(el.dataset.widget){const w=r.widgets.find(x=>x.id===el.dataset.widget);if(!w)return;const field=el.dataset.field;if(field==='override')w.filter=el.checked?clone(r.filter):null;else w[field]=field==='width'?Number(el.value):el.value;changed();}
 });
 root.addEventListener('click',e=>{
  const b=e.target.closest('[data-act]');if(!b||!allowed||busy)return;
  const act=b.dataset.act,r=active();
  if(act==='reload'){load();return;}if(!r)return;
  if(act==='preview'){refresh();return;}if(act==='save'){save();return;}if(act==='print'){printReport();return;}
  if(act==='edit'){editing=!editing;render();return;}
  if(act==='undo'){if(saved&&window.confirm('Discard all unsaved report changes?')){model=clone(saved);selected=model.reports.some(x=>x.id===selected)?selected:model.defaultId;dirty=false;preview=null;notice('Restored last saved layouts.');render();refresh();}return;}
  if(act==='new'||act==='duplicate'){
   if(model.reports.length>=12){notice('Maximum of 12 saved reports per franchise.',true);return;}
   const copy=act==='duplicate'?clone(r):{name:'New report',filter:clone(r.filter),widgets:[]};copy.id=uid();if(act==='duplicate')copy.name=(copy.name.slice(0,70)+' copy');copy.widgets.forEach(w=>w.id=uid());model.reports.push(copy);selected=copy.id;editing=true;changed();return;
  }
  if(act==='default'){model.defaultId=r.id;changed();return;}
  if(act==='delete'){if(model.reports.length<=1||!window.confirm('Delete this report layout? POS records will not be affected.'))return;model.reports=model.reports.filter(x=>x.id!==r.id);if(model.defaultId===r.id)model.defaultId=model.reports[0].id;selected=model.defaultId;changed();return;}
  if(act==='add'){if(r.widgets.length>=24)return;const m=meta($('dmCrLibrary').value);if(!m)return;r.widgets.push({id:uid(),metric:m.id,view:m.views[0],width:['money','count'].includes(m.kind)?1:3,filter:null});changed();return;}
  const i=r.widgets.findIndex(w=>w.id===b.dataset.id);if(i<0)return;
  if(act==='remove')r.widgets.splice(i,1);
  else if(act==='up'&&i>0)[r.widgets[i-1],r.widgets[i]]=[r.widgets[i],r.widgets[i-1]];
  else if(act==='down'&&i<r.widgets.length-1)[r.widgets[i+1],r.widgets[i]]=[r.widgets[i],r.widgets[i+1]];
  else return;changed();
 });
 root.addEventListener('dragstart',e=>{const grip=e.target.closest('[data-drag]');if(!allowed||!editing||busy||!grip)return;dragId=grip.dataset.drag;e.dataTransfer?.setData('text/plain',dragId);if(e.dataTransfer)e.dataTransfer.effectAllowed='move';});
 root.addEventListener('dragover',e=>{if(dragId&&e.target.closest('[data-cr-widget]'))e.preventDefault();});
 root.addEventListener('drop',e=>{const target=e.target.closest('[data-cr-widget]'),r=active();if(!dragId||!target||!r||!allowed||busy)return;e.preventDefault();const i=r.widgets.findIndex(w=>w.id===dragId),j=r.widgets.findIndex(w=>w.id===target.dataset.crWidget);dragId='';if(i<0||j<0||i===j)return;const [w]=r.widgets.splice(i,1);r.widgets.splice(j,0,w);changed();});
 root.addEventListener('dragend',()=>{dragId='';});
 window.donmacCustomReports={clear,setAccess,open(){if(!allowed)return;if(!model)load();else{render();if(!preview&&!busy)refresh();}}};
})();
