/* LJ Smart Cut Studio · CEP · per-user desktop runtime */
(function () {
 'use strict';
 const $ = id => document.getElementById(id);
 const tell = (id,text) => { $(id).textContent=text || ''; };
 const hide = (id,yes=true) => $(id).classList.toggle('hidden',yes);
 const fs=require('fs'), os=require('os'), path=require('path'), cp=require('child_process');
 const win=process.platform==='win32', rnd=()=>require('crypto').randomBytes(16).toString('hex');
 const cep=window.__adobe_cep__;
 const raw=cep.getSystemPath('extension');
 const dir=path.normalize(/^file:/i.test(raw) ? require('url').fileURLToPath(raw) : raw);
 const home=window.LJBridge.home, runtime=path.join(home,'runtime');
 const engine=path.join(dir,'engine','smartcut.py'), helper=win?window.LJBridge.linkFolder(dir):path.join(dir,'browser');
 const logFile=path.join(home,'logs','studio.log');
 // What happened and when, for finding a fault later. No sound, no prompt text, no account data.
 function log(what,data){
   try{
     fs.mkdirSync(path.dirname(logFile),{recursive:true});
     try{if(fs.statSync(logFile).size>1500000)fs.renameSync(logFile,logFile+'.old');}catch(e){}
     fs.appendFileSync(logFile,new Date().toISOString()+' '+what+' '+JSON.stringify(data||{}).slice(0,9000)+'\n');
   }catch(e){}
 }
 const prompt=fs.readFileSync(path.join(dir,'prompt.txt'),'utf8').replace(/^\ufeff/,'').trim();
 const ready=new Promise(resolve=>cep.evalScript('$.evalFile('+JSON.stringify(path.join(dir,'host','host.jsx').replace(/\\/g,'/'))+')',resolve));
 async function host(name,...args){
   await ready;
   const code='ljstudio_'+name+'('+args.map(v=>JSON.stringify(v===undefined?null:v).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')).join(',')+')';
   return new Promise((resolve,reject)=>cep.evalScript(code,s=>{
     try { resolve(JSON.parse(s)); } catch(e){ reject(new Error('Premiere did not respond. Reopen the panel.')); }
   }));
 }
 // For questions only: Premiere can be busy for a moment, asking again changes nothing in the project.
 async function askHost(name,...args){
   for(let n=0;;n++){
     try{return await host(name,...args);}
     catch(e){if(n>4)throw e;await pause(900);}
   }
 }
 const VERSION='3.0.1';
 const storage='ljstudio.v2.', save=(k,v)=>localStorage.setItem(storage+k,JSON.stringify(v));
 function read(k,def){try{return JSON.parse(localStorage.getItem(storage+k))||def;}catch(e){return def;}}
 const prefs=read('prefs',{});
 // Retire the separate-profile default only on the first launch of 2.1.
 if(!prefs.sessionVersion){
   prefs.sessionVersion=21;
   if(!prefs.sWindow||prefs.sWindow==='headless'){
     prefs.sWindow='background';prefs.sBrowser='auto';prefs.sProfile='';
   }
   save('prefs',prefs);
 }
 // 2.9: the browser that belongs to Studio replaces the user's own browser. The older ways stay in Settings.
 if(prefs.sessionVersion<29){
   prefs.sessionVersion=29;
   if(win)prefs.sWindow='studio';else if(prefs.sWindow==='headless')prefs.sWindow='visible';
   save('prefs',prefs);
 }
 let busy=false,locked=false,cancel=false,child=null,active=null,guide='',py='',timer=0,started=0;
 const value=id=>$(id).value.trim();
 const face=window.LJFace;
 const own=()=>value('sWindow')==='studio';
 // Its windows are moved out of sight by a small helper that knows only this browser.
 function helperRun(args,keepRunning){
   const local=path.join(runtime,'python.exe');
   const ch=cp.spawn(fs.existsSync(local)?local:value('sPy')||py||'python',['-B',path.join(dir,'engine','window.py')].concat(args),
     {windowsHide:true,stdio:keepRunning?'ignore':['ignore','pipe','ignore']});
   if(keepRunning){ch.on('error',e=>log('window',{why:e.message}));return ch;}
   return new Promise((resolve,reject)=>{
     let out='';
     ch.stdout.on('data',d=>out+=d);ch.once('error',reject);
     ch.once('close',()=>{try{resolve(JSON.parse(out));}catch(e){reject(new Error('Window helper unavailable'));}});
   });
 }
 const studio=window.LJBridge.studio(path.join(dir,'browser'),helperRun,log);
 function sync(){
   hide('custom',value('sModel')!=='custom');
   for(const id of ['connectRow','profileRow','profileNote','extRow'])hide(id,own());
   hide('account',!own());
   // The private browser is Edge or Brave. The link for your own browser is made for Edge and Chrome.
   for(const o of $('sBrowser').options)o.disabled=o.value===(own()?'chrome':'brave');
   if($('sBrowser').selectedOptions[0].disabled){$('sBrowser').value=prefs.sBrowser='auto';save('prefs',prefs);}
   if(own()){
     const signed=studio.signed(value('sBrowser')), name=studio.name(value('sBrowser'));
     tell('accountState',!name?'محتاج Edge أو Brave':signed?'مسجّل':'');
     $('accountState').className=name&&signed?'on':'';
     tell('signNow',signed?'تغيير':'تسجيل الدخول');
     $('signNow').disabled=!name;
   }
 }
 $('sExt').value=helper;
 const oldPrompt=typeof prefs.sPrompt==='string'?prefs.sPrompt.trim():'';
 const draft=read('request',{mode:'default',text:oldPrompt&&oldPrompt!==prompt?oldPrompt:''});
 const request=window.LJRequest(prompt,draft,state=>save('request',state),on=>{
   if(on===undefined){if(face.hinting)face.quiet();return;}
   if(busy||signing)return;
   rest();
   if(on)setTimeout(()=>{if(face.name==='custom')$('request').focus({preventScroll:true});},260);
 });
 const inputs=Array.from(document.querySelectorAll('#settings input:not([readonly]),#settings select,#settings textarea:not([readonly])'));
 for(const e of inputs){
   const key=e.type==='checkbox'?'checked':'value';
   if(e.id in prefs) e[key]=prefs[e.id];
   e.onchange=()=>{
     if(e.type==='number')e.value=String(Math.max(+e.min,Math.min(+e.max,Math.round(e.value==='' ? +e.defaultValue : +e.value))));
     prefs[e.id]=e[key];save('prefs',prefs);if(e.id==='sPy')py='';sync();
   };
 }
 sync();
 for(const n of document.querySelectorAll('.num')){
   const [less,box,more]=n.children;
   for(const [b,d] of [[less,-1],[more,1]]){
     let job=0,held=false;
     const step=()=>{box.value=+box.value+d;box.onchange();}, stop=()=>clearTimeout(job);
     b.onclick=()=>{if(!held)step();held=false;};
     b.onpointerdown=()=>{held=false;stop();job=setTimeout(function again(){held=true;step();job=setTimeout(again,55);},420);};
     b.onpointerup=b.onpointerleave=b.onpointercancel=stop;
   }
 }
 const PANES=['gem','rhythm','system','help'];
 function pane(id){
   for(const p of PANES)hide(p,p!==id);
   document.querySelectorAll('[data-pane]').forEach(e=>e.setAttribute('aria-pressed',String(e.dataset.pane===id)));
   $('settings').style.setProperty('--i',PANES.indexOf(id));$(id).scrollTop=0;
   if(id==='help'){tell('details',guide?path.basename(guide):'');hide('detach',!guide);hide('savedRow',!pending());}
 }
 document.querySelectorAll('[data-pane]').forEach(b=>b.onclick=()=>pane(b.dataset.pane));
 function openSettings(id){if(busy||signing)return;if(wizardOpen)leavePair(false);tell('toolMsg','');if(face.name!=='settings')face.go('settings');pane(id||'gem');}
 function close(){if(face.name==='settings')face.back();}
 $('gear').onclick=()=>openSettings();
 $('face').oncontextmenu=e=>{if(e.target.closest('textarea,input,.sheet'))return;e.preventDefault();openSettings();};
 window.addEventListener('keydown',e=>{if(e.key==='F2'){e.preventDefault();openSettings();}else if(e.key==='Escape'&&face.name==='settings')closePrefs();});
 $('btnClose').onclick=()=>closePrefs();
 $('btnPrompt').onclick=()=>request.select(true);
 $('defaults').onclick=()=>document.querySelectorAll('#rhythm input').forEach(e=>{if(e.type==='checkbox')e.checked=e.defaultChecked;else e.value=e.defaultValue;e.onchange();});
 function copy(id){const e=$(id);e.focus();e.select();return document.execCommand('copy');}
 function copyText(text){
   const e=document.createElement('textarea');e.value=text;e.style.cssText='position:fixed;top:-99px;height:9px';document.body.appendChild(e);e.select();
   try{return document.execCommand('copy');}catch(x){return false;}finally{e.remove();}
 }
 $('copyExt').onclick=()=>tell('copyExt',copy('sExt')?'اتنسخ':'انسخه بإيدك');
 $('copy').onclick=()=>{
   const intent=request.read();
   if(!intent.valid){request.select(true);ask();return;}
   tell('toolMsg',copyText(intent.prompt)?'البرومبت اتنسخ.':'النسخ ما اشتغلش. انسخ البرومبت من تبويب Gemini.');
 };
 $('connect').onclick=()=>{
   try{
     if(win){close();beginPair(true);return;}
     const selected=window.LJBridge.setup(value('sBrowser'),err=>tell('setupInfo',err.message),value('sProfile'));
     $('sBrowser').value=selected;$('sBrowser').onchange();
     tell('setupInfo','حمّل Studio Link مرة واحدة من '+helper+' في المتصفح اللي مسجّل فيه.');
   }catch(e){tell('setupInfo',e.message);}
 };
 $('browse').onclick=()=>{
   const r=window.cep.fs.showOpenDialog(false,false,'Guide audio','',['wav','mp3','m4a','aac','flac','ogg','aif','aiff']);
   if(!r.err && r.data && r.data[0]){guide=r.data[0];pane('help');tell('toolMsg','القص هيشتغل بالملف ده من غير رفع. اقفل الإعدادات واضغط على العدسة.');}
 };
 $('detach').onclick=()=>{guide='';const j=pending();if(j&&j.manual)keep(null);pane('help');tell('toolMsg','');};
 function check(){if(cancel)throw new Error('Cancelled');}
 function env(){
   const e=Object.assign({},process.env,{PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1',OPENBLAS_NUM_THREADS:'1'});
   const key=Object.keys(e).find(k=>k.toUpperCase()==='PATH')||'PATH';
   const dirs=[path.join(runtime,'bin')].concat(win?[]:['/opt/homebrew/bin','/usr/local/bin','/opt/local/bin']);
   e[key]=dirs.concat(e[key]||'').join(path.delimiter);
   if(win && fs.existsSync(path.join(runtime,'bin','ffmpeg.exe'))){
     e.LJ_FFMPEG=path.join(runtime,'bin','ffmpeg.exe'); e.LJ_FFPROBE=path.join(runtime,'bin','ffprobe.exe');
   }
   return e;
 }
 function spawn(exe,args,input,timeout){
   check();
   return new Promise((resolve,reject)=>{
     const ch=cp.spawn(exe,args,{env:env(),cwd:path.dirname(engine),windowsHide:true,stdio:'pipe'});
     child=ch; let stdout='',stderr='';
     const alarm=setTimeout(()=>{ch.kill();reject(new Error('Local engine timeout'));},timeout);
     ch.stdout.setEncoding('utf8');ch.stderr.setEncoding('utf8');
     ch.stdout.on('data',s=>stdout+=s); ch.stderr.on('data',s=>stderr=(stderr+s).slice(-2500));
     ch.stdin.on('error',()=>{});ch.stdin.end(input||'','utf8');
     ch.once('error',e=>{clearTimeout(alarm);reject(e);});
     ch.once('close',code=>{
       if(child===ch)child=null;clearTimeout(alarm);
       if(cancel)return reject(new Error('Cancelled'));
       if(code && !stdout.trim())return reject(new Error(stderr.slice(-700)||'Engine unavailable'));
       resolve(stdout.trim().split(/\r?\n/).pop());
     });
   });
 }
 async function python(){
   if(py)return py;
   const list=value('sPy')?[value('sPy')]:win?[path.join(runtime,'python.exe'),'py','python']:[path.join(runtime,'bin','python3'),'/opt/homebrew/bin/python3','/usr/local/bin/python3','python3'];
   for(const p of list){
     if(!p||(path.isAbsolute(p)&&!fs.existsSync(p)))continue;
     check();
     try{
       const test='import sys,os,shutil,numpy;assert all(shutil.which(os.getenv("LJ_"+x.upper(),x)) for x in ("ffmpeg","ffprobe"));print(sys.executable)';
       const found=await spawn(p,['-c',test],'',16000);
       if(found&&path.isAbsolute(found)){py=found;return py;}
     }catch(e){check();}
   }
   throw new Error('Install the Studio runtime, or set Python with NumPy, FFmpeg and FFprobe in System.');
 }
 async function run(args,array){
   const p=await python();check();
   const line=await spawn(p,['-B','-u',engine].concat(args),array?JSON.stringify(array):'',3600000);
   let result;try{result=JSON.parse(line);}catch(e){throw new Error('Invalid engine response');}
   if(!result.ok)throw new Error(result.error||'Engine failed');
   return result;
 }
 function fail(text){throw Object.assign(new Error(text),{direct:true});}
 function key(sel){return JSON.stringify([sel.project,sel.seq,sel.clips.map(c=>[c.path,c.start,c.end,c.in,c.types,c.motion])]);}
 async function selection(){
   const s=await host('selection');check();
   if(!s.ok)fail(/speed/.test(s.error)?'اختار مقاطع بسرعة عادية.':'راجع المقاطع المحددة وملفاتها الأصلية.');
   if(!s.project)fail('احفظ المشروع الأول.');
   if(!s.seq||!s.clips.length||s.clips.some(c=>c.from!=='timeline'||!(c.end>c.start)))fail('حدّد المقاطع على التايملاين.');
   if(s.clips.some(c=>!path.isAbsolute(c.path)))fail('راجع مسارات الملفات الأصلية.');
   return s;
 }
 // Waits without blocking, and ends at once on cancel.
 function pause(ms){
   return new Promise((resolve,reject)=>{
     const end=Date.now()+ms;
     (function step(){
       if(cancel)return reject(new Error('Cancelled'));
       const left=end-Date.now();
       if(left<=0)return resolve();
       setTimeout(step,Math.min(left,300));
     })();
   });
 }
 async function prepare(s,onlyExport,fresh=false){
   const picture=c=>!/\.(wav|mp3|aif|aiff|m4a|aac|flac|ogg|wma)$/i.test(c.path)&&(!c.types.length||c.types.includes('Video'));
   const video=s.clips.filter(picture), audio=s.clips.filter(c=>!picture(c));
   let guides=[];
   if(!guide&&value('sMode')!=='cloud'&&audio.length&&(video.length||audio.length>1)){
     const info=await run(['roles','--paths','-'],Array.from(new Set(audio.map(c=>c.path))));
     guides=audio.filter(c=>info.guide[c.path]||/_GUIDE(?:_synced)?\./i.test(c.path));
     if(guides.length>1&&!onlyExport&&!fresh)fail('حدّد ملف دليل واحد بس.');
   }
   const clips=video.length?video:audio.filter(c=>!guides.includes(c)&&c.path!==guide);
   if(!clips.length)fail('حدّد المقاطع الأصلية.');
   const folder=value('sOut')||path.join(path.dirname(s.project),'LJ_SmartCut');
   if(!path.isAbsolute(folder))fail('اختار مسار كامل لحفظ الملفات.');
   fs.mkdirSync(folder,{recursive:true});
   const base=path.join(folder,'LJ_'+Date.now()+'_'+rnd().slice(0,6));
   clips.forEach(c=>c.role='source');guides.forEach(c=>c.role='guide');
   return {project:s.project,doc:s.doc||'',key:key(s),seq:s.seq,clips,existing:fresh?null:guides[0],base,started:Date.now()};
 }
 async function mix(j){
   phase('بيجهّز صوت المقاطع',0);
   try{j.mix=await run(['rawmix','--clips','-','--out',j.base+'.mp3'],j.clips);}
   catch(e){
     check();log('mix',{why:e.message});
     await pause(2500);  // a file on a cloud or network drive can need a moment
     j.mix=await run(['rawmix','--clips','-','--out',j.base+'.mp3'],j.clips);
   }
   face.sound(j.mix.curve);
 }
 function model(){
   const m=value('sModel');
   if(m==='custom'&&!value('sCustom'))fail('اكتب اسم الموديل من الإعدادات.');
   return m==='custom'?'exact:'+value('sCustom'):m;
 }
 const keep=j=>save('work',j);
 // What it does right now. step: which of the four parts that is, 0 to 3, or -1 for the same one.
 function phase(text,step,o){
   if(cancel)return;
   clearTimeout(begun);tell('last',text);
   face.work(text,Object.assign({step:step===undefined?-1:step},o));
 }
 const PHASES={open:['بيفتح Gemini',0],prepare:['بيجهّز المهمة',0],upload:['بيرفع الصوت لـ Gemini',0],sent:['Gemini بيسمع وبيختار',1],wait:['Gemini بيسمع وبيختار',1],ready:['بيستلم الملف',1],fetch:['بيستلم الملف',1],
   net:['مستني الإنترنت يرجع',-1,{warm:true,halt:true}],offline:['بيعيد الاتصال بالمتصفح',-1,{halt:true}],signin:['سجّل دخول في نافذة جوجل',-1,{warm:true,halt:true,note:'وهيكمّل لوحده'}]};
 function newLink(j){
   return {token:rnd(),mp3:j.mix.mp3,prompt:j.prompt,followUp:j.followUp,custom:j.custom,model:j.model,version:VERSION,
     outBase:j.base+'_GUIDE'+(j.tries?'_'+(j.tries+1):''),extDir:helper,browser:value('sBrowser'),profile:value('sProfile'),
     background:value('sWindow')==='background',own:own()};
 }
 async function roundtrip(j,resume){
   check();
   let last='',asked=false;
   function progress(info){
     const p=PHASES[info.stage];
     if(!p||last===info.stage||(info.text==='Working'&&last&&last!=='offline'))return;  // a heartbeat is not news
     last=info.stage;log('stage',{stage:last});phase(...p);
     if(!j.link.own)return;
     // Google ended the session. The same hidden window is shown for signing in, then the job goes on by itself.
     if(last==='signin'){asked=true;studio.setSigned(false);studio.show();}
     else if(asked&&last!=='net'&&last!=='offline'){asked=false;studio.setSigned(true);studio.hide();}
   }
   j.link.studio=studio;j.link.log=log;
   active=window.LJBridge.run(j.link,progress,resume);
   active.onready=()=>keep(j);
   try{return await active.promise;}
   catch(e){
     // The original helper can only select a named model. Retry only a proven
     // pre-upload miss, never a timeout, a sent task or a resumed job.
     if(e.code!=='LJ_LEGACY_MODEL'||resume||j.link.model==='current')throw e;
     active=null;
     Object.assign(j.link,{browser:j.link.session.which,profile:j.link.session.profile,model:'current',token:rnd()});
     delete j.link.port;
     check();
     active=window.LJBridge.run(j.link,progress,false);
     active.onready=()=>keep(j);
     return await active.promise;
   }finally{active=null;}
 }
 async function checked(j,file){
   const precise=!!j.link||!!j.custom;
   const args=['guidecheck','--raw',j.mix.mp3,'--guide',file,'--out',j.base+(precise?'_GUIDE_synced.wav':'_GUIDE_synced.mp3')];
   if(precise){
     args.push('--samples',String(j.mix.samples||Math.round(j.mix.duration*48000)));
     if(j.custom)args.push('--custom');
   }
   phase('بيراجع الملف',1);
   const g=await run(args);
   log('guide',{match:g.match,kept:g.kept,fixed:g.fixed,rescued:!!g.rescued});
   return g.guide;
 }
 // Gemini's guide, whatever it takes: a failed attempt starts a new one with a clean page.
 async function guideOf(j){
   if(j.file&&!j.cloud)return checked(j,j.file);
   for(;;){
     try{
       if(j.file&&!fs.existsSync(j.file))delete j.file;
       if(!j.file){
         const resume=!!(j.link&&j.link.port);
         if(!resume)j.link=newLink(j);
         log('attempt',{n:(j.tries||0)+1,resume,own:j.link.own,seconds:Math.round(j.mix.duration)});
         j.file=await roundtrip(j,resume);keep(j);
       }
       return await checked(j,j.file);
     }catch(e){
       if(cancel||e.direct)throw e;
       log('attempt-failed',{n:(j.tries||0)+1,code:e.code,why:e.message});
       j.tries=(j.tries||0)+1;j.why=explain(e).text;
       delete j.link;delete j.file;keep(j);
       // A browser that never answered once will not answer a third time.
       if(['nobrowser','notask','signin'].includes(e.code)||j.tries>=(e.code==='silent'?2:3))return lastResort(j,e);
       phase('بيحاول تاني مع Gemini',0);
       await pause(5000*j.tries);
     }
   }
 }
 // Never the same as Gemini's choice of takes, and the panel says so. It is a finished cut instead of a stop.
 function lastResort(j,e){
   if(!$('sFinish').checked)throw e;
   log('local-cut',{why:e.message});
   j.local=true;
   return j.mix.mp3;
 }
 async function build(j){
   const opts={jl_variety:$('sJL').checked};
   Object.entries({sGap:'gap',sEnd:'end_gap',sMin:'min_shot',sPause:'pause_min',sDram:'dramatic_min',sUtt:'utt_gap'}).forEach(([k,v])=>opts[v]=+value(k));
   const name=j.clips[0].name.replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|]/g,'_').slice(0,90)+(j.local?'_CUT_SILENCES':'_CUT');
   const args=['cut','--clips','-','--xml',j.base+(j.local?'_SILENCES':'')+'.xml','--name',name,'--opts',JSON.stringify(opts)];
   if(!$('sEndOn').checked)args.push('--no-ending');
   if(j.seq.w&&j.seq.h)args.push('--frame',j.seq.w+'x'+j.seq.h);
   if(j.seq.fps>0)args.push('--fps',String(j.seq.fps));
   phase(j.local?'بيقص على السكتات':'بيقص',2,j.local?{warm:true,note:'Gemini ما كملش'}:null);
   const g=j.existing||{role:'guide',path:j.guide,name:path.basename(j.guide),types:['Audio'],start:j.mix.t0,end:j.mix.t0+j.mix.duration,in:0};
   const r=await run(args,j.clips.concat(g));
   if(r.picture&&j.mix&&j.mix.curve)delete r.picture.curve;  // the panel has it already
   return {xml:r.xml,sequence:r.sequence,pieces:r.pieces,seconds:r.duration_sec,picture:r.picture};
 }
 // The cut is ready. It goes into the project it came from, even if another one is in front or it was closed meanwhile.
 async function place(j){
   const p=j.cut.picture||{};
   face.cut({seconds:p.seconds||(j.mix?j.mix.duration:0),total:j.cut.seconds,pieces:p.pieces,curve:p.curve},'بيحط القص في المشروع');
   for(let told=false;;told=true){
     const w=await askHost('where',j.project,j.doc,j.seq.id);
     check();
     if(w.ok&&w.open)break;
     if(!told)phase('القص جاهز',3,{warm:true,halt:true,act:'إلغاء',note:'افتح المشروع عشان يتحط فيه'});
     await pause(3000);
   }
   locked=true;phase('بيحط القص في المشروع',3,{act:''});
   const ctx={project:j.project,doc:j.doc,seqId:j.seq.id,motion:j.clips.filter(c=>c.motion&&c.motion.length).map(c=>({path:c.path,props:c.motion}))};
   let placed=null;
   if(!j.existing&&!j.local&&!j.placed){
     placed=await host('placeGuide',j.guide,j.seq.id,j.mix.t0,j.mix.duration,j.project,j.doc).catch(e=>({ok:false,error:e.message}));
     j.placed=true;keep(j);
     log('guide-placed',placed);
   }
   let h=await host('import',j.cut.xml,j.cut.sequence,ctx);
   for(let n=0;h.pending&&n<90;n++){await pause(1000);h=await askHost('landed',h.before,j.cut.sequence,ctx);}
   if(!h.ok)throw new Error(h.error+' XML '+j.cut.xml);
   keep(null);log('done',{pieces:j.cut.pieces,seconds:j.cut.seconds,local:!!j.local,tries:j.tries||0,took:Math.round((Date.now()-j.started)/1000)});
   const n=face.pieces(j.cut.pieces), here=h.opened===false?'السيكونس في فولدر LJ\u00a0Smart\u00a0Cut':'السيكونس مفتوح قدامك';
   const loud=placed&&placed.ok&&!placed.muted?'اكتم مسار الدليل '+placed.track+' في السيكونس الأصلي':'';
   if(j.local)face.done('اتقص على السكتات بس',[tidy(j.why||'Gemini ما رجّعش ملف'),h.opened===false?here:''].filter(Boolean).join('. '),{warm:true,run:()=>rest()});
   else face.done('تم القص',n+'، و'+here+(loud?'. '+loud:''),{warm:!!loud,run:()=>rest()});
   tell('last',[h.sequence,n,face.clock(j.cut.seconds),j.cut.xml].concat(placed&&!placed.ok?['ملف الدليل ما اتحطش على التايملاين: '+placed.error]:[],j.local?['على السكتات بس، من غير Gemini']:[]).join(' · '));
   if(j.manual)guide='';
 }
 // Every step is saved, so a run that was interrupted goes on from the last finished one.
 async function carryOn(j){
   j.live=true;keep(j);
   if(!j.existing&&!(j.mix&&fs.existsSync(j.mix.mp3))){await mix(j);keep(j);}
   else if(j.mix)face.sound(j.mix.curve);
   if(!j.existing&&!j.manual&&j.mix.bytes>100000000){keep(null);fail('التحديد طويل على Gemini. قسّمه على أجزاء أصغر.');}
   if(!j.cut||!fs.existsSync(j.cut.xml)){
     delete j.cut;
     if(!j.existing&&!(j.guide&&fs.existsSync(j.guide))){j.guide=await guideOf(j);keep(j);}
     try{j.cut=await build(j);}
     catch(e){
       if(cancel||j.existing||j.manual||j.local)throw e;
       log('draft',{why:e.message});
       j.why=explain(e).text;j.guide=lastResort(j,e);j.cut=await build(j);
     }
     keep(j);
   }
   check();
   await place(j);
 }
 function pending(){
   const j=read('work',null);
   if(!j||j.v!==29||!(Date.now()-j.started<172800000)){if(j)keep(null);return null;}
   return j;
 }
 // «Local only» is a promise: a run that would still upload is not continued under it.
 const allowed=j=>!j.cloud||value('sMode')!=='local'||!!(j.file||j.guide);
 async function start(){
   const intent=request.read(), old=pending();
   let s;
   try{s=await selection();}
   catch(e){  // nothing is selected, but a run is waiting to be finished
     if(old&&!cancel&&e.direct&&allowed(old)){log('resume',{});return carryOn(old);}
     throw e;
   }
   if(old&&old.key===key(s)&&(!intent.valid||old.prompt===intent.prompt)&&(!guide||old.manual===guide)&&allowed(old)){log('resume',{});return carryOn(old);}
   if(!intent.valid)fail('اكتب المطلوب الأول. أو ارجع لـ «افتراضي».');
   if(intent.custom&&!guide&&value('sMode')==='local')fail('«مخصّص» محتاج Gemini. غيّر مصدر الاختيار من الإعدادات، أو ارجع لـ «افتراضي».');
   if(old){log('replaced',{});keep(null);}
   const j=await prepare(s,false,intent.custom);
   Object.assign(j,{v:29,prompt:intent.prompt,followUp:intent.followUp,custom:intent.custom});
   log('start',{clips:j.clips.length,custom:intent.custom,mode:value('sMode'),window:value('sWindow'),existing:!!j.existing,version:VERSION});
   if(j.existing)return carryOn(j);
   if(!guide&&value('sMode')==='local')fail('ناقص ملف الدليل. حدّده مع المقاطع، أو اختاره من الإعدادات.');
   if(guide){j.file=j.manual=guide;}
   else{
     j.cloud=true;j.model=model();
     if(!own())window.LJBridge.check(value('sBrowser'));
     else if(studio.name(value('sBrowser'))&&!studio.signed(value('sBrowser')))await signIn(false);
     check();
   }
   await carryOn(j);
 }
 function tick(){face.time(face.clock(Math.floor((Date.now()-started)/1000)));}
 // The real reason, in words. The full text stays in Settings and in the log.
 function explain(e){
   const t=String(e.message||e), c=e.code||'';
   const say=(text,tab)=>({text,tab:tab||'help'});
   if(e.direct)return say(t);
   if(c==='nobrowser'||/No suitable browser/i.test(t))return say('محتاج Edge أو Brave على الجهاز. ثبّت واحد منهم وجرّب تاني.','gem');
   if(c==='notask')return say('الحساب ده مفيهوش «المهام». Gemini بيقص عن طريقها، فجرّب حساب تاني.',own()?'sign':'gem');
   if(c==='signin'||/^Sign in to Gemini/i.test(t))return say('محتاج تسجيل دخول بجوجل.',own()?'sign':'gem');
   if(c==='closed')return say('نافذة جوجل اتقفلت. تسجيل الدخول ما كملش.','sign');
   if(c==='attach')return say('Gemini ما قبلش ملف الصوت.');
   if(c==='nofile')return say('Gemini رد من غير ملف صوتي.');
   if(c==='transfer')return say('الملف اتعمل بس ما اتنزلش.');
   if(c==='stuck')return say('Gemini وقف في نص الشغل.');
   if(c==='busy')return say('في مهمة تانية شغالة في نفس المتصفح.');
   if(c==='silent')return say('المتصفح الخاص ما اشتغلش، ومفيش حاجة اتبعتت لـ Gemini.','gem');
   if(c==='offline'||c==='lost'||/Studio Link (offline|heartbeat)/i.test(t))return say(own()?'المتصفح الخاص ما ردّش.':'المتصفح ما ردّش. افتحه أو اعمل Reload لإضافة LJ Studio Link.','gem');
   if(/multiple linked/i.test(t))return say('في أكتر من بروفايل. حدّد البروفايل من الإعدادات.','gem');
   if(/link missing|Legacy browser|install edge/i.test(t))return say('المتصفح مش متوصل. راجع الإعدادات.','gem');
   if(/without muting/i.test(t))return say('Gemini رجّع الصوت زي ما هو.');
   if(/silent file|is empty/i.test(t))return say('Gemini رجّع ملف ساكت.');
   if(/drift|does not match/i.test(t))return say('ملف Gemini مش مطابق للصوت.');
   if(/no sound to send|No sound found/i.test(t))return say('المقاطع المحددة مفيهاش صوت.');
   if(/decoding failed/i.test(t))return say('ملف من المقاطع مش بيتقري. راجع الملف الأصلي.');
   if(/Install the Studio runtime|Engine unavailable/i.test(t))return say('المحرك مش شغال. ثبّت البلجن تاني، أو حدّد Python فيه NumPy وFFmpeg.','system');
   if(/ XML /.test(t))return say('بريمير ما استوردش القص.');
   if(/ENOSPC/i.test(t))return say('مفيش مساحة على الهارد.');
   if(/EACCES|EPERM/i.test(t))return say('مكان الحفظ مقفول. اختار فولدر تاني من الإعدادات.','system');
   return say('حصل خطأ: '+t.replace(/\s+/g,' ').slice(0,90));
 }
 // ---- what the panel shows when nothing runs
 const tidy=text=>text.replace(/\s*\.\s*$/,'');
 const resting=()=>request.read().custom?'custom':'ready';
 function rest(t,s,ms){face.go(resting(),t?{hint:[t,s||''],ms}:{});}
 function ask(){face.hint('اكتب المطلوب الأول','أو ارجع لـ «افتراضي»');$('request').focus();}
 // What went wrong, what is safe, and the one thing to press. again: the same once more. next: what waits for a sign-in.
 function problem(e,again,j,next){
   const x=explain(e), m=/^(.+?)\.\s+(.+)$/.exec(tidy(x.text)), t=m?m[1]:tidy(x.text), s=m?m[2]:'';
   if(e.direct)return rest(t,s);  // something to do on the timeline first: said where the next press is
   const both=saved=>[s,j?saved:''].filter(Boolean).join('. '), leave=j?['قص جديد',()=>{keep(null);rest();}]:['رجوع',()=>rest()];
   if(x.tab==='sign')face.go('error',{t,s:both('القص محفوظ، وهيكمّل لوحده بعدها'),act:e.code==='notask'?'غيّر الحساب':'تسجيل الدخول بجوجل',icon:'person',run:()=>signAlone(e.code==='notask',next),fine:[leave]});
   else{
     const retry={act:j?'كمّل القص':'جرّب تاني',icon:'play',run:again}, o={t,s:both('القص محفوظ وهيكمّل من مكانه')};
     // Something has to be changed in the settings first. Coming back from there, the button tries again.
     if(x.tab==='system'||x.tab==='gem'&&!own())Object.assign(o,{act:'الإعدادات',icon:'settings',run:()=>{openSettings(x.tab);Object.assign(face.kept.o,retry);},fine:[leave]});
     else Object.assign(o,retry,{fine:x.tab==='help'?[leave]:[['الإعدادات',()=>openSettings(x.tab)],leave]});
     face.go('error',o);
   }
 }
 // The saved run if there is one, else a new one with what is selected.
 function goOn(){const j=pending();if(!j||!allowed(j))return start();log('resume',{});return carryOn(j);}
 let begun=0;
 async function guard(work,since,aside){
   if(busy)return;
   close();
   busy=true;locked=false;cancel=false;started=since||Date.now();face.sound(null);
   tick();timer=setInterval(tick,1000);
   // Most refusals come back at once. The picture changes only when there is something to wait for.
   begun=setTimeout(()=>{if(face.name!=='busy'&&face.name!=='wait'&&!face.fin)phase('بيجهّز صوت المقاطع',0);},180);
   try{await work();}
   catch(e){
     if(cancel){if(!aside)keep(null);log('cancelled',{});rest('اتلغى','',2400);}
     else{
       const j=aside?null:pending();
       if(j){j.live=false;keep(j);}  // nothing that was finished is thrown away
       log('stopped',{code:e.code,why:String(e.message||e),pending:!!j});
       tell('last',String(e.message||e).slice(0,700));
       const again=()=>guard(aside?work:goOn,0,aside);
       problem(e,again,j,again);
     }
   }finally{clearTimeout(begun);clearInterval(timer);busy=locked=cancel=false;sync();}
 }
 face.onstart=()=>{
   if(busy||signing)return;
   if(!request.read().valid&&!pending())return ask();
   guard(start);
 };
 face.oncancel=()=>{
   if(!busy||locked||Date.now()-started<550)return;
   locked=true;face.work('بيلغي',{act:''});cancel=true;
   if(active)active.cancel();if(child)child.kill();
 };
 $('export').onclick=()=>guard(async()=>{
   const j=await prepare(await selection(),true);
   await mix(j);tell('last',j.mix.mp3);log('export',{});rest('الصوت اتصدّر','في فولدر '+path.basename(path.dirname(j.mix.mp3)),7000);
 },0,true);
 $('test').onclick=async()=>{
   if(busy)return;
   busy=true;$('test').disabled=true;$('btnClose').disabled=true;tell('health','بيفحص…');py='';
   try{tell('health','كله شغال · '+await python());}catch(e){tell('health',explain(e).text);}
   finally{busy=false;$('test').disabled=false;$('btnClose').disabled=false;}
 };
 $('discard').onclick=()=>{
   if(busy)return;
   keep(null);hide('savedRow');tell('last','');tell('toolMsg','اتمسح.');
   if(face.kept.name==='error')face.kept={name:resting(),o:{}};  // it offered to go on with it
 };
 // ---------------------------------------------------------------- the Google account of the Studio browser
 // The user signs in on Google's own page in a normal window. Studio only learns that Gemini opened, never the password.
 let signing=null;
 function needsSign(){return own()&&value('sMode')!=='local'&&!guide&&!!studio.name(value('sBrowser'))&&!studio.signed(value('sBrowser'));}
 function openSign(waiting,now){
   if(waiting)face.go('wait',{run:()=>studio.show(),fine:[['إلغاء',()=>{if(signing)signing.cancel();}]]});
   else face.go('sign',{now,run:()=>signAlone(false),fine:[['بعدين',()=>rest()],['محلي فقط',localOnly]]});
 }
 function localOnly(){
   $('sMode').value='local';$('sMode').onchange();request.select(false);
   rest('محلي فقط','حدّد ملف الدليل مع المقاطع',9000);
 }
 async function signIn(change){
   const job={kind:'login',token:rnd(),own:true,change:!!change,browser:value('sBrowser'),version:VERSION,extDir:helper,studio,log};
   log('signin',{change:!!change});
   openSign(true);
   signing=window.LJBridge.run(job,()=>{},false);
   if(change)signing.onready=()=>studio.setSigned(false);
   try{
     const r=await signing.promise;
     studio.setSigned(true);log('signed',{task:r.task});
     await studio.close();  // closing normally is what saves the sign-in
     return r.task;
   }catch(e){
     if(e.code==='cancelled')fail('ما اتسجلش دخول. اضغط على العدسة لما تحب تسجّل.');
     throw e;
   }finally{signing=null;sync();}
 }
 // next: what was waiting for the sign-in goes on by itself
 async function signAlone(change,next){
   if(busy||signing)return;
   busy=true;
   let task=false,bad=null;
   try{task=await signIn(change);if(!task)bad=Object.assign(new Error('Tasks missing'),{code:'notask'});}
   catch(e){bad=e;log('signin-failed',{code:e.code,why:e.message});}
   finally{busy=false;}
   if(bad)problem(bad,()=>signAlone(change,next),next?pending():null,next);
   else if(next)next();
   else rest('اتسجل الدخول','',2700);
 }
 $('signNow').onclick=()=>signAlone(studio.signed(value('sBrowser')));
 $('openLog').onclick=()=>{tell('logPath',logFile);$('logPath').title=logFile;if(win)cp.spawn('explorer.exe',['/select,'+logFile],{detached:true,stdio:'ignore'}).unref();};
 // The installer and this wizard use only the current Windows user's native host.
 // Reaching the wizard or completing a connection never submits a job.
 const bridge=window.LJBridge;
 let wizardOpen=false, generation=0, retry=0, checking=false, target=null, watchUntil=0;
 function canPair(){return win&&value('sMode')!=='local'&&!guide&&value('sWindow')==='background'&&!!bridge.connected;}
 function closePrefs(){
   if(canPair()){close();beginPair(false);}
   else if(needsSign()&&!pending())openSign(false);
   else if(face.under==='sign')rest();
   else close();
 }
 function leavePair(ready,quiet=false){
   stopTour();
   setPreparing(false);setupFailed=false;
   generation++;clearTimeout(retry);checking=false;wizardOpen=false;
   hide('linkWizard');face.cover(false);
   if(ready&&!quiet)rest('تم الربط','',2700);
 }
 function steps(lines){
   const list=$('linkSteps');list.textContent='';
   for(const line of lines){const item=document.createElement('li');item.textContent=line;list.appendChild(item);}
   hide('linkSteps',!lines.length);
 }
 const tour=window.LJTour($('liveDisplay'));
 let fresh=false;
 function stopTour(){
   tour.stop();hide('copyPathOnly');
   $('linkWizard').classList.remove('guided');
   hide('tourBrowsers');hide('tourFresh');
 }
 $('watchTour').onclick=()=>{
   let browser=value('sBrowser');
   if(browser==='auto'){try{browser=bridge.check('auto');}catch(e){browser='chrome';}}
   window.LJPreviewTour(browser);
 };
 const browserButtons=Array.from($('tourBrowsers').querySelectorAll('button'));
 for(const b of browserButtons)b.onclick=()=>{
   const which=b.dataset.browser;
   if(preparing||busy||!wizardOpen||!target||which===target.which)return;
   $('sBrowser').value=which;$('sBrowser').onchange();

   beginPair(true);
 };
 $('tourFresh').onclick=()=>{fresh=!fresh;renderPair();};
 function renderPair(){
   const name=target.which==='edge'?'Edge':'Chrome';
   const published=target.which==='edge'&&!!bridge.listing(helper);
   const known=target.known&&!fresh;
   $('linkWizard').classList.remove('stepping');
   steps([]);hide('copyPathOnly');hide('linkPath');tell('linkStatus','');
   tell('linkTitle',known?'توصيل '+name:published?'تثبيت على Edge':'ربط المتصفح');
   tell('linkIntro',known?'افتح المتصفح المعتاد. لو الاتصال مرجعش، اتبع الشرح.':'لما تضغط على العدسة، صوت المقاطع المحددة بيتبعت لـ Gemini بحسابك.');
   tell('linkAction',known?'فتح إضافات '+name:published?'تثبيت على Edge':'نسخ المسار وفتح '+name);
   $('linkAction').disabled=false;
   if(!published){
     $('linkWizard').classList.add('guided');
     hide('tourBrowsers',false);
     for(const b of browserButtons){
       b.setAttribute('aria-pressed',String(b.dataset.browser===target.which));
       try{bridge.check(b.dataset.browser);b.disabled=false;b.title='';}
       catch(e){b.disabled=true;b.title='المتصفح غير مثبّت';}
     }
     hide('tourFresh',!target.known);
     tell('tourFresh',fresh?'الإضافة موجودة بالفعل؟':'مش لاقي الإضافة؟ شرح التثبيت');
     tour.start(target.which,known);
   }
   $('linkWizard').scrollTop=0;
 }

 async function checkPair(manual){
   if(preparing||setupFailed||!wizardOpen||checking||!target||busy)return;
   const round=generation;checking=true;clearTimeout(retry);
   let ok=false;
   try{ok=await bridge.connected(helper,target.which,target.store);}catch(e){}
   if(round!==generation)return;
   checking=false;
   if(ok){
     if(face.name==='settings')return;
     leavePair(true);
     return;
   }
   if(manual)tell('linkStatus','لسه مفيش اتصال. تأكد إن الإضافة شغّالة.');
   if(Date.now()<watchUntil)retry=setTimeout(()=>checkPair(false),1400);
 }
 let preparing=false, setupFailed=false;
 function setPreparing(active){
   preparing=active;
   $('linkWizard').classList.toggle('preparing',active);
   $('linkWizard').setAttribute('aria-busy',String(active));
   $('linkAction').disabled=active;
 }
 async function beginPair(force){
   if(busy||(!force&&!canPair()))return;
   const round=++generation;checking=false;clearTimeout(retry);
   stopTour();fresh=false;
   target=null;setupFailed=false;
   wizardOpen=true;face.cover(true);
   $('linkWizard').classList.remove('stepping');
   steps([]);hide('copyPathOnly');hide('linkPath');tell('linkStatus','');
   setPreparing(true);
   tell('linkTitle','جاري فحص الاتصال…');
   tell('linkIntro','');
   hide('linkWizard',false);$('linkWizard').focus({preventScroll:true});  // the screen, not a button: a stray Space presses nothing
   let repaired=false;
   try{
     target=bridge.session({browser:value('sBrowser'),profile:value('sProfile'),background:true,extDir:helper,setup:true});
     if(target.legacy)target=Object.assign({},target,{known:false,store:target.which==='edge'&&!!bridge.listing(helper)});
     const choice=target;
     repaired=await bridge.ensureLink(dir,helper,choice.which,text=>{
       if(round===generation)tell('linkTitle',text);
     });
     if(round!==generation)return;
     if(repaired)tell('linkTitle','جاري توصيل المتصفح…');
     // Allow the enabled extension to reconnect after an interrupted host.
     for(let attempt=0;attempt<(choice.known?5:1);attempt++){
       if(round!==generation)return;
       const ok=await bridge.connected(helper,choice.which,choice.store);
       if(round!==generation)return;
       if(ok){
         leavePair(true,!force&&!repaired);
         return;
       }
       if(choice.known&&attempt<4)await new Promise(resolve=>setTimeout(resolve,380));
     }
   }catch(e){
     if(round!==generation)return;
     setPreparing(false);setupFailed=true;
     tell('linkTitle','تعذّر تجهيز الاتصال');
     tell('linkIntro',/Multiple linked/i.test(e.message)?'حدّد المتصفح والبروفايل من الإعدادات.':/Install Edge/i.test(e.message)?'ثبّت Edge أو Chrome ثم أعد الفحص.':'راجع تثبيت Studio أو اختار الوضع المحلي.');
     tell('last',String(e.message).slice(0,300));
     tell('linkAction','إعادة المحاولة');
     return;
   }
   if(round!==generation)return;
   setPreparing(false);renderPair();
   watchUntil=Date.now()+180000;
   retry=setTimeout(()=>checkPair(false),1200);
 }

 $('linkAction').onclick=async()=>{
   if(preparing||busy||!wizardOpen)return;
   if(setupFailed)return beginPair(true);
   if(!target)return;
   const round=generation;
   $('linkAction').disabled=true;
   const published=target.which==='edge'&&!!bridge.listing(helper);
   const loadFolder=!published&&(!target.known||fresh);
   let copied=false;
   if(loadFolder){
     $('linkPath').value=helper;hide('linkPath',false);
     try{copied=copy('linkPath');}catch(e){}
   }
   tell('linkStatus','جاري تجهيز الاتصال…');
   try{
     // Registration has already been verified during panel startup.
     if(round!==generation)return;
     if(await bridge.connected(helper,target.which,target.store)){
       if(round===generation)leavePair(true);
       return;
     }
     if(round!==generation)return;
     const browser=target.which==='edge'?'Edge':'Chrome';
     $('linkWizard').classList.add('stepping');
     tell('linkTitle','كمّل في '+browser);
     if(!published)tour.start(target.which,target.known&&!fresh);
     if(target.known&&!fresh){
       steps(['دور على LJ Studio Link وفعّلها لو متوقفة.','اضغط Reload لو الإضافة محتاجة تحديث، وراجع أذونات المتصفح.','لو مش موجودة، فعّل Developer mode ثم Load unpacked والصق المسار.']);
     }else if(published){
       steps(['اختار Get أو الحصول على.','راجع الصلاحيات واضغط Add extension لإكمال التثبيت.']);
     }else{
       steps(['فعّل Developer mode في صفحة الإضافات.','اضغط Load unpacked أو تحميل غير مضغوط.',copied?'الصق المسار بـ Ctrl + V واختار المجلد.':'انسخ المسار من هنا والصقه في نافذة اختيار المجلد.']);
     }
     tell('linkAction',loadFolder?'نسخ المسار وفتح '+browser:'فتح الصفحة تاني');
     tell('linkStatus',loadFolder?(copied?'المسار اتنسخ. في انتظار الاتصال…':'اضغط على المسار أعلاه لنسخه يدويًا.'):'في انتظار الاتصال…');
     if(copied)hide('linkPath');
     hide('copyPathOnly',!loadFolder);
     bridge.openInstall(helper,target.which,target.profile,target.known&&!fresh,()=>tell('linkStatus','تعذّر فتح المتصفح. راجع تثبيته.'));
     watchUntil=Date.now()+180000;checkPair(false);
   }catch(e){tell('linkStatus','تعذر تجهيز الوصلة. راجع تثبيت Studio على ويندوز.');}
   finally{if(round===generation)$('linkAction').disabled=false;}
 };
 $('copyPathOnly').onclick=()=>{
   if(!wizardOpen||preparing||busy)return;
   const top=$('linkWizard').scrollTop;
   $('linkPath').value=helper;hide('linkPath',false);
   let ok=false;try{ok=copy('linkPath');}catch(e){}
   if(ok){
     hide('linkPath');$('copyPathOnly').focus();$('linkWizard').scrollTop=top;
     tell('linkStatus','اتنسخ المسار تاني. الصقه في خانة المجلد.');
   }else tell('linkStatus','اضغط Ctrl + C لنسخ المسار.');
 };
 $('linkPath').onclick=()=>{if(copy('linkPath'))tell('linkStatus','تم نسخ المسار.');else tell('linkStatus','اضغط Ctrl + C لنسخ المسار.');};
 $('linkCheck').onclick=()=>{if(setupFailed)beginPair(true);else{watchUntil=Date.now()+60000;checkPair(true);}};
 $('linkPrefs').onclick=()=>openSettings('gem');
 $('linkLocal').onclick=()=>{
   leavePair(false);localOnly();
 };
 window.addEventListener('focus',()=>{if(wizardOpen)checkPair(false);});
 // A run that was cut off, by a crash or by closing Premiere, goes on by itself once its project is open.
 async function recover(){
   for(;;){
     const j=pending();
     if(!j||!j.live||busy||!allowed(j))return;
     let w=null;
     try{w=await host('where',j.project,j.doc,j.seq.id);}catch(e){}
     if(busy)return;
     if(w&&w.ok&&w.open){
       log('recover',{});
       await guard(async()=>{phase('بيكمّل القص من مكانه');await carryOn(pending());},j.started);
       return;
     }
     await new Promise(r=>setTimeout(r,4000));
   }
 }
 // ---- the line under the lens: what a press would work on. Premiere is asked only while somebody can see the answer.
 function line(g){
   const p=pending(), j=p&&allowed(p)?p:null, local=value('sMode')==='local';
   const by=guide||g.guide&&value('sMode')!=='cloud'&&!request.read().custom;  // a finished guide does the choosing
   if(j&&j.live)return ['ابدأ القص','القص اللي وقف هيكمّل لما تفتح مشروعه'];
   if(j&&!g.n)return ['كمّل القص','القص اللي وقف لسه محفوظ'];
   if(!g.open)return ['ابدأ القص','افتح السيكونس اللي فيه المقاطع'];
   if(!g.n||local&&!by)return ['ابدأ القص',local&&!guide?'حدّد المقاطع ومعاها ملف الدليل':'حدّد المقاطع على التايملاين'];
   if(g.many)return ['ابدأ القص','مقاطع كتير محددة'];
   return ['ابدأ القص',[face.tally(g.n,'مقطع واحد محدد','مقطعين محددين','مقاطع محددة','مقطع محدد'),face.clock(g.seconds)].concat(by?'بدليل جاهز':[]).join(' · ')];
 }
 async function look(){
   const from=Date.now();
   if(!busy&&!signing&&face.idling)try{const g=await host('glance');if(!busy&&g.ok)face.idle(...line(g));}catch(e){}
   setTimeout(look,Math.max(1500,(Date.now()-from)*25));  // never more than a small part of Premiere's time
 }
 try{cep.addEventListener('com.adobe.csxs.events.WindowVisibilityChanged',e=>face.show(String(e&&e.data)!=='false'));}catch(e){}
 tell('version','LJ Smart Cut Studio '+VERSION);
 log('panel',{version:VERSION,window:value('sWindow'),signed:studio.signed(value('sBrowser')),graphics:face.graphics(),size:[innerWidth,innerHeight,devicePixelRatio]});
 const waiting=pending();
 face.go(resting(),{now:true});
 if(waiting&&waiting.live)recover();
 else if(canPair())beginPair(false);
 else if(!waiting&&needsSign())openSign(false,true);
 look();
})();
