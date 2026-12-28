import {registerAccount,testMailEnv} from './test-account.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { io } from 'socket.io-client';

let dir, proc, base, port, sockets=[];
async function start(){
  proc=spawn(process.execPath,['server/index.js'],{env:{...process.env,...testMailEnv,PORT:String(port),DATA_DIR:dir,DEMO_MODE:'true',MONGODB_URI:'',APP_URL:'http://localhost:'+port,GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:''},stdio:['ignore','pipe','pipe']});
  let logs='';proc.stderr.on('data',d=>logs+=d);proc.stdout.on('data',d=>logs+=d);
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return}catch{}if(proc.exitCode!==null)throw Error(logs);await new Promise(r=>setTimeout(r,60))}
  throw Error('Server not ready: '+logs);
}
async function stop(){for(const s of sockets)s.disconnect();sockets=[];if(proc&&proc.exitCode===null){const p=new Promise(r=>proc.once('exit',r));proc.kill('SIGTERM');await p}}
before(async()=>{dir=await mkdtemp(path.join(tmpdir(),'collabspace-test-'));const p=net.createServer();await new Promise(r=>p.listen(0,'127.0.0.1',r));port=p.address().port;await new Promise(r=>p.close(r));base='http://localhost:'+port;await start()});
after(async()=>{await stop();await rm(dir,{recursive:true,force:true})});
async function req(url,{method='GET',body,cookie,headers={}}={}){
  const r=await fetch(base+'/api'+url,{method,headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(body!==undefined&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{})});
  return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
async function register(name,email){return registerAccount(base,dir,{name,email,password:'StrongPassword123'});}
async function connect(cookie){const s=io(base,{transports:['websocket'],extraHeaders:{Cookie:cookie},reconnection:false});sockets.push(s);await new Promise((resolve,reject)=>{s.once('connect',resolve);s.once('connect_error',reject)});return s}
const join=(socket,sid)=>new Promise(r=>socket.emit('workspace:join',sid,r));
const event=(socket,name,p)=>new Promise(r=>socket.emit(name,p,r));
function nextEvent(s,event,match=()=>true){return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{s.off(event,listener);reject(Error('Timed out: '+event))},5000);function listener(p){if(match(p)){clearTimeout(timeout);s.off(event,listener);resolve(p)}}s.on(event,listener)})}

