// Of the Waters: crew link (window.OTWCrew), the bridge between the hex map (starmap/hex.html) and the Crew page's data.
// The hex map calls it to list crew members, report where their tokens are, and load and save ship schematics. It reuses the
// site login (same localStorage key as assets/auth.js) and does nothing for visitors. Where this file isn't loaded (the
// claude.ai artifact, the vault's offline edition) window.OTWCrew is absent and the hex map works as before.
// Database rules: supabase/setup.sql (crew_positions, ship_schematics). Parameter register: supabase/README.md.
// Line notes: syntax reference, then the line's role.
(function(){
  // the Supabase project's address and publishable key (public by design; the database rules decide what each login may do).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co',SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // ROOT = the site's root, from this script's own address (document.currentScript, MDN), so it works from any folder.
  var ROOT=new URL('..',document.currentScript.src).href;
  // how often positions are re-read for onChange (choice; parameter register), and the GM lock heartbeat (same as the site's 30 s).
  var POLL_MS=10000,BEAT_MS=30000;
  // sb = client; who = {user, gm, owner}; chars = sheets; pos = {characterId: {place, updated_at, updated_by}}; subs = onChange callbacks.
  var sb=null,who={user:null,gm:false,owner:false},chars=[],pos={},subs=[],pollT=0;
  // load(): the bundled supabase-js (assets/vendor/supabase.js), once; reuses the page's copy if it has one (createClient, supabase-js docs).
  function load(){return new Promise(function(res,rej){if(window.supabase&&window.supabase.createClient)return res();
      var s=document.createElement('script');s.src=ROOT+'assets/vendor/supabase.js';s.onload=function(){res();};s.onerror=function(){rej(new Error('Could not load the login library.'));};document.head.appendChild(s);})
    .then(function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:'otw-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});});}
  // start: who is signed in; for a GM account, take (or keep) the one-person GM lock so the GM rules apply (claim_gm_lock); a
  // refused lock just means "not GM here" (the account stays signed in, unlike the login dialog, which signs it out).
  var ready=load().then(function(){return sb.auth.getSession();}).then(function(r){var u=r.data&&r.data.session?r.data.session.user:null;who.user=u;if(!u)return;
      return Promise.all([sb.from('owner').select('user_id'),sb.from('gm').select('user_id')]).then(function(x){who.owner=!!(x[0].data&&x[0].data.length);
        if(!(x[1].data&&x[1].data.length))return;
        return sb.rpc('claim_gm_lock').then(function(l){who.gm=!!(l.data&&l.data.ok);
          // keep the lock alive while the hex map is open (gm_heartbeat); losing it drops GM rights here.
          if(who.gm)setInterval(function(){sb.rpc('gm_heartbeat').then(function(h){if(h.data!==true&&!h.error)who.gm=false;});},BEAT_MS);});});})
    .then(refresh).then(function(){return {user:who.user?{id:who.user.id,username:uname(who.user.email)}:null,gm:who.gm,owner:who.owner};})
    .catch(function(e){console.warn('OTWCrew',e);return {user:null,gm:false,owner:false,error:String(e.message||e)};});
  // uname(): the username part of a login email, with the GM suffix shown as _GM.
  function uname(e){return String(e||'').split('@')[0].replace(/_gm$/i,'_GM');}
  // refresh(): sheets (id, name, class, player, status) and positions; tells subscribers if any position changed.
  function refresh(){if(!who.user)return Promise.resolve();
    return Promise.all([sb.from('characters').select('id,player,data'),sb.from('crew_positions').select('character_id,place,updated_at,updated_by')]).then(function(x){
      if(!x[0].error)chars=(x[0].data||[]).map(function(r){var d=r.data||{};return {id:r.id,name:d.name||'(unnamed)',class:d.class||'',status:d.status||'Active',player:r.player,mine:r.player===who.user.id};});
      if(x[1].error)return;var n={},changed=false;(x[1].data||[]).forEach(function(r){n[r.character_id]={place:r.place,updated_at:r.updated_at,updated_by:r.updated_by};
        if(!pos[r.character_id]||pos[r.character_id].updated_at!==r.updated_at)changed=true;});
      if(Object.keys(pos).some(function(k){return !n[k];}))changed=true;pos=n;
      if(changed)subs.forEach(function(f){try{f(positions());}catch(e){console.warn(e);}});});}
  // can(id): players move their own characters; the GM on duty and the owner move anyone (the rules say the same).
  function can(c){return !!who.user&&(who.gm||who.owner||c.mine);}
  // positions(): a copy of the current positions, {characterId: {place, updated_at, updated_by}}.
  function positions(){return JSON.parse(JSON.stringify(pos));}
  // poll for other devices' moves while something is listening and the page is visible.
  function poll(){clearInterval(pollT);pollT=setInterval(function(){if(subs.length&&!document.hidden)refresh();},POLL_MS);}
  // and at once when the tab comes back into view or regains focus, so moves made elsewhere show without waiting
  // (visibilitychange and focus events, MDN).
  function back(){if(subs.length&&!document.hidden)refresh();}
  document.addEventListener('visibilitychange',back);window.addEventListener('focus',back);
  window.OTWCrew={
    // ready: resolves to {user: {id, username} or null, gm, owner} once the login is known.
    ready:ready,
    // characters(): living and missing crew first, then the lost; each with whether this login may move its token.
    characters:function(){return chars.map(function(c){return {id:c.id,name:c.name,class:c.class,status:c.status,player:c.player,mine:c.mine,canMove:can(c)};})
      .sort(function(a,b){var la=a.status==='Dead'||a.status==='Retired',lb=b.status==='Dead'||b.status==='Retired';return la===lb?a.name.localeCompare(b.name):la?1:-1;});},
    positions:positions,
    // setPosition(id, place): saves where a crew member is (upsert, supabase-js docs). place needs a short "label" for the Crew page.
    setPosition:function(id,place){var c=chars.filter(function(x){return x.id===id;})[0];if(!c||!can(c))return Promise.reject(new Error('You can only move your own crew members.'));
      if(!place||typeof place!=='object'||!place.label)return Promise.reject(new Error('A place needs a label.'));
      return sb.from('crew_positions').upsert({character_id:id,place:place}).select('character_id,place,updated_at,updated_by').then(function(r){if(r.error)throw r.error;
        var x=r.data[0];pos[id]={place:x.place,updated_at:x.updated_at,updated_by:x.updated_by};return positions()[id];});},
    // clearPosition(id): forgets a position (the Crew page then shows the default, aboard the flagship).
    clearPosition:function(id){var c=chars.filter(function(x){return x.id===id;})[0];if(!c||!can(c))return Promise.reject(new Error('You can only move your own crew members.'));
      return sb.from('crew_positions').delete().eq('character_id',id).then(function(r){if(r.error)throw r.error;delete pos[id];});},
    // ship(assetId): the ship's name and class, its saved schematic (the hex map's JSON, or null), and whether this login may edit it.
    ship:function(id){return ready.then(function(){if(!who.user)throw new Error('Log in to open a ship schematic.');
        return Promise.all([sb.from('crew_records').select('id,data,gm_only').eq('id',id).eq('kind','asset'),sb.from('ship_schematics').select('data,updated_at,updated_by').eq('asset_id',id)]);})
      .then(function(x){if(x[0].error)throw x[0].error;var a=x[0].data&&x[0].data[0];if(!a)throw new Error('That ship is not in the crew assets (or is GM only).');var d=a.data||{},s=x[1].data&&x[1].data[0];
        return {id:a.id,name:d.name||'(unnamed)',shipClass:d.shipClass||'',hull:d.hull||'',crewCap:d.crewCap||'',schematic:s?s.data:null,updated_at:s?s.updated_at:null,updated_by:s?s.updated_by:null,canEdit:!a.gm_only||who.gm||who.owner};});},
    // saveShip(assetId, json): saves the schematic (insert or replace); returns {updated_at, updated_by}.
    saveShip:function(id,json){return ready.then(function(){return sb.from('ship_schematics').upsert({asset_id:id,data:json}).select('updated_at,updated_by');})
      .then(function(r){if(r.error)throw r.error;return r.data[0];});},
    // onChange(callback): called with all positions whenever any changes (polled every POLL_MS); returns an unsubscribe function.
    onChange:function(f){subs.push(f);poll();return function(){subs=subs.filter(function(g){return g!==f;});};},
    // refresh(): re-read now (for example after the hex map regains focus).
    refresh:refresh
  };
})();
