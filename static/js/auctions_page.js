(function(){
'use strict';

/* ═══════════════ CONFIG ═══════════════ */
const REFRESH = 5000, TICK = 1000, WS_RETRY = 3000, TOAST_MS = 5000;
const AUCTION_GUILD_ID = '1468577981868937258';
let currentView = 'floor', session = null, ws = null, wsTimer = null, refreshTimer = null, tickTimer = null;
let allAuctions = [], modalId = null;
let favoriteIds = new Set();
let reqIsManager = false;
let _onlineUsers = [], _onlineCount = 0;

/* ═══════════════ UTIL ═══════════════ */
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
function esc(s){ const d=document.createElement('div'); d.textContent=s||''; return d.innerHTML; }
// SECURITY: only allow http(s) and same-origin relative URLs in href/src.
// Blocks javascript:, data:, vbscript:, file: etc.
function safeUrl(u, fallback){
  if(!u||typeof u!=='string')return fallback||'#';
  const t=u.trim();
  if(!t)return fallback||'#';
  if(t.startsWith('/')&&!t.startsWith('//'))return esc(t);
  if(/^https?:\/\//i.test(t))return esc(t);
  return fallback||'#';
}
function fmtNum(n){ if(n==null)return'—'; n=+n; if(n>=1e6)return(n/1e6).toFixed(1)+'M'; if(n>=1e3)return(n/1e3).toFixed(1)+'k'; return n.toLocaleString('fr-FR'); }
function fmtPrice(n,currency){ return n==null?'—':Number(n).toLocaleString('fr-FR')+' '+(currency||'$'); }
function fmtTime(s){ if(!s||s<=0)return'00:00:00'; const h=Math.floor(s/3600),m=Math.floor(s%3600/60),sec=Math.floor(s%60); return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`; }
function fmtAgo(ts){ if(!ts)return''; const s=Math.floor(Date.now()/1000-ts); if(s<60)return s+'s'; if(s<3600)return Math.floor(s/60)+'min'; if(s<86400)return Math.floor(s/3600)+'h'; return Math.floor(s/86400)+'j'; }
function userLink(name, userId){ if(!userId)return`<b>${esc(name||'???')}</b>`; return`<a class="auc-user-link" href="#" data-profile-uid="${esc(String(userId))}">${esc(name||'???')}</a>`; }
function goToProfile(userId){ switchView('profile'); $$('.auc-nav__item').forEach(el=>el.classList.toggle('auc-nav__item--active',el.dataset.view==='profile')); loadProfile(String(userId)); }
function csrf(){ const m=document.cookie.match(/(?:^|; )csrf_token=([^;]*)/); return m?decodeURIComponent(m[1]):''; }
let _loginToastShown=false;
function _showLoginRequired(){
  if(_loginToastShown)return;
  _loginToastShown=true;
  session={logged_in:false};renderUserArea();
  toast('Connectez-vous pour accéder à cette fonctionnalité','info','🔒');
  // Show global login banner if not already present
  if(!document.getElementById('login-required-banner')){
    const banner=document.createElement('div');
    banner.id='login-required-banner';
    banner.className='auc-login-banner';
    banner.innerHTML=`<span>🔒 Certaines fonctionnalités nécessitent une connexion</span><a href="/login?next=/auctions" class="auc-btn auc-btn--login" style="margin-left:12px;padding:6px 18px;font-size:.9rem">Connexion Discord</a><button onclick="this.parentNode.remove()" style="background:none;border:none;color:inherit;cursor:pointer;margin-left:8px;font-size:1.1rem">&times;</button>`;
    const topbar=document.querySelector('.auc-topbar');
    if(topbar)topbar.parentNode.insertBefore(banner,topbar.nextSibling);
  }
}
async function api(url,opts={}){ const h={'Content-Type':'application/json','X-CSRF-Token':csrf()}; const r=await fetch(url,{...opts,headers:{...h,...(opts.headers||{})}}); if(r.status===401){_showLoginRequired();throw new Error('LOGIN_REQUIRED');} if(!r.ok)throw new Error('API '+r.status); try{return await r.json();}catch(_){throw new Error('Réponse invalide du serveur');} }

/* ═══════════════ THEME ═══════════════ */
function isLight(){return document.documentElement.getAttribute('data-theme')==='light'}
function themeColors(){
  return isLight()
    ?{line:'#0d9488',lineBg:'rgba(13,148,136,.1)',point:'#0d9488',pointBorder:'#fff',avg:'rgba(217,119,6,.4)',legend:'#475569',ttBg:'#fff',ttTitle:'#0f172a',ttBody:'#475569',ttBorder:'rgba(15,23,42,.08)',tick:'#94a3b8',grid:'rgba(15,23,42,.06)'}
    :{line:'#2dd4a8',lineBg:'rgba(45,212,168,.1)',point:'#2dd4a8',pointBorder:'#161d27',avg:'rgba(245,183,49,.35)',legend:'#8b96a8',ttBg:'#1e2733',ttTitle:'#e8ecf1',ttBody:'#8b96a8',ttBorder:'#28333f',tick:'#5c6a7e',grid:'#28333f'};
}
function applyTheme(t){
  document.documentElement.setAttribute('data-theme',t);
  try{localStorage.setItem('auc-theme',t)}catch(e){}
  if(priceChart)renderPriceChart(priceChart._aucPoints,priceChart._aucName);
}
// Apply saved theme immediately (before DOM ready) to prevent flash
(function(){
  let t;
  try{t=localStorage.getItem('auc-theme')}catch(e){}
  if(!t)t='dark';
  document.documentElement.setAttribute('data-theme',t);
})();

const chevronSVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
const clockSVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';

/* ═══════════════ ACTIVITY TICKER ═══════════════ */
const ACTIVITY_MAX = 20;
let activityItems = [];

function initActivityTicker(){
  // Inject the ticker strip after topbar
  const topbar=$('.auc-topbar');
  if(!topbar||$('#activity-ticker'))return;
  const strip=document.createElement('div');
  strip.className='auc-activity';
  strip.id='activity-ticker';
  strip.innerHTML='<div class="auc-activity__track" id="activity-track"><span class="auc-activity__empty">En attente d\'activité en direct...</span></div>';
  topbar.after(strip);
}

function addActivity(icon, name, verb, price, title, time, userId, auctionId){
  const track=$('#activity-track');
  if(!track)return;
  // Remove empty message
  const empty=track.querySelector('.auc-activity__empty');
  if(empty)empty.remove();

  activityItems.push({icon,name,verb,price,title,time,userId,auctionId});
  if(activityItems.length>ACTIVITY_MAX)activityItems.shift();

  rebuildActivityTrack();
}

function rebuildActivityTrack(){
  const track=$('#activity-track');
  if(!track)return;
  // Duplicate items for seamless loop
  const items=activityItems.map(it=>{
    const titleHtml=it.auctionId
      ?`<a href="#" class="auc-activity__link" data-auction-id="${esc(it.auctionId)}">${esc(it.title)}</a>`
      :esc(it.title);
    return `<span class="auc-activity__item">`+
      `<span class="auc-activity__icon">${it.icon}</span>`+
      `<span class="auc-activity__name">${it.userId?userLink(it.name,it.userId):esc(it.name)}</span>`+
      `<span>${it.verb}</span>`+
      `<span class="auc-activity__price">${it.price}</span>`+
      `<span>sur</span>`+
      `<span class="auc-activity__title">${titleHtml}</span>`+
      `<span class="auc-activity__time">${it.time}</span>`+
    `</span>`+
    `<span class="auc-activity__sep">•</span>`;
  }).join('');
  // Duplicate content for seamless infinite scroll
  track.innerHTML=items+items;
  // Adjust animation speed based on content width
  const half=track.scrollWidth/2;
  const speed=Math.max(15,half/50); // ~50px/s
  track.style.animationDuration=speed+'s';
}

function seedActivityFromAuctions(){
  // Seed ticker with recent bids from loaded auctions
  const recent=allAuctions
    .filter(a=>a.status==='ACTIVE'&&a.total_bids>0&&a.bidder_name)
    .sort((a,b)=>(b.end_time||0)-(a.end_time||0))
    .slice(0,8);
  for(const a of recent){
    activityItems.push({
      icon:'⚡',
      name:a.bidder_name||'???',
      verb:'a enchéri',
      price:fmtPrice(a.current_bid,a.currency),
      title:a.title||'???',
      time:'',
      userId:a.current_bidder_id,
      auctionId:a.auction_id
    });
  }
  if(activityItems.length)rebuildActivityTrack();
}

/* ═══════════════ TOAST ═══════════════ */
function toast(msg,type='bid',icon=''){
  const c=$('#toasts'),el=document.createElement('div');
  el.className=`auc-toast auc-toast--${type}`;
  if(icon){const sp=document.createElement('span');sp.innerHTML=icon;el.appendChild(sp);}
  const txtSpan=document.createElement('span');
  txtSpan.innerHTML=msg;
  el.appendChild(txtSpan);
  // Dismiss button
  const xBtn=document.createElement('button');xBtn.className='auc-toast__close';xBtn.innerHTML='&times;';
  xBtn.addEventListener('click',()=>{el.classList.add('auc-toast--out');setTimeout(()=>el.remove(),200)});
  el.appendChild(xBtn);
  c.appendChild(el);
  const durations={error:5000,ok:2500,success:2500,bid:3000,end:3000,info:3000};
  const ms=durations[type]||TOAST_MS;
  setTimeout(()=>{if(el.parentNode){el.classList.add('auc-toast--out');setTimeout(()=>el.remove(),200)}},ms);
}

/* ═══════════════ CONFIRM DIALOG ═══════════════ */
function confirmDialog(title,msg,{icon='⚠️',okLabel='Confirmer',danger=true}={}){
  return new Promise(resolve=>{
    const ov=$('#confirm-overlay');
    $('#confirm-icon').textContent=icon;
    $('#confirm-title').textContent=title;
    $('#confirm-msg').textContent=msg;
    const okBtn=$('#confirm-ok');
    okBtn.textContent=okLabel;
    okBtn.className=danger?'auc-btn auc-btn--danger':'auc-btn auc-btn--login';
    ov.style.display='';
    function cleanup(val){ov.style.display='none';$('#confirm-ok').removeEventListener('click',onOk);$('#confirm-cancel').removeEventListener('click',onCancel);document.removeEventListener('keydown',onKey);resolve(val);}
    function onOk(){cleanup(true)}
    function onCancel(){cleanup(false)}
    function onKey(e){if(e.key==='Escape')cleanup(false);}
    $('#confirm-ok').addEventListener('click',onOk);
    $('#confirm-cancel').addEventListener('click',onCancel);
    document.addEventListener('keydown',onKey);
  });
}

/* ═══════════════ VIEW SPINNER ═══════════════ */
function showSpinner(container){
  container.innerHTML='<div class="auc-spinner"><span class="auc-spinner__dot"></span><span class="auc-spinner__dot"></span><span class="auc-spinner__dot"></span><span style="margin-left:4px">Chargement...</span></div>';
}

/* ═══════════════ SESSION ═══════════════ */
let verifyUrl = null;
async function checkSession(){
  try{
    session = await api('/api/auctions/session');
    renderUserArea();
    if(session&&session.logged_in){
      loadFavoriteIds();
      const navFav=$('#nav-favorites');if(navFav)navFav.style.display='';
      const navMyb=$('#nav-mybids');if(navMyb)navMyb.style.display='';
      const navReq=$('#nav-requests');if(navReq)navReq.style.display='';
      const navTkt=$('#nav-tickets');if(navTkt)navTkt.style.display='';
      const navPend=$('#nav-pending');if(navPend)navPend.style.display='';
      if(session.is_manager){const navArch=$('#nav-archive');if(navArch)navArch.style.display='';const navAdmin=$('#nav-admin');if(navAdmin)navAdmin.style.display='';const adminLabel=$('#admin-nav-label');if(adminLabel)adminLabel.style.display='';}
      // Show verify tab + load verify status
      const navVerify=$('#nav-verify');if(navVerify)navVerify.style.display='';
      loadVerifyStatus();
    }
  }catch(e){ session={logged_in:false}; renderUserArea(); }
}
async function loadFavoriteIds(){
  try{
    const r=await api('/api/auctions/my-favorites');
    favoriteIds=new Set(r.ids||[]);
  }catch(e){ favoriteIds=new Set(); }
}
function renderUserArea(){
  const area=$('#user-area');
  if(!session||!session.logged_in){ area.innerHTML=`<a href="/login?next=/auctions" class="auc-btn auc-btn--login" id="login-btn">Connexion</a>`; return; }
  const name=session.global_name||session.username||'User';
  const _avExt2=session.avatar&&session.avatar.startsWith('a_')?'gif':'webp';
  const av=session.avatar?`https://cdn.discordapp.com/avatars/${session.user_id}/${session.avatar}.${_avExt2}?size=64`:'';
  area.innerHTML=av
    ?`<div class="auc-user-badge" id="user-badge" style="cursor:pointer" title="Mon profil"><img class="auc-user-badge__avatar" src="${av}" alt="">${esc(name)}</div>`
    :`<div class="auc-user-badge" id="user-badge" style="cursor:pointer" title="Mon profil"><span class="auc-user-badge__name">${esc(name)}</span></div>`;
  const badge=$('#user-badge');
  if(badge) badge.addEventListener('click',()=>goToProfile(session.user_id));
}

/* ═══════════════ VERIFICATION ═══════════════ */
async function loadVerifyStatus(){
  try{
    const r=await api('/api/auctions/verify-status');
    session.verified=r.verified;
    verifyUrl=r.verify_url||null;
    renderVerifyView(r);
    renderVerifyBadge(r.verified);
  }catch(e){ session.verified=true; /* fail-open */ }
}
function renderVerifyView(r){
  const card=$('#verify-card');
  const icon=$('#verify-icon');
  const title=$('#verify-title');
  const desc=$('#verify-desc');
  const btn=$('#verify-action-btn');
  if(!card)return;
  if(r.verified){
    card.className='auc-verify-card auc-verify-card--ok';
    icon.innerHTML='<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
    title.textContent='Identité vérifiée';
    desc.textContent='Votre identité est confirmée. Vous pouvez participer à toutes les enchères.';
    btn.style.display='none';
  }else{
    card.className='auc-verify-card auc-verify-card--warn';
    icon.innerHTML='<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
    title.textContent='Vérification requise';
    desc.textContent='Vous devez vérifier votre identité pour pouvoir enchérir. La vérification est rapide et sécurisée.';
    if(r.verify_url){
      btn.href=r.verify_url;
      btn.style.display='inline-flex';
      btn.textContent='Vérifier mon identité';
    }else{btn.style.display='none';}
  }
}
function renderVerifyBadge(verified){
  const badge=$('#verify-badge');
  if(badge) badge.style.display=verified?'none':'';
}
function showVerifyModal(url){
  const overlay=$('#verify-overlay');
  const btn=$('#verify-modal-btn');
  if(url&&btn)btn.href=url;
  if(overlay)overlay.style.display='flex';
}
function hideVerifyModal(){
  const overlay=$('#verify-overlay');
  if(overlay)overlay.style.display='none';
}

/* ═══════════════ WEBSOCKET ═══════════════ */
function _showWsBanner(show){
  let b=$('#ws-reconnect-banner');
  if(show&&!b){
    b=document.createElement('div');b.id='ws-reconnect-banner';b.className='auc-ws-banner';
    b.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg> Reconnexion en cours...';
    document.body.appendChild(b);
  }else if(!show&&b){b.remove();}
}
function wsConnect(){
  if(ws&&ws.readyState<=1)return;
  const dot=$('#ws-indicator .auc-ws-dot');
  dot.className='auc-ws-dot auc-ws-dot--connecting';
  const proto=location.protocol==='https:'?'wss:':'ws:';
  ws=new WebSocket(`${proto}//${location.host}/ws/auctions`);
  ws.onopen=()=>{dot.className='auc-ws-dot auc-ws-dot--connected';$('#ws-indicator').title='Connecté';_showWsBanner(false);ws.send(JSON.stringify({type:'subscribe_all'}));};
  ws.onmessage=e=>{try{handleWS(JSON.parse(e.data))}catch(ex){}};
  ws.onclose=()=>{
    dot.className='auc-ws-dot';$('#ws-indicator').title='Déconnecté';
    _showWsBanner(true);
    if(!wsTimer)wsTimer=setTimeout(()=>{wsTimer=null;wsConnect()},WS_RETRY);
  };
  ws.onerror=()=>{dot.className='auc-ws-dot';_showWsBanner(true)};
}
function handleWS(d){
  if(d.type==='auction_update'){
    // Activity ticker feed
    const _wsAuc=allAuctions.find(x=>x.auction_id===d.auction_id)||{};
    const aTitle=_wsAuc.title||'Enchère';
    const _wsCur=_wsAuc.currency;
    if(d.buy_now){
      toast(`Achat immédiat : <b>${fmtPrice(d.current_bid,_wsCur)}</b>`,'end','🛒');
      addActivity('🛒',d.bidder_name||'Acheteur','a acheté pour',fmtPrice(d.current_bid,_wsCur),aTitle,'à l\'instant',d.bidder_id,d.auction_id);
    }else if(d.new_bid){
      toast(`Nouvelle enchère : <b>${fmtPrice(d.current_bid,_wsCur)}</b>`,'bid','⚡');
      addActivity('⚡',d.bidder_name||'Enchérisseur','a enchéri',fmtPrice(d.current_bid,_wsCur),aTitle,'à l\'instant',d.bidder_id,d.auction_id);
    }else if(d.ended){
      toast(`Enchère terminée`,'end','🔨');
      addActivity('🔨','','Enchère terminée :',fmtPrice(d.current_bid,_wsCur),aTitle,'à l\'instant',null,d.auction_id);
    }

    // Instant local update
    const idx=allAuctions.findIndex(x=>x.auction_id===d.auction_id);
    if(idx>=0){
      const a=allAuctions[idx];
      // Outbid detection: was I the top bidder before this update?
      if(session&&session.logged_in&&d.new_bid&&d.bidder_id
        &&String(a.current_bidder_id)===String(session.user_id)
        &&String(d.bidder_id)!==String(session.user_id)){
        toast(`Vous avez été dépassé sur <b>${esc(a.title)}</b> !`,'error','🔔');
        // Flash the card on the floor
        const card=document.querySelector(`.auc-card[data-id="${d.auction_id}"]`);
        if(card){card.classList.add('auc-card--outbid-flash');setTimeout(()=>card.classList.remove('auc-card--outbid-flash'),2000);}
      }
      if(d.current_bid!=null)a.current_bid=d.current_bid;
      if(d.bidder_id){a.current_bidder_id=d.bidder_id;}
      if(d.bidder_name)a.bidder_name=d.bidder_name;
      if(d.total_bids!=null)a.total_bids=d.total_bids;
      if(d.end_time!=null)a.end_time=d.end_time;
      if(d.ended)a.status='ENDED';
      // Re-render affected card in place
      if(currentView==='floor')updateCardInPlace(d.auction_id,a);
    }

    // Update modal instantly if open
    if(modalId===d.auction_id){
      if(d.current_bid!=null)$('#m-bid').textContent=fmtPrice(d.current_bid,a?a.currency:undefined);
      if(d.bidder_name)$('#m-bidder').textContent=d.bidder_name;
      // Update bid input minimum when another user bids
      if(d.current_bid!=null&&a){
        const cur=d.current_bid;
        const inc=Math.max(1,Math.floor(Math.max(cur,a.starting_price||0)*0.05));
        const minBid=cur+Math.min(inc,500000);
        const input=$('#bid-input');
        if(input&&!_bidInFlight){input.value=minBid;input.min=minBid;}
        const hint=$('#bid-hint');
        if(hint&&!_bidInFlight)hint.textContent=`Enchère minimale : ${fmtPrice(minBid,a.currency)}`;
        // Re-enable bid button immediately if user was outbid
        const bidBtn=$('#bid-submit-btn');
        if(bidBtn&&!_bidInFlight&&session&&session.logged_in
          &&String(d.bidder_id)!==String(session.user_id)
          &&String(session.user_id)!==String(a.creator_id)){
          bidBtn.disabled=false;bidBtn.textContent='Enchérir';
        }
      }
      // Flash price
      const priceEl=$('#m-bid');if(priceEl){priceEl.classList.remove('auc-flash');void priceEl.offsetWidth;priceEl.classList.add('auc-flash');}
      // Deferred full modal reload for complete data (bid history etc.)
      clearTimeout(_modalReloadTimer);
      _modalReloadTimer=setTimeout(()=>loadModal(d.auction_id),800);
    }

    // Deferred background refresh for full consistency
    _scheduleRefresh();
  }else if(d.type==='auction_state'&&d.auction){
    // Full state push (on subscribe)
    const a=d.auction;
    const idx=allAuctions.findIndex(x=>x.auction_id===a.auction_id);
    if(idx>=0)allAuctions[idx]=a;else allAuctions.push(a);
    if(modalId===a.auction_id)renderModal(a);
  }else if(d.type==='online_count'){
    _onlineUsers=d.users||[];
    _onlineCount=d.count||0;
    const el=$('#tk-online');
    if(el){
      el.innerHTML=`<span class="auc-online-dot"></span>${d.count}`;
      if(session&&session.is_manager){
        el.style.cursor='pointer';
        el.classList.add('auc-online-hoverable');
      }
    }
  }else if(d.type==='chat_message'&&d.message){
    // Real-time chat message
    if(modalId===d.auction_id){
      appendChatMessage(d.message);
      // Update chat badge count
      _chatMsgCount++;
      const badge=$('#m-chat-count');if(badge)badge.textContent=_chatMsgCount;
    }else if(session&&session.logged_in&&String(d.message.user_id)!==String(session.user_id)){
      // Chat notification when modal is closed
      const aTitle=(allAuctions.find(x=>x.auction_id===d.auction_id)||{}).title||'Enchère';
      toast(`💬 <b>${esc(d.message.username||'?')}</b> dans ${esc(aTitle)}`,'bid','');
    }
  }else if(d.type==='ticket_message'&&d.ticket_id&&d.message){
    // Real-time ticket message
    if(_currentTicketId===d.ticket_id){
      loadTicketMessages(_currentTicketId);
    }
  }else if(d.type==='ticket_update'&&d.ticket_id){
    if(_currentTicketId===d.ticket_id&&d.status==='closed'){
      const closeBtn=$('#ticket-close-btn');if(closeBtn)closeBtn.style.display='none';
      const wrap=$('#ticket-messages');
      if(wrap)wrap.innerHTML+=`<div class="auc-chat__msg" style="text-align:center;padding:1rem"><a href="/api/auctions/tickets/${esc(d.ticket_id)}/transcript" target="_blank" class="auc-btn auc-btn--bid">📄 Voir la transcription</a></div>`;
    }
  }
}
let _modalReloadTimer=null;
let _refreshTimer2=null;
function _scheduleRefresh(){
  clearTimeout(_refreshTimer2);
  _refreshTimer2=setTimeout(()=>_refreshCurrentView(),1500);
}
function _refreshCurrentView(){
  switch(currentView){
    case'floor':silentRefreshFloor();break;
    case'stats':_silentRefreshStats();break;
    case'pending':_silentRefreshPending();break;
    case'mybids':_silentRefreshMyBids();break;
    case'favorites':_silentRefreshFavorites();break;
    case'requests':_silentRefreshRequests();break;
    case'admin':_silentRefreshAdmin();break;
  }
}
let _activeAdminTab='warnings';
function _silentRefreshAdmin(){
  switch(_activeAdminTab){
    case'warnings':loadAdminWarnings();break;
    case'taxes':loadTaxRates();break;
    case'paladium':loadPalaPending();break;
  }
}

/* ═══ Silent (patch-only) refreshers — no DOM rebuild ═══ */
let _lastStatsJSON='';
async function _silentRefreshStats(){
  try{
    const s=await api('/api/auctions/stats');
    const json=JSON.stringify(s);
    if(json===_lastStatsJSON)return; // nothing changed
    _lastStatsJSON=json;
    // Patch ticker values
    const tkVol=$('#tk-volume');if(tkVol)tkVol.textContent=fmtNum(s.total_volume);
    const tkBids=$('#tk-bids');if(tkBids)tkBids.textContent=fmtNum(s.total_bids);
    // Patch stat card values in-place
    const vals=[s.active_auctions,s.ended_auctions,fmtNum(s.total_volume),fmtNum(s.average_price),fmtNum(s.total_bids),s.recent_24h];
    const scards=$$('#stats-cards .auc-scard__val');
    scards.forEach((el,i)=>{if(i<vals.length){const nv=String(vals[i]??'—');if(el.textContent!==nv){el.textContent=nv;el.classList.remove('auc-flash');void el.offsetWidth;el.classList.add('auc-flash');}}});
    // Leaderboards — only rebuild if data changed (the JSON diff covers this)
    renderLB('#top-sellers',s.top_sellers||[],'name','total_volume','auction_count','enchères','creator_id');
    renderLB('#top-buyers',s.top_buyers||[],'name','total_spent','wins','victoires','user_id');
  }catch(e){console.error('silentRefreshStats',e)}
}

let _lastPendingJSON='';
async function _silentRefreshPending(){
  try{
    const d=await api('/api/auctions/pending');
    const json=JSON.stringify(d.pending||[]);
    const badge=$('#pending-badge');
    const items=d.pending||[];
    if(badge){badge.textContent=items.length;badge.style.display=items.length?'':'none';}
    if(json===_lastPendingJSON)return; // no change → skip DOM
    _lastPendingJSON=json;
    if(!items.length){$('#pending-list').innerHTML='';$('#empty-pending').style.display='';return;}
    $('#empty-pending').style.display='none';
    $('#pending-list').innerHTML=items.map(it=>_finCard(it,'pending')).join('');
  }catch(e){console.error('silentRefreshPending',e)}
}

async function _silentRefreshMyBids(){
  if(!session||!session.logged_in)return;
  try{
    const d=await api('/api/auctions/my-bids');
    const items=d.auctions||[];
    // Patch existing cards in-place
    for(const a of items){
      const card=document.querySelector(`.auc-card[data-id="${a.auction_id}"]`);
      if(card)updateCardInPlace(a.auction_id,a);
    }
    // Detect structural change (new/removed items) → full rebuild only then
    const domIds=new Set();
    document.querySelectorAll('#mybids-grid .auc-card[data-id]').forEach(c=>domIds.add(c.dataset.id));
    const freshIds=new Set(items.map(a=>a.auction_id));
    let structural=domIds.size!==freshIds.size;
    if(!structural){for(const id of freshIds){if(!domIds.has(id)){structural=true;break;}}}
    if(structural)loadMyBids();
  }catch(e){console.error('silentRefreshMyBids',e)}
}

async function _silentRefreshFavorites(){
  if(!session||!session.logged_in)return;
  try{
    const r=await api('/api/auctions/favorites');
    const items=r.auctions||[];
    for(const a of items){
      const card=document.querySelector(`#favorites-grid .auc-card[data-id="${a.auction_id}"]`);
      if(card)updateCardInPlace(a.auction_id,a);
    }
    const domIds=new Set();
    document.querySelectorAll('#favorites-grid .auc-card[data-id]').forEach(c=>domIds.add(c.dataset.id));
    const freshIds=new Set(items.map(a=>a.auction_id));
    let structural=domIds.size!==freshIds.size;
    if(!structural){for(const id of freshIds){if(!domIds.has(id)){structural=true;break;}}}
    if(structural)loadFavorites();
  }catch(e){console.error('silentRefreshFavorites',e)}
}

let _lastRequestsJSON='';
async function _silentRefreshRequests(){
  try{
    const statusFilter=$('#req-status-filter');
    const qs=statusFilter?`?status=${statusFilter.value}&guild_id=${AUCTION_GUILD_ID}`:`?guild_id=${AUCTION_GUILD_ID}`;
    const d=await api('/api/auctions/requests'+qs);
    const json=JSON.stringify(d.requests||[]);
    if(json===_lastRequestsJSON)return; // nothing changed
    _lastRequestsJSON=json;
    reqIsManager=d.is_manager||false;
    loadRequests(); // structural change → rebuild
  }catch(e){console.error('silentRefreshRequests',e)}
}

function updateCardInPlace(id,a){
  const card=document.querySelector(`.auc-card[data-id="${id}"]`);
  if(!card)return;
  const priceEl=card.querySelector('.auc-card__price');
  const oldPrice=priceEl?priceEl.textContent:'';
  const newPrice=fmtPrice(a.current_bid,a.currency);
  if(priceEl&&oldPrice!==newPrice){priceEl.textContent=newPrice;priceEl.classList.remove('auc-flash');void priceEl.offsetWidth;priceEl.classList.add('auc-flash');}
  const sellerEl=card.querySelector('.auc-card__seller');
  if(sellerEl)sellerEl.innerHTML=`par ${userLink(a.creator_name,a.creator_id)}${a.bidder_name?` · Enchérisseur: ${userLink(a.bidder_name,a.current_bidder_id)}`:''}`;
  const metaItems=card.querySelectorAll('.auc-card__meta-item');
  if(metaItems[0])metaItems[0].innerHTML=`💬 ${a.total_bids||0}`;
  if(metaItems[1])metaItems[1].innerHTML=`👥 ${a.participant_count||0}`;
  if(metaItems[2])metaItems[2].innerHTML=`👁 ${a.view_count||0}`;
  // Update end_time on timer (anti-snipe extensions, etc.)
  if(a.end_time){
    const timerEl=card.querySelector('.auc-card__timer');
    if(timerEl){
      const oldEnd=parseFloat(timerEl.dataset.timer)||0;
      if(Math.abs(a.end_time-oldEnd)>1){
        timerEl.dataset.timer=a.end_time;
        card.dataset.end=a.end_time;
        // Recalculate timer text immediately
        const rem=Math.max(0,a.end_time-Date.now()/1000);
        const txt=timerEl.querySelector('.auc-card__timer-text');
        if(txt&&a.status==='ACTIVE')txt.textContent=rem>0?fmtTime(rem):'Terminée';
        // Remove urgent/dead classes and re-evaluate
        timerEl.classList.remove('auc-card__timer--urgent','auc-card__timer--dead');
        card.classList.remove('auc-card--urgent');
        if(rem<=0)timerEl.classList.add('auc-card__timer--dead');
        else if(rem<300){timerEl.classList.add('auc-card__timer--urgent');card.classList.add('auc-card--urgent');}
      }
    }
  }
  if(a.status==='ENDED'){
    card.className=card.className.replace(/auc-card--\w+/,'auc-card--ENDED');
    const timer=card.querySelector('.auc-card__timer-text');if(timer)timer.textContent='Terminée';
  }
  // Glow animation only if price changed
  if(oldPrice!==newPrice){card.classList.remove('auc-card--glow');void card.offsetWidth;card.classList.add('auc-card--glow');}
}

/* ═══════════════ DATA ═══════════════ */
async function fetchAll(status,limit=100,offset=0,search=''){
  const p=new URLSearchParams(); if(status)p.set('status',status); p.set('limit',limit); p.set('offset',offset); if(search)p.set('search',search);
  p.set('guild_id',AUCTION_GUILD_ID);
  return api('/api/auctions?'+p);
}

/* ═══════════════ SKELETONS ═══════════════ */
function showSkeletons(container,count=6){
  container.innerHTML=`<div class="auc-skel-grid">${Array(count).fill('<div class="auc-skel auc-skel--card"></div>').join('')}</div>`;
}

/* ═══════════════ FLOOR VIEW (categories) ═══════════════ */
let _floorLoaded=false;
let _channelFilter=null; // null = all categories
const _catOpenState=new Map(); // persistent open/closed state per category key
function _cleanCatName(n){ if(!n)return null; return n.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}\u{2702}-\u{27B0}]/gu,'').trim()||n; }
function _renderFilterChips(search,pMin,pMax){
  let el=$('#active-filter-chips');
  if(!el){el=document.createElement('div');el.id='active-filter-chips';el.className='auc-filter-chips';
    const container=$('#auction-categories');if(container)container.parentNode.insertBefore(el,container);}
  const chips=[];
  if(search)chips.push({label:`Recherche : ${search}`,clear:()=>{const si=$('#search-input');if(si)si.value='';loadFloor();if(typeof _updateClearBtn==='function')_updateClearBtn();}});
  if(pMin||pMax){
    const lbl=pMin&&pMax?`${fmtPrice(pMin)} — ${fmtPrice(pMax)}`:pMin?`Min : ${fmtPrice(pMin)}`:`Max : ${fmtPrice(pMax)}`;
    chips.push({label:lbl,clear:()=>{const a=$('#price-min'),b=$('#price-max');if(a)a.value='';if(b)b.value='';loadFloor();if(typeof _updateClearBtn==='function')_updateClearBtn();}});
  }
  if(_channelFilter)chips.push({label:`${_cleanCatName(_channelFilter)}`,clear:()=>{_channelFilter=null;loadFloor();if(typeof _updateClearBtn==='function')_updateClearBtn();}});
  if(!chips.length){el.innerHTML='';el.style.display='none';return;}
  el.style.display='';
  el.innerHTML=chips.map(c=>`<span class="auc-filter-chip">${esc(c.label)}<button class="auc-filter-chip__x" title="Retirer">&times;</button></span>`).join('');
  el.querySelectorAll('.auc-filter-chip__x').forEach((btn,i)=>btn.addEventListener('click',e=>{e.stopPropagation();chips[i].clear();}));
}
async function loadFloor(){
  const search=($('#search-input')||{}).value||'';
  const container=$('#auction-categories');
  const emptyEl=$('#empty-floor');
  if(!_floorLoaded)showSkeletons(container);
  try{
    const active=await fetchAll('active',100,0,search);
    allAuctions=[...active.auctions];
    const sortBy=($('#sort-select')||{}).value||'ending_soon';
    const sortFn=getSortFn(sortBy);

    // Price filter
    const pMin=Number($('#price-min')?.value)||0;
    const pMax=Number($('#price-max')?.value)||0;
    const priceFn=arr=>{
      if(!pMin&&!pMax)return arr;
      return arr.filter(a=>{const p=a.current_bid||0;return(!pMin||p>=pMin)&&(!pMax||p<=pMax)});
    };

    // Category filter
    const chFn=arr=>{
      if(!_channelFilter)return arr;
      return arr.filter(a=>(a.category_name||'')=== _channelFilter);
    };

    // Group active auctions by category
    const filteredActive=chFn(priceFn(active.auctions));
    const categoryGroups=new Map();
    for(const a of filteredActive){
      const catRaw=a.category_name||'';
      const catKey=catRaw||'_other';
      if(!categoryGroups.has(catKey))categoryGroups.set(catKey,{items:[],rawName:catRaw,cleanName:_cleanCatName(catRaw)||'Autres'});
      categoryGroups.get(catKey).items.push(a);
    }

    const cats=[];
    // If only one category (or filter active), show flat
    if(categoryGroups.size<=1&&!_channelFilter){
      const k='active';
      if(!_catOpenState.has(k))_catOpenState.set(k,true);
      cats.push({key:k,icon:'⚡',label:'Enchères en cours',items:sortFn(filteredActive),open:_catOpenState.get(k)});
    } else {
      // Multiple categories — group by category name, sorted by count desc
      const sorted=[...categoryGroups.entries()].sort((a,b)=>b[1].items.length-a[1].items.length);
      for(const [catKey,grp] of sorted){
        const k='cat-'+catKey;
        // Default to collapsed (tile overview mode)
        if(!_catOpenState.has(k))_catOpenState.set(k,false);
        cats.push({
          key:k,
          icon:'🔱',
          label:grp.cleanName,
          items:sortFn(grp.items),
          open:_catOpenState.get(k),
        });
      }
    }

    // Update ticker
    $('#tk-active').textContent=filteredActive.length;

    // Active filter chips
    _renderFilterChips(search,pMin,pMax);

    _floorLoaded=true;
    if(!filteredActive.length){
      container.innerHTML=''; emptyEl.style.display=''; return;
    }
    emptyEl.style.display='none';
    container.innerHTML=_renderChannelFilterBar()+cats.map(c=>renderCategory(c)).join('');

    _bindFloorEvents(container);
    // Seed activity ticker on first load
    if(!activityItems.length)seedActivityFromAuctions();
  }catch(e){ console.error('loadFloor',e); }
}

/* ═══════════════ CHANNEL FILTER BAR ═══════════════ */
let _channelList=null;
async function _loadChannelList(){
  if(_channelList)return _channelList;
  try{
    const data=await api('/api/auctions/channels');
    _channelList=data.channels||[];
  }catch(e){_channelList=[];}
  return _channelList;
}
// Preload on init
_loadChannelList();

function _renderChannelFilterBar(){
  // Build from current auction data — group by category (only 🔱 categories)
  const catMap=new Map();
  for(const a of allAuctions){
    const catRaw=a.category_name||'';
    if(!catRaw.startsWith('🔱'))continue;
    if(!catMap.has(catRaw)){
      catMap.set(catRaw,{cleanName:_cleanCatName(catRaw),count:0});
    }
    if(a.status==='ACTIVE')catMap.get(catRaw).count++;
  }
  if(catMap.size<=1)return '';

  const sorted=[...catMap.entries()].sort((a,b)=>b[1].count-a[1].count);
  const pills=sorted.map(([catRaw,info])=>{
    const active=_channelFilter===catRaw?'auc-chfilter__pill--active':'';
    return `<button class="auc-chfilter__pill ${active}" data-channel="${esc(catRaw)}" title="${esc(info.cleanName)}">🔱 ${esc(info.cleanName)}${info.count?` <span class="auc-chfilter__count">${info.count}</span>`:''}</button>`;
  }).join('');

  const allActive=!_channelFilter?'auc-chfilter__pill--active':'';
  return `<div class="auc-chfilter">
    <button class="auc-chfilter__pill ${allActive}" data-channel="">Tous</button>
    ${pills}
  </div>`;
}
function _bindFloorEvents(container){
    // Bind category filter pills
    container.querySelectorAll('.auc-chfilter__pill').forEach(pill=>{
      pill.addEventListener('click',()=>{
        const cid=pill.dataset.channel;
        _channelFilter=cid||null;
        _floorLoaded=true;
        loadFloor();
        if(typeof _updateClearBtn==='function')_updateClearBtn();
      });
    });
    // Bind category toggles
    container.querySelectorAll('.auc-cat__header').forEach(h=>{
      h.addEventListener('click',()=>{
        const cat=h.parentElement;
        cat.classList.toggle('auc-cat--collapsed');
        const body=cat.querySelector('.auc-cat__body');
        const isOpen=!cat.classList.contains('auc-cat--collapsed');
        if(isOpen)body.style.maxHeight=body.scrollHeight+'px';
        // Persist state
        const catKey=cat.dataset.catKey;
        if(catKey)_catOpenState.set(catKey,isOpen);
      });
    });
    // Set initial max-heights
    container.querySelectorAll('.auc-cat').forEach(cat=>{
      const body=cat.querySelector('.auc-cat__body');
      if(!cat.classList.contains('auc-cat--collapsed'))body.style.maxHeight=body.scrollHeight+'px';
    });
    // Bind card clicks
    container.querySelectorAll('.auc-card').forEach(card=>{
      card.addEventListener('click',e=>{if(!e.target.closest('.auc-user-link'))openModal(card.dataset.id)});
    });
    // Bind favorite star clicks
    container.querySelectorAll('.auc-card__fav').forEach(star=>{
      star.addEventListener('click',e=>{e.stopPropagation();toggleFavorite(star.dataset.favId,star.dataset.guild)});
    });
}

function renderCategory(c){
  const collapsed=!c.open?'auc-cat--collapsed':'';
  return `<div class="auc-cat auc-cat--${c.key} ${collapsed}" data-cat-key="${c.key}">
    <div class="auc-cat__header">
      <span class="auc-cat__chevron">${chevronSVG}</span>
      <span class="auc-cat__icon">${c.icon}</span>
      <span class="auc-cat__label">${c.label}</span>
      <span class="auc-cat__count">${c.items.length}</span>
    </div>
    <div class="auc-cat__body">
      ${c.items.length?`<div class="auc-cat__grid">${c.items.map(renderCard).join('')}</div>`
        :`<div class="auc-empty" style="padding:30px"><p>Aucune enchère dans cette catégorie</p></div>`}
    </div>
  </div>`;
}

function renderCard(a){
  const now=Date.now()/1000;
  const rem=a.end_time?(a.end_time-now):null;
  const urgent=rem!=null&&rem>0&&rem<300;
  const dead=a.status==='ENDED'||(rem!=null&&rem<=0);
  const timerCls=urgent?'auc-card__timer--urgent':dead?'auc-card__timer--dead':'';
  const timerTxt=a.status==='ENDED'?'Terminée':a.status==='PENDING'?'En attente':rem!=null&&rem>0?fmtTime(rem):'Terminée';
  const tagMap={ACTIVE:'En cours',ENDED:'Terminée',PENDING:'En attente',CANCELLED:'Annulée'};
  const isFav=favoriteIds.has(a.auction_id);
  const favStar=session&&session.logged_in?`<div class="auc-card__fav ${isFav?'auc-card__fav--active':''}" data-fav-id="${esc(a.auction_id)}" data-guild="${esc(a.guild_id)}" title="${isFav?'Retirer des favoris':'Ajouter aux favoris'}">${isFav?'★':'☆'}</div>`:'';
  const urgentCard=urgent?' auc-card--urgent':'';
  return `<div class="auc-card auc-card--${a.status}${urgentCard}" data-id="${esc(a.auction_id)}" data-end="${a.end_time||''}">
    ${favStar}
    <div class="auc-card__bar"></div>
    <div class="auc-card__inner">
      <div class="auc-card__row1">
        <div class="auc-card__title">${esc(a.title)}${a.currency&&a.currency!=='$'?` <span style="background:rgba(167,139,250,.18);color:#a78bfa;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;vertical-align:middle">${esc(a.currency)}</span>`:''}</div>
        <span class="auc-card__tag auc-card__tag--${a.status}">${tagMap[a.status]||a.status}</span>
      </div>
      <div class="auc-card__price">${fmtPrice(a.current_bid,a.currency)}</div>
      <div class="auc-card__seller">par ${userLink(a.creator_name,a.creator_id)}${a.bidder_name?` · Enchérisseur: ${userLink(a.bidder_name,a.current_bidder_id)}`:''}</div>
      <div class="auc-card__timer ${timerCls}" data-timer="${a.end_time||''}">
        ${clockSVG}<span class="auc-card__timer-text">${timerTxt}</span>
      </div>
      <div class="auc-card__foot">
        <div class="auc-card__meta">
          <span class="auc-card__meta-item">💬 ${a.total_bids||0}</span>
          <span class="auc-card__meta-item">👥 ${a.participant_count||0}</span>
          <span class="auc-card__meta-item">👁 ${a.view_count||0}</span>
        </div>
        ${a.buy_now_price?`<span class="auc-card__buynow">Achat: ${fmtPrice(a.buy_now_price,a.currency)}</span>`:''}
      </div>
    </div>
  </div>`;
}

/* ═══════════════ SORTING ═══════════════ */
function getSortFn(by){
  return arr=>{
    const s=[...arr];
    switch(by){
      case'ending_soon':s.sort((a,b)=>(a.remaining_seconds??Infinity)-(b.remaining_seconds??Infinity));break;
      case'highest_bid':s.sort((a,b)=>(b.current_bid||0)-(a.current_bid||0));break;
      case'most_bids':s.sort((a,b)=>(b.total_bids||0)-(a.total_bids||0));break;
      case'newest':s.sort((a,b)=>(b.end_time||0)-(a.end_time||0));break;
    }
    return s;
  };
}

/* ═══════════════ COUNTDOWN TICK ═══════════════ */
function startTick(){
  if(tickTimer)clearInterval(tickTimer);
  tickTimer=setInterval(()=>{
    const now=Date.now()/1000;
    document.querySelectorAll('.auc-card__timer[data-timer], .auc-spot-card__timer[data-timer]').forEach(el=>{
      const card=el.closest('.auc-card, .auc-spot-card');
      if(card&&card.classList.contains('auc-card--ENDED'))return;
      const t=parseFloat(el.dataset.timer); if(t==null||isNaN(t))return;
      const rem=Math.max(0,t-now);
      const txt=el.querySelector('.auc-card__timer-text')||el.querySelector('.auc-spot-card__timer-text');
      if(txt)txt.textContent=rem<=0?'Terminée':fmtTime(rem);
      if(rem<=0){el.classList.remove('auc-card__timer--urgent','auc-spot-card__timer--urgent');el.classList.add('auc-card__timer--dead');if(card)card.classList.remove('auc-card--urgent')}
      else if(rem<300){el.classList.add('auc-card__timer--urgent');el.classList.add('auc-spot-card__timer--urgent');if(card)card.classList.add('auc-card--urgent');}
      else{if(card)card.classList.remove('auc-card--urgent');}
    });
    // Modal timer
    if(modalId){
      const a=allAuctions.find(x=>x.auction_id===modalId);
      if(a&&a.end_time&&a.status==='ACTIVE'){
        const rem=Math.max(0,a.end_time-now);
        $('#m-h').textContent=String(Math.floor(rem/3600)).padStart(2,'0');
        $('#m-m').textContent=String(Math.floor(rem%3600/60)).padStart(2,'0');
        $('#m-s').textContent=String(Math.floor(rem%60)).padStart(2,'0');
        const dur=a.duration||rem;
        const fill=$('#m-timer-fill');
        if(fill){fill.style.width=Math.min(100,rem/dur*100)+'%';
          fill.style.background=rem<300?'linear-gradient(90deg,var(--auc-red),rgba(var(--auc-red-rgb),.4))':rem<1800?'linear-gradient(90deg,var(--auc-gold),rgba(var(--auc-gold-rgb),.4))':'linear-gradient(90deg,var(--auc-accent),rgba(var(--auc-accent-rgb),.4))';}
      }
    }
  },TICK);
}

/* ═══════════════ MODAL ═══════════════ */
let _modalOpener=null;
function openModal(id){
  modalId=id;
  _modalOpener=document.activeElement;
  $('#modal-overlay').style.display='';
  document.body.style.overflow='hidden';
  if(ws&&ws.readyState===1)ws.send(JSON.stringify({type:'subscribe',auction_id:id}));
  resetChat();
  // Instant render from local cache if available
  const cached=allAuctions.find(x=>x.auction_id===id);
  if(cached){
    renderModal(cached);
    // Background refresh for full data (bid history, finalization, etc.)
    loadModal(id);
  }else{
    // Show skeleton only if no cached data
    $('#m-title').textContent='';
    $('#m-bid').innerHTML='<span class="auc-skel-text" style="width:80px"></span>';
    $('#m-seller').innerHTML='<span class="auc-skel-text" style="width:100px"></span>';
    $('#m-bidder').innerHTML='<span class="auc-skel-text" style="width:100px"></span>';
    $('#m-start').innerHTML='<span class="auc-skel-text" style="width:60px"></span>';
    loadModal(id).then(()=>{
      const bi=$('#bid-input');
      if(bi&&bi.offsetParent)setTimeout(()=>bi.focus(),120);
    });
  }
}
function closeModal(){
  if(modalId&&ws&&ws.readyState===1)ws.send(JSON.stringify({type:'unsubscribe',auction_id:modalId}));
  modalId=null;$('#modal-overlay').style.display='none';document.body.style.overflow='';
  if(_modalOpener&&_modalOpener.focus)_modalOpener.focus();
  _modalOpener=null;
  resetChat();
}
async function loadModal(id){
  try{
    const a=await api('/api/auctions/'+encodeURIComponent(id));
    if(!a)return;
    // Update cache
    const idx=allAuctions.findIndex(x=>x.auction_id===id);
    if(idx>=0)allAuctions[idx]=a; else allAuctions.push(a);
    renderModal(a);
  }catch(e){console.error('loadModal',e)}
}

function renderModal(a){
  const _mTitle=$('#m-title');
  _mTitle.textContent=a.title||'';
  if(a.currency&&a.currency!=='$'){
    const _cb=document.createElement('span');_cb.style.cssText='background:rgba(167,139,250,.18);color:#a78bfa;font-size:12px;font-weight:700;padding:2px 8px;border-radius:5px;margin-left:8px;vertical-align:middle';_cb.textContent=a.currency;
    _mTitle.appendChild(_cb);
  }
  const st=$('#m-status');
  const endedBg=isLight()?'rgba(0,0,0,.04)':'rgba(255,255,255,.04)';
  const stMap={ACTIVE:['En cours','#22c55e','rgba(34,197,94,.1)'],ENDED:['Terminée','var(--auc-txt3)',endedBg],PENDING:['En attente','var(--auc-gold)','rgba(var(--auc-gold-rgb),.08)']};
  const s=stMap[a.status]||stMap.ENDED;
  st.textContent=s[0];st.style.color=s[1];st.style.background=s[2];st.style.border=`1px solid ${s[1]}33`;

  $('#m-bid').textContent=fmtPrice(a.current_bid,a.currency);
  $('#m-seller').innerHTML=userLink(a.creator_name,a.creator_id);
  $('#m-bidder').innerHTML=a.bidder_name?userLink(a.bidder_name,a.current_bidder_id):'Aucun';
  $('#m-start').textContent=fmtPrice(a.starting_price,a.currency);
  $('#m-people').textContent=`${a.participant_count||0} / ${fmtNum(a.view_count)}`;

  // Date de l'enchère — affichée seulement pour PENDING / ENDED
  const endDateRow=$('#m-end-date-row');
  if(endDateRow){
    const showDate=a.status==='PENDING'||a.status==='ENDED';
    if(showDate&&a.end_time){
      const d=new Date(a.end_time*1000);
      $('#m-end-date').textContent=d.toLocaleString('fr-FR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
      endDateRow.style.display='';
    }else{
      endDateRow.style.display='none';
    }
  }

  const isActive=a.status==='ACTIVE';
  const loggedIn=session&&session.logged_in;

  if(a.buy_now_price){$('#m-buynow-row').style.display='';$('#m-buynow').textContent=fmtPrice(a.buy_now_price,a.currency);}
  else{$('#m-buynow-row').style.display='none';}

  // Buy Now button
  const buySection=$('#buynow-section');
  const showBuyNow=a.buy_now_price&&isActive&&loggedIn&&session.user_id!==a.creator_id;
  buySection.style.display=showBuyNow?'':'none';
  if(showBuyNow){$('#buynow-price').textContent=fmtPrice(a.buy_now_price,a.currency);}

  // Auto-bid section
  const abSection=$('#autobid-section');
  const showAutoBid=a.allow_auto_bid&&isActive&&loggedIn&&session.user_id!==a.creator_id;
  abSection.style.display=showAutoBid?'':'none';
  if(showAutoBid){
    loadAutoBid(a);
  }

  // Delete button (admin only)
  const mdel=$('#modal-delete-btn');
  const isAdmin=session&&(session.is_manager||session.is_owner);
  if(mdel) mdel.style.display=isAdmin?'flex':'none';

  // Close auction button (seller only, active auctions)
  const mclose=$('#modal-close-auction-btn');
  if(mclose){
    const isSeller=loggedIn&&session.user_id===a.creator_id;
    mclose.style.display=(isSeller&&isActive)?'flex':'none';
  }

  // Favorite star in modal header
  const mfav=$('#modal-fav-btn');
  if(loggedIn){
    mfav.style.display='';
    const isFav=favoriteIds.has(a.auction_id);
    mfav.classList.toggle('auc-modal__fav--active',isFav);
    const svg=mfav.querySelector('svg');if(svg)svg.style.fill=isFav?'var(--auc-gold)':'none';
  }else{mfav.style.display='none';}

  // Timer
  if(a.end_time&&a.status==='ACTIVE'){
    $('#m-timer-section').style.display='';
  }else{$('#m-timer-section').style.display='none';}

  // Description
  $('#m-desc').textContent=a.description||'';
  const isVerified=!loggedIn||session.verified!==false;
  $('#bid-form-section').style.display=isActive&&loggedIn&&isVerified?'':'none';
  $('#login-prompt').style.display=isActive&&!loggedIn?'':'none';

  // Show verify prompt inside modal if logged in but not verified
  let vp=$('#verify-prompt-inline');
  if(isActive&&loggedIn&&!isVerified){
    if(!vp){
      vp=document.createElement('div');vp.id='verify-prompt-inline';vp.className='auc-verify-prompt';
      vp.innerHTML=`<p class="auc-verify-prompt__text">Vérifiez votre identité pour enchérir</p><a class="auc-verify-prompt__btn" id="verify-prompt-btn" href="#" target="_blank" rel="noopener"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> Vérifier</a>`;
      const parent=$('#bid-form-section').parentNode;
      parent.insertBefore(vp,$('#bid-form-section'));
    }
    vp.style.display='';
    const vpBtn=$('#verify-prompt-btn');
    if(vpBtn&&verifyUrl)vpBtn.href=verifyUrl;
  }else if(vp){vp.style.display='none';}

  if(isActive&&loggedIn){
    // Calculate min bid
    const cur=a.current_bid||0;
    const inc=Math.max(1,Math.floor(Math.max(cur,a.starting_price||0)*0.05));
    const minBid=cur+Math.min(inc,500000);
    const input=$('#bid-input');
    input.value=minBid;input.min=minBid;
    $('#bid-hint').textContent=`Enchère minimale : ${fmtPrice(minBid,a.currency)}`;
    $('#bid-error').style.display='none';
    $('#bid-success').style.display='none';
    // Check if user is the current bidder
    if(session.user_id===a.current_bidder_id){
      $('#bid-submit-btn').disabled=true;
      $('#bid-hint').textContent='Vous êtes déjà le meilleur enchérisseur';
    }else if(session.user_id===a.creator_id){
      $('#bid-submit-btn').disabled=true;
      $('#bid-hint').textContent='Vous ne pouvez pas enchérir sur votre propre enchère';
    }else{
      $('#bid-submit-btn').disabled=false;
    }
  }

  // Bid history
  const bids=a.bid_history||[];
  $('#m-bid-count').textContent=bids.length;
  const list=$('#m-bids');
  if(!bids.length){list.innerHTML='<div style="color:var(--auc-txt3);font-size:.78rem;padding:20px;text-align:center">Aucune enchère</div>';}
  else{
    list.innerHTML=bids.map((b,i)=>{
      const tp=(b.bid_type||'manual').toLowerCase();
      return `<div class="auc-hbid ${i===0?'auc-hbid--new':''}">
        <div class="auc-hbid__idx">${bids.length-i}</div>
        <div class="auc-hbid__info"><div class="auc-hbid__name">${userLink(b.user_name,b.user_id)}</div><div class="auc-hbid__time">${fmtAgo(b.timestamp)}</div></div>
        <span class="auc-hbid__type auc-hbid__type--${tp}">${tp}</span>
        <div class="auc-hbid__amt">${fmtPrice(b.amount,a.currency)}</div>
      </div>`;
    }).join('');
  }

  // Finalization banner in modal (for ENDED auctions with finalization data)
  let finBanner=$('#modal-fin-banner');
  if(!finBanner){
    finBanner=document.createElement('div');finBanner.id='modal-fin-banner';
    const descEl=$('#m-desc');
    if(descEl)descEl.parentNode.insertBefore(finBanner,descEl.nextSibling);
  }
  const fin=a.finalization;
  if(fin){
    const uid=session&&session.logged_in?session.user_id:null;
    const isManager=session&&session.is_manager;
    const tax=parseInt(fin.tax_amount)||0;
    let step=1,stepLabel='En attente du vendeur',stepColor='var(--auc-gold)';
    if(fin.seller_confirmed&&!fin.tax_paid){step=2;stepLabel=tax>0?'Taxe à payer':'Pas de taxe';stepColor='#f59e0b';}
    if(fin.seller_confirmed&&fin.tax_paid){step=3;stepLabel='Finalisée';stepColor='#22c55e';}
    const dots=[1,2,3].map(s=>`<span class="auc-fin__dot${s<=step?' auc-fin__dot--done':''}${s===step?' auc-fin__dot--current':''}"></span>`).join('');
    let btn='';
    if(step===1&&uid&&String(fin.seller_id)===String(uid))
      btn=`<button class="auc-fin__btn auc-fin__btn--confirm" data-action="confirm-seller" data-aid="${esc(a.auction_id)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg> Confirmer la vente</button>`;
    else if(step===2&&tax>0&&isManager)
      btn=`<button class="auc-fin__btn auc-fin__btn--tax" data-action="confirm-tax" data-aid="${esc(a.auction_id)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg> Valider la taxe</button>`;
    finBanner.innerHTML=`<div class="auc-fin-banner" style="border-left:3px solid ${stepColor}">
      <div class="auc-fin-banner__row">
        <div class="auc-fin-banner__progress">${dots}</div>
        <span class="auc-fin-banner__label" style="color:${stepColor}">${stepLabel}</span>
        ${tax>0?`<span class="auc-fin-banner__tax">Taxe : ${fmtPrice(tax)}${a.currency&&a.currency!=='$'?' (en $)':''}${a.tax_info?' ('+a.tax_info.rate_pct+(a.tax_info.booster_discount?' dont -1% boost':'')+(a.tax_info.is_custom?' — taux custom':'')+(a.tax_info.tax_free?' — détaxe active':'')+')':''}</span>`:''}
      </div>
      ${btn?`<div class="auc-fin-banner__action">${btn}</div>`:''}
    </div>`;
    finBanner.style.display='';
  } else {
    finBanner.style.display='none';
  }

  // Featured section (seller can request, admin can confirm/deny)
  let featSection=$('#modal-featured-section');
  if(!featSection){
    featSection=document.createElement('div');featSection.id='modal-featured-section';
    const descEl=$('#m-desc');
    if(descEl)descEl.parentNode.insertBefore(featSection,descEl.nextSibling);
  }
  const feat=a.featured;
  if(feat&&feat.available&&isActive&&loggedIn){
    const isSeller=session.user_id===a.creator_id;
    const isManager=session&&(session.is_manager||session.is_owner);

    if(feat.already_featured){
      // Already featured — show status
      featSection.innerHTML=`<div class="auc-feat-banner" style="border-left:3px solid var(--auc-gold);padding:10px 14px;margin:10px 0;border-radius:6px;background:rgba(var(--auc-gold-rgb),.06)">
        <span style="color:var(--auc-gold);font-weight:600">⚡ Mise en avant active</span>
      </div>`;
      featSection.style.display='';
    } else if(feat.pending){
      // Pending admin confirmation
      let btns='';
      if(isManager){
        btns=`<div style="display:flex;gap:8px;margin-top:8px">
          <button class="auc-fin__btn auc-fin__btn--confirm" data-action="confirm-featured" data-aid="${esc(a.auction_id)}">✅ Confirmer paiement</button>
          <button class="auc-fin__btn auc-fin__btn--tax" style="background:rgba(239,68,68,.1);color:#ef4444;border-color:#ef4444" data-action="deny-featured" data-aid="${esc(a.auction_id)}">❌ Refuser</button>
        </div>`;
      }
      featSection.innerHTML=`<div class="auc-feat-banner" style="border-left:3px solid #f59e0b;padding:10px 14px;margin:10px 0;border-radius:6px;background:rgba(245,158,11,.06)">
        <span style="color:#f59e0b;font-weight:600">⚡ Mise en avant — en attente de confirmation</span>
        <div style="font-size:.82rem;color:var(--auc-txt3);margin-top:4px">
          À encaisser : <b>${fmtPrice(feat.price_to_pay,a.currency)}</b>${feat.already_paid?' (dont '+fmtPrice(feat.already_paid,a.currency)+' déjà versés)':''}
        </div>
        ${btns}
      </div>`;
      featSection.style.display='';
    } else if(isSeller){
      // Seller can request featured
      featSection.innerHTML=`<div class="auc-feat-banner" style="border-left:3px solid var(--auc-txt3);padding:10px 14px;margin:10px 0;border-radius:6px;background:rgba(var(--auc-gold-rgb),.03)">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
          <div>
            <span style="font-weight:600">⚡ Mise en avant</span>
            <div style="font-size:.82rem;color:var(--auc-txt3);margin-top:2px">
              Prix : <b>${fmtPrice(feat.price_to_pay,a.currency)}</b>${feat.already_paid?' ('+fmtPrice(feat.already_paid,a.currency)+' déjà versés)':''} · Slots : ${feat.slots_left}/${feat.max_slots}
              ${feat.slots_left===0?'<br><span style="color:#f59e0b">⚠️ Tous les slots sont pris — la plus ancienne sera reléguée</span>':''}
            </div>
          </div>
          <button class="auc-fin__btn auc-fin__btn--confirm" data-action="request-featured" data-aid="${esc(a.auction_id)}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            Demander
          </button>
        </div>
      </div>`;
      featSection.style.display='';
    } else {
      featSection.style.display='none';
    }
  } else {
    if(featSection)featSection.style.display='none';
  }

  // Tax rate info banner (seller sees their rate on active auctions)
  let taxInfoEl=$('#modal-tax-info');
  if(!taxInfoEl){
    taxInfoEl=document.createElement('div');taxInfoEl.id='modal-tax-info';
    const descEl=$('#m-desc');
    if(descEl)descEl.parentNode.insertBefore(taxInfoEl,descEl.nextSibling);
  }
  const ti=a.tax_info;
  if(ti&&isActive&&loggedIn&&session.user_id===a.creator_id){
    let rateText=ti.tax_free?'Détaxe active — pas de taxe':`Taux : ${ti.rate_pct}`;
    if(ti.booster_discount)rateText+=' (dont -1% boost)';
    if(ti.is_custom)rateText+=' — taux personnalisé';
    if(!ti.tax_free&&ti.max_tax)rateText+=` — plafond ${fmtPrice(ti.max_tax,a.currency)}`;
    taxInfoEl.innerHTML=`<div style="border-left:3px solid var(--auc-txt3);padding:8px 12px;margin:8px 0;border-radius:6px;background:rgba(128,128,128,.06);font-size:.8rem;color:var(--auc-txt2)">
      <span style="font-weight:600">💰 Taxe de vente :</span> ${rateText}
    </div>`;
    taxInfoEl.style.display='';
  } else {
    taxInfoEl.style.display='none';
  }
}

/* ═══════════════ FEATURED ACTIONS ═══════════════ */
document.addEventListener('click',function(e){
  const btn=e.target.closest('[data-action]');
  if(!btn)return;
  const action=btn.dataset.action;
  const aid=btn.dataset.aid;
  if(!aid)return;
  if(action==='request-featured')requestFeatured(aid);
  else if(action==='confirm-featured')confirmFeatured(aid);
  else if(action==='deny-featured')denyFeatured(aid);
});

async function requestFeatured(auctionId){
  const a=allAuctions.find(x=>x.auction_id===auctionId);
  const feat=a&&a.featured;
  if(!feat)return;
  const msg=`Prix à payer : ${fmtPrice(feat.price_to_pay,a.currency)}${feat.already_paid?' ('+fmtPrice(feat.already_paid,a.currency)+' déjà versés)':''}\nSlots disponibles : ${feat.slots_left}/${feat.max_slots}\n\nPayez le montant à l'administration, puis un helper confirmera le paiement.`;
  if(!await confirmDialog('Demander la mise en avant',msg,{icon:'⚡',okLabel:'Demander',danger:false}))return;
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}/request-featured`,{
      method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}
    });
    const data=await r.json();
    if(r.ok&&data.success){
      toast('Demande de mise en avant envoyée !','ok','⚡');
      loadModal(auctionId);
    }else{
      toast(data.error||'Erreur','error','❌');
    }
  }catch(e){console.error('requestFeatured',e);toast('Erreur réseau','error','❌');}
}

async function confirmFeatured(auctionId){
  if(!await confirmDialog('Confirmer le paiement','Confirmer le paiement de la mise en avant ?',{icon:'✅',okLabel:'Confirmer',danger:false}))return;
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}/confirm-featured`,{
      method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}
    });
    const data=await r.json();
    if(r.ok&&data.success){
      toast(`Mise en avant confirmée — slot ${data.slot}`,'ok','⚡');
      loadModal(auctionId);
    }else{
      toast(data.error||'Erreur','error','❌');
    }
  }catch(e){console.error('confirmFeatured',e);toast('Erreur réseau','error','❌');}
}

async function denyFeatured(auctionId){
  if(!await confirmDialog('Refuser la demande','Refuser la demande de mise en avant ?',{icon:'❌',okLabel:'Refuser'}))return;
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}/deny-featured`,{
      method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}
    });
    const data=await r.json();
    if(r.ok&&data.success){
      toast('Demande refusée','ok','❌');
      loadModal(auctionId);
    }else{
      toast(data.error||'Erreur','error','❌');
    }
  }catch(e){console.error('denyFeatured',e);toast('Erreur réseau','error','❌');}
}

/* ═══════════════ CLOSE AUCTION (SELLER) ═══════════════ */
async function closeAuction(auctionId){
  const a=allAuctions.find(x=>x.auction_id===auctionId);
  const name=a?a.title:auctionId;
  const hasBidder=a&&a.current_bidder_id;
  const msg=hasBidder
    ?`Clôturer "${name}" maintenant ?\nL'enchère sera remportée par le meilleur enchérisseur pour ${fmtPrice(a.current_bid,a.currency)}.`
    :`Clôturer "${name}" maintenant ?\nL'enchère se terminera sans gagnant (aucune offre).`;
  if(!await confirmDialog('Clôturer l\'enchère',msg,{icon:'🛑',okLabel:'Clôturer'}))return;
  try{
    const res=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}/close`,{
      method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}
    });
    const data=await res.json();
    if(!res.ok||!data.success){toast(data.error||'Erreur','error','❌');return;}
    toast(`Enchère "${esc(name)}" clôturée`,'ok','🛑');
    loadModal(auctionId);
    if(currentView==='floor')loadFloor();
  }catch(e){console.error('closeAuction',e);toast('Erreur réseau','error','❌');}
}

/* ═══════════════ DELETE AUCTION (ADMIN) ═══════════════ */
async function deleteAuction(auctionId){
  const a=allAuctions.find(x=>x.auction_id===auctionId);
  const name=a?a.title:auctionId;
  if(!await confirmDialog('Supprimer l\'enchère',`Supprimer "${name}" ?\nCette action est irréversible.`,{icon:'🗑️',okLabel:'Supprimer'}))return;
  try{
    const res=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}`,{method:'DELETE',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}});
    const data=await res.json();
    if(!res.ok){toast(data.error||'Erreur lors de la suppression','error','❌');return;}
    toast(`Enchère "${esc(name)}" supprimée`,'ok','🗑️');
    closeModal();
    // Remove from local cache and refresh view
    const idx=allAuctions.findIndex(x=>x.auction_id===auctionId);
    if(idx>=0)allAuctions.splice(idx,1);
    if(currentView==='floor')loadFloor();
    else if(currentView==='archive')loadArchive();
  }catch(e){console.error('deleteAuction',e);toast('Erreur réseau','error','❌');}
}

/* ═══════════════ BID PLACEMENT ═══════════════ */
let _bidInFlight=false;
async function placeBid(){
  if(_bidInFlight)return;
  const btn=$('#bid-submit-btn');
  const input=$('#bid-input');
  const errEl=$('#bid-error');
  const okEl=$('#bid-success');
  const amount=parseInt(input.value,10);
  if(!amount||amount<=0){errEl.textContent='Montant invalide';errEl.style.display='';return;}

  _bidInFlight=true;
  btn.disabled=true;btn.innerHTML='<span class="auc-spinner-inline"></span> Envoi...';
  errEl.style.display='none';okEl.style.display='none';

  // Optimistic UI update — show success immediately
  const a=allAuctions.find(x=>x.auction_id===modalId);
  const _bidCur=a?a.currency:undefined;
  okEl.textContent=`Enchère de ${fmtPrice(amount,_bidCur)} placée avec succès !`;
  okEl.style.display='';
  toast(`Votre enchère de <b>${fmtPrice(amount,_bidCur)}</b> a été acceptée`,'ok','✅');
  if(a){
    a.current_bid=amount;a.current_bidder_id=session.user_id;a.bidder_name=session.username||session.user_id;a.total_bids=(a.total_bids||0)+1;
    const priceEl=$('#m-bid');if(priceEl){priceEl.textContent=fmtPrice(amount,a.currency);priceEl.classList.remove('auc-flash');void priceEl.offsetWidth;priceEl.classList.add('auc-flash');}
    const bidderEl=$('#m-bidder');if(bidderEl)bidderEl.textContent=a.bidder_name;
    // Disable bid button since user is now top bidder
    btn.disabled=true;$('#bid-hint').textContent='Vous êtes déjà le meilleur enchérisseur';
    // Update card on floor
    updateCardInPlace(modalId,a);
  }

  // Fire request in background
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(modalId)}/bid`,{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({amount})
    });
    let res;
    try{ res=await r.json(); }catch(_){ res={}; }

    if(r.ok&&res.success){
      // Already shown optimistically — just refresh data quietly
      if(modalId)loadModal(modalId);
      if(currentView==='floor')loadFloor();
    }else{
      // Rollback optimistic update
      okEl.style.display='none';
      if(res.needs_verify){
        showVerifyModal(res.verify_url||verifyUrl);
      }else if(r.status===401){
        errEl.textContent='Session expirée — rechargez la page pour vous reconnecter';
        errEl.style.display='';
        session={logged_in:false};renderUserArea();
      }else{
        errEl.textContent=res.error||`Erreur ${r.status}`;
        errEl.style.display='';
        if(res.min_bid){input.value=res.min_bid;input.min=res.min_bid;$('#bid-hint').textContent=`Enchère minimale : ${fmtPrice(res.min_bid,_bidCur)}`;}
      }
      // Reload real data to undo optimistic state
      if(modalId)loadModal(modalId);
      if(currentView==='floor')loadFloor();
    }
  }catch(e){
    okEl.style.display='none';
    errEl.textContent='Erreur réseau, réessayez';errEl.style.display='';
    if(modalId)loadModal(modalId);
  }finally{
    _bidInFlight=false;
    btn.disabled=false;btn.textContent='Enchérir';
  }
}

const _spinnerHTML='<span class="auc-spinner-inline"></span> ';

function _toggleShortcutHelp(){
  let ov=$('#shortcut-help-overlay');
  if(ov){ov.remove();return;}
  ov=document.createElement('div');ov.id='shortcut-help-overlay';ov.className='auc-shortcut-overlay';
  ov.innerHTML=`<div class="auc-shortcut-card">
    <h3>Raccourcis clavier</h3>
    <div class="auc-shortcut-list">
      <div class="auc-shortcut-row"><kbd>/</kbd><span>Rechercher</span></div>
      <div class="auc-shortcut-row"><kbd>?</kbd><span>Aide raccourcis</span></div>
      <div class="auc-shortcut-row"><kbd>Esc</kbd><span>Fermer le modal</span></div>
      <div class="auc-shortcut-row"><kbd>Enter</kbd><span>Valider l'enchère</span></div>
    </div>
    <button class="auc-btn auc-btn--login" onclick="this.closest('.auc-shortcut-overlay').remove()">Fermer</button>
  </div>`;
  ov.addEventListener('click',e=>{if(e.target===ov)ov.remove()});
  document.body.appendChild(ov);
}

/* ═══════════════ BUY NOW ═══════════════ */
let _buyNowInFlight=false;
async function placeBuyNow(){
  if(_buyNowInFlight)return;
  const btn=$('#buynow-btn');
  if(!modalId||!session||!session.logged_in)return;
  const a=allAuctions.find(x=>x.auction_id===modalId);
  if(!a)return;
  if(!await confirmDialog('Achat immédiat',`Confirmer l'achat de "${a.title}" pour ${fmtPrice(a.buy_now_price,a.currency)} ?\n\nCette action terminera l'enchère immédiatement.`,{icon:'🛒',okLabel:'Acheter',danger:false}))return;

  _buyNowInFlight=true;
  btn.disabled=true;btn.querySelector('.auc-btn--buynow__text').textContent='Achat en cours...';

  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(modalId)}/buy_now`,{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:'{}'
    });
    let res;
    try{res=await r.json()}catch(_){res={}}

    if(r.ok&&res.success){
      toast(`Achat immédiat de <b>${fmtPrice(res.price,a.currency)}</b> confirmé !`,'ok','🛒');
      const _mid=modalId;
      setTimeout(()=>{if(_mid)loadModal(_mid)},500);
      setTimeout(()=>{if(currentView==='floor')loadFloor()},1000);
    }else if(res.needs_verify){
      showVerifyModal(res.verify_url||verifyUrl);
    }else{
      toast(res.error||`Erreur ${r.status}`,'error','❌');
    }
  }catch(e){
    toast('Erreur réseau, réessayez','error','❌');
  }finally{
    _buyNowInFlight=false;
    btn.disabled=false;btn.querySelector('.auc-btn--buynow__text').textContent='Acheter maintenant';
  }
}

/* ═══════════════ AUTO-BID ═══════════════ */
async function loadAutoBid(a){
  const statusEl=$('#autobid-status');
  const currentEl=$('#autobid-current');
  const amountEl=$('#autobid-current-amount');
  const inputEl=$('#autobid-input');
  const errEl=$('#autobid-error');
  errEl.style.display='none';

  // Calculate min auto-bid
  const cur=a.current_bid||0;
  const inc=Math.max(1,Math.floor(Math.max(cur,a.starting_price||0)*0.05));
  const minAuto=cur+Math.min(inc,500000);
  inputEl.min=minAuto;
  inputEl.placeholder=`Min: ${fmtPrice(minAuto,a.currency)}`;

  try{
    const r=await api('/api/auctions/'+encodeURIComponent(a.auction_id)+'/auto-bid');
    if(r.auto_bid){
      statusEl.textContent='Actif';statusEl.className='auc-autobid__status auc-autobid__status--active';
      currentEl.style.display='';
      amountEl.textContent=fmtPrice(r.auto_bid,a.currency);
      inputEl.value=r.auto_bid;
    }else{
      statusEl.textContent='';statusEl.className='auc-autobid__status';
      currentEl.style.display='none';
      inputEl.value=minAuto;
    }
  }catch(e){
    statusEl.textContent='';currentEl.style.display='none';
    inputEl.value=minAuto;
  }
}

async function setAutoBid(){
  const btn=$('#autobid-submit-btn');
  const input=$('#autobid-input');
  const errEl=$('#autobid-error');
  const amount=parseInt(input.value,10);
  if(!amount||amount<=0){errEl.textContent='Montant invalide';errEl.style.display='';return;}
  const _abAuc=allAuctions.find(x=>x.auction_id===modalId);
  const _abCur=_abAuc?_abAuc.currency:undefined;

  btn.disabled=true;btn.textContent='Configuration...';
  errEl.style.display='none';

  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(modalId)}/auto-bid`,{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({max_amount:amount})
    });
    let res;
    try{res=await r.json()}catch(_){res={}}

    if(r.ok&&res.success){
      toast(`Auto-enchère configurée : max <b>${fmtPrice(amount,_abCur)}</b>`,'ok','🤖');
      setTimeout(()=>loadModal(modalId),500);
    }else if(res.needs_verify){
      showVerifyModal(res.verify_url||verifyUrl);
    }else{
      errEl.textContent=res.error||`Erreur ${r.status}`;
      errEl.style.display='';
      if(res.min_amount){input.value=res.min_amount;input.min=res.min_amount;}
    }
  }catch(e){
    errEl.textContent='Erreur réseau, réessayez';errEl.style.display='';
  }finally{
    btn.disabled=false;btn.textContent='Configurer';
  }
}

async function removeAutoBid(){
  if(!modalId||!session||!session.logged_in)return;
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(modalId)}/auto-bid`,{
      method:'DELETE',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}
    });
    let res;
    try{res=await r.json()}catch(_){res={}}
    if(r.ok&&res.success){
      toast('Auto-enchère annulée','bid','🤖');
      setTimeout(()=>loadModal(modalId),500);
    }else{
      toast(res.error||'Erreur','error','❌');
    }
  }catch(e){
    toast('Erreur réseau','error','❌');
  }
}

/* ═══════════════ FAVORITES ═══════════════ */
async function toggleFavorite(auctionId,guildId){
  if(!session||!session.logged_in)return;
  try{
    const r=await fetch(`/api/auctions/${encodeURIComponent(auctionId)}/favorite`,{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({guild_id:guildId})
    });
    const res=await r.json();
    if(res.error){toast(res.error,'error','❌');return;}
    if(res.added){favoriteIds.add(auctionId);toast('Ajouté aux favoris','bid','⭐');}
    else{favoriteIds.delete(auctionId);toast('Retiré des favoris','bid','☆');}
    // Refresh stars on cards
    document.querySelectorAll(`.auc-card__fav[data-fav-id="${auctionId}"]`).forEach(s=>{
      s.classList.toggle('auc-card__fav--active',res.added);
      s.textContent=res.added?'★':'☆';
      s.title=res.added?'Retirer des favoris':'Ajouter aux favoris';
    });
    // Refresh modal star
    const mfav=$('#modal-fav-btn');
    if(mfav&&modalId===auctionId){
      mfav.classList.toggle('auc-modal__fav--active',res.added);
      const svg=mfav.querySelector('svg');if(svg)svg.style.fill=res.added?'var(--auc-gold)':'none';
    }
  }catch(e){console.error('toggleFavorite',e)}
}

async function loadFavorites(){
  try{
    const grid=$('#favorites-grid');showSpinner(grid);
    const r=await api('/api/auctions/favorites');
    const items=r.auctions||[];
    const empty=$('#empty-favorites');
    if(!items.length){grid.innerHTML='';empty.style.display='';return;}
    empty.style.display='none';
    grid.innerHTML=items.map(renderCard).join('');
    grid.querySelectorAll('.auc-card').forEach(card=>{
      card.addEventListener('click',e=>{if(!e.target.closest('.auc-user-link'))openModal(card.dataset.id)});
    });
    grid.querySelectorAll('.auc-card__fav').forEach(star=>{
      star.addEventListener('click',e=>{e.stopPropagation();toggleFavorite(star.dataset.favId,star.dataset.guild)});
    });
  }catch(e){console.error('loadFavorites',e)}
}

/* ═══════════════ STATS VIEW ═══════════════ */
async function loadStats(){
  try{
    const sc=$('#stats-cards');if(sc&&!sc.children.length)showSpinner(sc);
    const s=await api('/api/auctions/stats');
    $('#tk-volume').textContent=fmtNum(s.total_volume);
    $('#tk-bids').textContent=fmtNum(s.total_bids);

    const cards=[
      {icon:'⚡',val:s.active_auctions,lbl:'Actives',cls:'auc-scard--accent'},
      {icon:'🔨',val:s.ended_auctions,lbl:'Terminées',cls:''},
      {icon:'💰',val:fmtNum(s.total_volume),lbl:'Volume total',cls:'auc-scard--gold'},
      {icon:'📊',val:fmtNum(s.average_price),lbl:'Prix moyen',cls:''},
      {icon:'💬',val:fmtNum(s.total_bids),lbl:'Total enchères',cls:''},
      {icon:'🔥',val:s.recent_24h,lbl:'Dernières 24h',cls:''},
    ];
    $('#stats-cards').innerHTML=cards.map(c=>`<div class="auc-scard ${c.cls}"><div class="auc-scard__icon">${c.icon}</div><div class="auc-scard__val">${c.val}</div><div class="auc-scard__lbl">${c.lbl}</div></div>`).join('');

    renderLB('#top-sellers',s.top_sellers||[],'name','total_volume','auction_count','enchères','creator_id');
    renderLB('#top-buyers',s.top_buyers||[],'name','total_spent','wins','victoires','user_id');
    _lastStatsJSON=JSON.stringify(s);
  }catch(e){console.error('loadStats',e)}
}
function renderLB(sel,items,nameKey,valKey,subKey,subLabel,uidKey){
  const el=$(sel);if(!el)return;
  if(!items.length){el.innerHTML='<div style="color:var(--auc-txt3);font-size:.78rem;padding:12px">Aucune donnée</div>';return;}
  el.innerHTML=items.slice(0,10).map((it,i)=>{
    const rc=i<3?` auc-lb__rank--${i+1}`:'';
    const uid=uidKey?it[uidKey]:null;
    return `<div class="auc-lb"><div class="auc-lb__rank${rc}">${i+1}</div><div class="auc-lb__info"><div class="auc-lb__name">${uid?userLink(it[nameKey],uid):esc(it[nameKey]||'???')}</div><div class="auc-lb__sub">${it[subKey]||0} ${subLabel}</div></div><div class="auc-lb__val">${fmtPrice(it[valKey])}</div></div>`;
  }).join('');
}

/* ═══════════════ PENDING / ARCHIVE VIEWS ═══════════════ */
function _finCard(it, mode){
  const uid=session&&session.logged_in?session.user_id:null;
  const isManager=session&&session.is_manager;
  const price=it.final_price||it.current_bid||0;
  const tax=it.tax_amount||0;
  const isPending=mode==='pending';

  // Steps: 1=waiting seller confirm, 2=waiting tax, 3=done, cancelled=special
  const isCancelled=it.auction_status==='CANCELLED';
  let step=1, stepLabel='En attente du vendeur', stepColor='var(--auc-gold)';
  if(isCancelled){ step=3; stepLabel='Annulée'; stepColor='#ef4444'; }
  else if(it.seller_confirmed && !it.tax_paid){ step=2; stepLabel=tax>0?'En attente de la taxe':'Pas de taxe'; stepColor='#f59e0b'; }
  else if(it.seller_confirmed && it.tax_paid){ step=3; stepLabel='Finalisée'; stepColor='#22c55e'; }

  // Action button
  let actionBtn='';
  if(isPending){
    if(step===1 && uid && String(it.seller_id)===String(uid)){
      actionBtn=`<button class="auc-fin__btn auc-fin__btn--confirm" data-action="confirm-seller" data-aid="${esc(it.auction_id)}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
        Confirmer la vente</button>`;
    } else if(step===2 && tax>0 && isManager){
      actionBtn=`<button class="auc-fin__btn auc-fin__btn--tax" data-action="confirm-tax" data-aid="${esc(it.auction_id)}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
        Valider le paiement</button>`;
    }
  }

  // Progress dots — green for confirmed steps, orange for tax step
  const dots=[1,2,3].map(s=>{
    const done=s<=step;
    const cur=s===step;
    const dotColor=s===2&&done&&!it.tax_paid?'auc-fin__dot--tax':'';
    return `<span class="auc-fin__dot${done?' auc-fin__dot--done':''}${cur?' auc-fin__dot--current':''} ${dotColor}"></span>`;
  }).join('');

  const dateStr=it.tax_paid_at?new Date(it.tax_paid_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})
    :it.seller_confirmed_at?new Date(it.seller_confirmed_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})
    :it.created_at?new Date(it.created_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):'';

  return `<div class="auc-fin-card${step===3?' auc-fin-card--done':''}" data-fin-aid="${esc(it.auction_id)}" style="cursor:pointer">
    <div class="auc-fin-card__bar" style="background:linear-gradient(90deg,${stepColor},transparent)"></div>
    <div class="auc-fin-card__body">
      <div class="auc-fin-card__top">
        <div class="auc-fin-card__title">${esc(it.title||it.auction_id)}</div>
        <span class="auc-fin-card__tag" style="color:${stepColor};border-color:${stepColor}33;background:${stepColor}14">${stepLabel}</span>
      </div>
      <div class="auc-fin-card__price">${fmtPrice(price,it.currency)}${it.currency&&it.currency!=='$'?` <span style="font-size:11px;opacity:.6">(taxe en $)</span>`:''}</div>
      <div class="auc-fin-card__people">
        <div class="auc-fin-card__person"><span class="auc-fin-card__label">Vendeur</span>${userLink(it.seller_name,it.seller_id)}</div>
        <div class="auc-fin-card__person"><span class="auc-fin-card__label">Acheteur</span>${userLink(it.buyer_name,it.buyer_id)}</div>
      </div>
      <div class="auc-fin-card__meta">
        <div class="auc-fin-card__tax">${tax>0?'Taxe : '+fmtPrice(tax):'Pas de taxe'}</div>
        <div class="auc-fin-card__date">${dateStr}</div>
      </div>
      <div class="auc-fin-card__progress">${dots}<span class="auc-fin-card__step-label">${stepLabel}</span></div>
      ${actionBtn?`<div class="auc-fin-card__action">${actionBtn}</div>`:''}
      ${!isPending&&it.confirmed_by_name?`<div class="auc-fin-card__confirmed-by">Validé par ${esc(it.confirmed_by_name)}</div>`:''}
      <div class="auc-fin-card__chat-hint">💬 Cliquer pour voir le chat</div>
    </div>
  </div>`;
}

async function loadPending(){
  try{
    showSpinner($('#pending-list'));
    const d=await api('/api/auctions/pending');
    const items=d.pending||[];
    const badge=$('#pending-badge');
    if(badge){badge.textContent=items.length;badge.style.display=items.length?'':'none';}
    if(!items.length){$('#pending-list').innerHTML='';$('#empty-pending').style.display='';_lastPendingJSON=json;return;}
    $('#empty-pending').style.display='none';
    $('#pending-list').innerHTML=items.map(it=>_finCard(it,'pending')).join('');
    _lastPendingJSON=json;
  }catch(e){console.error('loadPending',e)}
}

// Delegated click handler for finalization cards + action buttons
document.addEventListener('click',e=>{
  // Action buttons (confirm/tax) — stop propagation so card click doesn't fire
  const btn=e.target.closest('[data-action]');
  if(btn){
    e.stopPropagation();
    const action=btn.dataset.action;
    const aid=btn.dataset.aid;
    if(!aid)return;
    if(action==='confirm-seller') _doFinAction(btn,aid,'confirm-seller','Confirmer la vente pour cette enchère ?');
    if(action==='confirm-tax') _doFinAction(btn,aid,'confirm-tax','Confirmer le paiement de la taxe ?');
    return;
  }
  // Click on user link inside card — let it propagate normally
  if(e.target.closest('.auc-user-link'))return;
  // Click on finalization card → open modal on chat tab
  const card=e.target.closest('[data-fin-aid]');
  if(card){
    const aid=card.dataset.finAid;
    openFinModal(aid);
  }
});
function openFinModal(auctionId){
  openModal(auctionId);
  // Switch to chat tab after a brief delay for the modal to render
  setTimeout(()=>{
    const chatTab=$('.auc-modal__tab[data-tab="chat"]');
    if(chatTab)chatTab.click();
  },200);
}

async function _doFinAction(btn,auctionId,endpoint,msg){
  if(!await confirmDialog('Confirmation',msg,{icon:'✅',okLabel:'Confirmer',danger:false}))return;
  btn.disabled=true;btn.style.opacity='.5';
  try{
    const r=await api('/api/auctions/'+encodeURIComponent(auctionId)+'/'+endpoint,{method:'POST'});
    if(r.error){toast(r.error,'error','❌');btn.disabled=false;btn.style.opacity='';return;}
    toast(endpoint==='confirm-seller'?'Vente confirmée !':'Taxe validée !','success','✅');
    loadPending();
  }catch(e){toast('Erreur: '+e.message,'error','❌');btn.disabled=false;btn.style.opacity='';}
}

// ═══ PALADIUM PENDING REQUESTS (admin) ═══
async function loadPalaPending(){
  const container=document.getElementById('pala-pending-list');
  if(!container)return;
  try{
    const d=await api('/api/auctions/paladium/pending');
    const reqs=d.requests||[];
    // Update badges (admin nav + paladium tab)
    const navBadge=document.getElementById('pala-nav-badge');
    if(navBadge){navBadge.textContent=reqs.length;navBadge.style.display=reqs.length?'':'none';}
    const tabBadge=document.getElementById('pala-tab-badge');
    if(tabBadge){tabBadge.textContent=reqs.length;tabBadge.style.display=reqs.length?'':'none';}
    if(!reqs.length){container.innerHTML='<div class="auc-empty" style="padding:24px"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg><h3>Aucune demande</h3><p>Pas de liaison Paladium en attente de validation</p></div>';return;}
    container.innerHTML=reqs.map(r=>{
      const avExt=r.avatar&&r.avatar.startsWith('a_')?'gif':'webp';
      const avUrl=r.avatar?`https://cdn.discordapp.com/avatars/${r.user_id}/${r.avatar}.${avExt}?size=64`:'';
      const screenshotHtml=r.screenshot_filename
        ?`<div class="auc-pala-req__screenshot"><img src="/api/auctions/paladium/screenshot/${esc(r.screenshot_filename)}" alt="Capture" loading="lazy" onclick="window.open(this.src,'_blank')"></div>`
        :'<div class="auc-pala-req__screenshot auc-pala-req__screenshot--none">Pas de capture</div>';
      const reqDate=r.requested_at?new Date(r.requested_at).toLocaleString('fr-FR'):'';
      return`<div class="auc-pala-req" data-pala-uid="${r.user_id}">
        <div class="auc-pala-req__left">
          <div class="auc-pala-req__info">
            ${avUrl?`<img class="auc-pala-req__av" src="${avUrl}" alt="">`:`<div class="auc-pala-req__av-ph"></div>`}
            <div>
              <div class="auc-pala-req__name"><a class="auc-user-link" href="#" data-profile-uid="${r.user_id}">${esc(r.discord_name||r.user_id)}</a></div>
              <div class="auc-pala-req__mc">${esc(r.minecraft_username)}${r.minecraft_uuid?` <span style="color:var(--auc-txt3);font-size:.7rem">(UUID ok)</span>`:''}</div>
              ${reqDate?`<div style="font-size:.7rem;color:var(--auc-txt3);margin-top:2px">${reqDate}</div>`:''}
            </div>
          </div>
          ${screenshotHtml}
        </div>
        <div class="auc-pala-req__actions">
          <button class="auc-pala-link__btn auc-pala-link__btn--link" data-pala-approve="${r.user_id}">Approuver</button>
          <button class="auc-pala-link__btn auc-pala-link__btn--unlink" data-pala-deny="${r.user_id}">Refuser</button>
        </div>
      </div>`;
    }).join('');
    // Event handlers
    container.querySelectorAll('[data-pala-approve]').forEach(btn=>{
      btn.addEventListener('click',async()=>{
        btn.disabled=true;
        try{
          await api('/api/auctions/paladium/approve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user_id:btn.dataset.palaApprove})});
          loadPalaPending();
        }catch(e){console.error(e);btn.disabled=false;}
      });
    });
    container.querySelectorAll('[data-pala-deny]').forEach(btn=>{
      btn.addEventListener('click',async()=>{
        if(!await confirmDialog('Refuser la demande','Refuser cette demande de liaison Paladium ?',{icon:'❌',okLabel:'Refuser'}))return;
        btn.disabled=true;
        try{
          await api('/api/auctions/paladium/deny',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user_id:btn.dataset.palaDeny})});
          loadPalaPending();
        }catch(e){console.error(e);btn.disabled=false;}
      });
    });
    // Profile link clicks
    container.querySelectorAll('.auc-user-link').forEach(el=>{
      el.addEventListener('click',e=>{e.preventDefault();goToProfile(el.dataset.profileUid);});
    });
  }catch(e){console.error('loadPalaPending',e);}
}

let _archiveOffset=0;
let _archiveLoading=false;
async function loadArchive(append){
  if(_archiveLoading)return;
  _archiveLoading=true;
  try{
    if(!append){_archiveOffset=0;showSpinner($('#archive-list'));}
    const loadMore=$('#archive-load-more');
    const endMsg=$('#archive-end');
    const d=await api('/api/auctions/archive?limit=50&offset='+_archiveOffset);
    const items=d.archive||[];
    if(!items.length&&!append){$('#archive-list').innerHTML='';$('#empty-archive').style.display='';loadMore.style.display='none';if(endMsg)endMsg.style.display='none';return;}
    $('#empty-archive').style.display='none';
    const html=items.map(it=>_finCard(it,'archive')).join('');
    if(append){$('#archive-list').innerHTML+=html;}else{$('#archive-list').innerHTML=html;}
    _archiveOffset+=items.length;
    const hasMore=items.length>=50;
    loadMore.style.display=hasMore?'':'none';
    // Show/hide end-of-list message
    if(endMsg){
      endMsg.style.display=hasMore?'none':'';
    }else if(!hasMore&&_archiveOffset>0){
      const el=document.createElement('div');
      el.className='auc-archive-end';
      el.id='archive-end';
      el.textContent='Toutes les enchères ont été chargées';
      loadMore.parentNode.insertBefore(el,loadMore.nextSibling);
    }
  }catch(e){console.error('loadArchive',e)}finally{_archiveLoading=false;}
}

/* ═══════════════ GIVEAWAYS ═══════════════ */
function renderGwCard(g,ended){
  const now=Date.now()/1000;
  const rem=g.end_time?(g.end_time-now):0;
  const timerTxt=ended||rem<=0?'Terminé':fmtTime(rem);
  const timerCls=!ended&&rem>0&&rem<300?'auc-gw-card__timer--urgent':ended||rem<=0?'auc-gw-card__timer--ended':'';
  const statusCls=ended?'auc-gw-card--ended':'auc-gw-card--active';
  const participants=g.participant_count||0;
  const maxP=g.max_participants?` / ${g.max_participants}`:'';
  const winner=g.winner_name?`<div class="auc-gw-card__winner">🏆 ${esc(g.winner_name)}</div>`:'';
  const host=g.host_name||'Inconnu';
  const isActive=!ended&&rem>0;
  const joined=!!g.joined;
  let actionBtn='';
  if(isActive){
    if(joined){
      actionBtn='<button class="auc-gw-card__btn auc-gw-card__btn--joined" disabled>✅ Inscrit</button>';
    }else{
      actionBtn=`<button class="auc-gw-card__btn auc-gw-card__btn--join" data-gw-join="${g.id}">🎉 Participer</button>`;
    }
  }
  return `<div class="auc-gw-card ${statusCls}" data-gw-id="${g.id}" data-end="${g.end_time||0}">
    <div class="auc-gw-card__header">
      <span class="auc-gw-card__icon">🎉</span>
      <span class="auc-gw-card__title">${esc(g.title||'Giveaway')}</span>
    </div>
    <div class="auc-gw-card__prize">🎁 ${esc(g.prize||'—')}</div>
    ${g.description?`<div class="auc-gw-card__desc">${esc(g.description)}</div>`:''}
    <div class="auc-gw-card__meta">
      <span class="auc-gw-card__meta-item">👤 ${esc(host)}</span>
      <span class="auc-gw-card__meta-item" data-gw-count="${g.id}">👥 ${participants}${maxP}</span>
    </div>
    <div class="auc-gw-card__timer ${timerCls}" data-gw-timer="${g.end_time||0}">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      <span>${timerTxt}</span>
    </div>
    ${actionBtn}
    ${winner}
  </div>`;
}

let _gwData={active:[],ended:[]};
async function loadGiveaway(){
  try{
    showSpinner($('#gw-active-list'));
    const d=await api('/api/auctions/giveaways');
    _gwData=d;
    _renderGwPanel('active',d.active||[]);
    _renderGwPanel('ended',d.ended||[]);
    _bindGwTabs();
    _startGwTick();
  }catch(e){console.error('loadGiveaway',e);}
}

function _renderGwPanel(type,items){
  const list=$(`#gw-${type}-list`);
  const empty=$(`#gw-empty-${type}`);
  if(!items.length){list.innerHTML='';empty.style.display='';return;}
  empty.style.display='none';
  list.innerHTML=items.map(g=>renderGwCard(g,type==='ended')).join('');
  // Bind join buttons
  list.querySelectorAll('[data-gw-join]').forEach(btn=>{
    btn.addEventListener('click',async()=>{
      const gwId=btn.dataset.gwJoin;
      btn.disabled=true;btn.textContent='⏳ ...';
      try{
        const r=await api(`/api/auctions/giveaways/${gwId}/join`,{method:'POST'});
        btn.className='auc-gw-card__btn auc-gw-card__btn--joined';
        btn.textContent='✅ Inscrit';
        // Update count
        const countEl=document.querySelector(`[data-gw-count="${gwId}"]`);
        if(countEl&&r.participant_count!=null)countEl.textContent='👥 '+r.participant_count;
        toast('Participation enregistrée !','success','🎉');
      }catch(e){
        btn.disabled=false;btn.textContent='🎉 Participer';
        const msg=e.message||'';
        if(msg.includes('401'))toast('Connecte-toi pour participer','error','🔒');
        else if(msg.includes('409'))toast('Tu participes déjà','info','ℹ️');
        else toast('Erreur lors de la participation','error','❌');
      }
    });
  });
}

function _bindGwTabs(){
  $$('.auc-gw-tab').forEach(btn=>{
    btn.onclick=()=>{
      $$('.auc-gw-tab').forEach(b=>b.classList.remove('auc-gw-tab--active'));
      btn.classList.add('auc-gw-tab--active');
      const tab=btn.dataset.gwTab;
      $('#gw-active-panel').style.display=tab==='active'?'':'none';
      $('#gw-ended-panel').style.display=tab==='ended'?'':'none';
    };
  });
}

let _gwTickInterval=null;
function _startGwTick(){
  if(_gwTickInterval)clearInterval(_gwTickInterval);
  _gwTickInterval=setInterval(()=>{
    if(currentView!=='giveaway'){clearInterval(_gwTickInterval);_gwTickInterval=null;return;}
    const now=Date.now()/1000;
    $$('[data-gw-timer]').forEach(el=>{
      const end=parseFloat(el.dataset.gwTimer);
      if(!end)return;
      const rem=end-now;
      const span=el.querySelector('span');
      if(rem<=0){span.textContent='Terminé';el.classList.add('auc-gw-card__timer--ended');}
      else{span.textContent=fmtTime(rem);if(rem<300)el.classList.add('auc-gw-card__timer--urgent');}
    });
  },1000);
}

/* ═══════════════ FEATURED / SPOTLIGHT ═══════════════ */
let _spotIdx=0,_spotItems=[];
function renderSpotCard(it){
  const now=Date.now()/1000;
  const rem=it.end_time?(it.end_time-now):null;
  const urgent=rem!=null&&rem>0&&rem<300;
  const timerCls=urgent?'auc-spot-card__timer--urgent':'';
  const timerTxt=it.status==='ENDED'?'Terminée':it.status==='PENDING'?'En attente':rem!=null&&rem>0?fmtTime(rem):'Terminée';
  return `<div class="auc-spot-card" data-id="${esc(it.auction_id)}">
    <div class="auc-spot-card__inner">
      <div class="auc-spot-card__star">&#9733;</div>
      <div class="auc-spot-card__title">${esc(it.title)}</div>
      <div class="auc-spot-card__row">
        <span class="auc-spot-card__price">${fmtPrice(it.current_bid,it.currency)}</span>
        ${it.starting_price?`<span class="auc-spot-card__start">départ ${fmtPrice(it.starting_price,it.currency)}</span>`:''}
      </div>
      <div class="auc-spot-card__meta">
        <span>par ${userLink(it.creator_name,it.creator_id)}</span>
        <span>💬 ${it.total_bids||0} enchères</span>
        ${it.buy_now_price?`<span>Achat: ${fmtPrice(it.buy_now_price,it.currency)}</span>`:''}
      </div>
      <div class="auc-spot-card__timer ${timerCls}" data-timer="${it.end_time||''}">
        ${clockSVG}<span class="auc-spot-card__timer-text">${timerTxt}</span>
      </div>
    </div>
  </div>`;
}
function spotGo(idx){
  const track=$('#spot-track');if(!track||!_spotItems.length)return;
  _spotIdx=((idx%_spotItems.length)+_spotItems.length)%_spotItems.length;
  const card=track.children[_spotIdx];if(card)card.scrollIntoView({behavior:'smooth',block:'nearest',inline:'start'});
  $$('.auc-spotlight__dot').forEach((d,i)=>d.classList.toggle('auc-spotlight__dot--active',i===_spotIdx));
}
async function loadFeatured(){
  try{
    const d=await api('/api/auctions/featured');
    const items=d.featured||[];
    _spotItems=items;
    const spotlight=$('#spotlight');
    // Sidebar (keep small list too)
    if(!items.length){
      $('#featured-section').style.display='none';
      if(spotlight)spotlight.style.display='none';
      return;
    }
    $('#featured-section').style.display='';
    $('#featured-list').innerHTML=items.map(it=>`<div class="auc-featured-card" data-id="${esc(it.auction_id)}"><div class="auc-featured-card__title">${esc(it.title)}</div><div class="auc-featured-card__price">${fmtPrice(it.current_bid,it.currency)}</div></div>`).join('');
    $('#featured-list').querySelectorAll('.auc-featured-card').forEach(c=>{c.addEventListener('click',()=>openModal(c.dataset.id))});
    // Spotlight banner
    if(spotlight){
      spotlight.style.display='';
      const track=$('#spot-track');
      track.innerHTML=items.map(renderSpotCard).join('');
      track.querySelectorAll('.auc-spot-card').forEach(c=>{c.addEventListener('click',e=>{if(!e.target.closest('.auc-user-link'))openModal(c.dataset.id)})});
      const dots=$('#spot-dots');
      dots.innerHTML=items.map((_,i)=>`<button class="auc-spotlight__dot${i===0?' auc-spotlight__dot--active':''}" data-idx="${i}"></button>`).join('');
      dots.querySelectorAll('.auc-spotlight__dot').forEach(d=>{d.addEventListener('click',()=>spotGo(+d.dataset.idx))});
      _spotIdx=0;
    }
  }catch(e){console.error('loadFeatured',e)}
}

/* ═══════════════ PROFILE ═══════════════ */
let _profileSearchTimer=null, _profileUserId=null;

function initProfileSearch(){
  const input=$('#profile-search'),sug=$('#profile-suggestions');
  if(!input)return;
  input.addEventListener('input',()=>{
    clearTimeout(_profileSearchTimer);
    const q=input.value.trim();
    if(q.length<2){sug.style.display='none';return;}
    _profileSearchTimer=setTimeout(async()=>{
      try{
        const d=await api('/api/auctions/users/search?q='+encodeURIComponent(q));
        const items=d.results||[];
        if(!items.length){sug.innerHTML='<div class="auc-profile-sug__empty">Aucun resultat</div>';sug.style.display='';return;}
        sug.innerHTML=items.map(u=>{
          const _aE=u.avatar&&u.avatar.startsWith('a_')?'gif':'webp';
          const av=u.avatar?`https://cdn.discordapp.com/avatars/${u.user_id}/${u.avatar}.${_aE}?size=32`:'';
          const badge=u.auction_activity?`<span class="auc-profile-sug__badge">${u.auction_activity}</span>`:'';
          return `<div class="auc-profile-sug__item" data-uid="${esc(u.user_id)}">
            ${av?`<img class="auc-profile-sug__av" src="${av}" alt="">`:`<div class="auc-profile-sug__av-placeholder"></div>`}
            <span class="auc-profile-sug__name">${esc(u.name)}</span>
            ${badge}
          </div>`;
        }).join('');
        sug.style.display='';
        sug.querySelectorAll('.auc-profile-sug__item').forEach(el=>{
          el.addEventListener('click',()=>{
            sug.style.display='none';
            input.value=el.querySelector('.auc-profile-sug__name').textContent;
            loadProfile(el.dataset.uid);
          });
        });
      }catch(e){console.error('profileSearch',e)}
    },300);
  });
  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'){
      e.preventDefault();
      const first=sug.querySelector('.auc-profile-sug__item');
      if(first){first.click();return;}
      // Try direct ID
      const q=input.value.trim();
      if(/^\d{15,22}$/.test(q))loadProfile(q);
    }
  });
  document.addEventListener('click',e=>{if(!e.target.closest('.auc-profile-search'))sug.style.display='none'});
}

async function loadProfile(userId){
  _profileUserId=userId;
  const content=$('#profile-content'),empty=$('#empty-profile');
  content.style.display='none';
  showSpinner(empty);
  empty.style.display='';
  try{
    const p=await api(`/api/auctions/users/${userId}/profile`);
    if(p.error){empty.querySelector('h3').textContent=p.error;return;}
    empty.style.display='none';
    content.style.display='';

    // Header
    const _avExt=p.avatar&&p.avatar.startsWith('a_')?'gif':'webp';
    const av=p.avatar?`https://cdn.discordapp.com/avatars/${p.user_id}/${p.avatar}.${_avExt}?size=256`:'';
    const hdr=$('#profile-header');
    hdr.innerHTML=`
      <div class="auc-profile-header__info">
        ${av?`<img class="auc-profile-header__avatar" src="${av}" alt="">`:`<div class="auc-profile-header__avatar-ph"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>`}
        <div>
          <div class="auc-profile-header__name-row">
            <h2 class="auc-profile-header__name">${esc(p.name)}</h2>
            ${p.is_manager?`<span class="auc-profile-badge auc-profile-badge--admin"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>${esc(p.manager_role||'Admin')}</span>`:''}
            ${p.paladium&&p.paladium.status==='approved'?`<span class="auc-profile-badge auc-profile-badge--pala" title="Compte Paladium verifie"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>${esc(p.paladium.username)}</span>`:''}
          </div>
          <span class="auc-profile-header__id">${esc(p.user_id)}</span>
        </div>
      </div>`;

    // Paladium link section (own profile only for actions, visible for all if linked)
    const palaEl=document.getElementById('profile-paladium')||document.createElement('div');
    palaEl.id='profile-paladium';
    if(!palaEl.parentNode)hdr.parentNode.insertBefore(palaEl,hdr.nextSibling);
    const isOwnProfile=session&&session.logged_in&&String(session.user_id)===String(p.user_id);
    const palaStatus=p.paladium?p.paladium.status||'approved':null;
    if(isOwnProfile){
      if(palaStatus==='approved'){
        // Linked & approved
        palaEl.innerHTML=`<div class="auc-pala-link">
          <span class="auc-pala-link__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></span>
          <span class="auc-pala-link__text">Compte Paladium lie : <strong>${esc(p.paladium.username)}</strong></span>
          <button class="auc-pala-link__btn auc-pala-link__btn--unlink" id="pala-unlink-btn">Delier</button>
        </div>`;
        document.getElementById('pala-unlink-btn').addEventListener('click',async()=>{
          if(!await confirmDialog('Délier le compte','Délier votre compte Paladium ?',{icon:'🔗',okLabel:'Délier'}))return;
          try{
            const r=await api('/api/auctions/paladium/link',{method:'DELETE'});
            if(r.success)loadProfile(p.user_id);
          }catch(e){console.error('unlink pala',e);}
        });
      }else if(palaStatus==='pending'){
        // Pending admin approval
        palaEl.innerHTML=`<div class="auc-pala-link auc-pala-link--pending">
          <span class="auc-pala-link__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg></span>
          <span class="auc-pala-link__text">Demande en cours pour <strong>${esc(p.paladium.username)}</strong> — en attente de validation admin</span>
          <button class="auc-pala-link__btn auc-pala-link__btn--unlink" id="pala-cancel-btn">Annuler</button>
        </div>`;
        document.getElementById('pala-cancel-btn').addEventListener('click',async()=>{
          if(!await confirmDialog('Annuler la demande','Annuler la demande de liaison Paladium ?',{icon:'❌',okLabel:'Annuler la demande'}))return;
          try{
            const r=await api('/api/auctions/paladium/link',{method:'DELETE'});
            if(r.success)loadProfile(p.user_id);
          }catch(e){console.error('cancel pala',e);}
        });
      }else{
        // Not linked — show input form with screenshot upload
        let _palaScreenshot=null;
        palaEl.innerHTML=`<div class="auc-pala-link auc-pala-link--form">
          <div class="auc-pala-link__row">
            <span class="auc-pala-link__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--auc-txt3)" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></span>
            <input type="text" class="auc-pala-link__input" id="pala-input" placeholder="Pseudo Paladium..." maxlength="16" autocomplete="off">
          </div>
          <div class="auc-pala-link__drop" id="pala-drop" tabindex="0">
            <input type="file" accept="image/*" id="pala-file" style="display:none">
            <div id="pala-drop-content">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
              <span>Capture d'ecran (Ctrl+V ou cliquer)</span>
            </div>
            <img id="pala-preview" style="display:none" alt="Preview">
          </div>
          <div class="auc-pala-link__row">
            <button class="auc-pala-link__btn auc-pala-link__btn--link" id="pala-link-btn">Envoyer la demande</button>
            <span class="auc-pala-link__status" id="pala-status"></span>
          </div>
        </div>`;
        const palaInput=document.getElementById('pala-input');
        const palaBtn=document.getElementById('pala-link-btn');
        const palaSt=document.getElementById('pala-status');
        const palaDrop=document.getElementById('pala-drop');
        const palaFile=document.getElementById('pala-file');
        const palaPreview=document.getElementById('pala-preview');
        const palaDropContent=document.getElementById('pala-drop-content');
        // File input click
        palaDrop.addEventListener('click',()=>palaFile.click());
        palaFile.addEventListener('change',()=>{
          if(palaFile.files&&palaFile.files[0]){_palaScreenshot=palaFile.files[0];_showPalaPreview(_palaScreenshot);}
        });
        // Ctrl+V paste
        palaDrop.addEventListener('paste',_handlePalaPaste);
        document.addEventListener('paste',function _docPaste(e){
          if(document.getElementById('pala-drop')){_handlePalaPaste(e);}
        });
        function _handlePalaPaste(e){
          const items=(e.clipboardData||e.originalEvent?.clipboardData)?.items;
          if(!items)return;
          for(const item of items){
            if(item.type.startsWith('image/')){
              e.preventDefault();
              _palaScreenshot=item.getAsFile();
              _showPalaPreview(_palaScreenshot);
              return;
            }
          }
        }
        function _showPalaPreview(file){
          const reader=new FileReader();
          reader.onload=e=>{palaPreview.src=e.target.result;palaPreview.style.display='block';palaDropContent.style.display='none';palaDrop.classList.add('auc-pala-link__drop--has');};
          reader.readAsDataURL(file);
        }
        // Drag & drop
        palaDrop.addEventListener('dragover',e=>{e.preventDefault();palaDrop.classList.add('auc-pala-link__drop--over');});
        palaDrop.addEventListener('dragleave',()=>palaDrop.classList.remove('auc-pala-link__drop--over'));
        palaDrop.addEventListener('drop',e=>{
          e.preventDefault();palaDrop.classList.remove('auc-pala-link__drop--over');
          if(e.dataTransfer.files&&e.dataTransfer.files[0]&&e.dataTransfer.files[0].type.startsWith('image/')){
            _palaScreenshot=e.dataTransfer.files[0];_showPalaPreview(_palaScreenshot);
          }
        });
        // Submit
        palaBtn.addEventListener('click',async()=>{
          const pseudo=palaInput.value.trim();
          if(!pseudo||pseudo.length<3){palaSt.textContent='Pseudo trop court';palaSt.style.color='#ef4444';return;}
          if(!_palaScreenshot){palaSt.textContent='Capture d\'ecran requise';palaSt.style.color='#ef4444';return;}
          palaBtn.disabled=true;palaBtn.textContent='Verification...';palaSt.textContent='';
          try{
            const fd=new FormData();
            fd.append('username',pseudo);
            fd.append('screenshot',_palaScreenshot);
            const r=await fetch('/api/auctions/paladium/link',{method:'POST',headers:{'X-CSRF-Token':csrf()},body:fd});
            const j=await r.json();
            if(j.success){
              palaSt.textContent=j.message||'Demande envoyee !';palaSt.style.color='#22c55e';
              setTimeout(()=>loadProfile(p.user_id),1500);
            }else{palaSt.textContent=j.message||j.error||'Erreur';palaSt.style.color='#ef4444';}
          }catch(e){palaSt.textContent='Erreur de verification';palaSt.style.color='#ef4444';}
          palaBtn.disabled=false;palaBtn.textContent='Envoyer la demande';
        });
        palaInput.addEventListener('keydown',e=>{if(e.key==='Enter')palaBtn.click();});
      }
      palaEl.style.display='';
    }else if(palaStatus==='approved'&&p.paladium){
      palaEl.innerHTML=`<div class="auc-pala-link">
        <span class="auc-pala-link__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></span>
        <span class="auc-pala-link__text">Compte Paladium : <strong>${esc(p.paladium.username)}</strong></span>
      </div>`;
      palaEl.style.display='';
    }else{
      palaEl.style.display='none';
    }

    // Stats cards
    const rat=p.ratings;
    const s=p.selling||{},b=p.buying||{};
    const statsEl=$('#profile-stats');
    statsEl.innerHTML=`
      <div class="auc-profile-stat"><span class="auc-profile-stat__val">${s.total||0}</span><span class="auc-profile-stat__lbl">Encheres creees</span></div>
      <div class="auc-profile-stat"><span class="auc-profile-stat__val">${s.sold||0}</span><span class="auc-profile-stat__lbl">Vendues</span></div>
      <div class="auc-profile-stat"><span class="auc-profile-stat__val">${fmtPrice(s.total_volume)}</span><span class="auc-profile-stat__lbl">Volume ventes</span></div>
      <div class="auc-profile-stat"><span class="auc-profile-stat__val">${fmtPrice(s.avg_price)}</span><span class="auc-profile-stat__lbl">Prix moy. vente</span></div>
      <div class="auc-profile-stat auc-profile-stat--buy"><span class="auc-profile-stat__val">${b.wins||0}</span><span class="auc-profile-stat__lbl">Achats gagnes</span></div>
      <div class="auc-profile-stat auc-profile-stat--buy"><span class="auc-profile-stat__val">${fmtPrice(b.total_spent)}</span><span class="auc-profile-stat__lbl">Total depense</span></div>
      <div class="auc-profile-stat auc-profile-stat--buy"><span class="auc-profile-stat__val">${fmtPrice(b.avg_price)}</span><span class="auc-profile-stat__lbl">Prix moy. achat</span></div>
      <div class="auc-profile-stat"><span class="auc-profile-stat__val">${p.participations||0}</span><span class="auc-profile-stat__lbl">Participations</span></div>
      ${rat&&rat.count>0?`<div class="auc-profile-stat"><span class="auc-profile-stat__val">\u2b50 ${rat.avg}</span><span class="auc-profile-stat__lbl">${rat.count} avis</span></div>`:''}
    `;

    // Tax rate info
    const taxEl=$('#profile-tax-info')||document.createElement('div');
    taxEl.id='profile-tax-info';
    if(!taxEl.parentNode)statsEl.parentNode.insertBefore(taxEl,statsEl.nextSibling);
    const ti=p.tax_info;
    if(ti){
      let rateLine=ti.tax_free?'<span style="color:#22c55e;font-weight:600">Détaxe active — pas de taxe</span>'
        :`<span style="font-weight:600">${esc(ti.rate_pct)}</span>`;
      let details=[];
      if(ti.booster_discount)details.push('<span style="color:#a855f7">-1% boost serveur</span>');
      if(ti.is_custom)details.push('<span style="color:var(--auc-gold)">taux personnalisé</span>');
      if(!ti.tax_free&&ti.max_tax)details.push(`plafond ${fmtPrice(ti.max_tax)}`);
      const detailStr=details.length?' ('+details.join(', ')+')':'';
      taxEl.innerHTML=`<div class="auc-profile-tax">
        <span class="auc-profile-tax__icon">💰</span>
        <span class="auc-profile-tax__label">Taux de taxe :</span>
        ${rateLine}${detailStr}
      </div>`;
      taxEl.style.display='';
    } else {
      taxEl.style.display='none';
    }

    // Selling auctions
    const sellGrid=$('#profile-selling-grid'),sellSec=$('#profile-selling-section');
    const sells=p.recent_selling||[];
    if(sells.length){sellSec.style.display='';sellGrid.innerHTML=sells.map(renderCard).join('');}
    else{sellSec.style.display='none';}

    // Buying auctions
    const buyGrid=$('#profile-buying-grid'),buySec=$('#profile-buying-section');
    const buys=p.recent_buying||[];
    if(buys.length){buySec.style.display='';buyGrid.innerHTML=buys.map(renderCard).join('');}
    else{buySec.style.display='none';}

    // Ratings / Avis
    const ratSec=$('#profile-ratings-section');
    const ratSummary=$('#profile-ratings-summary');
    const ratList=$('#profile-ratings-list');
    if(rat&&rat.count>0){
      ratSec.style.display='';
      const fullStars=Math.round(rat.avg);
      const starsVis='\u2b50'.repeat(fullStars)+'\u2606'.repeat(5-fullStars);
      ratSummary.innerHTML=`<div class="auc-profile-rating-summary">
        <span class="auc-profile-rating-summary__stars">${starsVis}</span>
        <span class="auc-profile-rating-summary__avg"><b>${rat.avg}</b>/5</span>
        <span class="auc-profile-rating-summary__count">(${rat.count} avis)</span>
      </div>`;
      ratList.innerHTML=(rat.reviews||[]).map(r=>{
        const rs='\u2b50'.repeat(r.rating)+'\u2606'.repeat(5-r.rating);
        const dt=r.created_at?new Date(r.created_at).toLocaleDateString('fr-FR'):'';
        const cmt=r.comment?`<div class="auc-profile-review__comment">\u201c${esc(r.comment)}\u201d</div>`:'';
        return `<div class="auc-profile-review">
          <div class="auc-profile-review__header">
            <span class="auc-profile-review__stars">${rs}</span>
            <span class="auc-profile-review__by">par ${esc(r.rater_name)}</span>
            <span class="auc-profile-review__date">${dt}</span>
          </div>
          ${cmt}
        </div>`;
      }).join('');
    }else{
      ratSec.style.display='none';
    }

    // Card click handlers
    content.querySelectorAll('.auc-card').forEach(el=>{el.addEventListener('click',e=>{
      if(e.target.closest('.auc-card__fav')||e.target.closest('.auc-user-link'))return;
      openModal(el.dataset.id);
    })});

  }catch(e){
    console.error('loadProfile',e);
    empty.querySelector('h3').textContent='Erreur de chargement';
    empty.style.display='';
    content.style.display='none';
  }
}

/* ═══════════════ VIEW SWITCHING ═══════════════ */
function switchView(v){
  currentView=v;
  $$('.auc-nav__item').forEach(el=>el.classList.toggle('auc-nav__item--active',el.dataset.view===v));
  $$('.auc-view').forEach(el=>{el.style.display='none';el.classList.remove('auc-view--enter')});
  const target=$(`#view-${v}`);
  if(target){target.style.display='';requestAnimationFrame(()=>target.classList.add('auc-view--enter'));}
  switch(v){
    case'floor':loadFloor();break;
    case'stats':loadStats();break;
    case'pending':loadPending();break;
    case'archive':loadArchive();break;
    case'favorites':loadFavorites();break;
    case'mybids':loadMyBids();break;
    case'requests':loadRequests();break;
    case'tickets':loadTickets();break;
    case'prices':loadPrices();break;
    case'pricing':loadPricing();break;
    case'profile':break; // No auto-load, user searches
    case'verify':loadVerifyStatus();break;
    case'flash':loadFlash();break;
    case'giveaway':loadGiveaway();break;
    case'admin':loadAdmin();break;
  }
  // Close mobile sidebar on nav
  closeSidebar();
}

/* ═══════════════ AUTO REFRESH ═══════════════ */
async function silentRefreshFloor(){
  try{
    const search=($('#search-input')||{}).value||'';
    const active=await fetchAll('active',100,0,search);
    const freshMap=new Map();
    for(const a of active.auctions)freshMap.set(a.auction_id,a);
    const oldMap=new Map();
    for(const a of allAuctions)oldMap.set(a.auction_id,a);

    // Detect new auctions or removed auctions → need full rebuild
    let needsRebuild=false;
    const oldActiveIds=new Set(allAuctions.filter(a=>a.status==='ACTIVE').map(a=>a.auction_id));
    const newActiveIds=new Set(active.auctions.map(a=>a.auction_id));
    for(const id of newActiveIds){if(!oldActiveIds.has(id)){needsRebuild=true;break;}}
    if(!needsRebuild){for(const id of oldActiveIds){if(!newActiveIds.has(id)){needsRebuild=true;break;}}}

    // Update data in memory
    allAuctions=[...active.auctions];

    if(needsRebuild){
      // Structural change — full rebuild but state is preserved via _catOpenState
      loadFloor();
      return;
    }

    // Silent update — patch changed cards in-place
    for(const [id,fresh] of freshMap){
      const old=oldMap.get(id);
      if(!old)continue;
      const changed=fresh.current_bid!==old.current_bid||fresh.total_bids!==old.total_bids
        ||fresh.status!==old.status||fresh.bidder_name!==old.bidder_name
        ||fresh.participant_count!==old.participant_count||fresh.view_count!==old.view_count
        ||fresh.end_time!==old.end_time;
      if(changed){
        updateCardInPlace(id,fresh);
        // Handle status transition ACTIVE→ENDED
        if(fresh.status==='ENDED'&&old.status==='ACTIVE'){
          const card=document.querySelector(`.auc-card[data-id="${id}"]`);
          if(card){
            card.className=card.className.replace(/auc-card--\w+/,'auc-card--ENDED');
            const tag=card.querySelector('.auc-card__tag');
            if(tag){tag.className='auc-card__tag auc-card__tag--ENDED';tag.textContent='Terminée';}
          }
        }
      }
    }
    // Sync all data-timer attributes from fresh data (catches any drift)
    for(const [id,fresh] of freshMap){
      if(!fresh.end_time)continue;
      const card=document.querySelector(`.auc-card[data-id="${id}"]`);
      if(!card)continue;
      const timerEl=card.querySelector('.auc-card__timer');
      if(timerEl&&Math.abs((parseFloat(timerEl.dataset.timer)||0)-fresh.end_time)>1){
        timerEl.dataset.timer=fresh.end_time;
        card.dataset.end=fresh.end_time;
      }
    }
    // Update category counts
    document.querySelectorAll('.auc-cat[data-cat-key]').forEach(cat=>{
      const key=cat.dataset.catKey;
      const countEl=cat.querySelector('.auc-cat__count');
      if(!countEl)return;
      let count=0;
      if(key==='active'){count=active.auctions.length;}
      else{
        // cat-XXXX key — count matching auctions
        const rawCat=key.replace(/^cat-/,'');
        count=active.auctions.filter(a=>(a.category_name||'')===(rawCat==='_other'?'':rawCat)).length;
      }
      countEl.textContent=count;
    });
    // Update ticker
    const tkEl=$('#tk-active');
    if(tkEl)tkEl.textContent=active.auctions.length;
  }catch(e){console.error('silentRefreshFloor',e);}
}
function startRefresh(){
  if(refreshTimer)clearInterval(refreshTimer);
  refreshTimer=setInterval(()=>_refreshCurrentView(),REFRESH);
}

/* ═══════════════ REQUESTS ═══════════════ */
async function loadRequests(){
  const list=$('#req-list'),empty=$('#empty-requests');
  const statusFilter=$('#req-status-filter');
  const qs=statusFilter?`?status=${statusFilter.value}&guild_id=${AUCTION_GUILD_ID}`:`?guild_id=${AUCTION_GUILD_ID}`;
  try{
    const d=await api('/api/auctions/requests'+qs);
    reqIsManager=d.is_manager||false;
    const items=d.requests||[];
    if(!items.length){list.innerHTML='';empty.style.display='';return;}
    empty.style.display='none';
    list.innerHTML=items.map(r=>{
      const _sCls={'PENDING':'auc-req-status--pending','APPROVED':'auc-req-status--approved','DENIED':'auc-req-status--denied','APPROVING':'auc-req-status--approving'};
      const _sLbl={'PENDING':'En attente','APPROVED':'Approuvée','DENIED':'Refusée','APPROVING':'Approbation...'};
      const statusCls=_sCls[r.status]||'';
      const statusLabel=_sLbl[r.status]||r.status;
      const imgHtml=r.has_image?`<img class="auc-req-card__img" src="/api/auctions/requests/${r.id}/image" alt="Image" loading="lazy">`:'';
      const buyNowHtml=r.buy_now_price?`<div class="auc-req-card__detail"><span>Achat immédiat</span><strong>${fmtPrice(r.buy_now_price,r.currency)}</strong></div>`:'';
      const denyHtml=r.deny_reason?`<div class="auc-req-card__deny"><strong>Motif :</strong> ${esc(r.deny_reason)}</div>`:'';
      const reviewerHtml=r.reviewed_by?`<div class="auc-req-card__reviewer">Par ${esc(r.reviewed_by)}</div>`:'';
      let actionsHtml='';
      if(r.status==='PENDING'){
        if(reqIsManager)actionsHtml+=`<button class="auc-btn auc-btn--approve" data-req='${JSON.stringify({id:r.id,title:r.title,price:r.starting_price,dur:r.duration_hours,bn:r.buy_now_price||0,currency:r.currency||'$'}).replace(/'/g,"&#39;")}'>Accepter</button>`;
        if(reqIsManager)actionsHtml+=`<button class="auc-btn auc-btn--deny" onclick="window._denyReq(${r.id})">Refuser</button>`;
        if(session&&String(session.user_id)===String(r.user_id))actionsHtml+=`<button class="auc-btn auc-btn--cancel" onclick="window._delReq(${r.id})">Annuler</button>`;
      }
      const currBadge=r.currency&&r.currency!=='$'?`<span class="auc-req-card__currency-badge" style="background:rgba(167,139,250,.15);color:#a78bfa;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;margin-left:6px">${esc(r.currency)}</span>`:'';
      return`<div class="auc-req-card">
        ${imgHtml}
        <div class="auc-req-card__body">
          <div class="auc-req-card__header">
            <h4>${esc(r.title)}${currBadge}</h4>
            <span class="auc-req-status ${statusCls}">${statusLabel}</span>
          </div>
          <div class="auc-req-card__meta">Par ${userLink(r.username,r.user_id)} &mdash; ${r.created_at?new Date(r.created_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):''}</div>
          <div class="auc-req-card__details">
            <div class="auc-req-card__detail"><span>Prix de départ</span><strong>${fmtPrice(r.starting_price,r.currency)}</strong></div>
            <div class="auc-req-card__detail"><span>Durée</span><strong>${r.duration_hours}h</strong></div>
            ${buyNowHtml}
          </div>
          ${denyHtml}${reviewerHtml}
          ${actionsHtml?`<div class="auc-req-card__actions">${actionsHtml}</div>`:''}
        </div>
      </div>`;
    }).join('');
    _lastRequestsJSON=JSON.stringify(items);
  }catch(e){console.error('loadRequests',e)}
}
async function submitRequest(e){
  e.preventDefault();
  const errEl=$('#req-error');errEl.style.display='none';
  const title=$('#req-title').value.trim();
  const price=parseInt($('#req-price').value)||0;
  const dur=parseInt($('#req-duration').value)||0;
  const buyNow=$('#req-buynow').value.trim();
  const fileInput=$('#req-image');
  if(!title||price<=0||dur<1){errEl.textContent='Remplissez tous les champs obligatoires.';errEl.style.display='';return;}
  if(dur>24){errEl.textContent='La durée ne peut pas dépasser 24 heures.';errEl.style.display='';return;}

  const fd=new FormData();
  const currency=($('#req-currency')||{}).value||'$';
  fd.append('title',title);
  fd.append('starting_price',String(price));
  fd.append('duration_hours',String(dur));
  fd.append('currency',currency);
  if(buyNow)fd.append('buy_now_price',buyNow);
  // Use first guild_id from loaded auctions or default
  const gid=allAuctions.length?allAuctions[0].guild_id:'1468577981868937258';
  fd.append('guild_id',String(gid));
  if(fileInput.files.length)fd.append('image',fileInput.files[0]);

  try{
    const r=await fetch('/api/auctions/requests',{method:'POST',headers:{'X-CSRF-Token':csrf()},body:fd});
    const d=await r.json();
    if(!r.ok||d.success===false){errEl.textContent=d.error||'Erreur';errEl.style.display='';return;}
    toast('Demande soumise !','success','&#10003;');
    $('#req-form').reset();
    $('#req-image-preview').style.display='none';
    loadRequests();
  }catch(ex){errEl.textContent='Erreur réseau';errEl.style.display='';}
}
window._denyReq=async function(id){
  const reason=prompt('Motif du refus :');
  if(!reason)return;
  try{
    const r=await api('/api/auctions/requests/'+id+'/deny',{method:'POST',body:JSON.stringify({reason})});
    if(r.error){toast(r.error,'error');return;}
    toast('Demande refusée','info');
    loadRequests();
  }catch(ex){toast('Erreur','error');}
};
window._delReq=async function(id){
  if(!await confirmDialog('Annuler la demande','Annuler cette demande d\'enchère ?',{icon:'🗑️',okLabel:'Annuler'}))return;
  try{
    const r=await fetch('/api/auctions/requests/'+id,{method:'DELETE',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast('Demande annulée','info');
    loadRequests();
  }catch(ex){toast('Erreur','error');}
};
/* ═══════════════ APPROVE MODAL ═══════════════ */
async function openApproveModal(data){
  const overlay=$('#approve-overlay');
  overlay.style.display='flex';
  $('#approve-request-id').value=data.id;
  $('#approve-title').value=data.title;
  $('#approve-price').value=data.price;
  $('#approve-duration').value=data.dur;
  $('#approve-buynow').value=data.bn||'';
  // Show currency badge in approve modal
  const _appCur=data.currency||'$';
  let _acLabel=$('#approve-currency-label');
  if(!_acLabel){_acLabel=document.createElement('div');_acLabel.id='approve-currency-label';_acLabel.style.cssText='margin-bottom:10px;font-weight:700;font-size:14px';const _af=$('#approve-overlay .auc-approve-form');if(_af)_af.prepend(_acLabel);}
  _acLabel.innerHTML=_appCur!=='$'?`<span style="background:rgba(167,139,250,.18);color:#a78bfa;padding:3px 10px;border-radius:6px">Devise : ${esc(_appCur)}</span>`:'Devise : $';
  $('#approve-error').style.display='none';
  // Find guild_id from loaded auctions or requests
  const gid=allAuctions.length?allAuctions[0].guild_id:'1468577981868937258';
  $('#approve-guild-id').value=gid;
  // Load categories
  const sel=$('#approve-category');
  sel.innerHTML='<option value="">Chargement...</option>';
  try{
    const d=await api('/api/auctions/requests/categories?guild_id='+gid);
    const cats=d.categories||[];
    if(!cats.length){sel.innerHTML='<option value="">Aucune catégorie trouvée</option>';return;}
    sel.innerHTML=cats.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  }catch(ex){sel.innerHTML='<option value="">Erreur de chargement</option>';}
}
function closeApproveModal(){$('#approve-overlay').style.display='none';}
async function submitApproval(e){
  e.preventDefault();
  const errEl=$('#approve-error');errEl.style.display='none';
  const submitBtn=e.target.querySelector('button[type="submit"]');
  if(submitBtn&&submitBtn.disabled)return;
  if(submitBtn)submitBtn.disabled=true;
  const reqId=$('#approve-request-id').value;
  const catId=$('#approve-category').value;
  if(!catId){errEl.textContent='Sélectionnez une catégorie';errEl.style.display='';if(submitBtn)submitBtn.disabled=false;return;}
  const body={
    category_id:catId,
    title:$('#approve-title').value.trim(),
    starting_price:parseInt($('#approve-price').value)||0,
    duration_hours:parseInt($('#approve-duration').value)||0,
    buy_now_price:parseInt($('#approve-buynow').value)||null,
  };
  try{
    const r=await api('/api/auctions/requests/'+reqId+'/approve',{method:'POST',body:JSON.stringify(body)});
    if(r.error){errEl.textContent=r.error;errEl.style.display='';if(submitBtn)submitBtn.disabled=false;return;}
    toast('Enchère en cours de création...','success','&#10003;');
    closeApproveModal();
    loadRequests();
  }catch(ex){errEl.textContent='Erreur réseau';errEl.style.display='';if(submitBtn)submitBtn.disabled=false;}
}
function initApproveModal(){
  const form=$('#approve-form');if(form)form.addEventListener('submit',submitApproval);
  const closeBtn=$('#approve-close-btn');if(closeBtn)closeBtn.addEventListener('click',closeApproveModal);
  const overlay=$('#approve-overlay');if(overlay)overlay.addEventListener('click',e=>{if(e.target===e.currentTarget)closeApproveModal()});
  // Delegated click for approve buttons
  document.addEventListener('click',e=>{
    const btn=e.target.closest('.auc-btn--approve[data-req]');
    if(btn){try{openApproveModal(JSON.parse(btn.dataset.req))}catch(ex){}}
  });
}
function initRequestForm(){
  const form=$('#req-form');if(form)form.addEventListener('submit',submitRequest);
  const fileInput=$('#req-image');
  const preview=$('#req-image-preview');
  const thumb=$('#req-image-thumb');
  const removeBtn=$('#req-image-remove');
  if(fileInput)fileInput.addEventListener('change',()=>{
    if(fileInput.files.length){
      const url=URL.createObjectURL(fileInput.files[0]);
      thumb.src=url;preview.style.display='';
    }else{preview.style.display='none';}
  });
  if(removeBtn)removeBtn.addEventListener('click',()=>{
    fileInput.value='';preview.style.display='none';
  });
  const statusFilter=$('#req-status-filter');
  if(statusFilter)statusFilter.addEventListener('change',()=>{if(currentView==='requests')loadRequests()});
}

/* ═══════════════ MY BIDS VIEW ═══════════════ */
async function loadMyBids(){
  const grid=$('#mybids-grid');
  const empty=$('#empty-mybids');
  if(!session||!session.logged_in){empty.style.display='';grid.innerHTML='';return;}
  showSkeletons(grid,4);
  try{
    const d=await api('/api/auctions/my-bids');
    const items=d.auctions||[];
    if(!items.length){grid.innerHTML='';empty.style.display='';return;}
    empty.style.display='none';
    grid.innerHTML=items.map(a=>{
      const isLeading=String(a.current_bidder_id)===String(session.user_id);
      let html=renderCard(a);
      // Replace the status tag with Meneur/Dépassé for active auctions
      if(a.status==='ACTIVE'){
        if(isLeading){
          html=html.replace(
            `<span class="auc-card__tag auc-card__tag--ACTIVE">En cours</span>`,
            `<span class="auc-card__tag auc-card__mybid-tag--leading">Meneur</span>`
          );
        }else{
          html=html.replace(
            `<span class="auc-card__tag auc-card__tag--ACTIVE">En cours</span>`,
            `<span class="auc-card__tag auc-card__mybid-tag--outbid">Dépassé</span>`
          );
        }
      }
      return html;
    }).join('');
    grid.querySelectorAll('.auc-card').forEach(card=>{
      card.addEventListener('click',e=>{if(!e.target.closest('.auc-user-link'))openModal(card.dataset.id)});
    });
    grid.querySelectorAll('.auc-card__fav').forEach(star=>{
      star.addEventListener('click',e=>{e.stopPropagation();toggleFavorite(star.dataset.favId,star.dataset.guild)});
    });
  }catch(e){console.error('loadMyBids',e);grid.innerHTML='';empty.style.display='';}
}

/* ═══════════════ HAMBURGER (mobile) ═══════════════ */
function openSidebar(){
  $('#sidebar').classList.add('auc-sidebar--open');
  $('#sidebar-overlay').classList.add('auc-sidebar-overlay--open');
}
function closeSidebar(){
  $('#sidebar').classList.remove('auc-sidebar--open');
  $('#sidebar-overlay').classList.remove('auc-sidebar-overlay--open');
}

/* ═══════════════ QUICK BID ═══════════════ */
function initQuickBid(){
  $$('.auc-quickbid__btn').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const input=$('#bid-input');
      const cur=parseInt(input.min)||0;
      const pct=parseInt(btn.dataset.pct);
      const extra=Math.max(1,Math.floor(cur*pct/100));
      input.value=cur+extra;
    });
  });
}

/* ═══════════════ PRICE HISTORY ═══════════════ */
let priceChart=null, priceItemsCache=null, priceSearchTimer=null;

async function loadPrices(){
  // Reset view to search form (clear previous search results)
  const searchInput=$('#price-search');
  if(searchInput)searchInput.value='';
  const statsEl=$('#price-stats'),chartWrap=$('#price-chart-wrap'),tableWrap=$('#price-table-wrap'),popular=$('#price-popular');
  if(statsEl)statsEl.style.display='none';
  if(chartWrap)chartWrap.style.display='none';
  if(tableWrap)tableWrap.style.display='none';
  if(popular)popular.style.display='';
  if(priceChart){priceChart.destroy();priceChart=null;}
  // Load popular items on first visit
  if(!priceItemsCache){
    try{
      const d=await api('/api/auctions/items?min_sales=2');
      priceItemsCache=d.items||[];
    }catch(e){console.error('loadPrices items',e);priceItemsCache=[];}
  }
  renderPopularItems(priceItemsCache);
}

function renderPopularItems(items){
  const grid=$('#popular-items-grid');
  if(!grid)return;
  if(!items.length){grid.innerHTML='<p style="opacity:.5">Pas encore assez de ventes pour afficher les cours.</p>';return;}
  grid.innerHTML=items.slice(0,30).map(it=>{
    const trend=it.max_price-it.min_price;
    return`<div class="auc-prices-item" data-item="${esc(it.item)}">
      <div class="auc-prices-item__name">${esc(it.item)}</div>
      <div class="auc-prices-item__meta">
        <span>${it.sales} vente${it.sales>1?'s':''}</span>
        <span class="auc-prices-item__avg">${fmtPrice(it.avg_price)}</span>
      </div>
      <div class="auc-prices-item__range">
        <span class="auc-prices-item__min">${fmtPrice(it.min_price)}</span>
        <span class="auc-prices-item__arrow">→</span>
        <span class="auc-prices-item__max">${fmtPrice(it.max_price)}</span>
      </div>
      ${it.sample_titles?`<div class="auc-prices-item__samples">${it.sample_titles.map(t=>'<span>'+esc(t)+'</span>').join('')}</div>`:''}
    </div>`;
  }).join('');
  grid.querySelectorAll('.auc-prices-item').forEach(el=>{
    el.addEventListener('click',()=>{
      const q=el.dataset.item;
      const input=$('#price-search');
      if(input)input.value=q;
      loadPriceHistory(q);
    });
  });
}

async function loadPriceHistory(query){
  if(!query)return;
  const statsEl=$('#price-stats'),chartWrap=$('#price-chart-wrap'),tableWrap=$('#price-table-wrap'),popular=$('#price-popular');
  try{
    const d=await api('/api/auctions/price-history?q='+encodeURIComponent(query));
    if(!d.points||!d.points.length){
      if(statsEl)statsEl.style.display='none';
      if(chartWrap)chartWrap.style.display='none';
      if(tableWrap)tableWrap.style.display='none';
      if(popular)popular.style.display='';
      toast('Aucune vente trouvée pour cet item','warn');
      return;
    }
    // Hide popular, show chart
    if(popular)popular.style.display='none';
    if(statsEl)statsEl.style.display='';
    if(chartWrap)chartWrap.style.display='';
    if(tableWrap)tableWrap.style.display='';

    // Stats
    const s=d.stats;
    const setTxt=(id,v)=>{const el=$('#'+id);if(el)el.textContent=v;};
    setTxt('ps-count',s.count+' vente'+(s.count>1?'s':''));
    setTxt('ps-avg',fmtPrice(s.avg));
    setTxt('ps-min',fmtPrice(s.min));
    setTxt('ps-max',fmtPrice(s.max));
    const trendEl=$('#ps-trend');
    if(trendEl){
      const sign=s.trend>0?'+':'';
      trendEl.textContent=sign+fmtPrice(s.trend);
      trendEl.className='auc-prices-stat__value '+(s.trend>0?'auc-prices-stat--up':s.trend<0?'auc-prices-stat--down':'');
    }

    // Chart
    renderPriceChart(d.points,d.item);

    // Table
    renderPriceTable(d.points);

  }catch(e){console.error('loadPriceHistory',e);toast('Erreur chargement cours','error');}
}

function renderPriceChart(points,itemName){
  const ctx=$('#price-chart');
  if(!ctx)return;
  if(priceChart){priceChart.destroy();priceChart=null;}

  const labels=points.map(p=>{
    if(!p.date)return'?';
    // end_time is unix timestamp (seconds)
    const d=new Date((typeof p.date==='number'?p.date:parseFloat(p.date))*1000);
    return d.toLocaleDateString('fr-FR',{day:'2-digit',month:'short'});
  });
  const prices=points.map(p=>p.price);
  const avgPrice=prices.reduce((a,b)=>a+b,0)/prices.length;

  const tc=themeColors();
  priceChart=new Chart(ctx,{
    type:'line',
    data:{
      labels,
      datasets:[
        {
          label:'Prix unitaire ($)',
          data:prices,
          borderColor:tc.line,
          backgroundColor:tc.lineBg,
          fill:true,
          tension:.3,
          pointRadius:4,
          pointHoverRadius:7,
          pointBackgroundColor:tc.point,
          pointBorderColor:tc.pointBorder,
          pointBorderWidth:2,
        },
        {
          label:'Moyenne',
          data:prices.map(()=>Math.round(avgPrice)),
          borderColor:tc.avg,
          borderDash:[6,4],
          pointRadius:0,
          fill:false,
        },
      ],
    },
    options:{
      responsive:true,
      maintainAspectRatio:false,
      interaction:{mode:'index',intersect:false},
      plugins:{
        legend:{display:true,labels:{color:tc.legend,font:{family:'Outfit'}}},
        tooltip:{
          backgroundColor:tc.ttBg,
          titleColor:tc.ttTitle,
          bodyColor:tc.ttBody,
          borderColor:tc.ttBorder,
          borderWidth:1,
          callbacks:{
            label:function(ctx){
              if(ctx.datasetIndex===1)return null;
              const pt=points[ctx.dataIndex];
              let lbl='Prix: '+fmtPrice(ctx.raw);
              if(pt&&pt.quantity>1)lbl+=' (x'+pt.quantity+' = '+fmtPrice(pt.total_price)+')';
              return lbl;
            },
            afterLabel:function(ctx){
              if(ctx.datasetIndex!==0)return'';
              const pt=points[ctx.dataIndex];
              return pt?pt.title:'';
            }
          }
        },
      },
      scales:{
        x:{ticks:{color:tc.tick,font:{family:'Outfit',size:11}},grid:{color:tc.grid}},
        y:{ticks:{color:tc.tick,font:{family:'Outfit',size:11},callback:v=>fmtPrice(v)},grid:{color:tc.grid}},
      },
    },
  });
  priceChart._aucPoints=points;
  priceChart._aucName=itemName;
}

function renderPriceTable(points){
  const wrap=$('#price-table');
  if(!wrap)return;
  const sorted=[...points].reverse(); // Most recent first
  wrap.innerHTML=`<table>
    <thead><tr><th>Date</th><th>Item</th><th>Qty</th><th>Prix unitaire</th><th>Prix total</th><th>Enchères</th></tr></thead>
    <tbody>${sorted.slice(0,50).map(p=>{
      const d=p.date?new Date((typeof p.date==='number'?p.date:parseFloat(p.date))*1000).toLocaleDateString('fr-FR',{day:'2-digit',month:'short',year:'numeric'}):'?';
      return`<tr>
        <td>${d}</td>
        <td>${esc(p.title)}</td>
        <td>${p.quantity>1?p.quantity:'1'}</td>
        <td>${fmtPrice(p.price)}</td>
        <td>${fmtPrice(p.total_price)}</td>
        <td>${p.bids||0}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}

function initPriceSearch(){
  const input=$('#price-search'),sugg=$('#price-suggestions');
  if(!input)return;
  input.addEventListener('input',()=>{
    clearTimeout(priceSearchTimer);
    priceSearchTimer=setTimeout(()=>{
      const q=input.value.trim();
      if(q.length<2){if(sugg)sugg.style.display='none';return;}
      showPriceSuggestions(q);
    },300);
  });
  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'){
      e.preventDefault();
      if(sugg)sugg.style.display='none';
      loadPriceHistory(input.value.trim());
    }
  });
  // Close suggestions on outside click
  document.addEventListener('click',e=>{if(sugg&&!input.contains(e.target)&&!sugg.contains(e.target))sugg.style.display='none';});
}

async function showPriceSuggestions(q){
  const sugg=$('#price-suggestions');
  if(!sugg)return;
  // Filter from cached items
  if(!priceItemsCache){
    try{const d=await api('/api/auctions/items?min_sales=1');priceItemsCache=d.items||[];}
    catch(e){priceItemsCache=[];}
  }
  const ql=q.toLowerCase();
  const matches=priceItemsCache.filter(it=>it.item.includes(ql)||it.sample_titles?.some(t=>t.toLowerCase().includes(ql))).slice(0,8);
  if(!matches.length){sugg.style.display='none';return;}
  sugg.style.display='';
  sugg.innerHTML=matches.map(it=>`<div class="auc-prices-sugg" data-item="${esc(it.item)}">
    <span class="auc-prices-sugg__name">${esc(it.item)}</span>
    <span class="auc-prices-sugg__meta">${it.sales} vente${it.sales>1?'s':''} · moy. ${fmtPrice(it.avg_price)}</span>
  </div>`).join('');
  sugg.querySelectorAll('.auc-prices-sugg').forEach(el=>{
    el.addEventListener('click',()=>{
      const input=$('#price-search');
      if(input)input.value=el.dataset.item;
      sugg.style.display='none';
      loadPriceHistory(el.dataset.item);
    });
  });
}

/* ═══════════════ TICKETS ═══════════════ */
const TICKET_TYPE_LABELS={technical:'🔧 Technique',sale:'💰 Vente',giveaway:'🎉 Giveaway'};
const TICKET_TYPE_COLORS={technical:'#3b82f6',sale:'#f59e0b',giveaway:'#a855f7'};
let _currentTicketId=null;

async function loadTickets(){
  const list=$('#ticket-list'),empty=$('#empty-tickets'),detail=$('#ticket-detail'),view=$('#view-tickets');
  if(detail)detail.style.display='none';
  if(view){view.querySelectorAll('.auc-tkt-form,.auc-tkt-filters,.auc-req-list,.auc-empty').forEach(el=>el.style.display='');}
  const status=($('#ticket-status-filter')||{}).value||'';
  const type=($('#ticket-type-filter')||{}).value||'';
  try{
    const gid=allAuctions.length?allAuctions[0].guild_id:'1468577981868937258';
    let url='/api/auctions/tickets?limit=50&guild_id='+gid;
    if(status)url+='&status='+status;
    if(type)url+='&type='+type;
    const d=await api(url);
    const tickets=d.tickets||[];
    if(!tickets.length){if(list)list.innerHTML='';if(empty)empty.style.display='';return;}
    if(empty)empty.style.display='none';
    if(list)list.innerHTML=tickets.map(t=>{
      const color=TICKET_TYPE_COLORS[t.ticket_type]||'#888';
      const label=TICKET_TYPE_LABELS[t.ticket_type]||t.ticket_type;
      const date=t.created_at?new Date(t.created_at).toLocaleDateString('fr-FR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
      const statusBadge=t.status==='open'
        ?'<span class="auc-ticket-badge auc-ticket-badge--open">Ouvert</span>'
        :'<span class="auc-ticket-badge auc-ticket-badge--closed">Fermé</span>';
      return`<div class="auc-req-card auc-ticket-card" data-ticket="${esc(t.ticket_id)}">
        <div class="auc-req-card__header">
          <span class="auc-ticket-type" style="background:${color}">${label}</span>
          ${statusBadge}
          <span class="auc-ticket-id">${esc(t.ticket_id)}</span>
        </div>
        <div class="auc-req-card__title">${esc(t.subject)}</div>
        <div class="auc-req-card__meta">
          <span>par <b>${esc(t.author_name)}</b></span>
          <span>${date}</span>
        </div>
      </div>`;
    }).join('');
    list.querySelectorAll('.auc-ticket-card').forEach(el=>{
      el.addEventListener('click',()=>openTicketDetail(el.dataset.ticket));
    });
  }catch(e){console.error('loadTickets',e);toast('Erreur chargement tickets','error');}
}

async function openTicketDetail(ticketId){
  _currentTicketId=ticketId;
  const detail=$('#ticket-detail'),view=$('#view-tickets');
  // Hide list, show detail
  if(view){view.querySelectorAll('.auc-tkt-form,.auc-tkt-filters,.auc-req-list,.auc-empty,.auc-view__title').forEach(el=>el.style.display='none');}
  if(detail)detail.style.display='';
  // Load ticket info
  let ticketData=null;
  try{
    const d=await api('/api/auctions/tickets/'+ticketId);
    const t=d.ticket;
    ticketData=t;
    const info=$('#ticket-detail-info');
    const color=TICKET_TYPE_COLORS[t.ticket_type]||'#888';
    const label=TICKET_TYPE_LABELS[t.ticket_type]||t.ticket_type;
    const date=t.created_at?new Date(t.created_at).toLocaleDateString('fr-FR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
    if(info)info.innerHTML=`<span class="auc-ticket-type" style="background:${color}">${label}</span> <b>${esc(t.subject)}</b> <span style="opacity:.5">${esc(t.ticket_id)} · ${date}</span>`;
    const closeBtn=$('#ticket-close-btn');
    if(closeBtn)closeBtn.style.display=t.status==='open'?'':'none';
  }catch(e){console.error('openTicketDetail info',e);}
  // Load messages (with the ticket's initial description pinned first)
  await loadTicketMessages(ticketId,ticketData);
}

async function loadTicketMessages(ticketId,ticketData){
  const wrap=$('#ticket-messages');
  if(!wrap)return;
  try{
    const d=await api('/api/auctions/tickets/'+ticketId+'/messages');
    const msgs=d.messages||[];
    // Render the ticket's original problem description as a pinned opening card
    let openingHtml='';
    if(ticketData&&(ticketData.description||ticketData.subject)){
      const openDate=ticketData.created_at?new Date(ticketData.created_at).toLocaleString('fr-FR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
      const openAuthor=esc(ticketData.author_name||'Demandeur');
      const openUid=esc(String(ticketData.author_id||''));
      const avatarSeed=(parseInt(ticketData.author_id)||0)%5;
      const openAvatar=`https://cdn.discordapp.com/embed/avatars/${avatarSeed}.png`;
      const openDesc=ticketData.description
        ?esc(ticketData.description).replace(/\n/g,'<br>')
        :`<em style="opacity:.6">Aucune description fournie</em>`;
      openingHtml=`<div class="auc-chat-msg auc-chat-msg--opening">
        <img class="auc-chat-msg__avatar" data-uid="${openUid}" src="${openAvatar}" alt="">
        <div class="auc-chat-msg__body">
          <div class="auc-chat-msg__header">
            <span class="auc-chat-msg__name auc-chat-msg__name--ctx" data-uid="${openUid}" data-uname="${openAuthor}">${openAuthor}</span>
            <span class="auc-chat-msg__pin">&#9733; Problème initial</span>
            <span class="auc-chat-msg__time">${openDate}</span>
          </div>
          ${ticketData.subject?`<div class="auc-chat-msg__subject">${esc(ticketData.subject)}</div>`:''}
          <div class="auc-chat-msg__text">${openDesc}</div>
        </div>
      </div>`;
    }
    const msgsHtml=msgs.map(m=>{
      const avatar=m.avatar_hash
        ?`https://cdn.discordapp.com/avatars/${m.user_id}/${m.avatar_hash}.png?size=64`
        :`https://cdn.discordapp.com/embed/avatars/${(parseInt(m.user_id)||0)%5}.png`;
      const time=m.created_at?new Date(m.created_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'';
      const srcClass=m.source==='discord'?'auc-chat-msg__source--discord':'auc-chat-msg__source--web';
      const srcLabel=m.source==='discord'?'Discord':'Web';
      let body=esc(m.content||'');
      if(m.image_filename)body+=`<img class="auc-chat-msg__img" src="/api/auctions/chat/image/${esc(m.image_filename)}" alt="image" loading="lazy">`;
      return`<div class="auc-chat-msg">
        <img class="auc-chat-msg__avatar" data-uid="${esc(String(m.user_id||''))}" src="${avatar}" alt="">
        <div class="auc-chat-msg__body">
          <div class="auc-chat-msg__header"><span class="auc-chat-msg__name auc-chat-msg__name--ctx" data-uid="${esc(String(m.user_id||''))}" data-uname="${esc(m.username||'Inconnu')}">${esc(m.username)}</span><span class="auc-chat-msg__source ${srcClass}">${srcLabel}</span><span class="auc-chat-msg__time">${time}</span></div>
          <div class="auc-chat-msg__text">${body}</div>
        </div>
      </div>`;
    }).join('');
    wrap.innerHTML=openingHtml+msgsHtml||'<div class="auc-chat__empty">Aucun message pour le moment</div>';
    wrap.scrollTop=wrap.scrollHeight;
  }catch(e){console.error('loadTicketMessages',e);}
}

let _ticketPendingImage=null;

function setTicketImage(file){
  if(file.size>5*1024*1024){
    toast('Image trop volumineuse (max 5 Mo)','error','⚠️');
    return;
  }
  _ticketPendingImage=file;
  const preview=$('#ticket-image-preview');
  const thumb=$('#ticket-image-thumb');
  if(preview&&thumb){
    thumb.src=URL.createObjectURL(file);
    preview.style.display='flex';
  }
}

function clearTicketImage(){
  _ticketPendingImage=null;
  const preview=$('#ticket-image-preview');
  if(preview)preview.style.display='none';
  const thumb=$('#ticket-image-thumb');
  if(thumb)thumb.src='';
}

function initTickets(){
  // Form submit
  const form=$('#ticket-form');
  if(form)form.addEventListener('submit',async e=>{
    e.preventDefault();
    const errEl=$('#ticket-error');
    const type=($('#ticket-type')||{}).value;
    const subject=($('#ticket-subject')||{}).value?.trim();
    const desc=($('#ticket-description')||{}).value?.trim();
    const auctionId=($('#ticket-auction-id')||{}).value?.trim();
    if(!type||!subject){if(errEl){errEl.textContent='Type et sujet requis';errEl.style.display='';}return;}
    try{
      if(errEl)errEl.style.display='none';
      const gid=allAuctions.length?allAuctions[0].guild_id:'1468577981868937258';
      await api('/api/auctions/tickets',{method:'POST',body:JSON.stringify({type,subject,description:desc||null,auction_id:auctionId||null,guild_id:gid})});
      toast('Ticket créé !','success');
      form.reset();
      loadTickets();
    }catch(e){
      if(errEl){errEl.textContent='Erreur: '+e.message;errEl.style.display='';}
    }
  });
  // Filters
  const sf=$('#ticket-status-filter'),tf=$('#ticket-type-filter');
  if(sf)sf.addEventListener('change',()=>{if(currentView==='tickets')loadTickets();});
  if(tf)tf.addEventListener('change',()=>{if(currentView==='tickets')loadTickets();});
  // Back button
  const back=$('#ticket-back');
  if(back)back.addEventListener('click',()=>{_currentTicketId=null;loadTickets();});
  // Close button
  const closeBtn=$('#ticket-close-btn');
  if(closeBtn)closeBtn.addEventListener('click',async()=>{
    if(!_currentTicketId)return;
    if(!await confirmDialog('Fermer le ticket','Fermer ce ticket ? Une transcription sera générée.',{icon:'📋',okLabel:'Fermer le ticket'}))return;
    try{
      await api('/api/auctions/tickets/'+_currentTicketId+'/close',{method:'POST'});
      toast('Ticket fermé','success');
      closeBtn.style.display='none';
      // Show transcript link
      const wrap=$('#ticket-messages');
      if(wrap)wrap.innerHTML+=`<div class="auc-chat__msg" style="text-align:center;padding:1rem"><a href="/api/auctions/tickets/${esc(_currentTicketId)}/transcript" target="_blank" class="auc-btn auc-btn--bid">📄 Voir la transcription</a></div>`;
    }catch(e){toast('Erreur fermeture: '+e.message,'error');}
  });
  // Chat form
  const chatForm=$('#ticket-chat-form');
  if(chatForm)chatForm.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!_currentTicketId)return;
    const input=$('#ticket-chat-input');
    const content=(input?.value||'').trim();
    const hasImage=!!_ticketPendingImage;
    if(!content&&!hasImage)return;
    if(input)input.value='';
    try{
      if(hasImage){
        const fd=new FormData();
        if(content)fd.append('content',content);
        fd.append('image',_ticketPendingImage,_ticketPendingImage.name||'image.png');
        clearTicketImage();
        const r=await fetch('/api/auctions/tickets/'+encodeURIComponent(_currentTicketId)+'/messages',{
          method:'POST',
          headers:{'X-CSRF-Token':csrf()},
          body:fd
        });
        if(!r.ok){
          const err=await r.json().catch(()=>({}));
          toast(err.error||'Erreur d\'envoi','error','⚠️');
        }
      }else{
        await api('/api/auctions/tickets/'+_currentTicketId+'/messages',{method:'POST',body:JSON.stringify({content})});
      }
      // loadTicketMessages handled by WebSocket ticket_message event
    }catch(e){toast('Erreur envoi: '+e.message,'error');}
  });

  // Ctrl+V image paste on ticket chat input
  const ticketInput=$('#ticket-chat-input');
  if(ticketInput){
    ticketInput.addEventListener('paste',e=>{
      const items=e.clipboardData&&e.clipboardData.items;
      if(!items)return;
      for(let i=0;i<items.length;i++){
        if(items[i].type.startsWith('image/')){
          e.preventDefault();
          const file=items[i].getAsFile();
          if(file)setTicketImage(file);
          return;
        }
      }
    });
  }

  // Image remove button
  const ticketRemoveBtn=$('#ticket-image-remove');
  if(ticketRemoveBtn){
    ticketRemoveBtn.addEventListener('click',()=>clearTicketImage());
  }
}

/* ═══════════════ CHAT ═══════════════ */
let _chatMsgCount=0, _chatLoaded=false, _chatPendingImage=null, _chatOldestId=null, _chatHasMore=false;

function initChatTabs(){
  $$('.auc-modal__tab').forEach(tab=>{
    tab.addEventListener('click',()=>{
      $$('.auc-modal__tab').forEach(t=>t.classList.remove('auc-modal__tab--active'));
      tab.classList.add('auc-modal__tab--active');
      $$('.auc-modal__tab-content').forEach(c=>c.classList.remove('auc-modal__tab-content--active'));
      const target=$('#tab-'+tab.dataset.tab);
      if(target)target.classList.add('auc-modal__tab-content--active');
      // Lazy load chat
      if(tab.dataset.tab==='chat'&&modalId&&!_chatLoaded){
        loadChat(modalId);
      }
      // Scroll to bottom on switch to chat
      if(tab.dataset.tab==='chat'){
        const msgs=$('#chat-messages');
        if(msgs)msgs.scrollTop=msgs.scrollHeight;
      }
    });
  });
}

const CHAT_PAGE_SIZE=50;
async function loadChat(auctionId){
  _chatLoaded=true;
  _chatMsgCount=0;
  _chatOldestId=null;
  _chatHasMore=false;
  const container=$('#chat-messages');
  if(!container)return;
  container.innerHTML='<div class="auc-chat__empty">Chargement...</div>';
  try{
    const d=await api('/api/auctions/'+encodeURIComponent(auctionId)+'/chat?limit='+CHAT_PAGE_SIZE);
    const msgs=d.messages||[];
    _chatMsgCount=msgs.length;
    _chatHasMore=msgs.length>=CHAT_PAGE_SIZE;
    if(msgs.length)_chatOldestId=msgs[0].id||msgs[0].message_id||null;
    const badge=$('#m-chat-count');if(badge)badge.textContent=_chatMsgCount;
    if(!msgs.length){
      container.innerHTML='<div class="auc-chat__empty">Aucun message pour le moment</div>';
      return;
    }
    container.innerHTML='';
    _renderChatLoadMore(container,auctionId);
    msgs.forEach(m=>appendChatMessage(m,false));
    container.scrollTop=container.scrollHeight;
  }catch(e){
    console.error('loadChat',e);
    container.innerHTML='<div class="auc-chat__empty">Erreur de chargement</div>';
  }
}
function _renderChatLoadMore(container,auctionId){
  const existing=container.querySelector('.auc-chat__load-more');
  if(existing)existing.remove();
  if(!_chatHasMore)return;
  const div=document.createElement('div');
  div.className='auc-chat__load-more';
  div.innerHTML='<button class="auc-chat__load-more-btn">Charger les messages précédents</button>';
  div.querySelector('button').addEventListener('click',()=>_loadOlderChat(auctionId));
  container.prepend(div);
}
async function _loadOlderChat(auctionId){
  const container=$('#chat-messages');
  if(!container||!_chatOldestId)return;
  const btn=container.querySelector('.auc-chat__load-more-btn');
  if(btn){btn.textContent='Chargement...';btn.disabled=true;}
  try{
    const d=await api('/api/auctions/'+encodeURIComponent(auctionId)+'/chat?limit='+CHAT_PAGE_SIZE+'&before='+_chatOldestId);
    const msgs=d.messages||[];
    _chatHasMore=msgs.length>=CHAT_PAGE_SIZE;
    if(msgs.length)_chatOldestId=msgs[0].id||msgs[0].message_id||null;
    _chatMsgCount+=msgs.length;
    const badge=$('#m-chat-count');if(badge)badge.textContent=_chatMsgCount;
    // Remove old load-more button
    const oldBtn=container.querySelector('.auc-chat__load-more');
    if(oldBtn)oldBtn.remove();
    // Preserve scroll position
    const prevHeight=container.scrollHeight;
    const frag=document.createDocumentFragment();
    msgs.forEach(m=>{
      const el=_createChatMsgEl(m);
      frag.appendChild(el);
    });
    const firstChild=container.firstChild;
    container.insertBefore(frag,firstChild);
    _renderChatLoadMore(container,auctionId);
    container.scrollTop=container.scrollHeight-prevHeight;
  }catch(e){
    console.error('loadOlderChat',e);
    if(btn){btn.textContent='Erreur — réessayer';btn.disabled=false;}
  }
}

function _createChatMsgEl(m){
  const uid=String(m.user_id||'');
  const avExt=m.avatar_hash&&m.avatar_hash.startsWith('a_')?'gif':'webp';
  // Validate avatar_hash format (alphanumeric + underscore only) to prevent XSS via img src
  const safeHash=m.avatar_hash&&/^[a-zA-Z0-9_]+$/.test(m.avatar_hash)?m.avatar_hash:'';
  const avUrl=safeHash?`https://cdn.discordapp.com/avatars/${encodeURIComponent(uid)}/${safeHash}.${avExt}?size=64`:'';
  const srcClass=m.source==='discord'?'auc-chat-msg__source--discord':'auc-chat-msg__source--web';
  const srcLabel=m.source==='discord'?'Discord':'Web';
  const ts=m.created_at?new Date(m.created_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'';
  let imgHtml='';
  if(m.image_filename){
    imgHtml=`<img class="auc-chat-msg__img" src="/api/auctions/chat/image/${encodeURIComponent(m.image_filename)}" alt="Image" loading="lazy" onclick="window.open(this.src,'_blank')">`;
  }
  const div=document.createElement('div');
  div.className='auc-chat-msg';
  div.innerHTML=`
    ${avUrl?`<img class="auc-chat-msg__avatar" data-uid="${esc(uid)}" src="${avUrl}" alt="">`:`<div class="auc-chat-msg__avatar-ph" data-uid="${esc(uid)}">${esc((m.username||'?')[0])}</div>`}
    <div class="auc-chat-msg__body">
      <div class="auc-chat-msg__header">
        <span class="auc-chat-msg__name auc-chat-msg__name--ctx" data-uid="${esc(uid)}" data-uname="${esc(m.username||'Inconnu')}">${esc(m.username||'Inconnu')}</span>
        <span class="auc-chat-msg__source ${srcClass}">${srcLabel}</span>
        <span class="auc-chat-msg__time">${ts}</span>
      </div>
      ${m.content?`<div class="auc-chat-msg__text">${esc(m.content)}</div>`:''}
      ${imgHtml}
    </div>`;
  return div;
}
function appendChatMessage(m, scroll=true){
  const container=$('#chat-messages');
  if(!container)return;
  const empty=container.querySelector('.auc-chat__empty');
  if(empty)empty.remove();
  const div=_createChatMsgEl(m);
  container.appendChild(div);

  if(scroll){
    container.scrollTop=container.scrollHeight;
  }
}

function initChatInput(){
  const input=$('#chat-input');
  const sendBtn=$('#chat-send-btn');
  if(!input||!sendBtn)return;

  // Auto-resize textarea
  input.addEventListener('input',()=>{
    input.style.height='auto';
    input.style.height=Math.min(input.scrollHeight,100)+'px';
  });

  // Send on Enter (Shift+Enter for newline)
  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.shiftKey){
      e.preventDefault();
      sendChatMessage();
    }
  });

  sendBtn.addEventListener('click',()=>sendChatMessage());

  // Ctrl+V image paste
  input.addEventListener('paste',e=>{
    const items=e.clipboardData&&e.clipboardData.items;
    if(!items)return;
    for(let i=0;i<items.length;i++){
      if(items[i].type.startsWith('image/')){
        e.preventDefault();
        const file=items[i].getAsFile();
        if(file)setChatImage(file);
        return;
      }
    }
  });

  // Image remove button
  const removeBtn=$('#chat-image-remove');
  if(removeBtn){
    removeBtn.addEventListener('click',()=>clearChatImage());
  }
}

function setChatImage(file){
  if(file.size>5*1024*1024){
    toast('Image trop volumineuse (max 5 Mo)','error','⚠️');
    return;
  }
  _chatPendingImage=file;
  const preview=$('#chat-image-preview');
  const thumb=$('#chat-image-thumb');
  if(preview&&thumb){
    thumb.src=URL.createObjectURL(file);
    preview.style.display='flex';
  }
}

function clearChatImage(){
  _chatPendingImage=null;
  const preview=$('#chat-image-preview');
  if(preview)preview.style.display='none';
  const thumb=$('#chat-image-thumb');
  if(thumb)thumb.src='';
}

async function sendChatMessage(){
  if(!session||!session.logged_in||!modalId)return;
  const input=$('#chat-input');
  const content=(input?input.value:'').trim();
  const hasImage=!!_chatPendingImage;

  if(!content&&!hasImage)return;

  // Clear input immediately (optimistic)
  if(input){input.value='';input.style.height='auto';}

  if(hasImage){
    // Use multipart form for image upload
    const fd=new FormData();
    if(content)fd.append('content',content);
    fd.append('image',_chatPendingImage,_chatPendingImage.name||'image.png');
    clearChatImage();

    try{
      const r=await fetch(`/api/auctions/${encodeURIComponent(modalId)}/chat`,{
        method:'POST',
        headers:{'X-CSRF-Token':csrf()},
        body:fd
      });
      if(!r.ok){
        const err=await r.json().catch(()=>({}));
        toast(err.error||'Erreur d\'envoi','error','⚠️');
      }
    }catch(e){
      console.error('sendChat image',e);
      toast('Erreur d\'envoi','error','⚠️');
    }
  }else{
    // Use WebSocket for text-only (faster)
    if(ws&&ws.readyState===1){
      ws.send(JSON.stringify({type:'send_chat',auction_id:modalId,content:content}));
    }else{
      // Fallback to HTTP
      try{
        await api(`/api/auctions/${encodeURIComponent(modalId)}/chat`,{
          method:'POST',body:JSON.stringify({content:content})
        });
      }catch(e){
        console.error('sendChat text',e);
        toast('Erreur d\'envoi','error','⚠️');
      }
    }
  }
}

function resetChat(){
  _chatLoaded=false;
  _chatMsgCount=0;
  _chatPendingImage=null;
  _chatOldestId=null;
  _chatHasMore=false;
  const container=$('#chat-messages');
  if(container)container.innerHTML='<div class="auc-chat__empty">Aucun message pour le moment</div>';
  const badge=$('#m-chat-count');if(badge)badge.textContent='0';
  const preview=$('#chat-image-preview');if(preview)preview.style.display='none';
  const input=$('#chat-input');if(input){input.value='';input.style.height='auto';}
  // Reset tabs to history
  $$('.auc-modal__tab').forEach(t=>t.classList.toggle('auc-modal__tab--active',t.dataset.tab==='history'));
  $$('.auc-modal__tab-content').forEach(c=>c.classList.toggle('auc-modal__tab-content--active',c.id==='tab-history'));
  // Show/hide chat input based on login
  const loginPrompt=$('#chat-login-prompt');
  const inputArea=$('#chat-input-area');
  if(session&&session.logged_in){
    if(loginPrompt)loginPrompt.style.display='none';
    if(inputArea)inputArea.style.display='';
  }else{
    if(loginPrompt)loginPrompt.style.display='';
    if(inputArea)inputArea.style.display='none';
  }
}

/* ═══════════════ CHAT CONTEXT MENU ═══════════════ */
let _ctxMenu=null;

function initChatContextMenu(){
  // Create context menu element once
  _ctxMenu=document.createElement('div');
  _ctxMenu.className='auc-ctx-menu';
  _ctxMenu.id='chat-ctx-menu';
  _ctxMenu.style.display='none';
  document.body.appendChild(_ctxMenu);

  // Left-click on chat username → go to profile
  document.addEventListener('click',e=>{
    const nameEl=e.target.closest('.auc-chat-msg__name--ctx');
    if(!nameEl)return;
    const uid=nameEl.dataset.uid;
    if(!uid)return;
    e.preventDefault();
    e.stopPropagation();
    goToProfile(uid);
  });

  // Left-click on chat avatar → go to profile
  document.addEventListener('click',e=>{
    const avatarEl=e.target.closest('.auc-chat-msg__avatar[data-uid], .auc-chat-msg__avatar-ph[data-uid]');
    if(!avatarEl)return;
    const uid=avatarEl.dataset.uid;
    if(!uid)return;
    e.preventDefault();
    e.stopPropagation();
    goToProfile(uid);
  });

  // Right-click on chat username → context menu
  document.addEventListener('contextmenu',e=>{
    const nameEl=e.target.closest('.auc-chat-msg__name--ctx');
    if(!nameEl)return;
    e.preventDefault();
    const uid=nameEl.dataset.uid;
    const uname=nameEl.dataset.uname;
    if(!uid)return;
    showChatContextMenu(e.clientX,e.clientY,uid,uname);
  });

  // Close on click outside
  document.addEventListener('click',e=>{
    if(_ctxMenu&&!_ctxMenu.contains(e.target))_ctxMenu.style.display='none';
  });
  document.addEventListener('contextmenu',e=>{
    if(!e.target.closest('.auc-chat-msg__name--ctx'))_ctxMenu.style.display='none';
  });
}

function showChatContextMenu(x,y,uid,uname){
  if(!_ctxMenu)return;
  const isAdmin=session&&(session.is_manager||session.is_owner);

  let html=`<div class="auc-ctx-menu__header">${esc(uname)}</div>`;
  html+=`<button class="auc-ctx-menu__item" data-action="profile" data-uid="${esc(uid)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> Consulter le profil</button>`;
  html+=`<button class="auc-ctx-menu__item" data-action="ping" data-uid="${esc(uid)}" data-uname="${esc(uname)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 17H2a3 3 0 0 0 3-3V9a7 7 0 0 1 14 0v5a3 3 0 0 0 3 3zm-8.27 4a2 2 0 0 1-3.46 0"/></svg> Mentionner</button>`;
  if(isAdmin){
    html+=`<div class="auc-ctx-menu__sep"></div>`;
    html+=`<button class="auc-ctx-menu__item auc-ctx-menu__item--warn" data-action="warn" data-uid="${esc(uid)}" data-uname="${esc(uname)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> Warn (7j)</button>`;
    html+=`<button class="auc-ctx-menu__item auc-ctx-menu__item--unwarn" data-action="unwarn" data-uid="${esc(uid)}" data-uname="${esc(uname)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="m9 12 2 2 4-4"/></svg> Retirer warn</button>`;
    html+=`<button class="auc-ctx-menu__item auc-ctx-menu__item--ban" data-action="ban" data-uid="${esc(uid)}" data-uname="${esc(uname)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg> Ban Discord</button>`;
  }
  _ctxMenu.innerHTML=html;

  // Position menu, keep within viewport
  _ctxMenu.style.display='block';
  const mw=_ctxMenu.offsetWidth, mh=_ctxMenu.offsetHeight;
  const vw=window.innerWidth, vh=window.innerHeight;
  _ctxMenu.style.left=Math.min(x,vw-mw-8)+'px';
  _ctxMenu.style.top=Math.min(y,vh-mh-8)+'px';

  // Bind actions
  _ctxMenu.querySelectorAll('.auc-ctx-menu__item').forEach(btn=>{
    btn.addEventListener('click',()=>{
      _ctxMenu.style.display='none';
      const action=btn.dataset.action;
      const tUid=btn.dataset.uid;
      const tName=btn.dataset.uname;
      if(action==='profile')goToProfile(tUid);
      else if(action==='ping')chatPingUser(tUid,tName);
      else if(action==='warn')chatWarnUser(tUid,tName,7);
      else if(action==='unwarn')chatUnwarnUser(tUid,tName);
      else if(action==='ban')chatBanUser(tUid,tName);
    });
  });
}

function chatPingUser(uid,uname){
  if(!session||!session.logged_in||!modalId)return;
  // Send a mention via chat — relayed to Discord as <@uid>
  const content=`<@${uid}>`;
  if(ws&&ws.readyState===1){
    ws.send(JSON.stringify({type:'send_chat',auction_id:modalId,content:content}));
  }else{
    api(`/api/auctions/${encodeURIComponent(modalId)}/chat`,{
      method:'POST',body:JSON.stringify({content:content})
    }).catch(e=>console.error('ping',e));
  }
  toast(`Mention envoyée à ${esc(uname)}`,'ok','🔔');
}

async function chatWarnUser(uid,uname,days){
  if(!session||!session.is_manager)return;
  const reason=prompt(`Raison du warn pour ${uname} (${days}j) :`);
  if(reason===null)return; // cancelled
  try{
    const res=await fetch('/api/auctions/warn',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:uid,days:days,reason:reason||'Warn via panel enchères'})
    });
    const data=await res.json();
    if(!res.ok){toast(data.error||'Erreur','error','❌');return;}
    toast(`${esc(uname)} warn ${days}j — ${esc(reason||'sans raison')}`,'ok','⚠️');
  }catch(e){console.error('warn',e);toast('Erreur réseau','error','❌');}
}

async function chatBanUser(uid,uname){
  if(!session||!session.is_manager)return;
  const reason=prompt(`Raison du ban Discord pour ${uname} :`);
  if(reason===null)return;
  if(!await confirmDialog('Bannir du serveur',`BANNIR ${uname} du serveur Discord ?\nCette action est irréversible.`,{icon:'🔨',okLabel:'Bannir'}))return;
  try{
    const res=await fetch('/api/auctions/ban',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:uid,reason:reason||'Ban via panel enchères'})
    });
    const data=await res.json();
    if(!res.ok){toast(data.error||'Erreur','error','❌');return;}
    toast(`${esc(uname)} banni du serveur`,'ok','🔨');
  }catch(e){console.error('ban',e);toast('Erreur réseau','error','❌');}
}

async function chatUnwarnUser(uid,uname){
  if(!session||!session.is_manager)return;
  if(!await confirmDialog('Retirer le warn',`Retirer le warn de ${uname} ?`,{icon:'✅',okLabel:'Retirer',danger:false}))return;
  try{
    const res=await fetch('/api/auctions/unwarn',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:uid})
    });
    const data=await res.json();
    if(!res.ok){toast(data.error||'Erreur','error','❌');return;}
    toast(data.message||`Warn retiré pour ${uname}`,'ok','✅');
  }catch(e){console.error('unwarn',e);toast('Erreur réseau','error','❌');}
}

/* ═══════════════ ADMIN PANEL ═══════════════ */
let _adminLoaded=false;
async function loadAdmin(){
  if(!session||!session.is_manager)return;
  // Tab switching
  if(!_adminLoaded){
    _adminLoaded=true;
    $$('.auc-admin-tab').forEach(tab=>tab.addEventListener('click',()=>{
      $$('.auc-admin-tab').forEach(t=>t.classList.remove('auc-admin-tab--active'));
      tab.classList.add('auc-admin-tab--active');
      const target=tab.dataset.adminTab;
      ['warnings','config','taxes','paladium','pricing','dedup','forensics','ratings','lookup','rules','guide'].forEach(k=>{
        const el=$(`#admin-${k}`);if(el)el.style.display=k===target?'':'none';
      });
      _activeAdminTab=target;
      if(target==='warnings')loadAdminWarnings();
      if(target==='config')loadAntiAbuseConfig();
      if(target==='taxes')loadTaxRates();
      if(target==='paladium')loadPalaPending();
      if(target==='pricing')loadAdminPricing();
      if(target==='dedup')loadDedupResults();
      if(target==='forensics')loadForensicsResults();
      if(target==='ratings')loadRatingsResults();
      if(target==='rules')loadEmbedEditor('rules');
      if(target==='guide')loadEmbedEditor('guide');
    }));
    // Warn form toggles
    const warnBtn=$('#admin-warn-add-btn'),warnForm=$('#admin-warn-form'),warnCancel=$('#admin-warn-cancel');
    if(warnBtn)warnBtn.onclick=()=>{warnForm.style.display='';warnBtn.style.display='none';};
    if(warnCancel)warnCancel.onclick=()=>{warnForm.style.display='none';warnBtn.style.display='';};
    const warnSubmit=$('#admin-warn-submit');
    if(warnSubmit)warnSubmit.onclick=submitWarnForm;
    // Config save
    const cfgSave=$('#admin-config-save');
    if(cfgSave)cfgSave.onclick=saveAntiAbuseConfig;
    // Tax form toggles
    const taxBtn=$('#admin-tax-add-btn'),taxForm=$('#admin-tax-form'),taxCancel=$('#admin-tax-cancel');
    if(taxBtn)taxBtn.onclick=()=>{taxForm.style.display='';taxBtn.style.display='none';};
    if(taxCancel)taxCancel.onclick=()=>{taxForm.style.display='none';taxBtn.style.display='';$('#tax-user-id').readOnly=false;};
    const taxSubmit=$('#admin-tax-submit');
    if(taxSubmit)taxSubmit.onclick=submitTaxForm;
    // Pricing form
    const pricingForm=$('#pricing-admin-form');
    if(pricingForm)pricingForm.addEventListener('submit',_handlePricingSubmit);
    const pfCancel=$('#pf-cancel');
    if(pfCancel)pfCancel.addEventListener('click',_resetPricingForm);
    // Ad form
    const adForm=$('#ad-admin-form');
    if(adForm)adForm.addEventListener('submit',_handleAdSubmit);
    const adCancel=$('#ad-cancel');
    if(adCancel)adCancel.addEventListener('click',_resetAdForm);
    // Ad image file preview
    const adFileInput=$('#ad-image-file');
    if(adFileInput)adFileInput.addEventListener('change',function(){
      const f=this.files[0];
      const prev=$('#ad-image-preview');
      if(f&&prev){prev.src=URL.createObjectURL(f);prev.style.display='';}
      else if(prev){prev.style.display='none';}
    });
    // Dedup scan button
    const dedupBtn=$('#dedup-scan-btn');
    if(dedupBtn)dedupBtn.addEventListener('click',runDedupScan);
    // Forensics reload + filter + backfill
    const forenBtn=$('#forensics-reload-btn');
    if(forenBtn)forenBtn.addEventListener('click',loadForensicsResults);
    const ratingsBtn=$('#ratings-reload-btn');
    if(ratingsBtn)ratingsBtn.addEventListener('click',loadRatingsResults);
    const forenFilter=$('#forensics-filter');
    if(forenFilter)forenFilter.addEventListener('change',loadForensicsResults);
    const forenBackfill=$('#forensics-backfill-btn');
    if(forenBackfill)forenBackfill.addEventListener('click',runForensicsBackfill);
    // Lookup search button
    const lookupBtn=$('#lookup-search-btn');
    if(lookupBtn)lookupBtn.addEventListener('click',runAdminLookup);
    const lookupUserInput=$('#lookup-user-id');
    const lookupAuctionInput=$('#lookup-auction-id');
    if(lookupUserInput)lookupUserInput.addEventListener('keydown',e=>{if(e.key==='Enter')runAdminLookup();});
    if(lookupAuctionInput)lookupAuctionInput.addEventListener('keydown',e=>{if(e.key==='Enter')runAdminLookup();});
  }
  loadAdminWarnings();
}

let _warningsHash='';
async function loadAdminWarnings(){
  const list=$('#admin-warnings-list'),empty=$('#admin-warnings-empty');
  if(!list)return;
  const isFirstLoad=!_warningsHash;
  if(isFirstLoad)list.innerHTML='<div class="auc-empty">Chargement...</div>';
  try{
    const res=await fetch('/api/auctions/warnings',{credentials:'same-origin'});
    const d=await res.json();
    if(!res.ok){list.innerHTML=`<div class="auc-empty">${esc(d.error||'Erreur')}</div>`;return;}
    const newHash=JSON.stringify(d);
    if(newHash===_warningsHash)return;
    _warningsHash=newHash;
    const warnings=d.warnings||[];
    if(!warnings.length){list.innerHTML='';empty.style.display='';return;}
    empty.style.display='none';
    list.innerHTML=warnings.map(w=>{
      const expDate=new Date(w.expires_at);
      const warnDate=new Date(w.warned_at);
      const remaining=Math.max(0,Math.ceil((expDate-Date.now())/(1000*60*60*24)));
      const uname=w.user_name||w.user_id;
      const byName=w.warned_by_name||w.warned_by;
      return `<div class="auc-warn-row" data-warn-uid="${esc(String(w.user_id))}" data-warn-name="${esc(uname)}">
        <span class="auc-warn-user">${userLink(uname,w.user_id)}</span>
        <span class="auc-warn-reason" title="${esc(w.reason||'')}">${esc(w.reason||'Aucune raison')}</span>
        <span class="auc-warn-date" title="Warn le ${warnDate.toLocaleDateString('fr-FR')}">par ${esc(byName)}</span>
        <span class="auc-warn-expires">Expire dans ${remaining}j</span>
        <span class="auc-warn-action"><button class="auc-warn-rm-btn">Retirer</button></span>
      </div>`;
    }).join('');
    list.querySelectorAll('.auc-warn-row').forEach(row=>{
      const uid=row.dataset.warnUid,name=row.dataset.warnName;
      row.querySelector('.auc-warn-rm-btn').addEventListener('click',()=>adminUnwarn(uid,name));
    });
  }catch(e){console.error('loadAdminWarnings',e);if(isFirstLoad)list.innerHTML='<div class="auc-empty">Erreur réseau</div>';}
}

async function adminUnwarn(userId,userName){
  if(!await confirmDialog('Retirer le warn',`Retirer le warn de **${userName||userId}** ?`,{icon:'⚠️',okLabel:'Retirer'}))return;
  try{
    const res=await fetch('/api/auctions/unwarn',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:userId})});
    const d=await res.json();
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}
    toast('Warn retiré','ok','✅');
    _warningsHash='';loadAdminWarnings();
  }catch(e){toast('Erreur réseau','error','❌');}
}

async function submitWarnForm(){
  const uid=$('#warn-user-id').value.trim();
  const days=parseInt($('#warn-days').value)||7;
  const reason=$('#warn-reason').value.trim()||'Warn via panel enchères';
  if(!uid){toast('ID Discord requis','error','❌');return;}
  try{
    const res=await fetch('/api/auctions/warn',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:uid,days,reason})});
    const d=await res.json();
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}
    toast(`Warn appliqué : ${days} jours`,'ok','✅');
    _warningsHash='';
    $('#warn-user-id').value='';$('#warn-reason').value='';
    $('#admin-warn-form').style.display='none';$('#admin-warn-add-btn').style.display='';
    loadAdminWarnings();
  }catch(e){toast('Erreur réseau','error','❌');}
}

async function loadAntiAbuseConfig(){
  try{
    const res=await fetch('/api/auctions/config/anti-abuse',{credentials:'same-origin'});
    const d=await res.json();
    if(!res.ok)return;
    const c=d.config||{};
    const f=id=>$(id);
    if(f('#cfg-seller-max'))f('#cfg-seller-max').value=c.seller_max_active||3;
    if(f('#cfg-buyer-max-bn'))f('#cfg-buyer-max-bn').value=c.buyer_max_buy_now_count||3;
    if(f('#cfg-bn-window'))f('#cfg-bn-window').value=c.buyer_max_buy_now_window_hours||24;
    if(f('#cfg-verif-days'))f('#cfg-verif-days').value=c.verif_valid_days||30;
    if(f('#cfg-enabled'))f('#cfg-enabled').value=c.is_enabled?'1':'0';
  }catch(e){console.error('loadAntiAbuseConfig',e);}
}

async function saveAntiAbuseConfig(){
  const body={
    seller_max_active:parseInt($('#cfg-seller-max').value)||3,
    buyer_max_buy_now_count:parseInt($('#cfg-buyer-max-bn').value)||3,
    buyer_max_buy_now_window_hours:parseInt($('#cfg-bn-window').value)||24,
    verif_valid_days:parseInt($('#cfg-verif-days').value)||30,
    is_enabled:parseInt($('#cfg-enabled').value),
  };
  try{
    const res=await fetch('/api/auctions/config/anti-abuse',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},body:JSON.stringify(body)});
    const d=await res.json();
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}
    const saved=$('#config-saved');
    if(saved){saved.style.display='inline';setTimeout(()=>saved.style.display='none',2000);}
    toast('Configuration sauvegardée','ok','✅');
  }catch(e){toast('Erreur réseau','error','❌');}
}

function _fmtPrice(n){return Number(n).toLocaleString('fr-FR')+' $';}
let _taxRatesHash='';
function _buildTaxRowHtml(r){
  const rawRate=parseFloat(r.tax_rate);
  const pct=(rawRate*100).toFixed(1).replace(/\.0$/,'');
  const effRate=r.effective_rate!=null?parseFloat(r.effective_rate):rawRate;
  const effPct=(effRate*100).toFixed(1).replace(/\.0$/,'');
  const isBooster=!!r.is_booster;
  const isAuto=!!r.is_auto;
  const uid=String(r.user_id);
  const uname=r.user_name||uid;
  const boostTag=isBooster?'<span class="auc-tax-boost">boost</span>':'';
  const rateDisplay=isBooster&&effPct!==pct?`${pct}% → <strong>${effPct}%</strong>`:`${effPct}%`;
  const actions=isAuto
    ?'<span class="auc-tax-auto">auto</span>'
    :`<span class="auc-tax-actions"><button class="auc-tax-edit-btn">Modifier</button><button class="auc-tax-del-btn">Supprimer</button></span>`;
  const reason=isAuto?'Boost serveur (-1%)':esc(r.reason||'—');
  return `<div class="auc-tax-row${isAuto?' auc-tax-row--auto':''}" data-tax-uid="${esc(uid)}" data-tax-name="${esc(uname)}" data-tax-rate="${rawRate}" data-tax-max="${r.max_tax}" data-tax-reason="${esc(r.reason||'')}" data-tax-auto="${isAuto?1:0}">
    <span class="auc-tax-user">${userLink(uname,uid)}${boostTag}</span>
    <span class="auc-tax-rate">${rateDisplay}</span>
    <span class="auc-tax-max">plafond ${_fmtPrice(r.max_tax)}</span>
    <span class="auc-tax-reason" title="${reason}">${reason}</span>
    ${actions}
  </div>`;
}
function _bindTaxButtons(list){
  list.querySelectorAll('.auc-tax-row:not(.auc-tax-row--auto)').forEach(row=>{
    const uid=row.dataset.taxUid,name=row.dataset.taxName,rate=parseFloat(row.dataset.taxRate),max=parseInt(row.dataset.taxMax),reason=row.dataset.taxReason;
    const editBtn=row.querySelector('.auc-tax-edit-btn');
    const delBtn=row.querySelector('.auc-tax-del-btn');
    if(editBtn)editBtn.addEventListener('click',()=>adminEditTax(uid,rate,max,reason));
    if(delBtn)delBtn.addEventListener('click',()=>adminDeleteTax(uid,name));
  });
}
async function loadTaxRates(){
  const list=$('#admin-tax-list'),empty=$('#admin-tax-empty');
  if(!list)return;
  const isFirstLoad=!_taxRatesHash;
  if(isFirstLoad)list.innerHTML='<div class="auc-empty">Chargement...</div>';
  try{
    const res=await fetch('/api/auctions/config/tax-rates',{credentials:'same-origin'});
    const d=await res.json();
    if(!res.ok){list.innerHTML=`<div class="auc-empty">${esc(d.error||'Erreur')}</div>`;return;}

    // Quick hash to detect changes — skip DOM rebuild if unchanged
    const newHash=JSON.stringify(d);
    if(newHash===_taxRatesHash)return;
    _taxRatesHash=newHash;

    // Tax-free banner
    const tfBanner=$('#admin-taxfree'),tfEnds=$('#taxfree-ends');
    if(d.tax_free&&tfBanner){
      tfBanner.style.display='flex';
      if(tfEnds)tfEnds.textContent=new Date(d.tax_free.ends_at).toLocaleString('fr-FR');
    }else if(tfBanner){tfBanner.style.display='none';}

    // Defaults
    const defEl=$('#admin-tax-defaults');
    if(defEl&&d.defaults)defEl.innerHTML=`Taux par défaut : <strong>${(d.defaults.tax_rate*100).toFixed(0)}%</strong> — Plafond : <strong>${_fmtPrice(d.defaults.max_tax)}</strong>`;

    const rates=d.rates||[];
    if(!rates.length){list.innerHTML='';empty.style.display='';return;}
    empty.style.display='none';
    // Sort: custom rates first, then auto (boosters)
    rates.sort((a,b)=>(a.is_auto?1:0)-(b.is_auto?1:0));
    list.innerHTML=rates.map(r=>_buildTaxRowHtml(r)).join('');
    _bindTaxButtons(list);
  }catch(e){console.error('loadTaxRates',e);if(isFirstLoad)list.innerHTML='<div class="auc-empty">Erreur réseau</div>';}
}

function adminEditTax(uid, rate, maxTax, reason){
  const form=$('#admin-tax-form'),addBtn=$('#admin-tax-add-btn');
  if(form)form.style.display='';
  if(addBtn)addBtn.style.display='none';
  $('#tax-user-id').value=uid;
  $('#tax-user-id').readOnly=true;
  $('#tax-rate').value=(rate*100).toFixed(1).replace(/\.0$/,'');
  $('#tax-max').value=maxTax;
  $('#tax-reason').value=reason;
  $('#tax-rate').focus();
}

async function submitTaxForm(){
  const uid=$('#tax-user-id').value.trim();
  const ratePct=parseFloat($('#tax-rate').value);
  const maxTax=parseInt($('#tax-max').value)||500000;
  const reason=$('#tax-reason').value.trim();
  if(!uid){toast('ID Discord requis','error','❌');return;}
  if(isNaN(ratePct)||ratePct<0||ratePct>100){toast('Taux invalide (0-100)','error','❌');return;}
  try{
    const res=await fetch('/api/auctions/config/tax-rates',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:uid,tax_rate:ratePct/100,max_tax:maxTax,reason})});
    const d=await res.json();
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}
    toast('Taux appliqué','ok','✅');
    _taxRatesHash='';
    $('#tax-user-id').value='';$('#tax-user-id').readOnly=false;$('#tax-rate').value='';$('#tax-max').value='500000';$('#tax-reason').value='';
    $('#admin-tax-form').style.display='none';$('#admin-tax-add-btn').style.display='';
    loadTaxRates();
  }catch(e){toast('Erreur réseau','error','❌');}
}

async function adminDeleteTax(userId,userName){
  if(!await confirmDialog('Supprimer le taux',`Supprimer le taux personnalisé de **${userName||userId}** ?\nIl reviendra au taux par défaut (5%).`,{icon:'⚠️',okLabel:'Supprimer'}))return;
  try{
    const res=await fetch('/api/auctions/config/tax-rates',{method:'DELETE',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify({user_id:userId})});
    const d=await res.json();
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}
    toast('Taux supprimé','ok','✅');
    _taxRatesHash='';loadTaxRates();
  }catch(e){toast('Erreur réseau','error','❌');}
}

/* ═══════════════ INIT ═══════════════ */
function init(){
  // Nav
  $$('.auc-nav__item').forEach(btn=>btn.addEventListener('click',()=>switchView(btn.dataset.view)));
  // Global: click on username → profile
  document.addEventListener('click',e=>{
    const link=e.target.closest('.auc-user-link');
    if(link){e.preventDefault();e.stopPropagation();goToProfile(link.dataset.profileUid);}
    const aLink=e.target.closest('.auc-activity__link');
    if(aLink){e.preventDefault();e.stopPropagation();openModal(aLink.dataset.auctionId);}
  });
  // Chat context menu
  initChatContextMenu();
  // Search with autocomplete suggestions
  let sTimer,sugTimer,_sugIdx=-1;
  const si=$('#search-input'),sugBox=$('#search-suggest');
  if(si){
    si.addEventListener('input',()=>{
      clearTimeout(sTimer);clearTimeout(sugTimer);
      const q=si.value.trim();
      // Debounce floor search
      sTimer=setTimeout(()=>{if(currentView==='floor')loadFloor()},400);
      // Debounce suggestions (faster)
      if(q.length>=2){
        sugTimer=setTimeout(()=>_fetchSuggestions(q),150);
      }else{_hideSuggest();}
    });
    si.addEventListener('keydown',e=>{
      if(!sugBox||sugBox.style.display==='none')return;
      const items=sugBox.querySelectorAll('.auc-suggest__item');
      if(e.key==='ArrowDown'){e.preventDefault();_sugIdx=Math.min(_sugIdx+1,items.length-1);_highlightSug(items);}
      else if(e.key==='ArrowUp'){e.preventDefault();_sugIdx=Math.max(_sugIdx-1,-1);_highlightSug(items);}
      else if(e.key==='Enter'&&_sugIdx>=0){e.preventDefault();items[_sugIdx]?.click();}
      else if(e.key==='Escape'){_hideSuggest();}
    });
    si.addEventListener('focus',()=>{if(si.value.trim().length>=2)_fetchSuggestions(si.value.trim())});
    document.addEventListener('click',e=>{if(!e.target.closest('.auc-sidebar__search'))_hideSuggest()});
  }
  async function _fetchSuggestions(q){
    if(!session||!session.logged_in){_hideSuggest();return;}
    try{
      const d=await api('/api/auctions/suggest?q='+encodeURIComponent(q));
      const items=d.suggestions||[];
      if(!items.length){_hideSuggest();return;}
      _sugIdx=-1;
      const ql=q.toLowerCase();
      sugBox.innerHTML=items.map((s,i)=>{
        const ht=esc(s.title).replace(new RegExp('('+ql.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','gi'),'<mark>$1</mark>');
        const active=s.active?`<span class="auc-suggest__active">${s.active} active${s.active>1?'s':''}</span>`:'';
        const bid=s.top_bid?`<span class="auc-suggest__bid">${fmtPrice(s.top_bid)}</span>`:'';
        return `<div class="auc-suggest__item" data-title="${esc(s.title)}" data-idx="${i}">`
          +`<span class="auc-suggest__title">${ht}</span>`
          +`<span class="auc-suggest__meta">${active}<span class="auc-suggest__count">${s.count}</span>${bid}</span></div>`;
      }).join('');
      sugBox.style.display='';
      sugBox.querySelectorAll('.auc-suggest__item').forEach(el=>{
        el.addEventListener('click',()=>{
          si.value=el.dataset.title;_hideSuggest();if(currentView==='floor')loadFloor();
        });
      });
    }catch(e){console.warn('suggest',e)}
  }
  function _hideSuggest(){if(sugBox){sugBox.style.display='none';sugBox.innerHTML='';_sugIdx=-1;}}
  function _highlightSug(items){
    items.forEach((el,i)=>{el.classList.toggle('auc-suggest__item--active',i===_sugIdx)});
    if(_sugIdx>=0)items[_sugIdx]?.scrollIntoView({block:'nearest'});
  }
  // Sort
  const ss=$('#sort-select');
  if(ss)ss.addEventListener('change',()=>{if(currentView==='floor')loadFloor()});
  // Price filter
  let pTimer;
  function _updateClearBtn(){
    const si=$('#search-input'),pmin=$('#price-min'),pmax=$('#price-max'),btn=$('#clear-filters-btn');
    if(!btn)return;
    const hasFilter=(si&&si.value.trim())||(pmin&&pmin.value)||(pmax&&pmax.value)||_channelFilter;
    btn.style.display=hasFilter?'':'none';
  }
  $$('#price-min,#price-max').forEach(el=>el.addEventListener('input',()=>{
    clearTimeout(pTimer);pTimer=setTimeout(()=>{if(currentView==='floor')loadFloor()},400);
    _updateClearBtn();
  }));
  if(si)si.addEventListener('input',_updateClearBtn);
  const clearBtn=$('#clear-filters-btn');
  if(clearBtn)clearBtn.addEventListener('click',()=>{
    if(si)si.value='';
    const pmin=$('#price-min'),pmax=$('#price-max');
    if(pmin)pmin.value='';if(pmax)pmax.value='';
    _channelFilter=null;
    clearBtn.style.display='none';
    if(currentView==='floor')loadFloor();
  });
  // Modal
  $('#modal-close-btn').addEventListener('click',closeModal);
  $('#modal-overlay').addEventListener('click',e=>{if(e.target===e.currentTarget)closeModal()});
  // Focus trap inside modal
  document.addEventListener('keydown',e=>{
    if(e.key==='Tab'&&modalId){
      const modal=$('#modal');
      const focusable=modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])');
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(e.shiftKey){if(document.activeElement===first){e.preventDefault();last.focus();}}
      else{if(document.activeElement===last){e.preventDefault();first.focus();}}
    }
    if(e.key==='Escape'&&modalId){closeModal();return;}
    // Don't trigger shortcuts when typing in inputs
    const tag=document.activeElement?.tagName;
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
    if(e.key==='/'&&!modalId){e.preventDefault();const si=$('#search-input');if(si){switchView('floor');si.focus();}}
    if(e.key==='?'&&!modalId)_toggleShortcutHelp();
  });
  // Bid button
  $('#bid-submit-btn').addEventListener('click',placeBid);
  $('#bid-input').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();placeBid()}});
  // Buy now button
  $('#buynow-btn').addEventListener('click',placeBuyNow);
  // Auto-bid buttons
  $('#autobid-submit-btn').addEventListener('click',setAutoBid);
  $('#autobid-input').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();setAutoBid()}});
  $('#autobid-cancel-btn').addEventListener('click',removeAutoBid);
  // Share button
  $('#modal-share-btn').addEventListener('click',()=>{
    if(!modalId)return;
    const url=`${location.origin}/auctions?a=${modalId}`;
    navigator.clipboard.writeText(url).then(()=>toast('Lien copié !','success','📋')).catch(()=>{});
  });
  // Modal favorite star
  $('#modal-fav-btn').addEventListener('click',()=>{
    if(!modalId)return;
    const a=allAuctions.find(x=>x.auction_id===modalId);
    if(a)toggleFavorite(a.auction_id,a.guild_id);
  });

  $('#modal-delete-btn').addEventListener('click',()=>{
    if(!modalId||!session||!session.is_manager)return;
    deleteAuction(modalId);
  });

  $('#modal-close-auction-btn').addEventListener('click',()=>{
    if(!modalId||!session)return;
    const a=allAuctions.find(x=>x.auction_id===modalId);
    if(!a||session.user_id!==a.creator_id||a.status!=='ACTIVE')return;
    closeAuction(modalId);
  });

  // Brand logo → go to floor
  const brandHome=$('#brand-home');
  if(brandHome)brandHome.addEventListener('click',e=>{e.preventDefault();switchView('floor')});
  // Hamburger
  $('#hamburger-btn').addEventListener('click',()=>{
    const sb=$('#sidebar');
    sb.classList.contains('auc-sidebar--open')?closeSidebar():openSidebar();
  });
  $('#sidebar-overlay').addEventListener('click',closeSidebar);

  // Spotlight arrows
  const spotPrev=$('#spot-prev'),spotNext=$('#spot-next');
  if(spotPrev)spotPrev.addEventListener('click',()=>spotGo(_spotIdx-1));
  if(spotNext)spotNext.addEventListener('click',()=>spotGo(_spotIdx+1));

  // Theme toggle — inject button if not present in HTML (avoids needing dashboard restart)
  let themeBtn=$('#theme-toggle');
  if(!themeBtn){
    const right=$('.auc-topbar__right');
    if(right){
      themeBtn=document.createElement('button');
      themeBtn.className='auc-theme-toggle';
      themeBtn.id='theme-toggle';
      themeBtn.title='Changer de thème';
      themeBtn.innerHTML=
        '<svg class="auc-theme-toggle__sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>'+
        '<svg class="auc-theme-toggle__moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
      right.prepend(themeBtn);
    }
  }
  if(themeBtn)themeBtn.addEventListener('click',()=>applyTheme(isLight()?'dark':'light'));

  // Background pattern toggle
  try{if(localStorage.getItem('auc-bg-pattern')==='1')document.body.classList.add('auc-bg-pattern')}catch(e){}
  let bgBtn=$('#bg-toggle');
  if(!bgBtn){
    const right=$('.auc-topbar__right');
    if(right){
      bgBtn=document.createElement('button');
      bgBtn.className='auc-theme-toggle';
      bgBtn.id='bg-toggle';
      bgBtn.title='Fond texturé';
      bgBtn.innerHTML='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
      bgBtn.style.opacity=document.body.classList.contains('auc-bg-pattern')?'1':'.4';
      right.prepend(bgBtn);
    }
  }
  if(bgBtn)bgBtn.addEventListener('click',()=>{
    document.body.classList.toggle('auc-bg-pattern');
    const on=document.body.classList.contains('auc-bg-pattern');
    bgBtn.style.opacity=on?'1':'.4';
    try{localStorage.setItem('auc-bg-pattern',on?'1':'0')}catch(e){}
  });

  // Quick bid buttons
  initQuickBid();

  // Price search
  initPriceSearch();

  // Profile search
  initProfileSearch();

  // Request form + approve modal
  initRequestForm();
  initApproveModal();

  // Tickets
  initTickets();

  // Verify modal
  const verifyClose=$('#verify-modal-close');
  if(verifyClose)verifyClose.addEventListener('click',hideVerifyModal);
  const verifyOverlay=$('#verify-overlay');
  if(verifyOverlay)verifyOverlay.addEventListener('click',e=>{if(e.target===e.currentTarget)hideVerifyModal()});

  // Activity ticker
  initActivityTicker();

  // Archive load more
  const archMore=$('#archive-load-more');
  if(archMore)archMore.addEventListener('click',()=>loadArchive(true));

  // Pre-load pending badge count
  api('/api/auctions/pending').then(d=>{
    const n=(d.pending||[]).length;
    const badge=$('#pending-badge');
    if(badge){badge.textContent=n;badge.style.display=n?'':'none';}
  }).catch(()=>{});

  // Chat
  initChatTabs();
  initChatInput();

  // Rules view — inject nav button + view if not present (avoids dashboard restart)
  if(!$('#view-rules')){
    // Add nav button
    const profileNav=$('.auc-nav__item[data-view="profile"]');
    if(profileNav){
      const rulesBtn=document.createElement('button');
      rulesBtn.className='auc-nav__item';
      rulesBtn.dataset.view='rules';
      rulesBtn.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="12" y1="9" x2="12.01" y2="9"/></svg> Règlement';
      profileNav.after(rulesBtn);
      rulesBtn.addEventListener('click',()=>switchView('rules'));
    }
    // Add view
    const main=$('#main-content');
    if(main){
      const view=document.createElement('div');
      view.className='auc-view';
      view.id='view-rules';
      view.style.display='none';
      view.innerHTML=`<h2 class="auc-view__title">Règlement</h2>
<div class="auc-rules">
  <div class="auc-rules__hero">
    <h3 class="auc-rules__hero-title">Enchères Paladium</h3>
    <p class="auc-rules__hero-sub">Prenez connaissance du règlement avant de participer aux enchères.</p>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></div>
    <div><h4 class="auc-rules__section-title">Accès au serveur</h4><p>La vérification d'identité est <strong>obligatoire</strong> pour accéder aux enchères et enchérir. Elle permet de lutter contre les multi-comptes et garantir l'équité pour tous.</p></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg></div>
    <div><h4 class="auc-rules__section-title">Respect &amp; comportement</h4><ul class="auc-rules__list"><li>Aucune insulte, harcèlement ou propos discriminatoire ne sera toléré.</li><li>Interdiction de flood, spam, publicité ou liens non autorisés.</li><li>Chaque salon a une fonction précise, merci de les utiliser correctement.</li></ul></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon auc-rules__section-icon--staff"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></div>
    <div><h4 class="auc-rules__section-title">Staff</h4><p>Les décisions du staff sont <strong>finales</strong>. En cas de problème, ouvrez un ticket plutôt que de créer un conflit public.</p></div>
  </div>
  <div class="auc-rules__divider"><span>Règles des enchères</span></div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon auc-rules__section-icon--gold"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg></div>
    <div><h4 class="auc-rules__section-title">1 enchère par personne</h4><p>Une seule enchère active par personne à la fois.</p></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon auc-rules__section-icon--gold"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg></div>
    <div><h4 class="auc-rules__section-title">Fin d'enchère</h4><p>À l'heure de fin, une <strong>période d'attente d'1 minute</strong> est appliquée. Si aucune nouvelle enchère n'est faite durant cette minute, l'enchère se termine définitivement.</p></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon auc-rules__section-icon--gold"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></div>
    <div><h4 class="auc-rules__section-title">Réenchère minimale : +5%</h4><p>Toute nouvelle enchère doit être supérieure d'au moins <strong>5%</strong> à l'enchère en cours.</p><div class="auc-rules__example">Exemple : item à 100 000 $ → enchère suivante minimum <strong>105 000 $</strong></div></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon auc-rules__section-icon--gold"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></div>
    <div><h4 class="auc-rules__section-title">Taxe de vente &amp; impayés</h4><ul class="auc-rules__list"><li>Une <strong>taxe de 5%</strong> sur le prix de vente final est appliquée au vendeur.</li><li><strong>Défaut de paiement :</strong> le vendeur ne pourra plus créer de nouvelles enchères.</li><li><strong>Délai dépassé (+ d'1 semaine) :</strong> interdiction totale d'enchérir, achat et vente.</li></ul></div>
  </div>
  <div class="auc-rules__section auc-rules__section--danger">
    <div class="auc-rules__section-icon auc-rules__section-icon--red"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg></div>
    <div><h4 class="auc-rules__section-title">Fausses enchères &amp; troll</h4><ul class="auc-rules__list"><li><strong>1er avertissement :</strong> interdiction d'enchérir pendant 7 jours.</li><li><strong>2e infraction :</strong> bannissement définitif du serveur.</li></ul></div>
  </div>
  <div class="auc-rules__section">
    <div class="auc-rules__section-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></div>
    <div><h4 class="auc-rules__section-title">Minecraft &amp; Paladium</h4><p>Les règles du serveur Paladium doivent être respectées. Toute tentative d'arnaque, de triche ou d'abus du système sera <strong>sévèrement sanctionnée</strong>.</p></div>
  </div>
  <div class="auc-rules__divider"><span>Sanctions</span></div>
  <div class="auc-rules__sanctions">
    <div class="auc-rules__sanction auc-rules__sanction--1"><span class="auc-rules__sanction-level">Niveau 1</span><span class="auc-rules__sanction-label">Mute</span></div>
    <div class="auc-rules__sanction auc-rules__sanction--2"><span class="auc-rules__sanction-level">Niveau 2</span><span class="auc-rules__sanction-label">Ban temporaire</span></div>
    <div class="auc-rules__sanction auc-rules__sanction--3"><span class="auc-rules__sanction-level">Niveau 3</span><span class="auc-rules__sanction-label">Ban définitif</span></div>
  </div>
  <div class="auc-rules__footer">Bonne chance dans les enchères !</div>
</div>`;
      main.appendChild(view);
    }
  }

  // Boot — ensure initial view is visible
  const initialView=$('#view-floor');
  if(initialView)requestAnimationFrame(()=>initialView.classList.add('auc-view--enter'));
  checkSession();
  loadFloor();
  loadStats();
  loadFeatured();
  setInterval(loadFeatured,30000); // refresh featured every 30s
  wsConnect();
  startTick();
  startRefresh();

  // Online users tooltip (admin/manager only)
  (function(){
    const tkOnline=$('#tk-online');
    if(!tkOnline)return;
    let tip=document.createElement('div');
    tip.className='auc-online-tooltip';
    tip.style.cssText='display:none;position:absolute;z-index:9999;padding:10px 14px;border-radius:8px;font-size:13px;line-height:1.6;pointer-events:none;white-space:nowrap;backdrop-filter:blur(12px);';
    document.body.appendChild(tip);
    tkOnline.addEventListener('mouseenter',()=>{
      if(!session||!session.is_manager||!_onlineCount)return;
      let html='<b style="margin-bottom:4px;display:block">En ligne</b>';
      html+=_onlineUsers.map(u=>'<span class="auc-online-tooltip__dot"></span> '+esc(u.username)).join('<br>');
      const anon=_onlineCount-_onlineUsers.length;
      if(anon>0)html+='<br><span style="opacity:.5">+ '+anon+' visiteur'+(anon>1?'s':'')+' anonyme'+(anon>1?'s':'')+'</span>';
      tip.innerHTML=html;
      tip.style.display='block';
      const r=tkOnline.getBoundingClientRect();
      tip.style.top=(r.bottom+6)+'px';
      tip.style.left=Math.max(4,r.left+r.width/2-tip.offsetWidth/2)+'px';
    });
    tkOnline.addEventListener('mouseleave',()=>{tip.style.display='none';});
  })();

  // Deep link: /auctions?a=<auction_id> — open then clean URL
  const deepId=new URLSearchParams(location.search).get('a');
  if(deepId){
    // Open immediately — openModal renders from cache or skeleton instantly
    openModal(deepId);
    history.replaceState(null,'',location.pathname);
  }

  // Load ad zones
  _loadAdZones();
}

if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();

/* ═══════════════════════════════════════════════════════════════════
   PRICING
   ═══════════════════════════════════════════════════════════════════ */
var _pricingItems=[];
var _pricingEditId=null;
var _pricingTab='premium';
var _pricingViewLoaded=false;
var _pricingAdminLoaded=false;

function _esc(s){var d=document.createElement('div');d.textContent=s||'';return d.innerHTML;}
function _fmtPrice(p){return parseFloat(p).toFixed(2)+' \u20AC';}
function _fmtDur(d){if(!d)return'Ponctuel';if(d===1)return'24h';if(d<30)return d+'j';if(d===30)return'1 mois';if(d===90)return'3 mois';if(d===180)return'6 mois';if(d===365)return'1 an';return d+'j';}

// ── Public pricing view (read-only cards) ──
async function loadPricing(){
  if(!session||!session.is_owner)return;
  if(!_pricingViewLoaded){
    _pricingViewLoaded=true;
    $$('.auc-pricing-tab').forEach(tab=>{
      tab.addEventListener('click',()=>{
        $$('.auc-pricing-tab').forEach(t=>t.classList.remove('auc-pricing-tab--active'));
        tab.classList.add('auc-pricing-tab--active');
        _pricingTab=tab.dataset.ptab;
        _renderPricingCards();
      });
    });
  }
  // Show admin shortcut for managers
  if(session&&session.is_manager){
    const shortcut=$('#pricing-admin-shortcut');
    if(shortcut)shortcut.style.display='';
  }
  try{
    const data=await fetch('/api/pricing').then(r=>r.json());
    _pricingItems=data.data||[];
    _renderPricingCards();
  }catch(e){
    const g=$('#pricing-grid');
    if(g)g.innerHTML='<div style="text-align:center;padding:2rem;color:var(--auc-txt3)">Erreur de chargement</div>';
  }
}

function _renderPricingCards(){
  const grid=$('#pricing-grid');
  if(!grid)return;
  const filtered=_pricingItems.filter(i=>i.category===_pricingTab&&i.is_active);
  if(!filtered.length){grid.innerHTML='<div style="text-align:center;padding:2rem;color:var(--auc-txt3)">Aucun tarif configuré</div>';return;}
  grid.innerHTML='';
  filtered.forEach(item=>{
    const meta=item.metadata||{};
    const isPrem=item.category==='premium';
    const card=document.createElement('div');
    card.className='auc-pricing-card'+(isPrem?' auc-pricing-card--premium':'');

    let badge='';
    if(meta.discount_pct)badge=`<div class="auc-pricing-card__badge">-${meta.discount_pct}%</div>`;

    let features='';
    if(isPrem){
      features='<ul class="auc-pricing-card__features">'+
        '<li>0% de taxe sur les transactions</li>'+
        '<li>Rôle Premium sur Discord</li>'+
        '<li>Badge exclusif sur le site</li>'+
        (meta.discount_pct?`<li>Économie de ${meta.discount_pct}%</li>`:'')+
        '</ul>';
    }else{
      let items=[];
      if(meta.channel_type)items.push(`Salon: #${meta.channel_type}`);
      if(meta.placement)items.push(`Emplacement: ${meta.placement}`);
      if(meta.format)items.push(`Format: ${meta.format}`);
      if(meta.pinned)items.push('Message épinglé');
      if(items.length)features='<ul class="auc-pricing-card__features">'+items.map(i=>`<li>${_esc(i)}</li>`).join('')+'</ul>';
    }

    card.innerHTML=badge+
      `<div class="auc-pricing-card__label">${_esc(item.label)}</div>`+
      `<div class="auc-pricing-card__desc">${_esc(item.description||'')}</div>`+
      `<div class="auc-pricing-card__price">${_fmtPrice(item.price)}`+
      (item.duration_days?` <small>/ ${_fmtDur(item.duration_days)}</small>`:'')+
      `</div>`+
      `<div class="auc-pricing-card__duration">${_fmtDur(item.duration_days)}</div>`+
      features;
    grid.appendChild(card);
  });
}

// ── Admin pricing tab (CRUD in admin view) ──
async function loadAdminPricing(){
  try{
    const data=await fetch('/api/pricing/admin',{credentials:'same-origin'}).then(r=>r.json());
    _pricingItems=data.data||[];
    _renderPricingAdminTable();
  }catch(e){
    const tbody=$('#pricing-admin-tbody');
    if(tbody)tbody.innerHTML='<tr><td colspan="7" style="text-align:center;color:var(--auc-red)">Erreur de chargement</td></tr>';
  }
  loadAdminAds();
}

function _renderPricingAdminTable(){
  const tbody=$('#pricing-admin-tbody');
  if(!tbody)return;
  tbody.innerHTML='';
  const catLabels={discord_ad:'Discord',web_ad:'Web',premium:'Premium'};
  _pricingItems.forEach(item=>{
    const tr=document.createElement('tr');
    tr.innerHTML=
      `<td>${catLabels[item.category]||item.category}</td>`+
      `<td>${_esc(item.slug)}</td>`+
      `<td>${_esc(item.label)}</td>`+
      `<td>${_fmtPrice(item.price)}</td>`+
      `<td>${_fmtDur(item.duration_days)}</td>`+
      `<td style="color:var(${item.is_active?'--auc-accent':'--auc-red'})">${item.is_active?'Actif':'Inactif'}</td>`+
      `<td class="auc-pricing-table__actions"><button onclick="_editPricingItem(${item.id})">Éditer</button><button class="del" onclick="_deletePricingItem(${item.id})">Suppr</button></td>`;
    tbody.appendChild(tr);
  });
}

function _resetPricingForm(){
  _pricingEditId=null;
  ['pf-id','pf-slug','pf-label','pf-description','pf-price','pf-duration','pf-metadata'].forEach(id=>{const e=$('#'+id);if(e)e.value='';});
  const cat=$('#pf-category');if(cat)cat.value='discord_ad';
  const act=$('#pf-active');if(act)act.value='1';
  const sort=$('#pf-sort');if(sort)sort.value='0';
  const sub=$('#pf-submit');if(sub)sub.textContent='Créer';
}

window._editPricingItem=function(id){
  const item=_pricingItems.find(i=>i.id===id);
  if(!item)return;
  _pricingEditId=id;
  const s=k=>$('#pf-'+k);
  s('id').value=id;
  s('category').value=item.category;
  s('slug').value=item.slug;
  s('label').value=item.label;
  s('description').value=item.description||'';
  s('price').value=item.price;
  s('duration').value=item.duration_days||'';
  s('active').value=item.is_active?'1':'0';
  s('sort').value=item.sort_order||0;
  s('metadata').value=item.metadata?JSON.stringify(item.metadata):'';
  s('submit').textContent='Modifier';
};

window._deletePricingItem=async function(id){
  if(!confirm('Supprimer ce tarif ?'))return;
  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  const headers={};
  if(csrf)headers['X-CSRF-Token']=decodeURIComponent(csrf[1]);
  try{
    const r=await fetch('/api/pricing/admin/'+id,{method:'DELETE',headers,credentials:'same-origin'});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast('Tarif supprimé','success');
    await loadAdminPricing();
  }catch(e){toast('Erreur réseau','error');}
};

async function _handlePricingSubmit(e){
  e.preventDefault();
  const body={
    category:$('#pf-category').value,
    slug:$('#pf-slug').value.trim(),
    label:$('#pf-label').value.trim(),
    description:($('#pf-description').value||'').trim(),
    price:parseFloat($('#pf-price').value)||0,
    duration_days:parseInt($('#pf-duration').value)||null,
    is_active:parseInt($('#pf-active').value),
    sort_order:parseInt($('#pf-sort').value)||0
  };
  const metaStr=($('#pf-metadata').value||'').trim();
  if(metaStr){try{body.metadata=JSON.parse(metaStr);}catch(ex){toast('JSON metadata invalide','error');return;}}

  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  const headers={'Content-Type':'application/json'};
  if(csrf)headers['X-CSRF-Token']=decodeURIComponent(csrf[1]);

  const url=_pricingEditId?'/api/pricing/admin/'+_pricingEditId:'/api/pricing/admin';
  const method=_pricingEditId?'PUT':'POST';
  try{
    const r=await fetch(url,{method,headers,body:JSON.stringify(body),credentials:'same-origin'});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast(_pricingEditId?'Tarif modifié':'Tarif créé','success');
    _resetPricingForm();
    await loadAdminPricing();
  }catch(e){toast('Erreur réseau','error');}
}

/* ═══════════════════════════════════════════════════════════════════
   AD ZONES — display + admin
   ═══════════════════════════════════════════════════════════════════ */
var _adItems=[];

async function _loadAdZones(){
  // Admin-only: ads + pricing nav are hidden for non-owners
  if(!session||!session.is_owner)return;

  // Show pricing nav + admin shortcut for owner
  const pricingNav=$('#nav-pricing');
  if(pricingNav)pricingNav.style.display='';

  try{
    const data=await fetch('/api/ads/admin',{credentials:'same-origin'}).then(r=>r.json());
    const ads=data.data||[];

    // Header ad
    const headerAd=ads.find(a=>a.placement==='header'&&a.is_active);
    const headerEl=$('#ad-header');
    if(headerEl){
      if(headerAd){
        headerEl.innerHTML=
          `<a class="auc-ad-header__link" id="ad-header-link" href="${safeUrl(headerAd.link_url,'#')}" target="_blank" rel="noopener noreferrer">`+
          `<img class="auc-ad-header__img" src="${safeUrl(headerAd.image_url,'')}" alt="Publicité"></a>`+
          `<span class="auc-ad-header__tag">AD</span>`+
          `<button class="auc-ad-header__remove" onclick="_quickRemoveAd(${headerAd.id})" title="Supprimer">&times;</button>`+
          `<button class="auc-ad-header__edit" onclick="_editAd(${headerAd.id});switchView('admin');$$('.auc-admin-tab').forEach(t=>t.classList.remove('auc-admin-tab--active'));var pt=$('.auc-admin-tab[data-admin-tab=pricing]');if(pt)pt.classList.add('auc-admin-tab--active');['warnings','config','taxes','paladium','pricing','dedup','lookup'].forEach(k=>{var el=$('#admin-'+k);if(el)el.style.display=k==='pricing'?'':'none';});" title="Modifier">&#9998;</button>`;
        headerEl.style.display='';
      }else{
        headerEl.innerHTML=
          `<div class="auc-ad-placeholder auc-ad-placeholder--header">`+
          `<span>Espace pub header (728x90) — </span>`+
          `<button class="auc-ad-quickadd" onclick="_quickAddAd('header')">+ Ajouter une pub</button>`+
          `</div>`;
        headerEl.style.display='';
      }
    }

    // Sidebar ad
    const sidebarAd=ads.find(a=>a.placement==='sidebar'&&a.is_active);
    const sidebarEl=$('#ad-sidebar');
    if(sidebarEl){
      if(sidebarAd){
        sidebarEl.innerHTML=
          `<a class="auc-sidebar__ad-link" href="${safeUrl(sidebarAd.link_url,'#')}" target="_blank" rel="noopener noreferrer">`+
          `<img class="auc-sidebar__ad-img" src="${safeUrl(sidebarAd.image_url,'')}" alt="Publicité"></a>`+
          `<span class="auc-sidebar__ad-tag">AD</span>`+
          `<button class="auc-ad-header__remove" style="top:14px" onclick="_quickRemoveAd(${sidebarAd.id})" title="Supprimer">&times;</button>`+
          `<button class="auc-ad-header__edit" style="top:14px;right:22px" onclick="_editAd(${sidebarAd.id});switchView('admin');$$('.auc-admin-tab').forEach(t=>t.classList.remove('auc-admin-tab--active'));var pt=$('.auc-admin-tab[data-admin-tab=pricing]');if(pt)pt.classList.add('auc-admin-tab--active');['warnings','config','taxes','paladium','pricing','dedup','lookup'].forEach(k=>{var el=$('#admin-'+k);if(el)el.style.display=k==='pricing'?'':'none';});" title="Modifier">&#9998;</button>`;
        sidebarEl.style.display='';
      }else{
        sidebarEl.innerHTML=
          `<div class="auc-ad-placeholder auc-ad-placeholder--sidebar">`+
          `<button class="auc-ad-quickadd" onclick="_quickAddAd('sidebar')">+ Pub sidebar</button>`+
          `</div>`;
        sidebarEl.style.display='';
      }
    }
  }catch(e){/* silent */}
}

// Quick add ad (owner only) — inline form with file upload
window._quickAddAd=function(placement){
  const target=placement==='header'?$('#ad-header'):$('#ad-sidebar');
  if(!target)return;
  const isHeader=placement==='header';
  target.innerHTML=
    `<div class="auc-ad-quickform" style="padding:${isHeader?'12px':'10px'};display:flex;flex-direction:${isHeader?'row':'column'};flex-wrap:wrap;gap:8px;align-items:${isHeader?'flex-end':'stretch'}">`+
      `<div class="auc-pricing-form__field" style="${isHeader?'flex:1;min-width:180px':''}">`+
        `<label style="font-size:.65rem;color:var(--auc-txt3);text-transform:uppercase">Image * (jpg, png, gif, webp)</label>`+
        `<input type="file" id="qa-file-${placement}" accept="image/*" class="auc-admin-input" style="width:100%;padding:4px">`+
      `</div>`+
      `<div class="auc-pricing-form__field" style="${isHeader?'flex:1;min-width:180px':''}">`+
        `<label style="font-size:.65rem;color:var(--auc-txt3);text-transform:uppercase">URL lien (optionnel)</label>`+
        `<input type="url" id="qa-link-${placement}" class="auc-admin-input" style="width:100%" placeholder="https://...">`+
      `</div>`+
      `<div style="display:flex;gap:6px">`+
        `<button class="auc-btn auc-btn--gold auc-btn--sm" id="qa-submit-${placement}" onclick="_submitQuickAd('${placement}')">Ajouter</button>`+
        `<button class="auc-btn auc-btn--outline auc-btn--sm" onclick="_loadAdZones()">Annuler</button>`+
      `</div>`+
      `<div id="qa-preview-${placement}" style="display:none;margin-top:4px"><img style="max-height:60px;border-radius:4px" id="qa-preview-img-${placement}"></div>`+
    `</div>`;
  // Preview on file select
  const fileInput=$('#qa-file-'+placement);
  if(fileInput)fileInput.addEventListener('change',function(){
    const f=this.files[0];
    if(!f)return;
    const prev=$('#qa-preview-'+placement);
    const img=$('#qa-preview-img-'+placement);
    if(prev&&img){img.src=URL.createObjectURL(f);prev.style.display='';}
  });
};

window._submitQuickAd=async function(placement){
  const fileInput=$('#qa-file-'+placement);
  const linkInput=$('#qa-link-'+placement);
  const btn=$('#qa-submit-'+placement);
  if(!fileInput||!fileInput.files[0]){toast('Sélectionne une image','error');return;}
  if(btn){btn.disabled=true;btn.textContent='Upload...';}

  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);

  // 1. Upload image
  const formData=new FormData();
  formData.append('image',fileInput.files[0]);
  const uploadHeaders={};
  if(csrf)uploadHeaders['X-CSRF-Token']=decodeURIComponent(csrf[1]);
  try{
    const uploadRes=await fetch('/api/ads/upload',{method:'POST',credentials:'same-origin',headers:uploadHeaders,body:formData});
    const uploadData=await uploadRes.json();
    if(uploadData.error){toast(uploadData.error,'error');if(btn){btn.disabled=false;btn.textContent='Ajouter';}return;}
    const imageUrl=uploadData.url;

    // 2. Create ad
    const link=(linkInput?linkInput.value:'').trim()||null;
    const jsonHeaders={'Content-Type':'application/json'};
    if(csrf)jsonHeaders['X-CSRF-Token']=decodeURIComponent(csrf[1]);
    const createRes=await fetch('/api/ads/admin',{
      method:'POST',credentials:'same-origin',headers:jsonHeaders,
      body:JSON.stringify({placement,image_url:imageUrl,link_url:link,title:'Pub '+placement,advertiser:'Owner',is_active:1})
    });
    const createData=await createRes.json();
    if(createData.error){toast(createData.error,'error');if(btn){btn.disabled=false;btn.textContent='Ajouter';}return;}
    toast('Pub ajoutée !','success');
    _loadAdZones();
  }catch(e){toast('Erreur upload','error');if(btn){btn.disabled=false;btn.textContent='Ajouter';}}
};

// Quick remove ad (owner only)
window._quickRemoveAd=async function(id){
  if(!confirm('Supprimer cette pub ?'))return;
  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  const headers={};
  if(csrf)headers['X-CSRF-Token']=decodeURIComponent(csrf[1]);
  try{
    await fetch('/api/ads/admin/'+id,{method:'DELETE',headers,credentials:'same-origin'});
    toast('Pub supprimée','success');
    _loadAdZones();
  }catch(e){toast('Erreur','error');}
};

// ── Admin: ads CRUD ──
var _adEditId=null;

async function loadAdminAds(){
  try{
    const data=await fetch('/api/ads/admin',{credentials:'same-origin'}).then(r=>r.json());
    _adItems=data.data||[];
    _renderAdAdminTable();
  }catch(e){}
}

function _renderAdAdminTable(){
  const tbody=$('#ad-admin-tbody');
  if(!tbody)return;
  tbody.innerHTML='';
  _adItems.forEach(item=>{
    const exp=item.expires_at?new Date(item.expires_at).toLocaleDateString('fr'):'—';
    const tr=document.createElement('tr');
    tr.innerHTML=
      `<td>${item.placement==='header'?'Header':'Sidebar'}</td>`+
      `<td>${_esc(item.title||'—')}</td>`+
      `<td>${_esc(item.advertiser||'—')}</td>`+
      `<td>${exp}</td>`+
      `<td>${item.clicks||0}</td>`+
      `<td>${item.impressions||0}</td>`+
      `<td style="color:var(${item.is_active?'--auc-accent':'--auc-red'})">${item.is_active?'Actif':'Inactif'}</td>`+
      `<td class="auc-pricing-table__actions"><button onclick="_editAd(${item.id})">Éditer</button><button class="del" onclick="_deleteAd(${item.id})">Suppr</button></td>`;
    tbody.appendChild(tr);
  });
}

function _resetAdForm(){
  _adEditId=null;
  ['ad-id','ad-title','ad-image-url','ad-link-url','ad-advertiser','ad-expires'].forEach(id=>{const e=$('#'+id);if(e)e.value='';});
  const f=$('#ad-image-file');if(f)f.value='';
  const prev=$('#ad-image-preview');if(prev){prev.style.display='none';prev.src='';}
  const p=$('#ad-placement');if(p)p.value='header';
  const a=$('#ad-active');if(a)a.value='1';
  const s=$('#ad-submit');if(s){s.textContent='Ajouter';s.disabled=false;}
}

window._editAd=function(id){
  const item=_adItems.find(i=>i.id===id);
  if(!item)return;
  _adEditId=id;
  $('#ad-id').value=id;
  $('#ad-placement').value=item.placement;
  $('#ad-title').value=item.title||'';
  $('#ad-image-url').value=item.image_url||'';
  $('#ad-link-url').value=item.link_url||'';
  $('#ad-advertiser').value=item.advertiser||'';
  if(item.expires_at)$('#ad-expires').value=item.expires_at.slice(0,16);
  $('#ad-active').value=item.is_active?'1':'0';
  $('#ad-submit').textContent='Modifier';
  // Show current image preview
  const prev=$('#ad-image-preview');
  if(prev&&item.image_url){prev.src=item.image_url;prev.style.display='';}
};

window._deleteAd=async function(id){
  if(!confirm('Supprimer cette annonce ?'))return;
  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  const headers={};
  if(csrf)headers['X-CSRF-Token']=decodeURIComponent(csrf[1]);
  try{
    const r=await fetch('/api/ads/admin/'+id,{method:'DELETE',headers,credentials:'same-origin'});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast('Annonce supprimée','success');
    await loadAdminAds();
    _loadAdZones();
  }catch(e){toast('Erreur réseau','error');}
};

async function _handleAdSubmit(e){
  e.preventDefault();
  const btn=$('#ad-submit');
  const fileInput=$('#ad-image-file');
  const csrf=document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  let imageUrl=$('#ad-image-url').value.trim();

  // Upload file if selected
  if(fileInput&&fileInput.files&&fileInput.files[0]){
    if(btn){btn.disabled=true;btn.textContent='Upload...';}
    const formData=new FormData();
    formData.append('image',fileInput.files[0]);
    const uploadHeaders={};
    if(csrf)uploadHeaders['X-CSRF-Token']=decodeURIComponent(csrf[1]);
    try{
      const uRes=await fetch('/api/ads/upload',{method:'POST',credentials:'same-origin',headers:uploadHeaders,body:formData});
      const uData=await uRes.json();
      if(uData.error){toast(uData.error,'error');if(btn){btn.disabled=false;btn.textContent=_adEditId?'Modifier':'Ajouter';}return;}
      imageUrl=uData.url;
    }catch(ex){toast('Erreur upload','error');if(btn){btn.disabled=false;btn.textContent=_adEditId?'Modifier':'Ajouter';}return;}
  }

  if(!imageUrl){toast('Image requise (upload ou URL)','error');return;}

  const body={
    placement:$('#ad-placement').value,
    title:$('#ad-title').value.trim()||null,
    image_url:imageUrl,
    link_url:$('#ad-link-url').value.trim()||null,
    advertiser:$('#ad-advertiser').value.trim()||null,
    expires_at:$('#ad-expires').value||null,
    is_active:parseInt($('#ad-active').value)
  };

  const headers={'Content-Type':'application/json'};
  if(csrf)headers['X-CSRF-Token']=decodeURIComponent(csrf[1]);

  const url=_adEditId?'/api/ads/admin/'+_adEditId:'/api/ads/admin';
  const method=_adEditId?'PUT':'POST';
  if(btn){btn.disabled=true;btn.textContent='Envoi...';}
  try{
    const r=await fetch(url,{method,headers,body:JSON.stringify(body),credentials:'same-origin'});
    const d=await r.json();
    if(d.error){toast(d.error,'error');if(btn){btn.disabled=false;btn.textContent=_adEditId?'Modifier':'Ajouter';}return;}
    toast(_adEditId?'Annonce modifiée':'Annonce créée','success');
    _resetAdForm();
    await loadAdminAds();
    _loadAdZones();
  }catch(ex){toast('Erreur réseau','error');if(btn){btn.disabled=false;btn.textContent=_adEditId?'Modifier':'Ajouter';}}
}

/* ═══════════════ IMAGE DEDUP ═══════════════ */

async function loadDedupResults(){
  const results=$('#dedup-results'),empty=$('#dedup-empty'),status=$('#dedup-status');
  if(!results)return;
  if(!session?.is_manager)return;
  results.innerHTML='<div class="auc-empty" style="opacity:.6">Chargement...</div>';
  if(empty)empty.style.display='none';
  if(status)status.style.display='none';
  try{
    const r=await fetch('/api/auctions/image-dedup',{credentials:'same-origin'});
    const d=await r.json();
    if(d.error){results.innerHTML=`<div class="auc-empty">${d.error}</div>`;return;}
    const badge=$('#dedup-tab-badge');
    if(badge){
      if(d.duplicates&&d.duplicates.length>0){badge.textContent=d.duplicates.length;badge.style.display='';}
      else badge.style.display='none';
    }
    if(!d.duplicates||d.duplicates.length===0){
      results.innerHTML='';
      if(empty)empty.style.display='';
      if(status){
        status.style.display='';
        status.style.background='var(--auc-green,#2d7a3a)22';
        status.style.color='var(--auc-green,#4ade80)';
        status.innerHTML=`<b>${d.total_images||0}</b> images indexees &mdash; aucun doublon detecte`;
      }
      return;
    }
    const active=d.duplicates.filter(x=>!x.dismissed);
    const dismissed=d.dismissed_count||d.duplicates.filter(x=>x.dismissed).length;
    if(status){
      status.style.display='';
      status.style.background=active.length?'var(--auc-red,#dc2626)22':'var(--auc-green,#2d7a3a)22';
      status.style.color=active.length?'var(--auc-red,#f87171)':'var(--auc-green,#4ade80)';
      status.innerHTML=`<b>${active.length}</b> doublon(s) a verifier sur <b>${d.total_images}</b> images`
        +(dismissed?` &mdash; <span style="opacity:.7">${dismissed} verifie(s)</span>`:'');
    }
    results.innerHTML=_renderDedupTable(d.duplicates);
  }catch(e){
    console.error('loadDedupResults',e);
    results.innerHTML='<div class="auc-empty">Erreur reseau</div>';
  }
}

function _renderDedupTable(dupes){
  const typeLabels={exact:'Copie exacte',near_duplicate:'Quasi-identique',suspicious:'Suspicieux (crop?)'};
  const typeColors={exact:'#ef4444',near_duplicate:'#f97316',suspicious:'#eab308'};
  const hasDismi=dupes.some(d=>d.dismissed);
  let html=hasDismi?`<div style="margin-bottom:8px"><label style="font-size:.82rem;cursor:pointer;user-select:none"><input type="checkbox" id="dedup-show-dismissed" style="margin-right:4px"> Afficher les ${dupes.filter(d=>d.dismissed).length} verifie(s)</label></div>`:'';
  html+=`<table class="auc-pricing-table" style="font-size:.82rem">
    <thead><tr><th style="width:30px"></th><th>Image 1</th><th>Enchere 1</th><th>Image 2</th><th>Enchere 2</th><th>Type</th><th>Dist.</th><th></th></tr></thead><tbody>`;
  for(let i=0;i<dupes.length;i++){
    const d=dupes[i];
    const col=typeColors[d.match_type]||'#888';
    const label=typeLabels[d.match_type]||d.match_type;
    const img1Url=`/api/auctions/chat/image/${encodeURIComponent(d.image_1)}`;
    const img2Url=`/api/auctions/chat/image/${encodeURIComponent(d.image_2)}`;
    const dimStyle=d.dismissed?'opacity:.4':'';
    const hideStyle=d.dismissed?'style="display:none"':'';
    html+=`<tr class="dedup-row ${d.dismissed?'dedup-dismissed':''}" ${hideStyle} data-idx="${i}" ${dimStyle?`style="${dimStyle}"`:''}>
      <td><input type="checkbox" class="dedup-check" data-idx="${i}" ${d.dismissed?'checked':''} title="${d.dismissed?'Marquer non-verifie':'Marquer verifie'}"></td>
      <td><a href="${img1Url}" target="_blank" style="color:var(--auc-accent)">${d.image_1.substring(0,12)}...</a></td>
      <td><code style="font-size:.75rem">${_escHtml(d.auction_1)}</code></td>
      <td><a href="${img2Url}" target="_blank" style="color:var(--auc-accent)">${d.image_2.substring(0,12)}...</a></td>
      <td><code style="font-size:.75rem">${_escHtml(d.auction_2)}</code></td>
      <td><span style="color:${col};font-weight:600">${label}</span></td>
      <td style="text-align:center">${d.combined_distance.toFixed(1)}</td>
      <td><button class="auc-btn auc-btn--gold auc-btn--sm" onclick="window._openDedupCompare(${i})">Comparer</button></td>
    </tr>`;
  }
  html+='</tbody></table>';
  window._dedupDupes=dupes;
  // Bind events after render
  setTimeout(()=>{
    // Checkboxes
    $$('.dedup-check').forEach(cb=>cb.addEventListener('change',async function(){
      const idx=parseInt(this.dataset.idx);
      const d=window._dedupDupes[idx];if(!d)return;
      const dismiss=this.checked;
      const row=this.closest('tr');
      try{
        const method=dismiss?'POST':'DELETE';
        const r=await fetch('/api/auctions/image-dedup/dismiss',{
          method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
          credentials:'same-origin',
          body:JSON.stringify({image_1:d.image_1,image_2:d.image_2}),
        });
        const res=await r.json();
        if(res.error){toast(res.error,'error');this.checked=!dismiss;return;}
        d.dismissed=dismiss;
        if(dismiss){
          row.style.opacity='.4';
          row.classList.add('dedup-dismissed');
          const showCb=$('#dedup-show-dismissed');
          if(showCb&&!showCb.checked)row.style.display='none';
        }else{
          row.style.opacity='';
          row.classList.remove('dedup-dismissed');
        }
        // Update status counts
        const active=window._dedupDupes.filter(x=>!x.dismissed).length;
        const dismi=window._dedupDupes.filter(x=>x.dismissed).length;
        const status=$('#dedup-status');
        if(status){
          status.style.background=active?'var(--auc-red,#dc2626)22':'var(--auc-green,#2d7a3a)22';
          status.style.color=active?'var(--auc-red,#f87171)':'var(--auc-green,#4ade80)';
          const total=$('#dedup-status b');
          status.innerHTML=`<b>${active}</b> doublon(s) a verifier`+(dismi?` — <span style="opacity:.7">${dismi} verifie(s)</span>`:'');
        }
      }catch(e){toast('Erreur réseau','error');this.checked=!dismiss;}
    }));
    // Show/hide dismissed toggle
    const showCb=$('#dedup-show-dismissed');
    if(showCb)showCb.addEventListener('change',function(){
      $$('.dedup-dismissed').forEach(r=>{r.style.display=this.checked?'':'none';});
    });
  },50);
  return html;
}

function _escHtml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}

window._openDedupCompare=async function(idx){
  const d=window._dedupDupes?.[idx];if(!d)return;
  const container=$('#dedup-results');if(!container)return;

  // Show compare panel below table
  let panel=$('#dedup-compare');
  if(!panel){panel=document.createElement('div');panel.id='dedup-compare';container.parentNode.appendChild(panel);}

  panel.innerHTML=`<div style="margin-top:16px;padding:16px;border:1px solid var(--auc-border2);border-radius:8px;background:var(--auc-bg2)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h3 style="margin:0">Comparaison</h3>
      <button class="auc-btn auc-btn--outline auc-btn--sm" onclick="$('#dedup-compare').innerHTML=''">Fermer</button>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px" id="dedup-compare-grid">
      <div id="dedup-cmp-left"><div class="auc-empty" style="opacity:.6">Chargement...</div></div>
      <div id="dedup-cmp-right"><div class="auc-empty" style="opacity:.6">Chargement...</div></div>
    </div>
  </div>`;
  panel.scrollIntoView({behavior:'smooth',block:'start'});

  // Load both auctions in parallel
  const [a1,a2]=await Promise.all([
    _loadDedupAuction(d.auction_1,d.image_1).catch(()=>null),
    _loadDedupAuction(d.auction_2,d.image_2).catch(()=>null),
  ]);
  $('#dedup-cmp-left').innerHTML=a1||'<div class="auc-empty">Enchère introuvable</div>';
  $('#dedup-cmp-right').innerHTML=a2||'<div class="auc-empty">Enchère introuvable</div>';
}

async function _loadDedupAuction(auctionId,imageFilename){
  const imgUrl=`/api/auctions/chat/image/${encodeURIComponent(imageFilename)}`;

  // Try to load auction details
  let auc=null;
  try{auc=await api('/api/auctions/'+encodeURIComponent(auctionId));}catch(_){}

  // Try to load chat
  let chatMsgs=[];
  try{
    const chatData=await api('/api/auctions/'+encodeURIComponent(auctionId)+'/chat?limit=30');
    chatMsgs=chatData?.messages||chatData||[];
  }catch(_){}

  // Try to load bid history
  let bids=[];
  try{
    const bidData=await api('/api/auctions/'+encodeURIComponent(auctionId)+'/bids');
    bids=bidData?.bids||bidData||[];
  }catch(_){}

  // Build HTML
  let html=`<div style="border:1px solid var(--auc-border);border-radius:6px;overflow:hidden">`;

  // Image — use this.src to avoid any template injection in onclick
  html+=`<div style="background:#111;text-align:center;padding:8px">
    <img src="${imgUrl}" style="max-width:100%;max-height:200px;border-radius:4px;cursor:pointer" onclick="window.open(this.src,'_blank','noopener,noreferrer')" alt="preuve">
  </div>`;

  // Auction info
  if(auc){
    const statusCol=auc.status==='ACTIVE'?'#4ade80':auc.status==='ENDED'?'#f87171':'#888';
    html+=`<div style="padding:10px;font-size:.82rem">
      <div style="font-weight:700;font-size:.95rem;margin-bottom:6px">${_escHtml(auc.title||auctionId)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 12px">
        <div>Statut: <span style="color:${statusCol};font-weight:600">${auc.status||'?'}</span></div>
        <div>Mise actuelle: <b>${(auc.current_bid||0).toLocaleString()} $</b></div>
        <div>Vendeur: <b>${_escHtml(auc.creator_name||auc.creator_id||'?')}</b></div>
        <div>Acheteur: <b>${_escHtml(auc.bidder_name||auc.current_bidder_id||'aucun')}</b></div>
        <div>Enchères: <b>${auc.total_bids||0}</b></div>
        <div>ID: <code>${_escHtml(auctionId)}</code></div>
      </div>
    </div>`;
  }else{
    html+=`<div style="padding:10px;font-size:.82rem">
      <div style="font-weight:700;margin-bottom:4px">ID: <code>${_escHtml(auctionId)}</code></div>
      <div style="color:var(--auc-txt3)">Details enchère non disponibles (archivée ou request)</div>
    </div>`;
  }

  // Bid history (last 10)
  if(bids.length>0){
    html+=`<div style="border-top:1px solid var(--auc-border);padding:8px 10px">
      <div style="font-weight:600;font-size:.8rem;margin-bottom:4px">Dernières enchères</div>
      <div style="max-height:120px;overflow-y:auto;font-size:.78rem">`;
    for(const b of bids.slice(0,10)){
      const t=b.created_at?new Date(b.created_at*1000||b.created_at).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
      html+=`<div style="display:flex;justify-content:space-between;padding:2px 0;border-bottom:1px solid var(--auc-border)">
        <span>${_escHtml(b.bidder_name||b.bidder_id||'?')}</span>
        <span><b>${(b.amount||0).toLocaleString()} $</b> <span style="color:var(--auc-txt3);font-size:.72rem">${t}</span></span>
      </div>`;
    }
    html+=`</div></div>`;
  }

  // Chat (last 15)
  if(chatMsgs.length>0){
    html+=`<div style="border-top:1px solid var(--auc-border);padding:8px 10px">
      <div style="font-weight:600;font-size:.8rem;margin-bottom:4px">Chat (${chatMsgs.length} msg)</div>
      <div style="max-height:200px;overflow-y:auto;font-size:.78rem">`;
    const sorted=[...chatMsgs].sort((a,b)=>(a.id||0)-(b.id||0));
    for(const m of sorted.slice(-15)){
      const t=m.created_at?new Date(m.created_at).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
      let msgHtml=`<div style="padding:3px 0;border-bottom:1px solid var(--auc-border)">
        <span style="font-weight:600;color:var(--auc-accent)">${_escHtml(m.username||'?')}</span>
        <span style="color:var(--auc-txt3);font-size:.7rem;margin-left:4px">${t}</span>`;
      if(m.content)msgHtml+=`<div>${_escHtml(m.content)}</div>`;
      if(m.image_filename)msgHtml+=`<img src="/api/auctions/chat/image/${encodeURIComponent(m.image_filename)}" style="max-width:100%;max-height:100px;border-radius:4px;margin-top:2px;cursor:pointer" onclick="window.open(this.src,'_blank')">`;
      msgHtml+=`</div>`;
      html+=msgHtml;
    }
    html+=`</div></div>`;
  }else{
    html+=`<div style="border-top:1px solid var(--auc-border);padding:8px 10px;font-size:.78rem;color:var(--auc-txt3)">Aucun message chat</div>`;
  }

  // Open auction button
  if(auc){
    html+=`<div style="padding:8px 10px;border-top:1px solid var(--auc-border);text-align:center">
      <button class="auc-btn auc-btn--outline auc-btn--sm" onclick="closeModal();openModal('${_escHtml(auctionId)}')">Ouvrir l'enchère</button>
    </div>`;
  }

  html+=`</div>`;
  return html;
}

/* ─── Forensics (EXIF + ELA + AI detection) ─── */

async function loadForensicsResults(){
  if(!session?.is_manager)return;
  const results=$('#forensics-results'),empty=$('#forensics-empty'),badge=$('#forensics-tab-badge');
  if(!results)return;
  const filterEl=$('#forensics-filter');
  const decision=(filterEl&&filterEl.value)||'FLAGGED';
  results.innerHTML='<div class="auc-empty">Chargement...</div>';
  if(empty)empty.style.display='none';
  try{
    const r=await fetch(`/api/auctions/forensics?decision=${encodeURIComponent(decision)}&limit=100`,{credentials:'same-origin'});
    const d=await r.json();
    const images=d.images||[];
    if(images.length===0){
      results.innerHTML='';
      if(empty)empty.style.display='';
      if(badge)badge.style.display='none';
      return;
    }
    if(badge&&decision==='FLAGGED'){badge.style.display='';badge.textContent=images.length;}
    results.innerHTML=images.map(renderForensicsItem).join('');
    results.querySelectorAll('[data-forensic-action]').forEach(btn=>{
      btn.addEventListener('click',async()=>{
        const filename=btn.dataset.filename;
        const action=btn.dataset.forensicAction;  // 'OK' or 'FRAUD'
        if(!filename||!action)return;
        if(action==='FRAUD'&&!confirm(`Confirmer fraude pour ${filename} ? L'image sera supprimée.`))return;
        btn.disabled=true;
        try{
          const rr=await fetch('/api/auctions/forensics/review',{
            method:'POST',
            headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
            credentials:'same-origin',
            body:JSON.stringify({filename,decision:action}),
          });
          const dd=await rr.json();
          if(dd.ok){
            toast(action==='FRAUD'?'Image supprimée':'Image validée','success');
            loadForensicsResults();
          }else{
            toast(dd.error||'Erreur','error');
            btn.disabled=false;
          }
        }catch(e){
          toast('Erreur réseau','error');
          btn.disabled=false;
        }
      });
    });
  }catch(e){
    console.error('loadForensicsResults',e);
    results.innerHTML='<div class="auc-empty">Erreur chargement</div>';
  }
}

function renderForensicsItem(img){
  const total=img.total_score||0;
  const color=total>=70?'#ff4757':(total>=45?'#ffa502':'#2ed573');
  const flags=img.exif_flags||{};
  const badges=[];
  if(img.exif_ai_tag)badges.push(`<span class="forn-badge forn-badge--ai">AI: ${img.exif_ai_tag}</span>`);
  if(flags.has_ai_signature)badges.push(`<span class="forn-badge forn-badge--ai">EXIF AI</span>`);
  if(flags.has_edit_software)badges.push(`<span class="forn-badge forn-badge--edit">${img.exif_software||'Edit'}</span>`);
  if(flags.stripped)badges.push(`<span class="forn-badge forn-badge--strip">EXIF stripp\u00e9</span>`);
  const dec=img.decision||'?';
  const decColor=dec==='FRAUD'?'#ff4757':(dec==='OK'?'#2ed573':(dec==='FLAGGED'?'#ffa502':'#8e8e93'));
  const displayName=img.discord_name||img.user_id||'Inconnu';
  const avatarUrl=img.avatar_url||`https://cdn.discordapp.com/embed/avatars/${(img.user_id||0)%5}.png`;
  return `<div class="forn-card">
    <div class="forn-card__img">
      <img src="/api/auctions/chat/image/${img.filename}" loading="lazy" alt="" onerror="this.parentElement.innerHTML='<div style=padding:20px;color:var(--auc-txt3);font-size:.75rem>Image indisponible</div>'">
    </div>
    <div class="forn-card__body">
      <div class="forn-card__header">
        <div class="forn-card__score" style="background:${color}">${total}</div>
        <div class="forn-card__meta">
          <div class="forn-card__user-info">
            <img src="${avatarUrl}" class="forn-card__avatar" alt="">
            <span class="forn-card__username">${displayName}</span>
            <span class="forn-card__decision" style="color:${decColor}">${dec}</span>
          </div>
          <div class="forn-card__filename">${img.filename} · ${img.source||''}</div>
        </div>
      </div>
      <div class="forn-card__scores">
        <div><span>M\u00e9tadonn\u00e9es</span><b>${flags.has_ai_signature?90:(flags.has_edit_software?50:(flags.stripped?20:0))}</b></div>
        <div><span>Retouche</span><b>${img.ela_score||0}</b><small>${img.ela_hotspots||0} zone${(img.ela_hotspots||0)>1?'s':''}</small></div>
        <div><span>IA g\u00e9n\u00e9r\u00e9e</span><b>${img.ai_score||0}</b><small>${img.ai_provider||''}</small></div>
      </div>
      <div class="forn-card__badges">${badges.join('')||'<span class="forn-badge forn-badge--none">aucun flag</span>'}</div>
      <div class="forn-card__actions">
        <button class="auc-btn auc-btn--outline auc-btn--sm" data-forensic-action="OK" data-filename="${img.filename}">\u2713 Valider</button>
        <button class="auc-btn auc-btn--danger auc-btn--sm" data-forensic-action="FRAUD" data-filename="${img.filename}">\u2717 Fraude</button>
      </div>
    </div>
  </div>`;
}

// ── Ratings / Notes vendeurs ──────────────────────────────────────────
async function loadRatingsResults(){
  const results=$('#ratings-results');
  const stats=$('#ratings-stats');
  const empty=$('#ratings-empty');
  if(!results)return;
  results.innerHTML='<div class="auc-empty">Chargement...</div>';
  try{
    const resp=await fetch('/api/auctions/ratings?limit=50');
    const data=await resp.json();
    if(!resp.ok){results.innerHTML=`<div class="auc-empty">${data.error||'Erreur'}</div>`;return;}

    // Stats globales + top vendeurs
    const s=data.stats||{};
    let statsHtml=`<div class="ratings-overview">
      <div class="ratings-stat-card">
        <div class="ratings-stat-card__value">${s.total_ratings||0}</div>
        <div class="ratings-stat-card__label">Notes totales</div>
      </div>
      <div class="ratings-stat-card">
        <div class="ratings-stat-card__value">\u2b50 ${s.avg_rating||'0'}</div>
        <div class="ratings-stat-card__label">Moyenne g\u00e9n\u00e9rale</div>
      </div>
    </div>`;

    // Top vendeurs
    if(s.top_vendors&&s.top_vendors.length>0){
      statsHtml+=`<h4 style="margin:16px 0 8px;color:var(--auc-txt2)">\U0001f3c6 Top vendeurs</h4><div class="ratings-top">`;
      s.top_vendors.forEach((v,i)=>{
        const medal=i===0?'\U0001f947':i===1?'\U0001f948':i===2?'\U0001f949':`${i+1}.`;
        const stars='\u2b50'.repeat(Math.round(v.avg))+'\u2606'.repeat(5-Math.round(v.avg));
        statsHtml+=`<div class="ratings-top__item">
          <span class="ratings-top__rank">${medal}</span>
          <img src="${v.avatar_url}" class="ratings-top__avatar" alt="">
          <div class="ratings-top__info">
            <span class="ratings-top__name">${v.name}</span>
            <span class="ratings-top__stars">${stars} <b>${v.avg}</b>/5 (${v.count} avis)</span>
          </div>
        </div>`;
      });
      statsHtml+='</div>';
    }
    stats.innerHTML=statsHtml;

    // Liste des avis
    const reviews=data.reviews||[];
    if(reviews.length===0){
      results.innerHTML='';
      if(empty)empty.style.display='';
      return;
    }
    if(empty)empty.style.display='none';
    results.innerHTML=reviews.map(renderRatingItem).join('');
  }catch(e){
    console.error('loadRatingsResults',e);
    results.innerHTML='<div class="auc-empty">Erreur chargement</div>';
  }
}

function renderRatingItem(r){
  const stars='\u2b50'.repeat(r.rating)+'\u2606'.repeat(5-r.rating);
  const date=r.created_at?new Date(r.created_at).toLocaleDateString('fr-FR'):'?';
  const comment=r.comment?`<div class="rating-card__comment">\u201c${r.comment}\u201d</div>`:'';
  return `<div class="rating-card">
    <div class="rating-card__stars">${stars}</div>
    <div class="rating-card__body">
      <div class="rating-card__header">
        <span class="rating-card__rated"><b>${r.rated_name}</b> not\u00e9(e) par <em>${r.rater_name}</em></span>
        <span class="rating-card__date">${date}</span>
      </div>
      ${comment}
    </div>
  </div>`;
}

async function runForensicsBackfill(){
  if(!session?.is_manager){toast('Accès refusé','error');return;}
  const btn=$('#forensics-backfill-btn');
  const results=$('#forensics-results');
  // Par défaut on force le re-scan pour appliquer la formule de scoring à jour
  const force=confirm('Re-analyser toutes les images déjà scannées ?\n\nOK = re-scan complet (applique la dernière formule)\nAnnuler = scan uniquement les nouvelles');
  if(btn){btn.disabled=true;btn.textContent='Scan en cours…';}
  if(results)results.innerHTML='<div class="auc-empty">Scan en cours… (peut prendre 30s à 2min)</div>';
  try{
    const url=`/api/auctions/forensics/backfill?limit=2000${force?'&force=1':''}`;
    const r=await fetch(url,{
      method:'POST',
      headers:{'X-CSRF-Token':csrf()},
      credentials:'same-origin',
    });
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast(`Scan: ${d.analyzed||0} analysées · ${d.flagged||0} flaggées · ${d.missing_files||0} fichiers absents`,'success');
    // Passe le filtre sur ALL si rien de flaggé pour que le user voie quand même quelque chose
    if((d.flagged||0)===0){
      const f=$('#forensics-filter');
      if(f){f.value='ALL';}
    }
    await loadForensicsResults();
  }catch(e){
    console.error('runForensicsBackfill',e);
    toast('Erreur pendant le scan','error');
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Scanner images existantes';}
  }
}

async function runDedupScan(){
  const btn=$('#dedup-scan-btn'),status=$('#dedup-status'),results=$('#dedup-results');
  if(!session?.is_manager){toast('Accès refusé','error');return;}
  if(btn){btn.disabled=true;btn.textContent='Scan en cours...';}
  if(status){
    status.style.display='';
    status.style.background='var(--auc-accent)22';
    status.style.color='var(--auc-accent)';
    status.innerHTML='Scan en cours... Indexation et comparaison de toutes les images.';
  }
  try{
    const r=await fetch('/api/auctions/image-dedup/scan',{method:'POST',headers:{'X-CSRF-Token':csrf()},credentials:'same-origin'});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    const n=d.duplicates_found||0;
    toast(n>0?`${n} doublon(s) detecte(s)!`:'Aucun doublon detecte','success');
    await loadDedupResults();
  }catch(e){
    console.error('runDedupScan',e);
    toast('Erreur pendant le scan','error');
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Lancer le scan';}
  }
}

/* ═══════════════════════════════════════════════════════════════════
   FLASH AUCTIONS — Voggt-style immersive live UI
   ═══════════════════════════════════════════════════════════════════ */

let _flashSession=null;
let _flashItem=null;
let _flashTimer=null;
let _flashSubscribed=false;
let _flashSidebarTab='bids'; // 'bids' or 'queue'

let _flashLoaded=false;
let _flashLoading=false;
async function loadFlash(){
  const el=$('#flash-content');
  if(!el)return;
  if(_flashLoading)return; // prevent concurrent loads
  _flashLoading=true;
  // Only show spinner on first load (empty content)
  if(!_flashLoaded){
    el.innerHTML='<div style="text-align:center;padding:2rem"><span class="auc-spinner-inline"></span> Chargement...</div>';
  }
  try{
    const data=await api('/api/flash/live');
    if(data&&data.session&&data.session.status==='LIVE'){
      _flashSession=data.session;
      _flashItem=data.current_item;
      renderFlashLive(el,data.session,data.current_item,data.queue||[],data.bids||[]);
      _subscribeFlash(data.session.id);
      const badge=$('#flash-live-badge');if(badge)badge.style.display='';
    }else{
      const sessions=await api('/api/flash/sessions');
      const list=sessions.sessions||sessions||[];
      renderFlashLobby(el,list);
      const badge=$('#flash-live-badge');if(badge)badge.style.display='none';
    }
    _flashLoaded=true;
  }catch(e){
    console.error('loadFlash',e);
    if(!_flashLoaded){
      el.innerHTML='<div style="text-align:center;padding:2rem;opacity:.5">Impossible de charger les enchères flash.</div>';
    }
  }finally{
    _flashLoading=false;
  }
}

/* ── Lobby (no live session) ── */
function renderFlashLobby(el,sessions){
  const open=sessions.filter(s=>s.status==='OPEN');
  const upcoming=sessions.filter(s=>s.status==='DRAFT'||s.status==='READY');
  const ended=sessions.filter(s=>s.status==='ENDED').slice(0,5);
  const isAdmin=session&&(session.is_manager||session.is_owner);

  let html=`<div class="flash-lobby">
    <div class="flash-lobby__title">Enchères Flash</div>
    <div class="flash-lobby__subtitle">Enchères ultra-rapides en temps réel. Soumettez vos items et enchérissez en direct !</div>`;

  if(!open.length&&!upcoming.length&&!ended.length&&!isAdmin){
    html+=`<div class="flash-waiting"><div class="flash-waiting__icon">&#9889;</div><div class="flash-waiting__text">Aucune session flash en cours ou à venir</div></div>`;
  }

  if(open.length){
    html+=`<div class="flash-lobby__section">
      <div class="flash-lobby__section-title"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg> Sessions ouvertes</div>`;
    html+=open.map(s=>`<div class="flash-lobby-card">
        <div class="flash-lobby-card__header">
          <div class="flash-lobby-card__title">${esc(s.title)}</div>
          <div class="flash-lobby-card__meta">${s.item_count||0} items soumis${s.scheduled_at?` &middot; Programmée le ${new Date(s.scheduled_at*1000).toLocaleDateString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}`:''}</div>
        </div>
        ${s.description?`<div class="flash-lobby-card__desc">${esc(s.description)}</div>`:''}
        <div class="flash-lobby-card__actions">
          <button class="flash-lobby-btn flash-lobby-btn--primary" onclick="_openFlashSubmit(${s.id})">Soumettre un item</button>
        </div>
      </div>`).join('');
    html+=`</div>`;
  }

  if(ended.length){
    html+=`<div class="flash-lobby__section">
      <div class="flash-lobby__section-title"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="10"/></svg> Sessions terminées</div>`;
    html+=ended.map(s=>`<div class="flash-lobby-card" style="opacity:.6">
        <div class="flash-lobby-card__header">
          <div class="flash-lobby-card__title">${esc(s.title)}</div>
          <div class="flash-lobby-card__meta">${s.sold_count||0} vendus${s.total_revenue?` &middot; ${fmtPrice(s.total_revenue)}`:''}</div>
        </div>
      </div>`).join('');
    html+=`</div>`;
  }

  if(isAdmin){
    html+=`<div class="flash-lobby__section" style="border-top:1px solid var(--auc-border);padding-top:24px">
      <div class="flash-lobby__section-title"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 15V3m0 12l-4-4m4 4l4-4M2 17l.621 2.485A2 2 0 0 0 4.561 21h14.878a2 2 0 0 0 1.94-1.515L22 17"/></svg> Administration</div>
      <div class="flash-lobby-card__actions" style="flex-wrap:wrap">
        <button class="flash-lobby-btn flash-lobby-btn--primary" onclick="_createFlashSession()">+ Créer une session</button>
      </div>
      ${sessions.filter(s=>s.status!=='ENDED').map(s=>`<div class="flash-lobby-card" style="margin-top:8px">
        <div class="flash-lobby-card__header">
          <div class="flash-lobby-card__title">${esc(s.title)} <span style="font-size:.75rem;color:var(--auc-txt3);font-weight:400">${s.status}</span></div>
          <div class="flash-lobby-card__meta">${s.scheduled_at?`Programmée : ${new Date(s.scheduled_at*1000).toLocaleDateString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}`:''}</div>
        </div>
        <div class="flash-lobby-card__actions">
          ${s.status==='DRAFT'?`<button class="flash-lobby-btn" onclick="_flashAction(${s.id},'open')">Ouvrir</button>`:''}
          ${s.status==='OPEN'?`<button class="flash-lobby-btn flash-lobby-btn--primary" onclick="_flashAction(${s.id},'start')">Lancer EN DIRECT</button>`:''}
          ${s.status==='LIVE'?`<button class="flash-lobby-btn" onclick="_flashAction(${s.id},'skip')">Skip</button><button class="flash-lobby-btn flash-lobby-btn--danger" onclick="_flashAction(${s.id},'end')">Terminer</button>`:''}
          <button class="flash-lobby-btn" onclick="_manageFlashQueue(${s.id})">File (${s.item_count||0})</button>
        </div>
      </div>`).join('')}
    </div>`;
  }

  html+=`</div>`;
  el.innerHTML=html;
}

/* ── Helpers for timer digits ── */
function _flashTimerDigits(seconds){
  const m=Math.floor(seconds/60);
  const s=Math.floor(seconds%60);
  const mm=String(m).padStart(2,'0');
  const ss=String(s).padStart(2,'0');
  return {m1:mm[0],m2:mm[1],s1:ss[0],s2:ss[1],total:seconds};
}

function _flashTimerHTML(seconds){
  const d=_flashTimerDigits(seconds);
  return `<div class="flash-timer__digit-group">
    <div class="flash-timer__digit">${d.m1}</div>
    <div class="flash-timer__digit">${d.m2}</div>
  </div>
  <div class="flash-timer__sep">:</div>
  <div class="flash-timer__digit-group">
    <div class="flash-timer__digit">${d.s1}</div>
    <div class="flash-timer__digit">${d.s2}</div>
  </div>`;
}

/* ── Quick bid amounts ── */
function _flashQuickBids(currentBid,startingPrice){
  const base=currentBid||startingPrice||0;
  const inc=Math.max(1,Math.floor(base*0.05));
  const min=base+Math.min(inc,500000);
  // Generate 3 quick options: min, +50%, +100%
  const opts=[min];
  const mid=min+Math.floor(inc*0.5);
  const high=min+inc;
  if(mid>min)opts.push(mid);
  if(high>mid)opts.push(high);
  return opts;
}

/* ── Main live view (Voggt-style) ── */
function renderFlashLive(el,sess,item,queue,bids){
  const isAdmin=session&&(session.is_manager||session.is_owner);
  const canBid=session&&session.logged_in&&item&&item.status==='ACTIVE'&&String(item.submitted_by)!==String(session.user_id);
  const cur=item?(item.currency||'$'):'$';

  let html=`<div class="flash-live">`;

  /* ── Left: Main Stage ── */
  html+=`<div class="flash-stage" id="flash-stage">`;

  // Header
  html+=`<div class="flash-header">
    <div class="flash-header__left">
      <span class="flash-live-badge"><span class="flash-live-badge__dot"></span>LIVE</span>
      <span class="flash-header__title">${esc(sess.title)}</span>
    </div>
    <div style="display:flex;align-items:center;gap:16px">
      ${queue.length>0&&item?`<span class="flash-progress">${item.queue_position||'?'} / ${queue.length+1}</span>`:''}
      <span class="flash-viewers">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        <span id="flash-viewer-count">${_onlineCount||'--'}</span>
      </span>
    </div>
  </div>`;

  if(item){
    // Product showcase
    html+=`<div class="flash-product">
      <div class="flash-product__img-wrap">
        ${item.image_filename
          ?`<img class="flash-product__img" src="/api/flash/items/${item.id}/image" alt="${esc(item.title)}">`
          :`<div class="flash-product__no-img">&#128247;</div>`}
      </div>
      <div class="flash-product__info">
        <div class="flash-product__name">${esc(item.title)}${cur!=='$'?`<span class="flash-product__currency">${esc(cur)}</span>`:''}</div>
        ${item.description?`<div class="flash-product__desc">${esc(item.description)}</div>`:''}
      </div>
    </div>`;

    // Bid panel
    html+=`<div class="flash-bid-panel">
      <div class="flash-bid-stats">
        <div class="flash-bid-current">
          <div class="flash-bid-current__label">Enchère actuelle</div>
          <div class="flash-bid-current__amount" id="flash-current-bid">${fmtPrice(item.current_bid,cur)}</div>
          <div class="flash-bid-current__bidder" id="flash-bidder">${item.bidder_name?'par '+esc(item.bidder_name):'Aucune offre'}</div>
        </div>

        <div class="flash-timer" id="flash-timer-wrap" data-end="${item.end_time||''}">
          <div class="flash-timer__label">Temps restant</div>
          <div class="flash-timer__display" id="flash-timer">
            ${item.end_time?_flashTimerHTML(Math.max(0,item.end_time-Date.now()/1000)):_flashTimerHTML(0)}
          </div>
        </div>

        <div class="flash-bid-meta">
          <div class="flash-bid-meta__start">${fmtPrice(item.starting_price,cur)}</div>
          <div class="flash-bid-meta__count">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span id="flash-bid-count">${item.total_bids||0}</span> enchère(s)
          </div>
        </div>
      </div>

      ${canBid?`
      <div class="flash-bid-actions">
        <div class="flash-bid-input-wrap">
          <input type="number" id="flash-bid-input" class="flash-bid-input" placeholder="Votre enchère..." inputmode="numeric">
        </div>
        <button id="flash-bid-btn" class="flash-bid-btn" onclick="_placeFlashBid()">Enchérir</button>
      </div>
      <div class="flash-quick-bids" id="flash-quick-bids"></div>
      <div class="flash-bid-hint" id="flash-bid-hint"></div>
      <div class="flash-bid-error" id="flash-bid-error"></div>
      `:''}
      ${!session||!session.logged_in?`<div class="flash-login-cta"><a href="/login?next=/auctions"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>Connectez-vous pour enchérir</a></div>`:''}

      ${isAdmin?`<div class="flash-admin">
        <button class="flash-admin__btn flash-admin__btn--stop" onclick="_flashAction(${sess.id},'stop')" title="Terminer l'item et vendre au meilleur enchérisseur">&#128296; Adjuger</button>
        <button class="flash-admin__btn flash-admin__btn--skip" onclick="_flashAction(${sess.id},'skip')">&#9193; Skip</button>
        <button class="flash-admin__btn flash-admin__btn--end" onclick="_flashAction(${sess.id},'end')">&#9209; Fin session</button>
      </div>`:''}
    </div>`;

  }else{
    html+=`<div class="flash-waiting">
      <div class="flash-waiting__icon">&#9889;</div>
      <div class="flash-waiting__text">En attente du prochain item...</div>
    </div>`;
  }

  html+=`</div>`; // end flash-stage

  /* ── Right: Sidebar (bids + queue) ── */
  html+=`<div class="flash-sidebar">
    <div class="flash-sidebar__tabs">
      <button class="flash-sidebar__tab ${_flashSidebarTab==='bids'?'flash-sidebar__tab--active':''}" onclick="_flashSwitchTab('bids')">Enchères</button>
      <button class="flash-sidebar__tab ${_flashSidebarTab==='queue'?'flash-sidebar__tab--active':''}" onclick="_flashSwitchTab('queue')">File (${queue.length})</button>
    </div>

    <div class="flash-feed" id="flash-bid-history" style="${_flashSidebarTab==='bids'?'':'display:none'}">
      ${(bids||[]).length?bids.map((b,i)=>`<div class="flash-feed__item ${i===0?'flash-feed__item--top':''}">
        <div class="flash-feed__avatar">${(b.username||'?')[0].toUpperCase()}</div>
        <div class="flash-feed__info">
          <div class="flash-feed__name">${esc(b.username||'?')}</div>
          <div class="flash-feed__time">${b.bid_time?fmtAgo(b.bid_time):''}</div>
        </div>
        <div class="flash-feed__amount">${fmtPrice(b.amount,cur)}</div>
      </div>`).join(''):`<div style="text-align:center;padding:32px;color:var(--auc-txt3)">Aucune enchère</div>`}
    </div>

    <div class="flash-queue" id="flash-queue" style="${_flashSidebarTab==='queue'?'':'display:none'}">
      ${queue.length?queue.map((q,i)=>`<div class="flash-queue__item">
        <div class="flash-queue__pos">${i+1}</div>
        <div class="flash-queue__thumb">${q.image_filename?`<img src="/api/flash/items/${q.id}/image" alt="">`:''}</div>
        <div class="flash-queue__info">
          <div class="flash-queue__title">${esc(q.title)}</div>
          <div class="flash-queue__price">${fmtPrice(q.starting_price,q.currency)}${q.currency&&q.currency!=='$'?' '+esc(q.currency):''}</div>
        </div>
      </div>`).join(''):`<div style="text-align:center;padding:32px;color:var(--auc-txt3)">File vide</div>`}
    </div>
  </div>`;

  html+=`</div>`; // end flash-live
  el.innerHTML=html;

  // Setup bid input & quick bids
  if(canBid&&item){
    const bidVal=item.current_bid||0;
    const inc=Math.max(1,Math.floor(bidVal*0.05));
    const minBid=bidVal+Math.min(inc,500000);
    const input=$('#flash-bid-input');
    if(input){input.value=minBid;input.min=minBid;}
    const hint=$('#flash-bid-hint');
    if(hint)hint.textContent=`Min. ${fmtPrice(minBid,cur)}`;
    // Quick bid buttons
    const qbContainer=$('#flash-quick-bids');
    if(qbContainer){
      const opts=_flashQuickBids(bidVal,item.starting_price);
      qbContainer.innerHTML=opts.map(v=>`<button class="flash-quick-bid" onclick="document.getElementById('flash-bid-input').value=${v};_placeFlashBid()">${fmtPrice(v,cur)}</button>`).join('');
    }
    if(input)input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();_placeFlashBid();}});
  }

  // Start timer
  _startFlashTimer();
}

/* ── Tab switcher ── */
function _flashSwitchTab(tab){
  _flashSidebarTab=tab;
  const bidsEl=$('#flash-bid-history');
  const queueEl=$('#flash-queue');
  const tabs=document.querySelectorAll('.flash-sidebar__tab');
  tabs.forEach(t=>t.classList.toggle('flash-sidebar__tab--active',t.textContent.trim().startsWith(tab==='bids'?'Enchères':'File')));
  if(bidsEl)bidsEl.style.display=tab==='bids'?'':'none';
  if(queueEl)queueEl.style.display=tab==='queue'?'':'none';
}
window._flashSwitchTab=_flashSwitchTab;

/* ── Timer with flip digits ── */
function _startFlashTimer(){
  clearInterval(_flashTimer);
  let _prevDigits='';
  _flashTimer=setInterval(()=>{
    const wrap=$('#flash-timer-wrap');
    const el=$('#flash-timer');
    if(!el||!wrap)return;
    const end=parseFloat(wrap.dataset.end||'0');
    if(!end)return;
    const rem=Math.max(0,end-Date.now()/1000);
    const d=_flashTimerDigits(rem);
    const key=d.m1+d.m2+d.s1+d.s2;

    // Only update DOM when digits change
    if(key!==_prevDigits){
      _prevDigits=key;
      el.innerHTML=_flashTimerHTML(rem);
    }

    // Urgency classes
    wrap.classList.toggle('flash-timer--critical',rem<=30&&rem>0);
    wrap.classList.toggle('flash-timer--warning',rem>30&&rem<=60);

    if(rem<=0){
      clearInterval(_flashTimer);
      el.innerHTML=_flashTimerHTML(0);
      loadFlash();
    }
  },200);
}

function _subscribeFlash(sessionId){
  if(_flashSubscribed)return;
  _flashSubscribed=true;
  if(ws&&ws.readyState===1)ws.send(JSON.stringify({type:'subscribe_flash',session_id:sessionId}));
}

/* ── Show in-view bid toast ── */
function _flashBidToast(username,amount,currency){
  const stage=$('#flash-stage');
  if(!stage)return;
  const t=document.createElement('div');
  t.className='flash-new-bid-toast';
  t.textContent=`${username} a enchéri ${fmtPrice(amount,currency)}`;
  stage.appendChild(t);
  setTimeout(()=>t.remove(),700);
}

// Handle flash WS events in main handleWS
const _origHandleWS=handleWS;
handleWS=function(d){
  if(d.type==='flash_item_bid'&&currentView==='flash'){
    const bidEl=$('#flash-current-bid');
    const bidderEl=$('#flash-bidder');
    const countEl=$('#flash-bid-count');
    if(bidEl){
      bidEl.textContent=fmtPrice(d.amount,d.currency);
      bidEl.classList.remove('flash-bid-bump');
      void bidEl.offsetWidth; // force reflow
      bidEl.classList.add('flash-bid-bump');
    }
    if(bidderEl)bidderEl.textContent='par '+esc(d.username||'?');
    if(countEl)countEl.textContent=String(d.total_bids||'');

    // Floating bid toast
    _flashBidToast(d.username||'?',d.amount,d.currency);

    // Add to bid feed
    const hist=$('#flash-bid-history');
    if(hist){
      // Remove "aucune enchère" placeholder
      const placeholder=hist.querySelector('div[style*="text-align:center"]');
      if(placeholder)placeholder.remove();
      // Mark previous top as normal
      const prevTop=hist.querySelector('.flash-feed__item--top');
      if(prevTop)prevTop.classList.remove('flash-feed__item--top');
      // Insert new bid at top
      const row=document.createElement('div');
      row.className='flash-feed__item flash-feed__item--top';
      row.innerHTML=`<div class="flash-feed__avatar">${(d.username||'?')[0].toUpperCase()}</div>
        <div class="flash-feed__info"><div class="flash-feed__name">${esc(d.username||'?')}</div><div class="flash-feed__time">maintenant</div></div>
        <div class="flash-feed__amount">${fmtPrice(d.amount,d.currency)}</div>`;
      hist.prepend(row);
    }

    // Update min bid input & quick bids
    if(_flashItem){
      _flashItem.current_bid=d.amount;
      _flashItem.current_bidder_id=d.user_id;
      _flashItem.bidder_name=d.username;
      _flashItem.total_bids=d.total_bids||(_flashItem.total_bids+1);
      const inc=Math.max(1,Math.floor(d.amount*0.05));
      const minBid=d.amount+Math.min(inc,500000);
      const input=$('#flash-bid-input');
      if(input){input.value=minBid;input.min=minBid;}
      const hint=$('#flash-bid-hint');
      if(hint)hint.textContent=`Min. ${fmtPrice(minBid,d.currency)}`;
      // Update quick bid buttons
      const qb=$('#flash-quick-bids');
      if(qb){
        const opts=_flashQuickBids(d.amount,_flashItem.starting_price);
        qb.innerHTML=opts.map(v=>`<button class="flash-quick-bid" onclick="document.getElementById('flash-bid-input').value=${v};_placeFlashBid()">${fmtPrice(v,d.currency)}</button>`).join('');
      }
      // Re-enable bid btn if user was outbid
      const btn=$('#flash-bid-btn');
      if(btn&&session&&session.logged_in&&String(d.user_id)!==String(session.user_id)){
        btn.disabled=false;btn.textContent='Enchérir';btn.className='flash-bid-btn';
      }
    }
    return;
  }
  if(d.type==='flash_item_started'&&currentView==='flash'){
    // Transition animation
    const stage=$('#flash-stage');
    if(stage){stage.classList.add('flash-stage--entering');setTimeout(()=>stage.classList.remove('flash-stage--entering'),600);}
    loadFlash();
    return;
  }
  if(d.type==='flash_item_stopped'&&currentView==='flash'){
    // Admin stopped the item — show sold overlay if SOLD
    const stage=$('#flash-stage');
    if(stage&&d.status==='SOLD'){
      const overlay=document.createElement('div');
      overlay.className='flash-sold-overlay';
      overlay.innerHTML=`<div class="flash-sold__hammer">&#128296;</div>
        <div class="flash-sold__text">ADJUGE !</div>
        <div class="flash-sold__details">${esc(d.bidder_name||'?')} &mdash; ${fmtPrice(d.current_bid)}</div>`;
      stage.appendChild(overlay);
    }
    toast(d.status==='SOLD'?`Adjugé à ${esc(d.bidder_name)} pour ${fmtPrice(d.current_bid)} !`:'Item non vendu (aucune enchère)',d.status==='SOLD'?'ok':'info',d.status==='SOLD'?'&#128296;':'&#9193;');
    setTimeout(()=>loadFlash(),2000);
    return;
  }
  if(d.type==='flash_item_ended'&&currentView==='flash'){
    // Show sold overlay
    const stage=$('#flash-stage');
    if(stage&&d.sold){
      const overlay=document.createElement('div');
      overlay.className='flash-sold-overlay';
      overlay.innerHTML=`<div class="flash-sold__hammer">&#128296;</div>
        <div class="flash-sold__text">VENDU !</div>
        <div class="flash-sold__details">${esc(d.winner_name||'?')} &mdash; ${fmtPrice(d.final_price,d.currency)}</div>`;
      stage.appendChild(overlay);
    }
    toast(d.sold?`Vendu à ${esc(d.winner_name)} pour ${fmtPrice(d.final_price,d.currency)} !`:'Item non vendu',d.sold?'ok':'info',d.sold?'&#128296;':'&#9193;');
    setTimeout(()=>loadFlash(),2000);
    return;
  }
  if(d.type==='flash_session_started'){
    const badge=$('#flash-live-badge');if(badge)badge.style.display='';
    toast('Enchère Flash en direct !','bid','&#9889;');
    if(currentView==='flash')loadFlash();
    return;
  }
  if(d.type==='flash_session_ended'){
    const badge=$('#flash-live-badge');if(badge)badge.style.display='none';
    _flashSubscribed=false;
    if(currentView==='flash')loadFlash();
    return;
  }
  if(d.type==='flash_countdown'&&_flashItem&&d.item_id===_flashItem.id){
    const wrap=$('#flash-timer-wrap');
    if(wrap)wrap.dataset.end=String(d.end_time||0);
    return;
  }
  _origHandleWS(d);
};

async function _placeFlashBid(){
  if(!_flashItem)return;
  const btn=$('#flash-bid-btn');
  const input=$('#flash-bid-input');
  const errEl=$('#flash-bid-error');
  const amount=parseInt(input.value,10);
  if(!amount||amount<=0){if(errEl){errEl.textContent='Montant invalide';errEl.style.display='';}return;}
  btn.disabled=true;btn.textContent='...';
  if(errEl)errEl.style.display='none';
  try{
    const r=await fetch(`/api/flash/items/${_flashItem.id}/bid`,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},body:JSON.stringify({amount})});
    const d=await r.json();
    if(!r.ok||d.success===false){
      if(errEl){errEl.textContent=d.error||'Erreur';errEl.style.display='';}
      btn.disabled=false;btn.textContent='Enchérir';
      if(d.min_bid){input.value=d.min_bid;input.min=d.min_bid;}
      return;
    }
    btn.disabled=true;btn.textContent='Meilleur enchérisseur';btn.className='flash-bid-btn flash-bid-btn--winner';
  }catch(e){
    if(errEl){errEl.textContent='Erreur réseau';errEl.style.display='';}
    btn.disabled=false;btn.textContent='Enchérir';
  }
}

async function _openFlashSubmit(sessionId){
  const overlay=document.createElement('div');
  overlay.className='flash-modal-overlay';
  overlay.innerHTML=`<div class="flash-modal">
    <div class="flash-modal__title">Soumettre un item</div>
    <label class="flash-modal__label">Nom de l'item *
      <input type="text" id="fs-title" class="flash-modal__input" placeholder="Ex: Épée en diamant P5" maxlength="200">
    </label>
    <label class="flash-modal__label">Description
      <textarea id="fs-desc" class="flash-modal__input" rows="2" placeholder="Optionnel"></textarea>
    </label>
    <label class="flash-modal__label">Prix de départ *
      <input type="number" id="fs-price" class="flash-modal__input" placeholder="1000" min="1">
    </label>
    <label class="flash-modal__label">Devise
      <select id="fs-currency" class="flash-modal__input">
        <option value="$" selected>$ (Dollars)</option>
        <option value="PB">PB (Paladium)</option>
      </select>
    </label>
    <label class="flash-modal__label">Image (optionnel)
      <input type="file" id="fs-image" class="flash-modal__input" accept="image/*">
    </label>
    <div class="flash-modal__actions">
      <button class="flash-lobby-btn" id="fs-cancel">Annuler</button>
      <button class="flash-lobby-btn flash-lobby-btn--primary" id="fs-submit">Soumettre</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('#fs-cancel').onclick=()=>overlay.remove();
  overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
  overlay.querySelector('#fs-submit').onclick=async()=>{
    const title=overlay.querySelector('#fs-title').value.trim();
    const price=overlay.querySelector('#fs-price').value.trim();
    if(!title){toast('Nom requis','error');return;}
    if(!price||parseInt(price)<=0){toast('Prix invalide','error');return;}
    const fd=new FormData();
    fd.append('title',title);
    fd.append('starting_price',price);
    fd.append('currency',overlay.querySelector('#fs-currency').value);
    const desc=overlay.querySelector('#fs-desc').value.trim();
    if(desc)fd.append('description',desc);
    const imgFile=overlay.querySelector('#fs-image').files[0];
    if(imgFile)fd.append('image',imgFile);
    try{
      const r=await fetch(`/api/flash/sessions/${sessionId}/items`,{method:'POST',headers:{'X-CSRF-Token':csrf()},body:fd});
      const d=await r.json();
      if(!r.ok||d.success===false){toast(d.error||'Erreur','error');return;}
      toast('Item soumis ! En attente d\'approbation.','ok');
      overlay.remove();
      loadFlash();
    }catch(e){toast('Erreur réseau','error');}
  };
  overlay.querySelector('#fs-title').focus();
}

async function _flashAction(sessionId,action){
  try{
    const r=await fetch(`/api/flash/sessions/${sessionId}/${action}`,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()}});
    const d=await r.json();
    if(d.error){toast(d.error,'error');return;}
    toast('OK','ok');
    loadFlash();
  }catch(e){toast('Erreur','error');}
}

async function _createFlashSession(){
  const gid=allAuctions.length?allAuctions[0].guild_id:'1468577981868937258';
  // Modal overlay
  const overlay=document.createElement('div');
  overlay.className='flash-modal-overlay';
  overlay.innerHTML=`<div class="flash-modal">
    <div class="flash-modal__title">Nouvelle session flash</div>
    <label class="flash-modal__label">Titre *
      <input type="text" id="fm-title" class="flash-modal__input" placeholder="Ex: Enchères du samedi soir" maxlength="200">
    </label>
    <label class="flash-modal__label">Description
      <textarea id="fm-desc" class="flash-modal__input" rows="2" placeholder="Optionnel"></textarea>
    </label>
    <label class="flash-modal__label">Durée par item (secondes)
      <input type="number" id="fm-duration" class="flash-modal__input" value="300" min="10" max="3600">
    </label>
    <label class="flash-modal__label">Date programmée (optionnel)
      <input type="datetime-local" id="fm-scheduled" class="flash-modal__input">
    </label>
    <div class="flash-modal__actions">
      <button class="flash-lobby-btn" id="fm-cancel">Annuler</button>
      <button class="flash-lobby-btn flash-lobby-btn--primary" id="fm-create">Créer</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('#fm-cancel').onclick=()=>overlay.remove();
  overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
  overlay.querySelector('#fm-create').onclick=async()=>{
    const title=overlay.querySelector('#fm-title').value.trim();
    if(!title){toast('Titre requis','error');return;}
    const dur=parseInt(overlay.querySelector('#fm-duration').value)||300;
    const desc=overlay.querySelector('#fm-desc').value.trim()||undefined;
    const schedInput=overlay.querySelector('#fm-scheduled').value;
    const scheduled_at=schedInput?Math.floor(new Date(schedInput).getTime()/1000):undefined;
    try{
      const r=await fetch('/api/flash/sessions',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},body:JSON.stringify({guild_id:gid,title,description:desc,item_duration:dur,scheduled_at})});
      const d=await r.json();
      if(d.error){toast(d.error,'error');return;}
      toast('Session créée !','ok');
      overlay.remove();
      loadFlash();
    }catch(e){toast('Erreur','error');}
  };
  overlay.querySelector('#fm-title').focus();
}

async function _manageFlashQueue(sessionId){
  try{
    const d=await api(`/api/flash/sessions/${sessionId}/items`);
    const items=d.items||[];
    const pending=items.filter(i=>i.status==='PENDING');
    const queued=items.filter(i=>i.status==='QUEUED').sort((a,b)=>(a.queue_position||0)-(b.queue_position||0));
    const rejected=items.filter(i=>i.status==='REJECTED');
    const sold=items.filter(i=>i.status==='SOLD');
    const unsold=items.filter(i=>i.status==='UNSOLD');

    const overlay=document.createElement('div');
    overlay.className='flash-modal-overlay';

    function renderItemCard(item, type){
      const img=item.image_filename?`<img src="/api/flash/items/${item.id}/image" class="fq-card__img">`:`<div class="fq-card__no-img">&#128247;</div>`;
      const submitter=item.submitted_by_name||item.submitted_by||'?';
      let actions='';
      if(type==='pending'){
        actions=`<div class="fq-card__actions">
          <button class="fq-btn fq-btn--approve" data-action="approve" data-id="${item.id}" title="Accepter">&#10003;</button>
          <button class="fq-btn fq-btn--reject" data-action="reject" data-id="${item.id}" title="Refuser">&#10007;</button>
        </div>`;
      }else if(type==='queued'){
        actions=`<div class="fq-card__actions"><span class="fq-card__pos">#${item.queue_position||'?'}</span></div>`;
      }
      return `<div class="fq-card fq-card--${type}" data-item-id="${item.id}">
        <div class="fq-card__thumb">${img}</div>
        <div class="fq-card__info">
          <div class="fq-card__title">${esc(item.title)}</div>
          <div class="fq-card__meta">${fmtPrice(item.starting_price,item.currency)} &middot; par ${esc(submitter)}</div>
          ${item.description?`<div class="fq-card__desc">${esc(item.description)}</div>`:''}
        </div>
        ${actions}
      </div>`;
    }

    let html=`<div class="flash-modal flash-modal--wide">
      <div class="flash-modal__header">
        <div class="flash-modal__title">Gestion de la file</div>
        <button class="flash-modal__close" id="fq-close">&times;</button>
      </div>`;

    if(pending.length){
      html+=`<div class="fq-section">
        <div class="fq-section__title"><span class="fq-badge fq-badge--pending">${pending.length}</span> En attente d'approbation</div>
        <div class="fq-list" id="fq-pending">${pending.map(i=>renderItemCard(i,'pending')).join('')}</div>
      </div>`;
    }

    html+=`<div class="fq-section">
      <div class="fq-section__title"><span class="fq-badge fq-badge--queued">${queued.length}</span> File d'attente</div>
      <div class="fq-list" id="fq-queued">${queued.length?queued.map(i=>renderItemCard(i,'queued')).join(''):'<div class="fq-empty">Aucun item en file</div>'}</div>
    </div>`;

    if(sold.length||unsold.length||rejected.length){
      html+=`<div class="fq-section fq-section--muted">
        <div class="fq-section__title">Historique</div>
        <div class="fq-list">
          ${sold.map(i=>`<div class="fq-card fq-card--sold"><div class="fq-card__info"><div class="fq-card__title">${esc(i.title)}</div><div class="fq-card__meta">Vendu ${fmtPrice(i.current_bid,i.currency)}</div></div></div>`).join('')}
          ${unsold.map(i=>`<div class="fq-card fq-card--unsold"><div class="fq-card__info"><div class="fq-card__title">${esc(i.title)}</div><div class="fq-card__meta">Non vendu</div></div></div>`).join('')}
          ${rejected.map(i=>`<div class="fq-card fq-card--rejected"><div class="fq-card__info"><div class="fq-card__title">${esc(i.title)}</div><div class="fq-card__meta">Refusé</div></div></div>`).join('')}
        </div>
      </div>`;
    }

    html+=`</div>`;
    overlay.innerHTML=html;
    document.body.appendChild(overlay);

    // Close
    overlay.querySelector('#fq-close').onclick=()=>overlay.remove();
    overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});

    // Approve / Reject buttons
    overlay.addEventListener('click',async e=>{
      const btn=e.target.closest('[data-action]');
      if(!btn)return;
      const action=btn.dataset.action;
      const itemId=btn.dataset.id;
      btn.disabled=true;
      btn.textContent='...';
      try{
        const url=action==='approve'?`/api/flash/items/${itemId}/approve`:`/api/flash/items/${itemId}/reject`;
        const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},body:JSON.stringify({})});
        const res=await r.json();
        if(res.error){toast(res.error,'error');btn.disabled=false;btn.textContent=action==='approve'?'✓':'✗';return;}
        toast(action==='approve'?'Item approuvé !':'Item refusé','ok');
        // Remove card with animation
        const card=btn.closest('.fq-card');
        if(card){card.style.transition='all .3s ease';card.style.opacity='0';card.style.transform='translateX(40px)';
          setTimeout(()=>{card.remove();
            // Update pending badge
            const pendingList=overlay.querySelector('#fq-pending');
            const badge=overlay.querySelector('.fq-badge--pending');
            if(pendingList&&badge){const remaining=pendingList.querySelectorAll('.fq-card').length;badge.textContent=remaining;if(!remaining)pendingList.closest('.fq-section').remove();}
            // Refresh queued section if approved
            if(action==='approve'){_manageFlashQueue(sessionId);overlay.remove();}
          },300);
        }
      }catch(err){toast('Erreur','error');btn.disabled=false;}
    });

  }catch(e){console.error(e);toast('Erreur','error');}
}

// Expose flash functions for inline onclick handlers
window._createFlashSession=_createFlashSession;
window._flashAction=_flashAction;
window._openFlashSubmit=_openFlashSubmit;
window._manageFlashQueue=_manageFlashQueue;
window._placeFlashBid=_placeFlashBid;

// ══════════════════════════════════════════════════════════════
//  ADMIN LOOKUP — Search taxes & images by user or auction ID
// ══════════════════════════════════════════════════════════════

async function runAdminLookup(){
  const uid=($('#lookup-user-id')||{}).value?.trim()||'';
  const aid=($('#lookup-auction-id')||{}).value?.trim()||'';
  if(!uid&&!aid){toast('Entrez un ID utilisateur ou un ID enchère','error','❌');return;}

  const results=$('#lookup-results'),empty=$('#lookup-empty'),loading=$('#lookup-loading');
  if(results)results.style.display='none';
  if(empty)empty.style.display='none';
  if(loading)loading.style.display='';

  const params=new URLSearchParams();
  if(uid)params.set('user_id',uid);
  if(aid)params.set('auction_id',aid);

  try{
    const res=await fetch(`/api/auctions/admin/lookup?${params}`,{credentials:'same-origin'});
    const d=await res.json();
    if(loading)loading.style.display='none';
    if(!res.ok){toast(d.error||'Erreur','error','❌');return;}

    const hasTaxes=(d.taxes||[]).length>0;
    const hasAuctions=(d.auctions||[]).length>0;
    const hasImages=(d.images||[]).length>0;
    const hasReqImages=(d.request_images||[]).length>0;
    const hasChatImages=(d.chat_images||[]).length>0;

    if(!hasTaxes&&!hasAuctions&&!hasImages&&!hasReqImages&&!hasChatImages){
      if(empty)empty.style.display='';
      return;
    }

    // Taxes section
    const taxSec=$('#lookup-taxes-section'),taxList=$('#lookup-taxes-list');
    if(taxSec&&taxList){
      if(hasTaxes){
        taxSec.style.display='';
        taxList.innerHTML=(d.taxes||[]).map(t=>{
          const pct=(parseFloat(t.tax_rate)*100).toFixed(1).replace(/\.0$/,'');
          return `<div class="auc-tax-row">
            <span class="auc-tax-user">${userLink(t.user_name||t.user_id,t.user_id)}</span>
            <span class="auc-tax-rate">${pct}%</span>
            <span class="auc-tax-max">plafond ${fmtPrice(t.max_tax)}</span>
            <span class="auc-tax-reason">${esc(t.reason||'—')}</span>
          </div>`;
        }).join('');
      }else{taxSec.style.display='none';}
    }

    // Auctions / finalization section
    const aucSec=$('#lookup-auctions-section'),aucTbody=$('#lookup-auctions-tbody');
    if(aucSec&&aucTbody){
      if(hasAuctions){
        aucSec.style.display='';
        aucTbody.innerHTML=(d.auctions||[]).map(a=>{
          const paid=a.tax_paid?'<span style="color:#22c55e">Oui</span>':'<span style="color:#ef4444">Non</span>';
          const dt=a.created_at?new Date(a.created_at).toLocaleDateString('fr-FR'):'—';
          return `<tr>
            <td><code>${esc(a.auction_id)}</code></td>
            <td>${esc(a.title||'—')}</td>
            <td>${userLink(a.seller_id,a.seller_id)}</td>
            <td>${userLink(a.buyer_id,a.buyer_id)}</td>
            <td>${fmtPrice(a.final_price,a.currency)}</td>
            <td>${fmtPrice(a.tax_amount,a.currency)}</td>
            <td>${paid}</td>
            <td>${dt}</td>
          </tr>`;
        }).join('');
      }else{aucSec.style.display='none';}
    }

    // Images (hashes)
    const imgSec=$('#lookup-images-section'),imgList=$('#lookup-images-list');
    if(imgSec&&imgList){
      if(hasImages){
        imgSec.style.display='';
        imgList.innerHTML=(d.images||[]).map(i=>{
          const dt=i.created_at?new Date(i.created_at).toLocaleDateString('fr-FR'):'';
          return `<div class="auc-lookup-img-card">
            <a href="/api/auctions/chat/image/${encodeURIComponent(i.filename)}" target="_blank" class="auc-lookup-img-thumb">
              <img src="/api/auctions/chat/image/${encodeURIComponent(i.filename)}" alt="" loading="lazy">
            </a>
            <div class="auc-lookup-img-meta">
              <span>Enchère: <code>${esc(i.auction_id||'—')}</code></span>
              <span>Source: ${esc(i.source||'—')}</span>
              <span>${dt}</span>
            </div>
          </div>`;
        }).join('');
      }else{imgSec.style.display='none';}
    }

    // Request images
    const reqSec=$('#lookup-reqimages-section'),reqList=$('#lookup-reqimages-list');
    if(reqSec&&reqList){
      if(hasReqImages){
        reqSec.style.display='';
        reqList.innerHTML=(d.request_images||[]).map(r=>{
          const dt=r.created_at?new Date(r.created_at).toLocaleDateString('fr-FR'):'';
          return `<div class="auc-lookup-img-card">
            <a href="/api/auctions/requests/${r.id}/image" target="_blank" class="auc-lookup-img-thumb">
              <img src="/api/auctions/requests/${r.id}/image" alt="" loading="lazy">
            </a>
            <div class="auc-lookup-img-meta">
              <span>${esc(r.title||'—')}</span>
              <span>Statut: ${esc(r.status||'—')}</span>
              <span>${dt}</span>
            </div>
          </div>`;
        }).join('');
      }else{reqSec.style.display='none';}
    }

    // Chat images
    const chatSec=$('#lookup-chatimages-section'),chatList=$('#lookup-chatimages-list');
    if(chatSec&&chatList){
      if(hasChatImages){
        chatSec.style.display='';
        chatList.innerHTML=(d.chat_images||[]).map(c=>{
          const dt=c.created_at?new Date(c.created_at).toLocaleDateString('fr-FR'):'';
          return `<div class="auc-lookup-img-card">
            <a href="/api/auctions/chat/image/${encodeURIComponent(c.image_filename)}" target="_blank" class="auc-lookup-img-thumb">
              <img src="/api/auctions/chat/image/${encodeURIComponent(c.image_filename)}" alt="" loading="lazy">
            </a>
            <div class="auc-lookup-img-meta">
              <span>User: ${userLink(c.user_id,c.user_id)}</span>
              <span>${dt}</span>
            </div>
          </div>`;
        }).join('');
      }else{chatSec.style.display='none';}
    }

    if(results)results.style.display='';
  }catch(e){
    console.error('runAdminLookup',e);
    if(loading)loading.style.display='none';
    toast('Erreur réseau','error','❌');
  }
}


/* ═══════════════ ADMIN EMBED EDITOR (Règlement / Guide) ═══════════════ */
const _embedState={rules:null,guide:null};
const _embedLoaded={rules:false,guide:false};
const _embedPreviewTarget={rules:null,guide:null};  // null = home, else section id
const _embedSectionSeq={rules:0,guide:0};
let _embedChannelsCache=null;
const _EMBED_MAX_SECTIONS=20;

function _mdEscape(s){return (s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}

/* Tiny markdown renderer covering the subset Discord supports in embed descriptions. */
function _renderDiscordMd(src){
  if(!src)return '';
  let s=_mdEscape(src);
  // Fenced code blocks ```lang\n...\n```
  s=s.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g,(_,__,code)=>`<pre><code>${code.replace(/\n/g,'&#10;')}</code></pre>`);
  // Single-backtick inline code
  s=s.replace(/`([^`\n]+)`/g,'<code>$1</code>');
  // Bold **x**
  s=s.replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  // Italic *x* or _x_
  s=s.replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<em>$2</em>');
  s=s.replace(/(^|[^_])_([^_\n]+)_/g,'$1<em>$2</em>');
  // Underline __x__
  s=s.replace(/__([^_\n]+)__/g,'<u>$1</u>');
  // Strike ~~x~~
  s=s.replace(/~~([^~\n]+)~~/g,'<s>$1</s>');
  // Links [text](url)
  s=s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>');
  // Quote lines > x
  s=s.replace(/(^|\n)&gt; ?([^\n]+)/g,'$1<blockquote>$2</blockquote>');
  // Bullet list — group consecutive lines
  s=s.replace(/((?:^|\n)(?:[-*] [^\n]+(?:\n|$))+)/g,m=>{
    const items=m.trim().split(/\n/).map(l=>l.replace(/^[-*] /,'')).map(l=>`<li>${l}</li>`).join('');
    return `\n<ul>${items}</ul>`;
  });
  // Numbered list
  s=s.replace(/((?:^|\n)(?:\d+\. [^\n]+(?:\n|$))+)/g,m=>{
    const items=m.trim().split(/\n/).map(l=>l.replace(/^\d+\. /,'')).map(l=>`<li>${l}</li>`).join('');
    return `\n<ol>${items}</ol>`;
  });
  // Paragraph breaks
  s=s.replace(/\n{2,}/g,'<br><br>').replace(/\n/g,'<br>');
  return s;
}

function _embedRoot(kind){return document.querySelector(`.auc-embed-editor[data-embed-kind="${kind}"]`);}
function _embedQ(kind,sel){const r=_embedRoot(kind);return r?r.querySelector(sel):null;}
function _embedQQ(kind,sel){const r=_embedRoot(kind);return r?r.querySelectorAll(sel):[];}

function _embedReadFieldsFromList(listEl){
  const fields=[];
  listEl.querySelectorAll('[data-embed-field-row]').forEach(row=>{
    const name=row.querySelector('[data-field-name]').value.trim();
    const value=row.querySelector('[data-field-value]').value.trim();
    const inline=row.querySelector('[data-field-inline]').checked;
    if(name||value)fields.push({name,value,inline});
  });
  return fields;
}

function _embedParseHex(s){
  const hex=(s||'#5865F2').replace('#','');
  let c=0x5865F2;
  try{c=parseInt(hex,16);if(isNaN(c))c=0x5865F2;}catch(_){}
  return c;
}

function _embedReadForm(kind){
  const home={
    title:_embedQ(kind,'[data-embed-title]').value,
    description:_embedQ(kind,'[data-embed-description]').value,
    color:_embedParseHex(_embedQ(kind,'[data-embed-color-hex]').value),
    image_url:_embedQ(kind,'[data-embed-image]').value,
    thumbnail_url:_embedQ(kind,'[data-embed-thumbnail]').value,
    footer_text:_embedQ(kind,'[data-embed-footer]').value,
    fields:_embedReadFieldsFromList(_embedQ(kind,'[data-embed-fields-list]')),
  };
  const sections=[];
  _embedQQ(kind,'[data-embed-section-card]').forEach(card=>{
    const sid=card.dataset.sectionId||'';
    const label=card.querySelector('[data-sec-label]').value.trim();
    if(!label)return;
    sections.push({
      id:sid,
      label,
      emoji:card.querySelector('[data-sec-emoji]').value.trim(),
      style:card.querySelector('[data-sec-style]').value||'secondary',
      title:card.querySelector('[data-sec-title]').value,
      description:card.querySelector('[data-sec-description]').value,
      color:_embedParseHex(card.querySelector('[data-sec-color-hex]').value),
      image_url:card.querySelector('[data-sec-image]').value,
      thumbnail_url:card.querySelector('[data-sec-thumbnail]').value,
      footer_text:card.querySelector('[data-sec-footer]').value,
      fields:_embedReadFieldsFromList(card.querySelector('[data-sec-fields-list]')),
    });
  });
  return {...home,sections};
}

function _embedFillForm(kind,data){
  if(!data)data={title:'',description:'',color:0x5865F2,image_url:'',thumbnail_url:'',footer_text:'',fields:[],sections:[]};
  _embedQ(kind,'[data-embed-title]').value=data.title||'';
  _embedQ(kind,'[data-embed-description]').value=data.description||'';
  const hex='#'+(data.color||0x5865F2).toString(16).padStart(6,'0');
  _embedQ(kind,'[data-embed-color]').value=hex;
  _embedQ(kind,'[data-embed-color-hex]').value=hex;
  _embedQ(kind,'[data-embed-image]').value=data.image_url||'';
  _embedQ(kind,'[data-embed-thumbnail]').value=data.thumbnail_url||'';
  _embedQ(kind,'[data-embed-footer]').value=data.footer_text||'';
  const fieldsList=_embedQ(kind,'[data-embed-fields-list]');
  fieldsList.innerHTML='';
  (data.fields||[]).forEach(f=>_embedAddFieldRow(fieldsList,f,()=>_embedUpdatePreview(kind)));
  const secList=_embedQ(kind,'[data-embed-sections-list]');
  secList.innerHTML='';
  (data.sections||[]).forEach(s=>_embedAddSectionCard(kind,s));
  _embedUpdateSectionsCounter(kind);
  const updateBtn=_embedQ(kind,'[data-embed-update]');
  const lastBox=_embedQ(kind,'[data-embed-last]');
  if(data.last_sent_message_id&&data.last_sent_channel_id){
    updateBtn.style.display='';
    const dt=data.last_sent_at?new Date(data.last_sent_at).toLocaleString('fr-FR'):'';
    lastBox.innerHTML=`Dernier envoi : <code>#${data.last_sent_channel_id}</code> <span>${dt}</span>`;
    lastBox.style.display='';
  }else{
    updateBtn.style.display='none';
    lastBox.style.display='none';
  }
}

function _embedAddFieldRow(listEl,f,onChange){
  f=f||{name:'',value:'',inline:false};
  const row=document.createElement('div');
  row.className='auc-embed-field-row';
  row.setAttribute('data-embed-field-row','');
  row.innerHTML=`
    <div class="auc-embed-field-row__head">
      <input type="text" data-field-name class="auc-admin-input" placeholder="Nom du champ" maxlength="256">
      <label class="auc-embed-field-row__inline"><input type="checkbox" data-field-inline> inline</label>
      <button type="button" class="auc-btn auc-btn--outline auc-btn--sm" data-field-remove>&times;</button>
    </div>
    <textarea data-field-value rows="2" class="auc-admin-input" placeholder="Valeur (markdown)" maxlength="1024"></textarea>
  `;
  listEl.appendChild(row);
  row.querySelector('[data-field-name]').value=f.name||'';
  row.querySelector('[data-field-value]').value=f.value||'';
  row.querySelector('[data-field-inline]').checked=!!f.inline;
  row.querySelector('[data-field-remove]').onclick=()=>{row.remove();if(onChange)onChange();};
  ['input','change'].forEach(ev=>row.addEventListener(ev,()=>{if(onChange)onChange();}));
}

function _embedUpdateSectionsCounter(kind){
  const c=_embedQ(kind,'[data-embed-sections-counter]');
  if(!c)return;
  const n=_embedQQ(kind,'[data-embed-section-card]').length;
  c.textContent=`${n} / ${_EMBED_MAX_SECTIONS}`;
}

function _embedGenSectionId(kind){
  _embedSectionSeq[kind]=(_embedSectionSeq[kind]||0)+1;
  return `s_${Date.now().toString(36)}_${_embedSectionSeq[kind]}`;
}

function _embedAddSectionCard(kind,s){
  s=s||{id:'',label:'',emoji:'',style:'secondary',title:'',description:'',color:0x5865F2,image_url:'',thumbnail_url:'',footer_text:'',fields:[]};
  if(!s.id)s.id=_embedGenSectionId(kind);
  const isNew=!s.label&&!s.description;
  const list=_embedQ(kind,'[data-embed-sections-list]');
  const card=document.createElement('div');
  card.className='auc-embed-section-card';
  card.setAttribute('data-embed-section-card','');
  card.dataset.sectionId=s.id;
  const hex='#'+(s.color||0x5865F2).toString(16).padStart(6,'0');
  card.innerHTML=`
    <div class="auc-embed-section-card__head" data-sec-head>
      <span class="auc-embed-section-card__num" data-sec-num>#</span>
      <span class="auc-embed-section-card__btn-preview" data-sec-btn-preview>Nouvelle section</span>
      <button type="button" class="auc-embed-section-card__iconbtn" data-sec-up title="Monter">↑</button>
      <button type="button" class="auc-embed-section-card__iconbtn" data-sec-down title="Descendre">↓</button>
      <button type="button" class="auc-embed-section-card__iconbtn auc-embed-section-card__toggle" data-sec-toggle title="Modifier">✎</button>
      <button type="button" class="auc-embed-section-card__iconbtn auc-embed-section-card__del" data-sec-del title="Supprimer">×</button>
    </div>
    <div class="auc-embed-section-card__body" data-sec-body>
      <div class="auc-embed-field">
        <label>Texte du bouton <span class="auc-embed-hint">Ce que les users voient sur le bouton Discord</span></label>
        <div class="auc-embed-labelrow">
          <input type="text" data-sec-emoji class="auc-admin-input auc-admin-input--sm" placeholder="😀" maxlength="8" title="Emoji (optionnel)">
          <input type="text" data-sec-label class="auc-admin-input auc-admin-input--wide" placeholder="Ex: Règles des enchères" maxlength="80">
        </div>
      </div>
      <div class="auc-embed-field">
        <label>Contenu affiché quand on clique <span class="auc-embed-counter" data-sec-desc-counter>0 / 4096</span></label>
        <div class="auc-embed-toolbar auc-embed-toolbar--mini">
          <button type="button" data-sec-md="bold" title="Gras">B</button>
          <button type="button" data-sec-md="italic" title="Italique"><i>I</i></button>
          <button type="button" data-sec-md="code" title="Code inline">\`</button>
          <button type="button" data-sec-md="link" title="Lien">🔗</button>
          <button type="button" data-sec-md="ul" title="Liste à puces">•</button>
        </div>
        <textarea data-sec-description rows="6" maxlength="4096" class="auc-admin-input auc-embed-desc" placeholder="Texte affiché dans l'embed Discord (markdown supporté)"></textarea>
      </div>

      <details class="auc-embed-advanced">
        <summary>Options avancées (titre, couleur, image, fields, style du bouton)</summary>
        <div class="auc-embed-advanced__body">
          <div class="auc-embed-field">
            <label>Titre (optionnel)</label>
            <input type="text" data-sec-title class="auc-admin-input auc-admin-input--wide" maxlength="256" placeholder="Grand titre en haut de l'embed">
          </div>
          <div class="auc-embed-advanced__grid">
            <div class="auc-embed-field">
              <label>Couleur de la barre</label>
              <div class="auc-embed-colorbox">
                <input type="color" data-sec-color>
                <input type="text" data-sec-color-hex class="auc-admin-input auc-admin-input--sm" maxlength="7">
              </div>
            </div>
            <div class="auc-embed-field">
              <label>Style du bouton</label>
              <select data-sec-style class="auc-admin-input">
                <option value="secondary">Gris (neutre)</option>
                <option value="primary">Bleu (principal)</option>
                <option value="success">Vert (positif)</option>
                <option value="danger">Rouge (alerte)</option>
              </select>
            </div>
          </div>
          <div class="auc-embed-field">
            <label>Image (grande)</label>
            <input type="url" data-sec-image class="auc-admin-input auc-admin-input--wide" placeholder="https://...">
          </div>
          <div class="auc-embed-field">
            <label>Miniature (petite, en haut à droite)</label>
            <input type="url" data-sec-thumbnail class="auc-admin-input auc-admin-input--wide" placeholder="https://...">
          </div>
          <div class="auc-embed-field">
            <label>Footer</label>
            <input type="text" data-sec-footer class="auc-admin-input auc-admin-input--wide" maxlength="2048">
          </div>
          <div class="auc-embed-field">
            <label>Champs inline (max 25)</label>
            <div data-sec-fields-list></div>
            <button type="button" class="auc-btn auc-btn--outline auc-btn--sm" data-sec-field-add>+ Ajouter un champ</button>
          </div>
        </div>
      </details>
    </div>
  `;
  list.appendChild(card);

  card.querySelector('[data-sec-label]').value=s.label||'';
  card.querySelector('[data-sec-emoji]').value=s.emoji||'';
  card.querySelector('[data-sec-style]').value=typeof s.style==='string'?s.style:'secondary';
  card.querySelector('[data-sec-title]').value=s.title||'';
  card.querySelector('[data-sec-color]').value=hex;
  card.querySelector('[data-sec-color-hex]').value=hex;
  card.querySelector('[data-sec-description]').value=s.description||'';
  card.querySelector('[data-sec-image]').value=s.image_url||'';
  card.querySelector('[data-sec-thumbnail]').value=s.thumbnail_url||'';
  card.querySelector('[data-sec-footer]').value=s.footer_text||'';

  const body=card.querySelector('[data-sec-body]');
  const toggleBtn=card.querySelector('[data-sec-toggle]');
  const setExpanded=(on)=>{
    body.style.display=on?'':'none';
    toggleBtn.textContent=on?'▴':'✎';
    card.classList.toggle('auc-embed-section-card--expanded',on);
  };
  // New sections open expanded so the user can start typing; existing ones stay collapsed
  setExpanded(isNew);

  const secFieldsList=card.querySelector('[data-sec-fields-list]');
  (s.fields||[]).forEach(f=>_embedAddFieldRow(secFieldsList,f,()=>_embedUpdatePreview(kind)));

  // Keep the collapsed header preview in sync with label/emoji
  const labelInput=card.querySelector('[data-sec-label]');
  const emojiInput=card.querySelector('[data-sec-emoji]');
  const numEl=card.querySelector('[data-sec-num]');
  const previewEl=card.querySelector('[data-sec-btn-preview]');
  const syncHeader=()=>{
    const idx=Array.prototype.indexOf.call(list.children,card);
    numEl.textContent='#'+(idx+1);
    const lab=labelInput.value.trim();
    const emo=emojiInput.value.trim();
    previewEl.textContent=(emo?emo+' ':'')+(lab||'Nouvelle section');
    previewEl.classList.toggle('auc-embed-section-card__btn-preview--empty',!lab);
  };
  syncHeader();

  const onChange=()=>{_embedUpdatePreview(kind);_embedRenderTabs(kind);syncHeader();};
  card.querySelectorAll('input,textarea,select').forEach(el=>{
    ['input','change'].forEach(ev=>el.addEventListener(ev,onChange));
  });

  const col=card.querySelector('[data-sec-color]');
  const colHex=card.querySelector('[data-sec-color-hex]');
  col.addEventListener('input',()=>{colHex.value=col.value;onChange();});
  colHex.addEventListener('input',()=>{
    let v=colHex.value.trim();
    if(!v.startsWith('#'))v='#'+v;
    if(/^#[0-9a-fA-F]{6}$/.test(v))col.value=v;
  });

  // Markdown toolbar (mini) wired to this card's description textarea
  const descEl=card.querySelector('[data-sec-description]');
  card.querySelectorAll('[data-sec-md]').forEach(btn=>{
    btn.addEventListener('click',e=>{
      e.preventDefault();
      const act=btn.dataset.secMd;
      if(act==='bold')return _embedWrapSelection(descEl,'**');
      if(act==='italic')return _embedWrapSelection(descEl,'*');
      if(act==='code')return _embedWrapSelection(descEl,'`');
      if(act==='link'){
        const url=prompt('URL du lien');
        if(!url)return;
        const start=descEl.selectionStart,end=descEl.selectionEnd;
        const selT=descEl.value.slice(start,end)||'texte';
        descEl.value=descEl.value.slice(0,start)+`[${selT}](${url})`+descEl.value.slice(end);
        descEl.focus();
        descEl.dispatchEvent(new Event('input',{bubbles:true}));
        return;
      }
      if(act==='ul')return _embedInsertPrefix(descEl,'- ');
    });
  });

  // Click the whole collapsed header to expand (except on its icon buttons)
  const head=card.querySelector('[data-sec-head]');
  head.addEventListener('click',e=>{
    if(e.target.closest('[data-sec-up],[data-sec-down],[data-sec-del]'))return;
    setExpanded(body.style.display==='none');
  });
  toggleBtn.onclick=e=>{
    e.stopPropagation();
    setExpanded(body.style.display==='none');
  };

  card.querySelector('[data-sec-del]').onclick=(e)=>{
    e.stopPropagation();
    if(!confirm('Supprimer cette section ?'))return;
    card.remove();
    if(_embedPreviewTarget[kind]===s.id)_embedPreviewTarget[kind]=null;
    _embedUpdateSectionsCounter(kind);
    _embedUpdatePreview(kind);
    _embedRenderTabs(kind);
    // Re-number siblings
    Array.prototype.forEach.call(list.children,(c,i)=>{
      const n=c.querySelector('[data-sec-num]');
      if(n)n.textContent='#'+(i+1);
    });
  };
  card.querySelector('[data-sec-up]').onclick=(e)=>{
    e.stopPropagation();
    const prev=card.previousElementSibling;
    if(prev&&prev.hasAttribute('data-embed-section-card'))list.insertBefore(card,prev);
    Array.prototype.forEach.call(list.children,(c,i)=>{
      const n=c.querySelector('[data-sec-num]');
      if(n)n.textContent='#'+(i+1);
    });
    _embedUpdatePreview(kind);
    _embedRenderTabs(kind);
  };
  card.querySelector('[data-sec-down]').onclick=(e)=>{
    e.stopPropagation();
    const next=card.nextElementSibling;
    if(next&&next.hasAttribute('data-embed-section-card'))list.insertBefore(next,card);
    Array.prototype.forEach.call(list.children,(c,i)=>{
      const n=c.querySelector('[data-sec-num]');
      if(n)n.textContent='#'+(i+1);
    });
    _embedUpdatePreview(kind);
    _embedRenderTabs(kind);
  };
  card.querySelector('[data-sec-field-add]').onclick=(e)=>{
    e.stopPropagation();
    _embedAddFieldRow(secFieldsList,null,()=>_embedUpdatePreview(kind));
  };
  descEl.addEventListener('input',()=>{
    const cnt=card.querySelector('[data-sec-desc-counter]');
    if(cnt)cnt.textContent=`${descEl.value.length} / 4096`;
  });
  // Initialize counter
  const cnt0=card.querySelector('[data-sec-desc-counter]');
  if(cnt0)cnt0.textContent=`${(s.description||'').length} / 4096`;
}

function _embedUpdatePreview(kind){
  const data=_embedReadForm(kind);
  const target=_embedPreviewTarget[kind];
  let view=data; // home view body
  let viewingLabel='Accueil';
  if(target){
    const s=(data.sections||[]).find(x=>x.id===target);
    if(s){view=s;viewingLabel=s.label||'Section';}
    else{_embedPreviewTarget[kind]=null;}
  }
  const pv=_embedQ(kind,'[data-embed-preview]');
  pv.querySelector('.auc-embed-preview__stripe').style.background='#'+(view.color||0x5865F2).toString(16).padStart(6,'0');
  pv.querySelector('[data-embed-pv-title]').textContent=view.title||'';
  pv.querySelector('[data-embed-pv-desc]').innerHTML=_renderDiscordMd(view.description);
  const fieldsBox=pv.querySelector('[data-embed-pv-fields]');
  fieldsBox.innerHTML='';
  (view.fields||[]).forEach(f=>{
    const el=document.createElement('div');
    el.className='auc-embed-preview__field'+(f.inline?' auc-embed-preview__field--inline':'');
    el.innerHTML=`<div class="auc-embed-preview__field-name">${_mdEscape(f.name)}</div><div class="auc-embed-preview__field-value">${_renderDiscordMd(f.value)}</div>`;
    fieldsBox.appendChild(el);
  });
  const img=pv.querySelector('[data-embed-pv-image]');
  const safeImg=view.image_url?safeUrl(view.image_url,''):'';
  if(safeImg){img.src=safeImg;img.style.display='';}else{img.removeAttribute('src');img.style.display='none';}
  const thumb=pv.querySelector('[data-embed-pv-thumb]');
  const safeThumb=view.thumbnail_url?safeUrl(view.thumbnail_url,''):'';
  if(safeThumb){thumb.src=safeThumb;thumb.style.display='';}else{thumb.removeAttribute('src');thumb.style.display='none';}
  pv.querySelector('[data-embed-pv-footer]').textContent=view.footer_text||'';
  const viewing=_embedQ(kind,'[data-embed-pv-viewing]');
  if(viewing)viewing.textContent=`— ${viewingLabel}`;
  const counter=_embedQ(kind,'[data-embed-desc-counter]');
  if(counter)counter.textContent=`${(data.description||'').length} / 4096`;

  // Button preview row
  _embedRenderPreviewButtons(kind,data);
}

function _embedRenderPreviewButtons(kind,data){
  const box=_embedQ(kind,'[data-embed-pv-buttons]');
  if(!box)return;
  box.innerHTML='';
  // Buttons are only attached to the home message. On the preview side we
  // show them regardless of which tab the admin is previewing, because on
  // Discord those buttons are static under the original embed.
  const sections=data.sections||[];
  const styleClass={1:'primary',primary:'primary',2:'secondary',secondary:'secondary',3:'success',success:'success',4:'danger',danger:'danger'};
  sections.forEach(s=>{
    if(!s.label)return;
    const cls=styleClass[s.style]||'secondary';
    const b=document.createElement('span');
    b.className='auc-embed-pv-btn auc-embed-pv-btn--'+cls;
    b.innerHTML=(s.emoji?`<span>${_mdEscape(s.emoji)}</span> `:'')+_mdEscape(s.label);
    box.appendChild(b);
  });
}

function _embedRenderTabs(kind){
  const tabsBox=_embedQ(kind,'[data-embed-pv-tabs]');
  if(!tabsBox)return;
  const data=_embedReadForm(kind);
  tabsBox.innerHTML='';
  const mkTab=(id,label,active)=>{
    const t=document.createElement('button');
    t.type='button';
    t.className='auc-embed-pv-tab'+(active?' auc-embed-pv-tab--active':'');
    t.textContent=label;
    t.onclick=()=>{_embedPreviewTarget[kind]=id;_embedUpdatePreview(kind);_embedRenderTabs(kind);};
    tabsBox.appendChild(t);
  };
  mkTab(null,'🏠 Accueil',_embedPreviewTarget[kind]===null);
  (data.sections||[]).forEach(s=>{
    if(!s.label)return;
    mkTab(s.id,s.label,_embedPreviewTarget[kind]===s.id);
  });
}

function _embedWrapSelection(textarea,before,after){
  after=after||before;
  const start=textarea.selectionStart,end=textarea.selectionEnd;
  const val=textarea.value;
  const sel=val.slice(start,end);
  const placeholder=sel||'texte';
  const wrapped=before+placeholder+after;
  textarea.value=val.slice(0,start)+wrapped+val.slice(end);
  const newStart=start+before.length;
  textarea.selectionStart=newStart;
  textarea.selectionEnd=newStart+placeholder.length;
  textarea.focus();
  textarea.dispatchEvent(new Event('input',{bubbles:true}));
}

function _embedInsertPrefix(textarea,prefix){
  const start=textarea.selectionStart,end=textarea.selectionEnd;
  const val=textarea.value;
  let lineStart=val.lastIndexOf('\n',start-1)+1;
  const lineEnd=val.indexOf('\n',end);
  const tail=lineEnd===-1?val.length:lineEnd;
  const block=val.slice(lineStart,tail);
  const lines=block.split('\n').map((l,i)=>{
    if(typeof prefix==='function')return prefix(l,i);
    return prefix+l;
  });
  textarea.value=val.slice(0,lineStart)+lines.join('\n')+val.slice(tail);
  textarea.focus();
  textarea.dispatchEvent(new Event('input',{bubbles:true}));
}

function _embedBindToolbar(kind){
  const textarea=_embedQ(kind,'[data-embed-description]');
  _embedQQ(kind,'[data-md-btn]').forEach(btn=>{
    btn.addEventListener('click',e=>{
      e.preventDefault();
      const act=btn.dataset.mdBtn;
      if(act==='bold')return _embedWrapSelection(textarea,'**');
      if(act==='italic')return _embedWrapSelection(textarea,'*');
      if(act==='underline')return _embedWrapSelection(textarea,'__');
      if(act==='strike')return _embedWrapSelection(textarea,'~~');
      if(act==='code')return _embedWrapSelection(textarea,'`');
      if(act==='codeblock')return _embedWrapSelection(textarea,'```\n','\n```');
      if(act==='link'){
        const url=prompt('URL du lien');
        if(!url)return;
        const start=textarea.selectionStart,end=textarea.selectionEnd;
        const sel=textarea.value.slice(start,end)||'texte';
        const insert=`[${sel}](${url})`;
        textarea.value=textarea.value.slice(0,start)+insert+textarea.value.slice(end);
        textarea.selectionStart=start+1;
        textarea.selectionEnd=start+1+sel.length;
        textarea.focus();
        textarea.dispatchEvent(new Event('input',{bubbles:true}));
        return;
      }
      if(act==='ul')return _embedInsertPrefix(textarea,'- ');
      if(act==='ol')return _embedInsertPrefix(textarea,(l,i)=>`${i+1}. ${l}`);
      if(act==='quote')return _embedInsertPrefix(textarea,'> ');
    });
  });
}

async function _embedLoadChannels(kind){
  const sel=_embedQ(kind,'[data-embed-channel]');
  if(!sel)return;
  if(_embedChannelsCache){
    _embedRenderChannels(sel,_embedChannelsCache);
    return;
  }
  try{
    const r=await fetch('/api/auctions/admin/text-channels',{credentials:'include'});
    const j=await r.json();
    _embedChannelsCache=j.channels||[];
    _embedRenderChannels(sel,_embedChannelsCache);
  }catch(e){console.error('loadChannels',e);}
}

function _embedRenderChannels(sel,channels){
  sel.innerHTML='<option value="">— Sélectionner un salon —</option>';
  const byCat={};
  channels.forEach(c=>{
    const k=c.category_name||'(Sans catégorie)';
    (byCat[k]=byCat[k]||[]).push(c);
  });
  Object.keys(byCat).sort().forEach(cat=>{
    const og=document.createElement('optgroup');
    og.label=cat;
    byCat[cat].forEach(c=>{
      const o=document.createElement('option');
      o.value=c.id;o.textContent='#'+c.name;
      og.appendChild(o);
    });
    sel.appendChild(og);
  });
}

async function loadEmbedEditor(kind){
  if(_embedLoaded[kind])return;
  _embedLoaded[kind]=true;

  const root=_embedRoot(kind);
  if(!root)return;

  _embedBindToolbar(kind);

  const color=_embedQ(kind,'[data-embed-color]');
  const colorHex=_embedQ(kind,'[data-embed-color-hex]');
  color.addEventListener('input',()=>{colorHex.value=color.value;_embedUpdatePreview(kind);});
  colorHex.addEventListener('input',()=>{
    let v=colorHex.value.trim();
    if(!v.startsWith('#'))v='#'+v;
    if(/^#[0-9a-fA-F]{6}$/.test(v))color.value=v;
    _embedUpdatePreview(kind);
  });

  ['[data-embed-title]','[data-embed-description]','[data-embed-image]','[data-embed-thumbnail]','[data-embed-footer]'].forEach(sel=>{
    const el=_embedQ(kind,sel);
    if(el)el.addEventListener('input',()=>_embedUpdatePreview(kind));
  });

  // Add-field button on the HOME editor (section cards have their own [data-sec-field-add])
  _embedQ(kind,'[data-embed-field-add]').addEventListener('click',()=>{
    const list=_embedQ(kind,'[data-embed-fields-list]');
    if(list.querySelectorAll('[data-embed-field-row]').length>=25){toast('Maximum 25 champs','error','⚠️');return;}
    _embedAddFieldRow(list,null,()=>_embedUpdatePreview(kind));
    _embedUpdatePreview(kind);
  });

  // Add-section button
  _embedQ(kind,'[data-embed-section-add]').addEventListener('click',()=>{
    if(_embedQQ(kind,'[data-embed-section-card]').length>=_EMBED_MAX_SECTIONS){
      toast(`Maximum ${_EMBED_MAX_SECTIONS} sections`,'error','⚠️');return;
    }
    _embedAddSectionCard(kind,null);
    _embedUpdateSectionsCounter(kind);
    _embedUpdatePreview(kind);
    _embedRenderTabs(kind);
  });

  _embedQ(kind,'[data-embed-save]').addEventListener('click',async()=>{
    const data=_embedReadForm(kind);
    try{
      const r=await fetch(`/api/auctions/admin/embeds/${kind}`,{
        method:'PUT',credentials:'include',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
        body:JSON.stringify(data),
      });
      const j=await r.json();
      if(j.success){
        _embedState[kind]=j.embed;
        _embedFillForm(kind,j.embed);
        _embedUpdatePreview(kind);
        _embedRenderTabs(kind);
        const saved=_embedQ(kind,'[data-embed-saved]');
        saved.style.display='';
        setTimeout(()=>{saved.style.display='none';},2000);
        toast('Brouillon enregistré','success','✅');
      }else{
        toast(j.error||'Erreur','error','❌');
      }
    }catch(e){console.error(e);toast('Erreur réseau','error','❌');}
  });

  _embedQ(kind,'[data-embed-send]').addEventListener('click',async()=>{
    const sel=_embedQ(kind,'[data-embed-channel]');
    const channelId=sel.value;
    if(!channelId){toast('Sélectionne un salon','error','⚠️');return;}
    // Save first to ensure we send what's on screen
    const data=_embedReadForm(kind);
    await fetch(`/api/auctions/admin/embeds/${kind}`,{
      method:'PUT',credentials:'include',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify(data),
    });
    try{
      const r=await fetch(`/api/auctions/admin/embeds/${kind}/send`,{
        method:'POST',credentials:'include',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
        body:JSON.stringify({channel_id:channelId}),
      });
      const j=await r.json();
      if(j.success){
        toast('Envoyé dans le salon','success','📤');
        // Refresh state to pick up last_sent_*
        const r2=await fetch(`/api/auctions/admin/embeds/${kind}`,{credentials:'include'});
        const j2=await r2.json();
        _embedState[kind]=j2.embed;
        _embedFillForm(kind,j2.embed);
        _embedUpdatePreview(kind);
      }else{
        toast(j.error||'Échec envoi','error','❌');
      }
    }catch(e){console.error(e);toast('Erreur réseau','error','❌');}
  });

  _embedQ(kind,'[data-embed-update]').addEventListener('click',async()=>{
    // Save first
    const data=_embedReadForm(kind);
    await fetch(`/api/auctions/admin/embeds/${kind}`,{
      method:'PUT',credentials:'include',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},
      body:JSON.stringify(data),
    });
    try{
      const r=await fetch(`/api/auctions/admin/embeds/${kind}/update`,{
        method:'POST',credentials:'include',
        headers:{'X-CSRF-Token':csrf()},
      });
      const j=await r.json();
      if(j.success)toast('Message mis à jour','success','✏️');
      else toast(j.error||'Échec update','error','❌');
    }catch(e){console.error(e);toast('Erreur réseau','error','❌');}
  });

  // Initial fetch
  try{
    const r=await fetch(`/api/auctions/admin/embeds/${kind}`,{credentials:'include'});
    const j=await r.json();
    _embedState[kind]=j.embed;
    _embedFillForm(kind,j.embed);
    _embedUpdatePreview(kind);
    _embedRenderTabs(kind);
  }catch(e){console.error(e);}

  _embedLoadChannels(kind);
}

})();
