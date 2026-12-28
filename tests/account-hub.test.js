import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {io} from 'socket.io-client';
import {registerAccount,testMailEnv,getCookie} from './test-account.mjs';
import {totpCode} from '../server/account-auth.js';
async function fixture(t,mail='local-test'){
 const dir=await mkdtemp(path.join(tmpdir(),'collabspace-account-'));
 const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port;
 const p=spawn(process.execPath,['server/index.js'],{env:{...process.env,...testMailEnv,EMAIL_PROVIDER:mail,PORT:String(port),APP_URL:base,DATA_DIR:dir,DEMO_MODE:'false',RENDER:'',MONGODB_URI:'',GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',INTEGRITY_KEY:''},stdio:['ignore','pipe','pipe']});
 let log='';p.stderr.on('data',d=>log+=d);p.stdout.on('data',d=>log+=d);
 t.after(async()=>{if(p.exitCode===null){const stop=new Promise(r=>p.once('exit',r));p.kill('SIGTERM');await stop;}await rm(dir,{recursive:true,force:true})});
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{}if(i===99||p.exitCode!==null)throw Error(log);await new Promise(r=>setTimeout(r,50));}
 async function req(route,method='GET',body,cookie){const r=await fetch(base+'/api'+route,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json(),headers:r.headers,flow:getCookie(r.headers,'cs_auth_flow'),cookie:getCookie(r.headers,'cs_session')};}
 const make=name=>registerAccount(base,dir,{name,email:name.toLowerCase()+'@example.test',password:'AccountTest123!'});
 const state=()=>readFile(path.join(dir,'state.json'),'utf8').then(JSON.parse);
 return {dir,base,req,make,state};
}
test('Registration is gated by email ownership and authenticator setup; recovery codes are stored only as hashes',async t=>{
 const f=await fixture(t);
 const r=await f.req('/register','POST',{name:'New User',email:'new@example.test',password:'ValidPassword123!'});assert.equal(r.status,202);assert.equal(r.cookie,undefined);assert.equal(r.data.stage,'verify-email');
 assert.equal((await f.state()).users.length,0);assert.equal((await f.req('/account','GET',null,r.flow)).status,401);
 const {code}=JSON.parse((await readFile(path.join(f.dir,'test-email.jsonl'),'utf8')).trim());
 assert.equal((await f.req('/auth/verify-email','POST',{code})).status,400);
 const wrong=code==='000000'?'000001':'000000';assert.equal((await f.req('/auth/verify-email','POST',{code:wrong},r.flow)).status,400);
 assert.equal((await f.req('/auth/resend','POST',{},r.flow)).status,429);
 const verified=await f.req('/auth/verify-email','POST',{code},r.flow);assert.equal(verified.status,200);assert.equal(verified.data.stage,'setup-mfa');assert.equal(verified.cookie,undefined);
 assert.equal((await f.req('/auth/verify-email','POST',{code},r.flow)).status,400);assert.equal((await f.req('/me','GET',null,verified.flow)).status,401);
 const setup=await f.req('/auth/mfa/confirm','POST',{code:totpCode(verified.data.secret,Math.floor(Date.now()/30000)-1)},verified.flow);assert.equal(setup.status,200);assert.equal(setup.data.recoveryCodes.length,8);
 assert.equal((await f.req('/me','GET',null,setup.cookie)).data.user.mfaEnabled,true);const state=await f.state();assert.equal(state.users.length,1);assert.ok(state.users[0].emailVerifiedAt);assert.notEqual(state.users[0].mfa.secret,verified.data.secret);assert.ok(!JSON.stringify(state).includes(verified.data.secret));for(const c of setup.data.recoveryCodes)assert.ok(!JSON.stringify(state).includes(c));
 assert.equal((await f.req('/auth/mfa/confirm','POST',{code:totpCode(verified.data.secret)},verified.flow)).status,400);
});
test('Password sign-in requires MFA, rejects reused authenticator steps and consumes recovery codes once',async t=>{
 const f=await fixture(t),u=await f.make('Member');await f.req('/logout','POST',{},u.cookie);
 const signIn=()=>f.req('/login','POST',{email:'member@example.test',password:'AccountTest123!'});
 const p=await signIn();assert.equal(p.status,202);assert.equal(p.data.stage,'mfa-login');assert.equal(p.cookie,undefined);assert.equal((await f.req('/me','GET',null,p.flow)).status,401);
 const code=totpCode(u.secret);const good=await f.req('/auth/mfa/verify','POST',{code},p.flow);assert.equal(good.status,200);assert.ok(good.cookie);
 const second=await signIn();assert.equal((await f.req('/auth/mfa/verify','POST',{code},second.flow)).status,400);
 const recovery=u.data.recoveryCodes[0],recovered=await f.req('/auth/mfa/verify','POST',{code:recovery},second.flow);assert.equal(recovered.status,200);assert.ok(recovered.cookie);
 const third=await signIn();assert.equal((await f.req('/auth/mfa/verify','POST',{code:recovery},third.flow)).status,400);
 for(let i=0;i<4;i++)assert.equal((await f.req('/auth/mfa/verify','POST',{code:'invalid'},third.flow)).status,400);
 assert.equal((await f.req('/auth/mfa/verify','POST',{code:u.data.recoveryCodes[1]},third.flow)).status,429);
});
test('Pending applicants have no workspace access; a current non-owner member can approve; private account data stays scoped',async t=>{
 const f=await fixture(t),owner=await f.make('Owner'),member=await f.make('Member'),applicant=await f.make('Applicant'),outsider=await f.make('Outsider');
 const made=await f.req('/spaces','POST',{name:'Project One'},owner.cookie),s=made.data.space;
 const join=u=>f.req('/spaces/join','POST',{code:s.inviteCode},u.cookie),resolve=(r,u,action)=>f.req('/join-requests/'+r.data.request.id,'PATCH',{action},u.cookie);
 const request=await join(member);assert.equal(request.status,202);assert.equal((await join(member)).data.request.id,request.data.request.id);
 assert.deepEqual((await f.req('/api-no-such','GET',null,member.cookie)).status,404);
 assert.equal((await f.req('/spaces/'+s.id,'GET',null,member.cookie)).status,404);
 const sock=io(f.base,{transports:['websocket'],extraHeaders:{Cookie:member.cookie},reconnection:false});t.after(()=>sock.disconnect());await new Promise((r,j)=>{sock.once('connect',r);sock.once('connect_error',j)});
 const ack=()=>new Promise(r=>sock.emit('workspace:join',s.id,r));assert.equal((await ack()).ok,false);
 assert.equal((await f.req('/account','GET',null,member.cookie)).data.projects.length,0);
 assert.equal((await f.req('/account','GET',null,owner.cookie)).data.incoming.length,1);
 assert.equal((await f.req('/account','GET',null,outsider.cookie)).data.incoming.length,0);
 assert.equal((await resolve(request,outsider,'accept')).status,404);assert.equal((await resolve(request,member,'accept')).status,404);
 assert.equal((await resolve(request,owner,'accept')).status,200);assert.equal((await ack()).ok,true);
 const p2=await join(applicant);assert.equal(p2.status,202);assert.equal((await resolve(p2,member,'accept')).status,200);assert.equal((await resolve(p2,owner,'accept')).status,409);
 const project=(await f.req('/account','GET',null,applicant.cookie)).data.projects[0];assert.equal(project.memberCount,3);assert.equal(project.role,'Member');assert.equal(project.inviteCode,undefined);
 await f.req('/spaces/'+s.id+'/tasks','POST',{title:'Applicant deadline',assigneeId:applicant.data.user.id,dueDate:'2027-01-01',status:'doing'},owner.cookie);
 await f.req('/spaces/'+s.id+'/tasks','POST',{title:'Other private task',assigneeId:owner.data.user.id},owner.cookie);
 const hub=(await f.req('/account','GET',null,applicant.cookie)).data;assert.equal(hub.tasks.length,1);assert.equal(hub.tasks[0].title,'Applicant deadline');assert.equal(hub.tasks[0].dueDate,'2027-01-01');assert.equal(hub.projects[0].taskCount,2);
 assert.equal((await f.req('/account','GET',null,outsider.cookie)).data.tasks.length,0);
 const last=await join(outsider);assert.equal((await resolve(last,member,'decline')).status,200);assert.equal((await f.req('/account','GET',null,outsider.cookie)).data.outgoing[0].status,'declined');
 const again=await join(outsider);assert.equal((await resolve(again,outsider,'cancel')).status,200);assert.equal((await f.req('/spaces/'+s.id,'GET',null,outsider.cookie)).status,404);
 sock.disconnect();
});
test('Unconfigured email fails closed instead of creating an unverified account',async t=>{
 const f=await fixture(t,'');const r=await f.req('/register','POST',{name:'New User',email:'new@example.test',password:'ValidPassword123!'});assert.equal(r.status,503);assert.equal(r.cookie,undefined);assert.equal((await f.state()).users.length,0);
});

test('Owner-only project completion/termination archives records, stops calls and rejects collaboration writes until reopened',async t=>{
 const f=await fixture(t),owner=await f.make('Owner'),member=await f.make('Member'),applicant=await f.make('Applicant');
 const s=(await f.req('/spaces','POST',{name:'Lifecycle Project'},owner.cookie)).data.space;
 assert.equal(s.status,'active');const base='/spaces/'+s.id;
 const join=async u=>f.req('/spaces/join','POST',{code:s.inviteCode},u.cookie);
 const request=await join(member);assert.equal((await f.req('/join-requests/'+request.data.request.id,'PATCH',{action:'accept'},owner.cookie)).status,200);
 const pending=await join(applicant);assert.equal(pending.status,202);
 const task=(await f.req(base+'/tasks','POST',{title:'Retained task',status:'doing',assigneeId:member.data.user.id,dueDate:'2027-01-01'},owner.cookie)).data.task;
 assert.equal((await f.req(base+'/messages','POST',{body:'Retained discussion'},member.cookie)).status,201);
 const form=new FormData();form.append('file',new Blob(['original content']),'retained.txt');
 const uploaded=await fetch(f.base+'/api'+base+'/files',{method:'POST',headers:{Cookie:owner.cookie},body:form});assert.equal(uploaded.status,201);const file=(await uploaded.json()).file;
 assert.equal((await f.req(base+'/security/backups','POST',{},owner.cookie)).status,201);
 const connect=async u=>{const sock=io(f.base,{transports:['websocket'],extraHeaders:{Cookie:u.cookie},reconnection:false});t.after(()=>sock.disconnect());await new Promise((r,j)=>{sock.once('connect',r);sock.once('connect_error',j)});return sock};
 const a=await connect(owner),b=await connect(member);
 const ack=(sock,event,payload)=>new Promise(r=>sock.emit(event,payload,r));
 assert.equal((await ack(a,'workspace:join',s.id)).ok,true);assert.equal((await ack(b,'workspace:join',s.id)).ok,true);
 const call=await ack(a,'roomcall:open',{spaceId:s.id,mode:'video',group:true});assert.equal(call.ok,true);assert.equal((await ack(b,'roomcall:accept',{id:call.call.id})).ok,true);
 assert.equal((await f.req(base+'/status','PATCH',{status:'completed'},member.cookie)).status,403);
 assert.equal((await f.req(base+'/status','PATCH',{status:'bogus'},owner.cookie)).status,400);
 const ended=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Call not ended')),5000);a.once('roomcall:closed',p=>{clearTimeout(timer);resolve(p)})});
 const completed=await f.req(base+'/status','PATCH',{status:'completed',reason:'Project delivered'},owner.cookie);
 assert.equal(completed.status,200);assert.equal(completed.data.space.status,'completed');assert.equal(completed.data.space.inviteCode,undefined);assert.ok(completed.data.space.closedAt);assert.equal((await ended).reason,'Project Closed');
 assert.equal((await ack(a,'roomcall:open',{spaceId:s.id,mode:'audio',group:true})).ok,false);
 assert.equal((await f.req('/spaces/join','POST',{code:s.inviteCode},applicant.cookie)).status,404);
 assert.equal((await f.req('/join-requests/'+pending.data.request.id,'PATCH',{action:'accept'},owner.cookie)).status,409);
 assert.equal((await f.req('/account','GET',null,applicant.cookie)).data.outgoing[0].status,'closed');
 const account=(await f.req('/account','GET',null,member.cookie)).data;assert.equal(account.projects[0].status,'completed');assert.equal(account.tasks[0].spaceStatus,'completed');
 const archive=(await f.req(base,'GET',null,member.cookie)).data;assert.equal(archive.space.status,'completed');assert.equal(archive.tasks[0].title,'Retained task');assert.equal(archive.messages[0].body,'Retained discussion');assert.equal(archive.files[0].id,file.id);assert.equal(archive.members.filter(x=>x.present).length,0);
 assert.equal((await f.req(base+'/messages','POST',{body:'Blocked'},member.cookie)).status,409);
 assert.equal((await f.req(base+'/tasks','POST',{title:'Blocked'},owner.cookie)).status,409);
 assert.equal((await f.req(base+'/tasks/'+task.id,'PATCH',{status:'done'},member.cookie)).status,409);
 assert.equal((await f.req(base+'/tasks/'+task.id,'DELETE',undefined,owner.cookie)).status,409);
 assert.equal((await f.req(base,'PATCH',{name:'Blocked'},owner.cookie)).status,409);
 const blocked=new FormData();blocked.append('file',new Blob(['new content']),'new.txt');
 assert.equal((await fetch(f.base+'/api'+base+'/files',{method:'POST',headers:{Cookie:member.cookie},body:blocked})).status,409);
 const blockedVersion=new FormData();blockedVersion.append('file',new Blob(['new content']),'new.txt');
 assert.equal((await fetch(f.base+'/api'+base+'/files/'+file.id+'/versions',{method:'POST',headers:{Cookie:owner.cookie},body:blockedVersion})).status,409);
 assert.equal((await f.req(base+'/files/'+file.id,'DELETE',undefined,owner.cookie)).status,409);
 assert.equal((await f.req(base+'/files/'+file.id+'/versions/'+file.currentVersionId+'/restore','POST',{},owner.cookie)).status,409);
 assert.equal((await f.req(base+'/security/backups','POST',{},owner.cookie)).status,409);
 const report=(await f.req(base+'/security','GET',null,owner.cookie)).data;
 assert.equal((await f.req(base+'/security/backups/'+report.backups[0].id,'DELETE',undefined,owner.cookie)).status,409);
 assert.equal((await f.req(base+'/security/backups/'+report.backups[0].id+'/items/'+report.backups[0].items[0].id+'/restore','POST',{},owner.cookie)).status,409);
 assert.equal((await f.req(base+'/security/scan','POST',{},owner.cookie)).status,200);
 assert.equal((await f.req(base+'/files/'+file.id+'/verify','POST',{},member.cookie)).status,200);
 const download=await fetch(f.base+'/api'+base+'/files/'+file.id,{headers:{Cookie:member.cookie}});assert.equal(download.status,200);assert.equal(await download.text(),'original content');
 assert.equal((await f.req(base+'/status','PATCH',{status:'active'},member.cookie)).status,403);
 const reopen=await f.req(base+'/status','PATCH',{status:'active'},owner.cookie);assert.equal(reopen.status,200);assert.notEqual(reopen.data.space.inviteCode,s.inviteCode);
 assert.equal((await f.req(base+'/tasks/'+task.id,'PATCH',{status:'done'},member.cookie)).status,200);
 assert.equal((await f.req(base+'/status','PATCH',{status:'terminated',reason:'Test termination'},owner.cookie)).data.space.status,'terminated');
 const persisted=(await f.state()).spaces.find(x=>x.id===s.id);assert.equal(persisted.status,'terminated');assert.equal(persisted.inviteCode,null);
 const audit=(await f.req(base+'/security','GET',null,owner.cookie)).data.audit;assert.ok(audit.some(e=>e.action==='WORKSPACE_COMPLETED'));assert.ok(audit.some(e=>e.action==='WORKSPACE_TERMINATED'));assert.ok(audit.some(e=>e.action==='WORKSPACE_REOPEN'));assert.ok(audit.some(e=>e.action==='ARCHIVE_WRITE_DENIED'));
 a.disconnect();b.disconnect();
});

test('Removing a member is owner-only, revokes HTTP and socket access, preserves completed work and unassigns unfinished tasks',async t=>{
 const f=await fixture(t),owner=await f.make('Owner'),member=await f.make('Member'),other=await f.make('Other');
 const s=(await f.req('/spaces','POST',{name:'Removal Project'},owner.cookie)).data.space,base='/spaces/'+s.id,uid=member.data.user.id;
 for(const u of [member,other]){const r=await f.req('/spaces/join','POST',{code:s.inviteCode},u.cookie);await f.req('/join-requests/'+r.data.request.id,'PATCH',{action:'accept'},owner.cookie);}
 const todo=(await f.req(base+'/tasks','POST',{title:'Unfinished',assigneeId:uid},owner.cookie)).data.task,done=(await f.req(base+'/tasks','POST',{title:'Finished',assigneeId:uid,status:'done'},owner.cookie)).data.task;
 assert.equal((await f.req(base+'/members/'+uid,'DELETE',undefined,other.cookie)).status,403);
 assert.equal((await f.req(base+'/members/'+owner.data.user.id,'DELETE',undefined,owner.cookie)).status,400);
 const sock=io(f.base,{transports:['websocket'],extraHeaders:{Cookie:member.cookie},reconnection:false});t.after(()=>sock.disconnect());await new Promise((r,j)=>{sock.once('connect',r);sock.once('connect_error',j)});
 const join=()=>new Promise(r=>sock.emit('workspace:join',s.id,r));assert.equal((await join()).ok,true);
 const revoked=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No revocation')),5000);sock.once('workspace:revoked',p=>{clearTimeout(timer);resolve(p)})});
 const removed=await f.req(base+'/members/'+uid,'DELETE',undefined,owner.cookie);assert.equal(removed.status,200);assert.equal(removed.data.unassignedTasks,1);assert.equal((await revoked).spaceId,s.id);
 assert.equal((await join()).ok,false);assert.equal((await f.req(base,'GET',null,member.cookie)).status,404);assert.equal((await f.req('/account','GET',null,member.cookie)).data.projects.length,0);
 const space=(await f.req(base,'GET',null,owner.cookie)).data;assert.equal(space.members.length,2);assert.notEqual(space.space.inviteCode,s.inviteCode);assert.equal(space.tasks.find(t=>t.id===todo.id).assigneeId,'');assert.equal(space.tasks.find(t=>t.id===done.id).assigneeId,uid);assert.equal((await f.req('/spaces/join','POST',{code:s.inviteCode},member.cookie)).status,404);
 // Archiving does not prevent the owner from restricting access to retained records.
 assert.equal((await f.req(base+'/status','PATCH',{status:'completed'},owner.cookie)).status,200);
 assert.equal((await f.req(base+'/members/'+other.data.user.id,'DELETE',undefined,owner.cookie)).status,200);
 assert.equal((await f.req(base,'GET',null,other.cookie)).status,404);
 sock.disconnect();
});
