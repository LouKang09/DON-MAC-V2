'use strict';
// Regression test for the actual report module with a deterministic database
// adapter and deliberately distinct tenant/branch identities.
async function run(source){
 let checked=0;
 const assert=(ok,message)=>{if(!ok)throw Error(message);checked++;};
 const rejected=async(fn,status)=>{let err;try{await fn();}catch(e){err=e;}assert(err?.status===status,'Expected rejection '+status+', got '+err?.message);};
 const settings=new Map(),calls=[];
 let payrollEnabled=true;
 const fail=(message,status=403)=>Object.assign(new Error(message),{status});
 const branchesByWs={9:[{id:21,name:'A branch',active:true},{id:22,name:'B branch',active:true},{id:23,name:'Inactive',active:false}],10:[{id:31,name:'Other franchise',active:true}]};
 const scope={fail,requireAdmin(c){if(!c.admin)throw fail('Owner only');},requirePaid(c){if(!c.subscriptionActive)throw fail('Inactive subscription');},async branches(db,c){return branchesByWs[c.workspaceId]||[];}};
 const deps={
  './franchise-live-scope':scope,
  './branch-catalog-read':{async stockSnapshot(db,ws,ids){assert(ids.every(x=>branchesByWs[ws].some(b=>b.id===x&&b.active)),'Stock scope');return ids.map((id,i)=>({name:'Oreo',branchId:id,stock:i?10:4.986,uom:'G',lowStockThreshold:0,recipeRequiredQty:6.667,alertReason:i?'':'Insufficient recipe stock',low:!i}));}},
  './dashboard-financial-metrics':{async liveIngredientCost(db,ws,ids){assert(ids.every(x=>branchesByWs[ws].some(b=>b.id===x&&b.active)),'Cost scope');return 120;}},
  './franchise-payroll-entitlement':{async entitlement(db,ws){return {enabled:payrollEnabled};}}
 };
 const env={};const m={exports:{}};new Function('require','module','process',source)(p=>{if(!deps[p])throw Error('Unexpected import '+p);return deps[p];},m,{env});
 const api=m.exports;
 const db={engine:'postgres',async query(sql,args){
  calls.push({sql,args});
  if(sql.startsWith('SELECT setting_value'))return {rows:settings.has(args[0])?[{setting_value:settings.get(args[0])}]:[]};
  if(sql.startsWith('INSERT INTO app_settings')){if(settings.has(args[0]))return {rows:[]};settings.set(args[0],args[1]);return {rows:[{setting_key:args[0]}]};}
  if(sql.startsWith('UPDATE app_settings')){if(settings.get(args[2])!==args[3])return {rows:[]};settings.set(args[2],args[0]);return {rows:[{setting_key:args[2]}]};}
  assert(args[0]===9||args[0]===10,'Workspace SQL param');
  assert(sql.includes('workspace_id=$1'),'SQL workspace predicate');
  assert(Math.max(...[...sql.matchAll(/\$(\d+)/g)].map(m=>Number(m[1])))<=args.length,'Bound SQL parameters');
  if(!sql.includes('franchise_payroll_slips'))assert(sql.includes('branch_id IN ('),'Branch SQL predicate');
  if(sql.includes('franchise_payroll_slips'))return {rows:[{user_id:1,employee_name:'Employee A',earnings:'[{"amount":500}]',deductions:'[{"amount":20}]'}]};
  if(sql.includes('franchise_attendance_shifts'))return {rows:[{complete:5,incomplete:1}]};
  if(sql.includes('franchise_shift_deposits'))return {rows:[{count:2,cents:25000}]};
  if(sql.includes('branch_supply_requests')||sql.includes('NOT EXISTS (SELECT 1 FROM branch_recipes'))return {rows:[{branch_id:21,value:2}]};
  if(sql.includes('branch_sale_cost_components'))return {rows:[{name:'Oreo',uom:'G',value:120}]};
  if(sql.includes('branch_live_expenses'))return {rows:[{name:'rent',value:50}]};
  if(sql.includes("AS gross,COALESCE(SUM(CASE WHEN s.status"))return {rows:[{gross:500,net:450,discount:50,orders:3,voided:1}]};
  if(sql.includes('cashier_user_id,s.cashier_name_snapshot'))return {rows:[{cashier_user_id:1,name:'Cashier A',branch_id:21,value:450,orders:3}]};
  if(sql.includes('AS day,COALESCE'))return {rows:[{day:'2026-01-01',value:450}]};
  if(sql.includes('SELECT s.branch_id'))return {rows:[{branch_id:21,value:450}]};
  if(sql.includes('AS name')||sql.includes('SELECT name,SUM'))return {rows:[{name:'Product A',value:100}]};
  throw Error('Unexpected SQL: '+sql);
 }};
 const ctx={workspaceId:9,admin:true,subscriptionActive:true,subscriptionPlan:'BUSINESS',subscriptionStatus:'PAID'};
 const trial={...ctx,subscriptionStatus:'TRIAL'};
 for(const c of [ctx,trial]){const result=await api.config(db,c);assert(result.reports.length===1&&result.catalog.length===32,'Default report and full library');}
 for(const c of [{...ctx,admin:false},{...ctx,subscriptionPlan:'PRO'},{...ctx,subscriptionActive:false},{...ctx,subscriptionStatus:'FREE'},{...ctx,subscriptionStatus:'UNPAID'},{...ctx,subscriptionStatus:'ON_HOLD'},{...ctx,subscriptionStatus:'TRIAL',subscriptionActive:false}]){
  const before=calls.length;
  await rejected(()=>api.config(db,c),403);await rejected(()=>api.data(db,c,{}),403);await rejected(()=>api.config(db,c,{}),403);assert(calls.length===before,'Rejected before reading database');
 }
 env.DONMAC_CUSTOM_REPORTS_DISABLED='1';await rejected(()=>api.config(db,ctx),503);delete env.DONMAC_CUSTOM_REPORTS_DISABLED;
 const original=await api.config(db,ctx),body=JSON.parse(JSON.stringify(original));body.reports[0].name='Owner A private report';
 const a=await api.config(db,ctx,body);assert(a.revision===1,'Save revision');
 const b=await api.config(db,{...ctx,workspaceId:10});assert(b.revision===0&&b.reports[0].name==='My Business Overview','Other tenant cannot see report');
 assert(settings.has('custom_reports_v1_9')&&!settings.has('custom_reports_v1_10'),'Separate settings keys');
 await rejected(()=>api.config(db,ctx,body),409);
 const valid={...a.reports[0],filter:{branch:'21',period:'custom',from:'2026-01-01',to:'2026-01-02'}};
 await rejected(()=>api.data(db,ctx,{report:{...valid,filter:{...valid.filter,branch:'31'}}}),403);
 await rejected(()=>api.data(db,ctx,{report:{...valid,filter:{...valid.filter,branch:'23'}}}),403);
 await rejected(()=>api.data(db,ctx,{report:{...valid,widgets:[{...valid.widgets[0],filter:{...valid.filter,branch:'31'}}]}}),403);
 await rejected(()=>api.data(db,ctx,{report:{...valid,widgets:[{...valid.widgets[0],metric:'arbitrary_sql'}]}}),400);
 await rejected(()=>api.data(db,ctx,{report:{...valid,widgets:[{...valid.widgets[0],view:'html'}]}}),400);
 await rejected(()=>api.data(db,ctx,{report:{...valid,widgets:[{...valid.widgets[0],id:'__proto__'}]}}),400);
 await rejected(()=>api.data(db,ctx,{report:{...valid,widgets:Array.from({length:25},(_,i)=>({...valid.widgets[0],id:'w'+i}))}}),400);
 await rejected(()=>api.data(db,ctx,{report:{...valid,filter:{...valid.filter,from:'2024-01-01'}}}),400);
 await rejected(()=>api.data(db,ctx,{report:{...valid,filter:{...valid.filter,from:'2026-02-31'}}}),400);
 const range=api.dateRange(valid.filter);
 assert(range.start==='2025-12-31T16:00:00.000Z'&&range.end==='2026-01-02T16:00:00.000Z','Manila reporting dates');
 const all=await api.metrics(db,9,[21,22],range,new Set(api.catalog.map(x=>x.id)),branchesByWs[9].filter(x=>x.active),true);
 for(const m of api.catalog)assert(all[m.id]&&(all[m.id].value!==undefined||Array.isArray(all[m.id].rows)||all[m.id].unavailable),'Real registry returns '+m.id);
 assert(all.net.value===450&&all.cost.value===120&&all.revenue.value===330&&all.balance.value===280,'Financial formulas');
 assert(all['stock-count'].value===1&&all.stock.rows.length===1,'Recipe aware alert');
 assert(all.deposits.value===250&&all['payroll-net'].value===480,'Deposit and payroll formulas');
 assert(all.trend.rows.length===2&&all.trend.rows[1].value===0,'Zero days retained');
 const one=await api.metrics(db,9,[21],range,new Set(['payroll-net']),[{id:21,name:'A branch'}],false);
 assert(one['payroll-net'].unavailable,'Never infer historical payroll branch');
 payrollEnabled=false;const locked=await api.metrics(db,9,[21,22],range,new Set(['payroll-net','completed-shifts']),branchesByWs[9].filter(x=>x.active),true);
 assert(locked['payroll-net'].unavailable&&locked['completed-shifts'].unavailable,'Payroll add-on gating');
 payrollEnabled=true;
 const preview=await api.data(db,ctx,{report:{...valid,widgets:[{id:'one',metric:'net',view:'card',width:1,filter:null},{id:'two',metric:'stock-count',view:'card',width:1,filter:{...valid.filter,branch:'22'}}]}});
 assert(preview.widgets.one.branch==='A branch'&&preview.widgets.two.branch==='B branch','Independent widget scope');
 return {checks:checked,widgetTypes:api.catalog.length,queries:calls.length};
}
module.exports=run;
if(typeof require!=='undefined'&&require.main===module){
 run(require('node:fs').readFileSync(require('node:path').join(__dirname,'../lib/franchise-custom-reports.js'),'utf8')).then(x=>console.log(x)).catch(e=>{console.error(e);process.exitCode=1;});
}
