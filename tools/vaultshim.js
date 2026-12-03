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
  window.JES_STORE={ready:ready,all:all,exportData:exportData,state:function(){return {vault:vault,msg:vaultMsg,baseMade:baseMade,changes:Object.keys(over).reduce(function(a,c){return a+Object.keys(over[c]).length;},0)};}};
})();
