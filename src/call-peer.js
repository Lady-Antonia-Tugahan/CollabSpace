// A recoverable WebRTC transport for one pair of accepted participants.
// Every retry creates a fresh peer connection, avoiding stale ICE/SDP state.
// Signaling generations prevent late candidates from an older attempt being applied.
export const MAX_GENERATIONS = 3;
const hasTurn = servers => servers.some(s => [].concat(s.urls || []).some(u => /^turns?:/i.test(u)));

export function createCallPeer({
  offerer, iceServers, stream, send, onStatus, onRemote, onFailure,
  PeerConnection = globalThis.RTCPeerConnection,
  connectTimeout = 25000, disconnectTimeout = 8000, retryTimeout = 15000
}) {
  let pc = null, generation = 0, closed = false, connected = false, timer = null;
  let queue = Promise.resolve(), retries = 0, recovering = false, failed = false;
  const candidates = new Map();
  const turnAvailable = hasTurn(iceServers);

  const isCurrent = (target, gen) => !closed && pc === target && generation === gen;
  function clearTimer(){ clearTimeout(timer); timer = null; }
  function schedule(ms){ clearTimer(); timer = setTimeout(()=>recover(),ms); }
  function reportFailure(){
    if(closed || failed) return;
    failed = true;
    clearTimer();
    onStatus('Connection Failed');
    onFailure(turnAvailable);
  }
  function dropConnection(){
    if(!pc) return;
    pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  function enqueue(work){
    queue = queue.then(async()=>{ if(!closed) await work(); }).catch(()=>{
      if(!closed){ onStatus('Reconnecting'); schedule(500); }
    });
    return queue;
  }
  function replace(gen, relayOnly){
    clearTimer();
    dropConnection();
    generation = gen;
    connected = false;
    failed = false;
    retries = 0;
    for(const old of [...candidates.keys()]) if(old < gen) candidates.delete(old);
    const target = new PeerConnection({
      iceServers,
      iceTransportPolicy: relayOnly && turnAvailable ? 'relay' : 'all'
    });
    pc = target;
    onRemote(null);
    onStatus(gen === 1 ? 'Connecting' : 'Reconnecting');
    stream.getTracks().forEach(track=>target.addTrack(track,stream));
    target.ontrack = e=>{
      if(isCurrent(target,gen)) onRemote(e.streams[0] || new MediaStream([e.track]));
    };
    target.onicecandidate = e=>{
      if(e.candidate && isCurrent(target,gen)) {
        Promise.resolve(send('ice',{...e.candidate.toJSON(),generation:gen})).catch(()=>{});
      }
    };
    target.onconnectionstatechange = ()=>{
      if(!isCurrent(target,gen)) return;
      const state=target.connectionState;
      if(state==='connected'){
        connected=true; failed=false; clearTimer(); onStatus('Connected');
      } else if(state==='failed'){
        connected=false; recover();
      } else if(state==='disconnected'){
        connected=false; onStatus('Reconnecting'); schedule(disconnectTimeout);
      }
    };
    schedule(connectTimeout);
    return target;
  }
  async function addCandidate(target, data){
    const {generation:unused,...candidate} = data;
    // A single rejected candidate must not abort negotiation; other routes may work.
    try{ await target.addIceCandidate(candidate); }catch{}
  }
  async function flush(target, gen){
    const pending=candidates.get(gen) || [];
    candidates.delete(gen);
    for(const candidate of pending){
      if(!isCurrent(target,gen)) break;
      await addCandidate(target,candidate);
    }
  }
  async function offer(gen){
    if(closed || gen>MAX_GENERATIONS) return reportFailure();
    const relayOnly = gen>1 && turnAvailable;
    const target=replace(gen,relayOnly);
    const desc=await target.createOffer();
    if(!isCurrent(target,gen)) return;
    await target.setLocalDescription(desc);
    if(isCurrent(target,gen)){
      await send('offer',{...target.localDescription.toJSON(),generation:gen,relayOnly});
    }
  }
  function recover(){
    if(closed || connected || recovering || failed) return;
    if(generation>=MAX_GENERATIONS) return reportFailure();
    if(!offerer && retries>=2) return reportFailure();
    recovering=true;
    clearTimer();
    onStatus('Reconnecting');
    if(offerer){
      enqueue(async()=>{
        try {
          if(!connected) await offer(generation+1);
        } finally { recovering=false; }
      });
    } else {
      enqueue(async()=>{
        try {
          if(connected) return;
          retries++;
          await send('retry',{generation:Math.max(1,generation)});
          schedule(retryTimeout);
        } finally { recovering=false; }
      });
    }
  }
  function receive(type,data){
    return enqueue(async()=>{
      const gen= data.generation ?? 1; // legacy peers start at generation 1
      if(!Number.isInteger(gen) || gen<1 || gen>MAX_GENERATIONS) return;
      if(type==='retry'){
        if(offerer && gen===generation && generation<MAX_GENERATIONS && !recovering){
          // The other participant may have failed even if this browser
          // still reports connected. Restart only on a current-generation request.
          connected=false;
          await offer(generation+1);
        }
        return;
      }
      if(type==='ice'){
        if(gen<generation) return;
        if(gen===generation && pc?.remoteDescription) await addCandidate(pc,data);
        else {
          const list=candidates.get(gen)||[];
          if(list.length<128){list.push(data);candidates.set(gen,list);}
        }
        return;
      }
      if(type==='offer' && !offerer){
        if(gen<=generation && pc) return;
        if(gen<generation) return;
        const target=replace(gen,Boolean(data.relayOnly));
        await target.setRemoteDescription({type:'offer',sdp:data.sdp});
        await flush(target,gen);
        if(!isCurrent(target,gen)) return;
        const answer=await target.createAnswer();
        if(!isCurrent(target,gen)) return;
        await target.setLocalDescription(answer);
        if(isCurrent(target,gen)) await send('answer',{...target.localDescription.toJSON(),generation:gen});
      } else if(type==='answer' && offerer && pc && gen===generation && pc.signalingState==='have-local-offer'){
        const target=pc;
        await target.setRemoteDescription({type:'answer',sdp:data.sdp});
        await flush(target,gen);
      }
    });
  }
  function start(){
    if(offerer) return enqueue(()=>offer(1));
    onStatus('Connecting');
    schedule(connectTimeout);
    return Promise.resolve();
  }
  function close(){
    closed=true;
    clearTimer();
    dropConnection();
    candidates.clear();
  }
  return {start,receive,close};
}
