(() => {
  const $=id=>document.getElementById(id);
  const cashierApk=/\bDonMacCashierApp\/1\b/.test(navigator.userAgent);
  document.documentElement.classList.toggle('dm-cashier-apk',cashierApk);
  const phoneViewport=window.matchMedia('(max-width:699px)');
  const mobileLayout=()=>phoneViewport.matches;
  const tabletViewport=window.matchMedia('(min-width:700px) and (max-width:1440px)');
  const tabletTouch=window.matchMedia('(any-pointer:coarse)');
  // iPad desktop-site mode reports a Mac UA; touch capability is the fallback.
  // Never change the approved native Android cashier layout.
  function syncTabletPosLayout(){
    const enabled=!cashierApk&&tabletViewport.matches&&
      (tabletTouch.matches||navigator.maxTouchPoints>1)&&
      state.user?.role==='User'&&$('view-pos')?.classList.contains('active');
    $('app')?.classList.toggle('dm-tablet-pos',!!enabled);
  }
  function updateMobileLayout(){
    document.documentElement.classList.toggle('dm-phone-layout',mobileLayout());
    syncTabletPosLayout();
    const cashier=state.user?.role==='User';
    const profile=$('topbarProfileButton');
    if(profile){profile.title=cashier&&mobileLayout()?'My profile':'Open Account Settings';profile.setAttribute('aria-label',profile.title);}
    updateReportShortcut(document.querySelector('.view.active')?.id?.replace('view-',''));
  }
  function updateReportShortcut(view){
    const button=$('dashboardPrintReport');
    if(!button)return;
    const grants=state.user?.accessPermissions||[];
    const allowed=state.user?.role==='User'&&(grants.includes('dashboard.view')||grants.includes('reports.view'));
    button.classList.toggle('hidden',!allowed||(!mobileLayout()&&view!=='dashboard'));
  }

  const peso=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n||0));
  const esc=s=>String(s??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  const normalize=s=>String(s||'').trim().replace(/\s+/g,' ').toUpperCase();
  const manilaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const num=(n,d=6)=>Number(n||0).toLocaleString('en-PH',{maximumFractionDigits:d});
  const state={status:null,user:null,catalog:null,category:'Coffee',query:'',cart:[],promoId:null,quote:null,inventory:[],report:null,costing:null,dashboard:null,adminProducts:[],adminIngredients:[],adminPromos:[],adminPackages:[],recipeRows:[],compositionRows:[],pendingSaleRequestId:null,checkoutBusy:false,branches:[],userList:[],posBranchId:null,promoBranchId:null};
  // A user switch must invalidate ALL in-flight responses and stale UI state.
  // Never persist customer/owner sales in browser storage.
  const ACCOUNT_SESSION_KEY='donmac-pos-account-session-v2';
  let sessionGeneration=0;
  let catalogRequestGeneration=0;
  window.donmacSessionGeneration=()=>sessionGeneration;
  // All dashboard modules consume the same account-scoped subscription.
  window.donmacDashboardAccess=()=>({
    generation:sessionGeneration,
    role:state.user?.role||null,
    subscription:state.user&&state.subscription?{...state.subscription}:null
  });
  // Custom reports are available only for active Business accounts in the
  // isolated production schema. The server independently verifies access.
  function canCustomReports(){
    const sub=state.subscription;
    return !!(state.user?.liveMode&&state.user.role==='Admin'&&sub?.plan==='BUSINESS'&&
      ['PAID','TRIAL'].includes(sub.status)&&!(sub.status==='TRIAL'&&sub.renewAt&&Date.parse(sub.renewAt)<=Date.now()));
  }
  function syncCustomReports(){
    const allowed=canCustomReports();
    document.querySelectorAll('#app [data-view="custom-reports"]').forEach(el=>{
      el.classList.toggle('hidden',!allowed);el.disabled=!allowed;
      el.setAttribute('aria-hidden',String(!allowed));
    });
    window.donmacCustomReports?.setAccess(allowed);
    if(!allowed&&$('view-custom-reports')?.classList.contains('active'))switchView('dashboard');
  }
  function discardPreviousAccount(){
    sessionGeneration++;
    catalogRequestGeneration++;
    state.catalog=null;state.inventory=[];state.report=null;state.costing=null;state.dashboard=null;
    state.adminProducts=[];state.adminIngredients=[];state.adminPromos=[];state.adminPackages=[];state.promoBranchId=null;
    state.recipeRows=[];state.compositionRows=[];state.branches=[];state.userList=[];
    state.posBranchId=null;state.subscription=null;state.transferAvailable=null;$('view-dashboard')?.classList.remove('dm-free-dashboard');
    window.__donmacDashboardData=null;
    window.donmacCustomReports?.clear?.();
    window.donmacDashboardDrilldown?.clear?.();
    window.donmacBusinessStore?.clear?.();
    window.donmacFranchiseUnified=false;
    window.donmacScopedApi=null;
    for(const id of ['dashboardSummary','dashboardLowStock','categorySales','salesTrendChart',
      'dashboardRecentTransactions','financeTransactionsBody','financeExpensesBody','financeProductsSoldBody','reportTransactions',
      'usersList','inventoryList','logsList']){
      const el=$(id);if(el)el.replaceChildren();
    }
    for(const id of ['financeTransactionCount','financeTransactionTotal','financeProductsSoldQuantity','financeExpenseCount',
      'financeExpenseTotal']){const el=$(id);if(el)el.textContent='—';}
  }
  function signalAccountChange(){
    try{localStorage.setItem(ACCOUNT_SESSION_KEY,
      Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));}catch(_){}
  }
  function navigateWithCleanDocument(){
    // No bfcache or old JS closure/DOM/widget instances survive a real page navigation.
    location.replace('/');
  }
  window.addEventListener('storage',event=>{
    if(event.key!==ACCOUNT_SESSION_KEY)return;
    state.user=null;discardPreviousAccount();resetOrderState({render:false});
    showAuth(false);navigateWithCleanDocument();
  });
  window.addEventListener('pageshow',event=>{
    if(!event.persisted)return;
    state.user=null;discardPreviousAccount();resetOrderState({render:false});
    showAuth(false);navigateWithCleanDocument();
  });
  const categories=['Coffee','Non Coffee','Food','Add-ons','Promos','Packages'];
  let quoteTimer=null,quoteSeq=0,recipeLoadSeq=0;
  let closeTransferEditorIfOpen=()=>{};

  function safeCloseDialog(id){const d=$(id);if(d?.open){try{d.close();}catch(_){}}}
  async function withFormLock(form,work){
    if(!form||form.dataset.busy==='1')return;
    form.dataset.busy='1';
    form.setAttribute('aria-busy','true');
    const controls=[...form.querySelectorAll('button,input,select,textarea')];
    const prior=controls.map(c=>({c,disabled:c.disabled,text:c.matches('button[type="submit"]')?c.textContent:null}));
    controls.forEach(c=>{c.disabled=true;if(c.matches('button[type="submit"]')&&c.textContent)c.textContent='Please wait…';});
    try{return await work();}
    finally{delete form.dataset.busy;form.removeAttribute('aria-busy');prior.forEach(({c,disabled,text})=>{c.disabled=disabled;if(text!==null)c.textContent=text;});}
  }
  const busyActions=new Set();
  async function withActionLock(key,work){
    if(busyActions.has(key))return;
    busyActions.add(key);
    try{return await work();}
    finally{busyActions.delete(key);}
  }
  function resetOrderState({render=true,resetSearch=true}={}){
    quoteSeq++;
    state.cart=[];state.promoId=null;state.quote=null;state.pendingSaleRequestId=null;state.checkoutBusy=false;
    state.category='Coffee';
    if(resetSearch){state.query='';if($('searchBox'))$('searchBox').value='';}
    if($('seniorEnabled'))$('seniorEnabled').checked=false;
    if($('seniorFields'))$('seniorFields').classList.add('hidden');
    if($('seniorName'))$('seniorName').value='';
    if($('seniorId'))$('seniorId').value='';
    if($('paymentMode'))$('paymentMode').value='Cash';
    if($('cashTender'))$('cashTender').value='';
    if($('gcashReference'))$('gcashReference').value='';
    if($('posCustomerName'))$('posCustomerName').value='';
    if($('posTableLabel'))$('posTableLabel').value='';
    if($('posOrderType'))$('posOrderType').value='Dine In';
    document.querySelectorAll('[data-order-type]').forEach(b=>{
      const active=b.dataset.orderType==='Dine In';
      b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
    });
    if($('posTableWrap')){
      $('posTableWrap').hidden=false;$('posTableWrap').classList.remove('hidden');
      $('posTableWrap').removeAttribute('aria-hidden');
    }
    if($('changePreview'))$('changePreview').textContent='Change: '+peso(0);
    if($('modalDue'))$('modalDue').textContent=peso(0);
    if($('quoteMessage'))$('quoteMessage').textContent='';
    updateMobileCartSummary();
    if(render&&state.catalog)renderAll();
  }
  function enforceAddonLimits(){
    if(!state.catalog||!state.promoId)return;
    const c=cartCounts();
    state.cart=state.cart.filter(line=>{
      if(line.kind!=='addon')return true;
      const a=state.catalog.addOns.find(x=>x.id===line.id);if(!a)return false;
      const n=normalize(a.name),max=n==='FLAVORED FRIES'?c.food:n==='PREMIUM COFFEE'?c.coffee:line.qty;
      line.qty=Math.min(line.qty,Math.max(0,max));return line.qty>0;
    });
  }

  async function api(url,options={}){
    const requestedInSession=sessionGeneration;
    const obsolete=()=>Object.assign(new Error('Account session changed. Reload to continue.'),{status:409,code:'SESSION_CHANGED'});
    // The same Main POS interface serves established and new franchises.
    // New franchise operations are routed only to independently scoped live APIs.
    if(state.user?.liveMode && !/^\/api\/(?:auth\/|status(?:$|\?))/.test(String(url))){
      if(!window.donmacFranchiseCompat)throw new Error('Isolated POS adapter is unavailable. Refresh to retry.');
      const result=await window.donmacFranchiseCompat.request(url,options,state);
      if(sessionGeneration!==requestedInSession)throw obsolete();
      return result;
    }
    const controller=new AbortController();
    const timeoutMs=Number(options.timeoutMs||20000);
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    const opts={...options,signal:controller.signal,headers:{...(options.headers||{})}};
    delete opts.timeoutMs;
    if(options.body&&typeof options.body!=='string'){opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(options.body);}
    try{
      const r=await fetch(url,opts);let data={};
      try{data=await r.json();}catch(_){if(!r.ok)data={error:`Server returned ${r.status} without a readable response.`};}
      if(sessionGeneration!==requestedInSession)throw obsolete();
      if(r.status===401&&state.user){state.user=null;discardPreviousAccount();resetOrderState({render:false});showAuth(false);throw Object.assign(new Error('Your session expired. Please sign in again.'),{status:401});}
      if(!r.ok){
        const e=new Error(data.error||`Request failed (${r.status})`);
        e.status=r.status;e.details=data.details;e.code=data.code;
        if(['SUBSCRIPTION_INACTIVE','BRANCH_INACTIVE'].includes(data.code)&&state.user){
          state.user=null;discardPreviousAccount();resetOrderState({render:false});showAuth(false);
          $('authHint').textContent=e.message;
        }
        throw e;
      }
      return data;
    }catch(err){
      if(err?.name==='AbortError')throw Object.assign(new Error('The POS server did not respond in time. Please retry.'),{status:0});
      if(err instanceof TypeError)throw Object.assign(new Error('Cannot reach the POS server. Keep the START COFFEE POS window open and retry.'),{status:0});
      throw err;
    }finally{clearTimeout(timer);}
  }
  // Existing signed-in terminals detect Admin Control suspension on focus and periodic sync.
  window.donmacCheckAccountAccess=async()=>{
    if(!state.user)return false;
    try{
      const current=state.user,result=(await api('/api/auth/me')).user;
      if(!current||!result||Number(current.id)!==Number(result.id)||
        !!current.liveMode!==!!result.liveMode){
        state.user=null;discardPreviousAccount();resetOrderState({render:false});
        showAuth(false);navigateWithCleanDocument();return false;
      }
      return true;
    }catch(_){return false;}
  };
  window.addEventListener('focus',()=>{if(state.user)window.donmacCheckAccountAccess();});
  function toast(msg){if(window.donmacPrompt){void window.donmacPrompt.notify(String(msg));return;}const t=$('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toast._t);toast._t=setTimeout(()=>t.classList.remove('show'),3500);}
  function showAuth(setupRequired){
    window.donmacCustomReports?.clear?.();
    setMobileCheckout(false,{scroll:false});
    window.donmacPrompt?.reset();
    window.donmacGuides?.onLogout?.();
    window.donmacPayroll?.onLogout?.();
    document.body.classList.remove('legacy-authenticated');
    const legacyApp=$('app');legacyApp.inert=true;legacyApp.setAttribute('aria-hidden','true');
    window.donmacAuthenticatedRole=null;window.donmacPlanWidgets?.setRole?.(null);
    window.donmacAdvancedAnalytics?.setSubscription(null);
    $('view-dashboard')?.classList.remove('dm-free-dashboard');
    if($('dmFreeDashboardNotice'))$('dmFreeDashboardNotice').hidden=true;
    window.donmacChatUserId=null;window.donmacChat?.loggedIn(null);
    safeCloseDialog('paymentDialog');safeCloseDialog('receiptDialog');safeCloseDialog('transactionDialog');safeCloseDialog('dmCashierProfile');
    document.documentElement.classList.remove('dm-cashier-role');
    $('app').classList.remove('dm-tablet-pos');
    $('app').classList.add('hidden');$('authScreen').classList.remove('hidden');
    $('authTitle').textContent=setupRequired?'Create Owner Account':mobileLayout()?'Welcome back':'Welcome Back, Please login to your account';
    $('authHint').textContent=setupRequired?'Set up the first Owner account to access your POS.':'';
    const signInLabel=$('authSubmit').querySelector(':scope > span:not(.dm-ua-icon)');
    if(signInLabel)signInLabel.textContent=setupRequired?'Create Owner':'Sign In';
    else $('authSubmit').textContent=setupRequired?'Create Owner':'Sign In';
    $('authPassword').autocomplete=setupRequired?'new-password':'current-password';
    window.donmacLoginExperience?.show('login');
    $('authSignupPrompt')?.classList.toggle('hidden',cashierApk||!!setupRequired);
    $('authForgotPassword')?.classList.toggle('hidden',!!setupRequired);
    $('authHelpMessage')?.classList.add('hidden');
    window.donmacLoginExperience?.restore();
  }
  function applyTopbarPhoto(){
    const target=$('topbarAvatar');
    if(!target)return;
    const source=state.user?.photoData;
    if(typeof source==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(source)){
      target.innerHTML='<img src="'+esc(source)+'" alt="" loading="eager" decoding="async"/>';
      target.querySelector('img')?.addEventListener('error',()=>{
        target.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8.1" r="3.5"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6"/></svg>';
      },{once:true});
    }else{
      target.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8.1" r="3.5"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6"/></svg>';
    }
  }
  function showApp(){
    document.body.classList.add('legacy-authenticated');
    window.donmacFranchiseUnified=!!state.user?.liveMode;
    // UI enhancements use the same tenant-scoped request bridge as the Main POS.
    window.donmacScopedApi=(url,options={})=>api(url,options);
    const legacyApp=$('app');legacyApp.inert=false;legacyApp.removeAttribute('aria-hidden');
    window.donmacAuthenticatedRole=state.user.role;
    document.documentElement.classList.toggle('dm-cashier-role',state.user.role==='User');
    updateMobileLayout();
    window.donmacPlanWidgets?.setRole?.(state.user.role);
    window.donmacChatUserId=state.user.id;
    window.donmacChat?.loggedIn(state.user.id);
    $('authScreen').classList.add('hidden');
    $('app').classList.remove('hidden');
    document.querySelectorAll('.admin-only,.staff-hidden').forEach(x=>
      x.classList.toggle('hidden',state.user.role!=='Admin'));
    document.querySelectorAll('.cashier-only').forEach(x=>
      x.classList.toggle('hidden',state.user.role!=='User'));
    const userGrants=Array.isArray(state.user.accessPermissions)?state.user.accessPermissions:[];
    const isAdmin=state.user.role==='Admin';
    if(!isAdmin){
      // Do not leave a previous Owner's report/cost/audit HTML in a newly
      // signed-in cashier's document while the first staff report loads.
      state.report=null;state.costing=null;
      for(const id of ['reportProducts','reportTransactions','costingList',
        'movementBody','auditPageControls']){
        $(id)?.replaceChildren();
      }
      $('costingTotal').textContent='';
      $('auditPageInfo').textContent='';
      $('reportSummary').replaceChildren();
    }
    window.donmacCashierPermissions=isAdmin?[]:[...userGrants];
    $('reportCashierSelect')?.classList.toggle('hidden',!isAdmin);
    $('reportCashierField').classList.toggle('hidden',!isAdmin);
    $('reportCashierField').inert=!isAdmin;
    $('reportDateField').classList.toggle('hidden',!isAdmin);
    $('reportDate').disabled=!isAdmin;
    reportCashierUI.request++;reportCashierUI.selected.clear();reportCashierUI.choices=[];
    $('reportCashierSelect').open=false;renderReportCashierChoices();
    if(isAdmin)for(const option of $('reportPeriod').options){option.disabled=false;option.hidden=false;}
    if(!isAdmin){
      const maxDays=userGrants.includes('report.window.month')?30:userGrants.includes('report.window.week')?7:1;
      const options={daily:1,weekly:7,monthly:30};
      for(const option of $('reportPeriod')?.options||[]){option.disabled=!options[option.value]||options[option.value]>maxDays;option.hidden=option.disabled;}
      if($('reportPeriod')?.selectedOptions[0]?.disabled)$('reportPeriod').value='daily';
      if($('reportDate')){$('reportDate').value=manilaToday();$('reportDate').disabled=true;}
      if($('trendView')){
        for(const option of $('trendView').options)
          option.disabled=option.value==='10days'&&maxDays<10||option.value==='weekly'&&maxDays<7||option.value==='monthly'&&maxDays<30||option.value==='custom'&&maxDays===1;
        if($('trendView').selectedOptions[0]?.disabled)$('trendView').value='hourly';
        const today=manilaToday();
        const oldest=new Date(Date.parse(today+'T00:00:00Z')-(maxDays-1)*86400000).toISOString().slice(0,10);
        for(const id of ['trendFrom','trendTo']){
          const field=$(id);if(!field)continue;
          field.min=oldest;field.max=today;
          if(field.value<oldest)field.value=oldest;
          if(field.value>today)field.value=today;
        }
      }

    }
    // Inventory grants include daily replenishment and incoming stock processing.
    // Only owners establish opening stock; transfers require a Business plan
    // and another active branch, both validated independently on the server.
    const inventoryAllowed=isAdmin||userGrants.includes('inventory.view');
    for(const selector of ['#incomingSupplyPanel','.inv-operation-launch']){
      document.querySelectorAll('#view-inventory '+selector).forEach(element=>{
        element.classList.toggle('hidden',!inventoryAllowed);
      });
    }
    // Inventory operations are cashier-grantable, but the entire movement
    // audit container must only exist in the Owner/Admin visual experience.
    // Keep the HTML hidden attribute as well as the class to withstand CSS
    // display overrides and any grant-based role refresh.
    const inventoryAuditSection=$('inventoryAuditSection');
    if(inventoryAuditSection){
      inventoryAuditSection.hidden=!isAdmin;
      inventoryAuditSection.inert=!isAdmin;
      inventoryAuditSection.classList.toggle('hidden',!isAdmin);
      inventoryAuditSection.setAttribute('aria-hidden',String(!isAdmin));
    }
    if($('replenishEntryType')){
      const initial=$('replenishEntryType').querySelector('option[value="INITIAL_STOCK"]');
      if(initial){initial.disabled=!isAdmin;initial.hidden=!isAdmin;}
      if(!isAdmin&&$('replenishEntryType').value==='INITIAL_STOCK')
        $('replenishEntryType').value='DIRECT_REPLENISH';
    }
    // Hide every unapproved desktop, tablet and mobile sidebar item for cashiers.
    const cashierViews=new Set(['pos',
      ...(window.donmacAttendanceEligible===true?['attendance']:[]),
      ...(userGrants.includes('transactions.view')?['transactions']:[]),
      ...(userGrants.includes('expenses.view')?['expenses']:[]),
      ...(userGrants.includes('dashboard.view')?['dashboard']:[]),
      ...(userGrants.includes('inventory.view')?['inventory']:[]),
      ...(userGrants.includes('messages.view')?['chat']:[]),
      ...(userGrants.includes('reports.view')?['reports']:[])]);
    document.querySelectorAll('#app button[data-view]').forEach(button=>{
      // Reuse every existing Owner sidebar view in the SAME Main POS layout.
      // Requests from NEW workspaces remain isolated by the API adapter and server.
      const allowed=button.dataset.view==='custom-reports'?canCustomReports():isAdmin?button.dataset.view!=='pos'&&button.dataset.view!=='attendance':cashierViews.has(button.dataset.view);
      button.classList.toggle('hidden',!allowed);
      button.disabled=!allowed;
      button.setAttribute('aria-hidden',String(!allowed));
    });
    document.querySelectorAll('#mainNav .nav-section').forEach(section=>{
      const visible=[...section.querySelectorAll('button.nav[data-view]')].some(b=>!b.classList.contains('hidden'));
      section.classList.toggle('hidden',!visible);
    });
    const moreButtons=[...document.querySelectorAll('#mobileMorePanel [data-view]')];
    const moreAvailable=moreButtons.some(b=>!b.classList.contains('hidden'))||
      isAdmin||(!cashierApk&&userGrants.includes('messages.view'));
    $('mobileMoreButton')?.classList.toggle('hidden',!moreAvailable);
    if(!moreAvailable)$('mobileMorePanel')?.classList.add('hidden');
    document.querySelectorAll('.nav-finance .nav[data-access-key]').forEach(link=>{
      link.classList.toggle('hidden',!isAdmin&&!userGrants.includes(link.dataset.accessKey));
    });
    const hasFinanceAccess=isAdmin||userGrants.includes('transactions.view')||
       userGrants.includes('expenses.view');
    document.querySelector('.nav-finance')?.classList.toggle('hidden',!hasFinanceAccess);
    window.donmacFinanceAccess={viewTransactions:isAdmin||userGrants.includes('transactions.view'),
      viewExpenses:isAdmin||userGrants.includes('expenses.view'),
      manageExpenses:isAdmin||userGrants.includes('expenses.manage')};
    $('dbEngine').textContent=(state.status?.engine||'database').toUpperCase();
    $('appVersion').textContent=state.status?.version||'FINAL';
    $('topbarUsername').textContent=state.user.username;
    applyTopbarPhoto();
    $('topbarRole').textContent=state.user.role==='Admin'
      ?(state.user.isOwner?'Owner/Admin':'Co-Owner/Admin'):'Cashier';
    // Replay the subscription after the authenticated role and app are visible.
    renderDevSubscription();
    window.donmacPayroll?.onLogin?.(state.user);
    window.donmacGuides?.onLogin?.({
      id:state.user.id, username:state.user.username, role:state.user.role,
      deferWelcome:!!state.subscription?.trialSelectionRequired||readActivationTour(),
      workspaceId:state.user.workplaceId||state.user.workplace_id||state.user.tenantId||state.user.ownerId||'legacy'
    });
  }

  function planDisplayDate(iso){
    if(!iso || Number.isNaN(new Date(iso).getTime()))return '—';
    return new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',
      year:'numeric',month:'short',day:'numeric'}).format(new Date(iso));
  }
  function subscriptionBadge(status){
    const options={
      PAID:['paid','Paid','<path d="M4 20v-4m5 4V12m5 8V8m5 12V4"/>'],
      ON_HOLD:['hold','On-hold','<path d="M12 4 22 21H2L12 4Z"/><path d="M12 10v5m0 3h.01"/>'],
      UNPAID:['unpaid','Unpaid','<circle cx="12" cy="12" r="10"/><path d="M12 7v6m0 4h.01"/>']
    };
    const [key,label,path]=options[status]||options.UNPAID;
    return '<span class="sub-status sub-status-'+key+'"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">'+path+'</svg>'+label+'</span>';
  }
  let subscriptionHistoryPage=1;
  const SUBSCRIPTION_ROWS_PER_PAGE=10;
  function renderAccountBranchPricing(sub){
    const q=sub?.branchPricing;
    if(!q)return;
    $('accountBranchPricing').textContent=(q.plan==='PRO'?'Pro':'Business')+
      ' · 1 branch included + '+q.extraBranches+' additional active '+
      (q.extraBranches===1?'branch':'branches')+' at ₱'+q.extraBranchRate.toLocaleString('en-PH')+
      ' each. Next renewal: ₱'+Number(q.nextRenewalAmount).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})+'.';
    const downgrade=$('accountPlanSelect').value==='PRO'&&(q.branches||[]).filter(b=>b.active).length>3;
    $('accountDowngradeBranches').classList.toggle('hidden',!downgrade);
    if(!downgrade)return;
    const prior=sub.pendingPlan?.keepBranchIds||[];
    const kept=prior.length===3?prior:q.branches.filter(b=>b.active).slice(0,3).map(b=>b.id);
    $('accountDowngradeBranchChoices').innerHTML=q.branches.filter(b=>b.active).map(b=>
      '<label><input type="checkbox" value="'+b.id+'" '+(kept.includes(b.id)?'checked':'')+' />'+esc(b.name)+'</label>').join('');
  }
  function renderDevSubscription(){
    const sub=state.subscription;syncCustomReports();if(!sub)return;
    const business=sub.plan==='BUSINESS',admin=state.user?.role==='Admin';
    const subscribed=['PRO','BUSINESS'].includes(sub.plan)&&['PAID','TRIAL'].includes(sub.status);
    const free=!subscribed&&(sub.plan==='FREE'||sub.plan==='TRIAL'||sub.trialSelectionRequired===true);
    const trial=sub.status==='TRIAL';
    if(free&&sub.trialSelectionRequired&&admin&&!trialDeferred){const modal=$('dmTrialDialog');if(modal&&!modal.open)modal.showModal();}
    $('view-dashboard').classList.toggle('dm-free-dashboard',free&&admin);
    if($('dmFreeDashboardNotice'))$('dmFreeDashboardNotice').hidden=!(free&&admin);
    const planLabel=free?'Choose Trial Plan':(business?'Business':'Pro')+(trial?' · Trial':' Plan User');
    $('accountPlanPill').textContent=planLabel;
    $('accountPlanPill').closest('.account-plan-top-control')?.setAttribute('aria-label','Account Type: '+planLabel);
    const awaiting=!!sub.trialSelectionRequired;
    const previousChoice=$('accountPlanSelect').value;
    $('accountPlanSelect').value=awaiting?(sub.pendingPlan?.plan||(['PRO','BUSINESS'].includes(previousChoice)?previousChoice:'PRO')):(sub.pendingPlan?.plan||sub.plan);
    $('saveAccountPlan').textContent=awaiting?'Start Trial':'Update Plan';
    $('dmDirectPay').classList.toggle('hidden',!awaiting||!admin);
    renderAccountBranchPricing(sub);
    // Owners can REQUEST a plan change on isolated accounts too; Admin Control
    // alone decides whether to approve it. Live mode is not a reason to lock this form.
    $('accountPlanSelect').disabled=!admin;
    $('saveAccountPlan').disabled=!admin;
    $('accountPlanName').textContent=free?'Choose Pro or Business trial':business?'Business':'Pro';
    $('accountStartedAt').textContent=planDisplayDate(sub.startedAt);
    $('accountRenewAt').textContent=planDisplayDate(sub.renewAt);
    $('accountRemaining').textContent=sub.daysRemaining==null?'—':String(sub.daysRemaining);
    const label=({TRIAL:'30-day trial',FREE:'Trial plan not selected',PAID:'Paid',ON_HOLD:'On Hold',UNPAID:'Unpaid',NOT_CONFIGURED:'Not configured'})[sub.status]||'Not configured';
    $('accountPaymentStatus').textContent='Payment status: '+label;
    $('accountPaymentStatus').dataset.status=sub.status;
    $('accountPlanMessage').textContent=sub.pendingPlan?
      'Requested '+(sub.pendingPlan.plan==='BUSINESS'?'Business':'Pro')+
      ' plan · awaiting Admin Control approval. Your current '+(business?'Business':'Pro')+
      ' subscription stays unchanged until approved.':
      'Choose a different plan and click Update Plan to send a request. Admin Control alone approves the new plan and verifies payment.';
    $('transferPlanGate').classList.toggle('hidden',business||!admin);
    $('transferUpgradeButton').classList.toggle('hidden',!admin);
    $('transferUpgradeInformation')?.classList.add('hidden');
    $('inventoryTransferTab').disabled=!business||state.transferAvailable===false;
    $('inventoryTransferTab').title=business?'Transfer Inventory':'Request an approved Business plan in Account Settings.';
    const card=$('inventoryTransferTab').closest('.inv-operation-card');
    card?.classList.toggle('plan-locked',!business);
    card?.classList.toggle('hidden',!admin&&(!business||state.transferAvailable===false));
    if(!business){
      closeTransferEditorIfOpen();$('transferForm').classList.add('hidden');
      $('inventoryTransferTab').classList.remove('active');
      $('inventoryTransferTab').setAttribute('aria-expanded','false');
      $('inventoryTransferTab').setAttribute('aria-pressed','false');card?.classList.remove('active');
    }
    $('advancedPlanSubtitle').textContent=business?
      'Business access is active for transfer and inventory history.':
      'Gain deeper insight into your inventory with Business.';
    $('advancedPlanNotice').textContent=business?
      'Business features and reporting are available below.':
      'Pro includes Replenish; Transfer and advanced access require Business.';
    $('advancedUpgradeButton').classList.toggle('hidden',business);
    window.donmacPlanWidgets?.setRole?.(state.user?.role);
    window.donmacPlanWidgets?.setSubscription(admin?sub:null);
    window.donmacAdvancedAnalytics?.setSubscription(admin?sub:null);
    window.donmacBusinessStore?.setSubscription?.(admin?sub:null,admin);
    const history=Array.isArray(sub.history)?sub.history:[],totalPages=Math.max(1,Math.ceil(history.length/SUBSCRIPTION_ROWS_PER_PAGE));
    subscriptionHistoryPage=Math.max(1,Math.min(totalPages,subscriptionHistoryPage));
    const start=(subscriptionHistoryPage-1)*SUBSCRIPTION_ROWS_PER_PAGE;
    $('subscriptionHistoryBody').innerHTML=history.slice(start,start+SUBSCRIPTION_ROWS_PER_PAGE).map(row=>{
      const remaining=row.renewDate?Math.max(0,Math.ceil((Date.parse(String(row.renewDate).slice(0,10)+'T00:00:00Z')-
       Date.parse(manilaToday()+'T00:00:00Z'))/86400000)):null;
      return '<tr><td>'+esc(planDisplayDate(row.date))+'</td><td><strong>'+
        esc(row.plan==='BUSINESS'?'Business':'Pro')+'</strong></td><td>'+
        esc(planDisplayDate(row.startDate))+'</td><td>'+esc(planDisplayDate(row.renewDate))+
        '</td><td class="plan-days-cell">'+(remaining==null?'—':num(remaining,0))+'</td><td>'+
        subscriptionBadge(row.status)+'</td><td class="plan-remark-cell"><span class="plan-remark-pill" data-kind="'+
        esc(String(row.remark||'Subscription record').toLowerCase().replace(/\s+/g,'-'))+'">'+
        esc(row.remark||'Subscription record')+'</span></td></tr>';
    }).join('')||'<tr><td colspan="7">No subscription changes recorded yet.</td></tr>';
    $('subscriptionHistoryPagination').innerHTML='<span>Showing '+(history.length?start+1:0)+'–'+
      Math.min(start+SUBSCRIPTION_ROWS_PER_PAGE,history.length)+' of '+history.length+
      ' records · Page '+subscriptionHistoryPage+' of '+totalPages+'</span>'+
      '<button type="button" data-plan-page="previous" '+(subscriptionHistoryPage===1?'disabled':'')+'>Previous</button>'+
      '<button type="button" data-plan-page="next" '+(subscriptionHistoryPage===totalPages?'disabled':'')+'>Next</button>';
  }
  const trialDialog=$('dmTrialDialog');
  let trialDeferred=false,trialBusy=false;
  let hoverTimer=0,hoverCandidate=null,hoverActive=null,lastMouse=null;
  const hoverClasses=['dm-trial-blank-hover','dm-trial-row-hover','dm-trial-button-hover'];
  const sameHover=(a,b)=>(a?.el||null)===(b?.el||null)&&(a?.cls||null)===(b?.cls||null);
  function applyTrialHover(next){
    trialDialog.querySelectorAll(hoverClasses.map(c=>'.'+c).join(',')).forEach(el=>el.classList.remove(...hoverClasses));
    hoverActive=next;
    if(next)next.el.classList.add(next.cls);
  }
  function clearTrialHover(){
    clearTimeout(hoverTimer);hoverTimer=0;hoverCandidate=null;lastMouse=null;applyTrialHover(null);
  }
  function classifyTrialHover(e){
    const target=document.elementFromPoint(e.clientX,e.clientY);
    if(!target||!trialDialog.contains(target))return null;
    const card=target.closest('.dm-trial-card'),row=target.closest('.dm-trial-card li'),button=target.closest('[data-trial-plan]');
    if(button&&!button.disabled)return {el:button,cls:hoverClasses[2]};
    if(row)return {el:row,cls:hoverClasses[1]};
    if(!card||target.closest('.dm-trial-tag'))return null;
    const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);
    let node;while((node=walker.nextNode())){
      if(!node.textContent.trim())continue;
      const range=document.createRange();range.selectNodeContents(node);
      if([...range.getClientRects()].some(r=>e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom))return null;
    }
    return {el:card,cls:hoverClasses[0]};
  }
  trialDialog?.addEventListener('mousemove',e=>{
    // Ignore geometry-driven boundary events at the same stationary pointer,
    // but never discard a genuine transition between card and button.
    const next=classifyTrialHover(e);
    const movement=lastMouse?Math.hypot(e.clientX-lastMouse.x,e.clientY-lastMouse.y):Infinity;
    if(movement<1)return;
    if(movement<6&&sameHover(next,hoverCandidate))return;
    lastMouse={x:e.clientX,y:e.clientY};
    if(sameHover(next,hoverCandidate)&&sameHover(next,hoverActive))return;
    if(sameHover(next,hoverCandidate)&&hoverTimer)return;
    hoverCandidate=next;clearTimeout(hoverTimer);hoverTimer=0;
    if(sameHover(next,hoverActive))return;
    // Release the previous mode immediately; then wait for a stable target.
    applyTrialHover(null);
    if(!next)return;
    hoverTimer=setTimeout(()=>{
      hoverTimer=0;
      if(hoverCandidate===next)applyTrialHover(next);
    },160);
  });
  trialDialog?.addEventListener('mouseleave',clearTrialHover);
  trialDialog?.addEventListener('close',clearTrialHover);
  function deferTrial(){if(trialBusy)return;trialDeferred=true;trialDialog.close();switchView('dashboard');window.donmacGuides?.onboarding?.({required:true});}
  $('dmTrialLater')?.addEventListener('click',deferTrial);
  trialDialog?.addEventListener('cancel',e=>{e.preventDefault();deferTrial();});
  function activationTourKey(){return 'donmac-activation-tour:'+String(state.user?.id||'');}
  function readActivationTour(){try{return sessionStorage.getItem(activationTourKey())==='1';}catch(_){return false;}}
  function queueActivationTour(){try{sessionStorage.setItem(activationTourKey(),'1');}catch(_){}}
  async function startSelectedTrial(plan){
    if(trialBusy)return;
    if(!['PRO','BUSINESS'].includes(plan)){toast('Choose Pro or Business first.');return;}
    trialBusy=true;
    const controls=[...trialDialog.querySelectorAll('button'),$('saveAccountPlan'),$('dmDirectPay')].filter(Boolean);
    controls.forEach(b=>b.disabled=true);$('dmTrialError').textContent='';
    try{
      const response=await fetch('/api/live/account/start-trial',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan})});
      const data=await response.json();if(!response.ok)throw Error(data.error||'Unable to start trial.');
      queueActivationTour();location.replace('/');
    }catch(err){if(trialDialog.open)$('dmTrialError').textContent=err.message;else toast(err.message);}
    finally{trialBusy=false;controls.forEach(b=>b.disabled=false);}
  }
  trialDialog?.addEventListener('click',e=>{
    const button=e.target.closest('[data-trial-plan]');if(button&&!button.disabled)startSelectedTrial(button.dataset.trialPlan);
  });
  $('dmDirectPay')?.addEventListener('click',()=>state.subscription?.trialSelectionRequired?startSelectedTrial($('accountPlanSelect').value):requestPlanUpdate($('accountPlanSelect').value));
  async function loadDevSubscription(){
    if(!state.user)return;
    try{
      state.subscription=await api('/api/account/subscription');renderDevSubscription();
      if(state.subscription?.plan==='BUSINESS'&&(state.user?.role==='Admin'||state.user?.accessPermissions?.includes('inventory.view'))){
        await loadTransferBranches().catch(()=>{});
      }
    }
    catch(error){$('inventoryTransferTab').disabled=true;const admin=state.user?.role==='Admin';$('transferPlanGate').classList.toggle('hidden',!admin);$('inventoryTransferTab').closest('.inv-operation-card')?.classList.toggle('hidden',!admin);if(admin)toast('Subscription: '+error.message);}
  }
  $('accountPlanSelect').addEventListener('change',()=>renderAccountBranchPricing(state.subscription));
  async function requestPlanUpdate(plan){
    if(state.user?.role!=='Admin')return;
    const visible=!$('accountDowngradeBranches').classList.contains('hidden');
    const selected=visible?[...$('accountDowngradeBranchChoices').querySelectorAll('input:checked')].map(x=>Number(x.value)):[];
    if(visible&&selected.length!==3){toast('Choose exactly 3 branches to keep active on Pro.');return;}
    return withActionLock('update-plan',async()=>{
      const button=$('saveAccountPlan');button.disabled=true;
      try{
        const result=await api('/api/account/subscription/update-plan',{method:'POST',body:{plan,keepBranchIds:selected}});
        state.subscription=result.subscription;subscriptionHistoryPage=1;renderDevSubscription();
        toast(result.message||'Plan update request sent to Admin Control.');
      }catch(error){renderDevSubscription();toast('Plan update failed: '+error.message);}
      finally{button.disabled=state.user?.role!=='Admin';}
    });
  }
  function openPlanUpgrade(){
    if(state.user?.role!=='Admin'){
      const message='Contact your Owner or Co-Owner to request an upgrade to the Business plan for Inventory Transfer.';
      const info=$('transferUpgradeInformation');
      if(info){info.textContent=message;info.classList.remove('hidden');}
      toast(message);
      return;
    }
    const info=$('transferUpgradeInformation');
    if(info)info.classList.add('hidden');
    switchView('account');
    $('accountPlanSelect').value='BUSINESS';
    $('accountPlanSelect').focus();
  }
  $('subscriptionHistoryPagination').addEventListener('click',event=>{
    const button=event.target.closest('button[data-plan-page]');
    if(!button||button.disabled)return;
    subscriptionHistoryPage+=button.dataset.planPage==='next'?1:-1;
    renderDevSubscription();
  });
  $('saveAccountPlan').addEventListener('click',()=>
    requestPlanUpdate($('accountPlanSelect').value));
  $('dmCashierProfileClose').addEventListener('click',()=>safeCloseDialog('dmCashierProfile'));
  $('topbarProfileButton').addEventListener('click',()=>{
    if(mobileLayout()&&state.user?.role==='User'){
      const u=state.user,plan=state.subscription?.plan||u.subscriptionPlan;
      $('dmCashierPlan').textContent=plan==='BUSINESS'?'Business Plan User':plan==='PRO'?'Pro Plan User':plan==='TRIAL'?'Trial account':'Plan not available';
      $('dmCashierName').textContent=u.fullName||u.username||'—';
      $('dmCashierUsername').textContent=u.username||'—';
      $('dmCashierJoined').textContent=u.joinedAt?planDisplayDate(u.joinedAt):'—';
      const avatar=$('dmCashierProfilePhoto');avatar.replaceChildren(...Array.from($('topbarAvatar').children).map(node=>node.cloneNode(true)));
      if(!$('dmCashierProfile').open)$('dmCashierProfile').showModal();return;
    }
    if(state.user?.role!=='Admin'){
      toast('Account Settings are available to the Owner and Co-Owners.');
      return;
    }
    switchView('account');
  });
  $('transferUpgradeButton').addEventListener('click',openPlanUpgrade);
  $('advancedUpgradeButton').addEventListener('click',openPlanUpgrade);
  async function boot(){
    state.status=await api('/api/status');
    if(state.status.setupRequired){resetOrderState({render:false});showAuth(true);return;}
    try{state.user=(await api('/api/auth/me')).user;if(state.user?.testMode){location.replace('/phase2-test.html');return;}}
    catch(err){if(err.status===401||err.status===403){state.user=null;resetOrderState({render:false});showAuth(false);if(err.status===403)$('authHint').textContent=err.message;return;}throw err;}
    // Keep the app hidden until this authenticated account's own data is ready.
    discardPreviousAccount();
    resetOrderState({render:false});
    await loadBranches();
    await Promise.all([loadDevSubscription(),loadCatalog()]);
    if(!state.user)return;
    showApp();
    switchView(state.user.role==='User'?'pos':'dashboard');
    if(state.user.role==='Admin'&&readActivationTour()&&!state.subscription?.trialSelectionRequired){
      try{sessionStorage.removeItem(activationTourKey());}catch(_){}
      window.donmacGuides?.onboarding?.({activated:true});
    }
  }
  $('authForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget;
    await withFormLock(form,async()=>{
      const username=$('authUsername').value.trim(),password=$('authPassword').value;
      try{
        if(state.status?.setupRequired){
          await api('/api/setup',{method:'POST',body:{username,password,active:true}});
          state.status=await api('/api/status');
        }
        const signedIn=(await api('/api/auth/login',{method:'POST',body:{username,password}})).user;
        // The old account's rendered sales, styles and finance module may still
        // be in memory. NEVER mount the newly signed-in user into that document.
        state.user=null;discardPreviousAccount();resetOrderState({render:false});showAuth(false);
        $('authPassword').value='';signalAccountChange();
        if(signedIn?.testMode){location.replace('/phase2-test.html');return;}
        navigateWithCleanDocument();
      }catch(err){
        if(err.status===403&&/Admin Control/i.test(err.message))$('authHint').textContent=err.message;
        toast(err.message);
      }
    });
  });
  let signOutInProgress=false;
  $('logoutButton').onclick=async()=>{
    if(signOutInProgress)return;
    signOutInProgress=true;
    const controls=[$('logoutButton'),$('mobileSignOutButton')].filter(Boolean);
    controls.forEach(node=>{node.disabled=true;node.setAttribute('aria-busy','true');});
    try{
      // Revoke the server session BEFORE clearing local app state: this
      // guarantees the request is not cancelled by a browser-state reset.
      await api('/api/auth/logout',{method:'POST',timeoutMs:15000});
    }catch(err){
      signOutInProgress=false;
      controls.forEach(node=>{node.disabled=false;node.removeAttribute('aria-busy');});
      toast('Unable to sign out: '+err.message);
      return;
    }
    state.user=null;
    // View cleanup is best effort. A broken optional dashboard/chat module
    // must never prevent a successful server-side logout and clean reload.
    try{discardPreviousAccount();}catch(error){console.warn('Account cleanup:',error);}
    try{resetOrderState({render:false});}catch(error){console.warn('Checkout cleanup:',error);}
    try{showAuth(false);}catch(error){console.warn('Sign-out display cleanup:',error);}
    signalAccountChange();
    navigateWithCleanDocument();
  };

  async function refreshPosDailyCount(){
    if(!state.user)return;
    const branchId=state.user.role==='Admin'?state.posBranchId:state.user.branchId;
    const branch=state.branches.find(b=>Number(b.id)===Number(branchId));
    // POS no longer displays branch selection; admins manage the branch from Dashboard.
    if(!branchId){$('posDailyCount').textContent='Today · no branch';return;}
    try{const data=await api('/api/pos/today-count?branchId='+encodeURIComponent(branchId));if(!state.user)return;$('posDailyCount').textContent='Today · '+num(data.count,0)+' orders';}
    catch(_){$('posDailyCount').textContent='Today · — orders';}
  }
  function updatePosDateTime(){
    const target=$('posDate');
    if(!target)return;
    target.textContent=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'long',month:'long',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date());
  }
  const viewLastAutoRefresh=Object.create(null);
  function shouldLoadOnNavigation(view,minimumGap){
    const now=Date.now();
    if(now-(viewLastAutoRefresh[view]||0)<minimumGap)return false;
    viewLastAutoRefresh[view]=now;return true;
  }
  function switchView(view){
    if(view==='custom-reports'&&!canCustomReports())view=state.user?.role==='User'?'pos':'dashboard';
    if(view==='pos'&&state.user?.role!=='User')view='dashboard';
    // Cashier timekeeping is a mobile-only paid payroll entitlement.
    if(view==='attendance'&&!(state.user?.role==='User'&&window.donmacAttendanceEligible===true&&
      window.matchMedia('(max-width:699px)').matches))
      view=state.user?.role==='User'?'pos':'dashboard';
    // Do not restrict an Owner's visible Main POS screens by franchise age.
    // Cashier navigation remains permission-gated below.
    if(state.user?.role==='User'){
      const grants=state.user.accessPermissions||[];
      const authorized=view==='pos'||
        (view==='attendance'&&window.donmacAttendanceEligible===true&&
         window.matchMedia('(max-width:699px)').matches)||
        (view==='transactions'&&grants.includes('transactions.view'))||
        (view==='expenses'&&grants.includes('expenses.view'))||
        (view==='dashboard'&&grants.includes('dashboard.view'))||
        (view==='inventory'&&grants.includes('inventory.view'))||
        (view==='chat'&&grants.includes('messages.view'))||
        (view==='reports'&&grants.includes('reports.view'));
      if(!authorized)view='pos';
    }
    if(view!=='pos'||!$('view-pos').classList.contains('active'))setMobileCheckout(false,{scroll:false});
    document.querySelectorAll('.view').forEach(x=>x.classList.toggle('active',x.id===`view-${view}`));document.querySelectorAll('.nav').forEach(x=>x.classList.toggle('active',x.dataset.view===view));
    syncTabletPosLayout();
    const titles={dashboard:['OPERATIONS','Dashboard'],pos:['','Welcome to Don Macchiatos POS'],inventory:['INVENTORY','Stock Management'],reports:['REPORTING','Sales Report'],catalog:['ADMINISTRATION','POS Catalog'],users:['ADMINISTRATION','Cashier Accounts'],supply:['FRANCHISE PROCUREMENT','Supply Chain'],advanced:['BUSINESS FEATURES','Advanced Analytics'],'custom-reports':['BUSINESS FEATURES','My Reports'],account:['SUBSCRIPTION','Account Settings'],logs:['AUDIT','System Logs'],chat:['TEAM','Messages'],transactions:['TRANSACTIONS','Transaction Ledger'],expenses:['TRANSACTIONS','Expenses Ledger'],attendance:['TIMEKEEPING','Time & Attendance'],payroll:['EMPLOYEE MANAGEMENT','Payroll & Attendance']};$('viewEyebrow').textContent=titles[view]?.[0]||'';$('viewTitle').textContent=titles[view]?.[1]||'';
    $('posDailyCount').classList.toggle('hidden',view!=='pos');
    updateReportShortcut(view);
    updatePosDateTime();
    // Desktop: Messages is a normal sidebar view. Mobile keeps its independent floating chat.
    window.donmacChat?.onViewChange(view);
    if(view==='pos'){refreshPosDailyCount();requestAnimationFrame(syncCategoryRowNeighbors);}
    window.donmacPlanWidgets?.onViewChange(view);
    window.donmacBusinessStore?.onViewChange?.(view);
    window.donmacPayroll?.onViewChange?.(view);
    if(view==='dashboard')loadDashboard();
    if(view==='custom-reports')window.donmacCustomReports?.open?.();
    if(view==='inventory'){
      if(shouldLoadOnNavigation('inventory',7000))loadInventory();
      loadDevSubscription();
    }
    if(view==='advanced'||view==='account'){
      renderDevSubscription();
      if(view==='advanced')window.donmacAdvancedAnalytics?.open();
      loadDevSubscription();
    }
    if(view==='reports'&&shouldLoadOnNavigation('reports',6000)){
      loadReportCashiers();loadReport();
    }if(view==='catalog')loadAdminAll();if(view==='users')loadUsers();if(view==='logs')loadLogs();if(view==='supply')window.donmacSupply?.open();if(view==='transactions'||view==='expenses')window.donmacFinance?.open(view);
  }
  // Let nested navigation and the payroll tab open the same canonical view.
  window.donmacNavigateView=view=>{
    if(!state.user)return;
    if(view==='payroll'&&state.user.role!=='Admin')return;
    switchView(view);
  };
  document.querySelectorAll('.nav').forEach(n=>n.onclick=()=>switchView(n.dataset.view));
  phoneViewport.addEventListener?.('change',updateMobileLayout);
  tabletViewport.addEventListener?.('change',syncTabletPosLayout);
  tabletTouch.addEventListener?.('change',syncTabletPosLayout);
  window.addEventListener('resize',syncTabletPosLayout,{passive:true});
  updateMobileLayout();
  $('dashboardPrintReport').addEventListener('click',()=>{
    if(state.user?.role!=='User'||!(state.user.accessPermissions||[]).some(p=>p==='dashboard.view'||p==='reports.view'))return;
    // Newly registered franchises use a paid, scoped PDF endpoint; established
    // shared accounts retain their existing daily-report print shortcut.
    const path=state.user?.liveMode?'/api/live/report/print':
      '/api/reports/sales/print?period=daily';
    if(cashierApk)location.href=path;else window.open(path,'_blank','noopener,noreferrer');
  });

  function reconcileCartWithCatalog(){
    if(!state.catalog)return false;
    let changed=false;
    const productIds=new Set(state.catalog.products.map(x=>x.id)),addonIds=new Set(state.catalog.addOns.map(x=>x.id)),packageIds=new Set(state.catalog.packages.filter(x=>x.sellable&&!x.contents?.some(c=>c.active===false)).map(x=>x.id)),
      campaignIds=new Set((state.catalog.officePromos||[]).filter(p=>p.eligible&&p.remaining>0&&Date.parse(p.endsAt)>Date.now()).map(x=>x.id)),
      promoIds=new Set(state.catalog.promos.map(x=>x.id));
    const before=state.cart.length;
    state.cart=state.cart.filter(x=>x.kind==='product'?productIds.has(x.id):x.kind==='addon'?addonIds.has(x.id):x.kind==='package'?packageIds.has(x.id):x.kind==='officePromo'?campaignIds.has(x.id):false);
    if(state.cart.length!==before)changed=true;
    if(state.promoId&&!promoIds.has(state.promoId)){state.promoId=null;const n=state.cart.length;state.cart=state.cart.filter(x=>x.kind!=='addon');if(state.cart.length!==n)changed=true;changed=true;}
    const snapshot=JSON.stringify(state.cart);enforceAddonLimits();if(JSON.stringify(state.cart)!==snapshot)changed=true;
    if(changed)state.pendingSaleRequestId=null;
    return changed;
  }
  async function loadCatalog(){
    const request=++catalogRequestGeneration,session=sessionGeneration;
    const expectedBranch=Number(state.posBranchId||state.user?.branchId||0);
    const path=state.user?.liveMode?'/api/catalog?branchId='+encodeURIComponent(expectedBranch):'/api/catalog';
    const catalog=await api(path);
    if(request!==catalogRequestGeneration||session!==sessionGeneration)return;
    if(state.user?.liveMode&&Number(catalog.branchId)!==expectedBranch)
      throw new Error('Catalog branch mismatch. Refresh before selling.');
    state.catalog=catalog;
    const changed=reconcileCartWithCatalog();
    renderTabs();renderPromo();renderCatalog();renderOrder();
    await refreshQuote();
    if(changed)toast('Order updated because a catalog item is no longer available.');
  }
  async function switchPosBranch(branch){
    const next=Number(branch);
    if(!state.user||!Number.isSafeInteger(next)||next<1||next===state.posBranchId)return;
    state.posBranchId=next;
    catalogRequestGeneration++;
    state.catalog=null;state.adminPromos=[];
    resetOrderState({render:false});
    $('catalogGrid')?.replaceChildren();
    $('promoBanner')?.classList.add('hidden');
    $('categoryTabs')?.replaceChildren();
    try{await loadCatalog();}
    catch(error){toast('Unable to load this branch\'s menu: '+error.message);}
  }
  window.refreshPosCatalogCategories=loadCatalog;

  // Lightweight SVG artwork; animation lives in CSS and never modifies cart state.
  // Each POS category has a visible illustration and a distinct hover-only motion.
  // Cart totals, inventory/availability checks and click handlers are unchanged.

  // Every category button is static artwork; category behavior stays unchanged.
  const categorySlugs={'Coffee':'coffee','Non Coffee':'noncoffee','Food':'food',
                       'Add-ons':'addons','Promos':'promos','Packages':'packages'};
  const builtinCategories=['Coffee','Non Coffee','Food','Add-ons','Promos','Packages'];
  function activePosCategories(){
    return (state.catalog?.categories||builtinCategories.map(name=>({name,builtin:true,active:true,productIds:[]}))).filter(c=>c.active);
  }
  function categoryArt(c){
    const slug=categorySlugs[c.name];
    if(typeof c.iconData==='string'&&/^data:image\/(png|webp);base64,[a-zA-Z0-9+/=]+$/.test(c.iconData))
      return '<span class="category-icon category-icon-custom"><img src="'+esc(c.iconData)+'" alt="" loading="lazy" /></span>';
    return '<span class="category-icon category-icon-'+(slug||'packages')+'"></span>';
  }
  // Only highlight the actual visual-row neighbors. Adjacent array indices
  // can cross a grid-row boundary (e.g. column 3 followed by column 1).
  // Checking rendered offsetTop also adapts to 2-column tablet layouts and zoom.
  let categoryRowObserver=null;
  let categoryRowResizeBound=false;
  function syncCategoryRowNeighbors(){
    const root=$('categoryTabs');
    if(!root)return;
    const tiles=Array.from(root.querySelectorAll('.category-tile'));
    const selectedIndex=tiles.findIndex(el=>el.classList.contains('active'));
    const selected=tiles[selectedIndex];
    tiles.forEach((tile,index)=>{
      const sameRow=!!selected && Math.abs(tile.offsetTop-selected.offsetTop)<=2;
      tile.classList.toggle('adjacent',sameRow&&Math.abs(index-selectedIndex)===1);
    });
  }
  function renderTabs(){
    const all=activePosCategories();
    if(!all.some(c=>c.name===state.category))state.category=all[0]?.name||'Coffee';
    const counts={Coffee:0,'Non Coffee':0,Food:0,'Add-ons':state.catalog?.addOns?.length||0,
      Promos:(state.catalog?.promos?.length||0)+(state.catalog?.officePromos||[]).filter(p=>p.active&&p.status!=='ENDED'&&Date.parse(p.endsAt)>Date.now()).length,Packages:state.catalog?.packages?.length||0};
    for(const p of state.catalog?.products||[])if(Object.hasOwn(counts,p.category))counts[p.category]++;
    for(const c of all)if(!c.builtin)counts[c.name]=(state.catalog?.products||[]).filter(p=>(c.productIds||[]).includes(p.id)).length;
    const categoryRoot=$('categoryTabs');
    const categoryScroll=categoryRoot.scrollLeft;
    categoryRoot.innerHTML=all.map(c=>{
      const slug=categorySlugs[c.name]||'custom';
      return '<button type="button" class="tab category-tile category-'+slug+(state.category===c.name?' active':'')+'"'+
        ' data-cat="'+esc(c.name)+'" aria-pressed="'+String(state.category===c.name)+'" title="Browse '+esc(c.name)+'">'+
        '<span class="category-status">'+(state.category===c.name?'Selected':'Browse')+'</span>'+
        '<span class="category-symbol" aria-hidden="true">'+categoryArt(c)+'</span>'+
        '<strong>'+esc(c.name)+'</strong><small>'+Number(counts[c.name]||0)+' items</small></button>';
    }).join('');
    categoryRoot.scrollLeft=categoryScroll;
    categoryRoot.querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{state.category=b.dataset.cat;renderTabs();renderCatalog();$('catalogGrid').scrollLeft=0;});
    syncCategoryRowNeighbors();
    if(!categoryRowResizeBound){
      categoryRowResizeBound=true;
      window.addEventListener('resize',syncCategoryRowNeighbors,{passive:true});
      if(typeof ResizeObserver==='function'){
        categoryRowObserver=new ResizeObserver(syncCategoryRowNeighbors);
        categoryRowObserver.observe($('categoryTabs'));
      }
    }
  }
  function promoById(){return state.catalog?.promos.find(p=>p.id===state.promoId)||null;}
  function cartItem(kind,id){return state.cart.find(x=>x.kind===kind&&x.id===id);}
  function cartCounts(){let food=0,coffee=0;for(const x of state.cart){if(x.kind!=='product')continue;const p=state.catalog.products.find(p=>p.id===x.id);if(!p)continue;if(p.category==='Food')food+=x.qty;if(['Coffee','Non Coffee'].includes(p.category))coffee+=x.qty;}return{food,coffee};}
  function canAddProduct(p){const promo=promoById();if(!promo)return true;const c=cartCounts();if(p.category==='Food'&&c.food>=promo.foodLimit)return false;if(['Coffee','Non Coffee'].includes(p.category)&&c.coffee>=promo.coffeeLimit)return false;return true;}
  function canAddAddon(a){if(!state.promoId)return false;const c=cartCounts(),line=cartItem('addon',a.id),next=(line?.qty||0)+1,n=normalize(a.name);if(n==='FLAVORED FRIES'&&next>c.food)return false;if(n==='PREMIUM COFFEE'&&next>c.coffee)return false;return true;}
  // Every product, including new Catalog entries, uses the same full-recipe
  // aggregate stock planner. Include packages and other products in the cart
  // so a shared ingredient cannot be oversold by clicking '+' repeatedly.
  const stockPlanner=window.donmacPosStock;
  function stockNext(kind,id){
    return stockPlanner?.next(state.catalog,state.cart,kind,id)||
      {ok:false,message:'Ingredient availability is loading.',shortages:[]};
  }
  function cartStock(){
    return stockPlanner?.evaluate(state.catalog,state.cart)||
      {ok:false,message:'Ingredient availability is loading.',shortages:[]};
  }
  function stockLabel(item,decision){
    if(!item.available)return availabilityLabel(item);
    if(!decision.ok)return decision.shortages?.length?'CART STOCK LIMIT':'INGREDIENTS UNAVAILABLE';
    if(decision.low?.length||item.stockWarnings?.length)return'LOW INGREDIENT STOCK';
    return'';
  }
  function warnStock(decision,fallback){
    toast(decision.message||fallback||'Insufficient ingredient stock.');
  }
  function stockTooltip(item,decision){
    const base=availabilityTip(item);
    const details=decision?.message||'';
    const low=decision?.low?.length?'Low remaining stock: '+decision.low.map(x=>x.name+' ('+
      num(x.stock-x.needed)+' '+x.uom+' remaining)').join(', '):'';
    return[base,details,low].filter(Boolean).join('\n');
  }

  function availabilityTip(item){
    if(!item)return'';const lines=[];
    if(item.availabilityStatus==='recipe_required')lines.push('RECIPE REQUIRED','Add at least one ingredient in POS Catalog → Recipes before this item can be sold.');
    else if(item.availabilityStatus==='composition_required')lines.push('PACKAGE COMPOSITION REQUIRED','Add the package contents in POS Catalog → Packages.');
    else if(item.availabilityStatus==='component_unavailable')lines.push('PACKAGE COMPONENT UNAVAILABLE');
    else if(item.available&&item.stockWarnings?.length)lines.push('LOW STOCK WARNING');
    else if(!item.available)lines.push('INSUFFICIENT INGREDIENT STOCK');
    for(const d of item.availabilityDetails||[]){
      if(d.message){lines.push(`• ${d.name}: ${d.message}`);continue;}
      const unit=d.uom?` ${d.uom}`:'';
      if(d.status==='ingredient_unavailable')lines.push(`• ${d.name}: ingredient is archived/unavailable`);
      else if(d.status==='out_of_stock')lines.push(`• ${d.name}: OUT OF STOCK — need ${num(d.required)}${unit}, current ${num(d.current)}${unit}`);
      else if(d.status==='low_stock')lines.push(`• ${d.name}: need ${num(d.required)}${unit}, on hand ${num(d.current)}${unit}, short ${num(d.shortage)}${unit}`);
      else if(d.status==='recipe_required')lines.push(`• ${d.name}: recipe required`);
      else if(d.status==='product_unavailable')lines.push(`• ${d.name}: product unavailable`);
      else if(d.status==='insufficient_stock')lines.push(`• ${d.name}: insufficient stock`);
    }
    for(const d of item.stockWarnings||[]){const unit=d.uom?` ${d.uom}`:'';lines.push(`• ${d.name}: low stock — current ${num(d.current)}${unit}, threshold ${num(d.threshold)}${unit}`);}
    return lines.join('\n');
  }
  function availabilityLabel(item){if(item.availabilityStatus==='recipe_required')return'RECIPE REQUIRED';if(item.availabilityStatus==='composition_required')return'COMPOSITION REQUIRED';if(item.availabilityStatus==='component_unavailable')return'COMPONENT UNAVAILABLE';if(!item.available)return'INSUFFICIENT INGREDIENT STOCK';if(item.stockWarnings?.length)return'LOW STOCK';return'';}
  function availabilityWrap(card,item,decision=null,reason=''){
    // A catalog-level failure already explains the reason; avoid duplicating
    // its title and the planner's equivalent error. Cart-only failures keep their detail.
    const base=availabilityTip(item);
    const tip=item&&!item.available&&base?base:
      [...new Set([reason,stockTooltip(item,decision)].filter(Boolean).flatMap(x=>x.split('\n')))].join('\n');
    if(!tip)return card;
    const attr=esc(tip).replace(/\n/g,'&#10;');
    return `<div class="availability-hover" tabindex="0" data-availability-tip="${attr}">${card}<button type="button" class="availability-hint dm-stock-warning" aria-label="View availability warning">!</button></div>`;
  }
  function menuPrice(available,price){
    return `<div class="price${available?'':' dm-menu-unavailable'}">${available?peso(price):'Not Available'}</div>`;
  }
  let availabilityTooltip=null;
  function ensureAvailabilityTooltip(){if(availabilityTooltip)return availabilityTooltip;availabilityTooltip=document.createElement('div');availabilityTooltip.className='availability-tooltip';availabilityTooltip.setAttribute('role','tooltip');document.body.appendChild(availabilityTooltip);return availabilityTooltip;}
  function showAvailabilityTooltip(el){const text=el?.dataset?.availabilityTip;if(!text)return;const tip=ensureAvailabilityTooltip();tip.textContent=text;tip.classList.add('show');const r=el.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight;let left=r.left+(r.width-w)/2;left=Math.max(8,Math.min(left,window.innerWidth-w-8));let top=r.top-h-10;if(top<8)top=Math.min(window.innerHeight-h-8,r.bottom+10);tip.style.left=`${Math.round(left)}px`;tip.style.top=`${Math.round(Math.max(8,top))}px`;}
  function hideAvailabilityTooltip(){availabilityTooltip?.classList.remove('show');}
  function bindAvailabilityTooltips(){
    const phase=-(performance.now()%1600)+'ms';
    $('catalogGrid').querySelectorAll('.availability-hover').forEach(el=>{
      el.addEventListener('mouseenter',()=>showAvailabilityTooltip(el));
      el.addEventListener('mouseleave',hideAvailabilityTooltip);
      el.addEventListener('focusin',()=>showAvailabilityTooltip(el));
      el.addEventListener('focusout',hideAvailabilityTooltip);
      const warning=el.querySelector('.dm-stock-warning');
      if(warning){
        warning.style.setProperty('--dm-warning-phase',phase);
        warning.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();showAvailabilityTooltip(el);});
      }
    });
  }
  document.addEventListener('pointerdown',event=>{
    if(!event.target.closest?.('#catalogGrid .availability-hover'))hideAvailabilityTooltip();
  });
  function productArt(p) {
    const src=p?.imageData;
    if(typeof src==='string' && /^data:image\/(?:jpeg|png|webp);base64,/.test(src))
      return `<div class="product-art"><img src="${esc(src)}" alt="" loading="lazy" /></div>`;
    const glyph=p?.category==='Food'?'🍰':p?.category==='Non Coffee'?'🥛':'☕';
    return `<div class="product-art placeholder-art" aria-hidden="true">${glyph}</div>`;
  }
  // Long press is separate from the normal add-to-cart click and swipe gesture.
  const menuGrid=$('catalogGrid');
  let menuHold=null,menuDeleteKey='',suppressMenuClick=false;
  function clearMenuHold(){
    if(menuHold){clearTimeout(menuHold.timer);menuHold=null;}
  }
  function setMenuDelete(key=''){
    menuDeleteKey=key;
    menuGrid.querySelectorAll('.dm-selected-menu-card').forEach(w=>{
      const remove=w.querySelector('.dm-menu-remove');
      if(remove)remove.hidden=w.dataset.menuDeleteKey!==key;
    });
  }
  function renderMenuQuantityBadges(){
    const kinds={product:'product',package:'package',addon:'addon',officePromo:'office-promo'};
    let restored=false;
    menuGrid.querySelectorAll('.product-card').forEach(card=>{
      let qty=0,selectedKind='',selectedId=null;
      for(const [kind,attribute] of Object.entries(kinds)){
        const id=card.getAttribute('data-'+attribute);
        if(id!==null){selectedKind=kind;selectedId=kind==='officePromo'?id:Number(id);qty=cartItem(kind,selectedId)?.qty||0;break;}
      }
      if(card.hasAttribute('data-promo')){
        selectedKind='promo';selectedId=Number(card.getAttribute('data-promo'));
        qty=state.promoId===selectedId?1:0;
      }
      if(qty<=0)return;
      const badge=document.createElement('span');
      badge.className='dm-menu-quantity-badge';
      badge.textContent=String(qty);
      badge.setAttribute('aria-label',qty+' selected');
      card.prepend(badge);
      let wrap=card.closest('.availability-hover');
      if(!wrap){
        wrap=document.createElement('div');
        card.before(wrap);wrap.appendChild(card);
      }
      wrap.classList.add('dm-selected-menu-card');
      wrap.dataset.menuDeleteKey=selectedKind+':'+selectedId;
      const remove=document.createElement('button');
      remove.type='button';remove.className='dm-menu-remove';
      remove.setAttribute('aria-label','Delete '+(card.querySelector('h4')?.textContent||'item')+' from order');
      remove.title='Delete item';
      remove.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>';
      remove.hidden=wrap.dataset.menuDeleteKey!==menuDeleteKey;
      if(!remove.hidden)restored=true;
      remove.addEventListener('click',async event=>{
        event.stopPropagation();
        setMenuDelete();
        if(selectedKind==='promo'){
          if(state.promoId===selectedId&&await window.donmacPrompt.confirm('Remove this promotion and clear its order items?',{title:'Remove Promotion',confirmText:'Yes, Delete',cancelText:'No',variant:'danger'})&&state.promoId===selectedId)cancelPromo();
        }else await requestCartRemoval(selectedKind,selectedId);
      });
      wrap.appendChild(remove);
    });
    if(!restored)menuDeleteKey='';
  }
  menuGrid.addEventListener('pointerdown',event=>{
    clearMenuHold();suppressMenuClick=false;
    if(event.target.closest('.dm-menu-remove'))return;
    setMenuDelete();
    if(event.target.closest('.availability-hint')||!event.isPrimary||event.button!==0)return;
    const wrap=event.target.closest('.dm-selected-menu-card');
    if(!wrap)return;
    const hold={id:event.pointerId,x:event.clientX,y:event.clientY,wrap,timer:null};
    menuHold=hold;
    hold.timer=setTimeout(()=>{
      if(menuHold!==hold||!wrap.isConnected)return;
      suppressMenuClick=true;
      hideAvailabilityTooltip();
      setMenuDelete(wrap.dataset.menuDeleteKey);
    },500);
  },true);
  window.addEventListener('pointermove',event=>{
    if(menuHold?.id===event.pointerId&&Math.hypot(event.clientX-menuHold.x,event.clientY-menuHold.y)>10)clearMenuHold();
  },{passive:true});
  for(const type of ['pointerup','pointercancel'])window.addEventListener(type,event=>{
    if(menuHold?.id===event.pointerId)clearMenuHold();
    if(type==='pointercancel')setMenuDelete();
  },{passive:true});
  menuGrid.addEventListener('click',event=>{
    if(suppressMenuClick){event.preventDefault();event.stopImmediatePropagation();suppressMenuClick=false;}
  },true);
  menuGrid.addEventListener('contextmenu',event=>{
    if(event.target.closest('.dm-selected-menu-card'))event.preventDefault();
  });
  menuGrid.addEventListener('keydown',event=>{
    const wrap=event.target.closest('.dm-selected-menu-card');
    if(wrap&&(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))){
      event.preventDefault();setMenuDelete(wrap.dataset.menuDeleteKey);wrap.querySelector('.dm-menu-remove')?.focus();
    }
    if(event.key==='Escape')setMenuDelete();
  });
  document.addEventListener('pointerdown',event=>{
    if(!menuGrid.contains(event.target)){clearMenuHold();setMenuDelete();suppressMenuClick=false;}
  },true);
  menuGrid.addEventListener('scroll',()=>{clearMenuHold();setMenuDelete();},{passive:true});
  // Fill each swipeable 3x3 shelf in reading order, not down columns.
  function positionMenuCards(){
    let index=0;
    for(const child of menuGrid.children){
      if(!child.matches('.product-card,.availability-hover,.dm-selected-menu-card'))continue;
      const slot=index%9,page=Math.floor(index/9);
      child.style.setProperty('--dm-menu-row',String(Math.floor(slot/3)+1));
      child.style.setProperty('--dm-menu-column',String(page*3+slot%3+1));
      child.classList.toggle('dm-menu-page-start',slot===0);
      index++;
    }
  }
  function renderCatalog(){
    if(!state.catalog)return;clearMenuHold();hideAvailabilityTooltip();const q=normalize(state.query);let html='';
    if(state.category==='Promos'){
      const items=state.catalog.promos.filter(p=>!q||normalize(p.name).includes(q));
      html=items.map(p=>`<button class="product-card promo ${state.promoId===p.id?'selected':''}" data-promo="${p.id}"><div class="cat">PROMO · ${esc(p.inclusion)}</div><h4>${esc(p.name)}</h4><div class="price">${peso(p.price)}</div></button>`).join('');
      html+=(state.catalog.officePromos||[]).filter(p=>p.active&&p.status!=='ENDED'&&Date.parse(p.endsAt)>Date.now()&&(!q||normalize(p.buttonName).includes(q))).map(p=>{
        const started=Date.parse(p.startsAt)<=Date.now(),eligible=started&&p.eligible&&p.remaining>0;
        const status=!started?'COMING SOON':'MAIN OFFICE';
        const enabled=eligible&&!state.promoId;
        const card=`<button class="product-card promo office-promo-button" data-office-promo="${esc(p.id)}" ${enabled?'':'disabled'}>${p.iconData?'<img class="office-promo-icon" src="'+esc(p.iconData)+'" alt="" loading="lazy" decoding="async">':''}<div class="cat">${esc(status)}</div><h4>${esc(p.buttonName)}</h4>${menuPrice(enabled,p.price)}<small data-office-countdown="${esc(p.endsAt)}" data-office-start="${esc(p.startsAt)}">Calculating countdown…</small></button>`;
        return enabled?card:availabilityWrap(card,null,null,!started?'Promotion has not started.':state.promoId?'Not allowed with another promotion.':p.reason||'Insufficient ingredients at this branch.');
      }).join('');
    }
    else if(state.category==='Packages'){const items=state.catalog.packages.filter(p=>!q||normalize(p.name).includes(q));html=items.map(p=>{const decision=stockPlanner.lowFor(state.catalog,state.cart,'package',p.id),enabled=p.sellable&&p.available&&decision.ok&&!state.promoId;const label=state.promoId?'NOT ALLOWED WITH PROMO':stockLabel(p,decision)||(!p.sellable?'PACKAGE NOT AVAILABLE':'');const card=`<button class="product-card package ${decision.low?.length?'low-warning':''}" data-package="${p.id}" ${enabled?'':'disabled'}><div class="cat">PACKAGE · ${p.itemCount} ITEM TYPE(S)</div><h4>${esc(p.name)}</h4>${menuPrice(enabled,p.price)}</button>`;return availabilityWrap(card,p,decision,label);}).join('');}
    else if(state.category==='Add-ons'){const items=state.catalog.addOns.filter(a=>!q||normalize(a.name).includes(q));html=items.map(a=>{const enabled=!!state.promoId;const card=`<button class="product-card" data-addon="${a.id}" ${enabled?'':'disabled'}><div class="cat">PROMO UPGRADE · NO COSTING</div><h4>${esc(a.name)}</h4>${menuPrice(enabled,a.price)}</button>`;return enabled?card:availabilityWrap(card,null,null,'PROMO ONLY — select a promotion before adding this item.');}).join('');}
    if(q||!['Promos','Packages','Add-ons'].includes(state.category)){
      const currentCategory=activePosCategories().find(c=>c.name===state.category);
      const items=state.catalog.products.filter(p=>q
        ? ['COFFEE','NON COFFEE','FOOD'].includes(normalize(p.category))&&normalize(p.name).includes(q)
        : (currentCategory&&!currentCategory.builtin?(currentCategory.productIds||[]).includes(p.id):p.category===state.category));
      html+=items.map(p=>{const decision=stockPlanner.lowFor(state.catalog,state.cart,'product',p.id);const enabled=p.available&&decision.ok&&canAddProduct(p),label=stockLabel(p,decision)||(!canAddProduct(p)?'PROMO ITEM LIMIT REACHED':'');const card=`<button class="product-card ${decision.low?.length||p.stockWarnings?.length?'low-warning':''}" data-product="${p.id}" ${enabled?'':'disabled'}><div class="cat">${esc(p.category)}</div>${productArt(p)}<h4>${esc(p.name)}</h4>${menuPrice(enabled,p.price)}${enabled?'<span class="product-add-circle" aria-hidden="true">+</span>':''}</button>`;return availabilityWrap(card,p,decision,label);}).join('');}
    const menuScroll=$('catalogGrid').scrollLeft;
    $('catalogGrid').innerHTML=html||'<div class="empty-state"><div><b>No items found</b>Try another search.</div></div>';$('catalogGrid').querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>addItem('product',Number(b.dataset.product)));$('catalogGrid').querySelectorAll('[data-addon]').forEach(b=>b.onclick=()=>addItem('addon',Number(b.dataset.addon)));$('catalogGrid').querySelectorAll('[data-package]').forEach(b=>b.onclick=()=>addItem('package',Number(b.dataset.package)));$('catalogGrid').querySelectorAll('[data-promo]').forEach(b=>b.onclick=()=>selectPromo(Number(b.dataset.promo)));
    $('catalogGrid').querySelectorAll('[data-office-promo]').forEach(b=>b.onclick=()=>addItem('officePromo',b.dataset.officePromo));
    renderMenuQuantityBadges();
    positionMenuCards();
    $('catalogGrid').scrollLeft=menuScroll;
    refreshOfficePromoCountdown();bindAvailabilityTooltips();
  }
  const officePromoTransitionSynced=new Set();
  function refreshOfficePromoCountdown(){
    document.querySelectorAll('[data-office-countdown]').forEach(el=>{
      const now=Date.now(),end=Date.parse(el.dataset.officeCountdown),
        start=Date.parse(el.dataset.officeStart||''),id=el.closest('[data-office-promo]')?.dataset.officePromo;
      if(now>=end){el.closest('[data-office-promo]')?.remove();return;}
      const upcoming=Number.isFinite(start)&&now<start;
      if(!upcoming&&Number.isFinite(start)&&id&&!officePromoTransitionSynced.has(id)){
        officePromoTransitionSynced.add(id);
        if(state.user?.role==='User')updateCatalogAvailability().catch(()=>{});
      }
      const remaining=(upcoming?start:end)-now,seconds=Math.ceil(remaining/1000),
        days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),
        minutes=Math.floor(seconds%3600/60),secs=seconds%60;
      el.textContent=(upcoming?'Starts in ':'Ends in ')+(days?days+'d ':'')+
        [hours,minutes,secs].map(x=>String(x).padStart(2,'0')).join(':');
    });
  }
  setInterval(()=>{if(state.user)refreshOfficePromoCountdown();},1000);
  // Automatically refresh warnings when another cashier sells the last unit.
  const posVisible=()=>state.user?.role==='User'&&!document.hidden&&!!document.querySelector('#view-pos.active');
  setInterval(()=>{if(posVisible())updateCatalogAvailability().catch(()=>{});},10000);
  window.addEventListener('focus',()=>{if(posVisible())updateCatalogAvailability().catch(()=>{});});
  document.addEventListener('visibilitychange',()=>{if(posVisible())updateCatalogAvailability().catch(()=>{});});
  async function selectPromo(id){if(state.promoId===id){cancelPromo();return;}if(state.cart.length&&!await window.donmacPrompt.confirm('Selecting a promo will clear the current order. Continue?'))return;state.cart=[];state.promoId=id;$('seniorEnabled').checked=false;$('seniorFields').classList.add('hidden');$('seniorName').value='';$('seniorId').value='';state.pendingSaleRequestId=null;state.category='Coffee';renderAll();}
  function cancelPromo(){state.promoId=null;state.cart=[];state.pendingSaleRequestId=null;renderAll();}
  function addItem(kind,id){if(kind==='officePromo'){
    const p=(state.catalog.officePromos||[]).find(p=>p.id===id);
    if(!p||!p.eligible||p.remaining<1||Date.parse(p.endsAt)<=Date.now()){
      toast('This branch does not have enough matching ingredients for this Main Office promo.');return;
    }
    if(state.promoId||$('seniorEnabled').checked){
      toast('Main Office promotions cannot be combined with other POS discounts.');return;
    }
   }if(kind==='product'){const p=state.catalog.products.find(p=>p.id===id);if(!p)return;if(!p.available){toast(`${p.name} is not available. ${p.availabilityMessage||'Check its recipe and ingredient stock.'}`);return;}if(!canAddProduct(p)){toast('Promo item limit reached for this category.');return;}const decision=stockNext('product',id);if(!decision.ok){warnStock(decision);return;}}if(kind==='package'){const p=state.catalog.packages.find(p=>p.id===id);if(!p?.sellable||!p.available){toast(`This package is not available. ${p?.availabilityMessage||'Check its composition and ingredient stock.'}`);return;}if(state.promoId){toast('Packages cannot be combined with a promo.');return;}const decision=stockNext('package',id);if(!decision.ok){warnStock(decision);return;}}if(kind==='addon'){const a=state.catalog.addOns.find(a=>a.id===id);if(!a||!state.promoId){toast('This upgrade can only be used during a promo.');return;}if(!canAddAddon(a)){toast(`${a.name} cannot exceed the matching promo item quantity.`);return;}}const line=cartItem(kind,id);if(line)line.qty++;else state.cart.push({kind,id,qty:1});state.pendingSaleRequestId=null;renderAll();}
  function changeQty(kind,id,delta){const line=cartItem(kind,id);if(!line)return;
    if(delta>0&&kind==='officePromo'){
      const p=(state.catalog.officePromos||[]).find(p=>p.id===id);
      if(!p?.eligible||line.qty>=p.remaining){toast('Insufficient branch ingredient stock for this Main Office promo.');return;}
    }if(delta>0&&kind==='product'){const p=state.catalog.products.find(p=>p.id===id);if(!p||!canAddProduct(p)){toast('Promo item limit reached.');return;}const decision=stockNext('product',id);if(!decision.ok){warnStock(decision);return;}}if(delta>0&&kind==='package'){const decision=stockNext('package',id);if(!decision.ok){warnStock(decision);return;}}if(delta>0&&kind==='addon'){const a=state.catalog.addOns.find(a=>a.id===id);if(!a||!canAddAddon(a)){toast('Upgrade quantity cannot exceed the matching promo item quantity.');return;}}if(delta<0&&line.qty<=1)return;
    if(delta>0&&line.qty>=999){toast('Maximum quantity is 999.');return;}
    line.qty+=delta;if(delta<0&&kind==='product')enforceAddonLimits();state.pendingSaleRequestId=null;renderAll();}
  function setCartQuantity(kind,id,input){
    const line=cartItem(kind,id),amount=Number(input);
    if(!line)return;
    if(!Number.isSafeInteger(amount)||amount<1||amount>999){toast('Enter a whole number from 1 to 999.');renderOrder();return;}
    if(amount===line.qty){renderOrder();return;}
    if(amount>line.qty){
      const extra=amount-line.qty,counts=cartCounts(),promo=promoById();
      if(kind==='product'){
        const p=state.catalog.products.find(x=>x.id===id);
        if(!p||!p.available||promo&&(
          p.category==='Food'&&counts.food+extra>promo.foodLimit||
          ['Coffee','Non Coffee'].includes(p.category)&&counts.coffee+extra>promo.coffeeLimit)){
          toast('Promotion or product availability limit reached.');renderOrder();return;
        }
      }
      if(kind==='addon'){
        const item=state.catalog.addOns.find(x=>x.id===id),n=normalize(item?.name),limit=n==='FLAVORED FRIES'?counts.food:n==='PREMIUM COFFEE'?counts.coffee:999;
        if(!state.promoId||amount>limit){toast('Upgrade quantity exceeds the matching promotional items.');renderOrder();return;}
      }
      if(kind==='officePromo'){
        const item=(state.catalog.officePromos||[]).find(x=>x.id===id);
        if(!item?.eligible||amount>item.remaining){toast('Insufficient branch ingredient stock for this Main Office promo.');renderOrder();return;}
      }
      if(['product','package'].includes(kind)){
        const draft=state.cart.map(x=>({...x,qty:x===line?amount:x.qty}));
        const result=stockPlanner?.evaluate(state.catalog,draft);
        if(result&&!result.ok){warnStock(result);renderOrder();return;}
      }
    }
    line.qty=amount;
    if(kind==='product')enforceAddonLimits();
    state.pendingSaleRequestId=null;renderAll();
  }
  async function requestCartRemoval(kind,id){
    const line=cartItem(kind,id),item=line&&cartDisplayLine(line);
    if(!line||!item)return;
    const approved=await window.donmacPrompt.confirm('Delete '+item.name+' from the current order?',{
      title:'Remove Order Item',confirmText:'Yes, Delete',cancelText:'No',variant:'danger'});
    if(!approved||!cartItem(kind,id))return;
    state.cart=state.cart.filter(x=>x!==line);
    if(kind==='product')enforceAddonLimits();
    state.pendingSaleRequestId=null;renderAll();
  }
  async function clearCart(){
    if(!state.cart.length)return;
    if(await window.donmacPrompt.confirm('Delete all items in this order?',{
      title:'Clear Order',confirmText:'Yes, Clear',cancelText:'No',variant:'danger'}))resetOrderState();
  }
  function cartDisplayLine(x){if(x.kind==='officePromo'){
    const p=(state.catalog.officePromos||[]).find(p=>p.id===x.id);
    return p?{...p,name:p.buttonName,category:'Main Office Promotion'}:null;
   }if(x.kind==='product')return state.catalog.products.find(p=>p.id===x.id);if(x.kind==='addon')return state.catalog.addOns.find(a=>a.id===x.id);return state.catalog.packages.find(p=>p.id===x.id);}
  function localGross(){return state.cart.reduce((a,x)=>{const p=cartDisplayLine(x);return a+(p?Number(p.price)*x.qty:0);},0);}
  function renderOrder(){updateMobileCartSummary();if(!state.cart.length){$('orderList').innerHTML='<div class="empty-state"><div><b>Your order is empty</b>Select an item to begin.</div></div>';return;}$('orderList').innerHTML=state.cart.map(x=>{const p=cartDisplayLine(x);if(!p)return'';const check=['product','package'].includes(x.kind)?stockNext(x.kind,x.id):{ok:true};const full=!check.ok;const reason=full?'Ingredient stock limit reached. '+check.message:'';return`<div class="order-row"><div class="dm-order-product">${x.kind==='product'?`<div class="dm-order-thumb">${productArt(p)}</div>`:''}<div class="dm-order-description"><h4>${esc(p.name)}</h4><div class="row-sub">${x.kind==='addon'?'PROMO UPGRADE':x.kind==='package'?'PACKAGE':esc(p.category||'')} · ${peso(p.price)} each</div>${full?`<div class="pos-stock-limit-hint">${esc(reason)}</div>`:''}</div></div><div class="dm-order-actions"><strong>${peso(Number(p.price)*x.qty)}</strong><div class="qty-control"><button type="button" data-minus="${x.kind}:${x.id}" ${x.qty<=1?'disabled title="Minimum quantity is 1"':''}>−</button><input type="number" class="dm-cart-quantity" data-cart-qty="${x.kind}:${x.id}" value="${x.qty}" min="1" max="999" step="1" inputmode="numeric" title="Enter quantity" aria-label="Quantity for ${esc(p.name)}"><button type="button" data-plus="${x.kind}:${x.id}" ${full?'disabled':''} title="${esc(full?reason:'Add one')}">+</button><button type="button" class="dm-cart-delete" data-cart-delete="${x.kind}:${x.id}" data-dm-icon="trash2" aria-label="Delete ${esc(p.name)} from order" title="Delete item"><svg class="dm-ua-native" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg></button></div></div></div>`;}).join('');$('orderList').querySelectorAll('[data-minus]').forEach(b=>b.onclick=()=>{const[k,id]=b.dataset.minus.split(':');changeQty(k,k==='officePromo'?id:Number(id),-1);});$('orderList').querySelectorAll('[data-plus]').forEach(b=>b.onclick=()=>{const[k,id]=b.dataset.plus.split(':');changeQty(k,k==='officePromo'?id:Number(id),1);});}
  // The quantity input is an additional shortcut; repeated +/- tapping remains available.
  $('orderList').addEventListener('change',event=>{
    const field=event.target.closest('[data-cart-qty]');if(!field)return;
    const [kind,key]=field.dataset.cartQty.split(':');
    setCartQuantity(kind,kind==='officePromo'?key:Number(key),field.value);
  });
  $('orderList').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target.matches('[data-cart-qty]')){
      event.preventDefault();event.target.blur();
    }
  });
  $('orderList').addEventListener('click',event=>{
    const button=event.target.closest('button[data-cart-delete]');if(!button)return;
    const [kind,key]=button.dataset.cartDelete.split(':');
    void requestCartRemoval(kind,kind==='officePromo'?key:Number(key));
  });
  function renderPromo(){const p=promoById();$('promoBanner').classList.toggle('hidden',!p);if(!p)return;const c=cartCounts();$('promoBanner').innerHTML=`<div><b>${esc(p.name)}</b> · Food ${c.food}/${p.foodLimit} · Coffee ${c.coffee}/${p.coffeeLimit} · Promo ${peso(p.price)} <span class="muted">(+ upgrades)</span></div><button id="cancelPromo">CANCEL PROMO</button>`;$('cancelPromo').onclick=cancelPromo;}
  function quotePayload(){return{items:state.cart.map(x=>({kind:x.kind,id:x.id,qty:x.qty})),promoId:state.promoId,senior:{enabled:$('seniorEnabled').checked,name:$('seniorName').value.trim(),id:$('seniorId').value.trim()}};}
  async function refreshQuote(){const seq=++quoteSeq,gross=localGross();$('grossAmount').textContent=peso(gross);$('payButton').disabled=true;state.quote=null;if(!state.cart.length){$('adjustmentAmount').textContent=peso(0);$('actualAmount').textContent=peso(0);$('payButton').textContent='Pay ₱0.00';$('quoteMessage').textContent='';return;}const stock=cartStock();if(!stock.ok){$('adjustmentAmount').textContent='—';$('actualAmount').textContent='—';$('payButton').textContent='Stock unavailable';$('quoteMessage').textContent=stock.message;return;}try{const quote=await api('/api/quote',{method:'POST',body:quotePayload()});if(seq!==quoteSeq)return;state.quote=quote;$('grossAmount').textContent=peso(quote.gross);$('adjustmentAmount').textContent=peso(quote.adjustment);$('actualAmount').textContent=peso(quote.actual);$('payButton').textContent=`Pay ${peso(quote.actual)}`;$('payButton').disabled=false;$('quoteMessage').textContent='';}catch(err){if(seq!==quoteSeq)return;$('adjustmentAmount').textContent='—';$('actualAmount').textContent='—';$('payButton').textContent='Complete Order';$('quoteMessage').textContent=err.message;if(err.status===409)await updateCatalogAvailability();}}
  function renderAll(){renderTabs();renderPromo();renderCatalog();renderOrder();clearTimeout(quoteTimer);quoteTimer=setTimeout(refreshQuote,80);}let availabilityInFlight=null;async function updateCatalogAvailability(){if(availabilityInFlight)return availabilityInFlight;availabilityInFlight=(async()=>{try{const latest=await api('/api/catalog');if(!state.user)return;state.catalog=latest;renderCatalog();renderOrder();if(state.cart.length){const status=cartStock();if(!status.ok){state.quote=null;$('payButton').disabled=true;$('payButton').textContent='Stock unavailable';$('quoteMessage').textContent=status.message;}else if(!state.quote&&String($('quoteMessage').textContent).toLowerCase().includes('stock')){clearTimeout(quoteTimer);quoteTimer=setTimeout(refreshQuote,80);}}}catch(_){}})();try{return await availabilityInFlight}finally{availabilityInFlight=null}}
  // A mobile-only presentation state: the same cart, quote and payment form
  // are used on both views. Never mutate order data when navigating Back.
  function updateMobileCartSummary(){
    const count=state.cart.reduce((n,line)=>n+Number(line.qty||0),0);
    $('dmCheckoutCount').textContent=String(count);
    $('dmOrderItemCount').textContent=count?'('+count+')':'';
    $('dmOpenCheckout').disabled=count===0;
  }
  function setMobileCheckout(open,{scroll=true}={}){
    const view=$('view-pos');
    if(open){clearMenuHold();setMenuDelete();}
    if(open&&(!mobileLayout()||state.user?.role!=='User'||!state.cart.length||state.checkoutBusy))return false;
    view.classList.toggle('dm-checkout-open',!!open);
    $('dmOpenCheckout').setAttribute('aria-expanded',String(!!open));
    if(scroll&&mobileLayout()&&view.classList.contains('active')){
      const main=view.closest('main');
      if(main)main.scrollTop=0;
    }
    return true;
  }
  $('dmOpenCheckout').addEventListener('click',()=>setMobileCheckout(true));
  $('dmBackToMenu').addEventListener('click',()=>{if(!state.checkoutBusy)setMobileCheckout(false);});
  $('dmAddItems').addEventListener('click',()=>{if(!state.checkoutBusy)setMobileCheckout(false);});
  phoneViewport.addEventListener?.('change',()=>{if(!mobileLayout())setMobileCheckout(false,{scroll:false});});
  // Order type is a checkout selection, not a presentation-only pill. Keep
  // the active button, hidden form value and table-number field in sync.
  const orderTypeButtons=[...document.querySelectorAll('#view-pos .order-type-switch [data-order-type]')];
  function selectPosOrderType(value){
    if(!['Dine In','Take Away','Order Online'].includes(value))return;
    const selected=$('posOrderType');selected.value=value;
    orderTypeButtons.forEach(button=>{
      const active=button.dataset.orderType===value;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    const table=$('posTableWrap');
    if(table){
      const dine=value==='Dine In';
      table.classList.toggle('hidden',!dine);
      table.hidden=!dine;
      table.setAttribute('aria-hidden',String(!dine));
      if(!dine&&$('posTableLabel'))$('posTableLabel').value='';
    }
  }
  for(const button of orderTypeButtons){
    button.addEventListener('click',()=>selectPosOrderType(button.dataset.orderType));
    button.setAttribute('aria-pressed',String(button.dataset.orderType===$('posOrderType').value));
  }
  selectPosOrderType($('posOrderType').value);
  $('searchBox').addEventListener('input',e=>{state.query=e.target.value;renderCatalog();$('catalogGrid').scrollLeft=0;});$('clearCart').onclick=clearCart;
  $('seniorEnabled').onchange=()=>{if($('seniorEnabled').checked&&state.promoId){$('seniorEnabled').checked=false;toast('Senior Citizen discount cannot be combined with a promo.');return;}$('seniorFields').classList.toggle('hidden',!$('seniorEnabled').checked);refreshQuote();};$('seniorName').oninput=()=>{clearTimeout(quoteTimer);quoteTimer=setTimeout(refreshQuote,300);};$('seniorId').oninput=()=>{clearTimeout(quoteTimer);quoteTimer=setTimeout(refreshQuote,300);};
  $('payButton').onclick=()=>{if(!state.quote||state.checkoutBusy)return;state.pendingSaleRequestId=state.pendingSaleRequestId||(globalThis.crypto?.randomUUID?.()||`sale-${Date.now()}-${Math.random().toString(36).slice(2)}`);$('paymentMode').value='Cash';$('cashTender').value=Number(state.quote.actual||0).toFixed(2);$('gcashReference').value='';renderPaymentFields();$('paymentDialog').showModal();};$('paymentClose').onclick=()=>{if(!state.checkoutBusy)$('paymentDialog').close();};$('paymentDialog').addEventListener('cancel',e=>{if(state.checkoutBusy)e.preventDefault();});$('paymentMode').onchange=renderPaymentFields;$('cashTender').oninput=renderPaymentFields;
  function renderPaymentFields(){const due=Number(state.quote?.actual||0),cash=$('paymentMode').value==='Cash';$('tenderWrap').classList.toggle('hidden',!cash);$('referenceWrap').classList.toggle('hidden',cash);if(cash&&!Number.isFinite(Number($('cashTender').value)))$('cashTender').value=due.toFixed(2);$('changePreview').textContent=cash?`Change: ${peso(Math.max(0,Number($('cashTender').value||0)-due))}`:'GCash payment: exact amount due';$('modalDue').textContent=peso(due);}
  $('paymentForm').addEventListener('submit',async e=>{e.preventDefault();if(!state.quote||state.checkoutBusy)return;state.checkoutBusy=true;const submit=$('paymentSubmit'),close=$('paymentClose');if(submit){submit.disabled=true;submit.textContent='Processing…';}if(close)close.disabled=true;const payload={...quotePayload(),branchId:state.user.role==='Admin'?state.posBranchId:state.user.branchId,clientRequestId:state.pendingSaleRequestId||(globalThis.crypto?.randomUUID?.()||`sale-${Date.now()}-${Math.random().toString(36).slice(2)}`),paymentMode:$('paymentMode').value,tender:Number($('cashTender').value||0),paymentReference:$('gcashReference').value.trim(),orderType:$('posOrderType').value,customerName:$('posCustomerName').value.trim(),tableLabel:$('posOrderType').value==='Dine In'?$('posTableLabel').value.trim():''};state.pendingSaleRequestId=payload.clientRequestId;try{const sale=await api('/api/sales',{method:'POST',body:payload,timeoutMs:30000});$('paymentDialog').close();$('receiptText').textContent=`${sale.reference} · ${sale.paymentMode} · ${peso(sale.actual)}${sale.change?` · Change ${peso(sale.change)}`:''}${sale.idempotent?' · Safe retry recovered':''}`;resetOrderState({render:true});setMobileCheckout(false);$('receiptDialog').showModal();refreshPosDailyCount();try{await loadCatalog();}catch(refreshErr){console.error(refreshErr);toast('Sale recorded successfully. Catalog refresh will retry on the next action.');}}catch(err){toast(err.message);if(err.status===409)try{await loadCatalog();}catch(_){}}finally{state.checkoutBusy=false;if(submit){submit.disabled=false;submit.textContent='Confirm Payment';}if(close)close.disabled=false;}});$('receiptClose').onclick=()=>{$('receiptDialog').close();resetOrderState({render:true});$('searchBox')?.focus();};

  function selectedInventoryBranch(){
    return Number($('inventoryBranch')?.value||state.posBranchId||state.user?.branchId||0);
  }
  async function loadInventory(){
    const branchId=selectedInventoryBranch();
    if(!branchId){toast('Choose an active inventory branch first.');return;}
    const inventoryGranted=state.user?.role==='Admin'||state.user?.accessPermissions?.includes('inventory.view');
    const auditTask=state.user?.role==='Admin'?loadMovements():Promise.resolve();
    const incomingTask=inventoryGranted?loadIncomingSupplies():Promise.resolve();
    try{
      const response=await api('/api/inventory?branchId='+encodeURIComponent(branchId));
      if(selectedInventoryBranch()!==branchId)return;
      state.inventory=Array.isArray(response.items)?response.items:[];
      try{renderInventory();}catch(renderError){console.error('Inventory view rendering:',renderError);toast('Ingredient list could not render: '+renderError.message);}
    }catch(err){toast('Could not load branch ingredients: '+err.message);}
    finally{await Promise.allSettled([auditTask,incomingTask]);}
  }
  $('inventoryBranch')?.addEventListener('change',async e=>{
    const id=Number(e.target.value);
    if(!id)return;
    state.posBranchId=id;
    if($('replenishReceivingBranch'))$('replenishReceivingBranch').value=String(id);
    batchClear('replenish');batchClear('transfer');
    await Promise.allSettled([loadInventory(),loadTransferBranches(id)]);
  });
  $('replenishReceivingBranch')?.addEventListener('change',e=>{
    const branchId=Number(e.target.value);
    if(!branchId)return;
    if($('inventoryBranch'))$('inventoryBranch').value=String(branchId);
    state.posBranchId=branchId;
    batchClear('replenish');batchClear('transfer');
    loadInventory().catch(err=>toast(err.message));
  });
  const inventoryUI={page:1,pageSize:10,group:"none",sort:"nameAsc",status:"all"};
  function inventoryDisplayName(item){
    const raw=String(item?.name||item?.code||'Unnamed Ingredient').trim();
    // Legacy imported names sometimes duplicate a stock code. Keep those codes
    // searchable but never display the ING_001_COFFEE identifier in a row.
    if(/^ING[_-]\d+[_-]/i.test(raw)){
      return raw.replace(/^ING[_-]\d+[_-]/i,'').replace(/[_-]+/g,' ').toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
    }
    return raw;
  }
  function inventoryStatus(item){
    const stock=Number(item.stock)||0,threshold=Number(item.lowStockThreshold)||0;
    if(stock<=0)return {key:'out-of-stock',label:'Out of stock',rank:0};
    if(item.recipeShortage)return {key:'critical',label:'Insufficient stock',rank:1};
    if(stock<=threshold&&threshold>0&&stock<=threshold*.5)return {key:'critical',label:'Critical',rank:1};
    if(stock<=threshold)return {key:'low-stock',label:'Low stock',rank:2};
    return {key:'in-stock',label:'In stock',rank:3};
  }
  function inventoryStatusIcon(key){
    // Fixed trusted SVG markup (never user-supplied HTML).
    if(key==='in-stock')return '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><rect x="2" y="15" width="4" height="7" rx="1.1"/><rect x="8" y="11" width="4" height="11" rx="1.1"/><rect x="14" y="6" width="4" height="16" rx="1.1"/><rect x="20" y="2" width="3" height="20" rx="1.1"/></svg>';
    if(key==='low-stock')return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M10.3 3.7a2 2 0 0 1 3.4 0l8.3 14.1a2 2 0 0 1-1.7 3H3.7a2 2 0 0 1-1.7-3L10.3 3.7Z"/><path d="M12 9v5"/><circle cx="12" cy="17.2" r=".9" fill="currentColor" stroke="none"/></svg>';
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 6.5v7.4" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.35" fill="#fff"/></svg>';
  }
  function renderInventory(){
    const all=Array.isArray(state.inventory)?state.inventory:[];
    const q=normalize($('inventorySearch').value.trim());
    let rows=all.filter(i=>{
      const status=inventoryStatus(i).key;
      const matches=!q||[inventoryDisplayName(i),i.name,i.code,i.uom,status.replace(/-/g,' ')].some(x=>normalize(String(x||'')).includes(q));
      return matches&&(inventoryUI.status==='all'||status===inventoryUI.status);
    });
    const byName=(a,b)=>inventoryDisplayName(a).localeCompare(inventoryDisplayName(b),undefined,{sensitivity:'base',numeric:true});
    rows.sort((a,b)=>{
      if(inventoryUI.sort==='nameDesc')return -byName(a,b);
      if(inventoryUI.sort==='stockAsc')return Number(a.stock)-Number(b.stock)||byName(a,b);
      if(inventoryUI.sort==='stockDesc')return Number(b.stock)-Number(a.stock)||byName(a,b);
      if(inventoryUI.sort==='recent')return new Date(b.updatedAt||0)-new Date(a.updatedAt||0)||byName(a,b);
      if(inventoryUI.sort==='status')return inventoryStatus(a).rank-inventoryStatus(b).rank||byName(a,b);
      return byName(a,b);
    });
    const groupLabel=i=>inventoryUI.group==='status'?inventoryStatus(i).label:
      inventoryUI.group==='uom'?String(i.uom||'—').toUpperCase():'';
    if(inventoryUI.group!=='none'){
      const groups=new Map();
      rows.forEach(i=>{const label=groupLabel(i);if(!groups.has(label))groups.set(label,[]);groups.get(label).push(i);});
      rows=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true})).flatMap(([,items])=>items);
    }
    const pages=Math.max(1,Math.ceil(rows.length/inventoryUI.pageSize));
    inventoryUI.page=Math.min(pages,Math.max(1,inventoryUI.page));
    const from=(inventoryUI.page-1)*inventoryUI.pageSize;
    const current=rows.slice(from,from+inventoryUI.pageSize);
    let lastGroup=null;
    const markup=current.map(i=>{
      const label=groupLabel(i),status=inventoryStatus(i);
      const group=inventoryUI.group!=='none'&&label!==lastGroup?
        '<tr class="inv-group-heading"><td colspan="6">'+esc(label)+'</td></tr>':'';
      lastGroup=label;
      return group+'<tr>'+
        '<td class="inv-ingredient-name" title="'+esc(inventoryDisplayName(i))+'"><strong>'+esc(inventoryDisplayName(i))+'</strong></td>'+
        '<td><span class="inv-unit">'+esc(String(i.uom||'—').toUpperCase())+'</span></td>'+
        '<td class="num inv-stock-number">'+num(i.stock)+'</td>'+
        '<td class="num">'+num(i.lowStockThreshold)+'</td>'+
        '<td class="inv-date">'+esc(i.updatedAt?formatDateTime(i.updatedAt):'—')+'</td>'+
        '<td><span class="inv-status-badge inv-status-'+status.key+'"><span class="inv-status-glyph" aria-hidden="true">'+inventoryStatusIcon(status.key)+'</span>'+esc(status.label)+'</span></td>'+
        '</tr>';
    }).join('');
    $('inventoryBody').innerHTML=markup||'<tr><td colspan="6" class="inv-empty">No ingredients match your search or filters.</td></tr>';
    $('inventoryPageInfo').textContent=rows.length?
      'Showing '+(from+1)+'–'+Math.min(rows.length,from+inventoryUI.pageSize)+' of '+rows.length+' ingredients':
      'Showing 0 of 0 ingredients';
    // Keep the same number of controls on every page; show every page for small lists.
    function inventoryPageSlots(pages,page){
      if(pages<=7)return Array.from({length:pages},(_,i)=>i+1);
      if(page<=4)return [1,2,3,4,5,'…',pages];
      if(page>=pages-3)return [1,'…',pages-4,pages-3,pages-2,pages-1,pages];
      return [1,'…',page-1,page,page+1,'…',pages];
    }
    const visible=inventoryPageSlots(pages,inventoryUI.page);
    const buttons=['<button type="button" class="inv-page-arrow" data-inv-page="'+(inventoryUI.page-1)+'" aria-label="Previous page" '+(inventoryUI.page===1?'disabled':'')+'>‹</button>'];
    visible.forEach(p=>{
      if(p==='…'){
        buttons.push('<span class="inv-page-dots" aria-hidden="true">…</span>');
        return;
      }
      buttons.push('<button type="button" data-inv-page="'+p+'" aria-label="Page '+p+'" '+(p===inventoryUI.page?'class="active" aria-current="page"':'')+'>'+p+'</button>');
    });
    buttons.push('<button type="button" class="inv-page-arrow" data-inv-page="'+(inventoryUI.page+1)+'" aria-label="Next page" '+(inventoryUI.page===pages?'disabled':'')+'>›</button>');
    $('inventoryPageControls').innerHTML=buttons.join('');
    $('inventoryFilterSummary').textContent=inventoryUI.group!=='none'?'Grouped by '+(inventoryUI.group==='status'?'stock status':'unit'):'';
    renderBatchEditors();
  }
  // Both editors are independent. The existing replenish/transfer backend already
  // accepts and atomically records multiple {ingredientId,qty} items.
  const batchEditors={
    replenish:{items:new Map(),checked:new Set(),clipboard:null,query:'',anchorId:null},
    transfer:{items:new Map(),checked:new Set(),clipboard:null,query:'',anchorId:null}
  };
  function batchSource(id){
    return (state.inventory||[]).find(i=>Number(i.id)===Number(id))||null;
  }
  function batchUom(ingredient){return String(ingredient?.uom||'unit').toUpperCase();}
  function batchFail(kind,message){
    const el=$(kind+'BatchError');
    el.textContent=message||'';
    el.hidden=!message;
    if(message)toast(message);
  }
  function batchAddMany(kind,ids){
    const editor=batchEditors[kind];
    if(!editor)return;
    let count=0;
    for(const raw of ids){
      const id=Number(raw),ingredient=batchSource(id);
      if(!Number.isSafeInteger(id)||id<=0||!ingredient||editor.items.has(id))continue;
      if(editor.items.size>=150){batchFail(kind,'A maximum of 150 ingredients can be added in one submission.');break;}
      editor.items.set(id,'');
      count++;
    }
    editor.checked.clear();editor.anchorId=null;
    if(count)batchFail(kind,'');
    renderBatchEditors();
  }
  function batchClear(kind){
    const editor=batchEditors[kind];
    if(!editor)return;
    editor.items.clear();editor.checked.clear();editor.clipboard=null;editor.anchorId=null;
    batchFail(kind,'');
    renderBatchEditors();
  }
  function batchPickerItems(kind){
    const editor=batchEditors[kind],q=normalize(editor.query.trim());
    return (state.inventory||[]).filter(i=>!q||normalize(
      [inventoryDisplayName(i),i.name,i.code,i.uom].join(' ')
    ).includes(q)).sort((a,b)=>inventoryDisplayName(a).localeCompare(inventoryDisplayName(b),undefined,{sensitivity:'base',numeric:true}));
  }
  function renderBatchEditors(){
    for(const kind of ['replenish','transfer']){
      const editor=batchEditors[kind],ingredients=state.inventory||[],allIds=new Set(ingredients.map(i=>Number(i.id)));
      for(const id of [...editor.checked])if(!allIds.has(id))editor.checked.delete(id);
      // A row is retained if a catalog item is archived while the form is open.
      // Submission will reject it until removed; do not silently change the order.
      const picker=batchPickerItems(kind);
      $(kind+'IngredientPicker').innerHTML=picker.map(i=>{
        const id=Number(i.id),isAdded=editor.items.has(id);
        return '<div class="inv-picker-item'+(isAdded?' is-added':'')+(editor.checked.has(id)?' is-selected':'')+'" draggable="true" data-batch-ingredient="'+id+'" title="Drag to quantity editor or long-press to select">'+
          '<input type="checkbox" data-batch-check="'+id+'" aria-label="Select '+esc(inventoryDisplayName(i))+'" '+(editor.checked.has(id)?'checked':'')+'>'+
          '<span class="inv-picker-grip" aria-hidden="true">⠿</span>'+
          '<span class="inv-picker-item-name"><strong>'+esc(inventoryDisplayName(i))+'</strong><small>'+esc(batchUom(i))+' · '+num(i.stock)+' available</small></span>'+
          '<button type="button" data-batch-add="'+id+'" class="inv-picker-quickadd" '+(isAdded?'disabled':'')+' aria-label="Add '+esc(inventoryDisplayName(i))+'">'+(isAdded?'Added':'＋ Add')+'</button></div>';
      }).join('')||'<p class="inv-picker-empty">No matching ingredients.</p>';
      $(kind+'CheckedCount').textContent=editor.checked.size+' selected';
      $(kind+'SelectionCount').textContent=editor.items.size+' ingredient'+(editor.items.size===1?'':'s');
      $(kind+'AddSelected').disabled=!editor.checked.size;
      const selectedIds=[...editor.items.keys()];
      $(kind+'BatchRows').innerHTML=selectedIds.map((id,index)=>{
        const ing=batchSource(id),name=ing?inventoryDisplayName(ing):'Unavailable ingredient #'+id;
        const uom=batchUom(ing),amount=editor.items.get(id);
        return '<div class="inv-batch-row'+(!ing?' is-missing':'')+'" data-batch-row="'+id+'">'+
          '<span class="inv-batch-row-number">'+(index+1)+'</span>'+
          '<div class="inv-batch-row-label"><strong>'+esc(name)+'</strong><small>'+esc(uom)+(ing&&kind==='transfer'?' · on hand: '+num(ing.stock):'')+'</small></div>'+
          '<label class="inv-batch-quantity"><span class="inv-sr-only">Quantity for '+esc(name)+'</span>'+
          '<input type="number" inputmode="decimal" min="0.000001" step="any" placeholder="0" data-batch-qty="'+id+'" value="'+esc(amount)+'" aria-label="Quantity for '+esc(name)+' in '+esc(uom)+'" required>'+
          '<span>'+esc(uom)+'</span></label>'+
          '<button type="button" class="inv-batch-copy" data-batch-copy="'+id+'" title="Copy this quantity" aria-label="Copy quantity for '+esc(name)+'">Copy</button>'+
          '<button type="button" class="inv-batch-remove" data-batch-remove="'+id+'" title="Remove ingredient" aria-label="Remove '+esc(name)+'">×</button></div>';
      }).join('')||'<div class="inv-drop-placeholder"><span class="inv-drop-symbol" aria-hidden="true">⇣</span><strong>Drop ingredients here</strong><small>Drag from the list or tap Add to build a batch.</small></div>';
      const cb=editor.clipboard;
      $(kind+'CopiedHint').textContent=cb==null?'Copy a quantity from any row.':
        'Copied '+String(cb.qty)+' '+cb.uom+' · paste numeric amount into each row’s own unit.';
      $(kind+'PasteAll').disabled=cb==null||![...editor.items.values()].some(value=>String(value??'').trim()==='');
      const allVisible=picker.length>0&&picker.every(i=>editor.checked.has(Number(i.id)));
      $(kind+'SelectAll').textContent=allVisible?'Deselect all':'Select all';
    }
  }
  function batchPayload(kind){
    const editor=batchEditors[kind];
    if(!editor.items.size)throw new Error('Add at least one ingredient to the quantity editor.');
    if(editor.items.size>150)throw new Error('Use at most 150 ingredients per batch.');
    const items=[];
    for(const [id,value] of editor.items.entries()){
      const ingredient=batchSource(id);
      if(!ingredient)throw new Error('An ingredient is no longer available. Remove it and try again.');
      if(String(value).trim()==='')throw new Error('Enter a quantity for '+inventoryDisplayName(ingredient)+'.');
      const qty=Number(value);
      if(!Number.isFinite(qty)||qty<=0)throw new Error('Enter a positive quantity for '+inventoryDisplayName(ingredient)+'.');
      if(kind==='transfer'&&qty>Number(ingredient.stock)+1e-9)
        throw new Error('Not enough '+inventoryDisplayName(ingredient)+' stock (available: '+num(ingredient.stock)+' '+batchUom(ingredient)+').');
      items.push({ingredientId:id,qty});
    }
    return items;
  }
  function initBatchEditors(){
    for(const kind of ['replenish','transfer']){
      const editor=batchEditors[kind],picker=$(kind+'IngredientPicker'),rows=$(kind+'BatchRows'),drop=$(kind+'BatchDropZone');
      $(kind+'BatchSearch').addEventListener('input',e=>{
        editor.query=e.target.value;
        // The search box is outside the rendered picker, so typing is uninterrupted.
        renderBatchEditors();
      });
      // Shift selects or deselects a contiguous range in the filtered picker.
      function selectPickerRange(id,select,shift){
        if(!batchSource(id))return;
        const visible=batchPickerItems(kind).map(i=>Number(i.id));
        const anchor=visible.indexOf(editor.anchorId),target=visible.indexOf(id);
        const ids=shift&&anchor>=0&&target>=0?
          visible.slice(Math.min(anchor,target),Math.max(anchor,target)+1):[id];
        ids.forEach(itemId=>{if(select)editor.checked.add(itemId);else editor.checked.delete(itemId);});
        if(!shift||anchor<0)editor.anchorId=id;
        // Update DOM in place. Rebuilding while a finger is held can cancel
        // mobile pointer movement and break long-press range highlighting.
        picker.querySelectorAll('[data-batch-ingredient]').forEach(row=>{
          const rowId=Number(row.dataset.batchIngredient),isChecked=editor.checked.has(rowId);
          row.classList.toggle('is-selected',isChecked);
          const checkbox=row.querySelector('[data-batch-check]');
          if(checkbox)checkbox.checked=isChecked;
        });
        $(kind+'CheckedCount').textContent=editor.checked.size+' selected';
        $(kind+'AddSelected').disabled=!editor.checked.size;
        $(kind+'SelectAll').textContent=visible.length&&visible.every(rowId=>editor.checked.has(rowId))?'Deselect all':'Select all';
      }
      let hold=null,suppressRowClick=false;
      function stopHold(){
        if(!hold)return;
        clearTimeout(hold.timer);
        if(hold.active){
          suppressRowClick=true;
          setTimeout(()=>{suppressRowClick=false;},180);
        }
        hold=null;
      }
      function moveHold(e){
        if(!hold)return;
        if(!hold.active&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>12){stopHold();return;}
        if(!hold.active)return;
        if(e.cancelable)e.preventDefault();
        const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-batch-ingredient]');
        if(!target||!picker.contains(target))return;
        const nextId=Number(target.dataset.batchIngredient);
        if(nextId!==hold.lastId){
          hold.lastId=nextId;
          selectPickerRange(nextId,true,true);
        }
      }
      picker.addEventListener('pointerdown',e=>{
        if(e.pointerType==='mouse'&&e.button!==0)return;
        const row=e.target.closest('[data-batch-ingredient]');
        if(!row||e.target.closest('button,input,.inv-picker-grip'))return;
        stopHold();
        const id=Number(row.dataset.batchIngredient);
        hold={id,lastId:id,x:e.clientX,y:e.clientY,active:false,timer:null,pointerId:e.pointerId};
        hold.timer=setTimeout(()=>{
          if(!hold||hold.pointerId!==e.pointerId)return;
          hold.active=true;
          // A long-press selects the row; sliding adds the range.
          selectPickerRange(id,true,false);
        },500);
      });
      document.addEventListener('pointermove',e=>{if(hold&&e.pointerId===hold.pointerId)moveHold(e);});
      document.addEventListener('pointerup',e=>{if(hold&&e.pointerId===hold.pointerId)stopHold();});
      document.addEventListener('pointercancel',e=>{if(hold&&e.pointerId===hold.pointerId)stopHold();});
      picker.addEventListener('touchmove',e=>{if(hold?.active&&e.cancelable)e.preventDefault();},{passive:false});
      picker.addEventListener('click',e=>{
        const input=e.target.closest('[data-batch-check]');
        if(input){
          const id=Number(input.dataset.batchCheck);
          selectPickerRange(id,input.checked,e.shiftKey);
          return;
        }
        if(suppressRowClick&&e.target.closest('[data-batch-ingredient]')){
          e.preventDefault();return;
        }
        const add=e.target.closest('[data-batch-add]');
        if(add)batchAddMany(kind,[Number(add.dataset.batchAdd)]);
      });
      $(kind+'SelectAll').addEventListener('click',()=>{
        const visible=batchPickerItems(kind).map(i=>Number(i.id));
        const all=visible.length&&visible.every(id=>editor.checked.has(id));
        for(const id of visible){if(all)editor.checked.delete(id);else editor.checked.add(id);}
        editor.anchorId=null;
        renderBatchEditors();
      });
      $(kind+'AddSelected').addEventListener('click',()=>batchAddMany(kind,[...editor.checked]));
      picker.addEventListener('dragstart',e=>{
        const row=e.target.closest('[data-batch-ingredient]');
        if(!row||!e.dataTransfer)return;
        const dragged=Number(row.dataset.batchIngredient);
        const ids=editor.checked.has(dragged)?[...editor.checked]:[dragged];
        e.dataTransfer.effectAllowed='copy';
        e.dataTransfer.setData('application/x-donmac-stock-batch',JSON.stringify({kind,ids}));
        e.dataTransfer.setData('text/plain','Ingredient selection');
        row.classList.add('is-dragging');
      });
      picker.addEventListener('dragend',e=>e.target.closest('[data-batch-ingredient]')?.classList.remove('is-dragging'));
      drop.addEventListener('dragover',e=>{e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='copy';drop.classList.add('is-dragover');});
      drop.addEventListener('dragleave',e=>{if(!drop.contains(e.relatedTarget))drop.classList.remove('is-dragover');});
      drop.addEventListener('drop',e=>{
        e.preventDefault();drop.classList.remove('is-dragover');
        try{
          const raw=e.dataTransfer?.getData('application/x-donmac-stock-batch');
          if(!raw)return;
          const payload=JSON.parse(raw);
          if(payload.kind!==kind||!Array.isArray(payload.ids))return;
          batchAddMany(kind,payload.ids.slice(0,150));
        }catch(_){batchFail(kind,'Unable to add dragged ingredients. Use the Add button instead.');}
      });
      rows.addEventListener('input',e=>{
        const input=e.target.closest('[data-batch-qty]');if(!input)return;
        const id=Number(input.dataset.batchQty);
        if(editor.items.has(id)){editor.items.set(id,input.value);batchFail(kind,'');}
      });
      rows.addEventListener('click',e=>{
        const remove=e.target.closest('[data-batch-remove]');
        if(remove){editor.items.delete(Number(remove.dataset.batchRemove));renderBatchEditors();return;}
        const copy=e.target.closest('[data-batch-copy]');
        if(!copy)return;
        const id=Number(copy.dataset.batchCopy),raw=editor.items.get(id),ingredient=batchSource(id);
        if(raw===undefined||String(raw).trim()===''||!Number.isFinite(Number(raw))||Number(raw)<=0){
          batchFail(kind,'Enter a positive quantity before copying.');return;
        }
        editor.clipboard={qty:Number(raw),uom:batchUom(ingredient)};
        batchFail(kind,'');renderBatchEditors();
      });
      $(kind+'PasteAll').addEventListener('click',()=>{
        if(!editor.clipboard)return;
        const qty=String(editor.clipboard.qty);
        let filled=0;
         for(const [id,current] of editor.items.entries()){
           if(String(current??'').trim()!=='')continue;
           editor.items.set(id,qty);filled++;
         }
        batchFail(kind,'');
        renderBatchEditors();
        // Units intentionally remain unchanged: e.g. 2 kg and 2 L, not conversion.
        toast(filled?'Filled '+filled+' empty ingredient '+(filled===1?'quantity':'quantities')+' with '+qty+'. Existing values preserved.':'No empty quantities to fill; existing values preserved.');
      });
      $(kind+'ClearTray').addEventListener('click',()=>batchClear(kind));
    }
    renderBatchEditors();
  }
  function setupInventoryRedesign(){
    $('inventorySearch').addEventListener('input',()=>{inventoryUI.page=1;renderInventory();});
    for(const [id,field] of [['inventoryGroupBy','group'],['inventorySortBy','sort'],['inventoryStatusFilter','status']]){
      $(id).addEventListener('change',e=>{inventoryUI[field]=e.target.value;inventoryUI.page=1;renderInventory();});
    }
    $('inventoryPageControls').addEventListener('click',e=>{
      const b=e.target.closest('button[data-inv-page]');if(!b||b.disabled)return;
      // Retain the pager's viewport position as the table grows or shrinks.
      const pager=$('inventoryPageControls');
      const before=pager.getBoundingClientRect().top;
      let scroller=pager.parentElement;
      while(scroller&&scroller!==document.body){
        if(/^(auto|scroll|overlay)$/.test(getComputedStyle(scroller).overflowY)&&
           scroller.scrollHeight>scroller.clientHeight)break;
        scroller=scroller.parentElement;
      }
      if(!scroller||scroller===document.body)scroller=document.scrollingElement||document.documentElement;
      const anchor=scroller.style.getPropertyValue('overflow-anchor');
      const priority=scroller.style.getPropertyPriority('overflow-anchor');
      scroller.style.setProperty('overflow-anchor','none','important');
      try{
        inventoryUI.page=Math.max(1,Number(b.dataset.invPage)||1);
        renderInventory();
        const delta=pager.getBoundingClientRect().top-before;
        if(Number.isFinite(delta)&&Math.abs(delta)>.5){
          scroller.scrollTo({top:Math.max(0,scroller.scrollTop+delta),behavior:'instant'});
        }
        if(e.detail===0)pager.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
      }finally{
        if(anchor)scroller.style.setProperty('overflow-anchor',anchor,priority);
        else scroller.style.removeProperty('overflow-anchor');
      }
    });
    $('inventoryNewIngredient').addEventListener('click',()=>{
      if(state.user?.role!=='Admin')return;
      switchView('catalog');
      activateAdminTab('ingredients');
      clearIngredientForm();
      $('ingredientName').focus({preventScroll:true});
      $('admin-ingredients').scrollIntoView?.({block:'start',behavior:'smooth'});
    });
    let openOperation=null;
    function operation(which){
      openOperation=which;
      const replenish=which==='replenish',transfer=which==='transfer';
      $('replenishForm').classList.toggle('hidden',!replenish);
      $('transferForm').classList.toggle('hidden',!transfer);
      $('replenishForm').parentElement?.classList.toggle('is-open',!!which);
      for(const [id,on] of [['inventoryReplenishTab',replenish],['inventoryTransferTab',transfer]]){
        const button=$(id);
        button.classList.toggle('active',on);
        button.setAttribute('aria-pressed',String(on));
        button.setAttribute('aria-expanded',String(on));
        button.closest('.inv-operation-card')?.classList.toggle('active',on);
      }
    }
    closeTransferEditorIfOpen=()=>{
      if(openOperation==='transfer')operation(null);
    };
    $('inventoryReplenishTab').addEventListener('click',()=>{
      operation(openOperation==='replenish'?null:'replenish');
    });
    $('inventoryTransferTab').addEventListener('click',()=>{
      if(state.subscription?.plan!=='BUSINESS'){
        if(state.user?.role==='Admin')toast('Transfer Inventory requires an approved Business plan. Request an update through Account Settings.');
        else openPlanUpgrade();
        return;
      }
      operation(openOperation==='transfer'?null:'transfer');
      if(openOperation==='transfer')loadTransferBranches().catch(err=>toast(err.message));
    });
    operation(null);
    initBatchEditors();
  }
  setupInventoryRedesign();
  const auditUI={groups:[],expanded:new Set(),page:1,pageSize:10,query:'',type:'all'};
  function groupInventoryMovements(rows){
    const groups=[],byReference=new Map();
    let previousLegacy=null;
    for(const x of rows){
      const type=String(x.type||'UNKNOWN'),ref=String(x.reference||'').trim();
      let group;
      if(ref){
        const key=type+'|'+ref;
        group=byReference.get(key);
        if(!group){
          group={key,type,reference:ref,createdAt:x.createdAt,id:Number(x.id),items:[],branch:x.branch,receivedBy:x.receivedBy,deliveredBy:x.deliveredBy,remarks:x.remarks,createdBy:x.createdBy};
          byReference.set(key,group);groups.push(group);
        }
        previousLegacy=null;
      }else{
        // Historical batches lack references. Merge only adjacent records with
        // matching metadata within two seconds; never hide individual movements.
        const previous=previousLegacy?.row;
        const close=previous&&Math.abs(new Date(previous.createdAt)-new Date(x.createdAt))<=2000;
        const adjacent=previous&&Number(previous.id)-Number(x.id)===1;
        const same=previous&&['type','createdBy','branch','receivedBy','deliveredBy','remarks'].every(k=>String(previous[k]||'')===String(x[k]||''));
        const distinct=previousLegacy&&!previousLegacy.group.items.some(item=>String(item.ingredient)===String(x.ingredient));
        if(close&&adjacent&&same&&distinct)group=previousLegacy.group;
        else{
          group={key:'legacy-'+x.id,type,reference:'',createdAt:x.createdAt,id:Number(x.id),items:[],branch:x.branch,receivedBy:x.receivedBy,deliveredBy:x.deliveredBy,remarks:x.remarks,createdBy:x.createdBy};
          groups.push(group);
        }
        previousLegacy={row:x,group};
      }
      group.items.push(x);
      if(new Date(x.createdAt)>new Date(group.createdAt))group.createdAt=x.createdAt;
    }
    return groups.sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)||b.id-a.id);
  }
  function renderMovements(){
    const query=normalize(auditUI.query),all=auditUI.groups;
    const groupType=g=>{
      const value=String(g.type||'').toUpperCase();
      if(value==='SALE'||value==='LIVE_SALE')return 'sale';
      if(value==='SALE_REVERSAL'||value==='LIVE_SALE_REVERSAL')return 'reversal';
      if(value==='REPLENISH')return 'replenish';
      if(value==='TRANSFER')return 'transfer';
      return 'other';
    };
    const filtered=all.filter(g=>(auditUI.type==='all'||groupType(g)===auditUI.type)&&
      (!query||normalize([
        g.type,g.reference,g.branch,g.deliveredBy,g.receivedBy,g.remarks,g.createdBy,
        formatDateTime(g.createdAt),...g.items.map(i=>i.ingredient)
      ].join(' ')).includes(query)));
    const pages=Math.max(1,Math.ceil(filtered.length/auditUI.pageSize));
    auditUI.page=Math.max(1,Math.min(pages,auditUI.page));
    const first=(auditUI.page-1)*auditUI.pageSize;
    const visible=filtered.slice(first,first+auditUI.pageSize);
    $('movementBody').innerHTML=visible.map(g=>{
      const expanded=auditUI.expanded.has(g.key),safeType=g.type.toLowerCase().replace(/[^a-z_]/g,'-');
      const label=g.reference||(
        g.type==='REPLENISH'?'Replenishment':
        g.type==='TRANSFER'?'Stock transfer':g.type==='SALE'?'Sale':'Inventory adjustment');
      const destination=g.branch||g.deliveredBy||g.receivedBy||'—';
      const summary='<tr class="inv-audit-row'+(expanded?' is-expanded':'')+'">'+
        '<td>'+esc(formatDateTime(g.createdAt))+'</td>'+
        '<td><span class="inv-audit-type type-'+esc(safeType)+'">'+esc(g.type.replaceAll('_',' '))+'</span></td>'+
        '<td class="inv-audit-reference" title="'+esc(label)+'">'+esc(label)+'</td>'+
        '<td class="num">'+g.items.length+' item'+(g.items.length===1?'':'s')+'</td>'+
        '<td>'+esc(destination)+'</td>'+
        '<td>'+esc(g.createdBy||'—')+'</td>'+
        '<td><button type="button" class="inv-audit-view" data-audit-toggle="'+esc(g.key)+'" aria-expanded="'+expanded+'" aria-label="'+(expanded?'Collapse':'View')+' '+esc(label)+' ingredient breakdown">'+(expanded?'▾ Hide':'▸ View')+'</button></td></tr>';
      if(!expanded)return summary;
      const details=g.items.map(i=>
        '<tr><td><strong>'+esc(i.ingredient)+'</strong></td>'+
        '<td class="num '+(Number(i.quantityChange)<0?'stock-low':'stock-ok')+'">'+
        (Number(i.quantityChange)>0?'+':'')+num(i.quantityChange)+'</td>'+
        '<td class="num" title="'+esc(i.soldQuantity!=null?'Purchased item quantity'+(i.quantityEstimated?' (estimated using receipt items)':''):'Stock movement quantity')+'">'+
        (i.quantityEstimated?'≈':'')+num(i.quantity??Math.abs(Number(i.quantityChange)))+'</td>'+
        '<td class="num" title="'+esc(i.costEstimated?'Estimated from this branch’s recorded sale cost and current recipes':'Checkout-time branch ingredient cost')+'">'+
        (i.cost==null?'—':(i.costEstimated?'≈':'')+peso(i.cost))+'</td>'+
        '<td class="num">'+num(i.balanceAfter)+'</td></tr>'
      ).join('');
      const impact=g.type==='LIVE_SALE'&&g.items.some(i=>i.cost!=null)?
        g.items.reduce((sum,i)=>sum+Number(i.cost||0),0):null;
      const costEstimated=g.items.some(i=>i.costEstimated);
      const metadata=[
        impact==null?'':'<span><b>Ingredient cost for this sale:</b> '+
         (costEstimated?'≈':'')+peso(impact)+(costEstimated?' · historical allocation':'')+'</span>',
        g.reference?'<span><b>Reference:</b> '+esc(g.reference)+'</span>':'',
        g.branch?'<span><b>Destination:</b> '+esc(g.branch)+'</span>':'',
        g.deliveredBy?'<span><b>Delivered by:</b> '+esc(g.deliveredBy)+'</span>':'',
        g.receivedBy?'<span><b>Received by:</b> '+esc(g.receivedBy)+'</span>':'',
        g.remarks?'<span><b>Remarks:</b> '+esc(g.remarks)+'</span>':''
      ].filter(Boolean).join('');
      return summary+'<tr class="inv-audit-details-row"><td colspan="7"><div class="inv-audit-detail-panel">'+
        '<div class="inv-audit-detail-title">Ingredient breakdown ('+g.items.length+')</div>'+
        '<div class="inv-audit-details-table-wrap"><table class="inv-audit-inner-table"><thead><tr><th>Ingredient</th><th class="num">Change</th><th class="num">Quantity</th><th class="num">Cost</th><th class="num">Balance after</th></tr></thead><tbody>'+
        details+'</tbody></table></div>'+(metadata?'<div class="inv-audit-meta">'+metadata+'</div>':'')+
        '</div></td></tr>';
    }).join('')||'<tr><td colspan="7" class="inv-audit-empty">'+(all.length?'No transactions match your search.':'No inventory movements recorded yet.')+'</td></tr>';
    $('auditPageInfo').textContent=filtered.length?
      'Showing '+(first+1)+'–'+Math.min(filtered.length,first+auditUI.pageSize)+' of '+filtered.length+' transactions':
      'Showing 0 transactions';
    $('movementResultCount').textContent=filtered.length+' of '+all.length+' movement'+(all.length===1?'':'s');
    $('auditPageControls').innerHTML='<button type="button" data-audit-page="'+(auditUI.page-1)+'" '+(auditUI.page===1?'disabled':'')+' aria-label="Previous audit page">‹</button>'+
      '<span>Page '+auditUI.page+' of '+pages+'</span>'+
      '<button type="button" data-audit-page="'+(auditUI.page+1)+'" '+(auditUI.page===pages?'disabled':'')+' aria-label="Next audit page">›</button>';
  }

  let incomingRequestSequence=0;
  const incomingUI={requests:[],page:1,pageSize:10,query:'',status:'all'};
  function renderIncomingSupplies(){
    const list=$('incomingSupplyList');if(!list)return;
    const q=incomingUI.query.trim().toLowerCase(),status=incomingUI.status;
    const filtered=incomingUI.requests.filter(x=>{
      if(status!=='all'&&x.status!==status)return false;
      if(!q)return true;
      return [x.id,x.kind,x.status,x.source,x.sourceBranchName,x.destinationBranchName,
        x.requestedBy,x.expectedDeliverer,x.remarks,...(x.items||[]).map(i=>i.name)]
        .some(v=>String(v||'').toLowerCase().includes(q));
    });
    const pages=Math.max(1,Math.ceil(filtered.length/incomingUI.pageSize));
    incomingUI.page=Math.max(1,Math.min(pages,incomingUI.page));
    const offset=(incomingUI.page-1)*incomingUI.pageSize;
    const rows=filtered.slice(offset,offset+incomingUI.pageSize);
    const statusBadge=x=>'<span class="inv-request-status status-'+esc(String(x).toLowerCase())+'">'+esc(x)+'</span>';
    list.innerHTML=rows.length?'<div class="inv-incoming-table-wrap"><table class="inv-incoming-table">'+
      '<thead><tr><th>Request</th><th>From / To</th><th>Requested By</th><th>Items</th>'+
      '<th>Requested</th><th>Status</th><th>Actions</th></tr></thead><tbody>'+
      rows.map(x=>{
        const id=Number(x.id),inbound=!!x.inbound;
        const title=x.kind==='TRANSFER'?'Branch Transfer':'Legacy Supplier Request';
        const direction=(inbound?'From: ':'To: ')+(inbound?x.source:x.destinationBranchName);
        const items=(x.items||[]).map(i=>'<div class="inv-request-item"><span>'+esc(i.name)+
          '</span><strong>'+num(i.qty)+' '+esc(i.uom)+'</strong></div>').join('');
        const details='<details class="inv-request-details"><summary>View items & details</summary>'+
          '<div class="inv-request-detail-box"><p><b>Type:</b> '+esc(title)+' #'+id+'</p>'+
          '<p><b>Origin:</b> '+esc(x.source||'—')+'</p>'+
          '<p><b>Destination:</b> '+esc(x.destinationBranchName||'—')+'</p>'+
          '<p><b>Expected deliverer:</b> '+esc(x.expectedDeliverer||'Not specified')+'</p>'+
          (x.deliveredBy?'<p><b>Delivered by:</b> '+esc(x.deliveredBy)+'</p>':'')+
          (x.remarks?'<p><b>Notes:</b> '+esc(x.remarks)+'</p>':'')+
          '<div class="inv-request-item-list">'+items+'</div></div></details>';
        let actions=x.canRespond?
          '<div class="inv-table-actions"><button type="button" class="primary" data-incoming-action="accept" data-incoming-id="'+id+'">Accept</button>'+
          '<button type="button" class="inv-reject" data-incoming-action="reject" data-incoming-id="'+id+'">Reject</button></div>':
          x.canReceive?'<div class="inv-table-actions inv-table-receive"><input aria-label="Who delivered this stock?" data-incoming-delivered="'+id+'" maxlength="150" placeholder="Delivered by…" />'+
          '<button class="primary" type="button" data-incoming-action="receive" data-incoming-id="'+id+'">Receive Stock</button></div>':
          '<span class="inv-request-no-action">—</span>';
        if(x.status==='ACCEPTED'&&!inbound)actions='<span class="inv-request-no-action">Awaiting receipt</span>';
        return'<tr><td><strong>#'+id+'</strong><small>'+esc(title)+'</small>'+details+'</td>'+
          '<td>'+esc(direction)+'</td><td>'+esc(x.requestedBy||'Unknown')+'</td>'+
          '<td>'+Number((x.items||[]).length)+' ingredient(s)</td>'+
          '<td>'+esc(x.requestedAt?formatDateTime(x.requestedAt):'—')+'</td>'+
          '<td>'+statusBadge(x.status)+'</td><td>'+actions+'</td></tr>';
      }).join('')+'</tbody></table></div>':
      '<p class="inv-incoming-empty">No supply requests match these filters.</p>';
    $('incomingSupplyCount').textContent=filtered.length?'Showing '+(offset+1)+'–'+Math.min(offset+rows.length,filtered.length)+' of '+filtered.length+' requests':'0 requests';
    $('incomingSupplyPages').innerHTML=pages>1?
      '<button type="button" data-incoming-page="'+(incomingUI.page-1)+'" '+(incomingUI.page<=1?'disabled':'')+'>Previous</button>'+
      '<span>Page '+incomingUI.page+' of '+pages+'</span>'+
      '<button type="button" data-incoming-page="'+(incomingUI.page+1)+'" '+(incomingUI.page>=pages?'disabled':'')+'>Next</button>':'';
  }
  async function loadIncomingSupplies(){
    const list=$('incomingSupplyList');
    if(!list||!state.user)return;
    const branchId=selectedInventoryBranch(),seq=++incomingRequestSequence;
    if(!branchId){list.innerHTML='<p class="inv-incoming-empty">Choose an inventory branch.</p>';return;}
    try{
      const response=await api('/api/inventory/incoming?branchId='+encodeURIComponent(branchId));
      if(seq!==incomingRequestSequence||selectedInventoryBranch()!==branchId)return;
      incomingUI.requests=response.requests||[];
      renderIncomingSupplies();
    }catch(err){
      if(seq!==incomingRequestSequence)return;
      list.innerHTML='<p class="inv-incoming-empty">Unable to load incoming requests: '+esc(err.message)+'</p>';
    }
  }
  $('incomingSupplySearch')?.addEventListener('input',event=>{incomingUI.query=event.target.value;incomingUI.page=1;renderIncomingSupplies();});
  $('incomingSupplyFilter')?.addEventListener('change',event=>{incomingUI.status=event.target.value;incomingUI.page=1;renderIncomingSupplies();});
  $('incomingSupplyPages')?.addEventListener('click',event=>{
    const b=event.target.closest('button[data-incoming-page]');if(!b||b.disabled)return;
    incomingUI.page=Number(b.dataset.incomingPage)||1;renderIncomingSupplies();
  });
  $('incomingSupplyRefresh')?.addEventListener('click',()=>loadIncomingSupplies());
  $('incomingSupplyList')?.addEventListener('click',async event=>{
    const button=event.target.closest('button[data-incoming-action]');
    if(!button||button.disabled)return;
    const requestId=Number(button.dataset.incomingId),action=button.dataset.incomingAction;
    if(!requestId||!['accept','reject','receive'].includes(action))return;
    if(action==='reject'&&!await window.donmacPrompt.confirm('Reject incoming supply #'+requestId+'? No stock will be changed.'))return;
    const deliveredBy=action==='receive'?
      $('incomingSupplyList').querySelector('input[data-incoming-delivered="'+requestId+'"]')?.value.trim():'';
    if(action==='receive'&&!deliveredBy){toast('Enter who delivered the incoming supplies.');return;}
    await withActionLock('incoming:'+requestId,async()=>{
      button.disabled=true;
      try{
        const result=await api('/api/inventory/incoming/'+requestId+'/'+action,{
          method:'POST',body:action==='receive'?{deliveredBy}:{}
        });
        toast(result.message||'Incoming supply #'+requestId+' updated: '+result.status);
        await loadInventory();
      }catch(err){toast(err.message);button.disabled=false;}
    });
  });

  async function loadMovements(){
    if(state.user?.role!=='Admin'){
      auditUI.groups=[];auditUI.expanded.clear();auditUI.page=1;
      $('movementBody').replaceChildren();
      $('auditPageControls').replaceChildren();
      $('auditPageInfo').textContent='';
      return;
    }
    try{
      const d=await api('/api/inventory/movements?limit=1000&branchId='+encodeURIComponent(selectedInventoryBranch()));
      if(state.user?.role!=='Admin')return;
      auditUI.groups=groupInventoryMovements(Array.isArray(d.items)?d.items:[]);
      renderMovements();
    }catch(err){
      console.error('Inventory audit failed:',err);
      $('movementBody').innerHTML='<tr><td colspan="7" class="inv-audit-empty">Could not load inventory movements. Use Refresh to retry.</td></tr>';
      $('auditPageInfo').textContent='Audit unavailable';
      $('auditPageControls').innerHTML='';
      toast('Inventory audit: '+err.message);
    }
  }
  $('movementSearch').addEventListener('input',e=>{auditUI.query=e.target.value;auditUI.page=1;renderMovements();});
  $('movementTypeFilter').addEventListener('change',e=>{auditUI.type=e.target.value;auditUI.page=1;renderMovements();});
  $('movementBody').addEventListener('click',e=>{
    const button=e.target.closest('[data-audit-toggle]');
    if(!button)return;
    const key=button.dataset.auditToggle;
    if(auditUI.expanded.has(key))auditUI.expanded.delete(key);else auditUI.expanded.add(key);
    renderMovements();
  });
  $('auditPageControls').addEventListener('click',e=>{
    const button=e.target.closest('[data-audit-page]');
    if(!button||button.disabled)return;
    auditUI.page=Number(button.dataset.auditPage)||1;
    renderMovements();
  });
  $('refreshMovements').onclick=loadMovements;
  let replenishmentRequestId=null;
  function refreshReplenishmentMode(){
    const initial=$('replenishEntryType').value==='INITIAL_STOCK';
    const source=$('supplySourceLabel'),remarks=$('replenishRemarks');
    if(initial){
      source.value='Initial Stock by Admin. Do not edit.';
      remarks.value='Opening Stocks by Admin. Do not edit.';
      source.readOnly=true;remarks.readOnly=true;
      source.setAttribute('aria-readonly','true');remarks.setAttribute('aria-readonly','true');
    }else{
      source.readOnly=false;remarks.readOnly=false;
      source.removeAttribute('aria-readonly');remarks.removeAttribute('aria-readonly');
      if(source.value==='Initial Stock by Admin. Do not edit.')source.value='';
      if(remarks.value==='Opening Stocks by Admin. Do not edit.')remarks.value='';
    }
    source.placeholder=initial?'Initial Stock by Admin. Do not edit.':'Supplier or delivery source';
    $('replenishEntryHint').textContent=initial?
      'Opening balance: only ingredients currently at zero can be initialized. Stock posts immediately without Accept/Reject.':
      'External supplier delivery: add to existing branch stock immediately. Branch-to-branch transfers still require acceptance and receipt.';
    $('replenishSaveButton').textContent=initial?'Save Initial Stock':'Add Supplier Stock';
  }
  $('replenishEntryType')?.addEventListener('change',()=>{replenishmentRequestId=null;refreshReplenishmentMode();});
  refreshReplenishmentMode();
  $('replenishForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget;let items;
    try{
      if(!$('supplySourceLabel').value.trim())throw new Error('Enter the opening-stock source or supplier.');
      if(Number($('replenishReceivingBranch').value)!==selectedInventoryBranch())
        throw new Error('Select the receiving branch before choosing its ingredients.');
      items=batchPayload('replenish');batchFail('replenish','');
    }catch(err){batchFail('replenish',err.message);return;}
    await withFormLock(form,async()=>{
      try{
        if(!replenishmentRequestId)replenishmentRequestId=globalThis.crypto?.randomUUID?.()||
          '00000000-0000-4000-8000-'+Math.random().toString(16).slice(2).padEnd(12,'0').slice(0,12);
        const result=await api('/api/inventory/replenish/direct',{method:'POST',body:{
          items,clientRequestId:replenishmentRequestId,entryType:$('replenishEntryType').value,
          receivingBranchId:Number($('replenishReceivingBranch').value),
          sourceLabel:$('supplySourceLabel').value.trim(),
          remarks:$('replenishRemarks').value.trim()}});
        toast(result.message||'Stock added to the selected branch.');
        replenishmentRequestId=null;
        batchClear('replenish');$('supplySourceLabel').value='';$('replenishRemarks').value='';
        refreshReplenishmentMode();
        await Promise.allSettled([loadInventory(),loadIncomingSupplies()]);
      }catch(err){batchFail('replenish',err.message);}
    });
  });
  $('transferForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(state.subscription?.plan!=='BUSINESS'){
      batchFail('transfer','Business plan required to transfer stock.');return;
    }
    const form=e.currentTarget;let items;
    try{
      const from=Number($('transferSourceBranch').value),to=Number($('transferBranch').value);
      if(!from||!to)throw new Error('Choose the destination branch.');
      if(from!==selectedInventoryBranch())throw new Error('Transfer From must match the active inventory branch.');
      if(from===to)throw new Error('Destination must be another branch.');
      items=batchPayload('transfer');batchFail('transfer','');
    }catch(err){batchFail('transfer',err.message);return;}
    await withFormLock(form,async()=>{
      try{
        const result=await api('/api/inventory/transfer',{method:'POST',body:{
          items,sourceBranchId:selectedInventoryBranch(),destinationBranchId:Number($('transferBranch').value),
          expectedDeliverer:$('transferExpectedDeliverer').value.trim(),
          remarks:$('transferRemarks').value.trim()}});
        toast('Transfer request #'+result.id+' sent to the receiving branch for approval.');
        batchClear('transfer');$('transferExpectedDeliverer').value='';$('transferRemarks').value='';
        await loadIncomingSupplies();
      }catch(err){batchFail('transfer',err.message);}
    });
  });

    const reportUI={request:0,debounce:null,pages:{products:1,promos:1,ingredients:1,transactions:1},ids:{
    products:'reportProductsPagination',promos:'reportPromosPagination',
    ingredients:'reportIngredientsPagination',transactions:'reportTransactionsPagination'
  }};
  // Cashier choices come from recorded sale snapshots, not only active users.
  // This includes previous cashiers in old sales and in deleted transactions.
  const reportCashierUI={selected:new Set(),choices:[],request:0};
  function renderReportCashierChoices(){
    const selected=reportCashierUI.selected;
    $('reportCashierAll').checked=selected.size===0;
    const count=selected.size;
    $('reportCashierSummary').textContent=count===0?'All cashiers'
      :count===1?[...selected][0]:count+' cashiers selected';
    $('reportCashierList').innerHTML=reportCashierUI.choices.map((name,index)=>
      '<label class="report-cashier-option"><input type="checkbox" data-cashier-index="'+
      index+'" '+(selected.has(name)?'checked ':'')+
      '/><span>'+esc(name)+'</span></label>'
    ).join('')||'<p class="report-cashier-empty">No recorded cashiers for this branch yet.</p>';
  }
  async function loadReportCashiers(reset=false){
    if(state.user?.role!=='Admin')return;
    if(reset)reportCashierUI.selected.clear();
    const request=++reportCashierUI.request;
    const q=new URLSearchParams();
    if(state.user?.role==='Admin'&&$('reportBranch').value!=='all')
      q.set('branchId',$('reportBranch').value);
    try{
      const response=await api('/api/reports/cashiers?'+q);
      if(request!==reportCashierUI.request||state.user?.role!=='Admin')return;
      reportCashierUI.choices=(response.cashiers||[]).filter(x=>typeof x==='string');
      const choices=new Set(reportCashierUI.choices);
      for(const chosen of reportCashierUI.selected)
        if(!choices.has(chosen))reportCashierUI.selected.delete(chosen);
      renderReportCashierChoices();
    }catch(err){
      if(request!==reportCashierUI.request||state.user?.role!=='Admin')return;
      $('reportCashierList').innerHTML='<p class="report-cashier-empty">Could not load cashier list.</p>';
      toast('Cashier options: '+err.message);
    }
  }
  $('reportCashierAll').addEventListener('change',()=>{
    reportCashierUI.selected.clear();
    renderReportCashierChoices();
    loadReport();
  });
  $('reportCashierList').addEventListener('change',event=>{
    const field=event.target.closest('input[data-cashier-index]');
    if(!field)return;
    const index=Number(field.dataset.cashierIndex);
    const name=reportCashierUI.choices[index];
    if(!name)return;
    if(field.checked)reportCashierUI.selected.add(name);
    else reportCashierUI.selected.delete(name);
    renderReportCashierChoices();
    loadReport();
  });
  $('reportCashierDone').addEventListener('click',()=>{
    $('reportCashierSelect').open=false;
  });
  function reportPageSlice(kind,items){
    const size=kind==='products'&&window.matchMedia('(max-width:699px)').matches?5:window.DonMacReportPages.PAGE_SIZE;
    const page=window.DonMacReportPages.paginate(items,reportUI.pages[kind],size);
    reportUI.pages[kind]=page.page;
    const make=(number,label,disabled=false,active=false)=>
      '<button type="button" data-report-page="'+number+'" aria-label="'+esc(String(label))+'" '+
      (disabled?'disabled ':'')+(active?'aria-current="page" ':'')+'>'+esc(String(label))+'</button>';
    $(reportUI.ids[kind]).innerHTML=
      '<span class="report-page-info">Showing '+page.from+'–'+page.to+' of '+page.total+' '+
      (page.total===1?'row':'rows')+'</span><div class="report-page-buttons">'+
      make(page.page-1,'Previous',page.page===1)+
      window.DonMacReportPages.visiblePageNumbers(page.page,page.pages).map(n=>
        n==='…'?'<span class="report-page-ellipsis" aria-hidden="true">…</span>':
        make(n,n,false,n===page.page)).join('')+
      make(page.page+1,'Next',page.page===page.pages)+'</div>';
    return page.rows;
  }
  function resetReportPages(){for(const kind of Object.keys(reportUI.pages))reportUI.pages[kind]=1;}
  phoneViewport.addEventListener?.('change',()=>{if(state.report){resetReportPages();renderReport();if(state.costing)renderCosting();}});
  function reportQuery(){
    const qs=new URLSearchParams({
      period:$('reportPeriod').value,
      date:$('reportDate').value||manilaToday()
    });
    // JSON, rather than comma-separated names, preserves spaces and punctuation
    // and applies the same selection to the on-screen report and both PDFs.
    if(state.user?.role!=='Admin')qs.set('date',manilaToday());
    if(state.user?.role==='Admin'&&reportCashierUI.selected.size)
      qs.set('cashiers',JSON.stringify([...reportCashierUI.selected]));
    if(state.user?.role==='Admin'&&$('reportBranch').value!=='all')
      qs.set('branchId',$('reportBranch').value);
    return qs;
  }
  $('reportDate').value=manilaToday();
  async function loadReport(){
    if(state.user?.role!=='Admin'||!$('reportDate').value)$('reportDate').value=manilaToday();
    const request=++reportUI.request,qs=reportQuery();
    const owner=state.user?.role==='Admin';
    const session=window.donmacSessionGeneration?.();
    $('reportLoadingStatus').textContent='Loading Sales Report…';
    state.report=null;state.costing=null;
    for(const id of ['reportSummary','reportProducts','reportPromos','reportTransactions','costingList','reportProductsPagination','reportPromosPagination','reportTransactionsPagination','reportIngredientsPagination'])$(id)?.replaceChildren();
    $('costingTotal').textContent='';
    try{
      // A cashier may read approved sales only. Never fetch recipe costing.
      const reportTask=api('/api/reports/sales?'+qs);
      const costingTask=owner?api('/api/reports/costing?'+qs):Promise.resolve(null);
      const [report,costing]=await Promise.all([reportTask,costingTask]);
      if(request!==reportUI.request||owner!==(state.user?.role==='Admin')||
        session!==window.donmacSessionGeneration?.())return;
      state.report=report;
      state.costing=owner?costing:null;
      resetReportPages();
      if(!owner){
        $('costingList').replaceChildren();$('costingTotal').textContent='';
        $('reportTransactions').replaceChildren();
      }
      renderReport();
      if(owner)renderCosting();
      $('reportLoadingStatus').textContent='Updated · '+$('reportPeriod').selectedOptions[0].text+
        ' · '+(report.rangeStart&&report.rangeEnd?report.rangeStart+' to '+report.rangeEnd:$('reportDate').value);
    }catch(err){
      if(request!==reportUI.request||session!==window.donmacSessionGeneration?.())return;
      $('reportLoadingStatus').textContent='Could not load reports: '+err.message;
      toast(err.message);
    }
  }
  function autoLoadReport(){
    if(reportUI.debounce)clearTimeout(reportUI.debounce);
    loadReport();
  }
  ['reportPeriod','reportDate'].forEach(id=>
    $(id).addEventListener('change',autoLoadReport));
  $('reportBranch').addEventListener('change',()=>{
    reportCashierUI.selected.clear();
    renderReportCashierChoices();
    loadReportCashiers(true);
    loadReport();
  });
  $('view-reports').addEventListener('click',event=>{
    const button=event.target.closest('button[data-report-page]');
    if(!button||button.disabled)return;
    const kind=button.closest('[data-report-section]')?.dataset.reportSection;
    if(!Object.prototype.hasOwnProperty.call(reportUI.pages,kind))return;
    const page=Number(button.dataset.reportPage);
    if(!Number.isInteger(page)||page<1)return;
    reportUI.pages[kind]=page;
    if(kind==='ingredients')renderCosting();
    else renderReport();
  });
  function renderReport(){
    const r=state.report;if(!r)return;
    const owner=state.user?.role==='Admin';
    $('reportSummary').innerHTML=[
      ['All Transactions',r.allTransactionCount??r.transactionCount,'All recorded transactions, including voided sales.'],
      ['Gross Sales',peso(r.gross),'Gross sales from completed transactions.'],
      ['Discounts',peso(r.discounts??0),'Discounts on completed sales.'],
      ['Net Sales',peso(r.actual),'Completed sales after transaction adjustments.'],
      ['In-store Expenses',r.inStoreExpenses==null?'Unavailable':peso(r.inStoreExpenses),
        'Cost of ingredients/recipes consumed by sold products.'],
      ['Refund',peso(r.refund??0),'Value of voided sales; not confirmation that cash was repaid.'],
      ['Deposited Amount',r.depositedAmount==null?'Not recorded':peso(r.depositedAmount),
        'Recorded end-of-shift deposits for the selected period and cashier scope.']
    ].map(([a,b,help])=>'<div class="summary-card" title="'+esc(help)+'"><span>'+esc(a)+
      '</span><strong>'+esc(String(b))+'</strong></div>').join('');
    const rows=reportPageSlice('products',Array.isArray(r.products)?r.products:[]);
    $('reportProducts').innerHTML=rows.map(x=>'<tr><td>'+esc(x.name)+
      (x.isAddOn?' <span class="badge">ADD-ON</span>':'')+
      (x.isPackage?' <span class="badge">PACKAGE</span>':'')+
      '</td><td class="num">'+num(x.qty,2)+'</td>'+
      '<td class="num">'+peso(x.gross)+'</td>'+
      '<td class="num">'+peso(x.adjusted)+'</td>'+
      '<td class="num">'+peso(x.actual)+'</td>'+
      (owner?'<td class="num">'+peso(x.costing)+'</td><td class="num">'+peso(x.net)+'</td>':'')+
      '</tr>').join('')||'<tr><td colspan="'+(owner?'7':'5')+
      '" class="muted">No sales for this period.</td></tr>';
    $('reportPromos').innerHTML=reportPageSlice('promos',Array.isArray(r.promos)?r.promos:[])
      .map(x=>'<tr><td>'+esc(x.name)+'</td><td class="num">'+num(x.qty,0)+
      '</td><td class="num">'+peso(x.gross)+'</td><td class="num">'+peso(x.adjustment)+
      '</td><td class="num">'+peso(x.actual)+'</td></tr>').join('')||
      '<tr><td colspan="5" class="muted">No promo purchases for this period.</td></tr>';
    if(!owner){$('reportTransactions').replaceChildren();return;}
    $('reportTransactions').innerHTML=reportPageSlice('transactions',r.transactions||[])
      .map(x=>'<tr><td>'+esc(x.reference)+'</td><td>'+esc(x.cashier||'')+
      '</td><td class="'+(x.status==='Deleted'?'stock-low':'stock-ok')+'">'+esc(x.status)+
      '</td><td>'+esc(x.paymentMode||'')+'</td><td>'+esc(x.remark||'')+
      '</td><td>'+esc(formatDateTime(x.soldAt))+'</td><td class="num">'+peso(x.gross)+
      '</td><td class="num">'+peso(x.adjustment)+'</td><td class="num">'+peso(x.actual)+
      '</td><td><button class="table-btn" data-view-sale="'+encodeURIComponent(x.reference)+
      '">View</button></td></tr>').join('')||
      '<tr><td colspan="10" class="muted">No transaction logs.</td></tr>';
    $('reportTransactions').querySelectorAll('[data-view-sale]').forEach(button=>
      button.onclick=()=>viewTransaction(decodeURIComponent(button.dataset.viewSale)));
  }
  function renderCosting(){
    const r=state.costing;if(!r)return;
    $('costingTotal').textContent='Total Cost: '+peso(r.totalCost);
    const sections=reportPageSlice('ingredients',Array.isArray(r.ingredients)?r.ingredients:[]).map(g=>
      '<details class="costing-group"><summary><div><b>'+esc(g.name)+'</b>'+
      '<span>'+num(g.totalQty)+' '+esc(String(g.uom||'').toUpperCase())+
      (g.reconstructed?' · Historical allocation':'')+'</span></div>'+
      '<strong>'+peso(g.totalCost)+'</strong></summary><div class="table-wrap"><table><thead>'+
      '<tr><th>Product</th><th class="num">Sold Qty</th><th class="num">Recipe Qty</th>'+
      '<th class="num">Total Usage</th><th class="num">Cost / Item</th>'+
      '<th class="num">Total Cost</th></tr></thead><tbody>'+
      (g.details||[]).map(d=>'<tr><td>'+esc(d.product)+
       (d.reconstructed?' <small title="Recipe information reconstructed from current settings">Historical</small>':'')+
       '</td><td class="num">'+num(d.productQty,3)+'</td>'+
       '<td class="num">'+num(d.quantityRequired)+'</td><td class="num">'+num(d.usageQty)+
       '</td><td class="num">'+peso(d.costPerItem)+'</td><td class="num">'+
       peso(d.totalCost)+'</td></tr>').join('')+'</tbody></table></div></details>'
    ).join('');
    const note=r.reconstructed?'<p class="costing-history-note">'+esc(r.note||
      'Older receipts have reconstructed ingredient allocations; original product totals remain authoritative.')+'</p>':'';
    $('costingList').innerHTML=sections?
      sections+note:'<div class="empty-state">No costed product sales for this period.</div>';
  }
  function transactionInfo(label,value,{money=false,wide=false}={}){const shown=value===null||value===undefined||value===''?'—':money?peso(value):esc(value);return`<div class="transaction-info ${wide?'wide':''}"><span>${esc(label)}</span><strong>${shown}</strong></div>`;}
  function renderTransactionDetail(d){
    const showCost=state.user?.role==='Admin';
    $('transactionReference').textContent=d.reference||'Transaction Details';
    $('transactionStatus').textContent=d.status||'';$('transactionStatus').className=`transaction-status ${d.status==='Deleted'?'deleted':'sold'}`;
    const itemRows=(d.items||[]).map(i=>{const components=i.components?.length?`<div class="component-list"><b>Package contents:</b>${i.components.map(c=>`<span>${num(c.qty,2)} × ${esc(c.name)}</span>`).join('')}</div>`:'';return`<tr><td><b>${esc(i.name)}</b><div class="tiny muted">${esc(i.type)}${showCost&&i.excludeFromCosting?' · Excluded from costing':''}</div>${components}</td><td class="num">${num(i.qty,2)}</td><td class="num">${peso(i.unitPrice)}</td><td class="num">${peso(i.lineTotal)}</td></tr>`;}).join('')||'<tr><td colspan="4" class="muted">No item lines were recorded.</td></tr>';
    const movementRows=(d.inventoryMovements||[]).map(m=>
      '<tr><td>'+esc(formatDateTimeDetailed(m.createdAt))+'</td>'+
      '<td>'+esc(m.type)+'</td><td>'+esc(m.ingredient)+'</td>'+
      '<td class="num '+(m.quantityChange<0?'stock-low':'stock-ok')+'">'+
      (m.quantityChange>0?'+':'')+num(m.quantityChange)+'</td>'+
      '<td class="num">'+(m.quantityEstimated?'≈':'')+num(m.quantity??Math.abs(Number(m.quantityChange)))+'</td>'+
      (showCost?'<td class="num" title="'+esc(m.costEstimated?'Estimated from this branch’s sale cost and current recipes':'Checkout-time branch ingredient cost')+'">'+
      (m.cost==null?'—':(m.costEstimated?'≈':'')+peso(m.cost))+'</td>':'')+
      '<td class="num">'+(m.balanceAfter==null?'—':num(m.balanceAfter))+'</td>'+
      '<td>'+esc(m.createdBy||'')+'</td><td>'+esc(m.remarks||'')+'</td></tr>'
    ).join('')||'<tr><td colspan="'+(showCost?9:8)+'" class="muted">No linked inventory movements were recorded for this receipt.</td></tr>';
    const auditRows=(d.auditEvents||[]).map(e=>`<div class="audit-event"><div><b>${esc(e.status||'Event')}</b><span>${esc(formatDateTimeDetailed(e.createdAt))}</span></div><p>${esc(e.activity||'')}</p>${e.actor?`<small>Actor: ${esc(e.actor)}</small>`:''}${e.remark?`<small> · ${esc(e.remark)}</small>`:''}</div>`).join('')||'<div class="muted tiny">No matching system-log event was recorded.</div>';
    $('transactionDetailBody').innerHTML=`
      <div class="transaction-section"><h3>Transaction Information</h3><div class="transaction-info-grid">
        ${transactionInfo('Reference',d.reference)}${transactionInfo('Status',d.status)}${transactionInfo('Cashier',d.cashier)}${transactionInfo('Date / Time',formatDateTimeDetailed(d.soldAt))}
        ${transactionInfo('Payment Mode',d.paymentMode)}${transactionInfo('Payment Reference',d.paymentReference)}${transactionInfo('Cash Tender',d.tender,{money:true})}${transactionInfo('Change',d.change,{money:true})}
        ${transactionInfo('Promo',d.promo?.name)}${transactionInfo('Senior Citizen',d.seniorDetails)}${transactionInfo('Discount',d.discountAmount,{money:true})}${transactionInfo('Remark',d.remark,{wide:true})}
        ${d.deletedAt?transactionInfo('Deleted Date / Time',formatDateTimeDetailed(d.deletedAt)):''}${d.deletedAt?transactionInfo('Deleted By',d.deletedBy||'Unknown'):''}
      </div></div>
      <div class="transaction-section"><div class="transaction-section-head"><h3>Products Ordered</h3><span>${(d.items||[]).length} line(s)</span></div><div class="table-wrap"><table><thead><tr><th>Product / Item</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Line Total</th></tr></thead><tbody>${itemRows}</tbody></table></div></div>
      <div class="transaction-total-grid">${transactionInfo('Gross',d.gross,{money:true})}${transactionInfo('Adjustment',d.adjustment,{money:true})}${transactionInfo('Actual',d.actual,{money:true})}</div>
      <details class="transaction-section transaction-details"><summary>Inventory Impact <span>${(d.inventoryMovements||[]).length} movement(s)</span></summary><div class="table-wrap"><table><thead><tr><th>Date / Time</th><th>Type</th><th>Ingredient</th><th class="num">Change</th><th class="num">Quantity</th>${showCost?'<th class="num">Cost</th>':''}<th class="num">Balance After</th><th>Actor</th><th>Remarks</th></tr></thead><tbody>${movementRows}</tbody></table></div>${showCost&&(d.inventoryMovements||[]).some(m=>m.type==='LIVE_SALE'&&m.cost!=null)?
        '<div class="inv-audit-meta"><b>Total ingredient cost:</b> '+
        ((d.inventoryMovements||[]).some(m=>m.costEstimated)?'≈':'')+
        peso((d.inventoryMovements||[]).filter(m=>m.type==='LIVE_SALE').reduce((n,m)=>n+Number(m.cost||0),0))+
        ((d.inventoryMovements||[]).some(m=>m.costEstimated)?' · allocated from stored receipt total':'')+'</div>':''}
      </details>
      <details class="transaction-section transaction-details"><summary>Audit Events <span>${(d.auditEvents||[]).length} event(s)</span></summary><div class="audit-events">${auditRows}</div></details>`;
  }
  async function viewTransaction(reference){return withActionLock(`view-sale:${reference}`,async()=>{const dialog=$('transactionDialog');$('transactionReference').textContent=reference;$('transactionStatus').textContent='';$('transactionDetailBody').innerHTML='<div class="empty-state">Loading transaction details…</div>';if(!dialog.open)dialog.showModal();try{renderTransactionDetail(await api(`/api/sales/${encodeURIComponent(reference)}`));}catch(err){$('transactionDetailBody').innerHTML=`<div class="empty-state"><div><b>Unable to load transaction</b>${esc(err.message)}</div></div>`;toast(err.message);}});}
  window.donmacOpenTransactionDetail=viewTransaction;
  $('transactionClose').onclick=()=>safeCloseDialog('transactionDialog');$('transactionDialog').addEventListener('click',e=>{if(e.target===$('transactionDialog'))safeCloseDialog('transactionDialog');});
  // File downloads bypass the JSON compatibility adapter. Live franchises must
  // fetch their own scoped binary endpoint; never open globally-shared PDFs.
  async function downloadReportPdf(kind){
    const button=$(kind==='sales'?'salesPdf':'costingPdf');
    if(button.disabled||!state.report||kind==='costing'&&(!state.costing||state.user?.role!=='Admin'))return;
    if(!state.user?.liveMode){
      window.open('/api/reports/'+kind+'.pdf?'+reportQuery(),'_blank','noopener');
      return;
    }
    const userAtStart=state.user;
    button.disabled=true;
    const date=$('reportDate').value||manilaToday();
    const period=$('reportPeriod').value;
    const reportBranch=state.user?.role==='Admin'?$('reportBranch')?.value||'all':'all';
    try{
      const url='/api/live/reports/'+kind+'.pdf?'+reportQuery();
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
      if(!response.ok){
        const body=await response.json().catch(()=>({}));
        throw new Error(body.error||'Unable to download this report.');
      }
      const type=response.headers.get('content-type')||'';
      if(!type.toLowerCase().includes('application/pdf'))
        throw new Error('The report service did not return a PDF.');
      const blob=await response.blob();
      if(state.user!==userAtStart)throw new Error('Your account changed. Open the report again.');
      const objectUrl=URL.createObjectURL(blob),link=document.createElement('a');
      const branch=reportBranch;
      link.href=objectUrl;
      link.download='DonMac_'+(kind==='sales'?'Sales':'Costing')+'_'+
        period+'_'+date+(branch==='all'?'':'_Branch_'+branch)+'.pdf';
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
      toast((kind==='sales'?'Sales':'Costing')+' Report downloaded.');
    }catch(err){toast(err.message||'Report download failed.');}
    finally{button.disabled=false;}
  }
  $('salesPdf').onclick=()=>downloadReportPdf('sales');
  $('costingPdf').onclick=()=>downloadReportPdf('costing');

  let dashboardRequestId=0;
  async function loadDashboard(){
   const requestId=++dashboardRequestId;
   try{
     const q=new URLSearchParams({view:$('trendView').value});
     if($('trendView').value==='custom'){q.set('from',$('trendFrom').value);q.set('to',$('trendTo').value);}
     if(state.user.role==='Admin'&&$('dashboardBranch').value!=='all')q.set('branchId',$('dashboardBranch').value);
     const result=await api('/api/dashboard?'+q);
     if(requestId!==dashboardRequestId)return;
     state.dashboard=result;
     renderDashboard();
   }catch(err){toast(err.message);}
  }
  let dashboardStockPage=1,dashboardStockScope='';
  function renderDashboardStock(d){
   if(!d)return;
   const rows=Array.isArray(d.inventoryStock)?d.inventoryStock:(d.lowStock||[]);
   const scope=String(d.branchId||'all')+':'+sessionGeneration;
   if(scope!==dashboardStockScope){dashboardStockPage=1;dashboardStockScope=scope;}
   const chosen=$('dashboardInventoryStatus')?.value||'attention';
   const status=x=>Number(x.stock)<=0?'out':x.low||x.recipeShortage||Number(x.stock)<=Number(x.lowStockThreshold)?'low':'healthy';
   const filtered=rows.filter(x=>chosen==='all'||(chosen==='attention'?status(x)!=='healthy':status(x)===chosen))
    .sort((a,b)=>Number(a.stock)-Number(b.stock)||String(a.name).localeCompare(String(b.name)));
   const pages=Math.max(1,Math.ceil(filtered.length/10));
   dashboardStockPage=Math.min(pages,Math.max(1,dashboardStockPage));
   const visible=filtered.slice((dashboardStockPage-1)*10,dashboardStockPage*10);
   const branchLabel=x=>state.branches.find(b=>Number(b.id)===Number(x.branchId))?.name||'';
   $('dashboardLowStock').innerHTML=visible.map(x=>`<tr><td>${esc(x.name)}${x.alertReason?'<small style="display:block;color:#a34a27">'+esc(x.alertReason)+'</small>':''}${!d.branchId&&x.branchId&&branchLabel(x)?'<small style="display:block">'+esc(branchLabel(x))+'</small>':''}</td><td>${esc(String(x.uom||'').toUpperCase())}</td><td class="num ${status(x)!=='healthy'?'stock-low':''}">${num(x.stock)}</td><td class="num">${num(x.lowStockThreshold)}${x.recipeShortage?'<small style="display:block">Recipe: '+num(x.recipeRequiredQty)+'</small>':''}</td></tr>`).join('')||'<tr><td colspan="4" class="stock-ok">No matching ingredients.</td></tr>';
   $('dashboardInventoryCount').textContent=filtered.length+' of '+(d.metrics?.inventoryCount??rows.length)+' ingredients · Current stock';
   const pager=$('dashboardInventoryPager');
   if(pager){pager.innerHTML=pages<=1?'':'<span>Page '+dashboardStockPage+' of '+pages+'</span><button type="button" data-stock-page="-1" '+(dashboardStockPage===1?'disabled':'')+'>Previous</button><button type="button" data-stock-page="1" '+(dashboardStockPage===pages?'disabled':'')+'>Next</button>';
    pager.querySelectorAll('[data-stock-page]').forEach(b=>b.onclick=()=>{dashboardStockPage+=Number(b.dataset.stockPage);renderDashboardStock(state.dashboard);});}
  }
  $('dashboardInventoryStatus')?.addEventListener('change',()=>{dashboardStockPage=1;renderDashboardStock(state.dashboard);});
  function renderDashboard(){
   const d=state.dashboard;if(!d)return;
   $('trendPeriodLabel').textContent=(d.grain==='hourly'?'HOURLY · ':'DAILY · ')+d.from+(d.to!==d.from?' TO '+d.to:'');
   // Sales are recorded net of discounts; the amounts below apply only the
   // requested additional cost/expense adjustments and never mix the two.
   const amount=v=>v==null?'—':peso(v);
   const statCards=[
     {key:'revenue',title:'Total Revenue',value:amount(d.rangeRevenueNet),
       gross:amount(d.rangeGross),net:amount(d.rangeRevenueNet),
       caption:d.grain==='hourly'?'Selected day · after ingredient costs':'Selected range · after ingredient costs',glyph:'revenue'},
     {key:'orders',title:'Orders',value:num(d.rangeTransactions,0),caption:'Completed · selected range',glyph:'orders'},
     {key:'today',title:'Today Sales',value:amount(d.metrics.todayNetAfterExpenses),
       gross:amount(d.metrics.todayGross),net:amount(d.metrics.todayNetAfterExpenses),
       caption:'Today · after entered expenses',glyph:'today'},
     state.user?.role==='User'?null:
       {key:'month',title:'Month Revenue',value:peso(d.metrics.monthActual),
        gross:peso(d.metrics.monthGross),net:peso(d.metrics.monthActual),
        caption:num(d.metrics.monthTransactions,0)+' completed orders',glyph:'month'},
     {key:'expenses',title:'Store Expenses',value:amount(d.rangeTotalStoreExpenses),
       gross:amount(d.rangeStoreExpenses),net:amount(d.rangeDepositExpenses),
       grossLabel:'Cost Amount',netLabel:'Store Expenses',
       caption:'Selected range · recipe costs + entered expenses',glyph:'expense'},
     {key:'deposited',title:'Deposited Sales',value:amount(d.rangeDepositExpenses),
       caption:'Net sales - staff-entered sales',glyph:'deposited'},
     {key:'discount',title:'Discount',value:peso(d.rangeDiscount),caption:'Selected range · completed sales',glyph:'discount'},
     {key:'alerts',title:'Low Stock Alerts',value:num(d.metrics.lowStockCount,0),caption:'Ingredients needing attention',glyph:'alert'}
   ].filter(Boolean);
   const statIcons={
     revenue:'<path d="M3 8h18v12H3zM3 11h18M7 16h3"/><path d="M7 4h10v4"/>',
     orders:'<path d="M5 4h14v16l-2.5-1.5L14 20l-2.5-1.5L9 20l-2-1.5L5 20V4z"/><path d="M9 9h6M9 13h6"/>',
     today:'<path d="M3 20h18M6 17v-5M12 17V7M18 17V4"/>',
     month:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 14h3M8 17h6"/>',
     expense:'<path d="M3 6h18v14H3zM6 10h12M6 14h5M14 15l2 2 4-4"/>',
     deposited:'<rect x="3.5" y="8" width="17" height="12" rx="2"/><path d="M7 4h10v4M12 10v7m-3-3 3 3 3-3"/>',
     discount:'<path d="M3 11V4h7l11 11-7 7L3 11z"/><circle cx="7.5" cy="8" r="1.3"/>',
     alert:'<path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5M12 17.4h.01"/>'
   };
   const metricKeys=statCards.map(card=>card.key);
   const dashboardCardsMarkup=statCards.map((c,i)=>'<button type="button" class="summary-card dm-kpi-button'+(c.gross?' dash-financial-card':'')+'" data-dm-kpi="'+metricKeys[i]+'" aria-label="View '+esc(c.title)+' breakdown">'+
      '<div class="dash-card-main"><div class="dash-summary-label"><span class="dash-summary-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+statIcons[c.glyph]+'</svg></span><span>'+esc(c.title)+'</span></div>'+
      '<strong>'+c.value+'</strong><small>'+esc(c.caption)+'</small></div>'+
      (c.gross?'<div class="dash-gross-net" aria-label="'+esc(c.grossLabel||'Gross')+' and '+esc(c.netLabel||'Net')+' amounts"><span>'+esc(c.grossLabel||'Gross')+':<b>'+c.gross+'</b></span><span>'+esc(c.netLabel||'Net')+':<b>'+c.net+'</b></span></div>':'')+
      '<span class="dm-kpi-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg></span></button>').join('');
   // Reuse KPI elements after refresh/navigation. Replacing them on every
   // dashboard visit destroyed and remounted the animated SVG, causing blink.
   const summaryNode=$('dashboardSummary');
   const existing=[...summaryNode.querySelectorAll(':scope > button[data-dm-kpi]')];
   const reusable=existing.length===metricKeys.length&&existing.every(button=>{
     const card=statCards[metricKeys.indexOf(button.dataset.dmKpi)];
     return !!card&&button.classList.contains('dash-financial-card')===!!card.gross&&
       !!button.querySelector('.dash-card-main > strong');
   });
   if(reusable){
     for(const button of existing){
       const card=statCards[metricKeys.indexOf(button.dataset.dmKpi)];
       button.setAttribute('aria-label','View '+card.title+' breakdown');
       const heading=button.querySelector('.dash-summary-label > span:last-child');
       const amount=button.querySelector('.dash-card-main > strong');
       const caption=button.querySelector('.dash-card-main > small');
       if(heading)heading.textContent=card.title;
       if(amount)amount.textContent=card.value;
       if(caption)caption.textContent=card.caption;
       const totals=button.querySelectorAll('.dash-gross-net b');
       if(card.gross&&totals.length===2){
         totals[0].textContent=card.gross;
         totals[1].textContent=card.net;
         const labels=button.querySelectorAll('.dash-gross-net span');
         if(labels.length===2){
           if(labels[0].firstChild)labels[0].firstChild.nodeValue=(card.grossLabel||'Gross')+':';
           if(labels[1].firstChild)labels[1].firstChild.nodeValue=(card.netLabel||'Net')+':';
           labels[0].parentElement?.setAttribute('aria-label',(card.grossLabel||'Gross')+' and '+(card.netLabel||'Net')+' amounts');
         }
       }
     }
   }else{
     summaryNode.innerHTML=dashboardCardsMarkup;
   }
   renderDashboardStock(d);
   const max=Math.max(1,...d.categorySales.map(x=>x.amount));
   $('categorySales').innerHTML=d.categorySales.map(x=>`<div class="bar-row"><div><b>${esc(x.name)}</b><span>${peso(x.amount)}</span></div><div class="bar-track"><i style="width:${Math.max(2,x.amount/max*100)}%"></i></div></div>`).join('')||'<div class="empty-state">No sales this month.</div>';
   window.__donmacDashboardData=d;
   window.donmacBusinessStore?.sync?.();
   window.donmacDashboardDrilldown?.sync?.(d,{request:api,branches:state.branches,
     role:state.user?.role||'',permissions:state.user?.accessPermissions||[],
     live:!!state.user?.liveMode,session:sessionGeneration,
     selectedBranch:$('dashboardBranch')?.value||'all'});
   if(typeof window.renderDonMacDashboardExtras==='function')window.renderDonMacDashboardExtras(d);
   window.donmacPlanWidgets?.render(d);
   window.donmacDashboardFilters?.refresh(d);
  }
  function setupCanvas(canvas){const rect=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;canvas.width=Math.max(300,rect.width)*ratio;canvas.height=250*ratio;const c=canvas.getContext('2d');c.setTransform(ratio,0,0,ratio,0,0);return{c,w:Math.max(300,rect.width),h:250};}
  function drawLineChart(canvas,values,labels){
   const {c,w,h}=setupCanvas(canvas),left=44,right=16,top=20,bottom=42,max=Math.max(1,...values),pw=w-left-right,ph=h-top-bottom,step=pw/Math.max(1,values.length-1);
   c.clearRect(0,0,w,h);c.strokeStyle='#e5ebe6';c.fillStyle='#6d8072';c.lineWidth=1;c.font='10px system-ui';
   for(let i=0;i<=4;i++){const y=top+i*ph/4;c.beginPath();c.moveTo(left,y);c.lineTo(w-right,y);c.stroke();c.fillText(num(max*(4-i)/4,0),3,y+3);}
   const points=values.map((v,i)=>({x:left+i*step,y:top+ph-(Number(v||0)/max)*ph,label:labels[i],amount:Number(v||0)}));
   c.beginPath();points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.strokeStyle='#1f7050';c.lineWidth=2.6;c.stroke();
   c.fillStyle='#1f7050';points.forEach(p=>{c.beginPath();c.arc(p.x,p.y,2.8,0,Math.PI*2);c.fill();});
   c.font='10px system-ui';c.fillStyle='#607267';
   const tickEvery=Math.max(1,Math.ceil(labels.length/7));
   labels.forEach((label,i)=>{if(i%tickEvery===0||i===labels.length-1)c.fillText(String(label),Math.max(0,Math.min(w-48,left+i*step-13)),h-10);});
   canvas._salesPoints=points;canvas._salesWidth=w;canvas._salesHeight=h;canvas._salesHit=Math.max(13,step/2);
   if(!canvas._salesHoverBound){
     canvas._salesHoverBound=true;
     const onHover=e=>{
       const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*(canvas._salesWidth/rect.width),y=(e.clientY-rect.top)*(canvas._salesHeight/rect.height);
       let found=null,dist=Infinity;
       (canvas._salesPoints||[]).forEach((p,i)=>{const diff=Math.abs(x-p.x);if(diff<dist){dist=diff;found={...p,index:i};}});
       const t=$('trendTooltip');
       if(!found||dist>canvas._salesHit||y<0||y>canvas._salesHeight){t.classList.add('hidden');return;}
       const count=state.dashboard?.trend?.[found.index]?.transactions||0;
       t.innerHTML=`<span>${esc(found.label)}</span><div><strong>${peso(found.amount)}</strong> · ${num(count,0)} sale(s)</div>`;
       t.style.left=Math.max(68,Math.min(canvas._salesWidth-68,found.x))+'px';t.style.top=Math.max(22,found.y)+'px';
       t.classList.remove('hidden');
     };
     canvas.addEventListener('pointermove',onHover);canvas.addEventListener('pointerdown',onHover);
     canvas.addEventListener('pointerleave',()=>$('trendTooltip').classList.add('hidden'));
   }
  }
  function drawBarChart(canvas,values,labels){const{c,w,h}=setupCanvas(canvas);c.clearRect(0,0,w,h);const max=Math.max(1,...values),pad=16,row=(h-pad*2)/Math.max(1,values.length);c.font='10px system-ui';values.forEach((v,i)=>{const y=pad+i*row,label=String(labels[i]||'').slice(0,22);c.fillStyle='#50615a';c.fillText(label,pad,y+11);c.fillStyle='#e3ece7';c.fillRect(pad,y+16,w-pad*2,row-22);c.fillStyle='#1f5a43';c.fillRect(pad,y+16,(w-pad*2)*v/max,row-22);c.fillStyle='#17231e';c.fillText(num(v,1),w-pad-28,y+11);});}
  $('dashboardRefresh').onclick=loadDashboard;

  function activateAdminTab(tab){document.querySelectorAll('#adminTabs button').forEach(b=>b.classList.toggle('active',b.dataset.adminTab===tab));document.querySelectorAll('.admin-panel').forEach(p=>p.classList.toggle('active',p.id===`admin-${tab}`));if(tab==='recipes')loadRecipe();if(tab==='backups')loadBackups();}
  document.querySelectorAll('#adminTabs button').forEach(b=>b.onclick=()=>activateAdminTab(b.dataset.adminTab));
  async function loadAdminAll(){if(state.user?.role!=='Admin')return;try{const selectedRecipe=$('recipeProduct').value,selectedPackage=$('compositionPackage').value;const [p,i,pr,pa]=await Promise.all([api('/api/admin/products'),api('/api/admin/ingredients'),api('/api/admin/promos'),api('/api/admin/packages')]);state.adminProducts=p.products;renderProductDefaultGallery();state.adminIngredients=i.ingredients;state.adminPromos=pr.promos;state.adminPackages=pa.packages;renderAdminProducts();renderAdminIngredients();renderAdminPromos();renderAdminPackages();fillAdminSelects(selectedRecipe,selectedPackage);}catch(err){toast(err.message);}}
  function fillAdminSelects(selectedRecipe='',selectedPackage=''){const activeProducts=state.adminProducts.filter(x=>x.active),productOpts=activeProducts.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');$('recipeProduct').innerHTML=productOpts;$('compositionPackage').innerHTML=state.adminPackages.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');if(selectedRecipe&&activeProducts.some(p=>String(p.id)===String(selectedRecipe)))$('recipeProduct').value=String(selectedRecipe);if(selectedPackage&&state.adminPackages.some(p=>String(p.id)===String(selectedPackage)))$('compositionPackage').value=String(selectedPackage);if(activeProducts.length)loadRecipe();else{state.recipeRows=[];renderRecipe();}if(state.adminPackages.length)loadComposition();else{state.compositionRows=[];renderComposition();}}

  const catalogPages={products:1,ingredients:1,promos:1,packages:1};
  const catalogPageIds={products:'adminProductsBodyPagination',ingredients:'adminIngredientsBodyPagination',promos:'adminPromosBodyPagination',packages:'adminPackagesBodyPagination'};
  const catalogRenders={};
  function catalogPage(kind,rows){
    const d=window.DonMacReportPages.paginate(rows,catalogPages[kind]);catalogPages[kind]=d.page;
    const btn=(p,label,disabled,active)=>'<button type="button" data-catalog-page="'+p+'" aria-label="'+esc(String(label))+'" '+(disabled?'disabled ':'')+(active?'aria-current="page" ':'')+'>'+esc(String(label))+'</button>';
    $(catalogPageIds[kind]).innerHTML='<span class="report-page-info">Showing '+d.from+'–'+d.to+' of '+d.total+'</span><div class="report-page-buttons">'+btn(d.page-1,'Previous',d.page===1,false)+
    window.DonMacReportPages.visiblePageNumbers(d.page,d.pages).map(p=>p==='…'?'<span class="report-page-ellipsis">…</span>':btn(p,p,false,p===d.page)).join('')+
    btn(d.page+1,'Next',d.page===d.pages,false)+'</div>';
    return d.rows;
  }
  $('view-catalog').addEventListener('click',event=>{
    const b=event.target.closest('button[data-catalog-page]');
    if(!b||b.disabled)return;
    const id=b.closest('nav')?.id,kind=Object.keys(catalogPageIds).find(k=>catalogPageIds[k]===id),page=Number(b.dataset.catalogPage);
    if(!kind||!Number.isInteger(page)||page<1)return;
    catalogPages[kind]=page;catalogRenders[kind]?.();
  });
  function renderAdminProducts(){const q=normalize($('adminProductSearch').value),rows=state.adminProducts.filter(p=>!q||normalize(p.name).includes(q)||normalize(p.category).includes(q));$('adminProductsBody').innerHTML=catalogPage('products',rows).map(p=>`<tr><td><b>${esc(p.name)}</b><div class="tiny muted">${esc(p.sku)}</div></td><td>${esc(p.category)}</td><td class="num">${peso(p.price)}</td><td class="num">${peso(p.unitCost)}</td><td class="${p.active&&!p.recipeCount?'stock-low':''}">${p.recipeCount} ingredient(s)${p.active&&!p.recipeCount?'<div class="tiny">RECIPE REQUIRED · NOT SELLABLE</div>':''}</td><td class="${p.active?'stock-ok':'stock-low'}">${p.active?'ACTIVE':'ARCHIVED'}</td><td><button class="table-btn" data-edit-product="${p.id}">Edit</button>${p.active?`<button class="danger-link" data-archive-product="${p.id}">Archive</button>`:''}</td></tr>`).join('');$('adminProductsBody').querySelectorAll('[data-edit-product]').forEach(b=>b.onclick=()=>editProduct(Number(b.dataset.editProduct)));$('adminProductsBody').querySelectorAll('[data-archive-product]').forEach(b=>b.onclick=()=>archiveProduct(Number(b.dataset.archiveProduct)));}
  $('adminProductSearch').oninput=()=>{catalogPages.products=1;renderAdminProducts();};
  catalogRenders.products=renderAdminProducts;
  let imageProcessingToken=0,imageBusy=false,imageInvalid=false;
  function productImageStatus(message,error=false){
    const el=$('productImageMessage');
    if(el){el.textContent=message;el.classList.toggle('error',error);el.classList.toggle('success',!error&&/ready|optimized|saved/i.test(message));}
  }
  function photoFormState(){
    const save=$('productSaveButton');
    if(save)save.disabled=imageBusy||imageInvalid;
  }
  function showProductPhoto(data){
    $('productImageData').value=data||'';
    $('productImagePreview').classList.toggle('hidden',!data);
    $('productImageEmpty').classList.toggle('hidden',!!data);
    if(data)$('productImagePreview').src=data;else $('productImagePreview').removeAttribute('src');
  }
  let defaultCoffeeImages=[];
  const defaultGallery=$('productDefaultImagesGallery'),defaultToggle=$('productDefaultImagesToggle');
  function hideProductDefaultGallery(){
    defaultGallery.classList.add('hidden');
    defaultToggle.setAttribute('aria-expanded','false');
  }
  function renderProductDefaultGallery(){
    const all=new Map();
    for(const product of state.adminProducts||[]){
      if(!product.active||String(product.category||'').toLowerCase()!=='coffee')continue;
      const data=product.imageData;
      if(typeof data!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data))continue;
      if(!all.has(data))all.set(data,{data,name:product.name});
    }
    defaultCoffeeImages=[...all.values()];
    defaultGallery.replaceChildren();
    if(!defaultCoffeeImages.length){
      const empty=document.createElement('p');
      empty.className='product-default-empty';
      empty.textContent='No existing coffee product images yet. Upload a photo to add one to the reusable gallery.';
      defaultGallery.appendChild(empty);
      return;
    }
    const fragment=document.createDocumentFragment();
    defaultCoffeeImages.forEach(({data,name},index)=>{
      const item=document.createElement('button');
      item.type='button';item.className='product-default-image-option';
      item.dataset.defaultImageIndex=String(index);
      item.title='Use photo from '+name;
      item.setAttribute('aria-label','Select coffee product image from '+name);
      item.setAttribute('aria-pressed',String($('productImageData').value===data));
      const picture=document.createElement('img');
      picture.src=data;picture.alt='';picture.loading='lazy';picture.decoding='async';
      const caption=document.createElement('span');
      caption.textContent=name;
      item.append(picture,caption);fragment.appendChild(item);
    });
    defaultGallery.appendChild(fragment);
  }
  defaultToggle.addEventListener('click',()=>{
    const show=defaultGallery.classList.contains('hidden');
    if(show)renderProductDefaultGallery();
    defaultGallery.classList.toggle('hidden',!show);
    defaultToggle.setAttribute('aria-expanded',String(show));
  });
  defaultGallery.addEventListener('click',event=>{
    const button=event.target.closest('[data-default-image-index]');
    if(!button)return;
    const item=defaultCoffeeImages[Number(button.dataset.defaultImageIndex)];
    if(!item)return;
    ++imageProcessingToken;imageBusy=false;imageInvalid=false;
    $('productImageFile').value='';
    showProductPhoto(item.data);
    productImageStatus('Existing coffee image selected. Click Save Product to apply.');
    photoFormState();
    hideProductDefaultGallery();
  });
  function clearProductForm(){
    imageProcessingToken++;imageBusy=false;imageInvalid=false;
    $('productEditId').value='';$('productName').value='';$('productName').readOnly=false;
    $('productCategory').value='Coffee';$('productPrice').value='';$('productActive').checked=true;
    $('productFormTitle').textContent='New Product';$('productImageFile').value='';
    showProductPhoto(null);hideProductDefaultGallery();productImageStatus('Select a photo, then save the product.');photoFormState();
  }
  function editProduct(id){
    const p=state.adminProducts.find(x=>x.id===id);if(!p)return;
    imageProcessingToken++;imageBusy=false;imageInvalid=false;
    $('productEditId').value=id;$('productName').value=p.name;$('productName').readOnly=true;
    $('productCategory').value=p.category;$('productPrice').value=p.price;
    $('productActive').checked=p.active;$('productFormTitle').textContent=`Update ${p.name}`;
    $('productImageFile').value='';showProductPhoto(p.imageData);hideProductDefaultGallery();
    productImageStatus(p.imageData?'Current photo loaded. Choose a replacement or remove it.':'No photo saved for this product yet.');
    photoFormState();
  }
  async function archiveProduct(id){return withActionLock(`archive-product:${id}`,async()=>{const p=state.adminProducts.find(x=>x.id===id);if(!p||!await window.donmacPrompt.confirm(`Archive ${p.name}? It will disappear from the POS but historical sales remain.`))return;try{await api(`/api/admin/products/${id}`,{method:'DELETE'});toast('Product archived.');await loadAdminAll();await loadCatalog();}catch(err){toast(err.message);}});}
  $('productImageRemove').onclick=()=>{
    imageProcessingToken++;imageBusy=false;imageInvalid=false;
    $('productImageFile').value='';showProductPhoto(null);
    productImageStatus('Photo removed from preview. Save Product to remove it from the catalog.');
    photoFormState();
  };
  $('productImageFile').addEventListener('change',async event=>{
    const file=event.target.files?.[0];if(!file)return;
    const token=++imageProcessingToken;
    imageBusy=true;imageInvalid=false;photoFormState();
    const fail=message=>{
      if(token!==imageProcessingToken)return;
      imageBusy=false;imageInvalid=true;event.target.value='';
      productImageStatus(message,true);photoFormState();toast(message);
    };
    if(file.size>1024*1024){fail('Image too large: maximum file size is 1 MB. Please select a smaller image.');return;}
    if(file.size<32||!['image/jpeg','image/png','image/webp'].includes(file.type)){
      fail('Invalid image. Use a valid JPG, PNG, or WebP photo (maximum 1 MB).');return;
    }
    productImageStatus('Checking and compressing photo…');
    try{
      const magic=new Uint8Array(await file.slice(0,16).arrayBuffer());
      const jpg=magic[0]===0xff&&magic[1]===0xd8&&magic[2]===0xff;
      const png=magic.slice(0,8).every((x,i)=>x===[137,80,78,71,13,10,26,10][i]);
      const webp=String.fromCharCode(...magic.slice(0,4))==='RIFF'&&String.fromCharCode(...magic.slice(8,12))==='WEBP';
      if(!(file.type==='image/jpeg'&&jpg||file.type==='image/png'&&png||file.type==='image/webp'&&webp))
        throw new Error('Invalid image format: this file is not a genuine JPG, PNG, or WebP.');
      // CSP allows image data URLs, but blocks blob: URLs. Read through
      // FileReader so valid local photos load without loosening security policy.
      const imageSrc=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(new Error('Could not read this photo. Please choose another image.'));
        reader.readAsDataURL(file);
      });
      if(token!==imageProcessingToken)return;
      const img=new Image();
      await new Promise((resolve,reject)=>{
        img.onload=resolve;
        img.onerror=()=>reject(new Error('The photo could not be decoded in your browser. Please try another valid image.'));
        img.src=imageSrc;
      });
      if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth>14000||img.naturalHeight>14000)
        throw new Error('Invalid image dimensions.');
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx)throw new Error('Image compression is not available in this browser.');
      let scale=Math.min(1,540/img.naturalWidth,540/img.naturalHeight);
      let data='',bytes=0;
      for(let attempt=0;attempt<6;attempt++){
        canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        data=canvas.toDataURL('image/jpeg',Math.max(.43,.78-attempt*.065));
        bytes=Math.ceil((data.length-data.indexOf(',')-1)*3/4);
        if(bytes<=115*1024)break;
        scale*=.76;
      }
      if(bytes>115*1024||!data.startsWith('data:image/jpeg;base64,'))
        throw new Error('Unable to compress the photo sufficiently. Please choose another image.');
      if(token!==imageProcessingToken)return;
      showProductPhoto(data);
      productImageStatus(`Photo optimized to ${Math.ceil(bytes/1024)} KB. Click Save Product to apply.`);
      imageBusy=false;imageInvalid=false;photoFormState();
    }catch(error){fail(error.message||'Invalid photo. Please select another image.');}
  });
  $('productFormClear').onclick=clearProductForm;
  $('productForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(imageBusy){productImageStatus('Please finish processing your photo before saving.',true);return;}
    if(imageInvalid){productImageStatus('Please choose a valid photo or remove the invalid selection first.',true);return;}
    const form=e.currentTarget;
    await withFormLock(form,async()=>{
      const id=Number($('productEditId').value||0);
      const desiredPhoto=$('productImageData').value||null;
      const body={
        name:$('productName').value.trim(),category:$('productCategory').value,
        price:Number($('productPrice').value),active:$('productActive').checked,
        imageData:desiredPhoto
      };
      try{
        const saved=await api(id?`/api/admin/products/${id}`:'/api/admin/products',{
          method:id?'PUT':'POST',body
        });
        const savedId=id||Number(saved.id);
        // Read back the stored picture. Do not report success until it is persisted.
        const refreshed=await api('/api/admin/products');
        const serverProduct=refreshed.products.find(x=>Number(x.id)===savedId);
        if(!serverProduct||((serverProduct.imageData||null)!==desiredPhoto)){
          throw new Error('The product was updated, but its photo could not be verified. Please retry.');
        }
        productImageStatus(desiredPhoto?'Photo saved and verified in the product catalog.':'Product saved without a photo.');
        toast(id?'Product and photo saved successfully.':'Product added successfully.');
        clearProductForm();
        await loadAdminAll();
        await loadCatalog();
      }catch(err){
        productImageStatus(err.message||'Could not save the product photo.',true);
        toast(err.message||'Could not save the product photo.');
      }
    });
  });

  function renderAdminIngredients(){const q=normalize($('adminIngredientSearch').value),rows=state.adminIngredients.filter(i=>!q||normalize(i.name).includes(q)||normalize(i.code).includes(q)||normalize(i.uom).includes(q));$('adminIngredientsBody').innerHTML=catalogPage('ingredients',rows).map(i=>`<tr><td><b>${esc(i.name)}</b></td><td class="tiny">${esc(i.code)}</td><td>${esc(String(i.uom).toUpperCase())}</td><td class="num">${num(i.stock)}</td><td class="num">${num(i.lowStockThreshold)}</td><td class="${i.active?'stock-ok':'stock-low'}">${i.active?'ACTIVE':'ARCHIVED'}</td><td><button class="table-btn" data-edit-ing="${i.id}">Edit</button>${i.active?`<button class="danger-link" data-archive-ing="${i.id}">Archive</button>`:''}</td></tr>`).join('');$('adminIngredientsBody').querySelectorAll('[data-edit-ing]').forEach(b=>b.onclick=()=>editIngredient(Number(b.dataset.editIng)));$('adminIngredientsBody').querySelectorAll('[data-archive-ing]').forEach(b=>b.onclick=()=>archiveIngredient(Number(b.dataset.archiveIng)));}
  $('adminIngredientSearch').oninput=()=>{catalogPages.ingredients=1;renderAdminIngredients();};
  catalogRenders.ingredients=renderAdminIngredients;
  function clearIngredientForm(){$('ingredientEditId').value='';$('ingredientName').value='';$('ingredientUom').value='';$('ingredientThreshold').value='0';$('ingredientActive').checked=true;$('ingredientFormTitle').textContent='New Ingredient';}
  function editIngredient(id){const i=state.adminIngredients.find(x=>x.id===id);if(!i)return;$('ingredientEditId').value=id;$('ingredientName').value=i.name;$('ingredientUom').value=i.uom;$('ingredientThreshold').value=i.lowStockThreshold;$('ingredientActive').checked=i.active;$('ingredientFormTitle').textContent=`Update ${i.name}`;}
  async function archiveIngredient(id){return withActionLock(`archive-ingredient:${id}`,async()=>{const i=state.adminIngredients.find(x=>x.id===id);if(!i||!await window.donmacPrompt.confirm(`Archive ${i.name}? This is allowed only when no recipe uses it.`))return;try{await api(`/api/admin/ingredients/${id}`,{method:'DELETE'});toast('Ingredient archived.');await loadAdminAll();await loadInventory();await loadCatalog();}catch(err){toast(err.message);}});}
  $('ingredientFormClear').onclick=clearIngredientForm;$('ingredientForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await withFormLock(form,async()=>{const id=Number($('ingredientEditId').value||0),body={name:$('ingredientName').value.trim(),uom:$('ingredientUom').value.trim(),lowStockThreshold:Number($('ingredientThreshold').value||0),active:$('ingredientActive').checked};try{if(id)await api(`/api/admin/ingredients/${id}`,{method:'PUT',body});else await api('/api/admin/ingredients',{method:'POST',body});toast(id?'Ingredient updated.':'Ingredient added.');clearIngredientForm();await loadAdminAll();await loadInventory();await loadCatalog();}catch(err){toast(err.message);}});});

  async function loadRecipe(){const id=Number($('recipeProduct').value||state.adminProducts.find(x=>x.active)?.id||0);if(!id){state.recipeRows=[];renderRecipe();return;}const seq=++recipeLoadSeq;try{const d=await api(`/api/admin/products/${id}/recipe`);if(seq!==recipeLoadSeq||Number($('recipeProduct').value)!==id)return;state.recipeRows=d.items.map(x=>({...x}));renderRecipe();}catch(err){if(seq===recipeLoadSeq)toast(err.message);}}
  function renderRecipe(){$('recipeBody').innerHTML=state.recipeRows.map((r,i)=>`<tr><td>${esc(r.name)}</td><td>${esc(String(r.uom).toUpperCase())}</td><td class="num"><input class="catalog-inline-quantity" aria-label="Quantity required for ${esc(r.name)}" type="number" min="0.000000001" step="any" data-recipe-qty="${i}" value="${Number(r.quantity)}" /></td><td class="num"><input class="catalog-inline-quantity" aria-label="Cost contribution for ${esc(r.name)}" type="number" min="0" step="any" data-recipe-cost="${i}" value="${r.cost===null?'':Number(r.cost)}" placeholder="Auto cost" /></td><td><button class="danger-link" data-remove-recipe="${i}">Remove</button></td></tr>`).join('')||'<tr><td colspan="5" class="muted">No recipe rows. This product stays Not Available until at least one ingredient is added and saved.</td></tr>';$('recipeBody').querySelectorAll('[data-remove-recipe]').forEach(b=>b.onclick=()=>{state.recipeRows.splice(Number(b.dataset.removeRecipe),1);renderRecipe();});$('recipeUnitCost').textContent=`Unit Cost: ${peso(state.recipeRows.reduce((a,x)=>a+Number(x.cost||0),0))}`;window.DonMacCatalogBatch?.refresh('recipe');}
  $('recipeBody').addEventListener('input',event=>{
    const q=event.target.closest('[data-recipe-qty]'),c=event.target.closest('[data-recipe-cost]');
    if(q){const row=state.recipeRows[Number(q.dataset.recipeQty)];if(row)row.quantity=q.value===''?0:Number(q.value);}
    if(c){const row=state.recipeRows[Number(c.dataset.recipeCost)];if(row)row.cost=c.value===''?null:Number(c.value);}
    $('recipeUnitCost').textContent='Unit Cost: '+peso(state.recipeRows.reduce((a,x)=>a+Number(x.cost||0),0));
  });
  $('recipeProduct').onchange=loadRecipe;$('saveRecipe').onclick=()=>withActionLock('save-recipe',async()=>{const pid=Number($('recipeProduct').value);if(!pid){toast('Choose a product first.');return;}try{await api(`/api/admin/products/${pid}/recipe`,{method:'PUT',body:{items:state.recipeRows.map(x=>({ingredientId:x.ingredientId,quantity:x.quantity,cost:x.cost}))}});toast('Recipe and costing saved.');await loadAdminAll();await loadCatalog();}catch(err){toast(err.message);}});


  function syncPromoCopyControls(){
   const branch=Number($('promoBranchFilter')?.value||state.promoBranchId||0),
    id=Number($('promoEditId').value||0),
    eligible=state.user?.role==='Admin'&&!!window.donmacFranchiseUnified;
   // All Branches applies to new promos only. Editing and copying always
   // operate on an existing branch-specific record.
   $('promoPublishWrap').classList.toggle('hidden',!eligible||!!id);
   $('promoPublishTarget').disabled=!eligible||!!id;
   const selected=$('promoPublishTarget').value;
   const active=(state.branches||[]).filter(b=>b.active);
   $('promoPublishHint').textContent=selected==='all'?
    'Creates a separate editable promo in all '+active.length+' active branches. Existing promos are never overwritten.':
    'Creates this promo only in the selected branch. Use Copy to Branch afterward if needed.';
   const available=active.filter(b=>Number(b.id)!==branch);
   const target=$('promoCopyTarget'),before=target.value;
   target.innerHTML=available.map(b=>'<option value="'+b.id+'">'+esc(b.name)+'</option>').join('');
   if(available.some(b=>String(b.id)===before))target.value=before;
   $('promoCopyControls').classList.toggle('hidden',!window.donmacFranchiseUnified||!id||!available.length);
   $('promoCopyButton').disabled=!id||!available.length;
  }
  function renderAdminPromos(){
   const branch=state.branches.find(x=>Number(x.id)===Number(state.promoBranchId));
   $('adminPromosBody').innerHTML=catalogPage('promos',state.adminPromos).map(p=>
    '<tr><td><b>'+esc(p.name)+'</b><small class="muted"> '+esc(branch?.name||'')+'</small></td>'+
    '<td>'+esc(p.inclusion)+'</td><td class="num">'+peso(p.price)+'</td>'+
    '<td>'+p.foodLimit+' Food / '+p.coffeeLimit+' Coffee</td>'+
    '<td class="'+(p.active?'stock-ok':'stock-low')+'">'+(p.active?'ACTIVE':'DISABLED')+'</td>'+
    '<td><button class="table-btn" data-edit-promo="'+p.id+'">Edit</button>'+
    (p.active?'<button class="danger-link" data-archive-promo="'+p.id+'">Disable</button>':'')+'</td></tr>'
   ).join('');
   $('adminPromosBody').querySelectorAll('[data-edit-promo]').forEach(b=>
     b.onclick=()=>editPromo(Number(b.dataset.editPromo)));
   $('adminPromosBody').querySelectorAll('[data-archive-promo]').forEach(b=>
     b.onclick=()=>archivePromo(Number(b.dataset.archivePromo)));
  }
  catalogRenders.promos=renderAdminPromos;
  function clearPromoForm(){
   $('promoEditId').value='';$('promoName').value='';$('promoInclusion').value='';
   $('promoPrice').value='';$('promoFood').value='';$('promoCoffee').value='';
   $('promoActive').checked=true;
   if($('promoPublishTarget').querySelector('option[value="'+
      String(state.promoBranchId||'')+'"]'))
    $('promoPublishTarget').value=String(state.promoBranchId);
   syncPromoCopyControls();
  }
  function editPromo(id){
   const p=state.adminPromos.find(x=>x.id===id);if(!p)return;
   $('promoEditId').value=id;$('promoName').value=p.name;
   $('promoInclusion').value=p.inclusion;$('promoPrice').value=p.price;
   $('promoFood').value=p.foodLimit;$('promoCoffee').value=p.coffeeLimit;
   $('promoActive').checked=p.active;syncPromoCopyControls();
  }
  async function archivePromo(id){
   return withActionLock('archive-promo:'+id,async()=>{
    const p=state.adminPromos.find(x=>x.id===id);
    if(!p||!await window.donmacPrompt.confirm('Disable '+p.name+'?'))return;
    try{
     await api('/api/admin/promos/'+id,{method:'DELETE'});
     toast('Promo disabled.');await loadAdminAll();await loadCatalog();
    }catch(err){toast(err.message);}
   });
  }
  $('promoBranchFilter').addEventListener('change',async e=>{
   if(!window.donmacFranchiseUnified)return;
   state.promoBranchId=Number(e.target.value);clearPromoForm();
   $('promoPublishTarget').value=String(state.promoBranchId);
   syncPromoCopyControls();
   try{
    const result=await api('/api/admin/promos');
    state.adminPromos=result.promos||[];
    catalogPages.promos=1;renderAdminPromos();
   }catch(err){toast(err.message);}
  });
  $('promoPublishTarget').addEventListener('change',syncPromoCopyControls);
  $('promoCopyButton').addEventListener('click',async()=>{
   const id=Number($('promoEditId').value||0),
    sourceBranchId=Number($('promoBranchFilter').value),
    targetBranchId=Number($('promoCopyTarget').value);
   const source=state.branches.find(x=>Number(x.id)===sourceBranchId),
    target=state.branches.find(x=>Number(x.id)===targetBranchId),
    promo=state.adminPromos.find(x=>x.id===id);
   if(!id||!source||!target||!promo)return;
   if(!await window.donmacPrompt.confirm('Copy '+promo.name+' from '+source.name+
      ' to '+target.name+'? Each branch can edit its promo independently.'))return;
   await withActionLock('copy-promo:'+id+':'+targetBranchId,async()=>{
    try{
     await api('/api/admin/promos/'+id+'/copy',{
      method:'POST',body:{sourceBranchId,targetBranchId}});
     toast('Promo copied to '+target.name+'.');
    }catch(err){toast(err.message);}
   });
  });
  $('promoFormClear').onclick=clearPromoForm;
  $('promoForm').addEventListener('submit',async e=>{
   e.preventDefault();const form=e.currentTarget;
   await withFormLock(form,async()=>{
    const id=Number($('promoEditId').value||0),
     viewBranch=Number($('promoBranchFilter').value||state.promoBranchId||state.posBranchId),
     target=id?String(viewBranch):$('promoPublishTarget').value,
     allBranches=!id&&!!window.donmacFranchiseUnified&&target==='all',
     targetBranch=allBranches?viewBranch:Number(target||viewBranch),
     body={name:$('promoName').value.trim(),inclusion:$('promoInclusion').value.trim(),
      price:Number($('promoPrice').value),foodLimit:Number($('promoFood').value),
      coffeeLimit:Number($('promoCoffee').value),active:$('promoActive').checked,
      branchId:targetBranch};
    if(allBranches){
     const count=(state.branches||[]).filter(b=>b.active).length;
     if(!count){toast('No active branches are available.');return;}
     if(!await window.donmacPrompt.confirm(
      'Create '+body.name+' in all '+count+' active branches? Each branch will receive an independently editable promo. Existing promos will not be overwritten.',
      {title:'Confirm All Branches',confirmText:'Create for All',cancelText:'Cancel'}))return;
     body.targetBranches='all';
    }
    try{
     const saved=id?await api('/api/admin/promos/'+id,{method:'PUT',body}):
      await api('/api/admin/promos',{method:'POST',body});
     if(!id&&!allBranches){
      state.promoBranchId=targetBranch;
      $('promoBranchFilter').value=String(targetBranch);
     }
     toast(id?'Promo updated.':allBranches?
      'Promo created for '+Number(saved.count||0)+' active branches.':'Promo added.');
     await loadAdminAll();await loadCatalog();
     // Leave the newly published promo selected in the viewed branch.
     // Copy to Branch remains available on that individual record.
     const readyId=allBranches?
      Number(saved.created?.find(p=>Number(p.branchId)===Number(state.promoBranchId))?.id||0):
      Number(saved?.id||id||0);
     if(readyId&&state.adminPromos.some(p=>Number(p.id)===readyId))editPromo(readyId);
     else clearPromoForm();
    }catch(err){toast(err.message);}
   });
  });

  function renderAdminPackages(){$('adminPackagesBody').innerHTML=catalogPage('packages',state.adminPackages).map(p=>`<tr><td><b>${esc(p.name)}</b></td><td class="num">${peso(p.price)}</td><td>${p.items.length?`${p.items.length} product type(s)`:'<span class="stock-low">REQUIRED</span>'}</td><td class="${p.active?'stock-ok':'stock-low'}">${p.active?'ACTIVE':'DISABLED'}</td><td><button class="table-btn" data-edit-package="${p.id}">Edit</button>${p.active?`<button class="danger-link" data-archive-package="${p.id}">Disable</button>`:''}</td></tr>`).join('');$('adminPackagesBody').querySelectorAll('[data-edit-package]').forEach(b=>b.onclick=()=>editPackage(Number(b.dataset.editPackage)));$('adminPackagesBody').querySelectorAll('[data-archive-package]').forEach(b=>b.onclick=()=>archivePackage(Number(b.dataset.archivePackage)));}
  catalogRenders.packages=renderAdminPackages;
  function clearPackageForm(){$('packageEditId').value='';$('packageName').value='';$('packagePrice').value='';$('packageActive').checked=true;}
  function editPackage(id){const p=state.adminPackages.find(x=>x.id===id);if(!p)return;$('packageEditId').value=id;$('packageName').value=p.name;$('packagePrice').value=p.price;$('packageActive').checked=p.active;$('compositionPackage').value=String(id);loadComposition();}
  async function archivePackage(id){return withActionLock(`archive-package:${id}`,async()=>{const p=state.adminPackages.find(x=>x.id===id);if(!p||!await window.donmacPrompt.confirm(`Disable ${p.name}?`))return;try{await api(`/api/admin/packages/${id}`,{method:'DELETE'});toast('Package disabled.');await loadAdminAll();await loadCatalog();}catch(err){toast(err.message);}});}
  $('packageFormClear').onclick=clearPackageForm;$('packageForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await withFormLock(form,async()=>{const id=Number($('packageEditId').value||0),body={name:$('packageName').value.trim(),price:Number($('packagePrice').value),active:$('packageActive').checked};try{if(id)await api(`/api/admin/packages/${id}`,{method:'PUT',body});else await api('/api/admin/packages',{method:'POST',body});toast(id?'Package updated.':'Package added.');clearPackageForm();await loadAdminAll();await loadCatalog();}catch(err){toast(err.message);}});});
  function loadComposition(){const id=Number($('compositionPackage').value),p=state.adminPackages.find(x=>x.id===id);state.compositionRows=(p?.items||[]).map(x=>({...x}));renderComposition();}
  function renderComposition(){$('compositionList').innerHTML=state.compositionRows.map((r,i)=>`<div class="mini-row catalog-comp-row"><span><b>${esc(r.name)}</b></span><label>Qty <input class="catalog-inline-quantity" aria-label="Quantity for ${esc(r.name)}" type="number" min="1" step="1" value="${Number(r.qty)}" data-comp-qty="${i}" /></label><button class="danger-link" data-remove-comp="${i}">Remove</button></div>`).join('')||'<div class="muted tiny">No products assigned yet.</div>';$('compositionList').querySelectorAll('[data-remove-comp]').forEach(b=>b.onclick=()=>{state.compositionRows.splice(Number(b.dataset.removeComp),1);renderComposition();});window.DonMacCatalogBatch?.refresh('composition');}
  $('compositionList').addEventListener('input',event=>{
    const field=event.target.closest('[data-comp-qty]');if(!field)return;
    const row=state.compositionRows[Number(field.dataset.compQty)];
    if(row)row.qty=field.value===''?0:Number(field.value);
  });
  $('compositionPackage').onchange=loadComposition;$('saveComposition').onclick=()=>withActionLock('save-composition',async()=>{const id=Number($('compositionPackage').value);if(!id){toast('Choose a package first.');return;}try{await api(`/api/admin/packages/${id}/items`,{method:'PUT',body:{items:state.compositionRows.map(x=>({productId:x.productId,qty:x.qty}))}});toast('Package composition saved.');await loadAdminAll();await loadCatalog();}catch(err){toast(err.message);}});

  async function loadSettings(){try{const s=await api('/api/admin/settings');$('shopName').value=s.shopName||'';$('defaultReportEmail').value=s.defaultReportEmail||'';$('smtpStatus').innerHTML=`<b class="${s.smtp.configured?'stock-ok':'stock-low'}">${s.smtp.configured?'CONFIGURED':'NOT CONFIGURED'}</b><br>Host: ${esc(s.smtp.host)}:${s.smtp.port}<br>User: ${esc(s.smtp.user||'—')}<br><span class="tiny muted">Set SMTP_USER and SMTP_PASS on the server. Gmail App Passwords are supported over TLS port 465.</span>`;}catch(err){toast(err.message);}}
  $('settingsForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await withFormLock(form,async()=>{try{await api('/api/admin/settings',{method:'PUT',body:{shopName:$('shopName').value.trim(),defaultReportEmail:$('defaultReportEmail').value.trim()}});toast('Settings saved.');await loadSettings();}catch(err){toast(err.message);}});});


  function archiveComparisonStatus(meta){
    const status=$('archiveCompareStatus'),view=$('archiveCompareView'),expiration=$('archiveCompareExpiry');
    if(!meta?.uploaded){
      status.textContent='No archive has been uploaded for comparison.';
      view.disabled=true;
      expiration.textContent='Upload a new JSON data archive to enable 24-hour read-only comparison.';
      $('archiveCompareResult').classList.add('hidden');
      return;
    }
    const uploaded=formatDateTime(meta.uploadedAt),until=formatDateTime(meta.expiresAt);
    status.textContent=(meta.active?'Available':'Expired')+' · '+meta.filename+
      ' · Uploaded '+uploaded+(meta.uploadedBy?' by '+meta.uploadedBy:'');
    expiration.textContent=meta.active?
      'View-only comparison available until '+until+'. It will expire automatically after 24 hours.':
      'Comparison expired after 24 hours. Upload a new archive to compare again; this upload record remains visible.';
    view.disabled=!meta.active;
    if(!meta.active)$('archiveCompareResult').classList.add('hidden');
  }
  async function refreshArchiveComparison(){
    try{
      const meta=await api('/api/backups/comparison');
      archiveComparisonStatus(meta);
    }catch(err){archiveComparisonStatus(null);$('archiveCompareError').textContent='Could not check comparison status: '+err.message;$('archiveCompareError').classList.remove('hidden');}
  }
  function archiveComparisonError(message){
    $('archiveCompareError').textContent=message||'';
    $('archiveCompareError').classList.toggle('hidden',!message);
  }
  $('archiveCompareUpload').addEventListener('click',async()=>{
    const file=$('archiveCompareFile').files?.[0];
    archiveComparisonError('');
    if(!file){archiveComparisonError('Select the JSON file downloaded from Data Archive.');return;}
    if(!/\.json$/i.test(file.name)){archiveComparisonError('Only Don Mac JSON data archives can be compared.');return;}
    if(file.size>60*1024*1024){archiveComparisonError('Archive is larger than the 60 MB upload limit.');return;}
    if(!file.size){archiveComparisonError('The selected archive is empty.');return;}
    const button=$('archiveCompareUpload');
    button.disabled=true;button.setAttribute('aria-busy','true');
    const controller=new AbortController(),abortAfter=setTimeout(()=>controller.abort(),120000);
    try{
      const response=await fetch('/api/backups/comparison',{
        method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-Archive-Filename':file.name},
        body:file,signal:controller.signal
      });
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'Archive upload failed ('+response.status+').');
      toast('Read-only comparison ready for 24 hours. No live database records were changed.');
      $('archiveCompareFile').value='';
      $('archiveCompareResult').classList.add('hidden');
      archiveComparisonStatus(result);
    }catch(err){archiveComparisonError(err.name==='AbortError'?
      'Upload timed out. Try a smaller archive.':(err.message||'Unable to process archive.'));}
    finally{clearTimeout(abortAfter);button.disabled=false;button.removeAttribute('aria-busy');}
  });
  $('archiveCompareView').addEventListener('click',async()=>{
    archiveComparisonError('');
    const button=$('archiveCompareView');button.disabled=true;
    try{
      const result=await api('/api/backups/comparison?details=1');
      archiveComparisonStatus(result);
      $('archiveCompareRows').innerHTML=(result.tables||[]).map(row=>
        '<tr><td><strong>'+esc(row.table)+'</strong></td>'+
        '<td class="num">'+Number(row.archiveRows||0)+'</td>'+
        '<td class="num">'+Number(row.liveRows||0)+'</td>'+
        '<td class="num">'+Number(row.onlyArchive||0)+'</td>'+
        '<td class="num">'+Number(row.onlyLive||0)+'</td>'+
        '<td class="num">'+Number(row.changed||0)+'</td>'+
        '<td class="num">'+Number(row.identical||0)+'</td></tr>'
      ).join('')||'<tr><td colspan="7">No comparable tables in this archive.</td></tr>';
      $('archiveCompareResult').classList.remove('hidden');
    }catch(err){archiveComparisonError(err.message||'Comparison is unavailable.');await refreshArchiveComparison();}
    finally{button.disabled=false;await refreshArchiveComparison();}
  });
  $('archiveCompareClose').addEventListener('click',()=>$('archiveCompareResult').classList.add('hidden'));
  // A user who leaves this tab open must not retain access after expiration.
  setInterval(()=>{
    if($('admin-backups')?.classList.contains('active')&&$('view-catalog')?.classList.contains('active'))
      refreshArchiveComparison();
  },60000);

  async function loadBackups(){
    try{
      const d=await api('/api/backups');
      $('backupNote').textContent=d.supported
        ?'SQLite native backup and restore are available. Download copies to a separate safe location.'
        :'This installation runs PostgreSQL. Use Download Data Archive to save a read-only copy of business data. Native full-database backups and one-click restore require separate PostgreSQL backup infrastructure.';
      $('createBackup').disabled=!d.supported;
      $('createBackup').title=d.supported?'Create a native SQLite backup':
        'Native backups require PostgreSQL managed backup infrastructure.';
      $('backupBody').innerHTML=d.items.map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${esc(formatDateTime(x.createdAt))}</td><td class="num">${(x.size/1024).toFixed(1)} KB</td><td><a class="table-btn" href="/api/backups/${encodeURIComponent(x.name)}">Download</a> <button class="danger-link" data-restore="${esc(x.name)}">Restore</button></td></tr>`).join('')||
        '<tr><td colspan="4" class="muted">No native server backups to list. Business data can be exported using Download Data Archive.</td></tr>';
      $('backupBody').querySelectorAll('[data-restore]').forEach(b=>
        b.onclick=()=>restoreBackup(b.dataset.restore));
      $('retentionBackupStatus').textContent='Sales history follows your active plan. Data Archive exports are manual; no automatic off-site backup is enabled.';
      await refreshArchiveComparison();
    }catch(err){toast(err.message);}
  }
  $('downloadDataArchive').addEventListener('click',()=>{
    const link=document.createElement('a');
    link.href='/api/backups/data-export';
    link.download='DonMac_Data_Archive.json';
    document.body.appendChild(link);link.click();link.remove();
    toast('Requesting business data archive. Keep the downloaded file in a secure location.');
  });

  $('createBackup').onclick=()=>withActionLock('create-backup',async()=>{try{const d=await api('/api/backups',{method:'POST',timeoutMs:60000});toast(`Backup created: ${d.name}`);await loadBackups();}catch(err){toast(err.message);}});
  async function restoreBackup(name){return withActionLock(`restore-backup:${name}`,async()=>{if(!await window.donmacPrompt.confirm(`Restore ${name}? This will replace the current SQLite database.`))return;if(!await window.donmacPrompt.confirm('Final warning: a pre-restore backup will be created automatically. Continue with restore?'))return;try{await api(`/api/backups/${encodeURIComponent(name)}/restore`,{method:'POST',timeoutMs:60000});await window.donmacPrompt.notify('Database restored. Please sign in again.',{variant:'success',title:'Database Restored'});location.reload();}catch(err){toast(err.message);}});}

  function branchOptions(list,selected,includeAll=false,allLabel='All branches'){
   return (includeAll?'<option value="all">'+esc(allLabel)+'</option>':'')+list.map(b=>`<option value="${b.id}" ${String(b.id)===String(selected)?'selected':''}>${esc(b.name)}${b.active?'':' (inactive)'}</option>`).join('');
  }


  let transferBranchRequest=0;
  function blankTransferBranchSelect(select,label){
    if(select)select.innerHTML='<option value="">'+esc(label)+'</option>';
  }
  async function loadTransferBranches(chosenSource=null){
    const from=$('transferSourceBranch'),to=$('transferBranch'),hint=$('transferBranchHint');
    if(!from||!to||!state.user)return;
    const request=++transferBranchRequest,session=sessionGeneration;
    const preferred=Number(chosenSource||$('inventoryBranch')?.value||state.posBranchId||state.user.branchId||0);
    blankTransferBranchSelect(to,'Choose another branch');
    if(hint)hint.textContent='Loading active branches in your franchise…';
    try{
      const data=await api('/api/inventory/transfer-branches'+(preferred?'?sourceBranchId='+encodeURIComponent(preferred):''));
      if(request!==transferBranchRequest||session!==sessionGeneration)return;
      const sources=Array.isArray(data.branches)?data.branches:[],targets=Array.isArray(data.destinations)?data.destinations:[];
      const selected=sources.find(b=>Number(b.id)===Number(data.sourceBranchId));
      from.innerHTML=selected?'<option value="'+Number(selected.id)+'">'+esc(selected.name)+'</option>':
       '<option value="">No assigned source branch</option>';
      from.disabled=true;
      to.innerHTML='<option value="">Choose destination branch</option>'+
       targets.map(b=>'<option value="'+Number(b.id)+'">'+esc(b.name)+'</option>').join('');
      if(targets.length===1)to.value=String(targets[0].id);
      state.transferAvailable=targets.length>0;
      const transferButton=$('inventoryTransferTab');
      transferButton.disabled=!state.transferAvailable;
      transferButton.title=state.transferAvailable?'Transfer Inventory':'No other active branch is available.';
      transferButton.closest('.inv-operation-card')?.classList.toggle('hidden',state.user.role==='User'&&!state.transferAvailable);
      if(!state.transferAvailable)closeTransferEditorIfOpen();
      if(hint)hint.textContent=targets.length?
       'Outgoing branch is fixed. Destination must be another active branch owned by your franchise. Destination staff will Accept or Reject the request.':
       'No other active branch is available. Ask the owner to activate another branch.';
    }catch(err){
      if(request!==transferBranchRequest||session!==sessionGeneration)return;
      state.transferAvailable=false;
      $('inventoryTransferTab').disabled=true;
      $('inventoryTransferTab').closest('.inv-operation-card')?.classList.toggle('hidden',state.user.role==='User');
      closeTransferEditorIfOpen();
      blankTransferBranchSelect(from,'Branches unavailable');
      if(hint)hint.textContent='Could not load branches: '+err.message;
      throw err;
    }
  }
  async function loadBranches(){
   const d=await api('/api/branches');
   state.branches=d.branches||[];state.branchPricing=d.branchPricing||null;
   const active=state.branches.filter(x=>x.active);
   const inventoryBranch=$('inventoryBranch'),receivingBranch=$('replenishReceivingBranch');
   if(inventoryBranch){
     const allowed=state.user.role==='Admin'?state.branches:state.branches.filter(b=>Number(b.id)===Number(state.user.branchId));
     const candidate=Number(inventoryBranch.value||state.posBranchId||state.user.branchId||0);
     const current=allowed.some(b=>Number(b.id)===candidate)?candidate:allowed[0]?.id||0;
     inventoryBranch.innerHTML=branchOptions(allowed,current);
     inventoryBranch.value=String(current);
     inventoryBranch.disabled=state.user.role!=='Admin';
     if(state.user.role==='Admin')state.posBranchId=current;
     if(receivingBranch){
       const receivingChoices=allowed.filter(b=>b.active);
       receivingBranch.innerHTML=branchOptions(receivingChoices,current);
       receivingBranch.value=receivingChoices.some(b=>Number(b.id)===current)?String(current):'';
       receivingBranch.disabled=state.user.role!=='Admin';
     }
   }
   if(state.user.role==='Admin'){
     const selectedBranch=Number($('dashboardBranch').value||0);
     if(active.some(x=>x.id===selectedBranch))state.posBranchId=selectedBranch;
     if(!active.some(x=>x.id===state.posBranchId))state.posBranchId=active[0]?.id||null;
     $('posBranch').innerHTML=branchOptions(active,state.posBranchId);
     $('posBranch').classList.remove('hidden');$('posBranchReadOnly').classList.add('hidden');
     const dashboardSelected=$('dashboardBranch').value||'all',reportSelected=$('reportBranch').value||'all';
     $('dashboardBranch').innerHTML=branchOptions(state.branches,dashboardSelected,true,'All');
     $('dashboardBranch').value=state.branches.some(x=>String(x.id)===dashboardSelected)?dashboardSelected:'all';
     $('reportBranch').innerHTML=branchOptions(state.branches,reportSelected,true);
     $('reportBranch').value=state.branches.some(x=>String(x.id)===reportSelected)?reportSelected:'all';
     $('dashboardBranchWrap').classList.remove('hidden');$('reportBranch').classList.remove('hidden');
   } else {
     state.posBranchId=state.user.branchId;
     $('posBranch').classList.add('hidden');$('posBranchReadOnly').classList.remove('hidden');
     $('posBranchReadOnly').textContent=state.branches.find(x=>x.id===state.user.branchId)?.name||'No branch assigned';
     $('dashboardBranchWrap').classList.add('hidden');$('reportBranch').classList.add('hidden');
   }
   const promoFilter=$('promoBranchFilter'),promoWrap=$('promoBranchWrap');
   if(promoFilter){
     const eligible=state.user?.role==='Admin'&&!!window.donmacFranchiseUnified;
     promoWrap.classList.toggle('hidden',!eligible);
     const saved=Number(state.promoBranchId||promoFilter.value||state.posBranchId||0);
     const branch=active.find(b=>Number(b.id)===saved)||active[0];
     state.promoBranchId=branch?.id||null;
     promoFilter.innerHTML=branchOptions(active,state.promoBranchId);
     if(branch)promoFilter.value=String(branch.id);
     promoFilter.disabled=!eligible;
     const publish=$('promoPublishTarget'),previous=publish.value;
     publish.innerHTML='<option value="all">All Branches ('+active.length+')</option>'+
      branchOptions(active,state.promoBranchId);
     publish.value=previous==='all'||active.some(b=>String(b.id)===previous)?
       previous:String(state.promoBranchId||'');
     syncPromoCopyControls();
   }
   const previous=$('newUserBranch').value;
   $('newUserBranch').innerHTML=branchOptions(active,previous);
   if(state.user.role==='Admin')renderBranches();
   renderBranchAllowance();
  }


  function showUsersPage(page){
    const cashier=page==='cashiers';
    $('usersBranchesPage').hidden=cashier;
    $('usersCashiersPage').hidden=!cashier;
    for(const [id,chosen] of [['usersTabBranches',!cashier],['usersTabCashiers',cashier]]){
      const button=$(id);button.classList.toggle('active',chosen);
      button.setAttribute('aria-selected',String(chosen));
      button.tabIndex=chosen?0:-1;
    }
  }
  for(const button of document.querySelectorAll('[data-users-page]')){
    button.addEventListener('click',()=>showUsersPage(button.dataset.usersPage));
    button.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();const next=e.key==='Home'?'branches':e.key==='End'?'cashiers':
        button.dataset.usersPage==='cashiers'?'branches':'cashiers';
      showUsersPage(next);$(next==='branches'?'usersTabBranches':'usersTabCashiers').focus();
    });
  }
  showUsersPage('branches');
  let branchPage=1, cashiersPage=1;
  const managementPageSize=10;
  function renderManagementPager(navId,page,total,onPage){
    const nav=$(navId);if(!nav)return;
    const pages=Math.max(1,Math.ceil(total/managementPageSize));
    const current=Math.min(Math.max(1,page),pages);
    nav.innerHTML='<span>Page '+current+' of '+pages+' · '+total+' total</span>'+
      '<button type="button" data-page-nav="prev" '+(current===1?'disabled':'')+'>Previous</button>'+
      '<button type="button" data-page-nav="next" '+(current===pages?'disabled':'')+'>Next</button>';
    nav.querySelectorAll('[data-page-nav]').forEach(btn=>btn.onclick=()=>{
      onPage(Math.max(1,Math.min(pages,current+(btn.dataset.pageNav==='next'?1:-1))));
    });
  }
  function renderBranchAllowance(){
    const e=state.branchPricing;if(!e||state.user?.role!=='Admin')return;
    const blocked=e.plan==='PRO'&&!e.mayAdd;
    const detail=e.plan==='PRO'
      ?'Pro: '+e.totalBranches+'/3 branches · first included · ₱799 per extra active branch.'
      :'Business: '+e.activeBranches+' active branches · first included · ₱899 per extra active branch.';
    const msg=$('branchAllowanceNotice');
    if(msg)msg.textContent=detail+(blocked?' Upgrade to Business to add more.':'')+
      ' Next renewal total: ₱'+Number(e.nextRenewalAmount||0).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
    const btn=$('branchSaveButton'),editing=!!$('branchEditId').value;
    if(btn){btn.disabled=blocked&&!editing;btn.title=btn.disabled?'Upgrade to Business to add more.':'';}
    $('branchForm').classList.toggle('branch-limit-reached',blocked&&!editing);
  }
  function renderBranches(){
    const branches=state.branches||[];
    const totalPages=Math.max(1,Math.ceil(branches.length/managementPageSize));
    branchPage=Math.min(Math.max(1,branchPage),totalPages);
    const page=branches.slice((branchPage-1)*managementPageSize,branchPage*managementPageSize);
    $('branchesBody').innerHTML=page.map(b=>`<tr><td><b>${esc(b.name)}</b><div class="tiny muted">${esc([b.address,b.city,b.province].filter(Boolean).join(', '))}</div></td><td>${num(b.usersCount,0)} ${Number(b.usersCount)===1?'account':'accounts'}<div class="tiny muted">${num(b.salesCount,0)} ${Number(b.salesCount)===1?'sale':'sales'}</div></td><td class="${b.active?'stock-ok':'stock-low'}">${b.active?'ACTIVE':'INACTIVE'}</td><td><button class="table-btn" data-edit-branch="${b.id}">Edit</button><button class="danger-link" data-delete-branch="${b.id}">Delete</button></td></tr>`).join('')||'<tr><td colspan="4">No branches.</td></tr>';
    $('branchesBody').querySelectorAll('[data-edit-branch]').forEach(b=>b.onclick=()=>editBranch(Number(b.dataset.editBranch)));
    $('branchesBody').querySelectorAll('[data-delete-branch]').forEach(b=>b.onclick=()=>deleteBranch(Number(b.dataset.deleteBranch)));
    renderManagementPager('branchesPagination',branchPage,branches.length,next=>{branchPage=next;renderBranches();});
  }

  function clearBranchForm(){
   $('branchEditId').value='';$('branchName').value='';$('branchAddress').value='';for(const id of ['branchCity','branchProvince','branchPostalCode','branchPhone','branchDescription'])$(id).value='';$('branchCountry').value='Philippines';$('branchActive').checked=true;$('branchFormTitle').textContent='New Branch';renderBranchAllowance();
  }

  function editBranch(id){
   const b=state.branches.find(x=>x.id===id);if(!b)return;
   $('branchEditId').value=id;$('branchName').value=b.name;$('branchAddress').value=b.address;for(const [id,key] of [['branchCity','city'],['branchProvince','province'],['branchPostalCode','postalCode'],['branchPhone','phone'],['branchDescription','description']])$(id).value=b[key]||'';$('branchCountry').value=b.country||'Philippines';$('branchActive').checked=!!b.active;$('branchFormTitle').textContent='Edit Branch';renderBranchAllowance();$('branchName').focus();
  }

  async function deleteBranch(id){
   return withActionLock('delete-branch:'+id,async()=>{
     const b=state.branches.find(x=>x.id===id);if(!b||!await window.donmacPrompt.confirm('Delete '+b.name+'? If this branch has users or sales, disable it instead.'))return;
     try{await api('/api/branches/'+id,{method:'DELETE'});toast('Branch deleted.');clearBranchForm();await loadBranches();await loadUsers();}catch(err){toast(err.message);}
   });
  }

  const CASHIER_ACCESS=['transactions.view','expenses.view','expenses.manage','dashboard.view','inventory.view','messages.view','reports.view'];
  function selectedCashierGrants(){
    const selected=CASHIER_ACCESS.filter(key=>$('cashierAccessControls')?.
      querySelector('input[data-cashier-grant="'+key+'"]')?.checked);
    if(selected.includes('expenses.manage')&&!selected.includes('expenses.view'))selected.push('expenses.view');
    selected.push($('cashierReportWindow')?.value||'report.window.day');
    return selected;
  }
  function setCashierGrants(grants=[]){
    const enabled=new Set(grants);
    for(const input of document.querySelectorAll('#cashierAccessControls [data-cashier-grant]')){
      input.checked=enabled.has(input.dataset.cashierGrant);
    }
    if($('cashierReportWindow'))$('cashierReportWindow').value=['report.window.day','report.window.week','report.window.month'].find(x=>enabled.has(x))||'report.window.day';
    syncCashierGrantControls();
  }
  function syncCashierGrantControls(){
    const cashier=$('newRole').value==='User';
    $('cashierAccessControls')?.classList.toggle('hidden',!cashier);
    const manage=$('cashierAccessControls')?.querySelector('[data-cashier-grant="expenses.manage"]');
    const view=$('cashierAccessControls')?.querySelector('[data-cashier-grant="expenses.view"]');
    if(view&&manage){
      if(manage.checked)view.checked=true;
      view.disabled=manage.checked;
    }
  }
  $('cashierAccessControls')?.addEventListener('change',event=>{
    if(event.target?.dataset.cashierGrant==='expenses.view'&&!event.target.checked){
      const manage=$('cashierAccessControls')?.querySelector('[data-cashier-grant="expenses.manage"]');
      if(manage)manage.checked=false;
    }
    syncCashierGrantControls();
  });
  function toggleUserBranch(){
   const show=$('newRole').value==='User';$('newUserBranchWrap').classList.toggle('hidden',!show);$('newUserBranch').required=show;syncCashierGrantControls();
  }

  async function deleteUser(id){
   return withActionLock('delete-user:'+id,async()=>{
     const u=state.userList.find(x=>x.id===id);if(!u||!await window.donmacPrompt.confirm('Delete '+u.username+'? Cashiers with transaction history must be deactivated instead.'))return;
     try{await api('/api/users/'+id,{method:'DELETE'});toast('Cashier deleted.');clearUserForm();await loadUsers();}catch(err){toast(err.message);}
   });
  }

  function initBranchControls(){
   $('posBranch').onchange=()=>{void switchPosBranch($('posBranch').value);};
   $('newRole').onchange=toggleUserBranch;$('branchFormClear').onclick=clearBranchForm;
   $('branchForm').addEventListener('submit',async e=>{
     e.preventDefault();await withFormLock(e.currentTarget,async()=>{
       const id=Number($('branchEditId').value||0),body={name:$('branchName').value.trim(),address:$('branchAddress').value.trim(),city:$('branchCity').value.trim(),province:$('branchProvince').value.trim(),postalCode:$('branchPostalCode').value.trim(),country:$('branchCountry').value,phone:$('branchPhone').value.trim(),description:$('branchDescription').value.trim(),active:$('branchActive').checked};
       try{await api('/api/branches'+(id?'/'+id:''),{method:id?'PUT':'POST',body});toast(id?'Branch updated.':'Branch created.');clearBranchForm();await loadBranches();await loadUsers();}catch(err){toast(err.message);}
     });
   });
   const today=manilaToday();$('trendTo').value=today;$('trendFrom').value=new Date(Date.parse(today+'T00:00:00Z')-9*86400000).toISOString().slice(0,10);
   const toggleRange=()=>{const custom=$('trendView').value==='custom';$('trendFromWrap').classList.toggle('hidden',!custom);$('trendToWrap').classList.toggle('hidden',!custom);};
   $('trendView').onchange=()=>{toggleRange();if($('trendView').value!=='custom'||($('trendFrom').value&&$('trendTo').value&&$('trendFrom').value<=$('trendTo').value&&$('trendFrom').checkValidity()&&$('trendTo').checkValidity()))loadDashboard();};
   $('applyTrend').onclick=loadDashboard;$('dashboardBranch').onchange=()=>{
      const selected=Number($('dashboardBranch').value||0);
      if(state.user?.role==='Admin'&&state.branches.some(x=>x.id===selected&&x.active)){
        $('posBranch').value=String(selected);
        void switchPosBranch(selected);
        refreshPosDailyCount();
      }
      loadDashboard();
    };
   toggleRange();
  }


  function renderUsers(){
    const rows=state.userList||[];
    const pages=Math.max(1,Math.ceil(rows.length/managementPageSize));
    cashiersPage=Math.min(Math.max(1,cashiersPage),pages);
    const page=rows.slice((cashiersPage-1)*managementPageSize,cashiersPage*managementPageSize);
    $('usersBody').innerHTML=page.map(u=>`<tr><td><b>${esc(u.fullName||u.username)}</b><div class="tiny muted">${esc(u.username)}</div><div class="tiny muted">${!u.email?'No recovery email · OTP unavailable':u.emailVerified===true?'Email verified':'Email not yet verified'}</div></td><td>${esc(u.roleLabel||u.role)}</td><td>${esc(u.branchName||'All branches')}</td><td class="${u.active?'stock-ok':'stock-low'}">${u.active?'ACTIVE':'INACTIVE'}</td><td>${u.hasWebPassword?'SET':'RESET REQUIRED'}</td><td><button class="table-btn" data-edit-user="${u.id}">Edit</button>${u.isOwner?'':`<button class="danger-link" data-delete-user="${u.id}">Delete</button>`}</td></tr>`).join('')||'<tr><td colspan="6">No staff accounts found.</td></tr>';
    $('usersBody').querySelectorAll('[data-edit-user]').forEach(b=>b.onclick=()=>editUser(Number(b.dataset.editUser),rows));
    $('usersBody').querySelectorAll('[data-delete-user]').forEach(b=>b.onclick=()=>deleteUser(Number(b.dataset.deleteUser)));
    renderManagementPager('usersPagination',cashiersPage,rows.length,next=>{cashiersPage=next;renderUsers();});
  }
  async function loadUsers(){
    if(state.user?.role!=='Admin')return;
    try{await loadBranches();const d=await api('/api/users');state.userList=d.users||[];renderUsers();}catch(err){toast(err.message);}
  }
  let cashierPhotoProcessing=false;
  function cashierPhotoNotice(message){
    const el=$('cashierPhotoError');el.textContent=message||'';
    el.classList.toggle('hidden',!message);
  }
  function showCashierPhoto(data){
    const avatar=$('cashierPhotoAvatar');
    const image=typeof data==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(data);
    if(image){
      avatar.innerHTML='<img src="'+esc(data)+'" alt="Cashier profile preview" decoding="async"/>';
      $('cashierPhotoRemove').disabled=false;
    }else{
      avatar.innerHTML='<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
      $('cashierPhotoRemove').disabled=true;
    }
  }
  async function decodeCashierPhoto(file){
    if(file.size>1024*1024)throw new Error('Photo is larger than 1 MB. Select an image under 1 MB.');
    if(file.size<32||!['image/jpeg','image/png','image/webp'].includes(file.type))
      throw new Error('Invalid photo. Use JPG, PNG, or WebP under 1 MB.');
    const header=new Uint8Array(await file.slice(0,16).arrayBuffer());
    const valid=file.type==='image/jpeg'&&header[0]===255&&header[1]===216&&header[2]===255||
      file.type==='image/png'&&[137,80,78,71,13,10,26,10].every((x,i)=>header[i]===x)||
      file.type==='image/webp'&&String.fromCharCode(...header.slice(0,4))==='RIFF'&&String.fromCharCode(...header.slice(8,12))==='WEBP';
    if(!valid)throw new Error('Photo could not be decoded. File type and contents do not match.');
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;
      try{await img.decode();}catch(_){throw new Error('Photo could not be decoded. Select a different JPG, PNG, or WebP image.');}
      if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth>12000||img.naturalHeight>12000)
        throw new Error('Photo dimensions are invalid or too large.');
      const max=200,ratio=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Unable to process this photo.');
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',.82);
      if(!/^data:image\/jpeg;base64,/.test(data)||data.length>165000)
        throw new Error('Photo processing failed. Try a smaller or simpler picture.');
      return data;
    }finally{URL.revokeObjectURL(url);}
  }
  $('cashierPhotoFile').addEventListener('change',async e=>{
    const file=e.target.files?.[0];if(!file)return;
    cashierPhotoNotice('');
    cashierPhotoProcessing=true;
    try{
      const encoded=await decodeCashierPhoto(file);
      $('cashierPhotoData').value=encoded;showCashierPhoto(encoded);
    }catch(err){cashierPhotoNotice(err.message||'Photo could not be decoded.');}
    finally{cashierPhotoProcessing=false;$('cashierPhotoFile').value='';}
  });
  $('cashierPhotoRemove').addEventListener('click',()=>{
    $('cashierPhotoData').value='';showCashierPhoto(null);cashierPhotoNotice('');
  });
  function clearUserForm(){
    $('userEditId').value='';$('cashierPhotoData').value='';showCashierPhoto(null);cashierPhotoNotice('');
    for(const id of ['newUsername','newFullName','newUserEmail','newUserPhone','newPassword'])$(id).value='';
    $('newUsername').readOnly=false;$('newPassword').required=true;$('newPassword').type='password';
    $('toggleCashierPassword').setAttribute('aria-label','Show cashier password');
    $('newRole').disabled=false;$('newRole').options[1].text='Co-Owner';$('newRole').value='User';
    $('newUserActive').disabled=false;$('newUserActive').checked=true;setCashierGrants([]);toggleUserBranch();updateStaffEmailWarning();
  }
  function editUser(id,users){
    const u=users.find(x=>x.id===id);if(!u)return;
    $('userEditId').value=id;$('newUsername').value=u.username;$('newUsername').readOnly=true;
    $('cashierPhotoData').value=u.photoData||'';showCashierPhoto(u.photoData);cashierPhotoNotice('');
    $('newFullName').value=u.fullName||'';$('newUserEmail').value=u.email||'';$('newUserPhone').value=u.phone||'';
    $('newPassword').value='';$('newPassword').required=false;$('newPassword').type='password';
    $('newRole').value=u.role;$('newRole').disabled=!!u.isOwner;
    $('newRole').options[1].text=u.isOwner?'Owner/Admin (fixed)':'Co-Owner/Admin';
    $('newUserBranch').value=String(u.branchId||'');
    $('newUserActive').checked=!!u.active;$('newUserActive').disabled=!!u.isOwner;
    setCashierGrants(u.accessPermissions||[]);toggleUserBranch();updateStaffEmailWarning(u.emailVerified===true);
  }
  $('toggleCashierPassword').onclick=()=>{
    const input=$('newPassword');
    input.type=input.type==='password'?'text':'password';
    $('toggleCashierPassword').setAttribute('aria-label',input.type==='text'?'Hide cashier password':'Show cashier password');
    $('toggleCashierPassword').setAttribute('title',input.type==='text'?'Hide password':'Show password');
  };
  function updateStaffEmailWarning(verified=false){
    const warning=$('newUserEmailWarning'),email=$('newUserEmail').value.trim();
    if(!warning)return;
    warning.textContent=!email?
      'Warning: without an email, the employee can sign in but cannot recover a forgotten password using OTP. The Owner can add an email later.':
      verified?'This email has been verified using OTP. Changes to the email will require new verification.':
      'Email is not yet verified. The employee must receive and successfully confirm an OTP during password recovery to verify the address.';
  }
  $('newUserEmail').addEventListener('input',()=>updateStaffEmailWarning());
  $('userFormClear').onclick=clearUserForm;
  $('userForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget;
    if(cashierPhotoProcessing){cashierPhotoNotice('Photo is still processing. Retry Save when ready.');return;}
    await withFormLock(form,async()=>{
      const id=Number($('userEditId').value||0);
      const body={username:$('newUsername').value.trim(),password:$('newPassword').value,
        fullName:$('newFullName').value.trim(),email:$('newUserEmail').value.trim(),
        photoData:$('cashierPhotoData').value||null,
        phone:$('newUserPhone').value.trim(),role:$('newRole').value,
        branchId:$('newRole').value==='User'?Number($('newUserBranch').value):null,
        active:$('newUserActive').checked,accessPermissions:$('newRole').value==='User'?selectedCashierGrants():[]};
      try{
        if(!body.email&&!await window.donmacPrompt.confirm('This employee will be created or updated without a recovery email. If they forget their password, they cannot receive an OTP until you add an email. Continue?'))return;
        if(id)await api(`/api/users/${id}`,{method:'PUT',body});
        else await api('/api/users',{method:'POST',body});
        toast(id?'Cashier updated.':'Cashier created.');
        if(id===Number(state.user?.id)){state.user=(await api('/api/auth/me')).user;applyTopbarPhoto();}
        window.donmacChat?.refreshContacts?.();clearUserForm();await loadUsers();await loadBranches();renderBranches();
      }catch(err){toast(err.message);}
    });
  });

  function formatDateTime(v){if(!v)return'';const s=String(v);if(!/[zZ]|[+-]\d\d:\d\d$/.test(s))return s.replace('T',' ');const d=new Date(s);return new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(d);}
  function formatDateTimeDetailed(v){if(!v)return'';const s=String(v);if(!/[zZ]|[+-]\d\d:\d\d$/.test(s))return s.replace('T',' ');const d=new Date(s);return new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'medium'}).format(d);}
  // The new franchise keeps its own read-only System Logs view. The older
  // shared-account filter layer remains independent and unchanged.
  const liveLogView={rows:[],page:1,filter:'All',search:'',limit:500,truncated:false};
  function ensureLiveLogControls(){
    if($('liveSystemLogControls'))return;
    const controls=document.createElement('div');
    controls.id='liveSystemLogControls';controls.className='live-system-log-controls';
    controls.innerHTML='<label>Category <select id="liveLogCategory" aria-label="Filter system log category">'+
      '<option value="All">All categories</option>'+
      '<option value="Sales">Sales</option>'+
      '<option value="Inventory">Inventory</option>'+
      '<option value="Expenses">Expenses</option></select></label>'+
      '<label>Search <input id="liveLogSearch" type="search" placeholder="Search activity, branch, actor or reference" autocomplete="off"></label>'+
      '<span id="liveLogCount" class="live-log-count" role="status"></span>';
    $('logsList').before(controls);
    $('liveLogCategory').addEventListener('change',e=>{
      liveLogView.filter=e.target.value;liveLogView.page=1;renderLiveLogs();
    });
    $('liveLogSearch').addEventListener('input',e=>{
      liveLogView.search=e.target.value.trim().toLowerCase();
      liveLogView.page=1;renderLiveLogs();
    });
  }
  function renderLiveLogs(){
    const source=liveLogView.rows;
    const matching=source.filter(log=>
      (liveLogView.filter==='All'||log.category===liveLogView.filter)&&
      (!liveLogView.search||
       [log.category,log.status,log.actor,log.activity,log.remark,log.reference]
        .join(' ').toLowerCase().includes(liveLogView.search)));
    const pageSize=10,pages=Math.max(1,Math.ceil(matching.length/pageSize));
    liveLogView.page=Math.max(1,Math.min(liveLogView.page,pages));
    const entries=matching.slice((liveLogView.page-1)*pageSize,liveLogView.page*pageSize);
    $('logsList').innerHTML=entries.map(l=>
      '<article class="log-row live-log-row"><div class="log-meta"><b>'+esc(l.status||'LOG')+'</b>'+
      '<span class="live-log-category">'+esc(l.category||'Other')+'</span>'+
      '<span>'+esc(l.actor||'')+'</span><span>'+esc(formatDateTime(l.createdAt))+'</span>'+
      (l.remark?'<span>· '+esc(l.remark)+'</span>':'')+'</div>'+
      '<p class="live-log-activity">'+esc(l.activity||'')+'</p></article>'
    ).join('')||'<div class="empty-state">No matching events in this franchise’s recorded audit history.</div>';
    $('liveLogCount').textContent=matching.length+' matching event(s) · '+
      source.length+' recent recorded events'+(liveLogView.truncated?' · limited history':'');
    const pagination=$('systemLogsPagination');
    pagination.replaceChildren();
    const previous=document.createElement('button'),next=document.createElement('button');
    previous.type='button';next.type='button';
    previous.textContent='Previous';next.textContent='Next';
    previous.disabled=liveLogView.page<=1;next.disabled=liveLogView.page>=pages;
    const position=document.createElement('span');
    position.textContent='Page '+liveLogView.page+' of '+pages;
    previous.onclick=()=>{liveLogView.page--;renderLiveLogs();};
    next.onclick=()=>{liveLogView.page++;renderLiveLogs();};
    pagination.append(previous,position,next);
  }
  async function loadLogs(){
    try{
      const d=await api('/api/system-logs?limit=500');
      if(state.user?.liveMode){
        ensureLiveLogControls();
        liveLogView.rows=Array.isArray(d.logs)?d.logs:[];
        liveLogView.truncated=Boolean(d.truncated);
        renderLiveLogs();
      }else{
        $('logsList').innerHTML=(d.logs||[]).map(l=>
          '<div class="log-row"><div class="log-meta"><b>'+esc(l.status||'LOG')+
          '</b><span>'+esc(l.actor||'')+'</span><span>'+esc(formatDateTime(l.createdAt))+
          '</span>'+(l.remark?'<span>· '+esc(l.remark)+'</span>':'')+
          '</div><pre>'+esc(l.activity)+'</pre></div>'
        ).join('')||'<div class="empty-state">No system logs.</div>';
      }
    }catch(err){
      if(state.user?.liveMode){
        $('logsList').innerHTML='<div class="empty-state">'+
          'Unable to load this franchise’s system history: '+esc(err.message)+
          '. Use Refresh to retry.</div>';
      }
      toast(err.message);
    }
  }
  $('cashiersTableRefresh').onclick=loadUsers;
  $('branchesTableRefresh').onclick=async()=>{try{await loadBranches();}catch(err){toast(err.message);}};
  $('refreshLogs').onclick=loadLogs;

  window.addEventListener('resize',()=>{if(state.dashboard)renderDashboard();});
  setInterval(()=>{$('clock').textContent=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date());updatePosDateTime();},1000);
  initBranchControls();
  boot().catch(err=>{console.error(err);toast(err.message||'Unable to start the POS.');showAuth(false);$('authHint').textContent='Cannot reach the POS server. Keep START COFFEE POS open, then refresh this page.';});
  window.DonMacCatalogBatchBridge={
    source(kind){return kind==='recipe'?state.adminIngredients.filter(x=>x.active).map(x=>({id:x.id,name:x.name,unit:x.uom})):
      state.adminProducts.filter(x=>x.active).map(x=>({id:x.id,name:x.name,unit:x.category}));},
    selected(kind){return kind==='recipe'?state.recipeRows.map(x=>x.ingredientId):state.compositionRows.map(x=>x.productId);},
    add(kind,ids){
      if(kind==='recipe'){
        for(const id of ids){const x=state.adminIngredients.find(x=>x.active&&x.id===Number(id));
          if(x&&!state.recipeRows.some(r=>r.ingredientId===x.id))state.recipeRows.push({ingredientId:x.id,code:x.code,name:x.name,uom:x.uom,quantity:1,cost:null});}
        renderRecipe();
      }else{
        for(const id of ids){const x=state.adminProducts.find(x=>x.active&&x.id===Number(id));
          if(x&&!state.compositionRows.some(r=>r.productId===x.id))state.compositionRows.push({productId:x.id,name:x.name,qty:1});}
        renderComposition();
      }
    }
  };

})();
