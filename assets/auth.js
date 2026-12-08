// Of the Waters: site-wide login (header button on every page, and the homepage's login panel).
// Players and GM accounts log in with a username; GM accounts (in the Supabase gm table) take the one-person GM lock
// here and keep it alive while they browse. The starmap and chronology read the same login (same localStorage keys).
// Line notes: syntax reference, then the line's role. Settings: parameter register in supabase/README.md.
(function(){
  // the Supabase project's address and publishable key (public by design; the database rules decide what each login may do).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co', SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // localStorage keys shared with tools/shim.js: the login session, and the "GM view" flag the starmap reads before it starts.
  var AUTH_KEY='otw-auth', ROLE_KEY='otw-role';
  // the address part of every login's email (receives no mail); usernames map to <username>@LOGIN_DOMAIN.
  var LOGIN_DOMAIN='players.mothership.eliasmarvinney.com';
  // the site's root, from this script's own address (document.currentScript, MDN), so links work from any page.
  var ROOT=new URL('..',document.currentScript.src).href;
  // sb = client, user = signed-in account, gm = whether it is a GM account, msg = last message in the dialog.
  var sb=null,user=null,gm=false,msg='',msgOk=false,beatT=0;
  // owner = the site manager's account (Inbox link); unread = conversations with posts not yet read; inbox = new feedback and
  // pending map change requests (owner only); COUNT_MS = how often those counts are re-read (choice; parameter register).
  var owner=false,unread=0,inbox=0,countT=0,COUNT_MS=60000;
  // liveS = whether a game session is live (the header's Session link then shows LIVE).
  var liveS=false;
  // esc(): safe text for HTML.
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  // email()/username(): username <-> login email.
  function email(u){u=String(u||'').trim();return u.indexOf('@')>=0?u:u.toLowerCase()+'@'+LOGIN_DOMAIN;}
  // (the GM suffix is shown as _GM, as the site manager names GM accounts; logins aren't case-sensitive.)
  function username(e){e=String(e||'');return (e.toLowerCase().endsWith('@'+LOGIN_DOMAIN)?e.slice(0,-LOGIN_DOMAIN.length-1):e).replace(/_gm$/i,'_GM');}
  // load(): loads the bundled supabase-js once (assets/vendor/supabase.js) and creates the client (supabase-js createClient).
  function load(){if(sb)return Promise.resolve(sb);return new Promise(function(res,rej){var s=document.createElement('script');s.src=ROOT+'assets/vendor/supabase.js';
    s.onload=function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:AUTH_KEY,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});res(sb);};
    s.onerror=function(){rej(new Error('Could not load the login library. Check your connection.'));};document.head.appendChild(s);});}
  // setRole(on): the GM-view flag in localStorage (MDN: Storage).
  function setRole(on){try{if(on)localStorage.setItem(ROLE_KEY,'gm');else localStorage.removeItem(ROLE_KEY);}catch(e){}}
  // lockMsg(answer): the message when a GM account is already in use elsewhere.
  // (other_gm: another GM account is logged in somewhere on the site; only one GM account at a time, and only the site
  // manager's account takes over. in_use: someone else is on this same GM account.)
  function lockMsg(a){var s=a&&a.heartbeat?Math.max(0,Math.round((Date.now()-new Date(a.heartbeat).getTime())/1000)):0,ago=(s<60?s+' seconds':Math.round(s/60)+' minutes')+' ago';
    if(a&&a.reason==='other_gm')return 'Another GM account'+(a.holder?' ('+a.holder+')':'')+' is logged in (active '+ago+'). Only one GM account can be logged in on the site at a time. Try again once they log out, or 2 minutes after their page closes.';
    if(a&&a.reason==='in_use')return 'This GM account is in use on another device (active '+ago+'). Only one person can use a GM account at a time. Try again once they log out, or 2 minutes after their page closes.';
    return 'This account no longer has GM access.';}
  // beat(): keeps a GM account's lock alive every 30 seconds while any page is open (gm_heartbeat); if it was lost, signs out.
  function beat(){clearInterval(beatT);beatT=setInterval(function(){sb.rpc('gm_heartbeat').then(function(r){if(r.data!==true&&!r.error){clearInterval(beatT);
      setRole(false);sb.auth.signOut({scope:'local'}).then(function(){user=null;gm=false;msg='Your GM session ended: the site manager logged in as GM, someone else took over after this page went quiet, or the site manager released it.';msgOk=false;open();paint();});}});},30000);}
  // refresh(): who is signed in; for a GM account, take (or keep) the lock; then redraw.
  function refresh(){return load().then(function(c){return c.auth.getSession();}).then(function(r){user=r.data&&r.data.session?r.data.session.user:null;gm=false;
      if(!user){setRole(false);owner=false;unread=0;inbox=0;liveS=false;return;}
      // the owner table shows each login only its own row; then the header counts (not waited for).
      sb.from('owner').select('user_id').then(function(o){owner=!!(o.data&&o.data.length);counts();});
      // the gm table shows each login only its own row (rules in supabase/setup.sql).
      return sb.from('gm').select('user_id').then(function(g){if(!(g.data&&g.data.length)){setRole(false);return;}
        return sb.rpc('claim_gm_lock').then(function(l){
          // refused: sign this browser out and say why.
          if(l.error||!l.data||!l.data.ok){var m=lockMsg(l.data);setRole(false);return sb.auth.signOut({scope:'local'}).then(function(){user=null;msg=m;msgOk=false;open();});}
          gm=true;setRole(true);beat();
          // the site manager's account took the GM seat from another GM account (claim_gm_lock boots it): say so.
          if(l.data.took_over){msg='You took over the GM seat from '+l.data.took_over+'; they have been logged out of GM.';msgOk=true;}});});}).then(paint).catch(function(e){msg=e.message||String(e);msgOk=false;paint();});}
  // counts(): unread conversations (threads newer than this login's read mark whose newest post isn't theirs) and, for the
  // owner, new feedback plus pending map change requests (count only: head requests, supabase-js select with count).
  function counts(){if(!user||!sb)return;clearTimeout(countT);countT=setTimeout(counts,COUNT_MS);
    var q=[sb.from('threads').select('id,last_at,last_by').order('last_at',{ascending:false}).limit(300),sb.from('thread_reads').select('thread_id,read_at').eq('user_id',user.id),
      sb.from('game_sessions').select('id').eq('status','live').limit(1)];
    if(owner)q.push(sb.from('feedback').select('id',{count:'exact',head:true}).eq('status','new'),sb.from('proposals').select('id',{count:'exact',head:true}).eq('status','pending'));
    Promise.all(q).then(function(x){var rd={};((x[1]&&x[1].data)||[]).forEach(function(r){rd[r.thread_id]=r.read_at;});
      unread=((x[0]&&x[0].data)||[]).filter(function(t){return t.last_by&&t.last_by!==user.id&&(!rd[t.id]||new Date(t.last_at)>new Date(rd[t.id]));}).length;
      liveS=!!(x[2]&&x[2].data&&x[2].data.length);
      inbox=owner?((x[3]&&x[3].count)||0)+((x[4]&&x[4].count)||0):0;paint();},function(){});}
  // the Session page says when a session starts or ends.
  document.addEventListener('otw-session',function(){setTimeout(counts,300);});
  // the Messages page reports when something was read, and a tab coming back into view re-counts.
  document.addEventListener('otw-messages-read',function(){setTimeout(counts,500);});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)counts();});
  // ---- the dialog (one for the whole site; styles in assets/site.css, .auth-*)
  var box=document.createElement('div');box.className='auth-box';box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','authT');
  box.innerHTML='<div class="auth-in"></div>';document.body.appendChild(box);var inner=box.firstChild;
  // open()/close(): show or hide the dialog; Escape and a click outside close it.
  function open(){box.hidden=false;draw();var f=inner.querySelector('input');if(f)f.focus();}
  function close(){box.hidden=true;msg='';}
  box.addEventListener('click',function(e){if(e.target===box)close();});document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!box.hidden)close();});
  // draw(): the dialog's content for the current state (typed values are kept across redraws).
  function draw(){var keep={};inner.querySelectorAll('input[id]').forEach(function(i){keep[i.id]=i.value;});var h;
    if(!user)h='<h2 id="authT">Crew log in</h2><p>Accounts are made by the site manager. Log in with your player username, or with a GM username (ending in <b>_GM</b>) to run a session. Only one GM account can be logged in on the site at a time.</p>'+
      '<form id="authF"><label>Username<input id="authU" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" required placeholder="e.g. alex or alex_GM"></label>'+
      '<label>Password<input id="authP" type="password" autocomplete="current-password" required></label>'+
      '<div class="auth-row"><button class="auth-btn pri" type="submit">Log in</button><span class="auth-sp"></span><button class="auth-btn" type="button" data-x>Cancel</button></div></form>';
    else h='<h2 id="authT">'+(gm?'GM account':'Player account')+'</h2><p>Signed in as <b>'+esc(username(user.email))+'</b>'+(gm?' (GM). You hold this GM account until you log out.':'.')+'</p>'+
      '<div class="auth-links"><a href="'+ROOT+'starmap/">Starmap'+(gm?' (GM view)':'')+'</a><a href="'+ROOT+'session/">Session</a><a href="'+ROOT+'messages/">Messages</a>'+(owner?'<a href="'+ROOT+'inbox/">Inbox</a>':'')+(gm?'<a href="'+ROOT+'gm/">GM resources</a><a href="'+ROOT+'chronology/">Chronology (GM view)</a>':'')+'</div>'+
      '<h3>Password</h3><div class="auth-row"><input id="authN" type="password" autocomplete="new-password" placeholder="New password (8+ characters)"><button class="auth-btn" type="button" id="authPw">Change</button></div>'+
      '<div class="auth-row"><button class="auth-btn" type="button" id="authOut">Log out</button><span class="auth-sp"></span><button class="auth-btn" type="button" data-x>Close</button></div>';
    if(msg)h+='<p class="'+(msgOk?'auth-ok':'auth-err')+'" role="status">'+esc(msg)+'</p>';
    inner.innerHTML=h;Object.keys(keep).forEach(function(k){var i=inner.querySelector('#'+k);if(i&&keep[k])i.value=keep[k];});
    // wiring (MDN: onclick, onsubmit).
    inner.querySelectorAll('[data-x]').forEach(function(b){b.onclick=close;});
    var f=inner.querySelector('#authF');
    // Log in: supabase-js auth.signInWithPassword, then refresh() (which takes the GM lock for a GM account).
    if(f)f.onsubmit=function(e){e.preventDefault();msg='Logging in…';msgOk=true;draw();
      load().then(function(c){return c.auth.signInWithPassword({email:email(inner.querySelector('#authU').value),password:inner.querySelector('#authP').value});})
        .then(function(r){if(r.error)throw r.error;msg='';return refresh();}).then(function(){if(user&&!msg)close();})
        .catch(function(e){msg=/invalid/i.test(e.message||'')?'That username and password don’t match an account. Check them, or ask the site manager.':(e.message||'Log in failed.');msgOk=false;draw();});};
    var pw=inner.querySelector('#authPw');
    // Change password: supabase-js auth.updateUser; at least 8 characters.
    if(pw)pw.onclick=function(){var v=inner.querySelector('#authN').value;if(v.length<8){msg='Use at least 8 characters.';msgOk=false;draw();return;}
      sb.auth.updateUser({password:v}).then(function(r){if(r.error)throw r.error;msg='Password changed.';msgOk=true;draw();}).catch(function(e){msg=e.message||'Could not change the password.';msgOk=false;draw();});};
    var out=inner.querySelector('#authOut');
    // Log out: a GM account frees its lock first (release_gm_lock), then the session is cleared from this browser.
    if(out)out.onclick=function(){clearInterval(beatT);(gm?sb.rpc('release_gm_lock'):Promise.resolve()).then(function(){},function(){}).then(function(){return sb.auth.signOut({scope:'local'});})
      .then(function(){user=null;gm=false;owner=false;unread=0;inbox=0;clearTimeout(countT);setRole(false);msg='Logged out.';msgOk=true;paint();});};}
  // paint(): fills every [data-auth] slot (the header button, the homepage panel) and redraws the dialog if open.
  function paint(){document.querySelectorAll('[data-auth]').forEach(function(el){var kind=el.getAttribute('data-auth');
      // the header: for a login, Messages (and Inbox for the owner) with their counts, then the account button.
      var here=location.pathname.replace(/\/+$/,'/');
      function nav(path,label,n){return '<a class="auth-nav" href="'+ROOT+path+'"'+(new URL(ROOT+path).pathname===here?' aria-current="page"':'')+'>'+label+(n?'<span class="auth-n'+(n==='LIVE'?' live':'')+'" aria-label="'+(n==='LIVE'?'a session is live':n+' new')+'">'+n+'</span>':'')+'</a>';}
      if(kind==='header')el.innerHTML=user?nav('session/','Session',liveS?'LIVE':0)+nav('messages/','Messages',unread)+(owner?nav('inbox/','Inbox',inbox):'')+'<button class="auth-chip" type="button">'+esc(username(user.email))+(gm?' <span class="auth-gm">GM</span>':'')+'</button>':'<button class="auth-cta" type="button">Log in</button>';
      else el.innerHTML=user?'<p class="auth-hi">Signed in as <b>'+esc(username(user.email))+'</b>'+(gm?' <span class="auth-gm">GM</span>':'')+'</p><div class="auth-links"><a class="auth-btn pri" href="'+ROOT+'starmap/">Open the starmap'+(gm?' (GM view)':'')+'</a>'+(gm?'<a class="auth-btn" href="'+ROOT+'gm/">GM resources</a>':'')+'<button class="auth-btn" type="button">Account</button></div>'
        :'<p class="auth-hi">Crew and GMs: log in to send map changes to the GM, or to run a session.</p><button class="auth-cta big" type="button">Log in</button>';
      el.querySelectorAll('button').forEach(function(b){b.onclick=open;});});
    if(!box.hidden)draw();}
  // window.OTWAuth: lets other pages (the Crew page) share this login: the client, who is signed in, whether they hold the GM lock,
  // the log-in dialog, and an 'otw-auth' event fired on every change (CustomEvent, MDN).
  window.OTWAuth={client:load,user:function(){return user;},gm:function(){return gm;},owner:function(){return owner;},open:open,username:username};
  var _paint=paint;paint=function(){_paint();try{document.dispatchEvent(new CustomEvent('otw-auth',{detail:{user:user,gm:gm}}));}catch(e){}};
  // start: draw signed-out slots at once; if this browser holds a saved login, restore it (loads the library only then).
  paint();var saved=false;try{saved=!!localStorage.getItem(AUTH_KEY);}catch(e){}if(saved)refresh();
})();
