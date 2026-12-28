// Server-side Google OpenID Connect. No Google passwords or tokens are persisted.
import { randomBytes, createHash, createPublicKey, verify } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const PROFILE_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const random = () => randomBytes(32).toString('base64url');
const ttl = 10 * 60 * 1000;
const invalid = () => new Error('Google could not verify your identity. Please try again.');

export async function verifiedProfile({code, verifier, nonce, clientId, clientSecret, redirectUri, request=fetch}) {
  const response = await request(TOKEN_URL, {
    method:'POST', redirect:'error', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({code, client_id:clientId, client_secret:clientSecret, redirect_uri:redirectUri, grant_type:'authorization_code', code_verifier:verifier}),
    signal:AbortSignal.timeout(15000)
  });
  if (!response.ok) throw invalid();
  const {id_token,access_token} = await response.json();
  if (typeof id_token!=='string' || typeof access_token!=='string') throw invalid();
  const parts = id_token.split('.');
  if (parts.length!==3 || parts.some(p=>!/^[A-Za-z0-9_-]+$/.test(p))) throw invalid();
  const header = JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
  const claim = JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
  if (header.alg!=='RS256' || typeof header.kid!=='string') throw invalid();
  const keyResponse = await request(KEYS_URL,{redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!keyResponse.ok) throw invalid();
  const {keys} = await keyResponse.json();
  const jwk = keys?.find(k=>k.kid===header.kid && k.kty==='RSA' && (!k.alg || k.alg==='RS256') && (!k.use || k.use==='sig'));
  if (!jwk || !verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(parts[2],'base64url'))) throw invalid();
  const time = Math.floor(Date.now()/1000);
  if (!['https://accounts.google.com','accounts.google.com'].includes(claim.iss) ||
      claim.aud!==clientId || (claim.azp && claim.azp!==clientId) ||
      !Number.isInteger(claim.exp) || claim.exp<=time ||
      !Number.isInteger(claim.iat) || claim.iat>time+60 ||
      claim.nonce!==nonce || typeof claim.sub!=='string' || !claim.sub || claim.sub.length>255) throw invalid();
  // Fetch the authorized name and email directly from Google and bind the
  // profile to the verified ID token's stable subject.
  const profileResponse = await request(PROFILE_URL, {
    redirect:'error',headers:{Authorization:'Bearer '+access_token},signal:AbortSignal.timeout(15000)
  });
  if (!profileResponse.ok) throw invalid();
  const p = await profileResponse.json();
  if (p.sub!==claim.sub || claim.email_verified!==true || claim.email!==p.email || p.email_verified!==true || typeof p.email!=='string' ||
      p.email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw invalid();
  const name = (typeof p.name==='string' ? p.name.trim() : '') ||
    [p.given_name,p.family_name].filter(v=>typeof v==='string').join(' ').trim() || 'Google user';
  return {sub:claim.sub,email:p.email.toLowerCase(),name:name.slice(0,60)};
}

export function mountGoogleAuth({app, oauth, appUrl, clientId, clientSecret, cookieOptions, cookies, rate, onProfile, request=fetch}){
  // A short-lived, single-use transaction binds the initiating browser,
  // state, PKCE verifier and OIDC nonce. A restart safely invalidates it.
  const transactions = new Map();
  const opts = {...cookieOptions,path:'/auth/google'};
  const redirectUri = appUrl+'/auth/google/callback';
  const prune = () => { for(const [k,v] of transactions) if(v.expires<=Date.now()) transactions.delete(k); };
  const timer = setInterval(prune,ttl); timer.unref();
  app.use('/auth/google',(req,res,next)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');next()});
  const error = (res,message) => res.redirect('/?authError='+encodeURIComponent(message));
  app.get('/auth/google',rate,(req,res)=>{
    if(!oauth) return error(res,'Google sign-in is not configured.');
    prune();
    if(transactions.size>=5000) return error(res,'Sign-in is busy. Please try again shortly.');
    const previous = cookies(req.headers.cookie).cs_oauth;
    if(previous) transactions.delete(previous);
    const state=random(),verifier=random(),nonce=random();
    transactions.set(state,{verifier,nonce,expires:Date.now()+ttl});
    res.cookie('cs_oauth',state,{...opts,maxAge:ttl});
    const params=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',scope:'openid email profile',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'select_account'});
    res.redirect(AUTH_URL+'?'+params);
  });
  app.get('/auth/google/callback',rate,async(req,res)=>{
    const browserState=cookies(req.headers.cookie).cs_oauth;
    const state=req.query.state;
    res.clearCookie('cs_oauth',opts);
    const tx=typeof state==='string' && state===browserState ? transactions.get(state) : null;
    if(!oauth || !tx || tx.expires<=Date.now()) return error(res,'Your Google sign-in session expired or was invalid. Please try again.');
    transactions.delete(state);
    if(req.query.error) return error(res,'Google sign-in was cancelled or denied.');
    if(typeof req.query.code!=='string' || !req.query.code) return error(res,'Google sign-in did not complete. Please try again.');
    try{
      const p=await verifiedProfile({code:req.query.code,verifier:tx.verifier,nonce:tx.nonce,clientId,clientSecret,redirectUri,request});
      await onProfile(p,req,res);
      res.redirect('/');
    }catch(e){
      // Never log provider tokens, codes or raw provider responses.
      if(e.code==='EMAIL_CONFLICT') return error(res,'That email is already registered. Use your original CollabSpace sign-in method.');
      console.error('Google sign-in failed.');
      return error(res,'Google sign-in could not be completed. Please try again.');
    }
  });
  return {close:()=>clearInterval(timer)};
}
