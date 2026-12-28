import {randomBytes,randomInt,createHmac,createHash,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const digest=s=>createHash('sha256').update(s).digest('hex');
function base32(bytes){let bits=0,value=0,out='';for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out;}
function decode32(s){let bits=0,value=0,out=[];for(const c of s){const n=alphabet.indexOf(c);if(n<0)throw Error('Invalid key');value=(value<<5)|n;bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
export function totpCode(secret,counter=Math.floor(Date.now()/30000)){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));const h=createHmac('sha1',decode32(secret)).update(b).digest();return String((h.readUInt32BE(h[h.length-1]&15)&0x7fffffff)%1000000).padStart(6,'0');}
function matchingCounter(secret,code,last=-1){if(!/^\d{6}$/.test(code))return null;const c=Math.floor(Date.now()/30000);for(const step of [c,c-1,c+1])if(step>last&&timingSafeEqual(Buffer.from(totpCode(secret,step)),Buffer.from(code)))return step;return null;}
const provider=process.env.EMAIL_PROVIDER||'';
export async function openAccountAuth({db,dataDir,appUrl,onRender}){
  const secrets=path.join(dataDir,'secrets');await mkdir(secrets,{recursive:true,mode:0o700});
  let key;const filename=path.join(secrets,'auth.key');
  if(process.env.AUTH_KEY){key=Buffer.from(process.env.AUTH_KEY,'base64');if(key.length!==32)throw Error('AUTH_KEY must be a base64-encoded 32-byte key.');}
  else {try{key=await readFile(filename)}catch(e){if(e.code!=='ENOENT')throw e;if(db.authKeyId)throw Error('Missing authentication key. Restore AUTH_KEY or the original data/secrets/auth.key.');key=randomBytes(32);await writeFile(filename,key,{mode:0o600,flag:'wx'});}}
  if(key.length!==32)throw Error('Invalid authentication key.');
  const fingerprint=digest(key);if(db.authKeyId&&db.authKeyId!==fingerprint)throw Error('Authentication key does not match stored accounts.');db.authKeyId=fingerprint;
  const mac=s=>createHmac('sha256',key).update(s).digest('hex');
  function encrypt(s){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);return [iv,c.update(s,'utf8'),c.final(),c.getAuthTag()].map(x=>x.toString('base64')).join('.');}
  function decrypt(s){const [iv,a,b,tag]=s.split('.').map(x=>Buffer.from(x,'base64'));const c=createDecipheriv('aes-256-gcm',key,iv);c.setAuthTag(tag);return Buffer.concat([c.update(a),c.update(b),c.final()]).toString();}
  const localTest=provider==='local-test'&&process.env.NODE_ENV==='test'&&!onRender&&['localhost','127.0.0.1'].includes(new URL(appUrl).hostname);
  if(provider==='local-test'&&!localTest)throw Error('Test email delivery is only available to automated local tests.');
  const gmail=provider==='gmail'&&['GMAIL_CLIENT_ID','GMAIL_CLIENT_SECRET','GMAIL_REFRESH_TOKEN','EMAIL_FROM'].every(k=>process.env[k]);
  const resend=provider==='resend'&&process.env.RESEND_API_KEY&&process.env.EMAIL_FROM;
  const emailReady=!!(localTest||gmail||resend);
  async function mail(email,code){
    if(!emailReady)throw Object.assign(Error('Email verification is not configured. Contact the administrator.'),{status:503});
    const content='Your CollabSpace Secure verification code is '+code+'. It expires in 10 minutes. If you did not request this code, ignore this email.';
    if(localTest){await appendFile(path.join(dataDir,'test-email.jsonl'),JSON.stringify({email,code})+'\n',{mode:0o600});return;}
    try{
      if(gmail){const t=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:process.env.GMAIL_CLIENT_ID,client_secret:process.env.GMAIL_CLIENT_SECRET,refresh_token:process.env.GMAIL_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});if(!t.ok)throw Error();const {access_token}=await t.json();const from=process.env.EMAIL_FROM.replace(/[\r\n]/g,'');const raw=Buffer.from('From: '+from+'\r\nTo: '+email+'\r\nSubject: CollabSpace Secure Verification Code\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n'+content).toString('base64url');const r=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json'},body:JSON.stringify({raw}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error();}
      else {const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[email],subject:'CollabSpace Secure Verification Code',text:content}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error();}
    }catch{throw Object.assign(Error('Unable to deliver the verification email. Please try again later.'),{status:503});}
  }
  const flows=new Map(),limits=new Map(),ttl=600000;
  const cookie='cs_auth_flow';
  const timer=setInterval(()=>{const t=Date.now();for(const [k,v]of flows)if(v.expires<t)flows.delete(k);for(const [k,v]of limits)if(v.until<t)limits.delete(k)},60000);timer.unref();
  function current(req){const raw=req.headers.cookie?.match(/(?:^|;\s*)cs_auth_flow=([a-f0-9]{64})(?:;|$)/)?.[1];const k=raw&&digest(raw);const f=k&&flows.get(k);return f&&f.expires>Date.now()?{k,f}:null;}
  const clear=(req,res,opts)=>{const f=current(req);if(f)flows.delete(f.k);res.clearCookie(cookie,opts)};
  function begin(req,res,opts,f){clear(req,res,opts);const raw=randomBytes(32).toString('hex');flows.set(digest(raw),{...f,expires:Date.now()+ttl,tries:0});res.cookie(cookie,raw,{...opts,maxAge:ttl});return f;}
  const view=f=>({stage:f.stage,email:f.email,...(f.stage==='setup-mfa'?{secret:f.secret}:{}),...(f.stage==='verify-email'?{resendAfter:Math.max(0,Math.ceil((f.sentAt+60000-Date.now())/1000))}:{})});
  async function issue(f){const email=f.email,t=Date.now();const prev=limits.get(email);const l=prev&&prev.until>t?prev:{count:0,until:t+3600000,last:0};if(l.count>=5||t-l.last<60000)throw Object.assign(Error('Please wait before requesting another code.'),{status:429});l.count++;l.last=t;limits.set(email,l);const otp=String(randomInt(0,1000000)).padStart(6,'0');await mail(email,otp);f.otp=mac('email:'+email+':'+otp);f.sentAt=t;f.tries=0;f.expires=t+ttl;return f;}
  const setup=(userId,email)=>({stage:'setup-mfa',userId,email,secret:base32(randomBytes(20))});
  function verifyEmail(f,code){return /^\d{6}$/.test(code)&&timingSafeEqual(Buffer.from(f.otp),Buffer.from(mac('email:'+f.email+':'+code)));}
  function enroll(f,code){const step=matchingCounter(f.secret,code);if(step===null)return null;const recoveryCodes=Array.from({length:8},()=>randomBytes(8).toString('hex').toUpperCase());return {mfa:{secret:encrypt(f.secret),lastCounter:step,recovery:recoveryCodes.map(c=>mac('recovery:'+f.userId+':'+c)),enabledAt:new Date().toISOString()},recoveryCodes};}
  function verifyMfa(u,code){const normalized=code.trim().toUpperCase().replace(/[\s-]/g,'');const step=matchingCounter(decrypt(u.mfa.secret),normalized,u.mfa.lastCounter);if(step!==null){u.mfa.lastCounter=step;return true;}if(!/^[A-F0-9]{16}$/.test(normalized))return false;const i=u.mfa.recovery.indexOf(mac('recovery:'+u.id+':'+normalized));if(i<0)return false;u.mfa.recovery.splice(i,1);return true;}
  return {emailReady,current,clear,begin,view,issue,setup,verifyEmail,enroll,verifyMfa,close:()=>clearInterval(timer)};
}
