// Offline and engine editions: stands in for claude.ai's page database (window.claude.use('db') and 'user').
// Base data: the snapshot built into this page, or, in the GM offline edition, a newer data file in the connected
// vault folder (data/<file>). Changes are kept in this browser's IndexedDB at once and, when a vault folder is
// connected, written into that folder's data file a moment later (then cleared from the browser copy).
// Engine edition: no vault; the browser copy is the store, with Export and Import for files.
window.OFFLINE_EDITION=true;
(function(){
  var SNAP=JSON.parse(document.getElementById('otw-snapshot').textContent);          // built-in snapshot
  var KEY=SNAP.__key||'jes', MODE=SNAP.__mode||'gm', FILE=SNAP.__file||(KEY+'-data.json'), MADE=SNAP.__made||'';
  function strip(s){var o={};Object.keys(s||{}).forEach(function(k){if(k.slice(0,2)!=='__')o[k]=s[k];});return o;}
  var base=strip(SNAP), over={}, subs={}, dir=null, vault='none', vaultMsg='', saveT=0, idbT=0, baseMade=MADE;
  function clone(x){return x==null?x:JSON.parse(JSON.stringify(x));}
  // ---- a small IndexedDB key-value store (works on file:// pages in Chrome and Edge)
  var idbP=null;
  function idb(){return idbP||(idbP=new Promise(function(res,rej){try{var r=indexedDB.open('jes-offline',1);r.onupgradeneeded=function(){r.result.createObjectStore('kv');};r.onsuccess=function(){res(r.result);};r.onerror=function(){rej(r.error);};}catch(e){rej(e);}}));}
  function iget(k){return idb().then(function(d){return new Promise(function(res){var q=d.transaction('kv').objectStore('kv').get(k);q.onsuccess=function(){res(q.result);};q.onerror=function(){res(undefined);};});}).catch(function(){return undefined;});}
  function iset(k,v){return idb().then(function(d){return new Promise(function(res,rej){var t=d.transaction('kv','readwrite');t.objectStore('kv').put(v,k);t.oncomplete=res;t.onerror=function(){rej(t.error);};});});}
  // ---- documents: base with this browser's changes on top (null = deleted)
  function docs(col){var m=new Map(Object.entries(base[col]||{})),o=over[col]||{};Object.keys(o).forEach(function(id){if(o[id]===null)m.delete(id);else m.set(id,o[id]);});return m;}
  function all(){var out={},cols={};Object.keys(base).concat(Object.keys(over)).forEach(function(c){cols[c]=1;});Object.keys(cols).forEach(function(c){var m=docs(c),o={};m.forEach(function(d,id){o[id]=d;});out[c]=o;});return out;}
  function snapOf(col){var list=[];docs(col).forEach(function(d,id){list.push({id:id,exists:true,data:function(){return clone(d);}});});return {docs:list,size:list.length,empty:!list.length,forEach:function(f){list.forEach(f);}};}
  function emit(col){var s=snapOf(col);(subs[col]||[]).forEach(function(f){try{f(s);}catch(e){console.error(e);}});}
  function emitAll(){Object.keys(subs).forEach(emit);}
  function persist(){clearTimeout(idbT);idbT=setTimeout(function(){iset(KEY+':over',over).catch(function(){note('This browser refused to keep your changes. Export the data now.');});},250);if(dir&&vault==='on')queueVault();}
  // ---- the vault folder (GM offline edition): data/<FILE>
  function queueVault(){clearTimeout(saveT);saveT=setTimeout(saveVault,1500);}
  function stamp(){return new Date().toISOString();}
  function fileOf(name,create){return dir.getDirectoryHandle('data',{create:true}).then(function(d){return d.getFileHandle(name,{create:!!create});});}
  function writeFile(name,text){return fileOf(name,true).then(function(fh){return fh.createWritable().then(function(w){return w.write(text).then(function(){return w.close();});});});}
  function saveVault(){if(!dir)return Promise.resolve();var data=all(),when=stamp(),keep=over;
    return writeFile(FILE,JSON.stringify({__key:KEY,__saved:when,data:data})).then(function(){
      if(over===keep){base=data;over={};baseMade=when;iset(KEY+':over',over).catch(function(){});}iset(KEY+':base',{t:when,data:data}).catch(function(){}); /* a browser copy of the last save, so the latest map shows before the vault is connected again */
      vault='on';vaultMsg='Saved to the vault '+new Date().toLocaleTimeString();ui();
    }).catch(function(e){vault='error';vaultMsg='Could not write to the vault folder ('+(e&&e.name||'error')+'). Your changes are safe in this browser.';ui();});}
  function loadVault(){return fileOf(FILE,false).then(function(fh){return fh.getFile();}).then(function(f){return f.text();}).then(function(t){
      var j=JSON.parse(t);if(!j||!j.data)return;
      if((j.__saved||'')>=baseMade){base=strip(j.data);baseMade=j.__saved;}
      else{ // the page was rebuilt with a newer map since the vault file was written: keep the file as a dated backup
        return writeFile(FILE.replace(/\.json$/,'')+'-'+(j.__saved||'old').slice(0,10)+'.json',t).then(function(){vaultMsg='The vault data file was older than this page; kept a dated copy of it.';});}
    }).catch(function(e){if(e&&e.name!=='NotFoundError')vaultMsg='Could not read the vault data file ('+(e.name||'error')+').';});}
  function connect(){if(!window.showDirectoryPicker){note('This browser cannot write to folders. Use Chrome or Edge, or Export the data instead.');return;}
    window.showDirectoryPicker({id:'jes-vault',mode:'readwrite'}).then(function(h){dir=h;}) /* the folder is not remembered between visits: handles kept by pages opened from disk are unreliable */
      .then(function(){return loadVault();}).then(function(){vault='on';emitAll();return saveVault();}).catch(function(e){if(e&&e.name!=='AbortError')note('Could not use that folder ('+(e.name||'error')+').');});}
  function reconnect(){dir.requestPermission({mode:'readwrite'}).then(function(p){if(p!=='granted'){vault='reconnect';ui();return;}
      return loadVault().then(function(){vault='on';emitAll();return saveVault();});}).catch(function(){vault='reconnect';ui();});}
  // ---- export / import a data file (both editions)
  function exportData(){var t=JSON.stringify({__key:KEY,__saved:stamp(),data:all()},null,1),a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([t],{type:'application/json'}));a.download=FILE.replace(/\.json$/,'')+'-'+stamp().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();}
  function importData(file){file.text().then(function(t){var j=JSON.parse(t),d=j&&j.data?j.data:j;if(!d||typeof d!=='object')throw new Error('not a data file');
      if(!confirmBox('Replace everything on this map with '+file.name+'?'))return;
      var cols={};Object.keys(base).concat(Object.keys(d)).forEach(function(c){if(c.slice(0,2)!=='__')cols[c]=1;});over={};
      Object.keys(cols).forEach(function(c){var o=over[c]={};Object.keys(base[c]||{}).forEach(function(id){if(!(d[c]||{})[id])o[id]=null;});Object.keys(d[c]||{}).forEach(function(id){o[id]=d[c][id];});});
      return iset(KEY+':over',over).then(function(){return dir&&vault==='on'?saveVault():null;}).then(function(){location.reload();});
    }).catch(function(e){note('That file could not be read as map data ('+(e.message||e)+').');});}
  function confirmBox(q){return window.confirm?window.confirm(q):true;}
  // ---- the database interface the page expects
  var ready=(async function(){try{over=(await iget(KEY+':over'))||{};}catch(e){over={};}
    try{var bc=await iget(KEY+':base');if(bc&&bc.data&&(bc.t||'')>=MADE){base=strip(bc.data);baseMade=bc.t;}}catch(e){} // the last save, if newer than this page's built-in map
  })();
  function write(col,id,d){(over[col]||(over[col]={}))[id]=d;persist();setTimeout(function(){emit(col);},0);return Promise.resolve();}
  function collection(col){return {
    doc:function(id){id=String(id);return {
      get:function(){return ready.then(function(){var d=docs(col).get(id);return {id:id,exists:!!d,data:function(){return clone(d);}};});},
      set:function(x){return ready.then(function(){return write(col,id,clone(x));});},
      update:function(x){return ready.then(function(){var d=docs(col).get(id);return d?write(col,id,Object.assign({},d,clone(x))):Promise.reject({code:'not_found'});});},
      delete:function(){return ready.then(function(){return write(col,id,null);});},
      onSnapshot:function(f){var w=function(){var d=docs(col).get(id);f({id:id,exists:!!d,data:function(){return clone(d);}});};(subs[col]||(subs[col]=[])).push(w);ready.then(function(){setTimeout(w,0);});return function(){subs[col]=subs[col].filter(function(g){return g!==w;});};}};},
    add:function(x){var id='o'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);return ready.then(function(){return write(col,id,clone(x));}).then(function(){return {id:id};});},
    onSnapshot:function(f){(subs[col]||(subs[col]=[])).push(f);ready.then(function(){setTimeout(function(){f(snapOf(col));},0);});return function(){subs[col]=subs[col].filter(function(g){return g!==f;});};},
    get:function(){return ready.then(function(){return snapOf(col);});}};}
  var db={collection:collection};
  var who=MODE==='gm'?'GM':'local';
  var user={can:function(){return Promise.resolve(true);},isOwner:function(){return Promise.resolve(true);},canEdit:function(){return Promise.resolve(true);},
    id:function(){return Promise.resolve(who);},me:function(){return Promise.resolve({id:who,name:who});},profiles:function(){return Promise.resolve({});}};
  window.claude={use:function(n){return Promise.resolve(n==='db'?db:n==='user'?user:null);}};
  // ---- a small panel, bottom left: where the data lives, and the buttons for it
  var box=null;
  function note(m){vaultMsg=m;ui();}
  function ui(){if(!document.body)return;if(!box){box=document.createElement('div');box.id='jesStore';document.body.appendChild(box);
      var st=document.createElement('style');st.textContent='#jesStore{position:fixed;left:max(8px,env(safe-area-inset-left,0px));bottom:max(8px,env(safe-area-inset-bottom,0px));z-index:70;display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:min(560px,calc(100vw - 16px));padding:6px 8px;border-radius:6px;background:rgba(12,16,20,.86);color:#d8dee4;font:12px/1.3 system-ui,sans-serif;border:1px solid rgba(255,255,255,.14)}#jesStore button,#jesStore label{font:inherit;color:inherit;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);border-radius:4px;padding:4px 8px;cursor:pointer}#jesStore .m{opacity:.8}#jesStore.min>:not(.t){display:none}#jesStore .t{background:none;border:0;padding:2px 4px}';document.head.appendChild(st);}
    var h='<button class="t" type="button" title="Show or hide the data controls" aria-label="Data controls">⛁</button>';
    if(MODE==='gm'){h+=vault==='on'?'<span class="m">Vault folder connected</span>':'<button type="button" data-a="con" title="Pick the folder this page is in; the map is saved to data/'+FILE+' there">Connect vault folder</button>'+(Object.keys(over).length?'<span class="m">Unsaved changes are kept in this browser until you connect</span>':'');}
    else h+='<span class="m">Saved in this browser</span>';
    h+='<button type="button" data-a="exp">Export data</button><label>Import data<input type="file" accept=".json,application/json" hidden></label>';
    if(vaultMsg)h+='<span class="m" role="status">'+vaultMsg.replace(/[&<>]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;'}[c];})+'</span>';
    box.innerHTML=h;
    box.querySelector('.t').onclick=function(){box.classList.toggle('min');try{localStorage.setItem('jes-store-min',box.classList.contains('min')?'1':'');}catch(e){}};
    try{if(localStorage.getItem('jes-store-min')==='1')box.classList.add('min');}catch(e){}
    var b;if((b=box.querySelector('[data-a=con]')))b.onclick=connect;if((b=box.querySelector('[data-a=re]')))b.onclick=reconnect;
    box.querySelector('[data-a=exp]').onclick=exportData;box.querySelector('input[type=file]').onchange=function(e){if(e.target.files[0])importData(e.target.files[0]);};}
  ready.then(function(){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ui);else ui();});

  // ---- GM offline edition: the players' approval queue (Supabase). Players submit from the website; the GM reads the
  //      queue here, opens each submission in the starmap's own "Player changes" review, and marks it done.
  //      Line notes: syntax reference, then the line's role. Settings: parameter register in supabase/README.md.
  // if (MODE==='gm'): only the GM's vault edition gets the queue; the engine edition (MODE 'engine') never does.
  if(MODE==='gm')(function(){
    // the Supabase project's address and publishable key (public by design; the database rules decide who may read the queue).
    var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co',SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
    // the login library is fetched from the website when the queue is first opened (needs internet, as the queue itself does).
    var LIB='https://mothership.eliasmarvinney.com/assets/vendor/supabase.js';
    // sb = client, gmUser = signed-in account, rows = pending submissions, qmsg = last message, qbox = the dialog element.
    var sb=null,gmUser=null,isGM=false,rows=[],qmsg='',qbox=null;
    // esc(): safe text for HTML (replaces & < > ").
    function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
    // lib(): loads supabase-js once by adding a script tag (MDN: HTMLScriptElement), then createClient with its own storage key (supabase-js docs).
    function lib(){if(sb)return Promise.resolve(sb);return new Promise(function(res,rej){var s=document.createElement('script');s.src=LIB;
      s.onload=function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:'otw-gm-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});res(sb);};
      s.onerror=function(){rej(new Error('Could not load the login library from the website. The queue needs an internet connection.'));};document.head.appendChild(s);});}
    // who(): reads the session, checks the owner table (the rules show each account only its own owner row), and loads pending rows if owner.
    //        (isGM here means "is the site manager": the queue and publishing are the owner's alone.)
    function who(){return lib().then(function(c){return c.auth.getSession();}).then(function(r){gmUser=r.data&&r.data.session?r.data.session.user:null;if(!gmUser){isGM=false;return;}
      return sb.from('owner').select('user_id').then(function(g){isGM=!!(g.data&&g.data.length);return isGM?pending():null;});});}
    // MAT: this page's material name in Supabase (the chronology page or the starmap), from its storage key.
    var MAT=/chrono/i.test(KEY)?'chronology':'starmap';
    // parts(obj): splits { collection: { id: doc } } into pieces of about PART_BYTES each, so no single request gets too large.
    var PART_BYTES=400000;
    function parts(obj){var out=[],cur={},size=0;Object.keys(obj).forEach(function(c){Object.keys(obj[c]||{}).forEach(function(id){var s=JSON.stringify(obj[c][id]).length;
        if(size&&size+s>PART_BYTES){out.push(cur);cur={};size=0;}(cur[c]||(cur[c]={}))[id]=obj[c][id];size+=s;});});if(size||!out.length)out.push(cur);return out;}
    // put(key,obj): uploads the pieces (upsert = insert or replace, keyed on key+part; supabase-js docs), then deletes any old pieces beyond the new count.
    function put(key,obj){var ps=parts(obj),now=new Date().toISOString();
      return sb.from('gm_material').upsert(ps.map(function(d,i){return {key:key,part:i,data:d,updated_at:now};}),{onConflict:'key,part'})
        .then(function(r){if(r.error)throw r.error;return sb.from('gm_material').delete().eq('key',key).gte('part',ps.length);})
        .then(function(r){if(r.error)throw r.error;return ps.length;});}
    // gmDocs(): reads every Markdown file under the vault folder data/gm-docs, sub-folders included, into { docs: { "Folder/Sub/File.md": { title, md } } }
    //          (File System Access API: getDirectoryHandle, entries, getFile; MDN). The folder path becomes the document's group on the website.
    function gmDocs(){if(!dir)return Promise.resolve(null);var o={};
      // walk(d,prefix): for await...of goes through a folder's entries (MDN: for await...of); folders are walked in turn, .md files are read as text.
      async function walk(d,prefix){for await (var [name,h] of d.entries()){if(h.kind==='directory'){await walk(h,prefix+name+'/');continue;}
          if(!/\.md$/i.test(name))continue;var md=await (await h.getFile()).text();var m=md.match(/^#\s+(.+)$/m);o[prefix+name]={title:m?m[1].trim():name.replace(/\.md$/i,''),md:md};}}
      return dir.getDirectoryHandle('data').then(function(d){return d.getDirectoryHandle('gm-docs');}).then(function(d){return walk(d,'');}).then(function(){return {docs:o};}).catch(function(){return null;});}
    // publish(): sends this page's full data (all(), GM-only notes included) and, from the starmap page, the GM documents; only the owner's login is allowed to (gm_material rules).
    function publish(){qmsg='Publishing…';draw();var data=all(),n0=0;
      return put(MAT,data).then(function(n){n0=n;return MAT==='starmap'?gmDocs():null;}).then(function(docs){
          if(!docs)return null;return put('docs',docs).then(function(){return Object.keys(docs.docs).length;});})
        .then(function(nd){qmsg='Published the '+MAT+' GM view ('+n0+' part'+(n0===1?'':'s')+')'+(nd==null?(MAT==='starmap'?'. GM documents were not sent: connect the vault folder first.':'.'):' and '+nd+' GM document'+(nd===1?'':'s')+'.');});}
    // pending(): the queue, oldest first (supabase-js select/eq/order).
    function pending(){return sb.from('proposals').select('id,created_at,author_name,author_email,payload').eq('status','pending').order('created_at',{ascending:true}).then(function(r){if(r.error)throw r.error;rows=r.data||[];});}
    // mark(): sets a submission's status (reviewed or dismissed) and the time; only the GM's login is allowed to (update policy in setup.sql).
    function mark(id,st){return sb.from('proposals').update({status:st,reviewed_at:new Date().toISOString()}).eq('id',id).then(function(r){if(r.error)throw r.error;return pending();});}
    // review(): opens the starmap's "Player changes" panel and feeds it the submission, as if its code had been pasted (the panel reads JSON too).
    function review(p){var b=document.getElementById('bReview');if(!b){qmsg='This page has no Player changes panel (open the starmap, index.html).';draw();return;}
      qbox.hidden=true;b.click();setTimeout(function(){var t=document.getElementById('rvIn'),go=document.getElementById('rvRead');if(t&&go){t.value=JSON.stringify(p);go.click();}},50);}
    // loginEmail(username): logins are usernames; the account's email is <username>@players.mothership.eliasmarvinney.com (as on the website). A full email is used as typed.
    function loginEmail(u){u=String(u||'').trim();return u.indexOf('@')>=0?u:u.toLowerCase()+'@players.mothership.eliasmarvinney.com';}
    // n(): how many changes a submission holds.
    function n(p){return p&&Array.isArray(p.changes)?p.changes.length:0;}
    // draw(): fills the dialog: login form, not-GM notice, or the queue.
    function draw(){var h='<div style="display:flex;gap:8px;align-items:center"><b style="font-size:15px">Website</b><span style="flex:1"></span><button type="button" data-q="x">Close</button></div>';
      if(!gmUser)h+='<p>Sign in with your site manager account (your _GM username, listed in the owner table). This doesn\'t take the GM account\'s one-person lock, so it works while you\'re also on the website.</p><label>Username <input id="qEm" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="yourname_GM"></label><label>Password <input id="qPw" type="password" autocomplete="current-password"></label><div><button type="button" data-q="in">Sign in</button></div>';
      else if(!isGM)h+='<p>Signed in as '+esc(gmUser.email)+', but that account is not the site manager. Add it to the owner table (supabase/README.md).</p><div><button type="button" data-q="out">Sign out</button></div>';
      else{h+='<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button type="button" data-q="pub">Publish GM view</button><span class="m">Sends this page\'s full map'+(MAT==='starmap'?' and the GM documents (data/gm-docs)':'')+' to GM logins on the website.</span></div>';
        h+='<p>Signed in as '+esc(gmUser.email)+'. '+(rows.length?rows.length+' waiting, oldest first. Review opens it in Player changes; nothing changes on your map until you apply there.':'Nothing waiting.')+'</p>';
        h+=rows.map(function(r){return '<div style="border-top:1px solid rgba(255,255,255,.14);padding:6px 0;display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span style="flex:1;min-width:200px"><b>'+esc(r.author_name||'(no name)')+'</b> · '+esc(r.author_email||'')+'<br><span class="m">'+esc(new Date(r.created_at).toLocaleString())+' · '+n(r.payload)+' change'+(n(r.payload)===1?'':'s')+'</span></span><button type="button" data-q="rv" data-id="'+r.id+'">Review</button><button type="button" data-q="done" data-id="'+r.id+'">Mark reviewed</button><button type="button" data-q="dis" data-id="'+r.id+'">Dismiss</button></div>';}).join('');
        h+='<div style="display:flex;gap:6px"><button type="button" data-q="re">Refresh</button><button type="button" data-q="out">Sign out</button></div>';}
      if(qmsg)h+='<p class="m" role="status">'+esc(qmsg)+'</p>';
      // keep typed values across the redraw (MDN: HTMLInputElement.value), then replace the content (MDN: innerHTML) and restore them.
      var keep={};qbox.querySelectorAll('input[id]').forEach(function(i){keep[i.id]=i.value;});
      qbox.firstChild.innerHTML=h;
      Object.keys(keep).forEach(function(k){var i=qbox.querySelector('#'+k);if(i&&keep[k])i.value=keep[k];});
      // wiring each button by its data-q action (MDN: HTMLElement.dataset).
      qbox.querySelectorAll('[data-q]').forEach(function(b){b.onclick=function(){var a=b.dataset.q,id=+b.dataset.id,row=rows.filter(function(r){return r.id===id;})[0];qmsg='';
        var job=a==='x'?(qbox.hidden=true,null)
          :a==='in'?sb.auth.signInWithPassword({email:loginEmail(qbox.querySelector('#qEm').value),password:qbox.querySelector('#qPw').value}).then(function(r){if(r.error)throw r.error;return who();})
          :a==='out'?sb.auth.signOut().then(function(){gmUser=null;isGM=false;rows=[];})
          :a==='re'?pending()
          :a==='pub'?publish()
          :a==='rv'?(review(row.payload),null)
          :a==='done'?mark(id,'reviewed')
          :a==='dis'?(confirm('Dismiss this submission without applying it?')?mark(id,'dismissed'):null):null;
        if(job)job.then(draw).catch(function(e){qmsg=e.message||String(e);draw();});};});}
    // open(): builds the dialog on first use, then signs in or refreshes.
    function open(){if(!qbox){qbox=document.createElement('div');qbox.id='jesQueue';qbox.innerHTML='<div></div>';document.body.appendChild(qbox);
        var st=document.createElement('style');st.textContent='#jesQueue{position:fixed;inset:0;z-index:75;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;overflow:auto}#jesQueue[hidden]{display:none}#jesQueue>div{width:min(640px,100%);background:rgba(12,16,20,.97);color:#d8dee4;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:14px;display:flex;flex-direction:column;gap:8px;font:13px/1.4 system-ui,sans-serif}#jesQueue button{font:inherit;color:inherit;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);border-radius:4px;padding:4px 8px;cursor:pointer}#jesQueue input{font:inherit;color:inherit;background:rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.2);border-radius:4px;padding:5px}#jesQueue p{margin:0}#jesQueue .m{opacity:.75}#jesQueue label{display:flex;gap:6px;align-items:center}';document.head.appendChild(st);}
      qbox.hidden=false;qmsg='Connecting…';draw();who().then(function(){qmsg='';draw();}).catch(function(e){qmsg=e.message||String(e);draw();});}
    // adds the "Player queue" button to the data panel, on the starmap page only (where the review panel lives), once the panel exists.
    // (on the chronology page there is no review panel, so its button only publishes.)
    var tq=setInterval(function(){if(!box)return;if(box.querySelector('[data-a=queue]'))return;var rv=!!document.getElementById('bReview');
      var b=document.createElement('button');b.type='button';b.dataset.a='queue';b.textContent=rv?'Website: queue and publish':'Website: publish';b.title='Players\' submissions waiting for your approval, and publishing the GM view';b.onclick=open;box.appendChild(b);},1000);
  })();
  window.JES_STORE={ready:ready,all:all,exportData:exportData,state:function(){return {vault:vault,msg:vaultMsg,baseMade:baseMade,changes:Object.keys(over).reduce(function(a,c){return a+Object.keys(over[c]).length;},0)};}};
})();
