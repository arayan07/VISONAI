const $ = id => document.getElementById(id);
const video = $('video'), espFeed = $('espFeed'), overlay = $('overlay');
const octx = overlay.getContext('2d');
const grab = document.createElement('canvas');
const gctx = grab.getContext('2d');

const FOCAL = 0.83;
const REAL_H = {person:1.7, chair:0.9, couch:0.9, bed:0.6, 'dining table':0.75, car:1.5, truck:3, bus:3,
  motorcycle:1.1, bicycle:1.0, dog:0.5, cat:0.3, tv:0.6, laptop:0.25, bottle:0.25, cup:0.12,
  'potted plant':0.5, backpack:0.45, 'traffic light':3, 'stop sign':2.1, 'fire hydrant':0.8};
const APPS = {whatsapp:'whatsapp://', youtube:'vnd.youtube://', instagram:'instagram://',
  spotify:'spotify://', chrome:'googlechrome://', maps:'geo:0,0?q='};
const HELP = 'Commands: start karo, band karo, object detection karo, kya samne hai, kitne ka note hai, ' +
  'kya hai ye, time batao, date batao, mausam batao, aryan ko call karo, whatsapp kholo, repeat karo.';
const WMO = c => c===0?'saaf':c<=3?'thoda baadal':c<=48?'kohra':c<=67?'barish':c<=77?'barf':c<=82?'bauchhar':'toofan';

let running=false, coco=null, mnet=null, dataset=[], refs=[], lastObjs=[];
let listening=false, speaking=false, recognizer=null, lastSaid='';
const lastSeen={}, cooldown={}, nameCache={};
let enriching=false, lastWallCheck=0;

const setStatus = t => $('status').textContent = t;
const sizeOf = s => ({w: s.videoWidth || s.naturalWidth || 0, h: s.videoHeight || s.naturalHeight || 0});
const dot = (a,b) => { let s=0; for(let i=0;i<a.length;i++) s+=a[i]*b[i]; return s; };
function normalize(arr){ let n=0; for(const v of arr) n+=v*v; n=Math.sqrt(n)||1; return Float32Array.from(arr, v=>v/n); }
function loadImg(src){ return new Promise((res,rej)=>{ const i=new Image(); i.crossOrigin='anonymous';
  i.onload=()=>res(i); i.onerror=rej; i.src=src; }); }

function addChat(who, text){
  const d=document.createElement('div'); d.className='msg '+who; d.textContent=text;
  $('chat').appendChild(d); $('chat').scrollTop=1e9;
}

/* ---------- Speech out ---------- */
function voiceFor(lang){
  const vs=speechSynthesis.getVoices();
  return vs.find(v=>v.lang===lang) || vs.find(v=>v.lang.startsWith(lang.slice(0,2))) || null;
}
function say(text){
  if(!text) return;
  lastSaid=text; addChat('jarvis', text);
  speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(text);
  const lang=$('voiceLang').value;
  u.lang=lang; u.voice=voiceFor(lang);
  u.rate=(+$('rate').value)/100; u.pitch=1;
  speaking=true; pauseMic();
  const done=()=>{ speaking=false; resumeMic(); };
  u.onend=done; u.onerror=done;
  speechSynthesis.speak(u);
}

/* ---------- Speech in ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function setupRecognizer(){
  if(!SR){ say('Is browser mein voice support nahi hai. Chrome use karo.'); return; }
  recognizer=new SR();
  recognizer.lang='en-IN'; recognizer.continuous=true; recognizer.interimResults=false;
  recognizer.onresult=e=>{ handleCommand(e.results[e.results.length-1][0].transcript,'voice'); };
  recognizer.onend=()=>{ if(listening && !speaking) try{recognizer.start();}catch(_){} };
  recognizer.onerror=e=>{ if(e.error==='not-allowed'){ listening=false; say('Mic ki permission do.'); } };
}
function startMic(){
  if(!recognizer) setupRecognizer();
  if(!recognizer) return;
  listening=true; $('micBtn').style.background='#5f9c83';
  try{recognizer.start();}catch(_){}
}
function stopMic(){ listening=false; $('micBtn').style.background=''; try{recognizer&&recognizer.stop();}catch(_){} }
function pauseMic(){ try{ if(listening && recognizer) recognizer.stop(); }catch(_){} }
function resumeMic(){ try{ if(listening && recognizer) recognizer.start(); }catch(_){} }

/* ---------- Hinglish keyword matching ---------- */
const norm = s => s.toLowerCase().replace(/[?!.,]/g,' ')
  .replace(/\bhey\s+jarvis\b|\bjarvis\b/g,' ').replace(/\s+/g,' ').trim();