test('Full collaboration workflow, access control, WebSocket events, files and persistence',async()=>{
  assert.equal((await req('/spaces')).status,401);
  assert.equal((await req('/register',{method:'POST',body:{name:'X',email:'bad',password:'1'}})).status,400);
  const a=await register('Test Alex','alex@example.test'),b=await register('Test Jordan','jordan@example.test'),outsider=await register('Outside User','outside@example.test');
  assert.equal((await req('/register',{method:'POST',body:{name:'Duplicate',email:'alex@example.test',password:'StrongPassword123'}})).status,409);
  assert.equal((await req('/login',{method:'POST',body:{email:'alex@example.test',password:'wrong'}})).status,401);
  assert.equal((await req('/login',{method:'POST',body:{email:'alex@example.test',password:'StrongPassword123'}})).status,202);
  const created=await req('/spaces',{method:'POST',cookie:a.cookie,body:{name:'Test workspace',description:'Testing'}});
  assert.equal(created.status,201);const s=created.data.space,sid=s.id;
  assert.equal((await req('/spaces/'+sid,{cookie:outsider.cookie})).status,404);
  assert.equal((await req('/spaces/join',{method:'POST',cookie:b.cookie,body:{code:'wrong'}})).status,404);
  const pending=await req('/spaces/join',{method:'POST',cookie:b.cookie,body:{code:s.inviteCode}});assert.equal(pending.status,202);assert.equal((await req('/spaces/'+sid,{cookie:b.cookie})).status,404);assert.equal((await req('/join-requests/'+pending.data.request.id,{method:'PATCH',cookie:a.cookie,body:{action:'accept'}})).status,200);
  assert.equal((await req('/spaces/'+sid,{method:'PATCH',cookie:b.cookie,body:{name:'Unauthorized'}})).status,403);
  const sa=await connect(a.cookie),sb=await connect(b.cookie),so=await connect(outsider.cookie);
  assert.equal((await join(sa,sid)).ok,true);assert.equal((await join(sb,sid)).ok,true);assert.equal((await join(so,sid)).ok,false);
  assert.equal((await req('/spaces/'+sid,{cookie:a.cookie})).data.members.filter(m=>m.online).length,2);
  const changed=nextEvent(sb,'space:changed',p=>p.spaceId===sid);
  const msg=await req('/spaces/'+sid+'/messages',{method:'POST',cookie:a.cookie,body:{body:'Real-time hello!'}});
  assert.equal(msg.status,201);await changed;
  assert.equal((await req('/spaces/'+sid,{cookie:b.cookie})).data.messages.at(-1).body,'Real-time hello!');
  const task=await req('/spaces/'+sid+'/tasks',{method:'POST',cookie:a.cookie,body:{title:'Complete tests',assigneeId:b.data.user.id,status:'todo',dueDate:'2027-01-03'}});
  assert.equal(task.status,201);const tid=task.data.task.id;
  assert.equal((await req('/spaces/'+sid+'/tasks/'+tid,{method:'PATCH',cookie:b.cookie,body:{status:'done'}})).data.task.status,'done');
  assert.equal((await req('/spaces/'+sid+'/tasks/'+tid,{method:'DELETE',cookie:outsider.cookie})).status,404);
  const form=new FormData();form.append('file',new Blob(['CollabSpace test file']),'notes.txt');
  const f=await req('/spaces/'+sid+'/files',{method:'POST',cookie:a.cookie,body:form});assert.equal(f.status,201);
  assert.equal((await req('/spaces/'+sid+'/files/'+f.data.file.id,{cookie:b.cookie})).data,'CollabSpace test file');
  assert.equal((await req('/spaces/'+sid+'/files/'+f.data.file.id,{cookie:outsider.cookie})).status,404);
  const inbound=nextEvent(sb,'roomcall:invite');
  const direct=await event(sa,'roomcall:open',{group:false,mode:'video',to:b.data.user.id,spaceId:sid});
  assert.equal(direct.ok,true);assert.equal((await inbound).hostId,a.data.user.id);
  assert.equal((await event(sb,'roomcall:accept',{id:direct.call.id})).ok,true);
  assert.equal((await event(so,'roomcall:peer',{id:direct.call.id,type:'offer',to:b.data.user.id,data:{type:'offer',sdp:'synthetic'}})).ok,false);
  const offer=nextEvent(sb,'roomcall:peer',p=>p.id===direct.call.id);
  assert.equal((await event(sa,'roomcall:peer',{id:direct.call.id,type:'offer',to:b.data.user.id,data:{type:'offer',sdp:'synthetic test'}})).ok,true);
  assert.equal((await offer).from,a.data.user.id);
  assert.equal((await event(sa,'roomcall:leave',{id:direct.call.id})).ok,true);
  assert.equal((await req('/spaces/'+sid+'/messages',{method:'POST',cookie:a.cookie,headers:{Origin:'https://bad.example'},body:{body:'blocked'}})).status,403);
  await stop();await start();
  const persisted=await req('/spaces/'+sid,{cookie:b.cookie});assert.equal(persisted.status,200);assert.equal(persisted.data.tasks[0].status,'done');assert.equal(persisted.data.messages[0].body,'Real-time hello!');
  assert.equal((await req('/spaces/'+sid+'/files/'+f.data.file.id,{cookie:b.cookie})).data,'CollabSpace test file');
  assert.equal((await req('/logout',{method:'POST',cookie:b.cookie})).status,200);
  assert.equal((await req('/me',{cookie:b.cookie})).status,401);
});
