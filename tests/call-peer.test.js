import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCallPeer} from '../src/call-peer.js';
import {callIceConfig,publicIceServers} from '../server/ice-config.js';

test('TURN config accepts multiple transports, preserves legacy single URL, and withholds incomplete credentials',()=>{
  const env={TURN_URL:'turns:example.test:443?transport=tcp',TURN_USERNAME:'test-user',TURN_CREDENTIAL:'test-only'};
  assert.equal(callIceConfig(env).turnConfigured,true);
  assert.equal(callIceConfig(env).iceServers[1].urls,env.TURN_URL);
  const list='turn:example.test:80, turn:example.test:80?transport=tcp,turn:example.test:443,turns:example.test:443?transport=tcp';
  const multi=callIceConfig({...env,TURN_URLS:list});
  assert.equal(multi.turnUrlCount,4);
  assert.equal(multi.callTransportVersion,2);
  assert.deepEqual(multi.iceServers[1].urls,list.split(',').map(s=>s.trim()));
  assert.equal(callIceConfig({...env,TURN_CREDENTIAL:''}).turnConfigured,false);
  assert.equal(callIceConfig({...env,TURN_URLS:'https://example.test'}).turnConfigured,false);
  assert.deepEqual(publicIceServers(),[{urls:'stun:stun.l.google.com:19302'}]);
});

class FakePeer {
  static instances=[];
  constructor(config){
    this.config=config;this.connectionState='new';this.signalingState='stable';
    this.remoteDescription=null;this.candidates=[];this.closed=false;
    FakePeer.instances.push(this);
  }
  addTrack(){}
  async createOffer(){return {type:'offer',sdp:'v=0\r\na=ice-ufrag:offer\r\n'};}
  async createAnswer(){return {type:'answer',sdp:'v=0\r\na=ice-ufrag:answer\r\n'};}
  async setLocalDescription(desc){
    this.localDescription={...desc,toJSON:()=>({...desc})};
    this.signalingState=desc.type==='offer'?'have-local-offer':'stable';
  }
  async setRemoteDescription(desc){
    this.remoteDescription=desc;this.signalingState=desc.type==='offer'?'have-remote-offer':'stable';
  }
  async addIceCandidate(candidate){assert.ok(this.remoteDescription);this.candidates.push(candidate);}
  state(value){this.connectionState=value;this.onconnectionstatechange?.();}
  close(){this.closed=true;}
}
const wait=()=>new Promise(r=>setImmediate(r));

test('early candidates are retained, a failed attempt retries relay-only, stale candidates and answers are ignored',async t=>{
  FakePeer.instances=[];
  const signals=[],statuses=[],remotes=[],failures=[];
  const peer=createCallPeer({
    offerer:true,iceServers:[{urls:['turn:example.test:80','turns:example.test:443?transport=tcp'],username:'test',credential:'test'}],
    stream:{getTracks:()=>[]},PeerConnection:FakePeer,
    send:async(type,data)=>{signals.push({type,data});},onStatus:s=>statuses.push(s),
    onRemote:x=>remotes.push(x),onFailure:x=>failures.push(x)
  });
  t.after(()=>peer.close());
  await peer.start();
  const first=FakePeer.instances[0];
  assert.equal(first.config.iceTransportPolicy,'all');
  assert.equal(signals[0].data.generation,1);
  await peer.receive('ice',{candidate:'early',generation:1});assert.equal(first.candidates.length,0);
  await peer.receive('answer',{type:'answer',sdp:'a1',generation:1});
  assert.equal(first.candidates[0].candidate,'early');
  first.state('failed');await wait();
  const second=FakePeer.instances[1];
  assert.equal(first.closed,true);assert.equal(second.config.iceTransportPolicy,'relay');
  assert.equal(signals.findLast(s=>s.type==='offer').data.generation,2);
  assert.equal(signals.findLast(s=>s.type==='offer').data.relayOnly,true);
  await peer.receive('answer',{type:'answer',sdp:'old',generation:1});assert.equal(second.remoteDescription,null);
  await peer.receive('ice',{candidate:'stale',generation:1});
  await peer.receive('ice',{candidate:'new',generation:2});
  await peer.receive('answer',{type:'answer',sdp:'a2',generation:2});
  assert.deepEqual(second.candidates,[{candidate:'new'}]);
  second.state('connected');assert.equal(statuses.at(-1),'Connected');
  assert.equal(failures.length,0);
  // A retry from the remote peer is honored even if local UI says connected.
  await peer.receive('retry',{generation:2});
  const third=FakePeer.instances[2];assert.equal(second.closed,true);
  assert.equal(third.config.iceTransportPolicy,'relay');
  await peer.receive('retry',{generation:2});assert.equal(FakePeer.instances.length,3);
  third.state('failed');assert.equal(statuses.at(-1),'Connection Failed');
  assert.deepEqual(failures,[true]);
});

test('answerer queues candidates before the offer, follows recovery generation, and requests retry only when needed',async t=>{
  FakePeer.instances=[];
  const signals=[],statuses=[];
  const peer=createCallPeer({
    offerer:false,iceServers:[{urls:'turns:example.test:443?transport=tcp',username:'test',credential:'test'}],
    stream:{getTracks:()=>[]},PeerConnection:FakePeer,send:async(type,data)=>signals.push({type,data}),
    onStatus:s=>statuses.push(s),onRemote:()=>{},onFailure:()=>{}
  });
  t.after(()=>peer.close());
  await peer.start();
  await peer.receive('ice',{candidate:'before-offer',generation:1});
  assert.equal(FakePeer.instances.length,0);
  await peer.receive('offer',{type:'offer',sdp:'o1',generation:1,relayOnly:false});
  const first=FakePeer.instances[0];
  assert.deepEqual(first.candidates,[{candidate:'before-offer'}]);
  assert.equal(signals.at(-1).type,'answer');
  first.state('failed');await wait();
  assert.deepEqual(signals.at(-1),{type:'retry',data:{generation:1}});
  await peer.receive('offer',{type:'offer',sdp:'o2',generation:2,relayOnly:true});
  const second=FakePeer.instances[1];
  assert.equal(second.config.iceTransportPolicy,'relay');assert.equal(first.closed,true);
  assert.equal(signals.at(-1).data.generation,2);
  second.state('connected');assert.equal(statuses.at(-1),'Connected');
  await peer.receive('offer',{type:'offer',sdp:'late',generation:1});
  assert.equal(FakePeer.instances.length,2);
});
