// Ephemeral, authenticated small-room WebRTC signaling. No audio/video goes
// through Socket.IO; only peers in an accepted call may exchange SDP/ICE.
import {randomUUID} from 'node:crypto';
export const MAX_CALL_PARTICIPANTS=8;
const INVITE_TTL=45000;

export function createRoomCalls({io,spaceBy,hasMember,validSocket,memberUser,isActive=s=>!!s&&(s.status||'active')==='active'}){
  const calls=new Map(), reservations=new Map();
  const socketFor=id=>io.sockets.sockets.get(id);
  const validInRoom=(s,sid)=>!!s?.connected&&validSocket(s)&&s.rooms.has('space:'+sid)&&isActive(spaceBy(sid))&&hasMember(spaceBy(sid),s.data.uid);
  const roomSockets=sid=>[...(io.sockets.adapter.rooms.get('space:'+sid)||[])].map(socketFor).filter(s=>validInRoom(s,sid));
  const present=sid=>[...new Set(roomSockets(sid).map(s=>s.data.uid))];
  const peerData=(c)=>({id:c.id,spaceId:c.spaceId,spaceName:c.spaceName,group:c.group,mode:c.mode,hostId:c.hostId,revision:c.revision,participants:[...c.participants.values()].map(p=>({userId:p.uid,name:p.name,initials:p.initials,color:p.color,status:p.status}))});
  function emitTo(p,event,data){for(const sid of p.sockets){socketFor(sid)?.emit(event,data);}}
  function publish(c){
    c.revision++;
    const data=peerData(c);
    for(const p of c.participants.values())if(p.status==='joined'||p.status==='invited')emitTo(p,'roomcall:roster',data);
  }
  function forget(c,p,reason){
    if(reservations.get(p.uid)===c.id)reservations.delete(p.uid);
    emitTo(p,'roomcall:closed',{id:c.id,reason});
    c.participants.delete(p.uid);
  }
  function finish(c,reason){
    if(!calls.has(c.id))return;
    clearTimeout(c.timer);calls.delete(c.id);
    for(const p of [...c.participants.values()])forget(c,p,reason);
  }
  function settle(c){
    if(!calls.has(c.id))return;
    const joined=[...c.participants.values()].filter(p=>p.status==='joined');
    const pending=[...c.participants.values()].some(p=>p.status==='invited');
    if(!joined.length||(!pending&&joined.length<2)){finish(c,'Call Ended');return;}
    if(!pending)clearTimeout(c.timer);
    publish(c);
  }
  function removeSocket(socket,spaceId){
    const c=calls.get(reservations.get(socket.data.uid));
    if(!c||spaceId&&c.spaceId!==spaceId)return;
    const p=c.participants.get(socket.data.uid);
    if(!p?.sockets.has(socket.id))return;
    socket.emit('roomcall:closed',{id:c.id,reason:'Left Workspace'});p.sockets.delete(socket.id);
    if(!p.sockets.size){forget(c,p,'Participant Left');settle(c);}
  }
  function revoke(spaceId,uid){
    const c=calls.get(reservations.get(uid));
    if(c?.spaceId===spaceId){const p=c.participants.get(uid);if(p){forget(c,p,'Workspace Access Revoked');settle(c);}}
  }
  const getParticipant=(socket,id)=>{const c=calls.get(id),p=c?.participants.get(socket.data.uid);return c&&p&&validInRoom(socket,c.spaceId)&&p.sockets.has(socket.id)?{c,p}:null};
  const error=(ack,message)=>ack({ok:false,error:message});
  const wrap=(socket,fn)=>(packet,ack)=>{
    if(typeof ack!=='function')ack=()=>{};
    if(!validSocket(socket)){error(ack,'Session Expired');socket.disconnect(true);return;}
    if(!packet||typeof packet!=='object')return error(ack,'Invalid call request.');
    fn(packet,ack);
  };
  function register(socket){
    const uid=socket.data.uid;
    socket.on('roomcall:open',wrap(socket,(packet,ack)=>{
      const {spaceId,mode,group,to}=packet;
      if(typeof spaceId!=='string'||!validInRoom(socket,spaceId)||!['audio','video'].includes(mode)||typeof group!=='boolean')return error(ack,'Join the workspace before starting a call.');
      if(reservations.has(uid))return error(ack,'You are already in a call.');
      // Group selection is derived on the server, not from a client-supplied list.
      const people=roomSockets(spaceId).filter(s=>s.data.uid!==uid);
      const available=[...new Set(people.map(s=>s.data.uid))];
      if(group&&available.length+1>MAX_CALL_PARTICIPANTS)return error(ack,'Group calls support up to '+MAX_CALL_PARTICIPANTS+' people, including you.');
      const targets=(group?available:available.filter(v=>v===to)).filter(v=>!reservations.has(v));
      if(!targets.length)return error(ack,'No available members are currently in this room.');
      const c={id:randomUUID(),spaceId,spaceName:spaceBy(spaceId).name,hostId:uid,group,mode,revision:0,participants:new Map(),timer:null};
      function add(u,sockets,status){
        const person=memberUser(u);
        c.participants.set(u,{uid:u,name:person.name,initials:person.name.split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join(''),color:person.color,status,sockets:new Set(sockets)});
        reservations.set(u,c.id);
      }
      add(uid,[socket.id],'joined');
      for(const target of targets)add(target,people.filter(s=>s.data.uid===target).map(s=>s.id),'invited');
      calls.set(c.id,c);
      c.timer=setTimeout(()=>{for(const p of [...c.participants.values()])if(p.status==='invited')forget(c,p,'Invitation Expired');settle(c);},INVITE_TTL);
      c.timer.unref();
      ack({ok:true,call:peerData(c),unavailable:group?available.length-targets.length:0});
      for(const p of c.participants.values())if(p.status==='invited')emitTo(p,'roomcall:invite',peerData(c));
      publish(c);
    }));
    socket.on('roomcall:accept',wrap(socket,(packet,ack)=>{
      const match=getParticipant(socket,packet.id);
      if(!match||match.p.status!=='invited')return error(ack,'This invitation is no longer available.');
      const {c,p}=match;
      for(const sid of p.sockets)if(sid!==socket.id)socketFor(sid)?.emit('roomcall:closed',{id:c.id,reason:'Accepted in Another Tab'});
      p.sockets=new Set([socket.id]);p.status='joined';
      ack({ok:true,call:peerData(c)});settle(c);
    }));
    socket.on('roomcall:leave',wrap(socket,(packet,ack)=>{
      const match=getParticipant(socket,packet.id);
      if(!match)return error(ack,'Call already ended.');
      forget(match.c,match.p,'Left Call');ack({ok:true});settle(match.c);
    }));
    socket.on('roomcall:peer',wrap(socket,(packet,ack)=>{
      const match=getParticipant(socket,packet.id);
      const types=['offer','answer','ice','retry'];
      if(!match||match.p.status!=='joined'||!types.includes(packet.type)||typeof packet.to!=='string'||packet.to===uid||!packet.data||typeof packet.data!=='object')return error(ack,'Not an accepted call participant.');
      const target=match.c.participants.get(packet.to);
      if(target?.status!=='joined'||!validInRoom(socketFor([...target.sockets][0]),match.c.spaceId))return error(ack,'Participant is unavailable.');
      if(packet.data.generation!==undefined&&(!Number.isInteger(packet.data.generation)||packet.data.generation<1||packet.data.generation>3))return error(ack,'Invalid peer generation.');
      if(packet.type==='retry'){
        if(Object.keys(packet.data).some(key=>key!=='generation'))return error(ack,'Invalid retry request.');
        if(uid<packet.to)return error(ack,'Only the answering peer may request recovery.');
      }
      else if(packet.type==='ice'){if(typeof packet.data.candidate!=='string'||packet.data.candidate.length>8192)return error(ack,'Invalid ICE candidate.');}
      else if(packet.data.type!==packet.type||typeof packet.data.sdp!=='string'||packet.data.sdp.length>100000)return error(ack,'Invalid session description.');
      if(packet.data.relayOnly!==undefined&&typeof packet.data.relayOnly!=='boolean')return error(ack,'Invalid relay preference.');
      emitTo(target,'roomcall:peer',{id:match.c.id,from:uid,type:packet.type,data:packet.data});
      ack({ok:true});
    }));
  }
  // Eject expired sessions even when an ongoing call is not sending signaling.
  const sweep=setInterval(()=>{for(const c of [...calls.values()]){for(const p of [...c.participants.values()]){for(const sid of [...p.sockets])if(!validInRoom(socketFor(sid),c.spaceId)){socketFor(sid)?.emit('roomcall:closed',{id:c.id,reason:'Session or Workspace Access Expired'});p.sockets.delete(sid);}if(!p.sockets.size)forget(c,p,'Participant Unavailable');}settle(c);}},15000);
  sweep.unref();
  return {register,removeSocket,revoke,present,endSpace:sid=>{for(const c of [...calls.values()])if(c.spaceId===sid)finish(c,'Project Closed');},close:()=>{clearInterval(sweep);for(const c of [...calls.values()])finish(c,'Server Restarting');}};
}
