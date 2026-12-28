import {registerAccount,testMailEnv} from './test-account.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import net from 'node:net';
import {io} from 'socket.io-client';
const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
const event=(socket,name,p)=>new Promise((resolve,reject)=>socket.timeout(3000).emit(name,p,(error,r)=>error?reject(error):resolve(r)));
function next(socket,name,match=()=>true){return new Promise((resolve,reject)=>{const stop=setTimeout(()=>{socket.off(name,listener);reject(Error('Timed out: '+name))},3500);function listener(p){if(match(p)){clearTimeout(stop);socket.off(name,listener);resolve(p);}}socket.on(name,listener);});}
async function harness(t,extraEnv={}){
 const dir=await mkdtemp(path.join(tmpdir(),'collab-room-test-'));
 const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://localhost:'+port;
 const proc=spawn(process.execPath,['server/index.js'],{env:{...process.env,...testMailEnv,PORT:String(port),APP_URL:base,DATA_DIR:dir,DEMO_MODE:'true',RENDER:'',RENDER_EXTERNAL_URL:'',MONGODB_URI:'',GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',INTEGRITY_KEY:'',...extraEnv},stdio:['ignore','pipe','pipe']});
 let logs='';proc.stderr.on('data',d=>logs+=d);proc.stdout.on('data',d=>logs+=d);
 const sockets=[];
 t.after(async()=>{for(const s of sockets)s.disconnect();if(proc.exitCode===null){const stop=new Promise(r=>proc.once('exit',r));proc.kill('SIGTERM');await stop}await rm(dir,{recursive:true,force:true})});
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{}if(proc.exitCode!==null||i===99)throw Error(logs);await wait(50)}
 async function req(route,person,body,method='GET'){
  const r=await fetch(base+'/api'+route,{method,headers:{...(person?{Cookie:person.cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 async function account(name){const r=await registerAccount(base,dir,{name,email:name.toLowerCase()+'@test.example',password:'SecureTestPassword123'});return {...r.data.user,cookie:r.cookie};}
 async function connect(user){const s=io(base,{transports:['websocket'],extraHeaders:{Cookie:user.cookie},reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j)});return s;}
 return {dir,req,account,connect};
}
test('Clean startup even in local lab mode: no sample users, workspaces or demo sign-in',async t=>{
 const f=await harness(t);
 const state=JSON.parse(await readFile(path.join(f.dir,'state.json'),'utf8'));
 assert.equal(state.users.length,0);assert.equal(state.spaces.length,0);assert.equal(state.tasks.length,0);
 assert.equal((await f.req('/demo',null,{person:'alex'},'POST')).status,404);
 const person=await f.account('Owner');assert.deepEqual((await f.req('/spaces',person)).body.spaces,[]);
});
test('Four present users receive group invitations; each consent, peer isolation, departure, and revocation are enforced',async t=>{
 const f=await harness(t);
 const a=await f.account('Owner'),b=await f.account('Bee'),c=await f.account('Cee'),d=await f.account('Dee'),e=await f.account('Elsewhere'),x=await f.account('Outsider');
 const made=await f.req('/spaces',a,{name:'Team Room'},'POST');assert.equal(made.status,201);const room=made.body.space;
 for(const u of [b,c,d,e]){const r=await f.req('/spaces/join',u,{code:room.inviteCode},'POST');assert.equal(r.status,202);assert.equal((await f.req('/join-requests/'+r.body.request.id,a,{action:'accept'},'PATCH')).status,200);}
 const otherRoom=(await f.req('/spaces',e,{name:'Another Room'},'POST')).body.space;
 const [sa,sb,sc,sd,se,sx]=await Promise.all([a,b,c,d,e,x].map(f.connect));
 for(const s of [sa,sb,sc,sd])assert.equal((await event(s,'workspace:join',room.id)).ok,true);
 assert.equal((await event(se,'workspace:join',otherRoom.id)).ok,true);
 assert.equal((await event(sx,'workspace:join',room.id)).ok,false);
 const members=(await f.req('/spaces/'+room.id,a)).body.members;
 assert.equal(members.filter(m=>m.present).length,4);assert.equal(members.find(m=>m.id===e.id).online,true);assert.equal(members.find(m=>m.id===e.id).present,false);
 let leaked=0;se.on('roomcall:invite',()=>leaked++);sx.on('roomcall:invite',()=>leaked++);
 const inviteB=next(sb,'roomcall:invite'),inviteC=next(sc,'roomcall:invite'),inviteD=next(sd,'roomcall:invite');
 const started=await event(sa,'roomcall:open',{spaceId:room.id,group:true,mode:'video'});assert.equal(started.ok,true);const call=started.call;
 assert.equal(call.participants.length,4);assert.equal(call.group,true);
 for(const p of await Promise.all([inviteB,inviteC,inviteD]))assert.equal(p.id,call.id);
 assert.equal(leaked,0);
 const offerPacket={id:call.id,to:b.id,type:'offer',data:{type:'offer',sdp:'synthetic-description'}};
 assert.equal((await event(sa,'roomcall:peer',offerPacket)).ok,false,'no media signaling before acceptance');
 assert.equal((await event(se,'roomcall:accept',{id:call.id})).ok,false);assert.equal((await event(sx,'roomcall:accept',{id:call.id})).ok,false);
 assert.equal((await event(sb,'roomcall:accept',{id:call.id})).ok,true);
 const allJoined=next(sa,'roomcall:roster',r=>r.participants.filter(p=>p.status==='joined').length===3);
 assert.equal((await event(sc,'roomcall:accept',{id:call.id})).ok,true);await allJoined;
 await event(sd,'roomcall:leave',{id:call.id});
 assert.equal((await event(sd,'roomcall:peer',{...offerPacket,to:a.id})).ok,false);
 assert.equal((await event(sa,'roomcall:peer',{...offerPacket,to:d.id})).ok,false);
 const onB=next(sb,'roomcall:peer',r=>r.type==='offer'),onC=next(sc,'roomcall:peer',r=>r.type==='offer');
 assert.equal((await event(sa,'roomcall:peer',offerPacket)).ok,true);
 assert.equal((await event(sb,'roomcall:peer',{...offerPacket,to:c.id})).ok,true);
 assert.equal((await onB).from,a.id);assert.equal((await onC).from,b.id);
 const ice=next(sa,'roomcall:peer',r=>r.type==='ice');
 assert.equal((await event(sc,'roomcall:peer',{id:call.id,to:a.id,type:'ice',data:{candidate:'candidate:synthetic'}})).ok,true);
 assert.equal((await ice).from,c.id);
 assert.equal((await event(sb,'roomcall:open',{spaceId:room.id,group:true,mode:'audio'})).ok,false);
 const remaining=next(sb,'roomcall:roster',r=>!r.participants.some(p=>p.userId===a.id));
 assert.equal((await event(sa,'roomcall:leave',{id:call.id})).ok,true);
 assert.equal((await remaining).participants.length,2); // host leaving does not end the other peers
 const still=next(sc,'roomcall:peer',r=>r.type==='answer');
 assert.equal((await event(sb,'roomcall:peer',{id:call.id,to:c.id,type:'answer',data:{type:'answer',sdp:'synthetic-answer'}})).ok,true);
 await still;
 const kicked=next(sc,'roomcall:closed',r=>r.reason==='Workspace Access Revoked'),ended=next(sb,'roomcall:closed');
 assert.equal((await f.req('/spaces/'+room.id+'/members/'+c.id,a,null,'DELETE')).status,200);await Promise.all([kicked,ended]);
 assert.equal((await event(sc,'roomcall:peer',{...offerPacket,to:b.id})).ok,false);
 // A new room call is available after the previous one has ended and reservations are released.
 const another=next(sb,'roomcall:invite');
 const r2=await event(sa,'roomcall:open',{spaceId:room.id,group:false,mode:'audio',to:b.id});assert.equal(r2.ok,true);await another;
 assert.equal((await event(sb,'roomcall:accept',{id:r2.call.id})).ok,true);
 const ended2=next(sa,'roomcall:closed');
 sb.disconnect();await ended2;
 assert.equal(leaked,0);
});

test('TURN list and credentials are authenticated; retry signaling is limited to joined peers',async t=>{
 const f=await harness(t,{TURN_URLS:'turn:relay.example.test:80,turns:relay.example.test:443?transport=tcp',TURN_USERNAME:'test-user',TURN_CREDENTIAL:'test-password'});
 const pub=await f.req('/config');assert.equal(pub.status,200);assert.equal(pub.body.iceServers.length,1);
 assert.equal(JSON.stringify(pub.body).includes('test-password'),false);
 assert.equal((await f.req('/ice')).status,401);
 const a=await f.account('TestOne'),b=await f.account('TestTwo'),x=await f.account('Outside');
 const cfg=await f.req('/ice',a);assert.equal(cfg.status,200);assert.equal(cfg.body.turnConfigured,true);
 assert.equal(cfg.body.turnUrlCount,2);
 assert.deepEqual(cfg.body.iceServers[1].urls,['turn:relay.example.test:80','turns:relay.example.test:443?transport=tcp']);
 const room=(await f.req('/spaces',a,{name:'Recovery Test'},'POST')).body.space;
 const join=await f.req('/spaces/join',b,{code:room.inviteCode},'POST');
 await f.req('/join-requests/'+join.body.request.id,a,{action:'accept'},'PATCH');
 const [sa,sb,sx]=await Promise.all([a,b,x].map(f.connect));
 await event(sa,'workspace:join',room.id);await event(sb,'workspace:join',room.id);
 const invite=next(sb,'roomcall:invite');
 const call=(await event(sa,'roomcall:open',{spaceId:room.id,mode:'audio',group:false,to:b.id})).call;
 await invite;
 const retry={id:call.id,to:a.id,type:'retry',data:{generation:1}};
 assert.equal((await event(sb,'roomcall:peer',retry)).ok,false);
 await event(sb,'roomcall:accept',{id:call.id});
 const [offerer,answerer,so,sr]=a.id<b.id?[a,b,sa,sb]:[b,a,sb,sa];
 const valid={id:call.id,to:offerer.id,type:'retry',data:{generation:1}};
 const received=next(so,'roomcall:peer',p=>p.type==='retry');
 assert.equal((await event(sr,'roomcall:peer',valid)).ok,true);assert.equal((await received).from,answerer.id);
 assert.equal((await event(sx,'roomcall:peer',valid)).ok,false);
 assert.equal((await event(so,'roomcall:peer',{...valid,to:answerer.id})).ok,false);
 assert.equal((await event(sr,'roomcall:peer',{...valid,data:{generation:99}})).ok,false);
 await event(sr,'roomcall:leave',{id:call.id});
 assert.equal((await event(sr,'roomcall:peer',valid)).ok,false);
});
