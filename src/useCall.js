import {useEffect,useRef,useState} from 'react';

// One local media stream, one peer connection per other accepted participant.
export function useCall(socket,config,toast,userId){
  const [call,setCall]=useState(null),[local,setLocal]=useState(null),[remotes,setRemotes]=useState({}),[peerStatus,setPeerStatus]=useState({});
  const [muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false);
  const current=useRef(null),stream=useRef(null),peers=useRef(new Map()),sequence=useRef(0);
  const socketRef=useRef(socket),configRef=useRef(config),toastRef=useRef(toast),userRef=useRef(userId);
  socketRef.current=socket;configRef.current=config;toastRef.current=toast;userRef.current=userId;
  function update(value){current.current=value;setCall(value);}
  function request(event,data){
    return new Promise((resolve,reject)=>{
      const s=socketRef.current;if(!s?.connected)return reject(Error('Real-time connection is offline.'));
      s.timeout(10000).emit(event,data,(err,result)=>err?reject(Error('The call server did not respond.')):result?.ok?resolve(result):reject(Error(result?.error||'Call request failed.')));
    });
  }
  function leave(id){if(id&&socketRef.current?.connected)socketRef.current.emit('roomcall:leave',{id},()=>{});}
  function closePeer(uid){
    const p=peers.current.get(uid);if(p){
      clearTimeout(p.timer);p.pc.ontrack=null;p.pc.onicecandidate=null;p.pc.onconnectionstatechange=null;p.pc.close();peers.current.delete(uid);
    }
    setRemotes(old=>{const next={...old};delete next[uid];return next;});
    setPeerStatus(old=>{const next={...old};delete next[uid];return next;});
  }
  function cleanup(){
    for(const uid of [...peers.current.keys()])closePeer(uid);
    stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;
    setLocal(null);setRemotes({});setPeerStatus({});setMuted(false);setCameraOff(false);update(null);
  }
  async function media(mode,ticket){
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera and microphone require localhost or an HTTPS connection.');
    const value=await navigator.mediaDevices.getUserMedia({audio:true,video:mode==='video'});
    if(current.current?.ticket!==ticket){value.getTracks().forEach(t=>t.stop());throw Error('Call cancelled.');}
    stream.current=value;setLocal(value);return value;
  }
  const active=(id,uid,p)=>current.current?.id===id&&peers.current.get(uid)===p;
  function send(id,to,type,data){
    const s=socketRef.current;if(s?.connected)s.emit('roomcall:peer',{id,to,type,data},()=>{});
  }
  function mark(uid,status){setPeerStatus(old=>({...old,[uid]:status}));}
  function createPeer(uid,id){
    const pc=new RTCPeerConnection({iceServers:configRef.current?.iceServers||[]});
    const p={pc,candidates:[],queue:Promise.resolve(),timer:null};peers.current.set(uid,p);mark(uid,'Connecting');
    stream.current?.getTracks().forEach(t=>pc.addTrack(t,stream.current));
    pc.onicecandidate=e=>{if(e.candidate&&active(id,uid,p))send(id,uid,'ice',e.candidate.toJSON());};
    pc.ontrack=e=>{if(active(id,uid,p)){const media=e.streams[0]||new MediaStream([e.track]);setRemotes(old=>({...old,[uid]:media}));}};
    pc.onconnectionstatechange=()=>{
      if(!active(id,uid,p))return;
      if(pc.connectionState==='connected'){clearTimeout(p.timer);mark(uid,'Connected');}
      else if(pc.connectionState==='failed'){clearTimeout(p.timer);mark(uid,'Connection Failed');toastRef.current('A participant could not connect. A TURN relay may be needed.');}
      else if(pc.connectionState==='disconnected')mark(uid,'Reconnecting');
    };
    p.timer=setTimeout(()=>{if(active(id,uid,p)&&pc.connectionState!=='connected')mark(uid,'Connection Timeout');},45000);
    return p;
  }
  function queue(p,uid,id,work){
    p.queue=p.queue.then(async()=>{if(active(id,uid,p))await work();}).catch(()=>{if(active(id,uid,p)){mark(uid,'Connection Failed');toastRef.current('A peer connection failed. Check your network or TURN settings.');}});
  }
  function applyRoster(roster){
    const c=current.current;
    if(!c||c.id!==roster.id)return;
    const mine=roster.participants.find(p=>p.userId===userRef.current);
    if(!mine){cleanup();return;}
    if(mine.status!=='joined'){update({...c,...roster});return;}
    const others=roster.participants.filter(p=>p.status==='joined'&&p.userId!==userRef.current);
    const pending=roster.participants.some(p=>p.status==='invited');
    update({...c,...roster,phase:others.length?'active':pending?'ringing':'active'});
    if(!stream.current)return;
    const ids=new Set(others.map(p=>p.userId));
    for(const uid of [...peers.current.keys()])if(!ids.has(uid))closePeer(uid);
    for(const {userId:uid} of others){
      if(peers.current.has(uid))continue;
      const p=createPeer(uid,roster.id);
      // Exactly one offerer per pair, preventing simultaneous offer glare.
      if(userRef.current<uid)queue(p,uid,roster.id,async()=>{
        await p.pc.setLocalDescription(await p.pc.createOffer());
        if(active(roster.id,uid,p))send(roster.id,uid,'offer',p.pc.localDescription.toJSON());
      });
    }
  }
  async function start(to,spaceId,mode,group=false,spaceName='Workspace'){
    if(current.current)return toastRef.current('Leave the current call first.');
    if(!socketRef.current?.connected)return toastRef.current('Real-time connection is offline.');
    const ticket=++sequence.current;
    update({id:null,ticket,spaceId,spaceName,mode,group,phase:'preparing',participants:[]});
    try{
      await media(mode,ticket);
      const r=await request('roomcall:open',{to,spaceId,mode,group});
      if(current.current?.ticket!==ticket){leave(r.call.id);return;}
      update({...r.call,ticket,phase:'ringing'});applyRoster(r.call);
      if(r.unavailable)toastRef.current(r.unavailable+' member(s) already in another call.');
    }catch(e){if(current.current?.ticket===ticket){toastRef.current(e.message||'Could not start the call.');cleanup();}}
  }
  async function accept(){
    const c=current.current;if(c?.phase!=='incoming')return;
    update({...c,phase:'preparing'});
    try{
      await media(c.mode,c.ticket);
      const r=await request('roomcall:accept',{id:c.id});
      if(current.current?.ticket!==c.ticket){leave(c.id);return;}
      applyRoster(r.call);
    }catch(e){if(current.current?.ticket===c.ticket){leave(c.id);toastRef.current(e.message||'Could not join the call.');cleanup();}}
  }
  function end(){leave(current.current?.id);cleanup();}
  useEffect(()=>{
    if(!socket)return;
    const invitation=r=>{
      if(current.current){leave(r.id);return;}
      update({...r,ticket:++sequence.current,phase:'incoming'});
    };
    const roster=r=>applyRoster(r);
    const closed=r=>{if(current.current?.id===r.id){cleanup();toastRef.current(r.reason||'Call Ended');}};
    const peer=({id,from,type,data})=>{
      const c=current.current;
      if(c?.id!==id||!stream.current||!c.participants.some(p=>p.userId===from&&p.status==='joined'))return;
      const p=peers.current.get(from)||createPeer(from,id);
      queue(p,from,id,async()=>{
        if(type==='ice'){if(p.pc.remoteDescription)await p.pc.addIceCandidate(data);else p.candidates.push(data);return;}
        await p.pc.setRemoteDescription(data);
        for(const candidate of p.candidates.splice(0))await p.pc.addIceCandidate(candidate).catch(()=>{});
        if(type==='offer'){
          await p.pc.setLocalDescription(await p.pc.createAnswer());
          if(active(id,from,p))send(id,from,'answer',p.pc.localDescription.toJSON());
        }
      });
    };
    const disconnected=()=>{if(current.current){cleanup();toastRef.current('Connection lost. Call ended.');}};
    const revoked=e=>{if(current.current?.spaceId===e.spaceId){cleanup();toastRef.current('Workspace access revoked.');}};
    socket.on('roomcall:invite',invitation);socket.on('roomcall:roster',roster);socket.on('roomcall:closed',closed);socket.on('roomcall:peer',peer);socket.on('disconnect',disconnected);socket.on('workspace:revoked',revoked);
    return()=>{socket.off('roomcall:invite',invitation);socket.off('roomcall:roster',roster);socket.off('roomcall:closed',closed);socket.off('roomcall:peer',peer);socket.off('disconnect',disconnected);socket.off('workspace:revoked',revoked);cleanup();};
  },[socket]);
  return {call,local,remotes,peerStatus,muted,cameraOff,start,accept,end,
    toggleMute:()=>{const v=!muted;stream.current?.getAudioTracks().forEach(t=>t.enabled=!v);setMuted(v);},
    toggleCamera:()=>{const v=!cameraOff;stream.current?.getVideoTracks().forEach(t=>t.enabled=!v);setCameraOff(v);}
  };
}
