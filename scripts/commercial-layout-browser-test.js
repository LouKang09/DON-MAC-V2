'use strict';
// Static layout test using actual repo HTML and styles, including loader styles.
// No real authentication, production API calls, or database changes.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const puppeteer=require('puppeteer-core');
const root=path.resolve(__dirname,'../public');
const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2'};
const loader=fs.readFileSync(path.join(root,'app.js'),'utf8');
const dynamicCss=[...loader.matchAll(/loadCss\('[^']+',\s*'([^']+)'\)/g)].map(x=>x[1]);
const server=http.createServer((req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 if(p.endsWith('.js')){const script=path.resolve(root,p.slice(1));if(!script.startsWith(root+path.sep)||!fs.existsSync(script)){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('');}
 const file=path.resolve(root,p==='/'?'index.html':p.slice(1));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
 res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
});
const sizes=[[320,480],[320,640],[360,760],[360,800],[390,844],[430,932],[699,900],[700,900],[768,1024],[1024,480],[1024,768],[1280,800],[1440,900],[1920,1080]];
// Compare identical CSS viewport geometry with and without native Android exit.
async function phase3Phone(page,width,height){
 const result=await page.evaluate(({width,height})=>{
  const $=id=>document.getElementById(id);
  const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
  const root=document.documentElement,app=$('app'),auth=$('authScreen');
  root.classList.add('dm-phone-layout','dm-cashier-role');
  document.body.classList.remove('legacy-authenticated');document.body.classList.add('auth-locked');
  app.classList.add('hidden');app.inert=true;app.setAttribute('aria-hidden','true');auth.classList.remove('hidden');
  const modes=[];
  for(const apk of [false,true]){
   root.classList.toggle('dm-cashier-apk',apk);root.classList.toggle('dm-native-exit-supported',apk);
   $('authSignupPrompt')?.classList.toggle('hidden',apk);
   const login={shell:rect(auth.querySelector('.auth-shell')),signIn:rect($('authSubmit')),exit:getComputedStyle(auth.querySelector('.dm-auth-exit')).display,hiddenApp:getComputedStyle(app).display};
   document.body.classList.add('legacy-authenticated');document.body.classList.remove('auth-locked');
   app.classList.remove('hidden');app.inert=false;app.removeAttribute('aria-hidden');auth.classList.add('hidden');
   document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.id==='view-pos'));
   document.querySelectorAll('.admin-only').forEach(el=>el.classList.add('hidden'));
   $('viewTitle').textContent='Welcome to Don Macchiatos POS';
   $('categoryTabs').innerHTML=['Coffee','Non Coffee','Food','Add-ons','Promos','Packages'].map(name=>'<button class="tab category-tile"><span class="category-symbol">☕</span><strong>'+name+'</strong></button>').join('');
   $('catalogGrid').innerHTML=Array.from({length:10},(_,i)=>'<button class="product-card" data-product="'+i+'"><div class="cat">Coffee</div><div class="product-art"><img src="/donmac-logo-hires.svg" alt=""></div><h4>'+(i===1?'Caramel Macchiato':'Product '+i)+'</h4><div class="price">₱99.00</div><span class="product-add-circle">+</span></button>').join('');
   const grid=$('catalogGrid'),cards=[...grid.children].map(rect),main=app.querySelector('main.main'),nav=$('mobileBottomNav');
   const artwork=[...grid.querySelectorAll('.product-card')].map(card=>({art:rect(card.querySelector('.product-art')),img:rect(card.querySelector('img')),cat:rect(card.querySelector('.cat')),name:rect(card.querySelector('h4')),clip:getComputedStyle(card.querySelector('.product-art')).overflow,fit:getComputedStyle(card.querySelector('img')).objectFit}));
   const noArrows=!document.querySelector('.dm-menu-pagination,#dmMenuPrev,#dmMenuNext');

   grid.scrollLeft=0;const before=grid.scrollLeft;grid.scrollLeft=grid.scrollWidth-grid.clientWidth;const after=grid.scrollLeft;grid.scrollLeft=0;
   const search=$('searchBox'),pill=search.closest('.catalog-search-wrap');const plainPill=rect(pill);search.focus();const focusedPill=rect(pill),focusStyle=getComputedStyle(search),outerFocus=getComputedStyle(pill).boxShadow;const focus={plainPill,focusedPill,outline:focusStyle.outlineStyle,shadow:focusStyle.boxShadow,border:focusStyle.borderTopWidth,outerFocus};search.blur();
   main.scrollTop=0;const initialCheckout=rect($('dmOpenCheckout')),initialGrid=rect(grid),navBox=rect(nav);main.scrollTop=main.scrollHeight;const checkout=rect($('dmOpenCheckout'));main.scrollTop=0;
   const chat=$('chatFloatingLauncher');const chatStyle=getComputedStyle(chat);const chatLeft=innerWidth-parseFloat(chatStyle.right||'15')-52;
   const menuHidden=getComputedStyle($('dmOrderPanel')).display==='none',headerHidden=getComputedStyle(app.querySelector('.topbar')).display==='none';
   $('view-pos').classList.add('dm-checkout-open');
   const catalogHidden=getComputedStyle(grid).width==='auto'||grid.getBoundingClientRect().width===0;
   main.scrollTop=main.scrollHeight;const pay=rect($('payButton'));const back=rect($('dmBackToMenu'));const panel=rect($('dmOrderPanel'));main.scrollTop=0;$('view-pos').classList.remove('dm-checkout-open');
   const pos={main:rect(main),grid:rect(grid),cards,scrollWidth:grid.scrollWidth,clientWidth:grid.clientWidth,scrolled:after>before,artwork,noArrows,pay,checkout,initialCheckout,initialGrid,chatLeft,focus,menuHidden,headerHidden,catalogHidden,back,panel,nav:navBox,title:rect($('viewTitle')),titleScroll:$('viewTitle').scrollHeight,titleClient:$('viewTitle').clientHeight};
   const dialog=$('transactionDialog');
   $('transactionDetailBody').innerHTML='<details open class="transaction-section transaction-details"><summary>Inventory Impact</summary><div class="table-wrap"><table><tbody><tr>'+Array.from({length:9},(_,i)=>'<td>Movement column '+i+'</td>').join('')+'</tr></tbody></table></div></details>';
   dialog.showModal();const wrapper=dialog.querySelector('.table-wrap');
   wrapper.scrollLeft=100;
   const detail={box:rect(dialog),wrapper:rect(wrapper),scrollWidth:wrapper.scrollWidth,clientWidth:wrapper.clientWidth,scrolled:wrapper.scrollLeft>0};
   dialog.close();
   modes.push({apk,login,pos,detail});
   document.body.classList.remove('legacy-authenticated');document.body.classList.add('auth-locked');app.classList.add('hidden');app.inert=true;app.setAttribute('aria-hidden','true');auth.classList.remove('hidden');
  }
  root.classList.remove('dm-cashier-apk','dm-native-exit-supported');
  return {width:innerWidth,height:innerHeight,modes};
 },{width,height});
 console.log('PHASE3 PHONE',width,height,JSON.stringify(result));
 for(const m of result.modes){
  assert.equal(m.login.hiddenApp,'none','Login must never reveal POS');
  assert(m.login.shell.w>0&&m.login.shell.right<=width+2,'Login fits phone');
  assert(m.login.signIn.w>0&&m.login.signIn.right<=width+2,'Sign in fits phone');
  assert.equal(m.login.exit==='none',!m.apk,'Only native supported APK gets exit');
  assert(m.pos.grid.right<=width+2,'Catalog fits phone');
  assert(m.pos.scrolled&&m.pos.scrollWidth>m.pos.clientWidth,'Product catalog can scroll horizontally');
  assert(m.pos.noArrows,'Pagination controls removed from DOM');
  for(const a of m.pos.artwork){
   assert(a.img.h>0&&a.img.bottom<=a.cat.y+1&&a.img.bottom<=a.name.y+1,'Image must stay above category and name');
   assert(a.img.right<=a.art.right+1&&a.img.x>=a.art.x-1,'Artwork contained inside tile');
   assert.equal(a.clip,'hidden','Clip artwork only, not labels');
   assert.equal(a.fit,'contain','Keep full image aspect ratio');
   assert(a.img.x+a.img.w/2>=a.art.x+a.art.w/2-1,'Artwork aligned toward right');
  }
  const rows=[...new Set(m.pos.cards.map(c=>Math.round(c.y)))];
  assert.equal(rows.length,3,'Catalog uses three rows');
  assert(m.pos.cards[8].right<=m.pos.grid.right+2,'Nine products fit in the first three columns');
  assert(m.pos.cards[9].right>m.pos.grid.right,'Additional columns scroll beyond first nine');
  assert(m.pos.headerHidden&&m.pos.menuHidden,'Menu hides topbar and order form');
  assert(m.pos.catalogHidden&&m.pos.panel.w>0&&m.pos.back.w>0,'Checkout is a separate full-width screen');
  assert(m.pos.checkout.w>0&&m.pos.checkout.bottom<=m.pos.nav.y+2,'Checkout button reachable above nav');
  assert(Math.abs(m.pos.checkout.x+m.pos.checkout.w/2-width/2)<=3,'Checkout horizontally centered');
  assert(m.pos.checkout.right<=width-67+1,'Checkout does not overlap the 52px right-side chat bubble');
  assert.equal(m.pos.focus.outline,'none','Search input must not draw a second focus ring');
  assert.equal(m.pos.focus.shadow,'none','No inner focus shadow');
  assert.equal(m.pos.focus.border,'0px','No inner border');
  assert.equal(m.pos.focus.plainPill.w,m.pos.focus.focusedPill.w,'Focus keeps pill width');
  assert.equal(m.pos.focus.plainPill.h,m.pos.focus.focusedPill.h,'Focus keeps pill height');
  assert.notEqual(m.pos.focus.outerFocus,'none','Accessible focus ring stays on the outer pill');
  if(height>=760)assert(m.pos.initialCheckout.bottom<=m.pos.nav.y+2,'Full catalog and Checkout visible without scrolling on regular-height phones');
  assert(m.pos.pay.bottom<=m.pos.nav.y+2,'Pay button reachable above fixed nav');
  assert(m.detail.box.right<=width+2,'Detail dialog fits viewport');
  assert(m.detail.scrolled&&m.detail.scrollWidth>m.detail.clientWidth,'Inventory impact scrolls horizontally');
 }
 assert(Math.abs(result.modes[0].pos.grid.w-result.modes[1].pos.grid.w)<1,'Browser/APK catalog geometry identical at same CSS width');
 assert(Math.abs(result.modes[0].login.shell.w-result.modes[1].login.shell.w)<1,'Browser/APK login width identical');
}
// Run the real mobile navigation and hierarchy modules, rather than simulating
// their active classes. This checks attendance (no desktop button), More, and
// drawer reset using actual user clicks with local fixtures only.
async function phase4Navigation(page){
 await page.evaluate(()=>{
  const app=document.getElementById('app');app.classList.remove('hidden');app.inert=false;app.removeAttribute('aria-hidden');
  document.body.classList.add('legacy-authenticated');document.body.classList.remove('auth-locked');
  document.documentElement.classList.add('dm-phone-layout','dm-cashier-role','dm-cashier-apk');
  document.getElementById('authScreen').classList.add('hidden');
  window.donmacAuthenticatedRole='User';window.donmacCashierPermissions=['transactions.view','expenses.view','messages.view'];
  const setView=name=>{
   document.querySelectorAll('#app .view').forEach(el=>el.classList.toggle('active',el.id==='view-'+name));
   document.querySelectorAll('#mainNav .nav').forEach(el=>el.classList.toggle('active',el.dataset.view===name));
  };
  for(const el of document.querySelectorAll('#mobileBottomNav [data-view],#mobileMorePanel [data-view]')){
   const visible=['pos','attendance','transactions','expenses'].includes(el.dataset.view);
   el.classList.toggle('hidden',!visible);
   el.disabled=!visible;el.setAttribute('aria-hidden',String(!visible));
   el.addEventListener('click',()=>setView(el.dataset.view));
  }
  document.getElementById('mobileMoreButton').classList.remove('hidden');
  setView('pos');
 });
 for(const path of ['nav-hierarchy-v20261117.js','mobile-nav-v1529.js']){
  await page.evaluate(source=>{(0,eval)(source)},fs.readFileSync(require('node:path').join(root,path),'utf8'));
 }
 assert.equal(await page.$('#mobileMorePanel [data-mobile-chat-entry]'),null,'APK must not duplicate floating chat');
 const active=()=>page.evaluate(()=>[...document.querySelectorAll('#mobileBottomNav [aria-current="page"]')].map(x=>x.dataset.view));
 await page.click('#mobileBottomNav [data-view="attendance"]');
 await page.waitForFunction(()=>document.querySelector('#mobileBottomNav [data-view="attendance"][aria-current="page"]'));
 assert.deepEqual(await active(),['attendance'],'Attendance is the sole active primary tab');
 await page.click('#mobileMoreButton');
 const group='#mobileMorePanel [aria-controls="dmMobileTransactions"]';
 await page.click(group);
 await page.waitForSelector('#dmMobileTransactions [data-view="transactions"]',{visible:true});
 await page.click('#dmMobileTransactions [data-view="transactions"]');
 await page.waitForFunction(()=>document.getElementById('mobileMoreButton').classList.contains('active')&&document.getElementById('mobileMorePanel').classList.contains('hidden'));
 assert.deepEqual(await active(),[],'Drawer destinations must not falsely select POS');
 await page.click('#mobileMoreButton');
 assert.equal(await page.$eval('#dmMobileTransactions',el=>el.hidden),true,'Transactions group starts collapsed when reopened');
 await page.keyboard.press('Escape');
 assert.equal(await page.$eval('#mobileMoreButton',el=>el.getAttribute('aria-expanded')),'false');
 console.log('PASS Phase 4 mobile navigation: attendance, More, collapsed Transactions and Escape');
}
// Render the actual stylesheet on real markup. Values below are synthetic,
// not franchise data; capture screenshots for visual review in Actions.
async function visualV2(page,width,height){
 const data=await page.evaluate(()=>{
  const $=id=>document.getElementById(id),app=$('app'),auth=$('authScreen');
  const bg=e=>getComputedStyle(e).backgroundColor;
  const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};
  document.documentElement.classList.toggle('dm-phone-layout',innerWidth<700);
  document.documentElement.classList.toggle('dm-native-exit-supported',innerWidth<700);
  document.documentElement.classList.toggle('dm-cashier-apk',innerWidth<700);
  if(innerWidth<700){$('authTitle').textContent='Welcome back';$('authSignupPrompt').classList.add('hidden');}
  document.body.classList.remove('legacy-authenticated');document.body.classList.add('auth-locked');app.classList.add('hidden');app.setAttribute('aria-hidden','true');app.inert=true;auth.classList.remove('hidden');
  const login={form:bg($('authForm')),title:getComputedStyle($('authTitle')).color,submit:bg($('authSubmit')),exit:bg(auth.querySelector('.dm-auth-exit')),signIn:rect($('authSubmit'))};
  return login;
 });
 assert.equal(data.form,'rgb(9, 91, 61)','Brand green sign-in surface');
 assert.equal(data.title,'rgb(255, 255, 255)','Green sign-in title contrast');
 assert.equal(data.submit,data.form,'Sign-in matches the green Exit button surface');
 if(width<700)assert.equal(data.exit,'rgba(0, 0, 0, 0)','Native exit uses outlined pill');
 if(width===360||width===1440)await page.screenshot({path:'commercial-visual-review/login-'+width+'.png'});
 const dashboard=await page.evaluate(()=>{
  const $=id=>document.getElementById(id),app=$('app');
  document.body.classList.remove('auth-locked');document.body.classList.add('legacy-authenticated');app.classList.remove('hidden');app.removeAttribute('aria-hidden');app.inert=false;$('authScreen').classList.add('hidden');document.documentElement.classList.remove('dm-native-exit-supported','dm-cashier-apk','dm-cashier-role');
  document.querySelectorAll('.view').forEach(x=>x.classList.toggle('active',x.id==='view-dashboard'));
  $('viewTitle').textContent='Dashboard';
  $('dashboardSummary').innerHTML=['revenue','orders','today','month','expenses','deposited','discount','alerts'].map((key,i)=>'<button type="button" class="summary-card dm-kpi-button'+(i===0?' dash-financial-card':'')+'" data-dm-kpi="'+key+'"><div class="dash-card-main"><div class="dash-summary-label"><span class="dash-summary-icon">◉</span><span>'+['Total Revenue','Orders','Today Sales','Month Revenue','Store Expenses','Deposited Sales','Discount','Low Stock Alerts'][i]+'</span></div><strong>'+([1,7].includes(i)?'24':'₱12,450.00')+'</strong><small>Sample reporting period</small></div>'+(i===0?'<div class="dash-gross-net"><span>Gross <b>₱16,450.00</b></span><span>Net <b>₱12,450.00</b></span></div>':'')+'<span class="dm-kpi-arrow">›</span></button>').join('');
  const cards=[...$('dashboardSummary').children],rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,right:r.right}};
  return {header:getComputedStyle(document.querySelector('#app .topbar')).backgroundColor,revenue:getComputedStyle(cards[0]).backgroundColor,card:getComputedStyle(cards[1]).backgroundColor,layout:getComputedStyle(cards[0]).flexDirection,grid:rect($('dashboardSummary')),cards:cards.map(rect),nav:getComputedStyle($('mobileBottomNav')).backgroundColor};
 });
 assert.equal(dashboard.header,'rgb(9, 91, 61)','Brand green header');
 assert.equal(dashboard.revenue,'rgb(9, 91, 61)','V2 featured revenue card');
 assert.equal(dashboard.card,'rgb(255, 255, 255)','V2 secondary card');
 assert.equal(dashboard.layout,'column','V2 KPI has vertical hierarchy');
 assert(dashboard.cards.every(c=>c.right<=width+2),'Dashboard KPI cards fit viewport');
 if(width<700){
  assert.equal(dashboard.nav,'rgb(255, 255, 255)','V2 light mobile navigation');
  assert(dashboard.cards[0].w>dashboard.cards[1].w,'Featured mobile revenue occupies full width');
 }
 if(width===360||width===1440)await page.screenshot({path:'commercial-visual-review/dashboard-'+width+'.png'});
 console.log('PASS V2 visual hierarchy',width,height,JSON.stringify({login:data,dashboard}));
}
// Exercise the production presentation functions on the actual DOM.
async function approvedCheckoutFlow(page){
 const core=fs.readFileSync(path.join(root,'app-core.js'),'utf8');
 assert.match(core,/previousScroll=grid\.scrollLeft/,'Remember swipe position');
 assert.match(core,/grid\.scrollLeft=previousScroll/,'Restore swipe position after render');
 assert.doesNotMatch(core,/syncMenuPages|dmMenuPrev|dmMenuNext/,'No obsolete pagination handlers');
 const start=core.indexOf('  function updateMobileCartSummary(){'),end=core.indexOf('  // Order type is a checkout selection',start);
 assert(start>=0&&end>start);
 assert.match(core,/resetOrderState\(\{render:true\}\);setMobileCheckout\(false\);\$\('receiptDialog'\)\.showModal\(\)/,'Return to menu after successful sale');
 await page.evaluate(source=>{
   const $=id=>document.getElementById(id),app=$('app');app.classList.remove('hidden');app.inert=false;app.removeAttribute('aria-hidden');$('authScreen').classList.add('hidden');document.body.classList.add('legacy-authenticated');document.body.classList.remove('auth-locked');
   document.documentElement.classList.add('dm-phone-layout','dm-cashier-role');
   app.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id==='view-pos'));
   const state={cart:[{kind:'product',id:7,qty:2}],user:{role:'User'},checkoutBusy:false};
   const phoneViewport=matchMedia('(max-width:699px)'),mobileLayout=()=>phoneViewport.matches;
   $('posCustomerName').value='Test customer';$('seniorEnabled').checked=true;
   $('orderList').innerHTML='<div class="order-row"><div>Sample product</div><strong>₱98.00</strong></div>';
   window.fixtureCheckout=new Function('$','state','phoneViewport','mobileLayout',source+';return {updateMobileCartSummary,setMobileCheckout,state};')($,state,phoneViewport,mobileLayout);
   window.fixtureCheckout.updateMobileCartSummary();
 },core.slice(start,end));
 await page.click('#dmOpenCheckout');
 assert(await page.$eval('#view-pos',el=>el.classList.contains('dm-checkout-open')));
 assert.equal(await page.$eval('#dmCheckoutCount',el=>el.textContent),'2');
 assert.equal(await page.$eval('#posCustomerName',el=>el.value),'Test customer');
 await page.screenshot({path:'commercial-visual-review/checkout-360.png'});
 await page.click('#dmBackToMenu');
 assert.equal(await page.$eval('#view-pos',el=>el.classList.contains('dm-checkout-open')),false);
 assert.equal(await page.evaluate(()=>window.fixtureCheckout.state.cart[0].qty),2);
 assert.equal(await page.$eval('#seniorEnabled',el=>el.checked),true);
 await page.click('#dmOpenCheckout');
 await page.click('#dmAddItems');
 assert.equal(await page.$eval('#view-pos',el=>el.classList.contains('dm-checkout-open')),false);
 await page.click('#dmOpenCheckout');
 await page.evaluate(()=>{const f=window.fixtureCheckout;f.state.cart=[];f.updateMobileCartSummary();f.setMobileCheckout(false);});
 assert.equal(await page.$eval('#dmOpenCheckout',el=>el.disabled),true);
 assert.equal(await page.$eval('#view-pos',el=>el.classList.contains('dm-checkout-open')),false);
 console.log('PASS approved mobile checkout flow: cart preservation, back/add items, empty order guard, return to menu');
}
async function run(){
 const port=await new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port)));
 fs.mkdirSync('commercial-visual-review',{recursive:true});
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  for(const [width,height] of sizes){
   const page=await browser.newPage();await page.setViewport({width,height,deviceScaleFactor:width===360?3:1,isMobile:width<700,hasTouch:width<700});
   await page.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
   await page.evaluate(async urls=>{for(const url of [...new Set(urls)]){
    if([...document.styleSheets].some(s=>s.href&&new URL(s.href).pathname===new URL(url,location.origin).pathname))continue;
    await new Promise(resolve=>{const link=document.createElement('link');link.rel='stylesheet';link.href=url;link.onload=link.onerror=resolve;document.head.append(link);});
   }},dynamicCss);
   if(width===360||width===1440)await visualV2(page,width,height);
   if(width<700)await phase3Phone(page,width,height);
   if(width===360&&height===800){await phase4Navigation(page);await approvedCheckoutFlow(page);}
   if(width===360){await page.evaluate(()=>{const app=document.getElementById('app');app.classList.remove('hidden');app.inert=false;app.removeAttribute('aria-hidden');document.body.classList.add('legacy-authenticated');document.body.classList.remove('auth-locked');document.getElementById('authScreen').classList.add('hidden');document.querySelectorAll('.view').forEach(x=>x.classList.toggle('active',x.id==='view-pos'));document.documentElement.classList.add('dm-native-exit-supported','dm-cashier-role');document.getElementById('categoryTabs').innerHTML=['Coffee','Non Coffee','Food','Add-ons','Promos','Packages'].map((name,i)=>'<button type="button" class="tab category-tile'+(!i?' active':'')+'"><span class="category-symbol">'+['☕','🥛','🍰','＋','★','▦'][i]+'</span><strong>'+name+'</strong><small>Menu</small></button>').join('');document.getElementById('catalogGrid').innerHTML=['Iced Latte','Caramel Macchiato','Spanish Latte','Mocha','Cappuccino','Americano','Vanilla Latte','Black Forest','Don Darko','Matcha Latte'].map((name,i)=>'<button class="product-card"><div class="cat">Coffee</div><div class="product-art placeholder-art">☕</div><h4>'+name+'</h4><div class="price">₱'+(i%2?99:89)+'.00</div></button>').join('');document.querySelectorAll('#mobileBottomNav [data-view]').forEach(el=>{el.classList.toggle('hidden',false);el.setAttribute('aria-hidden','false');el.classList.toggle('active',el.dataset.view==='pos');});document.querySelector('#mobileMoreButton').classList.remove('active','hidden');document.getElementById('app').querySelector('main.main').scrollTop=0;});await page.screenshot({path:'commercial-visual-review/pos-360.png'});await page.evaluate(()=>document.documentElement.classList.remove('dm-native-exit-supported'));}
   for(const role of ['Admin','User']){
    const data=await page.evaluate(({role,width})=>{
     const $=id=>document.getElementById(id),app=$('app');document.body.classList.remove('auth-locked');document.body.classList.add('legacy-authenticated');
     app.classList.remove('hidden');app.inert=false;app.removeAttribute('aria-hidden');$('authScreen').classList.add('hidden');
     document.documentElement.classList.toggle('dm-cashier-role',role==='User');document.documentElement.classList.toggle('dm-phone-layout',width<700);
     document.querySelectorAll('.admin-only').forEach(el=>el.classList.toggle('hidden',role==='User'));
     document.querySelectorAll('.cashier-only').forEach(el=>el.classList.toggle('hidden',role==='Admin'));
     $('reportDateField').classList.toggle('hidden',role==='User');$('reportCashierSelect').classList.toggle('hidden',role==='User');
     document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.id==='view-reports'));
     $('reportProducts').innerHTML='<tr><td>CHOCOLATE BANANA MUFFIN EXTRA LONG PRODUCT NAME</td><td class="num">100</td><td class="num">₱123,456.78</td><td class="num">-₱100</td><td class="num">₱123,356.78</td>'+(role==='Admin'?'<td>₱5,000</td><td>₱100,000</td>':'')+'</tr>';
     const rect=sel=>{const el=document.querySelector(sel),r=el.getBoundingClientRect();return {x:r.x,right:r.right,width:r.width,display:getComputedStyle(el).display,scroll:el.scrollWidth,client:el.clientWidth,overflow:getComputedStyle(el).overflowX}};
     return {viewport:innerWidth,main:rect('#app > main.main'),filters:rect('.report-filter-fields'),cashier:rect('#reportCashierField'),date:rect('#reportDateField'),table:rect('#dmProductSummaryCard .table-wrap'),nav:rect('#mobileBottomNav'),audit:rect('#inventoryAuditSection'),canvas:getComputedStyle(document.querySelector('#app > main.main')).backgroundImage};
    },{role,width});
    console.log('LAYOUT',width,role,JSON.stringify(data));
    assert(data.main.width>0&&data.main.right<=data.viewport+2,'main fits '+width);
    assert(data.filters.right<=data.viewport+2,'report filters fit '+width);
    assert(data.table.right<=data.viewport+2,'report table container fits '+width);
    assert(['auto','scroll'].includes(data.table.overflow),'report table horizontal scroll');
    assert.equal(data.canvas,'none','neutral workspace');
    if(role==='User'){assert.equal(data.cashier.display,'none');assert.equal(data.date.display,'none');assert.equal(data.audit.display,'none');}
    if(width<700)assert.equal(data.nav.display,'flex');else assert.equal(data.nav.display,'none');
   }
   for(const [file,app,main] of [['supply-office.html','#officeApp','.office-main'],['platform-admin.html','#platformApp','.content']]){
    await page.goto('http://127.0.0.1:'+port+'/'+file,{waitUntil:'domcontentloaded'});
    const g=await page.evaluate(({app,main})=>{const el=document.querySelector(app);document.querySelector(app==='#officeApp'?'#officeLogin':'#platformLogin')?.classList.add('hidden');el.classList.remove('hidden');el.inert=false;const r=el.querySelector(main).getBoundingClientRect();return {viewport:innerWidth,width:r.width,right:r.right,canvas:getComputedStyle(el.querySelector(main)).backgroundImage};},{app,main});
    console.log('OFFICE',file,width,JSON.stringify(g));assert(g.width>0&&g.right<=g.viewport+2,'office main fits '+width);assert.equal(g.canvas,'none');
    if(width===1440||width===360){const palette=await page.evaluate(({app})=>{const el=document.querySelector(app);const header=el.querySelector('.office-top,.topbar');const login=document.querySelector(app==='#officeApp'?'#officeLogin':'#platformLogin');if(getComputedStyle(login).display!=='none')throw Error('Login obscures workspace fixture');return getComputedStyle(header).backgroundColor;},{app});assert.equal(palette,'rgb(9, 91, 61)','Brand green office/admin header');await page.screenshot({path:'commercial-visual-review/'+file.replace('.html','')+'-'+width+'.png'});}
   }
   await page.close();
  }
 }finally{await browser.close();await new Promise(r=>server.close(r));}
}
run().catch(e=>{console.error(e);server.close();process.exitCode=1});
