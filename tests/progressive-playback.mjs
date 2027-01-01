import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tracks=JSON.parse(fs.readFileSync(path.join(root,'tracks.json'),'utf8')).reverse();
const third=tracks[2], fourth=tracks[3];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.mp3':'audio/mpeg','.webp':'image/webp','.svg':'image/svg+xml'};
const transfers=[];let baseline=false;
const old=execFileSync('git',['show','HEAD:app.js'],{cwd:root});
const server=http.createServer((req,res)=>{
 const rel=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1)||'index.html'; const f=path.resolve(root,rel);
 if(!f.startsWith(root+path.sep)||!mime[path.extname(f)]||!fs.existsSync(f)||!fs.statSync(f).isFile()){res.writeHead(404);return res.end()}
 const body=rel==='app.js'&&baseline?old:fs.readFileSync(f);
 res.writeHead(200,{'Content-Type':mime[path.extname(f)],'Content-Length':body.length,'Cache-Control':'no-store'});
 if(!rel.endsWith('.mp3'))return res.end(body);
 const transfer={rel,bytes:0,total:body.length,closed:false};transfers.push(transfer);
 // Approx. 4 Mbit/sec, ignores Range exactly like the production measurement.
 const timer=setInterval(()=>{if(res.destroyed){clearInterval(timer);return}if(res.writableNeedDrain)return;const end=Math.min(transfer.bytes+65536,body.length);res.write(body.subarray(transfer.bytes,end));transfer.bytes=end;if(end===body.length){clearInterval(timer);res.end()}},125);
 res.on('close',()=>{transfer.closed=true;clearInterval(timer)});
});
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'op-rec-progressive-qa-'));
const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'google-chrome');
let child,ws,send;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 child=spawn(chrome,['--headless=new','--mute-audio','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 let port;for(let i=0;i<100;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0];break}catch{}await sleep(100)}assert(port);
 const target=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(x=>x.type==='page');ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');
 let seq=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const [r,j,t]=pending.get(m.id);clearTimeout(t);pending.delete(m.id);m.error?j(Error(m.error.message)):r(m.result)}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)});
 send=(method,params={})=>new Promise((r,j)=>{const id=++seq;const t=setTimeout(()=>{pending.delete(id);j(Error(method+' timeout'))},10000);pending.set(id,[r,j,t]);ws.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 const until=async(expr,timeout=35000)=>{const start=Date.now();while(Date.now()-start<timeout){try{if(await ev(expr))return}catch{}await sleep(50)}throw Error('timeout: '+expr)};
 const click=async index=>{
  await ev(`document.querySelectorAll('.track-play')[${index}].scrollIntoView({block:'center'})`);
  // The selected card's play button slides to its text area in this layout.
  // Click only after the transition settles, at its actual hit-tested location.
  await sleep(250);
  const pos=await ev(`(()=>{const n=document.querySelectorAll('.track-play')[${index}];const r=n.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:n.contains(document.elementFromPoint(x,y))}})()`);
  assert(pos.hit,'play button is not the actual hit target: '+index);const {x,y}=pos;
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});
 };
 const url='http://127.0.0.1:'+server.address().port+'/';
 const load=async()=>{await send('Page.navigate',{url:url+'?test='+Date.now()});await until('document.querySelectorAll(".track-play").length==='+tracks.length,5000)};
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await send('Network.setCacheDisabled',{cacheDisabled:true});
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
 // Baseline is optional: after committing, HEAD points to the fixed code.
 if(process.argv.includes('--compare-head')){baseline=true;await load();const t=Date.now();await click(2);await until('audio.currentTime>0.05');console.log('BASELINE_MS',Date.now()-t);assert(transfers.filter(t=>t.rel===third.mp3).some(t=>t.bytes===t.total));baseline=false;await send('Page.navigate',{url:'about:blank'});transfers.length=0;}
 await load();const start=Date.now();await click(2);await until('audio.currentTime>0.05',15000);const ms=Date.now()-start;const sent=transfers.filter(t=>t.rel===third.mp3);assert(sent.some(t=>t.bytes<t.total),'must play before complete file');console.log('PROGRESSIVE_MS',ms,'BYTES',sent.map(t=>[t.bytes,t.total]));
 await ev('seek.value=String(audio.duration*.65);seek.dispatchEvent(new Event("input"));');await until('audio.src.startsWith("blob:")&&!audio.paused&&Math.abs(audio.currentTime-audio.duration*.65)<2');console.log('PASS fallback seek');
 await click(3);await until('current.id==='+JSON.stringify(fourth.id)+'&&audio.currentTime>0.05',15000);assert(!await ev('audio.src.startsWith("blob:")'));console.log('PASS direct next track');
 await click(2);await click(3);await until('current.id==='+JSON.stringify(fourth.id)+'&&audio.currentTime>0.05',15000);assert.equal(await ev('downloadController===null'),true);console.log('PASS rapid switch');
 // Cancel a cold selection before it starts, then replay the same card.
 await click(2);await click(2);await until('audio.paused&&!playbackActive()',3000);assert(!await ev('audio.hasAttribute("src")'));await click(2);await until('audio.currentTime>0.05',15000);console.log('PASS cancel and retry');assert.deepEqual(errors,[]);
}finally{if(ws?.readyState===WebSocket.OPEN){try{await send('Browser.close')}catch{}ws.close()}child?.kill();server.closeAllConnections();server.close();}
