// node render.js <workDir> [stills t1,t2,...]   Renders every frame of the trailer to <workDir>/out
const path=require('path'),fs=require('fs');const{chromium}=require('playwright');const T=require('./timeline.js');
(async()=>{const w=path.resolve(process.argv[2]),st=process.argv[3]==='stills'?process.argv[4].split(',').map(Number):null;const out=path.join(w,st?'stills':'out');fs.mkdirSync(out,{recursive:true});
const clips={};for(const n of fs.existsSync(path.join(w,'clips'))?fs.readdirSync(path.join(w,'clips')):[])clips[n]=fs.readdirSync(path.join(w,'clips',n)).length;
const N=Math.round(T.total*30),list=st?st.map(t=>[t,`${t}.jpg`]):[...Array(N)].map((_,f)=>[f/30,`${String(f+1).padStart(5,'0')}.jpg`]);
const b=await chromium.launch(),J=st?1:4;await Promise.all([...Array(J)].map(async(_,j)=>{const p=await b.newPage({viewport:{width:1920,height:1080}});p.on('pageerror',e=>console.log('ERR',e.message));await p.goto('file://'+path.join(__dirname,'trailer.html'));await p.evaluate(([c,f])=>{window.CLIPS=c;window.FRAMES=f;return document.fonts.ready},[clips,'file://'+path.join(w,'clips')]);
if(!j)fs.writeFileSync(path.join(w,'keys.json'),JSON.stringify(await p.evaluate(()=>window.KEYS)));
const a=Math.floor(list.length*j/J),z=Math.floor(list.length*(j+1)/J);for(let i=a;i<z;i++){await p.evaluate(t=>window.seek(t),list[i][0]);await p.screenshot({path:path.join(out,list[i][1]),type:'jpeg',quality:93})}}));await b.close()})();
