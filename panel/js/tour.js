/* All illustrations and pointer movement stay within this SVG. */
(function(){
'use strict';
const ocean='#1262ed',ink='#152640',muted='#63748d',paper='#ffffff';
const R=(x,y,w,h,c,r=5,attrs='')=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'" rx="'+r+'" '+attrs+'/>';
const C=(x,y,r,c)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'"/>';
const T=(x,y,msg,size=14,weight=600,c=ink,anchor='middle')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+weight+'" text-anchor="'+anchor+'" fill="'+c+'">'+msg+'</text>';
const P=(d,color=muted,w=1.8)=>'<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"/>';
const G=(key,s)=>'<g data-art="'+key+'">'+s+'</g>';
const A=(x,y,s)=>'<g transform="translate('+x+' '+y+')">'+s+'</g>';
const line=(x,y,w)=>R(x,y,w,5,'#dce5ef',2.5);
const folder=(x,y,k)=>'<g transform="translate('+x+' '+y+') scale('+k+')"><path fill="#eb9812" d="M0 6Q0 2 4 2H16L21 7H39Q43 7 43 11V31H0Z"/>'+R(3,9,36,19,'#fffbf3',2)+R(0,12,43,23,'url(#folder)',4)+'</g>';
const mark=(x,y)=>R(x,y,34,34,'url(#lj)',10)+T(x+17,y+23,'LJ',18,800,paper);
const clamp=x=>Math.max(0,Math.min(1,x));
const u=(x,a,b)=>clamp((x-a)/(b-a));
const ease=t=>t*t*(3-2*t);
const mix=(a,b,t)=>a+(b-a)*t;
const toggle=(x,y,on,anim)=>{
 const paint=R(x,y,40,22,on?ocean:'#848d9c',11)+C(x+(on?29:11),y+11,8.3,paper);
 return anim?R(x,y,40,22,'#8591a3',11)+G('on',R(x,y,40,22,ocean,11))+G('nub',C(x+11,y+11,8.3,paper)):paint;
};
const lang=(ar,en,arabic)=>ar?arabic:en;
const defs='<defs>'+
'<linearGradient id="lj" x2=".9" y2="1"><stop stop-color="#38dbff"/><stop offset=".55" stop-color="#095af7"/><stop offset="1" stop-color="#6035dc"/></linearGradient>'+
'<linearGradient id="folder" x2="0" y2="1"><stop stop-color="#ffdc6d"/><stop offset="1" stop-color="#f9af22"/></linearGradient>'+
'<linearGradient id="sky" x1="0" x2=".92" y2=".84"><stop stop-color="#111d50"/><stop offset=".5" stop-color="#1536a3"/><stop offset="1" stop-color="#4b35de"/></linearGradient>'+
'<linearGradient id="wave" x1=".25" x2=".85" y2="1"><stop stop-color="#73fbff"/><stop offset=".4" stop-color="#2a91ff"/><stop offset="1" stop-color="#2d40ed"/></linearGradient>'+
'<pattern id="grid" patternUnits="userSpaceOnUse" width="14" height="14">'+C(1,1,.8,'#b5ecff')+'</pattern>'+
'<clipPath id="winClip">'+R(22,23,436,222,paper,13)+'</clipPath></defs>';
const bg=R(0,0,480,268,'url(#sky)',0)+'<g opacity=".28">'+R(0,0,480,268,'url(#grid)',0)+'</g>'+
 G('waves','<path d="M-80 236Q25 227 150 66T510 -36L540 -90H-80Z" fill="url(#wave)"/>'+
 '<path d="M60 330 C240 232 323 313 545 30 L545 330Z" fill="url(#wave)"/>'+
 Array.from({length:10},(_,i)=>P('M-40 '+(225+i*8)+'Q50 '+(201+8*i)+' 160 '+(68+4*i)+'T540 '+(-45+i*6),'#cdefff42',1)).join(''));
function artwork(browser,key,ar){
 const ed=browser==='edge',file=key==='paste'||key==='select',known=key==='enable'||key==='reload';
 const L=(en,arabic)=>lang(ar,en,arabic);
 const left=(x,w)=>ar?480-x-w:x;
 let inside='',box;
 const search=(x,y)=>A(x,y,C(0,0,5,'none')+'<circle r="4.5" fill="none" stroke="#8e9aaa" stroke-width="1.6"/>'+P('M3 3l5 5','#8e9aaa'));
 const toolbar=R(22,23,436,38,'#e4edf9',0)+P('M47 36l-6 6 6 6M42 42h13M70 36l6 6-6 6')+
 R(91,29,319,26,'#fff',13)+search(106,41)+T(122,47,browser+'://extensions',13,550,'#435674','start')+
 C(433,37,1.6,muted)+C(433,42,1.6,muted)+C(433,47,1.6,muted);
 if(file){
   inside+=R(22,23,436,38,'#e4edf9',0)+folder(36,31,.56)+T(69,48,'Select Folder',15,600,ink,'start')+P('M427 37l10 10m-10 0 10-10');
   inside+=R(22,61,112,84,'#f2f6fc',0)+R(32,73,93,25,'#dae8fc')+folder(40,78,.38)+T(62,90,'Studio',12,600,ink,'start')+line(43,110,64)+line(43,125,46);
   inside+=folder(154,82,1.15)+T(217,110,'browser',18,650,ink,'start');
   if(key==='paste'){
     inside+=G('keys',R(314,87,58,34,'#a4b4d2',7)+R(384,87,38,34,'#a4b4d2',7)+
     G('caps',R(314,84,58,33,ink,7)+R(384,84,38,33,ink,7)+T(343,106,'Ctrl',16,650,paper)+T(403,106,'V',16,650,paper))+T(378,106,'+',15));
   }
   inside+=T(60,169,'Folder:',14)+R(94,148,340,33,paper,5,'stroke="#a2b4ce"');
   const pasted=T(108,170,'…\\browser',16,500,ink,'start');
   inside+=key==='paste'?G('pasted',pasted)+G('caret',P('M108 156v18',ocean)):pasted;
   inside+=R(22,195,436,51,'#f0f4fa',0)+R(331,203,103,32,paper,6,'stroke="#c5d1e3"')+T(382,224,'Cancel',14);
   inside+=G('pick',R(164,203,156,32,ocean,6)+T(242,224,'Select Folder',15,600,paper));
   box=key==='paste'?[91,145,346,39,145,164]:[161,200,162,38,272,218];
 }else{
   inside+=toolbar;
   const title=L('Extensions','الإضافات');
   if(known){
     inside+=T(left(53,0),92,title,19,700,ink,ar?'end':'start')+R(48,107,384,118,'#f9fbff',12,'stroke="#cad9ed"');
     inside+=mark(66,124)+T(112,147,'LJ Studio Link',17,680,ink,'start')+line(112,155,76)+toggle(366,130,key==='reload',key==='enable');
     inside+=R(66,179,91,31,paper,15,'stroke="#c1d2eb"')+T(111,199,L('Details','التفاصيل'),14,600,ocean)+
      R(270,177,138,34,'#e4efff',8)+T(355,199,L('Reload','إعادة تحميل'),15,600,ocean)+G('reload',P('M308 192a8 8 0 1 0-1 7M308 185v7h-7',ocean,2));
     box=key==='enable'?[359,123,54,36,389,139]:[267,174,144,40,307,194];
   }else{
     const ax=ed?left(179,40):left(398,40),ay=ed?204:76;
     const bx=ed?left(286,152):left(42,152),by=ed?132:119;
     const dev=L('Developer mode','وضع المطوّر');
     const load=G('load',R(bx,by,152,34,ed?'#e7f1fe':'#eff5ff',ed?6:17,'stroke="#b1cced"')+
        (ed?folder(bx+10,by+8,.47):'')+T(bx+(ed?87:76),by+23,L('Load unpacked','تحميل غير مضغوط'),ed?14:16,630,'#1058c9'));
     if(ed){
       inside+=R(left(22,214),61,214,185,'#f6f9fd',0)+T(left(42,0),93,title,20,700,ink,ar?'end':'start')+
        R(left(40,178),106,178,27,paper,5,'stroke="#d8e1f0"')+search(left(55,0),118)+line(left(72,86),117,86)+
        R(left(40,178),143,178,28,'#dfebfc',5)+R(left(41,3),148,3,18,ocean,2)+T(left(55,0),162,L('My extensions','إضافاتي'),14,600,ink,ar?'end':'start')+
        P('M'+left(40,178)+' 189h178','#dce3ed',1)+T(left(42,0),220,dev,15,600,ink,ar?'end':'start')+
        T(left(252,0),94,L('Installed extensions','الإضافات المثبّتة'),17,700,ink,ar?'end':'start')+line(left(254,116),106,116)+
        R(left(251,188),183,188,46,'#f5f8fc',7)+R(left(265,25),193,25,25,'#d1e1f8',7)+line(left(304,93),198,93)+line(left(304,60),210,60);
     }else{
       inside+=T(left(42,0),94,title,19,690,ink,ar?'end':'start')+T(left(386,0),93,dev,16,580,ink,ar?'start':'end')+P('M22 109H459','#dbe5f2',1);
       for(const x of [42,248])inside+=R(x,169,190,56,'#f3f7fc',9,'stroke="#dbe5f2"')+R(x+13,182,30,30,'#d7e4f7',7)+line(x+56,187,95)+line(x+56,201,72);
     }
     inside+=toggle(ax,ay,key==='load',key==='dev')+load;
     box=key==='dev'?[ax-6,ay-7,52,36,ax+20,ay+10]:[bx-3,by-3,158,40,bx+109,by+17];
     
   }
 }
 const [x,y,w,h,tx,ty]=box;
 const isSwitch=key==='dev'||key==='enable';
 const isPaste=key==='paste';
 const fw=isSwitch?304:isPaste?382:key==='reload'?226:250,fh=isPaste?104:72;
 const fx=240-fw/2,fy=134-fh/2;
 const label={dev:L('Developer mode','وضع المطوّر'),enable:'LJ Studio Link',reload:L('Reload','إعادة تحميل'),load:L('Load unpacked','تحميل غير مضغوط'),select:'Select Folder'}[key];
 const mirrored=ar&&key==='dev';
 const buttonX=mirrored?50:fw-50;
 let face='',ax=fw*.65,ay=fh/2;
 if(isSwitch){
   face=T(mirrored?fw-22:21,44,label,22,650,ink,mirrored?'end':'start')+
    A(buttonX-28,21,'<g transform="scale(1.4)">'+R(0,0,40,22,'#8997b0',11)+G('liftOn',R(0,0,40,22,ocean,11))+G('liftNub',C(11,11,8.4,paper))+'</g>');
   ax=buttonX;
 }else if(isPaste){
   face=T(22,32,'Folder',18,600,ink,'start')+R(246,9,62,32,'#b1c0d4',7)+R(331,9,35,32,'#b1c0d4',7)+T(319,31,'+',16)+
    G('liftCaps',R(246,6,62,32,ink,7)+R(331,6,35,32,ink,7)+T(277,29,'Ctrl',18,650,paper)+T(348,29,'V',18,650,paper))+
    R(15,50,352,40,'#f2f6fd',7,'stroke="#286bff" stroke-width="2"')+G('liftText',T(30,77,'…\\browser',20,600,ink,'start'))+G('liftCaret',P('M30 59v22',ocean));
   ax=110;ay=72;
 }else{
   const pick=key==='select';
   face=G('liftButton',R(10,10,fw-20,52,pick?ocean:'#eaf2ff',key==='load'&&!ed?26:10)+
   (key==='load'?folder(22,22,.76):'')+
   (key==='reload'?G('spinner',P('M57 34a11 11 0 1 0-2 9M57 24v10h-10',ocean,3)):'')+
   T(fw/2+(pick?0:17),44,label,21,650,pick?paper:'#0955c9'));
   if(key==='reload')ax=48;
 }
 const float=G('lift',R(2,13,fw,fh,'#0711351f',19)+R(0,7,fw,fh,'#000d3838',19)+R(-4,-4,fw+8,fh+8,'#479dff55',21)+R(0,0,fw,fh,paper,17,'stroke="#277afa" stroke-width="3.4"')+face);
 const stage=G('camera',R(22,29,436,222,'#030f4740',13)+R(22,23,436,222,paper,13)+'<g clip-path="url(#winClip)">'+inside+'</g>'+
   G('glow',R(x-3,y-3,w+6,h+6,'none',12,'stroke="#508dff" stroke-width="6" opacity=".19"')+
   R(x,y,w,h,'none',9,'stroke="#0862fe" stroke-width="2.3"')));
 const pointer=G('pointer',P('M1 1L3 31 11 24 18 37 25 33 18 21 30 20Z','#12203b28',5)+
   '<path d="M0 0L2 29 10 22 17 35 24 31 17 19 29 18Z" fill="#101e3b" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>');
 const ring=G('ring','<circle r="18" fill="#2a80ff27" stroke="#0966ff" stroke-width="3"/><circle r="25" fill="none" stroke="#4ecffb" stroke-width="1.7"/>');
 const svg='<svg aria-hidden="true" viewBox="0 0 480 268" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI,Tahoma,Arial,sans-serif">'+defs+bg+stage+G('shade',R(0,0,480,268,'#071635',0))+float+ring+pointer+'</svg>';
 return {svg,tx,ty,fx,fy,ax,ay,fh,fw,x,y,w,h};
}
function position(d,s,t,key){
 const {tx,ty,x,y,w,h,fx,fy,ax,ay,fw,fh}=s;
 const up=ease(u(t,.235,.406)),down=ease(u(t,.772,.924)),lift=up*(1-down);
 const z=1-lift*.023;
 d.camera.setAttribute('transform','translate(240 134) scale('+z+') translate(-240 -134)');
 d.waves.setAttribute('transform','translate('+(-14*lift)+' '+(9*lift)+')');
 const spring=1+.025*Math.sin(Math.PI*u(t,.401,.474));
 const scale=mix(.29,1,lift)*spring;
 const px=mix(tx,fx+ax,lift),py=mix(ty,fy+ay,lift);
 d.lift.setAttribute('transform','translate('+px+' '+py+') scale('+scale+') translate('+(-ax)+' '+(-ay)+')');
 d.lift.style.opacity=clamp(lift*3.4);
 d.shade.style.opacity=lift*.48;
 const a=ease(u(t,.025,.236)),release=ease(u(t,.59,.74)),press=Math.sin(Math.PI*u(t,.441,.536));
 const xx=mix(tx>240?126:346,px,a)+Math.sin(Math.PI*a)*23+release*(ax>fw/2?48:74);
 const yy=mix(ty>130?82:201,py,a)-Math.sin(Math.PI*a)*27+release*(key==='paste'?39:58);
 d.pointer.setAttribute('transform','translate('+xx+' '+yy+') scale('+(1+lift*.14-.28*press)+')');
 d.pointer.style.opacity=Math.min(u(t,.01,.06),1-u(t,.716,.809));
 const ripple=u(t,.473,.675);
 d.ring.setAttribute('transform','translate('+px+' '+py+') scale('+(.16+1.9*ease(ripple))+')');
 d.ring.style.opacity=ripple>0?1-ripple:0;
 d.glow.style.opacity=.7+.3*Math.sin(Math.PI*t);
 const tap=ease(u(t,.475,.55));
 if(d.nub){
   for(const e of [d.on,d.liftOn])e.style.opacity=tap;
   for(const e of [d.nub,d.liftNub])e.setAttribute('transform','translate('+(18*tap)+' 0)');
   if(d.load)d.load.style.opacity=ease(u(t,.57,.73));
 }
 if(d.reload&&key==='reload'){
   const spin=ease(u(t,.475,.76))*360;
   d.reload.setAttribute('transform','rotate('+spin+' 300 194)');
   d.spinner.setAttribute('transform','rotate('+spin+' 46 36)');
 }
 if(d.caps){
   const k=ease(u(t,.55,.59))*(1-ease(u(t,.71,.764)));
   for(const e of [d.caps,d.liftCaps]){
     e.setAttribute('transform','translate(0 '+(k*4)+')');
     e.querySelectorAll('rect').forEach(r=>r.setAttribute('fill',k>.5?'#0662ee':ink));
   }
   for(const e of [d.pasted,d.liftText])e.style.opacity=u(t,.586,.612);
   for(const e of [d.caret,d.liftCaret])e.style.opacity=t>.485&&t<.595?1:0;
 }
 if(d.liftButton)d.liftButton.setAttribute('transform','translate('+(fw/2)+' '+(fh/2)+') scale('+(1-.05*press)+') translate('+(-fw/2)+' '+(-fh/2)+')');
}




const notes={
 dev:['فعّل وضع المطوّر','اضغط على المفتاح بجوار','Developer mode','وضع المطوّر'],
 load:['حمّل الإضافة من جهازك','اضغط على','Load unpacked','تحميل غير مضغوط'],
 paste:['الصق المسار المنسوخ','في خانة المجلد اضغط','Ctrl + V','Ctrl + V'],
 select:['أكّد اختيار المجلد','اضغط على','Select Folder','تحديد مجلد'],
 enable:['فعّل الإضافة','شغّل المفتاح بجوار','LJ Studio Link','LJ Studio Link'],
 reload:['أعد تحميل الإضافة','اضغط السهم الدائري','Reload','إعادة تحميل']
};
const glyph={
 play:'M7 4l13 8-13 8Z',pause:'M8 5v14M16 5v14',replay:'M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6',
 next:'M9 5l7 7-7 7',prev:'M15 5l-7 7 7 7',lang:'M2 5h12M8 2v3M5 9c2 4 4 5 6 6M12 5c-1 5-4 9-9 12M12 21l5-12 5 12M14 17h6'
};
const icon=key=>'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="'+(key==='pause'?3:2)+'"><path d="'+glyph[key]+'"/></svg>';
function tool(action,label){return '<button type="button" class="tourKey" data-do="'+action+'" aria-label="'+label+'" title="'+label+'">'+icon(action)+'</button>';}
function decorate(){
 document.querySelectorAll('.tourBrowsers [data-browser]').forEach(b=>{
  const name=b.dataset.browser;
  b.innerHTML='<span aria-hidden="true" class="tourDot '+name+'"></span>'+(name==='edge'?'Edge':'Chrome');
 });
}
decorate();
window.LJTour=function(root){
 const get=q=>root.querySelector(q);
 const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
 root.innerHTML='<div class="tourFrame" dir="ltr"></div><div class="tourTools" dir="ltr">'+tool('pause','إيقاف مؤقت')+tool('replay','إعادة من البداية')+'<div class="tourTrack"></div><b class="tourCount"></b><button type="button" data-do="lang" class="tourLanguage" title="لغة المتصفح في الرسم" aria-label="تغيير لغة المتصفح في الرسم">'+icon('lang')+'<span>EN</span></button></div><div class="tourCopy" dir="ltr">'+tool('prev','الخطوة السابقة')+'<div dir="rtl"><strong></strong><div class="tourNote"></div></div>'+tool('next','الخطوة التالية')+'</div>';
 const toolbar=get('.tourTrack'),pause=get('[data-do=pause]'),art=get('.tourFrame'),copy=get('.tourCopy > div');
 let ar=false,active=false,playing=false,frameId=0,current=0,elapsed=0,startTime=0,items=[],browser,scene,refs;
 const duration=4600;
 try{ar=localStorage.getItem('ljstudio.tour.ar')==='1';}catch(e){}
 function paint(t){
   position(refs,scene,t,items[current]);
   toolbar.children[current].firstChild.style.transform='scaleX('+t+')';
 }
 function show(i){
   current=(i+items.length)%items.length;
   copy.getAnimations&&copy.getAnimations().forEach(a=>a.cancel());const key=items[current],note=notes[key];
   scene=artwork(browser,key,ar);art.innerHTML=scene.svg;
   refs={};art.querySelectorAll('[data-art]').forEach(e=>refs[e.dataset.art]=e);
   get('.tourCount').textContent=(current+1)+' / '+items.length;
   get('.tourLanguage span').textContent=ar?'عربي':'EN';
   get('.tourLanguage').setAttribute('aria-pressed',String(ar));
   get('.tourCopy strong').textContent=note[0];
   get('.tourNote').innerHTML=note[1]+' <bdi>'+note[ar?3:2]+'</bdi>';
   if(!reduce.matches&&playing&&typeof copy.animate==='function')copy.animate([{opacity:.35,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:260,easing:'ease-out'});
   Array.from(toolbar.children).forEach((el,j)=>{
     el.setAttribute('aria-current',current===j?'step':'false');
     el.firstChild.style.transform='scaleX('+(j<current?1:0)+')';
   });
   elapsed=playing?0:(key==='dev'||key==='enable'||key==='paste'?duration*.72:duration*.724);
   startTime=performance.now()-elapsed;paint(elapsed/duration);
 }
 function run(now){
   if(!active||!playing||document.hidden)return;
   elapsed=Math.max(0,now-startTime);
   if(elapsed>=duration)show(current+1);else paint(elapsed/duration);
   frameId=requestAnimationFrame(run);
 }
 function play(flag){
   cancelAnimationFrame(frameId);playing=flag;
   pause.innerHTML=icon(flag?'pause':'play');
   pause.title=flag?'إيقاف مؤقت':'تشغيل الشرح';pause.setAttribute('aria-label',pause.title);
   if(active&&flag&&!document.hidden){startTime=performance.now()-elapsed;frameId=requestAnimationFrame(run);}
 }
 function manual(i){play(false);show(i);}
 document.addEventListener('visibilitychange',()=>{if(active)play(playing);});
 root.onclick=e=>{
   if(!active)return;
   const hit=e.target.closest('button');
   if(!hit)return;
   if(hit.dataset.step!==undefined){manual(Number(hit.dataset.step));return;}
   switch(hit.dataset.do){
     case 'pause':play(!playing);break;
     case 'replay':play(true);show(0);break;
     case 'prev':manual(current-1);break;
     case 'next':manual(current+1);break;
     case 'lang':ar=!ar;try{localStorage.setItem('ljstudio.tour.ar',ar?'1':'0');}catch(e){}show(current);break;
   }
 };
 root.onkeydown=e=>{
   if(!active||e.altKey||e.ctrlKey||e.metaKey)return;
   if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();manual(current+(e.key==='ArrowLeft'?-1:1));}
 };
 function start(which,known){
   active=true;browser=which;root.classList.remove('hidden');
   items=known?['enable','reload']:['dev','load','paste','select'];
   toolbar.innerHTML=items.map((key,i)=>'<button type="button" data-step="'+i+'" aria-label="'+notes[key][0]+'" title="'+notes[key][0]+'"><span></span></button>').join('');
   play(!reduce.matches);show(0);
 }
 function stop(){active=false;play(false);root.classList.add('hidden');art.textContent='';refs=scene=null;}
 return {start,stop};
};
})();