async function handleCommand(raw, source){
  const t=norm(raw);
  if(!t) return;
  if(source==='chat') addChat('user', raw);

  if(/\b(call|phone)\b/.test(t)){
    const name=t.replace(/\b(ko|karo|kro|lagao|call|phone|please)\b/g,' ').replace(/\s+/g,' ').trim();
    return callContact(name);
  }
  if(/\b(kholo|khol do|kholiye|open)\b/.test(t)){
    return openApp(t.replace(/\b(kholo|khol do|kholiye|open|karo|please)\b/g,' ').trim());
  }
  if(/(kitne|kitna|kitni).*(note|coin|sikka|rupee|rupay)|(note|coin|sikka).*(kitne|kitna)/.test(t))
    return identify('currency');
  if(/\b(kya hai|ye kya|yeh kya|ye kaun|kya hai ye)\b/.test(t)) return identify('product');
  if(/kya (samne|saamne|aage) hai/.test(t)) return describeScene();
  if(/detection|detect karo|obstacle|object/.test(t)){
    if(!running) return startAll();
    return say('Object detection chalu hai. Boxes aur distance screen par dikh rahe hain.');
  }
  if(/\b(repeat|dobara|wapas|phir se|firse)\b/.test(t)) return say(lastSaid || 'Abhi repeat karne ko kuch nahi hai.');
  if(/\b(time|samay|waqt|baje)\b/.test(t)) return say('Abhi time ' + new Date().toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}) + ' hai.');
  if(/\b(date|tarikh|tareekh)\b/.test(t)) return say('Aaj ' + new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'}) + ' hai.');
  if(/\b(mausam|weather|temperature|garmi|barish)\b/.test(t)) return weather();
  if(/\b(band karo|ruko|stop|bas karo|khatam)\b/.test(t)) return stopAll();
  if(/\b(start|shuru|chalu)\b/.test(t)) return startAll();
  if(/\b(help|madad|commands|kya kar sakte)\b/.test(t)) return say(HELP);
  say('Samajh nahi aaya. "help" bolo to commands sunoge.');
}

/* ---------- Start / stop ---------- */
async function loadModels(){
  setStatus('Loading AI...');
  coco=await cocoSsd.load({base:'mobilenet_v2'});
  mnet=await mobilenet.load({version:2, alpha:1.0});
  try{ dataset=await (await fetch('dataset/manifest.json')).json(); }catch(_){ dataset=[]; }
  refs=[];
  for(const item of dataset){
    try{
      const img=await loadImg(encodeURI('dataset/'+item.file));
      const e=mnet.infer(img,true); const v=await e.data(); e.dispose();
      refs.push({...item, vec:normalize(v)});
    }catch(err){ console.warn('skipped', item.file); }
  }
}
async function startCamera(){
  const url=$('streamUrl').value.trim();
  if(url){ espFeed.src=url; espFeed.hidden=false; video.hidden=true; return; }
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}, audio:false});
  video.srcObject=stream; video.hidden=false; espFeed.hidden=true;
  await video.play();
}
function currentSource(){
  if(!espFeed.hidden && espFeed.src) return espFeed;
  return (!video.hidden && video.readyState>=2) ? video : null;
}
async function startAll(){
  if(running) return say('Jarvis pehle se chal raha hai.');
  try{
    if(!coco) await loadModels();
    await startCamera();
    running=true; $('startBtn').textContent='■ Stop'; setStatus('Live');
    startMic(); loop();
    say('Jarvis start ho gaya. Object detection chalu hai.');
  }catch(err){
    console.error(err); setStatus('Error');
    say('Camera ya AI model load nahi hua. Permission aur internet check karo.');
  }
}
function stopAll(){
  running=false;
  video.srcObject?.getTracks().forEach(t=>t.stop()); video.srcObject=null;
  octx.clearRect(0,0,overlay.width,overlay.height);
  $('startBtn').textContent='▶ Start'; setStatus('Stopped');
  say('Jarvis band ho gaya. Mic abhi bhi sun raha hai.');
}

