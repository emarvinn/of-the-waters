// Of the Waters: the Feedback button on every page. Visitors and logged-in players can send design suggestions, feature
// requests and problem reports to the site manager (Supabase function submit_feedback; it limits how much one visitor can
// send). Logged-in senders also see their earlier notes and map change requests with the site manager's replies.
// Self-contained (its own styles and login client) so it works on the map pages as well as the regular ones; the login
// library is loaded only when the box is opened. On the script tag, data-pos="left" places the button bottom left, and
// data-pos="toolbar" puts a plain button into the map pages' bottom toolbar (next to Log in) instead of floating it.
// Line notes: syntax reference, then the line's role. Settings: parameter register in supabase/README.md.
(function(){
  if(window.__otwFeedback)return;window.__otwFeedback=true;
  // the Supabase project's address and publishable key (public by design; the database rules decide what each login may do).
  var SB_URL='https://vgkgehmgazgiiqeahnxl.supabase.co',SB_KEY='sb_publishable_OjBb_TA0FqV4PYeMVj1Mvw_r17LEibj';
  // this script's tag (document.currentScript, MDN): the site root from its address, and where to put the button.
  var me=document.currentScript,ROOT=new URL('..',me.src).href,POS=me.getAttribute('data-pos')||'',LEFT=POS==='left';
  // the note length limit (the database checks the same; parameter register) and the kinds of note.
  var MAX=4000,KINDS=[['suggestion','Design suggestion'],['request','Feature request'],['problem','Something is broken'],['other','Other']];
  var sb=null,user=null,mine=[],msg='',ok=false,busy=false;
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  // load(): the bundled supabase-js, once, and a client sharing the site login (same storage key as assets/auth.js).
  function load(){if(sb)return Promise.resolve(sb);return new Promise(function(res,rej){if(window.supabase&&window.supabase.createClient)return res();
      var s=document.createElement('script');s.src=ROOT+'assets/vendor/supabase.js';s.onload=function(){res();};s.onerror=function(){rej(new Error('Could not reach the site. Check your connection.'));};document.head.appendChild(s);})
    .then(function(){sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{storageKey:'otw-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});return sb;});}
  // ---- styles (scoped to .otwfb so they don't touch the page; colours follow the site's if the page defines them)
  var css='.otwfb-btn{position:fixed;'+(LEFT?'left':'right')+':14px;bottom:14px;z-index:2147483000;font:600 12px/1 "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;'+
    'padding:9px 12px;border-radius:999px;border:1px solid var(--accent,#e8b04b);background:var(--bg,#0d1013);color:var(--accent,#e8b04b);cursor:pointer;box-shadow:0 2px 10px #0008;opacity:.88}'+
    '.otwfb-btn:hover,.otwfb-btn:focus-visible{opacity:1;outline:2px solid var(--accent,#e8b04b);outline-offset:2px}'+
    '.otwfb{position:fixed;inset:0;z-index:2147483001;background:#000a;display:flex;align-items:center;justify-content:center;padding:16px}'+
    '.otwfb[hidden]{display:none}.otwfb-in{background:var(--panel,#151a1f);color:var(--fg,#e6e1d6);border:1px solid var(--rule-hi,#ffffff33);border-radius:10px;padding:18px 20px;width:min(520px,100%);max-height:calc(100vh - 32px);overflow:auto;font:15px/1.45 "IBM Plex Sans",system-ui,sans-serif;box-sizing:border-box}'+
    '.otwfb h2{margin:0 0 6px;font:700 20px/1.2 "Chakra Petch",system-ui,sans-serif;letter-spacing:.03em}.otwfb h3{margin:18px 0 6px;font:600 11px/1.2 "IBM Plex Mono",monospace;letter-spacing:.12em;text-transform:uppercase;opacity:.7}'+
    '.otwfb p{margin:6px 0}.otwfb label{display:block;margin-top:10px;font:600 11px/1.3 "IBM Plex Mono",monospace;letter-spacing:.06em;text-transform:uppercase;opacity:.85}'+
    '.otwfb input,.otwfb select,.otwfb textarea{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border-radius:6px;border:1px solid var(--rule-hi,#ffffff33);background:#0006;color:inherit;font:15px/1.4 "IBM Plex Sans",system-ui,sans-serif;text-transform:none;letter-spacing:0}'+
    '.otwfb textarea{min-height:120px;resize:vertical}.otwfb .row{display:flex;gap:8px;align-items:center;margin-top:14px;flex-wrap:wrap}.otwfb .sp{flex:1}'+
    '.otwfb button.b{font:600 12px/1 "IBM Plex Mono",monospace;letter-spacing:.06em;text-transform:uppercase;padding:9px 12px;border-radius:6px;border:1px solid var(--rule-hi,#ffffff44);background:transparent;color:inherit;cursor:pointer}'+
    '.otwfb button.pri{background:var(--accent,#e8b04b);border-color:var(--accent,#e8b04b);color:#111}.otwfb button:disabled{opacity:.5;cursor:default}'+
    '.otwfb .err{color:#ff8f7a}.otwfb .ok{color:#9be29b}.otwfb .hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.otwfb small{opacity:.7}'+
    '.otwfb ul{list-style:none;margin:0;padding:0}.otwfb li{border-top:1px solid var(--rule,#ffffff1f);padding:8px 0}.otwfb .st{font:600 10px/1 "IBM Plex Mono",monospace;letter-spacing:.08em;text-transform:uppercase;border:1px solid currentColor;border-radius:3px;padding:2px 4px;margin-left:4px}'+
    '.otwfb .re{margin-top:4px;padding:6px 8px;border-left:2px solid var(--accent,#e8b04b);background:#ffffff0a}';
  var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
  // the button and the (hidden) dialog (MDN: createElement, role=dialog).
  var btn=document.createElement('button');btn.type='button';btn.className='otwfb-btn';btn.textContent='Feedback';btn.setAttribute('aria-haspopup','dialog');
  var box=document.createElement('div');box.className='otwfb';box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','otwfbT');
  box.innerHTML='<div class="otwfb-in"></div>';var inner=box.firstChild;
  // mount(): the map pages' toolbar (the sandbox's Reset button, #otwReset, marks it) takes a plain toolbar button; elsewhere
  // the floating one (MDN: insertBefore).
  function mount(){var rs=POS==='toolbar'&&document.getElementById('otwReset');
    if(rs){btn.className='btn';rs.parentNode.insertBefore(btn,rs);}else document.body.appendChild(btn);document.body.appendChild(box);}
  if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount);
  // open(): show the box, find out who is signed in, and (for a login) fetch their earlier notes and requests with replies.
  function open(){box.hidden=false;msg='';ok=false;draw();var t=inner.querySelector('textarea');if(t)t.focus();
    load().then(function(c){return c.auth.getSession();}).then(function(r){user=r.data&&r.data.session?r.data.session.user:null;if(!user){mine=[];return;}
      return Promise.all([sb.from('feedback').select('id,created_at,kind,body,status,response,page').order('created_at',{ascending:false}).limit(10),
        sb.from('proposals').select('id,created_at,map,status,response').order('created_at',{ascending:false}).limit(10)]).then(function(x){
        var a=((x[0].data)||[]).map(function(f){return {t:f.created_at,what:(KINDS.filter(function(k){return k[0]===f.kind;})[0]||['','Note'])[1],text:f.body,status:f.status,re:f.response};});
        var b=((x[1].data)||[]).map(function(p){return {t:p.created_at,what:'Map change request',text:'',status:p.status,re:p.response};});
        mine=a.concat(b).sort(function(p,q){return String(q.t).localeCompare(String(p.t));}).slice(0,12);});})
      .then(draw,function(e){msg=e.message||String(e);ok=false;draw();});}
  function close(){box.hidden=true;btn.focus();}
  btn.onclick=open;window.OTWFeedback={open:open};box.addEventListener('click',function(e){if(e.target===box)close();});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!box.hidden)close();});
  // draw(): the box's content (typed values are kept across redraws).
  function draw(){var keep={};inner.querySelectorAll('[id]').forEach(function(i){if('value' in i)keep[i.id]=i.value;});
    var u=user?String(user.email||'').split('@')[0].replace(/_gm$/i,'_GM'):'';
    var h='<h2 id="otwfbT">Feedback</h2><p>Ideas for the site, things you\'d like it to do, or anything that looks broken. It goes straight to the site manager'+(user?'; their reply will show here.':'.')+'</p>'+
      '<form id="otwfbF"><label>What kind<select id="otwfbK">'+KINDS.map(function(k){return '<option value="'+k[0]+'">'+k[1]+'</option>';}).join('')+'</select></label>'+
      '<label>Your note<textarea id="otwfbB" maxlength="'+MAX+'" required placeholder="What would make this better? If something broke, what were you doing?"></textarea></label>'+
      (user?'<p><small>Sending as <b>'+esc(u)+'</b>, from this page.</small></p>':
        '<label>Your name (optional)<input id="otwfbN" maxlength="80" autocomplete="name"></label><label>How to reach you (optional)<input id="otwfbC" maxlength="200" placeholder="Only if you\'d like a reply"></label><p><small>Sent from this page. You don\'t need an account.</small></p>')+
      // a hidden field people never see; automated spam tends to fill it in (a "honeypot"), and then nothing is sent.
      '<div class="hp" aria-hidden="true"><label>Leave this empty<input id="otwfbW" tabindex="-1" autocomplete="off"></label></div>'+
      '<div class="row"><button class="b pri" type="submit"'+(busy?' disabled':'')+'>Send</button><span class="sp"></span><button class="b" type="button" data-x>Close</button></div></form>';
    if(msg)h+='<p class="'+(ok?'ok':'err')+'" role="status">'+esc(msg)+'</p>';
    if(user&&mine.length)h+='<h3>Your earlier notes and map requests</h3><ul>'+mine.map(function(m){return '<li><small>'+esc(new Date(m.t).toLocaleString())+' · '+esc(m.what)+'</small><span class="st">'+esc(m.status)+'</span>'+
      (m.text?'<div>'+esc(m.text.length>240?m.text.slice(0,240)+'…':m.text)+'</div>':'')+(m.re?'<div class="re"><small>Reply</small><br>'+esc(m.re)+'</div>':'')+'</li>';}).join('')+'</ul>';
    inner.innerHTML=h;Object.keys(keep).forEach(function(k){var i=inner.querySelector('#'+k);if(i&&keep[k])i.value=keep[k];});
    inner.querySelector('[data-x]').onclick=close;
    inner.querySelector('#otwfbF').onsubmit=function(e){e.preventDefault();var body=inner.querySelector('#otwfbB').value.trim();if(!body||busy)return;
      // the honeypot was filled: act as if sent, send nothing.
      if(inner.querySelector('#otwfbW').value){inner.querySelector('#otwfbB').value='';msg='Thanks, sent.';ok=true;draw();return;}
      var n=inner.querySelector('#otwfbN'),c=inner.querySelector('#otwfbC');busy=true;msg='Sending…';ok=true;draw();
      // submit_feedback(kind, page, body, name, contact): the page is this address's path and #part (location, MDN).
      load().then(function(cl){return cl.rpc('submit_feedback',{p_kind:inner.querySelector('#otwfbK').value,p_page:(location.pathname+location.hash).slice(0,300),p_body:body.slice(0,MAX),p_name:n?n.value:null,p_contact:c?c.value:null});})
        .then(function(r){busy=false;if(r.error)throw r.error;inner.querySelector('#otwfbB').value='';msg='Thanks, sent to the site manager.';ok=true;
          if(user)mine.unshift({t:new Date().toISOString(),what:(KINDS.filter(function(k){return k[0]===inner.querySelector('#otwfbK').value;})[0]||['','Note'])[1],text:body,status:'new'});draw();})
        .catch(function(e2){busy=false;msg=(e2&&e2.message)||'Could not send. Try again in a moment.';ok=false;draw();});};}
})();