(function(){
 const $=id=>document.getElementById(id);
 const player=window.LJTour($('demoDisplay'));
 let known=false,which='chrome';
 function redraw(){
   $('demoMode').textContent=known?'شرح التثبيت الجديد':'الإضافة موجودة بالفعل؟';
   $('demoWindow').querySelectorAll('[data-browser]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.browser===which)));
   player.start(which,known);
 }
 function close(){
   player.stop();$('demoWindow').classList.add('hidden');
   if($('watchTour')){$('settings').removeAttribute('inert');$('watchTour').focus();}
 }
 $('demoWindow').querySelectorAll('[data-browser]').forEach(b=>b.onclick=()=>{which=b.dataset.browser;redraw();});
 $('demoMode').onclick=()=>{known=!known;redraw();};
 $('demoClose').onclick=close;
 document.addEventListener('keydown',e=>{
   if(!$('demoWindow').classList.contains('hidden')&&(e.key==='Escape'||e.key==='F2')&&$('watchTour')){
     e.preventDefault();e.stopPropagation();close();
   }
 },true);
 window.LJPreviewTour=k=>{
   which=k==='edge'?'edge':'chrome';known=false;
   if($('settings'))$('settings').setAttribute('inert','');
   else $('demoClose').classList.add('hidden');
   $('demoWindow').classList.remove('hidden');$('demoWindow').scrollTop=0;
   redraw();if($('watchTour'))$('demoClose').focus({preventScroll:true});
 };
})();
