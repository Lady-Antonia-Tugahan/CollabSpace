import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.js';
import { mountGoogleAuth } from './google-auth.js';
import {createRoomCalls,MAX_CALL_PARTICIPANTS} from './room-calls.js';
import { openSecurity, mountSecurity } from './security.js';
import multer from 'multer';
import {openAccountAuth} from './account-auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 3000);
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const onRender = process.env.RENDER === 'true';
const appUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:' + port).replace(/\/$/, '');
const origin = new URL(appUrl);
if(origin.origin!==appUrl || !['http:','https:'].includes(origin.protocol)) throw Error('APP_URL must be an HTTP(S) origin without a path, query or fragment.');
const secure = origin.protocol==='https:';
if(onRender && !secure) throw Error('Render requires an HTTPS APP_URL (or RENDER_EXTERNAL_URL).');
const demo = !secure && !onRender && process.env.DEMO_MODE === 'true';
const clientId=process.env.GOOGLE_CLIENT_ID?.trim(), clientSecret=process.env.GOOGLE_CLIENT_SECRET?.trim();
if(!!clientId!==!!clientSecret) throw Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither.');
const oauth=!!(clientId&&clientSecret);
if(oauth && !secure && !['localhost','127.0.0.1','[::1]'].includes(origin.hostname)) throw Error('Google sign-in requires HTTPS outside localhost.');
const store = await openStore(dataDir);
const db = store.state;
const sec = await openSecurity(db,dataDir);
const account = await openAccountAuth({db,dataDir,appUrl,onRender});
for(const u of db.users)if(u.googleSub&&!u.emailVerifiedAt)u.emailVerifiedAt=u.createdAt||new Date().toISOString();
const now = () => new Date().toISOString();
const id = () => randomUUID();
const token = () => randomBytes(32).toString('hex');
const hash = s => createHash('sha256').update(s).digest('hex');
const passwordHash = (p, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(p, salt, 64).toString('hex');
const verifyPassword = (p, h) => { if (!h) return false; const [salt, digest] = h.split(':'); return timingSafeEqual(Buffer.from(digest,'hex'), Buffer.from(passwordHash(p,salt).split(':')[1],'hex')); };
const code = () => randomBytes(6).toString('hex').toUpperCase();
const publicUser = u => ({ id:u.id, name:u.name, email:u.email, initials:u.name.split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join(''), color:u.color });
const selfUser = u => ({...publicUser(u),emailVerified:!!u.emailVerifiedAt,mfaEnabled:!!u.mfa,authMethod:u.googleSub?'google':'password'});
const colors = ['#6c5ce7','#0f8b8d','#d97945','#bf5e91','#3b82c4','#7b8e38'];
const makeUser = (name,email,password, googleSub=null) => ({ id:id(),name,email,password:password?passwordHash(password):null,googleSub,color:colors[db.users.length%colors.length],createdAt:now() });
const spaceBy = sid => db.spaces.find(s=>s.id===sid);
const hasMember = (s,uid) => s?.members.some(m=>m.userId===uid);
const memberUser = uid => db.users.find(u=>u.id===uid);
const cookies = h => Object.fromEntries((h||'').split(';').filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i).trim(),x.slice(i+1).trim()]}));
const sessionFrom = h => {const raw=cookies(h).cs_session;return raw&&db.sessions.find(s=>s.token===hash(raw)&&s.expires>Date.now());};
const userFrom = h => {const s=sessionFrom(h),u=s&&memberUser(s.userId);return u&&!u.email.endsWith('@collabspace.demo')&&u.emailVerifiedAt&&(!u.password||u.mfa)&&(!u.mfa||s.mfaVerified)?u:null};
const cookieOptions = {httpOnly:true,sameSite:'lax',secure,path:'/'};
const sendSession = async (res,u,mfaVerified=false) => {const raw=token();db.sessions=db.sessions.filter(s=>s.expires>Date.now());db.sessions.push({token:hash(raw),userId:u.id,createdAt:Date.now(),mfaVerified,expires:Date.now()+7*86400000});await store.save();res.cookie('cs_session',raw,{...cookieOptions,maxAge:7*86400000});};
const fail = (res,status,message) => res.status(status).json({error:message});
const text = (v,max) => typeof v==='string'?v.trim().slice(0,max):'';
const taskStatus = ['todo','doing','done'];
const emailValid = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const isActive = s => !!s && (s.status||'active')==='active';
const spaceSummary = (s,uid) => ({id:s.id,name:s.name,description:s.description,...(s.ownerId===uid&&isActive(s)?{inviteCode:s.inviteCode}:{}),ownerId:s.ownerId,createdAt:s.createdAt,memberCount:s.members.length,status:s.status||'active',closedAt:s.closedAt||null,closureReason:s.closureReason||''});

