// TEST ONLY. Simulates Google's three HTTPS endpoints when explicitly preloaded by
// the integration test. Never loaded by npm start or by a deployed service.
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fake-google-key',alg:'RS256',use:'sig'};
const original=globalThis.fetch;
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const profiles=new Map();
globalThis.fetch=async(url,options={})=>{
  if(url==='https://oauth2.googleapis.com/token'){
    const params=options.body;
    const p=JSON.parse(Buffer.from(params.get('code'),'base64url').toString('utf8'));
    if(params.get('client_id')!=='test-client-id'||params.get('client_secret')!=='test-client-secret'||params.get('grant_type')!=='authorization_code'||params.get('redirect_uri')!==p.redirect||createHash('sha256').update(params.get('code_verifier')).digest('base64url')!==p.challenge)return new Response(null,{status:400});
    const time=Math.floor(Date.now()/1000);
    const h=enc({alg:'RS256',kid:jwk.kid});
    const b=enc({iss:p.variant==='wrong-issuer'?'https://wrong.test':'https://accounts.google.com',aud:p.variant==='wrong-audience'?'wrong-client':params.get('client_id'),iat:time,exp:p.variant==='expired'?time-1:time+3600,nonce:p.variant==='bad-nonce'?'wrong-nonce':p.nonce,sub:p.sub,email:p.email,email_verified:p.variant!=='unverified'});
    const signature=p.variant==='bad-signature'?Buffer.alloc(256):sign('RSA-SHA256',Buffer.from(h+'.'+b),privateKey);
    const access='test-access-'+p.nonce;
    profiles.set(access,{sub:p.variant==='wrong-sub'?'wrong-sub':p.sub,name:p.name,email:p.email,email_verified:p.variant!=='unverified'});
    return Response.json({id_token:h+'.'+b+'.'+signature.toString('base64url'),access_token:access});
  }
  if(url==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[jwk]});
  if(url==='https://openidconnect.googleapis.com/v1/userinfo'){
    const p=profiles.get(options.headers.Authorization?.replace('Bearer ',''));
    return p?Response.json(p):new Response(null,{status:401});
  }
  return original(url,options);
};
