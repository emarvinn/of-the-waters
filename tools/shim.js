// Player edition data layer: stands in for claude.ai's page database (window.claude.use('db') and 'user').
// Visitors and players: the base is the player snapshot built into the page (GM-only notes stripped).
// GM logins (accounts in the Supabase gm table): the base is the GM's full material, fetched from Supabase after login.
// Either way, whatever this browser changes is kept in localStorage on top of the base, separately for player and GM view.
// Line notes: syntax reference, then the line's role. Settings: parameter register in supabase/README.md.
(function(){
  // JSON.parse reads the snapshot the build put in <script id="otw-snapshot"> (MDN: JSON.parse); KEY names this map, RO marks read-only pages (the chronology).
  var SNAP=JSON.parse(document.getElementById('otw-snapshot').textContent), KEY=SNAP.__key||'otw', RO=!!SNAP.__readonly;
  // the Supabase project's address and publishable key (public by design; the database rules in supabase/setup.sql decide what each login may read).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co', SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // localStorage keys: the login session (kept by supabase-js) and the cached "this login is a GM" flag that picks the view before the page starts.
  var AUTH_KEY='otw-auth', ROLE_KEY='otw-role';
  // the address part of every login's email (a sub-domain of the site's domain that receives no mail; parameter register).
  var LOGIN_DOMAIN='players.mothership.eliasmarvinney.com';
  // GM view only when this browser holds both a session and the GM flag (MDN: Storage.getItem); try/catch because storage can be blocked.
  var GM=false; try{GM=localStorage.getItem(ROLE_KEY)==='gm'&&!!localStorage.getItem(AUTH_KEY);}catch(e){}
  // window.PLAYER_EDITION tells the map's own code to hide GM-only parts; GM_VIEW tells the player controls which view this is.
  window.PLAYER_EDITION=!GM; window.GM_VIEW=GM;
  // the material's name in Supabase: otw-starmap -> starmap, otw-chronology -> chronology (String.replace with a regular expression, MDN).
  var MAT=KEY.replace(/^otw-/,'');
  // in GM view, this browser's changes are kept under a separate key, so player-view and GM-view edits never mix.
  var LKEY=GM?KEY+'-gm':KEY;
  // base = the documents the map starts from; strip() drops the snapshot's own __ settings (Object.keys, MDN).
  function strip(s){var o={};Object.keys(s||{}).forEach(function(k){if(k.slice(0,2)!=='__')o[k]=s[k];});return o;}
  var base=strip(SNAP), baseMade=SNAP.__made||null, note='';
  // over = this browser's changes (null = deleted), read from localStorage.
  var over={}; try{over=JSON.parse(localStorage.getItem(LKEY)||'{}')||{};}catch(e){}
  // subs = functions waiting for changes to each collection.
  var subs={};
  // sbP: one shared supabase-js client, loaded on demand from the site's own copy (assets/vendor/supabase.js, v2.119.0).
  var sbP=null;
  function supabase(){
    // reuse the client once it exists.
    if(sbP)return sbP;
    // a Promise around a script tag (MDN: Promise, HTMLScriptElement); new URL resolves the path from this page's folder.
    sbP=new Promise(function(res,rej){var s=document.createElement('script');s.src=new URL('../assets/vendor/supabase.js',location.href).href;
      // createClient with persistSession keeps the login between visits; detectSessionInUrl off because the map uses the URL hash for its links (supabase-js docs).
      s.onload=function(){res(window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:AUTH_KEY,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}}));};
      // if the file can't be fetched (offline), forget the attempt so a later call can retry.
      s.onerror=function(){sbP=null;rej(new Error('Could not load the login library. Check your connection.'));};
      // appending the tag starts the download (MDN: Node.appendChild).
      document.head.appendChild(s);});
    return sbP;}
  // ready: in GM view, fetch the GM material before the map reads anything; in player view there is nothing to wait for.
  var ready=!GM?Promise.resolve():supabase().then(function(c){
      // auth.getSession returns the stored session, refreshing it if needed (supabase-js docs).
      return c.auth.getSession().then(function(r){
        // no session: the login has ended, so drop the GM flag and reload in player view.
        if(!r.data||!r.data.session)throw {drop:true};
        // take (or keep) this GM account's one-person lock (claim_gm_lock in setup.sql; supabase-js rpc); refused if someone else is on it.
        return c.rpc('claim_gm_lock');
      }).then(function(r){
        // refused: say why after the reload, sign this browser out, and drop to the visitor view.
        if(r.error||!r.data||!r.data.ok)throw {drop:true,signout:true,msg:lockMsg(r.data)};
        // holding the lock: keep it alive (heartbeat below), then fetch gm_material rows for this map, all parts in order (supabase-js select/eq/order).
        beat(c);
        return c.from('gm_material').select('part,data,updated_at').eq('key',MAT).order('part');});
    }).then(function(r){
      // an error from the database (e.g. no longer a GM): drop the flag and reload in player view.
      if(r.error)throw {drop:true};
      // nothing published yet: keep GM view but start from the player snapshot, and say so.
      if(!r.data.length){note='The GM material for this page has not been published yet; showing the player map.';return;}
      // merge the parts: each part holds whole documents of one or more collections (Object.keys, MDN).
      var m={};r.data.forEach(function(row){Object.keys(row.data||{}).forEach(function(c){var o=m[c]||(m[c]={});Object.keys(row.data[c]).forEach(function(id){o[id]=row.data[c][id];});});});
      // the GM material replaces the player snapshot as the base; its date is the newest part's.
      base=m;baseMade=r.data.reduce(function(a,x){return x.updated_at>a?x.updated_at:a;},'');
    }).catch(function(e){
      // on a dropped login: remove the GM flag (and, if asked, sign this browser out), leave a message for after the reload, and reload once (MDN: Location.reload);
      // the promise never settles, so nothing renders twice.
      if(e&&e.drop){try{localStorage.removeItem(ROLE_KEY);if(e.msg)sessionStorage.setItem('otw-flash',e.msg);}catch(x){}
        var go=function(){location.reload();};if(e.signout)supabase().then(function(c){return c.auth.signOut({scope:'local'});}).then(go,go);else go();return new Promise(function(){});}
      // offline or another problem: keep GM view on the player snapshot and say why.
      note='Could not fetch the GM material ('+(e&&e.message||'error')+'); showing the player map.';});
  // lockMsg(answer): the message for a refused GM lock (claim_gm_lock's JSON answer).
  // (other_gm: another GM account is logged in somewhere on the site; only one GM account at a time, and only the site
  // manager's account takes over. in_use: someone else is on this same GM account.)
  function lockMsg(a){var s=a&&a.heartbeat?Math.max(0,Math.round((Date.now()-new Date(a.heartbeat).getTime())/1000)):0,ago=(s<60?s+' seconds':Math.round(s/60)+' minutes')+' ago';
    if(a&&a.reason==='other_gm')return 'Another GM account'+(a.holder?' ('+a.holder+')':'')+' is logged in (active '+ago+'). Only one GM account can be logged in on the site at a time. Try again once they log out, or 2 minutes after their page closes.';
    if(a&&a.reason==='in_use')return 'This GM account is in use on another device (active '+ago+'). Only one person can use a GM account at a time. Try again once they log out, or 2 minutes after their page closes.';
    return 'This account no longer has GM access.';}
  // beat(c): every 30 seconds (setInterval, MDN) tells the database this GM session is still here (gm_heartbeat); if the lock was lost, ends the GM view.
  var HEARTBEAT_MS=30000, beatT=0;
  function beat(c){clearInterval(beatT);beatT=setInterval(function(){c.rpc('gm_heartbeat').then(function(r){if(r.data!==true&&!r.error){clearInterval(beatT);
      try{localStorage.removeItem(ROLE_KEY);sessionStorage.setItem('otw-flash','Your GM session ended: the site manager logged in as GM, someone else took over after this page went quiet, or the site manager released it.');}catch(x){}
      c.auth.signOut({scope:'local'}).then(function(){location.reload();},function(){location.reload();});}});},HEARTBEAT_MS);}
  // clone() deep-copies a document so callers can't change the stored one (JSON round trip).
  function clone(x){return x==null?x:JSON.parse(JSON.stringify(x));}
  // docs(col): the collection as the map should see it: base documents with this browser's changes on top (Map, MDN).
  function docs(col){var m=new Map(Object.entries(base[col]||{})),o=over[col]||{};Object.keys(o).forEach(function(id){if(o[id]===null)m.delete(id);else m.set(id,o[id]);});return m;}
  // snapOf(col): the collection in the shape claude.ai's database returns (docs, size, empty, forEach).
  function snapOf(col){var m=docs(col),list=[];m.forEach(function(d,id){list.push({id:id,exists:true,data:function(){return clone(d);}});});return {docs:list,size:list.length,empty:!list.length,forEach:function(f){list.forEach(f);}};}
  // persist(): saves this browser's changes (MDN: Storage.setItem).
  function persist(){try{localStorage.setItem(LKEY,JSON.stringify(over));}catch(e){}}
  // emit(col): tells everyone listening to a collection that it changed.
  function emit(col){var s=snapOf(col);(subs[col]||[]).forEach(function(f){try{f(s);}catch(e){console.error(e);}});}
  // write(): records one change (refused on read-only pages), saves it, and notifies listeners on the next tick (setTimeout, MDN).
  function write(col,id,d){if(RO)return Promise.reject({code:'not_granted'});(over[col]||(over[col]={}))[id]=d;persist();setTimeout(function(){emit(col);},0);return Promise.resolve();}
  // collection(col): the database interface the map's code calls; every read waits for ready.
  function collection(col){return {
    doc:function(id){id=String(id);return {
      get:function(){return ready.then(function(){var d=docs(col).get(id);return {id:id,exists:!!d,data:function(){return clone(d);}};});},
      set:function(x){return ready.then(function(){return write(col,id,clone(x));});},
      update:function(x){return ready.then(function(){var d=docs(col).get(id);return d?write(col,id,Object.assign({},d,clone(x))):Promise.reject({code:'not_found'});});},
      delete:function(){return ready.then(function(){return write(col,id,null);});},
      onSnapshot:function(f){var w=function(){var d=docs(col).get(id);f({id:id,exists:!!d,data:function(){return clone(d);}});};(subs[col]||(subs[col]=[])).push(w);ready.then(function(){setTimeout(w,0);});return function(){subs[col]=subs[col].filter(function(g){return g!==w;});};}};},
    add:function(x){var id='p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);return ready.then(function(){return write(col,id,clone(x));}).then(function(){return {id:id};});},
    onSnapshot:function(f){(subs[col]||(subs[col]=[])).push(f);ready.then(function(){setTimeout(function(){f(snapOf(col));},0);});return function(){subs[col]=subs[col].filter(function(g){return g!==f;});};},
    get:function(){return ready.then(function(){return snapOf(col);});}};}
  var db={collection:collection};
  // user: what the map's code asks about the viewer; editing is allowed except on read-only pages.
  var user={can:function(){return Promise.resolve(!RO);},isOwner:function(){return Promise.resolve(false);},canEdit:function(){return Promise.resolve(false);},
    id:function(){return Promise.resolve('local');},me:function(){return Promise.resolve({id:'local',name:''});},profiles:function(){return Promise.resolve({});}};
  // window.claude.use is how the map's code reaches the database and the user (the claude.ai artifact interface it was written for).
  window.claude={use:function(n){return Promise.resolve(n==='db'?db:n==='user'?user:null);}};
  // window.OTW: what the player controls (tools/sandbox.html) use.
  window.OTW={
    // submission(from): this browser's changes, each with the base it started from, in the format the GM's "Player changes" review reads.
    submission:function(from){var ch=[];Object.keys(over).forEach(function(c){Object.keys(over[c]).forEach(function(id){ch.push({col:c,id:id,base:(base[c]||{})[id]||null,mine:over[c][id]});});});
      return {otw:1,map:KEY,view:GM?'gm':'player',from:from||'',made:new Date().toISOString(),snapshot:baseMade,changes:ch};},
    // count(): changes per collection.
    count:function(){var n={};Object.keys(over).forEach(function(c){var k=Object.keys(over[c]).length;if(k)n[c]=k;});return n;},
    // changed(): true when this browser holds any change.
    changed:function(){return Object.keys(over).some(function(c){return Object.keys(over[c]).length;});},
    // reset(): forgets this browser's changes for the current view and reloads.
    reset:function(){over={};try{localStorage.removeItem(LKEY);}catch(e){}location.reload();},
    // supabase(): the shared login client; gm/ready/note: which view, when the base is loaded, and any message about it.
    supabase:supabase, gm:GM, ready:ready, note:function(){return note;},
    // setGM(on): records whether this login is a GM and reloads into the matching view if it changed.
    setGM:function(on){try{if(on)localStorage.setItem(ROLE_KEY,'gm');else localStorage.removeItem(ROLE_KEY);}catch(e){}if(!!on!==GM)location.reload();},
    // lockMsg: shared with the player controls; release(): frees the GM lock before logging out (release_gm_lock).
    lockMsg:lockMsg, release:function(){clearInterval(beatT);return supabase().then(function(c){return c.rpc('release_gm_lock');}).catch(function(){});},
    // email(username): logins are usernames; each account's email is <username>@LOGIN_DOMAIN (nothing is ever sent there). A full email is used as typed.
    email:function(u){u=String(u||'').trim();return u.indexOf('@')>=0?u:u.toLowerCase()+'@'+LOGIN_DOMAIN;},
    // username(email): the reverse, for display.
    username:function(e){e=String(e||'');return (e.toLowerCase().endsWith('@'+LOGIN_DOMAIN)?e.slice(0,-LOGIN_DOMAIN.length-1):e).replace(/_gm$/i,'_GM');}};
})();
