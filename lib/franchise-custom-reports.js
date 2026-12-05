'use strict';
// Separate, workspace-scoped report layouts. No changes to sales/stock/payroll data.
const scope=require('./franchise-live-scope');
const stock=require('./branch-catalog-read');
const financial=require('./dashboard-financial-metrics');
const payroll=require('./franchise-payroll-entitlement');
const KEY='custom_reports_v1_';
const MAX_REPORTS=12,MAX_WIDGETS=24,MAX_SCOPES=6;
const money=n=>Math.round(Number(n||0)*100)/100;
const num=n=>Number(n||0);
const catalog=[
 ['gross','Gross sales','Sales & revenue','money',['card']],
 ['net','Net sales','Sales & revenue','money',['card']],
 ['cost','Ingredient cost','Sales & revenue','money',['card']],
 ['revenue','Revenue after ingredient cost','Sales & revenue','money',['card']],
 ['expenses','Recorded operating expenses','Expenses','money',['card']],
 ['balance','Sales less ingredient cost and expenses','Expenses','money',['card']],
 ['orders','Completed orders','Sales & revenue','count',['card']],
 ['discount','Discounts','Sales & revenue','money',['card']],
 ['average','Average order value','Sales & revenue','money',['card']],
 ['voided','Voided / cancelled orders','Transactions','count',['card']],
 ['deposits','Recorded shift deposits','Transactions','money',['card']],
 ['missing-recipes','Active products without recipes','Operational alerts','series',['table','bar']],
 ['pending-supplies','Pending incoming supplies','Operational alerts','series',['table','bar']],
 ['completed-shifts','Completed attendance shifts','Employees','count',['card']],
 ['open-shifts','Incomplete attendance shifts','Operational alerts','count',['card']],
 ['payroll-gross','Saved payroll gross earnings','Payroll','money',['card']],
 ['payroll-net','Saved payroll net pay','Payroll','money',['card']],
 ['payroll-deductions','Saved payroll deductions','Payroll','money',['card']],
 ['payroll-employees','Saved payroll net pay by employee','Payroll','series',['table','bar']],
 ['stock-count','Ingredients needing attention','Inventory','count',['card']],
 ['stock','Low-stock ingredients','Inventory','stock',['table']],
 ['inventory','Current ingredient stock','Inventory','stock',['table']],
 ['ingredients','Ingredient costs by ingredient','Inventory','series',['table','bar','pie']],
 ['products','Top products by units sold','Products','series',['table','bar','pie']],
 ['category','Category sales','Products','series',['table','bar','pie']],
 ['promos','Promotion sales','Products','series',['table','bar','pie']],
 ['employees','Top cashiers by net sales','Employees','series',['table','bar','pie']],
 ['employee-orders','Cashier completed orders','Employees','series',['table','bar']],
 ['branches','Branch net sales','Branches','series',['table','bar','pie']],
 ['payments','Payment methods','Transactions','series',['table','bar','pie']],
 ['trend','Daily net sales','Sales & revenue','series',['line','bar','table']],
 ['expense-breakdown','Expense categories','Expenses','series',['table','bar','pie']]
].map(([id,name,group,kind,views])=>({id,name,group,kind,views}));
const byId=new Map(catalog.map(x=>[x.id,x]));
const moneyMetrics=new Set(['gross','net','cost','revenue','expenses','balance','discount','average','ingredients','category','promos','employees','branches','payments','trend','expense-breakdown','deposits','payroll-gross','payroll-net','payroll-deductions','payroll-employees']);
const fail=(m,status=400)=>scope.fail(m,status);
function authorize(ctx){
 scope.requireAdmin(ctx);scope.requirePaid(ctx);
 if(ctx.subscriptionPlan!=='BUSINESS'||!['PAID','TRIAL'].includes(ctx.subscriptionStatus))throw fail('Custom reports require an active Business subscription or Business trial.',403);
 if(process.env.DONMAC_CUSTOM_REPORTS_DISABLED==='1')throw fail('Custom reports are temporarily unavailable. Your saved reports are retained.',503);
}
function dateRange(f){
 if(!f||!['today','weekly','monthly','yearly','custom'].includes(f.period))throw fail('Invalid report period.');
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const add=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
 const valid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&add(d,0)===d;
 const from=f.period==='custom'?f.from:f.period==='yearly'?today.slice(0,4)+'-01-01':f.period==='monthly'?today.slice(0,7)+'-01':f.period==='weekly'?add(today,-6):today;
 const to=f.period==='custom'?f.to:today;
 if(!valid(from)||!valid(to)||from>to||to>today||(Date.parse(to)-Date.parse(from))/86400000>365)throw fail('Choose a valid date range of at most 366 days, ending today or earlier.');
 return {from,to,start:new Date(from+'T00:00:00+08:00').toISOString(),end:new Date(add(to,1)+'T00:00:00+08:00').toISOString()};
}
const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
function normalizeFilter(f,allowed){
 if(!f||typeof f!=='object')throw fail('Report filters are required.');
 const branch=f.branch==='all'?'all':String(f.branch);
 if(branch!=='all'&&!allowed.has(branch))throw fail('Select a branch belonging to your franchise.',403);
 dateRange(f);
 return {branch,period:f.period,from:f.period==='custom'?f.from:'',to:f.period==='custom'?f.to:''};
}
function normalizeReport(r,allowed){
 if(!r||!safeId(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>80||!Array.isArray(r.widgets)||r.widgets.length>MAX_WIDGETS)throw fail('Invalid report layout.');
 const filter=normalizeFilter(r.filter,allowed);
 const seen=new Set();
 const widgets=r.widgets.map(w=>{
  const m=byId.get(w?.metric);
  if(!m||!safeId(w.id)||seen.has(w.id)||!m.views.includes(w.view)||![1,2,3].includes(w.width))throw fail('Invalid report widget.');
  seen.add(w.id);
  return {id:w.id,metric:w.metric,view:w.view,width:w.width,filter:w.filter?normalizeFilter(w.filter,allowed):null};
 });
 if(new Set(widgets.map(w=>JSON.stringify(w.filter||filter))).size>MAX_SCOPES)throw fail('Use at most '+MAX_SCOPES+' different branch/date scopes in one report.');
 return {id:r.id,name:r.name.trim(),filter,widgets};
}
function initial(){
 return {revision:0,defaultId:'starter',reports:[{id:'starter',name:'My Business Overview',filter:{branch:'all',period:'monthly',from:'',to:''},widgets:['net','cost','revenue','stock','employees','branches'].map((metric,i)=>({id:'starter_'+i,metric,view:byId.get(metric).views[0],width:byId.get(metric).kind==='money'?1:3,filter:null}))}]};
}
async function config(db,ctx,body){
 authorize(ctx);
 const branches=(await scope.branches(db,ctx)).filter(b=>b.active).map(b=>({id:b.id,name:b.name}));
 const allowed=new Set(branches.map(b=>String(b.id)));
 const key=KEY+ctx.workspaceId;
 const row=(await db.query('SELECT setting_value FROM app_settings WHERE setting_key=$1',[key])).rows[0];
 let current=initial();
 if(row){try{current=JSON.parse(row.setting_value);}catch(_){throw fail('Saved report settings could not be read. Contact support.',409);}}
 if(body===undefined)return {...current,branches,catalog};
 if(!body||!Number.isInteger(body.revision)||body.revision!==current.revision)throw fail('Another administrator changed these reports. Reload before saving.',409);
 if(!Array.isArray(body.reports)||!body.reports.length||body.reports.length>MAX_REPORTS)throw fail('Save between 1 and '+MAX_REPORTS+' reports.');
 const reports=body.reports.map(r=>normalizeReport(r,allowed));
 if(new Set(reports.map(r=>r.id)).size!==reports.length||!reports.some(r=>r.id===body.defaultId))throw fail('Choose a valid default report.');
 const saved={revision:current.revision+1,defaultId:body.defaultId,reports};
 const value=JSON.stringify(saved),now=new Date().toISOString();
 const result=row?await db.query('UPDATE app_settings SET setting_value=$1,updated_at=$2 WHERE setting_key=$3 AND setting_value=$4 RETURNING setting_key',[value,now,key,row.setting_value]):
  await db.query('INSERT INTO app_settings(setting_key,setting_value,updated_at) VALUES($1,$2,$3) ON CONFLICT(setting_key) DO NOTHING RETURNING setting_key',[key,value,now]);
 if(result.rows.length!==1)throw fail('Another administrator changed these reports. Reload before saving.',409);
 return {...saved,branches,catalog};
}
async function data(db,ctx,body){
 authorize(ctx);
 const branches=(await scope.branches(db,ctx)).filter(b=>b.active).map(b=>({id:b.id,name:b.name}));
 const allowed=new Set(branches.map(b=>String(b.id))),report=normalizeReport(body?.report,allowed);
 const groups=new Map(),output=Object.create(null);
 for(const w of report.widgets){const f=w.filter||report.filter,k=JSON.stringify(f);if(!groups.has(k))groups.set(k,{filter:f,widgets:[]});groups.get(k).widgets.push(w);}
 // Execute scopes sequentially to limit connection pressure. Each scope uses
 // bounded, parameterized aggregates, not raw user queries.
 for(const {filter,widgets} of groups.values()){
  const ids=branches.filter(b=>filter.branch==='all'||String(b.id)===filter.branch).map(b=>b.id);
  if(!ids.length)throw fail('No active branches in the selected scope.',403);
  const range=dateRange(filter),values=await metrics(db,ctx.workspaceId,ids,range,new Set(widgets.map(w=>w.metric)),branches,filter.branch==='all');
  for(const w of widgets)output[w.id]={...values[w.metric],from:range.from,to:range.to,branch:filter.branch==='all'?'All active branches':branches.find(b=>String(b.id)===filter.branch).name};
 }
 return {widgets:output,generatedAt:new Date().toISOString()};
}
async function metrics(db,workspace,ids,range,wanted,branches,allBranches=false){
 const marks=ids.map((_,i)=>'$'+(i+2)).join(',');
 const args=[workspace,...ids,range.start,range.end],from='$'+(ids.length+2),to='$'+(ids.length+3);
 const where='s.workspace_id=$1 AND s.branch_id IN ('+marks+') AND s.sold_at >= '+from+' AND s.sold_at < '+to;
 const sold=where+" AND s.status='Sold'";
 const ewhere='e.workspace_id=$1 AND e.branch_id IN ('+marks+') AND e.incurred_at >= '+from+' AND e.incurred_at < '+to;
 const names=new Map(branches.map(b=>[String(b.id),b.name]));
 const out={},jobs=[];
 const has=(...keys)=>keys.some(k=>wanted.has(k));
 const card=(k,v)=>{if(wanted.has(k))out[k]={value:moneyMetrics.has(k)?money(v):num(v),unit:moneyMetrics.has(k)?'PHP':'count'};};
 const series=(k,rows,note)=>{if(wanted.has(k))out[k]={rows,unit:moneyMetrics.has(k)?'PHP':'count',note:note||''};};
 const query=(sql,fn)=>jobs.push(db.query(sql,args).then(r=>fn(r.rows)));
 let sales=null,expenseTotal=0,ingredientCost=0;
 if(has('gross','net','revenue','balance','orders','discount','average','voided')){
  query("SELECT COALESCE(SUM(CASE WHEN s.status='Sold' THEN s.gross ELSE 0 END),0) AS gross,COALESCE(SUM(CASE WHEN s.status='Sold' THEN s.actual ELSE 0 END),0) AS net,COALESCE(SUM(CASE WHEN s.status='Sold' THEN s.discount_amount ELSE 0 END),0) AS discount,SUM(CASE WHEN s.status='Sold' THEN 1 ELSE 0 END) AS orders,SUM(CASE WHEN s.status='Deleted' THEN 1 ELSE 0 END) AS voided FROM branch_live_sales s WHERE "+where,r=>{sales=r[0]||{};});
 }
 if(has('cost','revenue','balance'))jobs.push(financial.liveIngredientCost(db,workspace,ids,range.start,range.end).then(x=>{ingredientCost=x;}));
 if(has('expenses','balance','expense-breakdown'))query("SELECT LOWER(TRIM(e.category)) AS name,COALESCE(SUM(e.amount),0) AS value FROM branch_live_expenses e WHERE "+ewhere+" GROUP BY LOWER(TRIM(e.category)) ORDER BY value DESC",r=>{expenseTotal=r.reduce((a,x)=>a+num(x.value),0);series('expense-breakdown',r.map(x=>({label:x.name||'Other',value:money(x.value)})));});
 if(has('stock','stock-count','inventory'))jobs.push(stock.stockSnapshot(db,workspace,ids).then(r=>{
  const rows=r.map(x=>({label:x.name,branch:names.get(String(x.branchId))||'Branch',stock:x.stock,uom:x.uom,threshold:x.lowStockThreshold,required:x.recipeRequiredQty,reason:x.alertReason,low:x.low}));
  card('stock-count',rows.filter(x=>x.low).length);out.stock={rows:rows.filter(x=>x.low),note:'Current inventory snapshot; independent of report dates.'};out.inventory={rows,note:'Current inventory snapshot; independent of report dates.'};
 }));
 const items=' FROM branch_live_sale_items i JOIN branch_live_sales s ON s.id=i.sale_id AND s.workspace_id=i.workspace_id AND s.branch_id=i.branch_id ';
 const netExpr='SUM(CASE WHEN s.gross>0 THEN i.line_total*s.actual/s.gross ELSE 0 END)';
 if(has('products'))query('SELECT i.name_snapshot AS name,SUM(i.quantity) AS value'+items+"WHERE "+sold+" AND i.kind='product' GROUP BY i.name_snapshot ORDER BY value DESC LIMIT 25",r=>series('products',r.map(x=>({label:x.name,value:num(x.value)})),'Top 25 products by units sold.'));
 if(has('category'))query("SELECT CASE WHEN i.kind='product' THEN COALESCE(p.category,'Other') ELSE i.kind END AS name,"+netExpr+" AS value"+items+"LEFT JOIN branch_products p ON p.id=i.item_id AND p.workspace_id=i.workspace_id AND p.branch_id=i.branch_id AND i.kind='product' WHERE "+sold+" GROUP BY CASE WHEN i.kind='product' THEN COALESCE(p.category,'Other') ELSE i.kind END ORDER BY value DESC",r=>series('category',r.map(x=>({label:x.name,value:money(x.value)}))));
 if(has('promos'))query("SELECT name,SUM(value) AS value FROM (SELECT p.promo_name_snapshot AS name,SUM(p.actual) AS value FROM branch_live_sale_promos p JOIN branch_live_sales s ON s.id=p.sale_id AND s.workspace_id=p.workspace_id AND s.branch_id=p.branch_id WHERE "+sold+" GROUP BY p.promo_name_snapshot UNION ALL SELECT i.name_snapshot || ' (Office)' AS name,"+netExpr+" AS value"+items+"WHERE "+sold+" AND i.kind='officePromo' GROUP BY i.name_snapshot) x GROUP BY name ORDER BY value DESC LIMIT 25",r=>series('promos',r.map(x=>({label:x.name,value:money(x.value)})),'Recorded local promotion receipt totals and office promotion line sales; categories may overlap if a receipt contains both.'));
 if(has('deposits'))jobs.push(db.query('SELECT COUNT(*) AS count,COALESCE(SUM(d.amount_centavos),0) AS cents FROM franchise_shift_deposits d WHERE d.workspace_id=$1 AND d.branch_id IN ('+marks+') AND d.work_day >= '+from+' AND d.work_day <= '+to,[workspace,...ids,range.from,range.to]).then(r=>{const x=r.rows[0]||{};if(!num(x.count))out.deposits={unavailable:true,note:'No shift deposit has been recorded for this period.'};else{card('deposits',num(x.cents)/100);out.deposits.note='Staff-recorded shift deposits, not bank-verified amounts.';}}));
 if(has('missing-recipes'))jobs.push(db.query('SELECT p.branch_id,COUNT(*) AS value FROM branch_products p WHERE p.workspace_id=$1 AND p.branch_id IN ('+marks+') AND p.active=TRUE AND NOT EXISTS (SELECT 1 FROM branch_recipes r WHERE r.workspace_id=p.workspace_id AND r.branch_id=p.branch_id AND r.product_id=p.id) GROUP BY p.branch_id',[workspace,...ids]).then(r=>series('missing-recipes',r.rows.map(x=>({label:names.get(String(x.branch_id)),value:num(x.value)})),'Current catalog snapshot; date filter does not apply.')));
 if(has('pending-supplies'))jobs.push(db.query("SELECT r.destination_branch_id AS branch_id,COUNT(*) AS value FROM branch_supply_requests r WHERE r.workspace_id=$1 AND r.destination_branch_id IN ("+marks+") AND r.status IN ('PENDING','ACCEPTED') GROUP BY r.destination_branch_id",[workspace,...ids]).then(r=>series('pending-supplies',r.rows.map(x=>({label:names.get(String(x.branch_id)),value:num(x.value)})),'Current incoming supplier/transfer requests awaiting receipt; date filter does not apply.')));
 if(has('completed-shifts','open-shifts','payroll-gross','payroll-net','payroll-deductions','payroll-employees'))jobs.push((async()=>{
  const entitled=await payroll.entitlement(db,workspace),keys=['completed-shifts','open-shifts','payroll-gross','payroll-net','payroll-deductions','payroll-employees'];
  if(!entitled.enabled){for(const k of keys)if(wanted.has(k))out[k]={unavailable:true,note:'Payroll & Attendance must be active for this account.'};return;}
  if(has('completed-shifts','open-shifts')){
   const r=(await db.query("SELECT SUM(CASE WHEN state='out' AND clock_out IS NOT NULL THEN 1 ELSE 0 END) AS complete,SUM(CASE WHEN state<>'out' OR clock_out IS NULL THEN 1 ELSE 0 END) AS incomplete FROM franchise_attendance_shifts WHERE workspace_id=$1 AND branch_id IN ("+marks+") AND work_day >= "+from+" AND work_day <= "+to,[workspace,...ids,range.from,range.to])).rows[0]||{};
   card('completed-shifts',r.complete);card('open-shifts',r.incomplete);
  }
  if(has('payroll-gross','payroll-net','payroll-deductions','payroll-employees')){
   const keys=['payroll-gross','payroll-net','payroll-deductions','payroll-employees'];
   // Payslips do not store a historical branch ID; never infer one from a user's
   // current branch assignment or silently expand a branch-specific request.
   if(!allBranches){for(const k of keys)if(wanted.has(k))out[k]={unavailable:true,note:'Select All active branches for workspace-wide payroll: saved payslips do not have a historical branch field.'};return;}
   const r=await db.query('SELECT user_id,employee_name,earnings,deductions FROM franchise_payroll_slips WHERE workspace_id=$1 AND pay_date >= $2 AND pay_date <= $3 ORDER BY pay_date LIMIT 10001',[workspace,range.from,range.to]);
   if(r.rows.length>10000){for(const k of keys)if(wanted.has(k))out[k]={unavailable:true,note:'Too many saved payslips. Choose a shorter pay-date range.'};return;}
   let gross=0,deduct=0;const staff=new Map();
   for(const x of r.rows){const g=JSON.parse(x.earnings).reduce((a,v)=>a+num(v.amount),0),d=JSON.parse(x.deductions).reduce((a,v)=>a+num(v.amount),0);gross+=g;deduct+=d;const key=String(x.user_id),old=staff.get(key)||{label:x.employee_name,value:0};old.value+=g-d;staff.set(key,old);}
   card('payroll-gross',gross);card('payroll-net',gross-deduct);card('payroll-deductions',deduct);
   const note='Saved payslips by pay date, workspace-wide; not confirmation of salary payment.';
   for(const k of keys.slice(0,3))if(out[k])out[k].note=note;
   series('payroll-employees',[...staff.values()].map(x=>({...x,value:money(x.value)})).sort((a,b)=>b.value-a.value).slice(0,25),note);
  }
 })());

 if(has('employees','employee-orders'))query("SELECT s.cashier_user_id,s.cashier_name_snapshot AS name,s.branch_id,COALESCE(SUM(s.actual),0) AS value,COUNT(*) AS orders FROM branch_live_sales s WHERE "+sold+" AND (s.cashier_user_id IS NOT NULL OR COALESCE(s.cashier_name_snapshot,'')<>'') GROUP BY s.cashier_user_id,s.cashier_name_snapshot,s.branch_id",r=>{
  const staff=new Map();for(const x of r){const key=x.cashier_user_id?'id:'+x.cashier_user_id:'branch:'+x.branch_id+':'+x.name;const row=staff.get(key)||{label:x.name||'Cashier #'+x.cashier_user_id,value:0,orders:0};row.value+=num(x.value);row.orders+=num(x.orders);staff.set(key,row);}
  const rows=[...staff.values()];series('employees',rows.slice().sort((a,b)=>b.value-a.value).slice(0,25).map(x=>({label:x.label,value:money(x.value)})),'Ranked by completed net sales, not overall employee performance.');
  series('employee-orders',rows.slice().sort((a,b)=>b.orders-a.orders).slice(0,25).map(x=>({label:x.label,value:x.orders})));
 });
 if(has('branches'))query('SELECT s.branch_id,COALESCE(SUM(s.actual),0) AS value FROM branch_live_sales s WHERE '+sold+' GROUP BY s.branch_id ORDER BY value DESC',r=>{const found=new Map(r.map(x=>[String(x.branch_id),money(x.value)]));series('branches',ids.map(id=>({label:names.get(String(id)),value:found.get(String(id))||0})).sort((a,b)=>b.value-a.value));});
 if(has('payments'))query("SELECT COALESCE(s.payment_mode,'Other') AS name,COALESCE(SUM(s.actual),0) AS value FROM branch_live_sales s WHERE "+sold+" GROUP BY COALESCE(s.payment_mode,'Other') ORDER BY value DESC",r=>series('payments',r.map(x=>({label:x.name,value:money(x.value)}))));
 if(has('trend')){
  const day=db.engine==='postgres'?"to_char(CAST(s.sold_at AS TIMESTAMPTZ) AT TIME ZONE 'Asia/Manila','YYYY-MM-DD')":"substr(datetime(s.sold_at,'+8 hours'),1,10)";
  query('SELECT '+day+' AS day,COALESCE(SUM(s.actual),0) AS value FROM branch_live_sales s WHERE '+sold+' GROUP BY '+day+' ORDER BY day',r=>{const found=new Map(r.map(x=>[x.day,money(x.value)])),rows=[];for(let t=Date.parse(range.from);t<=Date.parse(range.to);t+=86400000){const day=new Date(t).toISOString().slice(0,10);rows.push({label:day,value:found.get(day)||0});}series('trend',rows);});
 }
 if(has('ingredients'))query('SELECT c.ingredient_name AS name,c.uom,COALESCE(SUM(c.total_cost),0) AS value FROM branch_sale_cost_components c JOIN branch_live_sales s ON s.id=c.sale_id AND s.workspace_id=c.workspace_id AND s.branch_id=c.branch_id WHERE '+sold+' GROUP BY c.ingredient_name,c.uom ORDER BY value DESC LIMIT 50',r=>series('ingredients',r.map(x=>({label:x.name+' ('+(x.uom||'')+')',value:money(x.value)})),'Top 50 recorded ingredient-cost components. Older receipts without ingredient snapshots are excluded from this breakdown; the total cost card may include their item-cost snapshots.'));
 await Promise.all(jobs);
 if(sales){card('gross',sales.gross);card('net',sales.net);card('orders',sales.orders);card('discount',sales.discount);card('average',num(sales.orders)?num(sales.net)/num(sales.orders):0);card('voided',sales.voided);card('revenue',num(sales.net)-ingredientCost);card('balance',num(sales.net)-ingredientCost-expenseTotal);}
 card('cost',ingredientCost);card('expenses',expenseTotal);
 if(out['stock-count'])out['stock-count'].note='Current inventory snapshot; independent of report dates.';
 return out;
}
module.exports={config,data,authorize,normalizeReport,dateRange,catalog,metrics};
