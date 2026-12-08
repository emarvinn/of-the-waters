// Of the Waters: session link (window.OTWSession), the bridge between the website's live session (Session page, table
// game_sessions) and the session mode of the starmap and hex map (requested by the hex map chat, 2026-12-08). The maps
// follow the live session and its in-game clock; the running GM sets the clock from either map and every viewer sees it.
// Where this file isn't loaded (the claude.ai artifacts, the vault's offline edition) the maps use their local Session switch.
// Database rules: supabase/setup.sql (game_sessions, runs_session(); clock column). Parameter register: supabase/README.md.
// Line notes: syntax reference, then the line's role.
(function(){
  if(window.OTWSession)return;
  // the Supabase project's address and publishable key (public by design; the database rules decide what each login may do).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co',SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // ROOT = the site's root, from this script's own address (document.currentScript, MDN).
  var ROOT=new URL('..',document.currentScript.src).href;
  // how often the live session and its clock are re-read (choice; parameter register): quick enough that players' maps follow
  // the GM's clock within seconds, light on the free plan (one small request per open map page).
  var POLL_MS=5000;
  // sb = client; uid = signed-in account (or null); cur = {id, gm, clock, title, episode} or null; subs = onChange callbacks.
  var sb=null,uid=null,cur=null,subs=[],timer=0;
  // the same tab's other pages hear clock changes at once (BroadcastChannel, MDN; a separate channel from the maps' own
  // local-mode "otw-session").
  var bc=null;try{bc=new BroadcastChannel('otw-session-link');bc.onmessage=function(){refresh();};}catch(e){}
  // load(): the bundled supabase-js (assets/vendor/supabase.js) once per page, shared with the other scripts that need it.
  function load(){if(!window.__otwSbLoad)window.__otwSbLoad=new Promise(function(res,rej){if(window.supabase&&window.supabase.createClient)return res();
      var s=document.createElement('script');s.src=ROOT+'assets/vendor/supabase.js';s.onload=function(){res();};s.onerror=function(){rej(new Error('Could not load the login library.'));};document.head.appendChild(s);});
    return window.__otwSbLoad.then(function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:'otw-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});});}
  // key(): what callers care about, to tell whether anything changed.
  function key(x){return x?[x.id,x.gm,x.clock].join('|'):'';}
  function emit(){subs.forEach(function(f){try{f(window.OTWSession.live());}catch(e){console.warn('OTWSession',e);}});}
  // refresh(): the live session (logins only; visitors never see one), and whether this viewer runs it (runs_session(): its
  // GM holding the GM lock, or the site manager), then tell the callers if anything changed.
  function refresh(){if(!sb)return Promise.resolve();
    return sb.auth.getSession().then(function(r){uid=r.data&&r.data.session?r.data.session.user.id:null;if(!uid)return null;
      return sb.from('game_sessions').select('id,title,episode,clock,gm').eq('status','live').limit(1).then(function(x){var s=x.data&&x.data[0];if(x.error||!s)return null;
        return sb.rpc('runs_session',{s:s.id}).then(function(g){return {id:s.id,gm:g.data===true,clock:Number(s.clock)||0,title:s.title,episode:s.episode||''};});});})
      .then(function(n){var changed=key(n)!==key(cur);cur=n;if(changed)emit();},function(e){console.warn('OTWSession',e);});}
  function poll(){clearInterval(timer);timer=setInterval(function(){if(!document.hidden)refresh();},POLL_MS);}
  var ready=load().then(refresh).then(function(){poll();return window.OTWSession.live();}).catch(function(e){console.warn('OTWSession',e);return null;});
  // back in view: re-read at once (visibilitychange, MDN).
  document.addEventListener('visibilitychange',function(){if(!document.hidden)refresh();});
  window.OTWSession={
    // ready: resolves (to live()) once the first look-up is done.
    ready:ready,
    // live(): null, or {id, gm (this viewer runs the session), clock (seconds; day 1 = 0 s), title, episode}.
    live:function(){return cur?{id:cur.id,gm:cur.gm,clock:cur.clock,title:cur.title,episode:cur.episode}:null;},
    // setClock(seconds): the running GM only; saved on the session row (the rules refuse anyone else) and shared at once.
    setClock:function(t){t=Math.max(0,Math.round(Number(t)||0));if(!cur||!cur.gm||!sb)return Promise.reject(new Error('Only the GM running the session can set its clock.'));
      var id=cur.id,prev=cur.clock;cur.clock=t;emit();
      return sb.from('game_sessions').update({clock:t}).eq('id',id).select('clock').then(function(r){
        if(r.error||!r.data||!r.data.length){if(cur&&cur.id===id){cur.clock=prev;emit();}throw r.error||new Error('The clock could not be saved (are you still the GM on duty?).');}
        try{bc&&bc.postMessage(1);}catch(e){}return t;});},
    // onChange(callback): called with live() when a session starts or ends, its clock changes, or this viewer's GM role
    // changes; returns a function that unsubscribes.
    onChange:function(f){subs.push(f);return function(){subs=subs.filter(function(g){return g!==f;});};},
    // refresh(): re-read now.
    refresh:refresh
  };
  // the login changing in this page (assets/auth.js on the regular pages) re-reads at once.
  document.addEventListener('otw-auth',function(){refresh();});
})();
