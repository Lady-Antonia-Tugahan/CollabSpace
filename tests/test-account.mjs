import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {totpCode} from '../server/account-auth.js';
export const testMailEnv={NODE_ENV:'test',EMAIL_PROVIDER:'local-test',AUTH_KEY:''};
export const getCookie=(headers,name)=>headers.getSetCookie().find(x=>x.startsWith(name+'=')&&!x.startsWith(name+'=;'))?.split(';')[0];
export async function registerAccount(base,dir,{name,email,password}){
 async function request(route,body,cookie){const r=await fetch(base+'/api'+route,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
 const first=await request('/register',{name,email,password});assert.equal(first.status,202,JSON.stringify(first.data));assert.equal(first.data.stage,'verify-email');assert.equal(getCookie(first.headers,'cs_session'),undefined);
 const messages=(await readFile(path.join(dir,'test-email.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);const otp=messages.findLast(m=>m.email===email).code;
 const second=await request('/auth/verify-email',{code:otp},getCookie(first.headers,'cs_auth_flow'));assert.equal(second.status,200,JSON.stringify(second.data));assert.equal(second.data.stage,'setup-mfa');
 const third=await request('/auth/mfa/confirm',{code:totpCode(second.data.secret,Math.floor(Date.now()/30000)-1)},getCookie(second.headers,'cs_auth_flow'));assert.equal(third.status,200,JSON.stringify(third.data));assert.equal(third.data.recoveryCodes.length,8);
 return {...third,cookie:getCookie(third.headers,'cs_session'),secret:second.data.secret};
}
