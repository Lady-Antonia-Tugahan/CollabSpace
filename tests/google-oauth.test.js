import {registerAccount,testMailEnv} from './test-account.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';

async function server(t,{render=false,configured=true,dir}={}){
  const dataDir=dir||await mkdtemp(path.join(tmpdir(),'collabspace-oauth-'));
  if(!dir)t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));
  const port=listener.address().port;await new Promise(r=>listener.close(r));
  const base='http://localhost:'+port;
  const origin=render?'https://collabspace-test.onrender.com':base;
  const proc=spawn(process.execPath,['--import','./tests/google-provider-mock.mjs','server/index.js'],{env:{...process.env,...testMailEnv,EMAIL_PROVIDER:render?'':'local-test',PORT:String(port),DATA_DIR:dataDir,DEMO_MODE:'true',RENDER:render?'true':'',RENDER_EXTERNAL_URL:render?origin:'',APP_URL:render?'':origin,MONGODB_URI:'',INTEGRITY_KEY:'',GOOGLE_CLIENT_ID:configured?'test-client-id':'',GOOGLE_CLIENT_SECRET:configured?'test-client-secret':''},stdio:['ignore','pipe','pipe']});
  let log='';proc.stdout.on('data',d=>log+=d);proc.stderr.on('data',d=>log+=d);
  const stop=async()=>{if(proc.exitCode===null){const done=new Promise(r=>proc.once('exit',r));proc.kill('SIGTERM');await done;}};
  t.after(stop);
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}if(proc.exitCode!==null||i===99)throw Error(log);await new Promise(r=>setTimeout(r,75))}
  const req=(url,opts={})=>fetch(base+url,{redirect:'manual',...opts});
  const json=async(url,opts={})=>{const r=await req(url,opts);return {status:r.status,body:await r.json(),cookies:r.headers.getSetCookie()}};
  async function begin(){
    const r=await req('/auth/google');
    assert.equal(r.status,302);
    const u=new URL(r.headers.get('location'));
    assert.equal(u.origin,'https://accounts.google.com');
    assert.equal(u.searchParams.get('redirect_uri'),origin+'/auth/google/callback');
    assert.equal(u.searchParams.get('scope'),'openid email profile');
    assert.equal(u.searchParams.get('code_challenge_method'),'S256');
    assert.ok(u.searchParams.get('nonce'));assert.ok(u.searchParams.get('code_challenge'));
    assert.equal(r.headers.get('cache-control'),'no-store');
    const cookie=r.headers.getSetCookie()[0];
    assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Path=\/auth\/google/);
    if(render)assert.match(cookie,/Secure/);
    return {params:u.searchParams,cookie:cookie.split(';')[0]};
  }
  async function callback(tx,p={},options={}){
    const code=Buffer.from(JSON.stringify({nonce:tx.params.get('nonce'),challenge:tx.params.get('code_challenge'),redirect:tx.params.get('redirect_uri'),sub:'google-subject-1',email:'google@example.test',name:'Google Test User',...p})).toString('base64url');
    const q=new URLSearchParams({state:options.state||tx.params.get('state'),code});
    if(options.denied){q.delete('code');q.set('error','access_denied')}
    return req('/auth/google/callback?'+q,{headers:options.noCookie?{}:{Cookie:tx.cookie}});
  }
  return {dataDir,base,req,json,begin,callback,stop};
}
const session=r=>r.headers.getSetCookie().find(c=>c.startsWith('cs_session='))?.split(';')[0];
const post=(body,cookie)=>({method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
const expectError=r=>{assert.equal(r.status,302);assert.match(r.headers.get('location'),/authError=/);assert.equal(session(r),undefined);};

test('Google sign-in creates and reuses a passwordless account; profile updates and sessions persist',async t=>{
  const a=await server(t);
  assert.equal((await a.json('/api/config')).body.oauth,true);
  const first=await a.callback(await a.begin());
  assert.equal(first.headers.get('location'),'/');assert.ok(session(first));
  const me=await a.json('/api/me',{headers:{Cookie:session(first)}});
  assert.equal(me.status,200);assert.equal(me.body.user.name,'Google Test User');assert.equal(me.body.user.email,'google@example.test');
  assert.equal('password' in me.body.user,false);assert.equal('googleSub' in me.body.user,false);
  assert.equal((await a.json('/api/login',post({email:'google@example.test',password:'NotYourGooglePassword'}))).status,401);
  const workspace=await a.json('/api/spaces',post({name:'Google workspace'},session(first)));assert.equal(workspace.status,201);
  const again=await a.callback(await a.begin(),{email:'updated@example.test',name:'Updated Name'});
  assert.equal(again.headers.get('location'),'/');
  const me2=await a.json('/api/me',{headers:{Cookie:session(again)}});
  assert.equal(me2.body.user.id,me.body.user.id);assert.equal(me2.body.user.name,'Updated Name');assert.equal(me2.body.user.email,'updated@example.test');
  const state=JSON.parse(await readFile(path.join(a.dataDir,'state.json'),'utf8'));
  const records=state.users.filter(u=>u.googleSub==='google-subject-1');
  assert.equal(records.length,1);assert.equal(records[0].password,null);
  assert.ok(!JSON.stringify(state).includes('test-access-'));
  await a.stop();
  const b=await server(t,{dir:a.dataDir});
  assert.equal((await b.json('/api/me',{headers:{Cookie:session(again)}})).body.user.id,me.body.user.id);
  assert.equal((await b.json('/api/spaces',{headers:{Cookie:session(again)}})).body.spaces[0].name,'Google workspace');
  assert.equal((await b.json('/api/logout',post({},session(again)))).status,200);
  assert.equal((await b.json('/api/me',{headers:{Cookie:session(again)}})).status,401);
});
test('Google callback rejects incorrect state, replay, missing cookies, denial, invalid token and profile',async t=>{
  const a=await server(t);
  expectError(await a.callback(await a.begin(),{},{state:'wrong'}));
  expectError(await a.callback(await a.begin(),{},{noCookie:true}));
  const cancelled=await a.begin();expectError(await a.callback(cancelled,{},{denied:true}));
  expectError(await a.callback(cancelled));
  for(const variant of ['bad-signature','wrong-issuer','wrong-audience','expired','bad-nonce','wrong-sub','unverified'])
    expectError(await a.callback(await a.begin(),{variant}));
  const tx=await a.begin();const r=await a.callback(tx);assert.ok(session(r));expectError(await a.callback(tx));
});
test('Google cannot claim an existing password account or another Google subject by email',async t=>{
  const a=await server(t);
  await registerAccount(a.base,a.dataDir,{name:'Local Member',email:'google@example.test',password:'LocalPassword123!'});
  expectError(await a.callback(await a.begin()));
  assert.equal((await a.json('/api/login',post({email:'google@example.test',password:'LocalPassword123!'}))).status,202);
  assert.ok(session(await a.callback(await a.begin(),{email:'second@example.test'})));
  expectError(await a.callback(await a.begin(),{email:'second@example.test',sub:'different-google-subject'}));
});
test('Render URL generates exact HTTPS callback, Secure cookies and disables demo',async t=>{
  const a=await server(t,{render:true});
  const config=await a.json('/api/config');assert.equal(config.body.demo,false);assert.equal(config.body.oauth,true);
  const r=await a.callback(await a.begin());
  assert.ok(session(r));assert.match(r.headers.getSetCookie().find(c=>c.startsWith('cs_session=')),/Secure/);
  assert.equal((await a.json('/api/demo',post({person:'alex'}))).status,404);
});
test('Unconfigured Google OAuth remains unavailable while manual sign-in works',async t=>{
  const a=await server(t,{configured:false});
  assert.equal((await a.json('/api/config')).body.oauth,false);
  expectError(await a.req('/auth/google'));
  await registerAccount(a.base,a.dataDir,{name:'Local User',email:'local@example.test',password:'LocalPassword123!'});
});

test('Google account can enable app MFA and subsequent Google callbacks require it',async t=>{
 const a=await server(t);const first=await a.callback(await a.begin());const cookie=session(first);assert.ok(cookie);
 const start=await a.json('/api/auth/mfa/start',post({},cookie));assert.equal(start.status,200);assert.equal(start.body.stage,'setup-mfa');
 const flow=start.cookies.find(c=>c.startsWith('cs_auth_flow=')&&!c.startsWith('cs_auth_flow=;')).split(';')[0];
 const {totpCode}=await import('../server/account-auth.js');const c=totpCode(start.body.secret,Math.floor(Date.now()/30000)-1);
 const enabled=await a.json('/api/auth/mfa/confirm',post({code:c},flow));assert.equal(enabled.status,200);assert.equal(enabled.body.user.mfaEnabled,true);
 assert.equal((await a.json('/api/me',{headers:{Cookie:cookie}})).status,401);
 const second=await a.callback(await a.begin());assert.equal(second.headers.get('location'),'/');assert.equal(session(second),undefined);
 const pending=second.headers.getSetCookie().find(c=>c.startsWith('cs_auth_flow=')&&!c.startsWith('cs_auth_flow=;')).split(';')[0];
 const state=await a.json('/api/auth/pending',{headers:{Cookie:pending}});assert.equal(state.body.stage,'mfa-login');
 const verified=await a.json('/api/auth/mfa/verify',post({code:totpCode(start.body.secret)},pending));assert.equal(verified.status,200);
 assert.ok(verified.cookies.some(c=>c.startsWith('cs_session=')&&!c.startsWith('cs_session=;')));
});
