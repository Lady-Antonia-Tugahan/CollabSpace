import {useEffect,useRef,useState} from 'react';
import {createCallPeer} from './call-peer';

// One local media stream and one recoverable transport per accepted participant.
export function useCall(socket,_config,toast,userId){
  const [call,setCall]=useState(null),[local,setLocal]=useState(null),[remotes,setRemotes]=useState({}),[peerStatus,setPeerStatus]=useState({});
  const [muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false);
  const current=useRef(null),stream=useRef(null),network=useRef(null),peers=useRef(new Map()),inbox=useRef([]),sequence=useRef(0);
  const socketRef=useRef(socket),toastRef=useRef(toast),userRef=useRef(userId);
  socketRef.current=socket;toastRef.current=toast;userRef.current=userId;
  function update(value){current.current=value;setCall(value);}
  function request(event,data){
    return new Promise((resolve,reject)=>{
      const s=socketRef.current;if(!s?.connected)return reject(Error('Real-time connection is offline.'));
      s.timeout(10000).emit(event,data,(err,result)=>err?reject(Error('The call server did not respond.')):result?.ok?resolve(result):reject(Error(result?.error||'Call request failed.')));
    });
  }
  function leave(id){if(id&&socketRef.current?.connected)socketRef.current.emit('roomcall:leave',{id},()=>{});}
  function closePeer(uid){
    const peer=peers.current.get(uid);if(peer){peer.close();peers.current.delete(uid);}
    setRemotes(old=>{const next={...old};delete next[uid];return next;});
    setPeerStatus(old=>{const next={...old};delete next[uid];return next;});
  }
  function cleanup(){
    for(const uid of [...peers.current.keys()])closePeer(uid);
    stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;
    network.current=null;inbox.current=[];
    setLocal(null);setRemotes({});setPeerStatus({});setMuted(false);setCameraOff(false);update(null);
  }
  async function prepareNetwork(ticket){
    // Always refresh authenticated TURN settings before starting or accepting.
    // Never silently create a STUN-only peer if the authenticated request fails.
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),8000);
    try{
      const response=await fetch('/api/ice',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
      if(!response.ok)throw Error('Could not load call network settings. Sign in again and retry.');
      const config=await response.json();
      if(!Array.isArray(config.iceServers)||!config.iceServers.length)throw Error('Call network settings are unavailable.');
      if(current.current?.ticket!==ticket)throw Error('Call cancelled.');
      network.current=config.iceServers;
    }catch(e){
      if(e.name==='AbortError')throw Error('Call network settings timed out. Try again.');
      throw e;
    }finally{clearTimeout(timeout);}
  }
  async function media(mode,ticket){
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera and microphone require localhost or an HTTPS connection.');
    if(current.current?.ticket!==ticket)throw Error('Call cancelled.');
    const value=await navigator.mediaDevices.getUserMedia({audio:true,video:mode==='video'});
    if(current.current?.ticket!==ticket){value.getTracks().forEach(t=>t.stop());throw Error('Call cancelled.');}
    stream.current=value;setLocal(value);return value;
  }
  function createPeer(uid,id){
    const active=()=>current.current?.id===id&&peers.current.get(uid)===peer;
    const peer=createCallPeer({
      offerer:userRef.current<uid,iceServers:network.current||[],stream:stream.current,
      send:(type,data)=>request('roomcall:peer',{id,to:uid,type,data}),
      onStatus:status=>{if(active())setPeerStatus(old=>({...old,[uid]:status}));},
      onRemote:media=>{if(active())setRemotes(old=>({...old,[uid]:media}));},
      onFailure:turnReady=>{if(active())toastRef.current(turnReady?'A participant could not connect after direct and TURN recovery attempts. Check relay diagnostics on both devices.':'Connection failed. A TURN relay is not configured.');}
    });
    peers.current.set(uid,peer);peer.start();
    return peer;
  }
  function flushInbox(){
    const c=current.current;
    if(!c?.id||!stream.current||!network.current)return;
    const joined=c.participants.some(p=>p.userId===userRef.current&&p.status==='joined');
    if(!joined)return;
    const remaining=[];
    for(const packet of inbox.current){
      if(packet.id!==c.id)continue;
      if(!c.participants.some(p=>p.userId===packet.from&&p.status==='joined')){
        if(c.participants.some(p=>p.userId===packet.from&&p.status==='invited'))remaining.push(packet);
        continue;
      }
      const peer=peers.current.get(packet.from)||createPeer(packet.from,c.id);
      peer.receive(packet.type,packet.data);
    }
    inbox.current=remaining;
  }
  function applyRoster(roster){
    const c=current.current;
    if(!c||c.id!==roster.id)return;
    if((roster.revision??0)<(c.revision??0))return;
    const mine=roster.participants.find(p=>p.userId===userRef.current);
    if(!mine){cleanup();return;}
    if(mine.status!=='joined'){update({...c,...roster});return;}
    const others=roster.participants.filter(p=>p.status==='joined'&&p.userId!==userRef.current);
    const pending=roster.participants.some(p=>p.status==='invited');
    update({...c,...roster,phase:others.length?'active':pending?'ringing':'active'});
    if(!stream.current||!network.current)return;
    const ids=new Set(others.map(p=>p.userId));
    for(const uid of [...peers.current.keys()])if(!ids.has(uid))closePeer(uid);
    for(const {userId:uid} of others)if(!peers.current.has(uid))createPeer(uid,roster.id);
    flushInbox();
  }
  async function start(to,spaceId,mode,group=false,spaceName='Workspace'){
    if(current.current)return toastRef.current('Leave the current call first.');
    if(!socketRef.current?.connected)return toastRef.current('Real-time connection is offline.');
    const ticket=++sequence.current;
    update({id:null,ticket,spaceId,spaceName,mode,group,phase:'preparing',participants:[]});
    try{
      await prepareNetwork(ticket);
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
      await prepareNetwork(c.ticket);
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
    const peer=packet=>{
      const c=current.current;
      if(!c||c.id&&c.id!==packet.id)return;
      // An authenticated peer can signal before the local roster or media is
      // ready. Retain early messages server-validated for this call only.
      if(c.id===packet.id&&stream.current&&network.current&&
        c.participants.some(p=>p.userId===userRef.current&&p.status==='joined')&&
        c.participants.some(p=>p.userId===packet.from&&p.status==='joined')){
        const transport=peers.current.get(packet.from)||createPeer(packet.from,packet.id);
        transport.receive(packet.type,packet.data);
      }else if(inbox.current.length<256)inbox.current.push(packet);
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