await store.save();
const app=express(), server=createServer(app);
app.disable('x-powered-by');
if (secure) app.set('trust proxy',1);
function permittedOrigin(origin,host) {
  if (!origin) return true;
  try { const o=new URL(origin);return origin===appUrl || (!secure&&(o.host===host || (['localhost','127.0.0.1'].includes(o.hostname)&&o.port==='5173'))); } catch {return false}
}
const io=new Server(server,{maxHttpBufferSize:128*1024,allowRequest:(req,cb)=>cb(null,permittedOrigin(req.headers.origin,req.headers.host))});
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
  res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');
  if(secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
  if (!['GET','HEAD','OPTIONS'].includes(req.method)&&!permittedOrigin(req.headers.origin,req.headers.host))return fail(res,403,'Origin not allowed.');
  next();
});
app.use(express.json({limit:'128kb'}));
app.use('/api',(req,res,next)=>{res.setHeader('Cache-Control','no-store');next()});
const validSocket = socket => db.sessions.some(x=>x.token===socket.data.sessionToken&&x.expires>Date.now());
const roomCalls=createRoomCalls({io,spaceBy,hasMember,validSocket,memberUser,isActive});
const online = uid => (io.sockets.adapter.rooms.get('user:'+uid)?.size||0)>0;
const notifyAccount = uid => io.to('user:'+uid).emit('account:changed',{});
const notify = sid => {io.to('space:'+sid).emit('space:changed',{spaceId:sid});for(const m of spaceBy(sid)?.members||[])notifyAccount(m.userId);};
const presence = uid => db.spaces.filter(s=>hasMember(s,uid)).forEach(s=>notify(s.id));
const auth = (req,res,next)=>{req.user=userFrom(req.headers.cookie);if(!req.user)return fail(res,401,'Please sign in.');next()};
const member = async(req,res,next)=>{const s=spaceBy(req.params.sid);if(!hasMember(s,req.user.id)){if(s){sec.log(s.id,{id:req.user.id,name:'Non-member'},'ACCESS_DENIED','denied','Non-member workspace request blocked.');await store.save();notify(s.id);}return fail(res,404,'Workspace not found.');}req.space=s;next()};
const owner = async(req,res,next)=>{if(req.space.ownerId===req.user.id)return next();sec.log(req.space.id,req.user,'ACCESS_DENIED','denied','Workspace-owner permission required.');await store.save();notify(req.space.id);return fail(res,403,'Only the workspace owner can do this.');};
const activeOnly=async(req,res,next)=>{if(isActive(req.space))return next();sec.log(req.space.id,req.user,'ARCHIVE_WRITE_DENIED','denied','Workspace is closed; changes are disabled.');await store.save();notify(req.space.id);return fail(res,409,'This project is closed and read-only.');};
const logUser=(u,action,result,detail)=>{if(u)for(const s of db.spaces.filter(s=>hasMember(s,u.id)))sec.log(s.id,u,action,result,detail);};

const attempts=new Map();
function rate(req,res,next){const key=req.ip,time=Date.now();const old=attempts.get(key);const a=old&&old.until>time?old:{count:0,until:time+600000};a.count++;attempts.set(key,a);if(a.count>50)return fail(res,429,'Too many sign-in attempts. Try again in 10 minutes.');next();}
setInterval(()=>{for(const [k,v]of attempts)if(v.until<Date.now())attempts.delete(k)},600000).unref();