/* ---------- Detection loop ---------- */
async function loop(){
  if(!running) return;
  const src=currentSource();
  if(src && sizeOf(src).w){
    try{
      const conf=Math.max(0.15, (+$('conf').value)/100);
      const preds=await coco.detect(src, 30);
      const objs=preds.filter(p=>p.score>=conf).map(p=>analyse(p, src));
      lastObjs=objs;
      enrichNames(objs, src);
      draw(objs, src);
      alertFront(objs);
      checkWall(objs, src);
    }catch(e){ console.warn(e); }
  }
  setTimeout(loop, 80);
}
function analyse(p, src){
  const {w,h}=sizeOf(src);
  const [x,y,bw,bh]=p.bbox;
  const real=REAL_H[p.class]||0.5;
  const dist=real*FOCAL*w/Math.max(bh,1);
  const prev=lastSeen[p.class];
  let state='ruka hua hai';
  if(prev && prev.dist-dist>0.15) state='aap ki taraf aa raha hai';
  lastSeen[p.class]={dist};
  return {cls:p.class, name:p.class, label:null, x,y,bw,bh, w,h,
          cx:(x+bw/2)/w, cy:(y+bh)/h, dist:+dist.toFixed(1), state};
}
function draw(objs, src){
  const rect=overlay.getBoundingClientRect();
  overlay.width=rect.width; overlay.height=rect.height;
  const {w,h}=sizeOf(src);
  const sx=overlay.width/w, sy=overlay.height/h;
  octx.clearRect(0,0,overlay.width,overlay.height);
  octx.font='bold 15px system-ui'; octx.lineWidth=3;
  for(const o of objs){
    const x=o.x*sx, y=o.y*sy, bw=o.bw*sx, bh=o.bh*sy;
    const color=o.dist<1.5?'#e4572e':'#ff8a65';
    const txt=`${o.label||o.name} · ${o.dist} m`;
    octx.strokeStyle=color; octx.strokeRect(x,y,bw,bh);
    const tw=octx.measureText(txt).width+12;
    octx.fillStyle=color; octx.fillRect(x, Math.max(0,y-24), tw, 22);
    octx.fillStyle='#fff'; octx.fillText(txt, x+6, Math.max(16,y-8));
  }
}
async function enrichNames(objs, src){
  const objRefs=refs.filter(r=>r.category==='objects'||r.category==='products');
  if(enriching || !objRefs.length) return;
  enriching=true;
  try{
    for(const o of objs.slice(0,2)){
      const key=o.cls+Math.round(o.cx*5)+Math.round(o.cy*5);
      const c=nameCache[key];
      if(c && Date.now()-c.t<4000){ o.label=c.name; continue; }
      const crop=document.createElement('canvas'); crop.width=224; crop.height=224;
      crop.getContext('2d').drawImage(src, o.x,o.y,o.bw,o.bh, 0,0,224,224);
      const e=mnet.infer(crop,true); const q=normalize(await e.data()); e.dispose();
      let best=null, bs=-1;
      for(const r of objRefs){ const s=dot(q,r.vec); if(s>bs){ bs=s; best=r; } }
      const name=bs>=0.8 ? best.label : o.cls;
      nameCache[key]={name, t:Date.now()};
      o.label=name;
    }
  }finally{ enriching=false; }
}
function alertFront(objs){
  if(speaking) return;
  const front=objs.filter(o=>o.cx>0.3 && o.cx<0.7 && o.dist<3).sort((a,b)=>a.dist-b.dist);
  const o=front[0]; if(!o) return;
  const key='f-'+o.cls, now=Date.now();
  if(cooldown[key] && now-cooldown[key]<4000) return;
  cooldown[key]=now;
  const urgent=o.dist<1.5?'Savdhaan! ':'';
  say(`${urgent}${o.label||o.name} aage hai, ${o.dist} meter door, ${o.state}.`);
}

// Rough wall detector: a flat, low-texture surface filling the centre of the view.
function estimateWall(src){
  const {w,h}=sizeOf(src);
  const cw=160, ch=Math.max(1,Math.round(160*h/w));
  const c=document.createElement('canvas'); c.width=cw; c.height=ch;
  const cx=c.getContext('2d',{willReadFrequently:true});
  cx.drawImage(src,0,0,cw,ch);
  const d=cx.getImageData(0,0,cw,ch).data;
  const g=(x,y)=>{ const i=(y*cw+x)*4; return (d[i]+d[i+1]+d[i+2])/3; };
  let diff=0, n=0;
  for(let y=Math.round(ch*0.3); y<Math.round(ch*0.8); y++){
    for(let x=Math.round(cw*0.25); x<Math.round(cw*0.75)-1; x++){
      diff+=Math.abs(g(x,y)-g(x+1,y)); n++;
    }
  }
  const texture=diff/Math.max(n,1);
  return texture<12 ? 0.9 : null;   // flat surface: treated as a close wall (rough)
}
async function checkWall(objs, src){
  const now=Date.now();
  if(speaking || (cooldown.wall && now-cooldown.wall<3000)) return;
  const url=$('sensorUrl').value.trim();
  let dist=null;
  if(url){
    if(now-lastWallCheck<400) return;
    lastWallCheck=now;
    try{ const cm=parseFloat(await (await fetch(url,{cache:'no-store'})).text()); if(!isNaN(cm)) dist=cm/100; }catch(_){}
  }else{
    const big=objs.find(o=>o.cx>0.25 && o.cx<0.75 && o.bw/o.w>0.6 && o.bh/o.h>0.4);
    if(big) dist=big.dist;
    if(dist===null && now-lastWallCheck>=600){
      lastWallCheck=now;
      const wd=estimateWall(src);
      if(wd!==null) dist=wd;
    }
  }
  const limit=(+$('wall').value)/100;
  if(dist!==null && dist<limit){
    cooldown.wall=now;
    say(`Savdhaan! Aage deewar ya rukavat hai, ${dist.toFixed(2)} meter door.`);
  }
}
function describeScene(){
  if(!running) return say('Pehle start karo.');
  if(!lastObjs.length) return say('Abhi kuch detect nahi hua.');
  say('Samne: ' + lastObjs.slice(0,5).map(o=>`${o.label||o.name}, ${o.dist} meter door, ${o.state}`).join('. '));
}

