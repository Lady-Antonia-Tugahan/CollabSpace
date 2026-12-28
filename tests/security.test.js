import {registerAccount,testMailEnv} from './test-account.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile,writeFile,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {io} from 'socket.io-client';

const digest=b=>createHash('sha256').update(b).digest('hex');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const fixture=async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'collabspace-secure-')),p=net.createServer();
 await new Promise(r=>p.listen(0,'127.0.0.1',r));const port=p.address().port;await new Promise(r=>p.close(r));
 const base='http://127.0.0.1:'+port;let proc,logs='',sockets=[];
 async function start({demo=true,key='',expectFailure=false}={}){
   logs='';proc=spawn(process.execPath,['server/index.js'],{env:{...process.env,...testMailEnv,PORT:String(port),DATA_DIR:dir,DEMO_MODE:String(demo),MONGODB_URI:'',APP_URL:base,GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',INTEGRITY_KEY:key},stdio:['ignore','pipe','pipe']});
   proc.stdout.on('data',d=>logs+=d);proc.stderr.on('data',d=>logs+=d);
   for(let i=0;i<120;i++){if(proc.exitCode!==null){if(expectFailure)return logs;throw Error(logs)}try{if((await fetch(base+'/api/health')).ok){assert.equal(expectFailure,false,'Server unexpectedly started');return}}catch(e){if(e.code==='ERR_ASSERTION')throw e}await wait(50)}
   throw Error('Server startup timed out: '+logs);
 }
 async function stop(){for(const s of sockets)s.disconnect();sockets=[];if(proc&&proc.exitCode===null){const done=new Promise(r=>proc.once('exit',r));proc.kill('SIGTERM');await done}}
 async function req(url,{method='GET',body,cookie,headers={}}={}){
   const response=await fetch(base+'/api'+url,{method,headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(body!==undefined&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{})});
   return {status:response.status,data:response.headers.get('content-type')?.includes('json')?await response.json():await response.text(),cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers}
 }
 const register=(name,email)=>registerAccount(base,dir,{name,email,password:'SecurityTest!2026'});
 const connect=async cookie=>{const s=io(base,{transports:['websocket'],extraHeaders:{Cookie:cookie},reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j)});return s};
 const state=()=>readFile(path.join(dir,'state.json'),'utf8').then(JSON.parse);
 const setState=s=>writeFile(path.join(dir,'state.json'),JSON.stringify(s));
 return {dir,base,start,stop,req,register,connect,state,setState,dispose:async()=>{await stop();await rm(dir,{recursive:true,force:true})}};
};
function form(name,contents){const f=new FormData();f.append('file',new Blob([contents]),name);return f}

test('CollabSpace Secure: controls, tampering, authenticated recovery, audit and denial evidence',async t=>{
 const f=await fixture();t.after(()=>f.dispose());await f.start();
 const a=await f.register('Security Owner','owner@example.test'),b=await f.register('File Member','member@example.test'),c=await f.register('External User','outsider@example.test');
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(c.status,200);
 const own=a.cookie,mem=b.cookie,out=c.cookie;
 const {data:{space:s}}=await f.req('/spaces',{method:'POST',cookie:own,body:{name:'Assurance test'}});
 const p='/spaces/'+s.id, sec=p+'/security';
 let fid,firstVersion,backupId,backupItem,labId,labBackup,labItem,oldInvite=s.inviteCode;
 await t.test('S01 — secure session, owner-only invitation, workspace isolation',async()=>{
   assert.match(a.headers.get('set-cookie'),/HttpOnly/i);assert.match(a.headers.get('set-cookie'),/SameSite=Lax/i);
   assert.match(a.headers.get('content-security-policy'),/frame-ancestors 'none'/);
   assert.equal((await f.req(p,{cookie:out})).status,404);
   const pending=await f.req('/spaces/join',{method:'POST',cookie:mem,body:{code:s.inviteCode}});assert.equal(pending.status,202);assert.equal((await f.req('/join-requests/'+pending.data.request.id,{method:'PATCH',cookie:own,body:{action:'accept'}})).status,200);
   assert.equal((await f.req(p,{cookie:mem})).data.space.inviteCode,undefined);
   assert.equal((await f.req(sec,{cookie:mem})).status,403);
   assert.equal((await f.req(sec,{cookie:out})).status,404);
   assert.equal((await f.req('/login',{method:'POST',body:{email:'member@example.test',password:'wrong'}})).status,401);
   assert.equal((await f.req(p+'/messages',{method:'POST',cookie:own,headers:{Origin:'https://untrusted.example'},body:{body:'blocked'}})).status,403);
 });
 await t.test('S02 — authenticated SHA-256 baseline, verified download, file limits and membership',async()=>{
   const r=await f.req(p+'/files',{method:'POST',cookie:own,body:form('notes.txt','original content')});assert.equal(r.status,201);
   fid=r.data.file.id;firstVersion=r.data.file.currentVersionId;
   assert.equal(r.data.file.sha256,digest('original content'));assert.equal(r.data.file.status,'verified');
   const download=await f.req(p+'/files/'+fid,{cookie:mem});assert.equal(download.status,200);assert.equal(download.data,'original content');assert.match(download.headers.get('content-disposition'),/attachment/);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:out})).status,404);
   assert.equal((await f.req(p+'/files/'+fid+'/versions',{method:'POST',cookie:mem,body:form('unauthorized.txt','unauthorized')})).status,403);
   assert.equal((await f.req(p+'/files',{method:'POST',cookie:mem,body:form('too-large.bin',Buffer.alloc(5*1024*1024+1))})).status,400);
 });
 await t.test('S03 — retained version history and authorization',async()=>{
   assert.equal((await f.req(p+'/files/'+fid+'/versions',{method:'POST',cookie:own,body:form('notes-v2.txt','revised content')})).status,201);
   const r=await f.req(p+'/files/'+fid+'/history',{cookie:mem});assert.equal(r.data.versions.length,2);assert.equal(r.data.versions[0].number,2);
   assert.equal((await f.req(p+'/files/'+fid+'/versions/'+firstVersion,{cookie:mem})).data,'original content');
   assert.equal((await f.req(p+'/files/'+fid+'/versions/'+firstVersion+'/restore',{method:'POST',cookie:mem})).status,403);
 });
 await t.test('S04 — backup authorization and verified snapshot',async()=>{
   assert.equal((await f.req(sec+'/backups',{method:'POST',cookie:mem})).status,403);
   const r=await f.req(sec+'/backups',{method:'POST',cookie:own});assert.equal(r.status,201);backupId=r.data.backup.id;backupItem=r.data.backup.items[0].id;assert.equal(r.data.backup.items[0].sha256,digest('revised content'));
   assert.equal(r.data.backup.valid,true);
 });
 await t.test('S05 — lab restrictions, synthetic tampering, mismatch and fail-closed download',async()=>{
   assert.equal((await f.req(sec+'/lab/'+fid+'/tamper',{method:'POST',cookie:own})).status,403);
   assert.equal((await f.req(sec+'/lab/sample',{method:'POST',cookie:mem})).status,403);
   const sample=await f.req(sec+'/lab/sample',{method:'POST',cookie:own});assert.equal(sample.status,201);labId=sample.data.file.id;
   const backup=await f.req(sec+'/backups',{method:'POST',cookie:own});labBackup=backup.data.backup.id;labItem=backup.data.backup.items.find(i=>i.fileId===labId).id;
   assert.equal((await f.req(sec+'/lab/'+labId+'/tamper',{method:'POST',cookie:own})).status,200);
   const scan=await f.req(sec+'/scan',{method:'POST',cookie:own});assert.equal(scan.status,200);assert.equal(scan.data.stats.alerts,1);assert.equal(scan.data.files.find(x=>x.id===labId).status,'mismatch');
   assert.equal((await f.req(p+'/files/'+labId,{cookie:mem})).status,409);
   assert.equal((await f.req(sec+'/backups',{method:'POST',cookie:own})).status,409);
 });
 await t.test('S06 — actual backup restore copies known-good bytes as a new version',async()=>{
   const r=await f.req(sec+'/backups/'+labBackup+'/items/'+labItem+'/restore',{method:'POST',cookie:own});assert.equal(r.status,201);assert.equal(r.data.file.versionCount,2);assert.equal(r.data.file.status,'verified');
   const bytes=await f.req(p+'/files/'+labId,{cookie:mem});assert.equal(bytes.status,200);assert.match(bytes.data,/Original content: assurance demonstration only/);assert.doesNotMatch(bytes.data,/CONTROLLED TEST MODIFICATION/);
   assert.equal((await f.req(sec+'/scan',{method:'POST',cookie:own})).data.stats.alerts,0);
   assert.equal((await f.req(p+'/files/'+fid+'/versions/'+firstVersion+'/restore',{method:'POST',cookie:own})).status,201);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:mem})).data,'original content');
 });
 await t.test('S07 — archive and non-destructive recovery',async()=>{
   assert.equal((await f.req(p+'/files/'+fid,{method:'DELETE',cookie:mem})).status,403);
   assert.equal((await f.req(p+'/files/'+fid,{method:'DELETE',cookie:own})).status,200);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:mem})).status,404);
   assert.equal((await f.req(sec,{cookie:own})).data.archived.length,1);
   assert.equal((await f.req(sec+'/backups/'+backupId+'/items/'+backupItem+'/restore',{method:'POST',cookie:own})).status,201);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:mem})).data,'revised content');
 });
 await t.test('S08 — audit chain, export and permission revocation including socket subscription',async()=>{
   let r=await f.req(sec,{cookie:own});assert.equal(r.data.chain.valid,true);assert(r.data.stats.blocked>=8);assert(r.data.audit.some(e=>e.action==='BACKUP_RESTORE'&&e.result==='recovered'));assert(r.data.audit.some(e=>e.action==='LOGIN_FAILED'));assert(r.data.audit.some(e=>e.action==='FILE_DOWNLOAD'&&e.result==='warning'));
   const exported=await f.req(sec+'/audit-export',{cookie:own});assert.equal(exported.status,200);assert(exported.data.events.length>=r.data.chain.count);assert(exported.data.verification.valid);assert(!JSON.stringify(exported.data).includes('SecurityTest!2026'));
   assert.equal((await f.req(sec+'/audit-export',{cookie:mem})).status,403);
   const sock=await f.connect(mem);assert.equal((await new Promise(r=>sock.emit('workspace:join',s.id,r))).ok,true);
   const revoked=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Revocation notice not received')),5000);sock.once('workspace:revoked',p=>{clearTimeout(timer);resolve(p)})});
   assert.equal((await f.req(p+'/members/'+b.data.user.id,{method:'DELETE',cookie:own})).status,200);
   assert.equal((await revoked).spaceId,s.id);
   assert.equal((await f.req(p,{cookie:mem})).status,404);
   assert.equal((await new Promise(r=>sock.emit('workspace:join',s.id,r))).ok,false);
   assert.equal((await f.req('/spaces/join',{method:'POST',cookie:mem,body:{code:oldInvite}})).status,404);
 });
 await t.test('S09 — storage and integrity key survive restart; lab disabled outside demo',async()=>{
   await f.stop();await f.start({demo:false});
   assert.equal((await f.req(sec,{cookie:own})).data.chain.valid,true);
   assert.equal((await f.req(sec,{cookie:own})).data.labEnabled,false);
   assert.equal((await f.req(sec+'/lab/sample',{method:'POST',cookie:own})).status,403);
   assert.equal((await f.req('/demo',{method:'POST',body:{person:'alex'}})).status,404);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:own})).data,'revised content');
 });
 await t.test('S10 — tamper with backup bytes: recovery rejected',async()=>{
   await f.stop();let state=await f.state();const b=state.backups.find(x=>x.id===backupId);const item=b.items.find(i=>i.id===backupItem);
   await writeFile(path.join(f.dir,'backups',b.id,item.id),'corrupted backup');
   await f.start({demo:false});
   assert.equal((await f.req(sec+'/backups/'+backupId+'/items/'+backupItem+'/restore',{method:'POST',cookie:own})).status,409);
   assert.equal((await f.req(p+'/files/'+fid,{cookie:own})).data,'revised content');
 });
 await t.test('S11 — change stored file AND digest without the key: HMAC prevents forged baseline',async()=>{
   await f.stop();const state=await f.state(),file=state.files.find(x=>x.id===fid),version=file.versions.find(v=>v.id===file.currentVersionId),forged='forged content';
   await writeFile(path.join(f.dir,'uploads',version.id),forged);version.sha256=digest(forged);version.size=Buffer.byteLength(forged);await f.setState(state);
   await f.start({demo:false});
   const r=await f.req(p+'/files/'+fid+'/verify',{method:'POST',cookie:own});assert.equal(r.data.status,'metadata_invalid');assert.equal((await f.req(p+'/files/'+fid,{cookie:own})).status,409);
 });
 await t.test('S12 — offline alteration of audit record is detected; wrong key refused',async()=>{
   await f.stop();const state=await f.state(),record=state.audit.find(e=>e.spaceId===s.id);record.detail='forged audit detail';await f.setState(state);await f.start({demo:false});
   const report=await f.req(sec,{cookie:own});assert.equal(report.data.chain.valid,false);
   await f.stop();const logs=await f.start({demo:false,key:'0'.repeat(64),expectFailure:true});assert.match(logs,/Integrity key does not match/);
 });
});
test('S13 — login rate limiting in an isolated server',async t=>{
 const f=await fixture();t.after(()=>f.dispose());await f.start({demo:false});
 for(let i=0;i<50;i++)assert.equal((await f.req('/login',{method:'POST',body:{email:'unregistered@example.test',password:'wrong'}})).status,401);
 assert.equal((await f.req('/login',{method:'POST',body:{email:'unregistered@example.test',password:'wrong'}})).status,429);
});