app.get('/api/health',(req,res)=>res.json({ok:true,storage:store.kind,oauth,demo,security:'integrity-v1'}));
const stun=[{urls:'stun:stun.l.google.com:19302'}];
app.get('/api/config',(req,res)=>res.json({demo,oauth,storage:store.kind,iceServers:stun,maxCallParticipants:MAX_CALL_PARTICIPANTS,emailReady:account.emailReady}));
app.get('/api/ice',auth,(req,res)=>res.json({iceServers:[...stun,...(process.env.TURN_URL?[{urls:process.env.TURN_URL,username:process.env.TURN_USERNAME||'',credential:process.env.TURN_CREDENTIAL||''}]:[])]}));
app.get('/api/me',auth,(req,res)=>res.json({user:selfUser(req.user)}));
const finishLogin=async(req,res,u,method,mfa=false)=>{account.clear(req,res,cookieOptions);logUser(u,'LOGIN_SUCCESS','allowed','Member signed in using '+method+'.');await sendSession(res,u,mfa);};
function flow(req,res,stage){const pending=account.current(req);if(!pending||pending.f.stage!==stage){fail(res,400,'This verification has expired. Please sign in again.');return null;}return pending.f;}
function trial(req,res,f){if(f.tries>=5){account.clear(req,res,cookieOptions);fail(res,429,'Too many incorrect codes. Please sign in again.');return false;}f.tries++;return true;}
const authError=(res,e)=>fail(res,e.status===429?429:503,e.status?e.message:'Verification is temporarily unavailable.');
app.get('/api/auth/pending',(req,res)=>{const p=account.current(req);res.json(p?account.view(p.f):{stage:null});});
app.post('/api/auth/cancel',(req,res)=>{account.clear(req,res,cookieOptions);res.json({ok:true});});
app.post('/api/register',rate,async(req,res)=>{
  const name=text(req.body.name,60),email=text(req.body.email,254).toLowerCase(),password=req.body.password;
  if(name.length<2||!emailValid(email)||email.endsWith('@collabspace.demo')||typeof password!=='string'||password.length<8||password.length>128)return fail(res,400,'Enter a name, valid email, and password of 8–128 characters.');
  if(db.users.some(u=>u.email===email))return fail(res,409,'An account with that email already exists.');
  const f={stage:'verify-email',name,email,password:passwordHash(password)};
  try{await account.issue(f);account.begin(req,res,cookieOptions,f);res.status(202).json(account.view(f));}catch(e){authError(res,e);}
});
app.post('/api/login',rate,async(req,res)=>{
  const email=text(req.body.email,254).toLowerCase(),p=req.body.password;
  const u=db.users.find(x=>x.email===email);
  if(!u||typeof p!=='string'||p.length>128||!verifyPassword(p,u.password)||u.email.endsWith('@collabspace.demo')){if(u){for(const s of db.spaces.filter(s=>hasMember(s,u.id)))sec.log(s.id,{name:'Unauthenticated'},'LOGIN_FAILED','denied','Invalid sign-in attempt targeting a member account.',u.name);await store.save();}return fail(res,401,'Invalid email or password.');}
  try{
    if(!u.emailVerifiedAt){const f={stage:'verify-email',email,userId:u.id};await account.issue(f);account.begin(req,res,cookieOptions,f);return res.status(202).json(account.view(f));}
    const f=u.mfa?{stage:'mfa-login',email,userId:u.id}:account.setup(u.id,email);
    account.begin(req,res,cookieOptions,f);res.status(202).json(account.view(f));
  }catch(e){authError(res,e);}
});
app.post('/api/auth/resend',rate,async(req,res)=>{const f=flow(req,res,'verify-email');if(!f)return;try{await account.issue(f);res.cookie('cs_auth_flow',cookies(req.headers.cookie).cs_auth_flow,{...cookieOptions,maxAge:600000});res.json(account.view(f));}catch(e){authError(res,e);}});
app.post('/api/auth/verify-email',rate,async(req,res)=>{
  const f=flow(req,res,'verify-email');if(!f||!trial(req,res,f))return;
  if(!account.verifyEmail(f,text(req.body.code,32)))return fail(res,400,'Incorrect verification code.');
  let u=f.userId&&memberUser(f.userId);
  if(!u){if(db.users.some(x=>x.email===f.email)){account.clear(req,res,cookieOptions);return fail(res,409,'Account already exists. Sign in instead.');}u=makeUser(f.name,f.email,null);u.password=f.password;db.users.push(u);}
  u.emailVerifiedAt=now();await store.save();
  const next=u.mfa?{stage:'mfa-login',email:u.email,userId:u.id}:account.setup(u.id,u.email);
  account.begin(req,res,cookieOptions,next);res.json(account.view(next));
});
app.post('/api/auth/mfa/start',auth,rate,(req,res)=>{
  if(req.user.mfa)return fail(res,409,'Multi-factor authentication is already enabled.');
  const s=sessionFrom(req.headers.cookie);if(!s.createdAt||Date.now()-s.createdAt>600000)return fail(res,403,'Sign out and sign in again before enabling MFA.');
  const f=account.setup(req.user.id,req.user.email);account.begin(req,res,cookieOptions,f);res.json(account.view(f));
});
app.post('/api/auth/mfa/confirm',rate,async(req,res)=>{
  const f=flow(req,res,'setup-mfa');if(!f||!trial(req,res,f))return;const u=memberUser(f.userId);
  if(!u||u.mfa||!u.emailVerifiedAt){account.clear(req,res,cookieOptions);return fail(res,409,'Sign in again to continue.');}
  const result=account.enroll(f,text(req.body.code,32));if(!result)return fail(res,400,'Incorrect authenticator code.');
  u.mfa=result.mfa;db.sessions=db.sessions.filter(s=>s.userId!==u.id);
  for(const socket of io.sockets.sockets.values())if(socket.data.uid===u.id)socket.disconnect(true);
  logUser(u,'MFA_ENABLED','allowed','Authenticator multi-factor authentication enabled.');
  await finishLogin(req,res,u,'authenticator enrollment',true);
  res.json({user:selfUser(u),recoveryCodes:result.recoveryCodes});
});
app.post('/api/auth/mfa/verify',rate,async(req,res)=>{
  const f=flow(req,res,'mfa-login');if(!f||!trial(req,res,f))return;const u=memberUser(f.userId);
  if(!u?.mfa||!account.verifyMfa(u,text(req.body.code,80)))return fail(res,400,'Incorrect or already used authenticator or recovery code.');
  await finishLogin(req,res,u,'multi-factor authentication',true);res.json({user:selfUser(u)});
});
app.post('/api/logout',async(req,res)=>{
  const s=sessionFrom(req.headers.cookie);
  if(s){logUser(memberUser(s.userId),'LOGOUT','info','Member signed out.');db.sessions=db.sessions.filter(x=>x.token!==s.token);await store.save();for(const socket of io.sockets.sockets.values())if(socket.data.sessionToken===s.token)socket.disconnect(true);}
  account.clear(req,res,cookieOptions);res.clearCookie('cs_session',cookieOptions);res.json({ok:true});
});

