// Of the Waters: table link (window.OTWTable), the bridge between the hex map's table map (hex map p160–p161) and the website's
// database: the GM's world, shared with the players' own browsers while a session runs. Written by the hex map chat at the
// user's request (2026-12-17), in the same pattern as assets/sessionlink.js.
// Database rules: supabase/setup.sql ("The table map": table_worlds, table_head, table_state). Without this file (the claude.ai
// artifacts, the vault's offline edition) the hex map behaves as before.
// Line notes: syntax reference, then the line's role.
(function(){
  if(window.OTWTable)return;
  // the Supabase project's address and publishable key (public by design; the database rules decide what each login may do).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co',SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // ROOT = the site's root, from this script's own address (document.currentScript, MDN).
  var ROOT=new URL('..',document.currentScript.src).href;
  // POLL_MS: how often shared worlds and their live part are re-checked (choice): reveals reach players within about 5 s,
  // and each check is two small reads. PART: characters per stored part (choice; 1.2 MB byte cap per row in setup.sql).
  var POLL_MS=4000,PART=380000;
  // sb = client; role = {gm, user}; seen = last {key: {rev, st}} the callers were told about; subs = onChange callbacks.
  var sb=null,role={gm:false,user:false},seen=null,subs=[],timer=0;
  // load(): the bundled supabase-js (assets/vendor/supabase.js) once per page, shared with the other scripts that need it.
  function load(){if(!window.__otwSbLoad)window.__otwSbLoad=new Promise(function(res,rej){if(window.supabase&&window.supabase.createClient)return res();
      var s=document.createElement('script');s.src=ROOT+'assets/vendor/supabase.js';s.onload=function(){res();};s.onerror=function(){rej(new Error('Could not load the login library.'));};document.head.appendChild(s);});
    return window.__otwSbLoad.then(function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:'otw-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});});}
  // who(): signed in or not, and whether this login may share (the GM on duty, or the site manager).
  function who(){return sb.auth.getSession().then(function(r){var u=r.data&&r.data.session?r.data.session.user.id:null;if(!u){role={gm:false,user:false};return role;}
      return Promise.all([sb.rpc('is_gm'),sb.rpc('is_owner')]).then(function(x){role={gm:x[0].data===true||x[1].data===true,user:true};return role;});});}
  // must(r): a Supabase answer, or its error thrown.
  function must(r){if(r.error)throw new Error(r.error.message||'database error');return r.data;}
  // snapshot(): every shared world's revision and live-part time, as {key: {rev, st}}.
  function snapshot(){return Promise.all([sb.from('table_head').select('key,rev'),sb.from('table_state').select('key,st')]).then(function(x){
      var o={};(must(x[0])||[]).forEach(function(h){o[h.key]={rev:Number(h.rev)||0,st:0};});(must(x[1])||[]).forEach(function(s){if(o[s.key])o[s.key].st=Number(s.st)||0;});return o;});}
  // check(): tell the callers what changed since the last look: a new revision, a newer live part, or a world taken down.
  function check(){if(!sb||!role.user)return Promise.resolve();return snapshot().then(function(now){var old=seen;seen=now;if(!old)return;
      Object.keys(now).forEach(function(k){var a=old[k],b=now[k];if(!a||a.rev!==b.rev||a.st!==b.st)emit({key:k,rev:b.rev,st:b.st});});
      Object.keys(old).forEach(function(k){if(!now[k])emit({key:k,removed:true});});},function(e){console.warn('OTWTable',e);});}
  function emit(ev){subs.forEach(function(f){try{f(ev);}catch(e){console.warn('OTWTable',e);}});}
  function poll(){clearInterval(timer);timer=setInterval(function(){if(!document.hidden)check();},POLL_MS);}
  var ready=load().then(who).then(function(r){return check().then(function(){poll();return r;});}).catch(function(e){console.warn('OTWTable',e);return {gm:false,user:false};});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)check();});
  document.addEventListener('otw-auth',function(){if(sb)who().then(check);}); // the login changed on this page
  function gmOnly(){if(!role.gm)throw new Error('Only the GM on duty can share the table map.');}
  window.OTWTable={
    // ready: resolves to {gm, user} once the login is known (never rejects).
    ready:ready,
    // list(): the shared worlds, newest first: [{key, name, link, rev, t, bytes}].
    list:function(){return ready.then(function(){if(!role.user)return [];return sb.from('table_head').select('key,name,link,rev,t,bytes').order('rev',{ascending:false}).then(function(r){
      return (must(r)||[]).map(function(h){return {key:h.key,name:h.name,link:h.link,rev:Number(h.rev)||0,t:Number(h.t)||0,bytes:h.bytes||0};});});});},
    // get(key): the whole world {key, name, link, cur, rev, t, j}, its parts joined in order; tries again once if the GM was
    // swapping in a new revision at that moment.
    get:function(key){var once=function(){return sb.from('table_head').select('*').eq('key',key).maybeSingle().then(function(r){var h=must(r);if(!h)return null;
        return sb.from('table_worlds').select('part,data').eq('key',key).eq('rev',h.rev).order('part').then(function(p){var rows=must(p)||[];if(rows.length!==h.parts)return undefined;
          return {key:key,name:h.name,link:h.link,cur:h.cur,rev:Number(h.rev)||0,t:Number(h.t)||0,j:rows.map(function(x){return x.data;}).join('')};});});};
      return ready.then(once).then(function(v){return v===undefined?new Promise(function(res){setTimeout(res,1500);}).then(once).then(function(w){return w===undefined?null:w;}):v;});},
    // put(key, rec): the GM sends a whole world: the parts of the new revision first, then the head points at it, then the old
    // revision's parts are deleted, so a reader always gets one complete revision.
    put:function(key,rec){return ready.then(function(){gmOnly();var j=String(rec.j||''),rev=Number(rec.rev)||Date.now(),rows=[];for(var i=0;i*PART<j.length||i===0;i++)rows.push({key:key,rev:rev,part:i,data:j.slice(i*PART,(i+1)*PART)});
      var chain=Promise.resolve();rows.forEach(function(row){chain=chain.then(function(){return sb.from('table_worlds').upsert(row).then(must);});});
      return chain.then(function(){return sb.from('table_head').upsert({key:key,rev:rev,parts:rows.length,name:rec.name||null,link:rec.link||null,cur:rec.cur||null,t:Number(rec.t)||rev,bytes:j.length,updated_at:new Date().toISOString()}).then(must);})
        .then(function(){return sb.from('table_worlds').delete().eq('key',key).neq('rev',rev).then(must);}).then(function(){return {ok:true,rev:rev};});});},
    // getState(key): the live part {st, s}, or null.
    getState:function(key){return ready.then(function(){return sb.from('table_state').select('s,st').eq('key',key).maybeSingle().then(function(r){var x=must(r);return x?{st:Number(x.st)||0,s:x.s}:null;});});},
    // setState(key, s): the GM sends the live part (revealed hexes, visible markers); the server stamps its time.
    setState:function(key,s){return ready.then(function(){gmOnly();return sb.from('table_state').upsert({key:key,s:s}).then(must);});},
    // remove(key): the GM takes a shared world down (its parts, head and live part).
    remove:function(key){return ready.then(function(){gmOnly();return Promise.all([sb.from('table_head').delete().eq('key',key),sb.from('table_state').delete().eq('key',key)]).then(function(x){x.forEach(must);return sb.from('table_worlds').delete().eq('key',key).then(must);});});},
    // onChange(callback): called with {key, rev, st} when a shared world or its live part changes, or {key, removed: true};
    // returns a function that unsubscribes.
    onChange:function(f){subs.push(f);return function(){subs=subs.filter(function(g){return g!==f;});};},
    // refresh(): look again now.
    refresh:check
  };
})();
