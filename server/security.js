import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';

const now=()=>new Date().toISOString();
const uid=()=>randomUUID();
const sha=b=>createHash('sha256').update(b).digest('hex');
const validId=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const safeName=s=>path.basename(String(s||'file').replaceAll('\\','/')).replace(/[\x00-\x1f\x7f]/g,'_').slice(0,180)||'file';
const MAX_FILE=5*1024*1024, MAX_HISTORY=100*1024*1024, MAX_BACKUP=50*1024*1024, MAX_BACKUPS=3;
const validHex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/i.test(s);
const same=(a,b)=>validHex(a)&&validHex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function httpError(status,message){const e=new Error(message);e.status=status;return e;}

export async function openSecurity(db,dir){
  db.audit??=[];db.auditHeads??={};db.backups??=[];
  if(db.files.some(f=>!Array.isArray(f.versions)))throw Error('Legacy CollabSpace files are not trusted baselines. Use a fresh DATA_DIR (and MongoDB database) for CollabSpace Secure; manually re-upload trusted originals.');
  const keyDir=path.join(dir,'secrets'),keyPath=path.join(keyDir,'integrity.key');
  const uploads=path.join(dir,'uploads'),backupsDir=path.join(dir,'backups');
  await Promise.all([mkdir(keyDir,{recursive:true,mode:0o700}),mkdir(uploads,{recursive:true,mode:0o700}),mkdir(backupsDir,{recursive:true,mode:0o700})]);
  let key;
  if(process.env.INTEGRITY_KEY){if(!validHex(process.env.INTEGRITY_KEY))throw Error('INTEGRITY_KEY must be 64 hexadecimal characters.');key=Buffer.from(process.env.INTEGRITY_KEY,'hex');}
  else {
    try{key=Buffer.from((await readFile(keyPath,'utf8')).trim(),'hex');}
    catch(e){if(e.code!=='ENOENT')throw e;if(db.securityKeyId||db.files.length||db.audit.length||db.backups.length)throw Error('Integrity key is missing. Restore the original key; do not generate a new key over existing records.');key=randomBytes(32);await writeFile(keyPath,key.toString('hex')+'\n',{mode:0o600,flag:'wx'});}
  }
  if(key.length!==32)throw Error('Invalid integrity key.');
  const keyId=sha(key);
  if(db.securityKeyId&&db.securityKeyId!==keyId)throw Error('Integrity key does not match this store. Restore the original key.');
  db.securityKeyId=keyId;
  const mac=(domain,parts)=>createHmac('sha256',key).update(JSON.stringify([domain,...parts])).digest('hex');
  const eventTag=e=>mac('audit-v1',[e.id,e.spaceId,e.seq,e.at,e.actorId,e.actor,e.action,e.result,e.detail,e.target,e.prev]);
  const headTag=(sid,seq,last)=>mac('audit-head-v1',[sid,seq,last]);
  function log(sid,actor,action,result,detail='',target=''){
    if(!sid)return;
    // Preserve a damaged chain for investigation instead of silently re-signing its head.
    if(!chain(sid).valid)return null;
    const last=db.auditHeads[sid], prev=last?.last||'0'.repeat(64), seq=(last?.seq||0)+1;
    const e={id:uid(),spaceId:sid,seq,at:now(),actorId:actor?.id||null,actor:actor?.name||'System',action,result,detail:String(detail).slice(0,300),target:String(target).slice(0,180),prev};
    e.tag=eventTag(e);db.audit.push(e);db.auditHeads[sid]={seq,last:e.tag,tag:headTag(sid,seq,e.tag)};
    return e;
  }
  function chain(sid){
    const events=db.audit.filter(e=>e.spaceId===sid),head=db.auditHeads[sid];
    let prev='0'.repeat(64),seq=0;
    for(const e of events){seq++;if(e.seq!==seq||e.prev!==prev||!same(e.tag,eventTag(e)))return {valid:false,count:events.length,reason:'An audit record or chain link failed authentication.'};prev=e.tag}
    if(!events.length&&!head)return {valid:true,count:0,reason:'No events yet.'};
    if(!head||head.seq!==seq||head.last!==prev||!same(head.tag,headTag(sid,seq,prev)))return {valid:false,count:events.length,reason:'The audit head does not match the chain.'};
    return {valid:true,count:events.length,reason:'All records and the current head authenticate.'};
  }
  const vTag=(f,v)=>mac('file-version-v1',[f.id,f.spaceId,v.id,v.number,v.filename,v.size,v.sha256,v.createdAt,v.userId,v.source]);
  // The head binds access-relevant metadata and the complete ordered version list.
  const fTag=f=>mac('file-head-v1',[f.id,f.spaceId,f.userId,f.name,f.createdAt,f.currentVersionId,f.deletedAt||null,!!f.demoSample,f.versions.map(v=>v.id)]);
  const trustedFile=f=>Array.isArray(f?.versions)&&validId(f.id)&&same(f.headTag,fTag(f));
  const current=f=>f.versions.find(v=>v.id===f.currentVersionId);
  const versionPath=v=>{if(!validId(v.id))throw httpError(409,'Invalid file record.');return path.join(uploads,v.id)};
  function viewVersion(v){return {id:v.id,number:v.number,filename:v.filename,size:v.size,sha256:v.sha256,createdAt:v.createdAt,userId:v.userId,source:v.source,status:v.status||'unchecked',checkedAt:v.checkedAt||null}}
  function viewFile(f){
    const v=current(f);
    return {id:f.id,spaceId:f.spaceId,userId:f.userId,name:f.name,size:v?.size||0,createdAt:f.createdAt,updatedAt:v?.createdAt||f.createdAt,versionCount:f.versions.length,currentVersionId:f.currentVersionId,sha256:v?.sha256||null,status:trustedFile(f)&&v&&same(v.tag,vTag(f,v))?v.status||'unchecked':'metadata_invalid',checkedAt:v?.checkedAt||null,deletedAt:f.deletedAt||null,demoSample:!!f.demoSample};
  }
  function activeFiles(sid){return db.files.filter(f=>f.spaceId===sid&&!f.deletedAt).map(viewFile)}
  function storedBytes(sid){return db.files.filter(f=>f.spaceId===sid).reduce((n,f)=>n+f.versions.reduce((a,v)=>a+(Number(v.size)||0),0),0)}
  async function inspect(f,v){
    let status='verified',bytes;
    if(!trustedFile(f)||!v||!validId(v.id)||!same(v.tag,vTag(f,v)))status='metadata_invalid';
    else {
      try{bytes=await readFile(versionPath(v));status=bytes.length===v.size&&same(sha(bytes),v.sha256)?'verified':'mismatch';}
      catch(e){if(e.code==='ENOENT')status='missing';else throw e;}
    }
    if(v){v.status=status;v.checkedAt=now();}
    return {status,bytes:status==='verified'?bytes:null,checkedAt:v?.checkedAt||now()};
  }
  function recordCheck(f,v,actor,r,action='FILE_VERIFY'){
    log(f.spaceId,actor,action,r.status==='verified'?'allowed':'warning',r.status==='verified'?'SHA-256 and HMAC baseline verified.':'Verification failed: '+r.status.replaceAll('_',' ')+'.',f.name+' · v'+(v?.number||'?'));
  }
  function ensureCapacity(sid,n){if(n>MAX_FILE)throw httpError(400,'Maximum file size is 5 MB.');if(storedBytes(sid)+n>MAX_HISTORY)throw httpError(409,'Workspace version-history limit is 100 MB.');}
  async function appendVersion(f,bytes,filename,actor,source){
    ensureCapacity(f.spaceId,bytes.length);
    const v={id:uid(),number:(f.versions.at(-1)?.number||0)+1,filename:safeName(filename),size:bytes.length,sha256:sha(bytes),createdAt:now(),userId:actor.id,source,status:'verified',checkedAt:now()};
    v.tag=vTag(f,v);await writeFile(versionPath(v),bytes,{mode:0o600,flag:'wx'});
    const written=await readFile(versionPath(v));if(written.length!==v.size||!same(sha(written),v.sha256)){await rm(versionPath(v),{force:true});throw httpError(409,'Written file failed integrity verification.');}
    f.versions.push(v);f.currentVersionId=v.id;f.deletedAt=null;f.headTag=fTag(f);
    return v;
  }
  async function createFile(sid,actor,bytes,filename,demoSample=false){
    const f={id:uid(),spaceId:sid,userId:actor.id,name:safeName(filename),createdAt:now(),versions:[],currentVersionId:null,deletedAt:null,demoSample};
    const v=await appendVersion(f,bytes,filename,actor,demoSample?'controlled sample':'upload');
    db.files.push(f);log(sid,actor,'FILE_UPLOAD','allowed','Version '+v.number+' stored with authenticated SHA-256 baseline.',f.name);return f;
  }
  function fileBy(sid,fid,includeDeleted=false){return db.files.find(f=>f.id===fid&&f.spaceId===sid&&(includeDeleted||!f.deletedAt))}
  const bTag=b=>mac('backup-v1',[b.id,b.spaceId,b.createdAt,b.userId,b.items.map(i=>[i.id,i.fileId,i.filename,i.version,i.size,i.sha256])]);
  const backupValid=b=>validId(b.id)&&Array.isArray(b.items)&&same(b.tag,bTag(b));
  const backupPath=(b,i)=>{if(!validId(b.id)||!validId(i.id))throw httpError(409,'Invalid backup record.');return path.join(backupsDir,b.id,i.id)};
  const backupView=b=>({id:b.id,spaceId:b.spaceId,createdAt:b.createdAt,userId:b.userId,valid:backupValid(b),items:b.items.map(i=>({...i}))});
  const locks=new Map();
  const locked=(sid,fn)=>{const prev=locks.get(sid)||Promise.resolve();const run=prev.catch(()=>{}).then(fn);locks.set(sid,run);return run.finally(()=>{if(locks.get(sid)===run)locks.delete(sid)})};
  return {log,chain,viewFile,activeFiles,viewVersion,inspect,recordCheck,createFile,appendVersion,fileBy,current,trustedFile,fTag,storedBytes,backupValid,backupPath,backupView,bTag,backupsDir,locked,versionPath};
}