const googleAuth=mountGoogleAuth({app,oauth,appUrl,clientId,clientSecret,cookieOptions,cookies,rate,
  onProfile:async(p,req,res)=>{
    // Match only Google's stable subject, never an email-only match.
    // A pre-existing password account must not be silently taken over.
    let u=db.users.find(x=>x.googleSub===p.sub);
    const conflict=()=>Object.assign(Error('Account conflict.'),{code:'EMAIL_CONFLICT'});
    if(p.email.endsWith('@collabspace.demo') || db.users.some(x=>x.email===p.email&&x.id!==u?.id))throw conflict();
    if(!u){u=makeUser(p.name,p.email,null,p.sub);db.users.push(u);}
    else {u.name=p.name;u.email=p.email;}
    u.emailVerifiedAt ||= now();await store.save();
    if(u.mfa){account.begin(req,res,cookieOptions,{stage:'mfa-login',email:u.email,userId:u.id});return;}
    await finishLogin(req,res,u,'Google');
  }
});

app.get('/api/spaces',auth,(req,res)=>res.json({spaces:db.spaces.filter(s=>hasMember(s,req.user.id)).map(s=>spaceSummary(s,req.user.id))}));
app.post('/api/spaces',auth,async(req,res)=>{
  const name=text(req.body.name,60),description=text(req.body.description,250);
  if(!name)return fail(res,400,'Workspace name is required.');
  const s={id:id(),name,description,status:'active',inviteCode:code(),ownerId:req.user.id,members:[{userId:req.user.id,role:'Owner'}],createdAt:now()};
  db.spaces.push(s);sec.log(s.id,req.user,'WORKSPACE_CREATE','allowed','Workspace created.');await store.save();notifyAccount(req.user.id);res.status(201).json({space:spaceSummary(s,req.user.id)});
});
const requestSummary=(r)=>({id:r.id,spaceId:r.spaceId,spaceName:spaceBy(r.spaceId)?.name||'Workspace',applicant:publicUser(memberUser(r.userId)),status:r.status,createdAt:r.createdAt,resolvedAt:r.resolvedAt});
app.get('/api/account',auth,(req,res)=>{
  const uid=req.user.id,spaces=db.spaces.filter(s=>hasMember(s,uid)),ids=new Set(spaces.map(s=>s.id));
  const projects=spaces.map(s=>{const tasks=db.tasks.filter(t=>t.spaceId===s.id);return {...spaceSummary(s,uid),taskCount:tasks.length,doneCount:tasks.filter(t=>t.status==='done').length,role:s.ownerId===uid?'Owner':'Member'};});
  const tasks=db.tasks.filter(t=>ids.has(t.spaceId)&&t.assigneeId===uid).map(t=>({...t,spaceName:spaceBy(t.spaceId).name,spaceStatus:spaceBy(t.spaceId).status||'active'}));
  const incoming=db.joinRequests.filter(r=>r.status==='pending'&&ids.has(r.spaceId)&&isActive(spaceBy(r.spaceId))&&r.userId!==uid).map(requestSummary);
  const sent=db.joinRequests.filter(r=>r.userId===uid);
  const outgoing=[...sent.filter(r=>r.status==='pending').reverse(),...sent.filter(r=>r.status!=='pending').slice(-50).reverse()].map(requestSummary);
  res.json({projects,tasks,incoming,outgoing});
});
app.post('/api/spaces/join',auth,rate,async(req,res)=>{
  const s=db.spaces.find(x=>isActive(x)&&x.inviteCode===text(req.body.code,20).toUpperCase());
  if(!s)return fail(res,404,'Invitation code not found.');
  if(hasMember(s,req.user.id))return res.json({space:spaceSummary(s,req.user.id),status:'member'});
  let r=db.joinRequests.find(x=>x.spaceId===s.id&&x.userId===req.user.id&&x.status==='pending');
  if(!r){r={id:id(),spaceId:s.id,userId:req.user.id,status:'pending',createdAt:now()};db.joinRequests.push(r);sec.log(s.id,req.user,'JOIN_REQUEST','info','Workspace membership requested.');await store.save();notify(s.id);notifyAccount(req.user.id);}
  res.status(202).json({request:requestSummary(r),status:'pending'});
});
app.patch('/api/join-requests/:rid',auth,async(req,res)=>{
  const r=db.joinRequests.find(x=>x.id===req.params.rid),s=r&&spaceBy(r.spaceId),uid=req.user.id,action=req.body.action;
  if(!r||!s||!(action==='cancel'?r.userId===uid:hasMember(s,uid)&&r.userId!==uid))return fail(res,404,'Request not found.');
  if(!['accept','decline','cancel'].includes(action))return fail(res,400,'Invalid request action.');
  if(r.status!=='pending')return fail(res,409,'This request has already been resolved.');
  if(!isActive(s))return fail(res,409,'This project is closed.');
  r.status={accept:'accepted',decline:'declined',cancel:'cancelled'}[action];r.resolvedAt=now();r.resolvedBy=uid;
  if(action==='accept'&&!hasMember(s,r.userId))s.members.push({userId:r.userId,role:'Member'});
  sec.log(s.id,req.user,'JOIN_REQUEST_'+action.toUpperCase(),'allowed','Membership request '+r.status+'.',memberUser(r.userId)?.name);
  await store.save();notify(s.id);notifyAccount(r.userId);res.json({request:requestSummary(r)});
});
app.get('/api/spaces/:sid',auth,member,(req,res)=>{
  const s=req.space,presentUsers=new Set(roomCalls.present(s.id));
  res.json({space:spaceSummary(s,req.user.id),members:s.members.map(m=>({...publicUser(memberUser(m.userId)),role:m.role,online:online(m.userId),present:presentUsers.has(m.userId)})),
    messages:db.messages.filter(x=>x.spaceId===s.id).slice(-250),tasks:db.tasks.filter(x=>x.spaceId===s.id),files:sec.activeFiles(s.id)});
});
app.patch('/api/spaces/:sid',auth,member,owner,activeOnly,async(req,res)=>{
  if(req.body.name!==undefined){const n=text(req.body.name,60);if(!n)return fail(res,400,'Name is required.');req.space.name=n;}
  if(req.body.description!==undefined)req.space.description=text(req.body.description,250);
  if(req.body.rotateCode)req.space.inviteCode=code();
  sec.log(req.space.id,req.user,'WORKSPACE_SETTINGS','allowed',req.body.rotateCode?'Invitation code rotated.':'Workspace details updated.');await store.save();notify(req.space.id);res.json({space:spaceSummary(req.space,req.user.id)});
});
// Project closure is a non-destructive lifecycle transition. Serialize it with file operations.
app.patch('/api/spaces/:sid/status',auth,member,owner,async(req,res)=>sec.locked(req.space.id,async()=>{
  const s=req.space,previous=s.status||'active',next=req.body.status;
  if(!['active','completed','terminated'].includes(next)||previous===next||(previous!=='active'&&next!=='active'))return fail(res,400,'Invalid project status transition.');
  s.status=next;s.closedAt=next==='active'?null:now();s.closureReason=next==='active'?'':text(req.body.reason,250);
  s.inviteCode=next==='active'?code():null;
  if(next==='active')for(const t of db.tasks.filter(t=>t.spaceId===s.id&&t.status!=='done'&&t.assigneeId&&!hasMember(s,t.assigneeId)))t.assigneeId='';
  const cancelled=[];
  if(next!=='active'){
    for(const r of db.joinRequests.filter(r=>r.spaceId===s.id&&r.status==='pending')){r.status='closed';r.resolvedAt=now();r.resolvedBy=req.user.id;cancelled.push(r.userId);}
    roomCalls.endSpace(s.id);
  }
  sec.log(s.id,req.user,next==='active'?'WORKSPACE_REOPEN':'WORKSPACE_'+next.toUpperCase(),'allowed',next==='active'?'Project reopened. A new invite code was generated.':'Project closed as '+next+'. Pending requests closed; records retained.'+(s.closureReason?' Reason: '+s.closureReason:''),s.name);
  await store.save();notify(s.id);for(const uid of cancelled)notifyAccount(uid);
  res.json({space:spaceSummary(s,req.user.id)});
}));
app.post('/api/spaces/:sid/messages',auth,member,activeOnly,async(req,res)=>{
  const body=text(req.body.body,3000);if(!body)return fail(res,400,'Message cannot be empty.');
  const m={id:id(),spaceId:req.space.id,userId:req.user.id,body,createdAt:now()};
  db.messages.push(m);await store.save();notify(req.space.id);res.status(201).json({message:m});
});
function taskFields(body,s,current={}) {
  const title=body.title===undefined?current.title:text(body.title,100);
  const description=body.description===undefined?(current.description||''):text(body.description,500);
  const status=body.status===undefined?(current.status||'todo'):body.status;
  const assigneeId=body.assigneeId===undefined?(current.assigneeId||''):body.assigneeId;
  const dueDate=body.dueDate===undefined?(current.dueDate||''):body.dueDate;
  if(!title||!taskStatus.includes(status)||(assigneeId&&!hasMember(s,assigneeId)&&assigneeId!==current.assigneeId)||typeof dueDate!=='string'||(dueDate&&!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)))return null;
  return {title,description,status,assigneeId,dueDate};
}
app.post('/api/spaces/:sid/tasks',auth,member,activeOnly,async(req,res)=>{
  const fields=taskFields(req.body,req.space);if(!fields)return fail(res,400,'Check the task details.');
  const task={id:id(),spaceId:req.space.id,createdBy:req.user.id,createdAt:now(),...fields};db.tasks.push(task);sec.log(req.space.id,req.user,'TASK_CREATE','allowed','Task created.',task.id);await store.save();notify(req.space.id);res.status(201).json({task});
});
app.patch('/api/spaces/:sid/tasks/:tid',auth,member,activeOnly,async(req,res)=>{
  const task=db.tasks.find(t=>t.id===req.params.tid&&t.spaceId===req.space.id);if(!task)return fail(res,404,'Task not found.');
  const fields=taskFields(req.body,req.space,task);if(!fields)return fail(res,400,'Check the task details.');
  Object.assign(task,fields);sec.log(req.space.id,req.user,'TASK_UPDATE','allowed','Task updated.',task.id);await store.save();notify(req.space.id);res.json({task});
});
app.delete('/api/spaces/:sid/tasks/:tid',auth,member,activeOnly,async(req,res)=>{
  const t=db.tasks.find(t=>t.id===req.params.tid&&t.spaceId===req.space.id);if(!t)return fail(res,404,'Task not found.');
  if(t.createdBy!==req.user.id&&req.space.ownerId!==req.user.id){sec.log(req.space.id,req.user,'TASK_DELETE','denied','Only the task creator or owner may delete.',t.id);await store.save();notify(req.space.id);return fail(res,403,'Only the task creator or owner can delete it.');}
  db.tasks=db.tasks.filter(x=>x.id!==t.id);sec.log(req.space.id,req.user,'TASK_DELETE','allowed','Task deleted.',t.id);await store.save();notify(req.space.id);res.json({ok:true});
});
// Scope access to owners and active members. Removing a member also rotates the invite code.
app.delete('/api/spaces/:sid/members/:uid',auth,member,owner,async(req,res)=>sec.locked(req.space.id,async()=>{
  const s=req.space,target=req.params.uid;
  if(target===s.ownerId)return fail(res,400,'The workspace owner cannot be removed.');
  if(!hasMember(s,target))return fail(res,404,'Member not found.');
  s.members=s.members.filter(m=>m.userId!==target);if(isActive(s))s.inviteCode=code();roomCalls.revoke(s.id,target);
  let reassigned=0;
  if(isActive(s))for(const t of db.tasks.filter(t=>t.spaceId===s.id&&t.assigneeId===target&&t.status!=='done')){t.assigneeId='';reassigned++;}
  for(const socket of io.sockets.sockets.values())if(socket.data.uid===target){socket.leave('space:'+s.id);socket.emit('workspace:revoked',{spaceId:s.id})}
  io.to('space:'+s.id).emit('workspace:member-removed',{spaceId:s.id,userId:target});
  sec.log(s.id,req.user,'MEMBER_REMOVE','allowed','Member access revoked'+(isActive(s)?'; invitation code rotated. '+reassigned+' unfinished task(s) unassigned.':'; closed project records retained.'),memberUser(target)?.name||'Member');
  await store.save();notify(s.id);notifyAccount(target);res.json({ok:true,unassignedTasks:reassigned});
}));
mountSecurity({app,db,store,sec,auth,member,owner,notify,fail,demo,appUrl,isActive,hasMember});
io.use((socket,next)=>{const s=sessionFrom(socket.handshake.headers.cookie),u=userFrom(socket.handshake.headers.cookie);if(!u)return next(Error('Unauthorized'));socket.data.uid=u.id;socket.data.sessionToken=s.token;next()});
io.on('connection',socket=>{
  const uid=socket.data.uid;socket.join('user:'+uid);presence(uid);
  const liveSession=()=>validSocket(socket);
  roomCalls.register(socket);
  socket.on('workspace:join',(sid,ack)=>{
    if(typeof ack!=='function')ack=()=>{};
    if(!liveSession()){socket.disconnect(true);return ack({ok:false});}
    if(typeof sid!=='string'||!hasMember(spaceBy(sid),uid))return ack({ok:false});
    for(const r of [...socket.rooms])if(r.startsWith('space:')&&r!=='space:'+sid){roomCalls.removeSocket(socket,r.slice(6));socket.leave(r);notify(r.slice(6));}
    socket.join('space:'+sid);ack({ok:true});notify(sid);
  });
  socket.on('workspace:leave',()=>{for(const r of [...socket.rooms])if(r.startsWith('space:')){roomCalls.removeSocket(socket,r.slice(6));socket.leave(r);notify(r.slice(6));}});
  socket.on('disconnect',()=>{roomCalls.removeSocket(socket);presence(uid);});
});
app.use('/api',(req,res)=>fail(res,404,'API endpoint not found.'));
app.use(express.static(path.join(root,'dist')));
app.get(/.*/,(req,res)=>res.sendFile(path.join(root,'dist','index.html')));
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof multer.MulterError)return fail(res,400,err.code==='LIMIT_FILE_SIZE'?'Maximum file size is 5 MB.':'Invalid file upload.');if(err.status===400)return fail(res,400,'Invalid request.');console.error(err.message);fail(res,500,'Something went wrong on the server.');});
server.listen(port,'0.0.0.0',()=>console.log('CollabSpace Secure listening on http://localhost:'+port+' | '+store.kind+' | demo '+(demo?'enabled':'disabled')));
const shutdown=async()=>{account.close();googleAuth.close();roomCalls.close();io.close();server.close();await store.close();process.exit(0)};
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
