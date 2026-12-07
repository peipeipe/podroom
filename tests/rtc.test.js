import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {StudioConnection} from '../rtc.js';

class FakePeer extends EventEmitter {
  constructor(id, options) {
    super();
    this.id = id || 'guest';
    this.options = options;
    setTimeout(() => this.emit('open', this.id), 0);
  }
  destroy() {}
}
class FakeConnection extends EventEmitter {
  constructor(peer = 'guest') {
    super();
    this.peer = peer;
    this.open = true;
    this.sent = [];
    this.dataChannel = {bufferedAmount:0};
  }
  send(value) {
    this.sent.push(value);
    if (value.kind === 'file-end') queueMicrotask(() => this.emit('data', {kind:'file-ack',id:value.id}));
  }
  close() { this.open = false; this.emit('close'); }
}
function globals() {
  globalThis.Peer = FakePeer;
  globalThis.location = {href:'https://studio.example/'};
  globalThis.localStorage = {getItem:() => null};
}
async function authenticated(callbacks = {}) {
  globals();
  const studio = new StudioConnection(callbacks);
  const invite = await studio.host({});
  const connection = new FakeConnection();
  studio.peer.emit('connection', connection);
  connection.emit('data', {kind:'auth',key:studio.key});
  return {studio,connection,invite};
}

test('invitation contains random room and secret; authentication gates media and messages', async t => {
  globals();
  const messages = [];
  const studio = new StudioConnection({onMessage:message => messages.push(message)});
  t.after(() => studio.close());
  const invite = new URL(await studio.host({audio:true}));
  const params = new URLSearchParams(invite.hash.slice(1));
  assert.match(params.get('room'), /^podroom-[a-f0-9]{48}$/);
  assert.match(params.get('key'), /^[a-f0-9]{48}$/);
  const rogueCall = {peer:'untrusted',close(){this.closed=true;}};
  studio.peer.emit('call', rogueCall);
  assert.equal(rogueCall.closed,true);
  assert.equal(studio.send({type:'record-start'}),false);
  const rejected = new FakeConnection('untrusted');
  studio.peer.emit('connection',rejected);
  rejected.emit('data',{kind:'app',data:{type:'record-start'}});
  assert.equal(rejected.open,false);
  assert.equal(messages.length,0);
  const connection = new FakeConnection('trusted');
  studio.peer.emit('connection',connection);
  connection.emit('data',{kind:'auth',key:params.get('key')});
  assert.equal(studio.authorized,'trusted');
  const call = new EventEmitter();
  call.peer='trusted';
  call.answer=(stream,options)=>{call.answered=stream;call.options=options;};
  call.close=()=>{};
  studio.peer.emit('call',call);
  assert.deepEqual(call.answered,{audio:true});
  const sdp='v=0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=0\r\na=ptime:20\r\n';
  const tuned=call.options.sdpTransform(sdp);
  assert.match(tuned,/maxaveragebitrate=510000/);
  assert.match(tuned,/useinbandfec=1/);
  assert.match(tuned,/a=ptime:10\r\n/);
  assert.equal(studio.send({type:'record-start'}),true);
  connection.emit('data',{kind:'app',data:{type:'record-stop'}});
  assert.deepEqual(messages,[{type:'record-stop'}]);
  const third = new FakeConnection('third');
  studio.peer.emit('connection',third);
  third.emit('open');
  assert.equal(third.open,false);
});

test('WAV transfer waits for backpressure then sends <=16KiB chunks and acknowledgement', async t => {
  const {studio,connection}=await authenticated();
  t.after(()=>studio.close());
  connection.dataChannel.bufferedAmount=300000;
  const content=Uint8Array.from({length:40000},(_,i)=>i%251);
  const transfer=studio.sendFile(new Blob([content],{type:'audio/wav'}),{recordId:'session'});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(connection.sent.filter(message=>message.kind==='file-start').length,0);
  connection.dataChannel.bufferedAmount=0;
  await transfer;
  const start=connection.sent.find(message=>message.kind==='file-start');
  const chunks=connection.sent.filter(message=>message.kind==='file-chunk');
  assert.equal(start.size,40000);
  assert.deepEqual(start.meta,{recordId:'session'});
  assert.equal(chunks.length,3);
  assert.ok(chunks.every(chunk=>chunk.data.byteLength<=16384));
  assert.deepEqual(chunks.map(chunk=>chunk.index),[0,1,2]);
  const joined=new Uint8Array(await new Blob(chunks.map(chunk=>chunk.data)).arrayBuffer());
  assert.deepEqual(joined,content);
  assert.equal(studio.acks.size,0);
});

test('receiver reconstructs original bytes and rejects oversized or malformed transfers', async t => {
  const files=[];
  const {studio,connection}=await authenticated({onFile:(blob,meta)=>files.push({blob,meta})});
  t.after(()=>studio.close());
  await studio.receive({kind:'file-start',id:'huge',size:1024**3+1});
  assert.equal(studio.incoming.size,0);
  await studio.receive({kind:'file-start',id:'good',size:3,type:'audio/wav',meta:{recordId:'rec'}});
  await studio.receive({kind:'file-chunk',id:'good',index:0,data:new Uint8Array([1,2,3]).buffer});
  await studio.receive({kind:'file-end',id:'good'});
  assert.equal(files.length,1);
  assert.deepEqual(new Uint8Array(await files[0].blob.arrayBuffer()),new Uint8Array([1,2,3]));
  assert.equal(files[0].blob.type,'audio/wav');
  assert.deepEqual(files[0].meta,{recordId:'rec'});
  assert.ok(connection.sent.some(message=>message.kind==='file-ack'&&message.id==='good'));
  await studio.receive({kind:'file-start',id:'bad',size:2});
  await studio.receive({kind:'file-chunk',id:'bad',index:0,data:new Uint8Array(3).buffer});
  assert.equal(studio.incoming.size,0);
  assert.equal(files.length,1);
});

test('disconnect rejects a pending transfer and clears host reservation', async t => {
  const {studio,connection}=await authenticated();
  t.after(()=>studio.close());
  connection.send=value=>connection.sent.push(value); // no receiver ACK
  const pending=studio.sendFile(new Blob(['original wav']));
  const rejected=assert.rejects(pending,/接続が切れました/);
  while (!connection.sent.some(message=>message.kind==='file-end')) await new Promise(resolve=>setTimeout(resolve,1));
  connection.close();
  await rejected;
  assert.equal(studio.authorized,null);
  assert.equal(studio.conn,null);
  assert.equal(studio.acks.size,0);
});
