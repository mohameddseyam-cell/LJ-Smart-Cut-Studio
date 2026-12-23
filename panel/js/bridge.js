/* Studio Link. Each task has an independent loopback address and a random token. */
(function(){
 'use strict';
 const fs=require('fs'),os=require('os'),http=require('http'),path=require('path'),cp=require('child_process');
 const mac=process.platform==='darwin';
 const home=path.join(mac?path.join(os.homedir(),'Library','Application Support'):(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')),'LJ Smart Cut Studio');
 // Any browser of this family will do. The first one found is used.
 const KNOWN=[
   ['edge','Microsoft Edge','Microsoft/Edge/Application/msedge.exe','Microsoft Edge'],
   ['chrome','Google Chrome','Google/Chrome/Application/chrome.exe','Google Chrome'],
   ['brave','Brave','BraveSoftware/Brave-Browser/Application/brave.exe','Brave Browser'],
   ['vivaldi','Vivaldi','Vivaldi/Application/vivaldi.exe','Vivaldi'],
   ['chromium','Chromium','Chromium/Application/chrome.exe','Chromium']
 ];
 function browser(which){
   const known=KNOWN.find(b=>b[0]===which);
   if(!known)return undefined;
   const name=known[3];
   const roots=mac?['/Applications',path.join(os.homedir(),'Applications')]:[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA];
   const rel=mac?name+'.app/Contents/MacOS/'+name:known[2];
   return roots.filter(Boolean).map(d=>path.join(d,rel)).find(p=>fs.existsSync(p));
 }
 function check(which){
   const found=((which==='edge'||which==='chrome')?[which]:['edge','chrome']).find(browser);
   if(!found)throw new Error('Install Edge or Chrome.');
   return found;
 }
 // Chromium identifies an unpacked extension by the absolute path of its folder.
 // Only check for our own extension directories. Never read browser account data.
 function linkId(p){
   const abs=path.resolve(p).replace(/^[a-z]:/,s=>s.toUpperCase());
   return require('crypto').createHash('sha256').update(abs,mac?'utf8':'utf16le')
     .digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
 }
 const validProfile=s=>/^(Default|Profile [0-9]+)$/.test(s);
 // Optional Microsoft-approved listing. Only included when packaging the store build.
 function listing(extDir){
   try{
     const s=fs.readFileSync(path.join(path.dirname(extDir),'native','edge-store.url'),'utf8').trim();
     const match=/^https:\/\/microsoftedge\.microsoft\.com\/addons\/detail\/(?:[a-z0-9-]+\/)?([a-p]{32})$/.exec(s);
     return match?{url:s,id:match[1]}:null;
   }catch(e){return null;}
 }
 function channel(extDir,k,store){
   const published=store&&k==='edge'&&listing(extDir);
   return '\\\\.\\pipe\\ljstudio-'+(published?published.id:linkId(extDir))+'-'+k;
 }
 // Only our own local companion is maintained here. Browser install state and
 // browser preferences are read-only. Never opt a profile into an extension.
 const linkFiles={
  "browser/background.js": "2316164b33be2f208b66ada2e8c624f8222b081f5091c8aaced36dd57ae8320e",
  "browser/gemini.js": "b446f4ad81c9320fa3e8b2928368b3d208c2d6daab1bff60f409edadc57ecffb",
  "browser/icon-128.png": "06e392f664c8bcd145262ea736296bd09cb9297e31cd55a7e62a79f5b643eca6",
  "browser/icon-16.png": "099192cfe9371c3e5aff9515ceaa463eaa1137d003383b89fa5bd9c6216bd04c",
  "browser/icon-32.png": "9ae3eb9e5ca8567a88797ac0b2543050c3ccd35eb2b56713a22b154467273963",
  "browser/icon-48.png": "db6d2b1b14e68e145869cea53c5e5428c0f4d4fec44bb834687dbbc7e16d4459",
  "browser/landing.js": "03803f1f50595c18ef2ab9930e45f36a7d0fb6ec634e4efbc33a794c2eb1ee0c",
  "browser/manifest.json": "7ddacee107c4c238113e032975045cfd69d0feef99bba7d034de98941f1c1a31",
  "browser/page.js": "7450bcf30e01ba9e47770b293969a1baff28f6920cddbd2cb25592e68393d716",
  "native/StudioLink.exe": "ca86b310f60e6694ace2bc59548943d8f9c7638f633c7615f3d40b168f935516"
};
 const digest=bytes=>require('crypto').createHash('sha256').update(bytes).digest('hex');
 const localRoot=path.join(home,'Link');
 function linkFolder(panel){
   const original=path.join(panel,'browser');
   if(mac||listing(original))return original;
   // Keep the original unpacked ID on 2.4 upgrades. On fresh installs the
   // working copy is outside signed CEP files, recoverable from the panel.
   const local=path.join(localRoot,'browser');
   const marker=path.join(home,'link-location.txt');
   try{
     const saved=fs.readFileSync(marker,'utf8').trim();
     if(saved==='local')return local;
   }catch(e){}
   try{
     const prior=session({browser:'auto',extDir:original});
     if(prior.known)return original;
   }catch(e){return original;}
   return local;
 }
 function safeDir(folder){
   fs.mkdirSync(folder,{recursive:true});
   const s=fs.lstatSync(folder);
   if(!s.isDirectory()||s.isSymbolicLink())throw Error('Invalid Studio Link folder');
 }
 function ensureFiles(panel,extDir){
   const root=path.dirname(extDir);
   const copy=root===localRoot;
   if(!copy&&root!==panel)throw Error('Unknown Studio folder');
   let repaired=false;
   if(copy){
     for(const p of [home,root,extDir,path.join(root,'native')])safeDir(p);
     if(fs.existsSync(path.join(root,'native','edge-store.url')))throw Error('Unexpected local store configuration');
   }
   for(const [file,hash] of Object.entries(linkFiles)){
     const dest=path.join(root,file);
     if(fs.existsSync(dest)){
       const stat=fs.lstatSync(dest);
       if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid Studio Link file');
       if(stat.size<4194304&&digest(fs.readFileSync(dest))===hash)continue;
     }
     if(!copy)throw Error('Repair the signed Studio installation');
     const bytes=fs.readFileSync(path.join(panel,file));
     if(digest(bytes)!==hash)throw Error('Damaged Studio package');
     const tmp=dest+'.'+require('crypto').randomBytes(8).toString('hex')+'.tmp';
     fs.writeFileSync(tmp,bytes,{flag:'wx'});
     try{fs.renameSync(tmp,dest);}finally{try{fs.unlinkSync(tmp);}catch(e){}}
     repaired=true;
   }
   if(copy){
     const marker=path.join(home,'link-location.txt');
     try{fs.writeFileSync(marker,'local',{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
   }
   return repaired;
 }
 const hostName='com.ljsmartcut.studio.link';
 function hostRecord(extDir){
   const file=path.join(home,hostName+'.json');
   try{
     const data=JSON.parse(fs.readFileSync(file,'utf8'));
     const exe=path.join(path.dirname(extDir),'native','StudioLink.exe');
     const origins=[linkId(extDir)];
     const store=listing(extDir);
     if(store&&store.id!==origins[0])origins.push(store.id);
     if(data.name!==hostName||data.type!=='stdio'||data.path.toLowerCase()!==exe.toLowerCase()||
        JSON.stringify(data.allowed_origins)!==JSON.stringify(origins.map(id=>'chrome-extension://'+id+'/')))return false;
     return true;
   }catch(e){return false;}
 }
 function registered(extDir,which){
   if(!hostRecord(extDir))return Promise.resolve(false);
   const vendor=which==='chrome'?'Google\\Chrome':'Microsoft\\Edge';
   const key='HKCU\\Software\\'+vendor+'\\NativeMessagingHosts\\'+hostName;
   return new Promise(resolve=>{
     cp.execFile(path.join(process.env.SystemRoot,'System32','reg.exe'),['query',key,'/ve'],
       {windowsHide:true,timeout:2700},(error,out)=>{
         // Registry output uses the system code page. Check the host filename
         // without trying to interpret a localized profile path.
         resolve(!error&&out.trim().toLowerCase().endsWith('\\lj smart cut studio\\'+hostName+'.json'));
       });
   });
 }
 async function ensureLink(panel,extDir,which,progress){
   const files=ensureFiles(panel,extDir);
   if(files)progress('جاري تجهيز ملفات الربط…');
   const intact=await registered(extDir,which);
   if(!intact){
     progress('جاري إصلاح وصلة ويندوز…');
     await registration(extDir);
     if(!await registered(extDir,which))throw Error('Studio Link registration unavailable');
   }
   return files||!intact;
 }


 function registration(extDir){
   return new Promise((resolve,reject)=>{
     const exe=path.join(path.dirname(extDir),'native','StudioLink.exe');
     cp.execFile(exe,['--register'],{windowsHide:true,timeout:10000},error=>error?reject(error):resolve());
   });
 }
 // A zero-length connection is a health check, never a task or a file transfer.
 function connected(extDir,k,store){
   return new Promise(resolve=>{
     const socket=require('net').createConnection(channel(extDir,k,store));
     let done=false;
     function result(ok){if(done)return;done=true;socket.destroy();resolve(ok);}
     socket.once('connect',()=>result(true));
     socket.once('error',()=>result(false));
     socket.setTimeout(900,()=>result(false));
   });
 }
 function openInstall(extDir,k,profileName,existing,onerror){
   const args=validProfile(profileName)?['--profile-directory='+profileName]:[];
   const page=k==='edge'&&listing(extDir);
   const target=page&&!existing?page.url:(k==='edge'?'edge://extensions/':'chrome://extensions/');
   launch(k,args.concat(target),false,onerror);
 }
 function session(j){
   const primary=check(j.browser);
   if(j.profile&&!validProfile(j.profile))throw new Error('Use a profile directory like Profile 1.');
   const choices=['edge','chrome'].filter(k=>browser(k)&&(!j.browser||j.browser==='auto'||j.browser===k));
   const root=!mac&&path.dirname(j.extDir)===localRoot?path.join(process.env.APPDATA,'Adobe','CEP','extensions'):path.dirname(path.dirname(j.extDir));
   const id=linkId(j.extDir),oldId=linkId(path.join(root,'com.ljsmartcut','browser')),published=listing(j.extDir);
   const registered=[];
   for(const which of choices){
     const base=mac?path.join(os.homedir(),'Library','Application Support',which==='chrome'?'Google/Chrome':'Microsoft Edge'):
       path.join(process.env.LOCALAPPDATA||path.dirname(home),which==='chrome'?'Google/Chrome/User Data':'Microsoft/Edge/User Data');
     let names=[];
     try{names=fs.readdirSync(base).filter(validProfile);}catch(e){continue;}
     for(const name of names){
       const local=path.join(base,name,'Local Extension Settings');
       const store=!!(which==='edge'&&published&&fs.existsSync(path.join(local,published.id)));
       const studio=store||fs.existsSync(path.join(local,id)),original=fs.existsSync(path.join(local,oldId));
       if(studio||original)registered.push({which,profile:name,legacy:!studio,store,known:studio});
     }
   }
   const matches=registered.filter(r=>!j.profile||r.profile===j.profile);
   const modern=matches.filter(r=>!r.legacy);
   const usable=modern.length?modern:matches;
   // A shared workstation may have two linked editors. Never guess between them.
   if(usable.length>1)throw new Error('Multiple linked profiles. Select the intended browser and profile in Settings.');
   const chosen=usable[0]||{which:primary,profile:j.profile||'',legacy:false,store:primary==='edge'&&!!published,known:false};
   if(!mac&&j.background&&!chosen.legacy&&registered.filter(r=>r.which===chosen.which&&!r.legacy).length>1)
     throw new Error('Multiple linked profiles. Choose Show task tab and set a specific profile.');
   if(!mac&&j.background&&!chosen.legacy&&j.profile&&!usable.length&&!j.setup)
     throw new Error('Studio Link missing in selected profile.');
   return chosen;
 }
 function landing(job){
   const esc=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
   const page=job.session?.which==='chrome'?'chrome://extensions':'edge://extensions';
   return '<!doctype html><meta charset="utf-8"><title>LJ Studio Link</title><style>body{font:16px/1.7 system-ui;background:#080f20;color:#e2eeff;max-width:650px;padding:12vh 6vw;margin:auto}h1{font-size:24px}code{display:block;background:#192348;color:#80dbff;padding:12px;border-radius:8px;overflow-wrap:anywhere;user-select:all}section{opacity:0;animation:enter .25s 2.5s forwards}@keyframes enter{to{opacity:1}}</style><h1>LJ Smart Cut</h1><section><p>Enable LJ Studio Link in the browser you already use. Start sends selected audio to Google Gemini using the active account.</p><p>Open '+page+' and enable the existing link. If it is missing, use Developer mode → Load unpacked and select this folder.</p><code>'+esc(job.extDir)+'</code><p>Return to Premiere and press Start. No separate browser profile is needed.</p></section>';
 }
 // ------------------------------------------------------------------ the Studio browser
 // An ordinary browser that is already on this computer (Edge on every Windows), started with a profile folder that belongs to Studio.
 // The link is loaded into it by Studio, the user signs in to Google in it once, and it stays out of sight while it works.
 // The user's own browser, its profile and its sign-ins are never read or changed.
 const READY=1, ownRoot=path.join(home,'browser'), wait=ms=>new Promise(r=>setTimeout(r,ms));
 function studio(ext,helper,log){
   const file=path.join(ownRoot,'studio.json');
   const read=()=>{try{return JSON.parse(fs.readFileSync(file,'utf8'))||{};}catch(e){return {};}};
   const write=o=>{fs.mkdirSync(ownRoot,{recursive:true});fs.writeFileSync(file,JSON.stringify(Object.assign(read(),o)));};
   const at=k=>path.join(ownRoot,k);
   let which='',keeper=null,ending=0;
   // Google Chrome itself refuses the start switch that loads the link, and forgets a link loaded any other way.
   function list(pref){
     const have=KNOWN.map(b=>b[0]).filter(k=>k!=='chrome'&&browser(k));
     return Array.from(new Set([pref,read().which].concat(have).filter(k=>have.includes(k))));
   }
   function base(k){return ['--user-data-dir='+at(k),'--no-first-run','--no-default-browser-check','--disable-background-mode','--disable-sync'];}
   function rest(){if(keeper){try{keeper.kill();}catch(e){}keeper=null;}}
   const window_=(cmd,k=which)=>!k||mac?Promise.resolve({running:false}):helper([cmd,at(k)]).catch(e=>{log('window',{cmd,why:e.message});return {running:false};});
   // Edge runs a link that comes from a folder only while developer mode is on in that profile, and starts to check it
   // from the second start on. This turns it on, with the browser's own setting, in the profile that belongs to Studio
   // and nowhere else. It runs once and without a window, before the first sign-in.
   function ready(k){return (read().ready||{})[k]===READY;}
   async function prepare(k){
     fs.mkdirSync(at(k),{recursive:true});
     const p=cp.spawn(browser(k),base(k).concat('--headless=new','--do-not-de-elevate','--edge-skip-compat-layer-relaunch','--remote-debugging-pipe','about:blank'),
       {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
     const waiting={};let text='',n=0,on=false;
     const gone=new Promise(r=>{p.once('exit',r);p.once('error',r);});
     p.stdio[3].on('error',()=>{});p.stdio[4].on('error',()=>{});
     p.stdio[4].on('data',d=>{
       text+=d;
       for(let i;(i=text.indexOf('\0'))>=0;text=text.slice(i+1)){let m;try{m=JSON.parse(text.slice(0,i));}catch(e){continue;}if(waiting[m.id])waiting[m.id](m);}
     });
     const call=(method,params,sessionId)=>new Promise((resolve,reject)=>{
       const id=++n,t=setTimeout(()=>reject(new Error('No answer to '+method)),12000);
       waiting[id]=m=>{clearTimeout(t);m.error?reject(new Error(m.error.message)):resolve(m.result);};
       p.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
     });
     try{
       const {targetId}=await call('Target.createTarget',{url:(k==='edge'?'edge':'chrome')+'://extensions/'});
       const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
       const ask=expression=>call('Runtime.evaluate',{returnByValue:true,awaitPromise:true,expression},sessionId).then(r=>r.result&&r.result.value).catch(()=>false);
       for(let i=0;i<15&&!on;i++){
         await wait(400);
         await ask('new Promise(r=>chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},()=>r(true)))');
         on=await ask('new Promise(r=>chrome.developerPrivate.getProfileConfiguration(c=>r(c.inDeveloperMode===true)))')===true;
       }
       await wait(500);
       call('Browser.close').catch(()=>{});
       await Promise.race([gone,wait(8000)]);
     }finally{
       if(p.exitCode===null){try{p.kill();}catch(e){}await Promise.race([gone,wait(3000)]);}
       log('browser-prepared',{which:k,on});
     }
     if(on)write({ready:Object.assign(read().ready||{},{[k]:READY})});
     return on;
   }
   const self={
     list,
     signed:pref=>{const k=list(pref)[0];return !!(k&&(read().signed||{})[k]);},
     name:pref=>{const b=KNOWN.find(x=>x[0]===list(pref)[0]);return b?b[1]:'';},
     setSigned(yes){const k=which||list()[0],s=read().signed||{};if(yes)s[k]=Date.now();else delete s[k];write({signed:s,which:k});},
     alive:async()=>!!(await window_('alive')).running,
     // step 0: start. Later steps are for a browser that did not answer.
     async start(url,visible,pref,step=0,cancelled){
       clearTimeout(ending);
       const all=list(pref);
       if(!all.length)throw Object.assign(new Error('No suitable browser.'),{code:'nobrowser'});
       if(!which||!all.includes(which))which=all[0];
       // Did not answer twice: the next browser on this computer, unless the user is already signed in here.
       if(step>=3&&!(read().signed||{})[which])which=all[(all.indexOf(which)+1)%all.length];
       rest();
       // A browser that an earlier version left running still has the earlier link inside. The job itself is saved.
       const link=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8')).version;
       if(!mac&&read().link!==link){if(await self.alive())await window_('close');write({link});}
       // Again on the second silent start: something may have turned it off since.
       if(!mac&&(!ready(which)||step===2)){
         if(await self.alive())await window_('close');
         await prepare(which).catch(e=>log('prepare',{which,why:e.message}));
       }
       fs.mkdirSync(at(which),{recursive:true});
       if(cancelled&&cancelled())return;
       if(!visible&&!mac)keeper=helper(['keep',at(which),String(process.pid)],true);
       const args=base(which).concat('--disable-features=CalculateNativeWinOcclusion','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--hide-crash-restore-bubble',
         '--load-extension='+ext,visible?['--window-position=140,70','--window-size=1100,820']:['--window-position=-32000,-32000','--window-size=1280,900'],url);
       log('browser-start',{which,visible,step});
       await new Promise((resolve,reject)=>{
         const p=cp.spawn(browser(which),args,{detached:true,stdio:'ignore'});
         p.once('error',reject);p.unref();setTimeout(resolve,400);
       });
       if(visible){await wait(1300);await window_('show');}  // it may have been running out of sight
     },
     async show(){rest();await window_('show');},
     hide(){if(!keeper&&which&&!mac)keeper=helper(['keep',at(which),String(process.pid)],true);},
     async close(){clearTimeout(ending);await window_('close');rest();},
     // The link closes the browser by itself. This is only for one that did not.
     done(){clearTimeout(ending);ending=setTimeout(()=>self.close(),9000);}
   };
   return self;
 }
 // ------------------------------------------------------------------ one job
 function run(job,notify,resume){
   const own=job.kind==='login'||job.own?job.studio:null, log=job.log||(()=>{});
   let settled=false,hello=false,contact=false,receiving=false,poking=false,server,beat,audioIssued=false,files=0;
   let seen=Date.now(),tick=Date.now(),poked=0,pokes=0;
   const api={}, max=512*1024*1024;
   // These two hold functions and must not be stored with the job.
   Object.defineProperty(job,'studio',{enumerable:false,value:job.studio,configurable:true,writable:true});
   Object.defineProperty(job,'log',{enumerable:false,value:job.log,configurable:true,writable:true});
   api.promise=new Promise((resolve,reject)=>{
     function finish(error,file){
       if(settled)return;
       settled=true;clearInterval(beat);
       setTimeout(()=>{if(server)server.close();},5500);
       if(own)own.done();
       if(error)reject(error);else resolve(file);
     }
     const fail=(t,code)=>finish(Object.assign(new Error(t),{code:code||'failed'}));
     api.cancel=()=>fail('Cancelled','cancelled');
     const go=()=>'http://127.0.0.1:'+job.port+(job.session&&job.session.legacy?'/ljsmartcut':'/ljstudio')+'/go?t='+job.token;
     const place=ext=>job.outBase+(files++?'_'+files+Date.now().toString(36):'')+ext;
     function handle(req,res){
       function reply(code,o){
         if(res.headersSent)return;
         res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(o||{}));
       }
       let url;
       try{url=new URL(req.url,'http://127.0.0.1');}catch(e){return reply(400);}
       if(req.headers.host!=='127.0.0.1:'+job.port)return reply(403);
       const p=url.pathname.split('/');
       const legacy=!!(job.session&&job.session.legacy);
       if(p[1]!== (legacy?'ljsmartcut':'ljstudio'))return reply(404);
       if(p[2]==='go'&&url.searchParams.get('t')===job.token){
         res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});
         return res.end(own?'<!doctype html><meta charset="utf-8"><title>LJ Studio</title><style>body{background:#080f20}</style>':landing(job));
       }
       if(p[3]!==job.token||p.length!==4)return reply(403);
       if(req.headers.origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin))return reply(403);
       if(settled)return reply(410,{cancel:true});
       seen=Date.now();
       if(p[2]==='ready'&&req.method==='GET')return reply(200,{background:!!job.background&&!own&&!legacy,own:!!own,login:job.kind==='login',version:job.version||''});
       if(p[2]==='job'&&req.method==='GET'){
         hello=contact=true;pokes=0;
         const model=legacy?(job.model==='auto'?'Neon':job.model==='current'?'':job.model):job.model;
         return reply(200,{name:'source_audio.mp3',model,background:!!job.background&&!own,own:!!own,headless:false,change:!!job.change,prompt:job.prompt,followUp:job.followUp});
       }
       if(p[2]==='audio'&&hello&&req.method==='GET'){
         if(!job.mp3||!fs.existsSync(job.mp3))return reply(404);
         audioIssued=true;
         res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'no-store','Content-Length':fs.statSync(job.mp3).size});
         return fs.createReadStream(job.mp3).on('error',()=>res.destroy()).pipe(res);
       }
       if(req.method!=='POST')return reply(404);
       const bytes=Number(req.headers['content-length']);
       if(p[2]==='result'){
         if(receiving||!job.outBase||!(bytes>4000&&bytes<=max))return reply(413);
         receiving=true;
         req.setTimeout(180000,()=>req.destroy());
         const mime=req.headers['x-type']||'';
         const ext=/wav/.test(mime)?'.wav':/mp4|m4a|aac/.test(mime)?'.m4a':/ogg|opus/.test(mime)?'.ogg':/flac/.test(mime)?'.flac':'.mp3';
         let dst=place(ext);
         if(fs.existsSync(dst))dst=place(ext);
         const w=fs.createWriteStream(dst,{flags:'wx'});
         // A broken transfer is dropped and the link sends it again.
         const drop=()=>{if(!receiving||settled)return;receiving=false;seen=Date.now();w.destroy();fs.unlink(dst,()=>{});log('transfer-again');};
         req.once('aborted',drop);
         w.once('error',e=>{log('write',{why:e.message});reply(500);drop();});
         w.once('finish',()=>{if(!receiving)return;reply(200,{ok:true});finish(null,dst);});
         return req.pipe(w);
       }
       if(!(bytes>0&&bytes<100000))return reply(413);
       let data='';req.setEncoding('utf8');req.on('data',d=>data+=d);
       req.on('end',()=>{
         if(settled)return reply(410,{cancel:true});
         try{
           const obj=JSON.parse(data);
           if(p[2]==='status'){
             hello=contact=true;pokes=0;reply(200,{ok:true});
             if(obj.log){log('link',Object.assign({stage:obj.stage},obj.log));return;}
             if(obj.stage==='signed')return finish(null,{task:!!obj.task});
             if(obj.stage==='error'){
               log('link-error',{code:obj.code,why:obj.text,chat:!!obj.chat});
               if(legacy&&!audioIssued&&!resume&&job.model!=='current'&&
                 /not in the Gemini list|did not switch to the model/i.test(obj.text||''))return fail('Preferred model unavailable before upload.','LJ_LEGACY_MODEL');
               return fail(obj.text||'Task failed',obj.code);
             }
             return notify(obj);
           }
           if(p[2]==='file'&&!receiving&&job.outBase){
             const f=obj.path,x=path.extname(f).toLowerCase();
             if(!path.isAbsolute(f)||!/^\.(mp3|wav|aac|m4a|flac|ogg|mp4)$/.test(x))return reply(400);
             const stat=fs.lstatSync(f);
             if(!stat.isFile()||stat.size>max||stat.size<4000)return reply(400);
             receiving=true;
             let dst=place(x);
             if(fs.existsSync(dst))dst=place(x);
             return fs.copyFile(f,dst,fs.constants.COPYFILE_EXCL,e=>{
               reply(e?500:200,{ok:!e});
               if(e){receiving=false;log('copy',{why:e.message});}else finish(null,dst);
             });
           }
           reply(404);
         }catch(e){reply(400);}
       });
     }
     // Nothing heard for a while: the browser was closed, crashed, or never came up. Bring it back, the job is saved in it.
     async function reach(){
       pokes++;
       log('reach',{n:pokes,contact,own:!!own});
       if(own){
         if(pokes>2)await own.close();
         if(settled)return;
         return own.start(go(),job.kind==='login',job.browser,contact?(pokes===3?2:0):pokes,()=>settled);
       }
       if(mac||!job.background||job.session.legacy)return pokes<3&&open(go(),job,finish);
       if(await ring(job))return;
       if(pokes%4===2)open(go(),job,()=>{});  // starts the user's browser, or a tab in it
     }
     async function watch(){
       const now=Date.now();
       if(now-tick>40000)seen=now;  // the computer was asleep
       tick=now;
       if(settled||receiving||poking)return;
       const quiet=now-seen;
       if(job.kind==='login'&&contact&&quiet>8000){  // the user closed the sign-in window
         poking=true;const up=await own.alive();poking=false;
         if(!up)return fail('The sign-in window was closed.','closed');
       }
       if(quiet<(contact?45000:18000))return;
       if(quiet>(contact?60:own?2.5:12)*60000)return fail(contact?'Studio Link heartbeat lost.':'Studio Link offline.',contact||!own?'offline':'silent');
       if(now-poked<(pokes<4?18000:60000))return;
       poked=now;poking=true;
       if(!own||contact||pokes>0)notify({stage:'offline'});
       try{await reach();}catch(e){log('reach',{why:e.message});if(e.code==='nobrowser')finish(e);}
       poking=false;poked=Date.now();
     }
     let again=0;
     function listen(port){
       if(settled)return;
       if(port>47860||port<47851)return fail('No free Studio Link port.');
       const srv=http.createServer(handle);
       srv.once('error',e=>{
         if(e.code!=='EADDRINUSE')return finish(e);
         if(!resume)return listen(port+1);
         if(again++<12)return setTimeout(()=>listen(port),1000);  // the previous listener is still letting go
         fail('Studio Link lost the pending task.','lost');
       });
       srv.listen(port,'127.0.0.1',async()=>{
         server=srv;
         if(settled){srv.close();return;}
         job.port=port;
         try{
           if(!own&&!resume){
             job.session=session(job);
             if(job.session.legacy&&job.model.startsWith('exact:'))throw new Error('Custom models require Studio Link. Choose Auto.');
             if(!mac&&job.background&&job.session.legacy)throw new Error('Legacy browser link. Use Studio Link 2.5 or Show task tab.');
           }
           if(api.onready)api.onready(job);
           beat=setInterval(watch,3000);
           seen=poked=Date.now();
           if(own)await own.start(go(),job.kind==='login',job.browser,0,()=>settled);
           else if(resume)poked=0;
           else if(!mac&&job.background){if(!await ring(job)){notify({stage:'offline'});poked=0;seen=Date.now()-12000;}}
           else open(go(),job,finish);
           if(settled&&own)own.done();
         }catch(e){finish(e);}
       });
     }
     listen(job.port||47851);
   });
   return api;
 }
 // Tells the link in the user's own browser that a job is waiting. False when it does not answer.
 function ring(job){
   return new Promise(resolve=>{
     const socket=require('net').createConnection(channel(job.extDir,job.session.which,job.session.store));
     socket.once('error',()=>resolve(false));
     socket.setTimeout(3500,()=>{socket.destroy();resolve(false);});
     socket.once('connect',()=>{socket.end(String(job.port)+':'+job.token);resolve(true);});
   });
 }
 function launch(k,args,hidden,onerror){
   const child=cp.spawn(browser(k),args,{windowsHide:hidden,detached:!hidden,stdio:'ignore'});
   child.on('error',onerror);child.unref();return child;
 }
 function setup(which,onerror,directory){
   const k=check(which);
   launch(k,(directory&&validProfile(directory)?['--profile-directory='+directory]:[]).concat(k==='edge'?'edge://extensions/':'chrome://extensions/'),false,onerror);
   return k;
 }
 function open(url,j,onerror){
   let args=[];
   if(j.session.profile){
     if(!validProfile(j.session.profile))throw new Error('Invalid browser profile.');
     args=['--profile-directory='+j.session.profile];
   }
   return launch(j.session.which,args.concat(url),false,onerror);
 }
 const bridge={home,studio,linkFolder,ensureLink,check,setup,run,session,listing,openInstall,connected,registration};
 if(typeof window!=='undefined')window.LJBridge=bridge;
 if(typeof module!=='undefined'&&module.exports)module.exports=bridge;
})();