export function mountSecurity({app,db,store,sec,auth,member,owner,notify,fail,demo,appUrl,isActive,hasMember}){
  const base='/api/spaces/:sid';
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_FILE,files:1,fields:0}});
  const route=fn=>async(req,res)=>sec.locked(req.space.id,async()=>{try{
    if(!hasMember(req.space,req.user.id))return fail(res,404,'Workspace not found.');
    const inspection=req.method==='GET'||req.path.endsWith('/verify')||req.path.endsWith('/security/scan');
    if(!inspection&&!isActive(req.space)){sec.log(req.space.id,req.user,'ARCHIVE_WRITE_DENIED','denied','Workspace is closed; content and recovery changes are disabled.');await store.save();notify(req.space.id);return fail(res,409,'This project is closed and read-only.');}
    await fn(req,res)}catch(e){if(e.status&&e.status>=400&&e.status<500)return fail(res,e.status,e.message);throw e}});
  const save=async sid=>{await store.save();notify(sid)};
  const denied=async(req,res,action,detail,target='')=>{sec.log(req.space.id,req.user,action,'denied',detail,target);await save(req.space.id);return fail(res,403,detail)};
  const find=(req,includeDeleted=false)=>sec.fileBy(req.space.id,req.params.fid,includeDeleted);
  const allowedEdit=(req,f)=>req.space.ownerId===req.user.id||f.userId===req.user.id;
  const labEnabled=req=>demo&&['localhost','127.0.0.1','[::1]'].includes(new URL(appUrl).hostname)&&!appUrl.startsWith('https:')&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.ip);
  const download=(res,bytes,filename)=>{res.attachment(filename);res.type('application/octet-stream');res.send(bytes)};
  app.post(base+'/files',auth,member,upload.single('file'),route(async(req,res)=>{
    if(!req.file)return fail(res,400,'Choose a file.');
    const f=await sec.createFile(req.space.id,req.user,req.file.buffer,req.file.originalname);await save(req.space.id);res.status(201).json({file:sec.viewFile(f)});
  }));
  app.get(base+'/files/:fid/history',auth,member,route(async(req,res)=>{
    const f=find(req);if(!f)return fail(res,404,'File not found.');if(!sec.trustedFile(f))return fail(res,409,'File metadata authentication failed.');
    res.json({file:sec.viewFile(f),versions:f.versions.map(sec.viewVersion).reverse()});
  }));
  app.post(base+'/files/:fid/versions',auth,member,upload.single('file'),route(async(req,res)=>{
    const f=find(req);if(!f)return fail(res,404,'File not found.');
    if(!allowedEdit(req,f))return denied(req,res,'VERSION_UPLOAD','Only the uploader or owner may add a version.',f.name);
    if(!sec.trustedFile(f))return fail(res,409,'File metadata is invalid.');
    if(f.demoSample)return fail(res,400,'Controlled sample files cannot receive user uploads.');
    if(!req.file)return fail(res,400,'Choose a file.');
    const v=await sec.appendVersion(f,req.file.buffer,req.file.originalname,req.user,'upload');sec.log(req.space.id,req.user,'VERSION_UPLOAD','allowed','New version '+v.number+' created; earlier versions retained.',f.name);await save(req.space.id);res.status(201).json({file:sec.viewFile(f)});
  }));
  app.post(base+'/files/:fid/verify',auth,member,route(async(req,res)=>{
    const f=find(req);if(!f)return fail(res,404,'File not found.');const v=sec.current(f),r=await sec.inspect(f,v);sec.recordCheck(f,v,req.user,r);await save(req.space.id);res.json({file:sec.viewFile(f),status:r.status});
  }));
  const getVerified=async(req,res,versionId)=>{
    const f=find(req);if(!f)return fail(res,404,'File not found.');
    const v=versionId?f.versions.find(v=>v.id===versionId):sec.current(f);if(!v)return fail(res,404,'File version not found.');
    const r=await sec.inspect(f,v);sec.recordCheck(f,v,req.user,r,'FILE_DOWNLOAD');await save(req.space.id);
    if(r.status!=='verified')return fail(res,409,'Download blocked: integrity verification failed ('+r.status+').');
    download(res,r.bytes,v.filename);
  };
  app.get(base+'/files/:fid',auth,member,route((req,res)=>getVerified(req,res)));
  app.get(base+'/files/:fid/versions/:vid',auth,member,route((req,res)=>getVerified(req,res,req.params.vid)));
  app.delete(base+'/files/:fid',auth,member,route(async(req,res)=>{
    const f=find(req);if(!f)return fail(res,404,'File not found.');if(!allowedEdit(req,f))return denied(req,res,'FILE_DELETE','Only the uploader or owner may archive this file.',f.name);
    if(!sec.trustedFile(f))return fail(res,409,'File metadata is invalid.');
    f.deletedAt=now();f.headTag=sec.fTag(f);sec.log(req.space.id,req.user,'FILE_DELETE','allowed','File archived; history retained for recovery.',f.name);await save(req.space.id);res.json({ok:true});
  }));
  app.post(base+'/files/:fid/versions/:vid/restore',auth,member,owner,route(async(req,res)=>{
    const f=find(req,true);if(!f)return fail(res,404,'File not found.');
    const v=f.versions.find(v=>v.id===req.params.vid);if(!v)return fail(res,404,'Version not found.');
    const r=await sec.inspect(f,v);
    if(r.status!=='verified'){sec.recordCheck(f,v,req.user,r,'VERSION_RESTORE');await save(req.space.id);return fail(res,409,'Restore blocked: source version failed integrity checks.')}
    const n=await sec.appendVersion(f,r.bytes,v.filename,req.user,'restored v'+v.number);sec.log(req.space.id,req.user,'VERSION_RESTORE','recovered','Verified v'+v.number+' restored as v'+n.number+'.',f.name);await save(req.space.id);res.status(201).json({file:sec.viewFile(f)});
  }));
  function report(sid){
    const files=sec.activeFiles(sid),events=db.audit.filter(e=>e.spaceId===sid);
    return {files,archived:db.files.filter(f=>f.spaceId===sid&&f.deletedAt).map(sec.viewFile),audit:events.slice(-250).reverse().map(({tag,prev,...e})=>e),chain:sec.chain(sid),backups:db.backups.filter(b=>b.spaceId===sid).map(sec.backupView).reverse(),stats:{files:files.length,verified:files.filter(f=>f.status==='verified').length,alerts:files.filter(f=>['mismatch','metadata_invalid','missing'].includes(f.status)).length,blocked:events.filter(e=>e.result==='denied'||(e.action==='FILE_DOWNLOAD'&&e.result==='warning')).length,events:events.length,historyBytes:sec.storedBytes(sid)},limits:{historyBytes:MAX_HISTORY,backups:MAX_BACKUPS,backupBytes:MAX_BACKUP}};
  }
  app.get(base+'/security',auth,member,owner,(req,res)=>res.json({...report(req.space.id),labEnabled:labEnabled(req)}));
  app.post(base+'/security/scan',auth,member,owner,route(async(req,res)=>{
    const files=db.files.filter(f=>f.spaceId===req.space.id&&!f.deletedAt);
    for(const f of files){const v=sec.current(f),r=await sec.inspect(f,v);sec.recordCheck(f,v,req.user,r)}
    sec.log(req.space.id,req.user,'WORKSPACE_SCAN','info','Scanned '+files.length+' current files.');await save(req.space.id);res.json({...report(req.space.id),labEnabled:labEnabled(req)});
  }));
  app.get(base+'/security/audit-export',auth,member,owner,route(async(req,res)=>{
    sec.log(req.space.id,req.user,'AUDIT_EXPORT','allowed','Audit evidence exported.');await save(req.space.id);
    const sid=req.space.id;
    res.attachment('collabspace-audit.json').json({workspace:req.space.name,exportedAt:now(),verification:sec.chain(sid),head:db.auditHeads[sid]||null,events:db.audit.filter(e=>e.spaceId===sid)});
  }));
  app.post(base+'/security/backups',auth,member,owner,route(async(req,res)=>{
    const sid=req.space.id,files=db.files.filter(f=>f.spaceId===sid&&!f.deletedAt);
    if(!files.length)return fail(res,400,'Upload a file before creating a backup.');
    if(db.backups.filter(b=>b.spaceId===sid).length>=MAX_BACKUPS)return fail(res,409,'Keep up to three backups. Delete an old snapshot first.');
    if(files.reduce((sum,f)=>sum+(sec.current(f)?.size||0),0)>MAX_BACKUP)return fail(res,409,'Snapshot exceeds the 50 MB backup limit.');
    const b={id:uid(),spaceId:sid,userId:req.user.id,createdAt:now(),items:[]};
    const verified=[];let failed=false;
    for(const f of files){const v=sec.current(f),r=await sec.inspect(f,v);if(r.status!=='verified'){sec.recordCheck(f,v,req.user,r,'BACKUP_CREATE');failed=true;}else verified.push({f,v,bytes:r.bytes})}
    if(failed){sec.log(sid,req.user,'BACKUP_CREATE','denied','Backup blocked: one or more current files failed integrity verification.');await save(sid);return fail(res,409,'Backup blocked because an active file failed verification. Recover or archive it first.')}
    const folder=path.join(sec.backupsDir,b.id);await mkdir(folder,{mode:0o700});
    try{
      for(const {f,v,bytes} of verified){const item={id:uid(),fileId:f.id,filename:v.filename,version:v.number,size:v.size,sha256:v.sha256};await writeFile(sec.backupPath(b,item),bytes,{mode:0o600,flag:'wx'});b.items.push(item);}
    }catch(e){await rm(folder,{recursive:true,force:true});throw e}
    b.tag=sec.bTag(b);db.backups.push(b);sec.log(sid,req.user,'BACKUP_CREATE','allowed','Verified snapshot contains '+b.items.length+' files.',b.id);await save(sid);res.status(201).json({backup:sec.backupView(b)});
  }));
  app.delete(base+'/security/backups/:bid',auth,member,owner,route(async(req,res)=>{
    const b=db.backups.find(x=>x.id===req.params.bid&&x.spaceId===req.space.id);
    if(!b||!validId(b.id))return fail(res,404,'Backup not found.');
    await rm(path.join(sec.backupsDir,b.id),{recursive:true,force:true});db.backups=db.backups.filter(x=>x.id!==b.id);sec.log(req.space.id,req.user,'BACKUP_DELETE','allowed','Snapshot deleted by workspace owner.',b.id);await save(req.space.id);res.json({ok:true});
  }));
  app.post(base+'/security/backups/:bid/items/:iid/restore',auth,member,owner,route(async(req,res)=>{
    const sid=req.space.id,b=db.backups.find(x=>x.id===req.params.bid&&x.spaceId===sid),i=b?.items.find(x=>x.id===req.params.iid);
    if(!b||!i)return fail(res,404,'Backup item not found.');
    if(!sec.backupValid(b)){sec.log(sid,req.user,'BACKUP_RESTORE','denied','Backup manifest authentication failed.',b.id);await save(sid);return fail(res,409,'Backup manifest is invalid.')}
    let bytes;try{bytes=await readFile(sec.backupPath(b,i))}catch(e){if(e.code!=='ENOENT')throw e}
    if(!bytes||bytes.length!==i.size||!same(sha(bytes),i.sha256)){sec.log(sid,req.user,'BACKUP_RESTORE','denied','Backup bytes failed integrity verification.',i.filename);await save(sid);return fail(res,409,'Backup bytes failed integrity verification.')}
    const f=sec.fileBy(sid,i.fileId,true);
    if(!f||!sec.trustedFile(f))return fail(res,409,'Original file metadata is missing or invalid; recovery blocked.');
    const v=await sec.appendVersion(f,bytes,i.filename,req.user,'backup v'+i.version);sec.log(sid,req.user,'BACKUP_RESTORE','recovered','Backup version '+i.version+' restored as v'+v.number+'.',f.name);await save(sid);res.status(201).json({file:sec.viewFile(f)});
  }));
  app.post(base+'/security/lab/sample',auth,member,owner,route(async(req,res)=>{
    if(!labEnabled(req))return fail(res,403,'Controlled lab is local-only and disabled for public deployments.');
    const f=await sec.createFile(req.space.id,req.user,Buffer.from('CollabSpace Secure controlled integrity test.\nOriginal content: assurance demonstration only.\n'),'integrity-lab-sample.txt',true);
    sec.log(req.space.id,req.user,'LAB_SAMPLE','info','Created synthetic test data; no real document was used.',f.name);await save(req.space.id);res.status(201).json({file:sec.viewFile(f)});
  }));
  app.post(base+'/security/lab/:fid/tamper',auth,member,owner,route(async(req,res)=>{
    if(!labEnabled(req))return fail(res,403,'Controlled lab is local-only and disabled for public deployments.');
    const f=find(req);if(!f||!f.demoSample||!sec.trustedFile(f))return fail(res,403,'Only lab-generated test files may be modified.');
    const v=sec.current(f),r=await sec.inspect(f,v);if(r.status!=='verified')return fail(res,409,'Test file is already invalid. Restore it before repeating.');
    // Fixed synthetic mutation, no user-supplied bytes or paths. The baseline is deliberately not changed.
    await writeFile(sec.versionPath(v),Buffer.concat([r.bytes,Buffer.from('\nCONTROLLED TEST MODIFICATION\n')]),{mode:0o600});
    v.status='unchecked';v.checkedAt=null;
    sec.log(req.space.id,req.user,'LAB_TAMPER','info','Synthetic bytes changed without updating the authenticated baseline. Run a scan.',f.name);await save(req.space.id);res.json({ok:true});
  }));
}