/* ---------- Photo identification ---------- */
async function identify(cat){
  if(!running) return say('Pehle start karo, phir dobara bolo.');
  const src=currentSource();
  if(!src) return say('Camera ready nahi hai.');
  const {w,h}=sizeOf(src);
  grab.width=w; grab.height=h; gctx.drawImage(src,0,0,w,h);
  const e=mnet.infer(grab,true); const q=normalize(await e.data()); e.dispose();

  const pool=refs.filter(r=> cat==='currency' ? r.category==='currency'
                                             : (r.category==='products'||r.category==='objects'));
  let best=null, bs=-1;
  for(const r of pool){ const s=dot(q,r.vec); if(s>bs){ bs=s; best=r; } }
  const thr=0.5+(+$('conf').value)/200;
  if(best && bs>=thr) return say(describeItem(best));
  const top=await mnet.classify(grab,1);
  say(`Pakka pehchan nahi hui. Ye shayad ${top[0]?.className||'kuch unknown'} hai. Dataset mein photo add karo.`);
}
function describeItem(item){
  let s=`Ye ${item.label} hai.`;
  if(item.mfg) s+=` Manufacturing ${item.mfg}.`;
  if(item.exp) s+=` Expiry ${item.exp}.`;
  return s;
}

/* ---------- Weather, contacts, apps ---------- */
function weather(){
  if(!navigator.geolocation) return say('Location support nahi hai.');
  navigator.geolocation.getCurrentPosition(async pos=>{
    try{
      const {latitude:la, longitude:lo}=pos.coords;
      const j=await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=temperature_2m,weather_code`)).json();
      say(`Abhi temperature ${Math.round(j.current.temperature_2m)} degree hai, mausam ${WMO(j.current.weather_code)}.`);
    }catch(_){ say('Mausam abhi nahi mil paya.'); }
  }, ()=>say('Mausam ke liye location ki permission do.'));
}
const getContacts=()=>JSON.parse(localStorage.getItem('jarvis_contacts')||'{}');
function renderContacts(){
  const c=getContacts();
  $('contacts').innerHTML='';
  for(const k of Object.keys(c)){ const li=document.createElement('li'); li.textContent=`${k}: ${c[k]}`; $('contacts').appendChild(li); }
}
function callContact(name){
  const c=getContacts(), keys=Object.keys(c);
  const key=keys.find(k=>k.toLowerCase()===name.toLowerCase()) ||
            keys.find(k=>name.toLowerCase().includes(k.toLowerCase()));
  if(!key) return say(`${name||'Ye'} naam ka contact nahi mila. Calibration mein contact add karo.`);
  say(`${key} ko call kar raha hoon.`);
  setTimeout(()=>{ location.href='tel:'+c[key]; }, 1200);
}
function openApp(app){
  const key=Object.keys(APPS).find(k=>app.includes(k));
  if(!key) return say(`Ye app samajh nahi aaya. Supported: ${Object.keys(APPS).join(', ')}.`);
  say(`${key} khol raha hoon.`);
  location.href=APPS[key];
}

/* ---------- UI wiring ---------- */
$('startBtn').onclick=()=> running ? stopAll() : startAll();
$('micBtn').onclick=()=> listening ? stopMic() : startMic();
$('chatForm').onsubmit=e=>{ e.preventDefault(); const v=$('chatInput').value; $('chatInput').value=''; if(v.trim()) handleCommand(v,'chat'); };
$('conf').oninput=e=>$('confOut').textContent=e.target.value;
$('rate').oninput=e=>$('rateOut').textContent=e.target.value;
$('wall').oninput=e=>$('wallOut').textContent=(e.target.value/100).toFixed(2);
$('contactForm').onsubmit=e=>{
  e.preventDefault();
  const n=$('cName').value.trim().toLowerCase(), num=$('cNum').value.trim();
  if(!n||!num) return;
  const c=getContacts(); c[n]=num; localStorage.setItem('jarvis_contacts', JSON.stringify(c));
  $('cName').value=''; $('cNum').value=''; renderContacts();
};
renderContacts();
addChat('jarvis', 'JARVIS ready. Start dabao ya "start karo" bolo.');
