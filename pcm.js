/** Optional mono, uncompressed Float32 live transport (48 kHz ≈ 1.54 Mbps per direction).
 * const pcm = new PCMTransport(context, stream, remote => ..., status => ...);
 * await pcm.start(); pcm.attachChannel(unorderedUnreliableChannel); await pcm.close();
 * attachChannel also starts setup. onRemoteStream fires once the playback graph is ready.
 * Each packet has a 16-byte little-endian header: magic, sampleRate, sequence, frameCount.
 * Audio bytes preserve the captured Float32 samples. Playback uses a bounded ~40ms jitter buffer.
 */
const MAGIC=0x314d4350, FRAMES=960, MAX_BUFFERED_BYTES=16384;
const PROCESSORS=`
class PCMCapture extends AudioWorkletProcessor {
 constructor(){super();this.enabled=false;this.buffer=new Float32Array(960);this.offset=0;this.port.onmessage=e=>{this.enabled=!!e.data;this.offset=0;};}
 process(inputs){const input=inputs[0]?.[0];if(this.enabled&&input){for(let i=0;i<input.length;i++){this.buffer[this.offset++]=input[i];if(this.offset===960){const samples=this.buffer;this.port.postMessage(samples,[samples.buffer]);this.buffer=new Float32Array(960);this.offset=0;}}}return true;}
}
class PCMPlayback extends AudioWorkletProcessor {
 constructor(){super();this.queue=[];this.offset=0;this.frames=0;this.playing=false;this.port.onmessage=e=>{if(e.data==='clear'){this.queue=[];this.offset=0;this.frames=0;this.playing=false;return;}const samples=e.data;if(!(samples instanceof Float32Array))return;this.queue.push(samples);this.frames+=samples.length;while(this.frames>5760&&this.queue.length>1){this.frames-=this.queue[0].length-this.offset;this.queue.shift();this.offset=0;}if(this.frames>=1920)this.playing=true;};}
 process(inputs,outputs){const output=outputs[0][0];output.fill(0);if(!this.playing)return true;for(let i=0;i<output.length;i++){if(!this.queue.length){this.playing=false;break;}output[i]=this.queue[0][this.offset++];this.frames--;if(this.offset===this.queue[0].length){this.queue.shift();this.offset=0;}}return true;}
}
registerProcessor('podroom-pcm-capture',PCMCapture);registerProcessor('podroom-pcm-playback',PCMPlayback);`;
const modules=new WeakMap();
function install(context){if(!modules.has(context)){modules.set(context,(async()=>{const url=URL.createObjectURL(new Blob([PROCESSORS],{type:'text/javascript'}));try{await context.audioWorklet.addModule(url);}finally{URL.revokeObjectURL(url);}})());}return modules.get(context);}

export class PCMTransport {
 constructor(audioContext,localStream,onRemoteStream=()=>{},onStatus=()=>{}){
  this.context=audioContext;this.localStream=localStream;this.onRemoteStream=onRemoteStream;this.onStatus=onStatus;this.sequence=0;this.lastSequence=null;this.closed=false;this.enabled=true;this.dropped=0;
 }
 async start(){
  if(this.closed)throw new Error('PCM接続は終了しています');
  if(this.ready)return this.ready;
  this.ready=(async()=>{
   await install(this.context);if(this.closed)return;
   this.source=this.context.createMediaStreamSource(this.localStream);
   this.capture=new AudioWorkletNode(this.context,'podroom-pcm-capture');
   this.playback=new AudioWorkletNode(this.context,'podroom-pcm-playback',{numberOfInputs:0,outputChannelCount:[1]});
   this.silent=this.context.createGain();this.silent.gain.value=0;
   this.destination=this.context.createMediaStreamDestination();
   this.source.connect(this.capture);this.capture.connect(this.silent);this.silent.connect(this.context.destination);this.playback.connect(this.destination);
   this.capture.port.onmessage=e=>this.send(e.data);
   this.onRemoteStream(this.destination.stream);this.syncEnabled();
  })();
  return this.ready;
 }
 attachChannel(channel){
  if(this.closed)throw new Error('PCM接続は終了しています');
  this.detachChannel();this.channel=channel;channel.binaryType='arraybuffer';
  this.handlers={open:()=>{this.syncEnabled();this.onStatus('PCM接続済み');},close:()=>{this.syncEnabled();this.onStatus('PCM接続終了');},error:()=>this.onStatus('PCM接続エラー'),message:e=>this.receive(e.data)};
  for(const [name,handler]of Object.entries(this.handlers))channel.addEventListener(name,handler);
  const ready=this.start();ready.then(()=>{if(channel.readyState==='open'){this.syncEnabled();this.onStatus('PCM接続済み');}}).catch(error=>this.onStatus(error.message));return ready;
 }
 setEnabled(enabled){this.enabled=!!enabled;this.syncEnabled();if(!enabled)this.playback?.port.postMessage('clear');}
 syncEnabled(){this.capture?.port.postMessage(!this.closed&&this.enabled&&this.channel?.readyState==='open');}
 send(samples){
  const channel=this.channel;if(this.closed||!this.enabled||channel?.readyState!=='open')return;
  const sequence=this.sequence++>>>0;
  if(channel.bufferedAmount>MAX_BUFFERED_BYTES){this.dropped++;if(this.dropped===1||this.dropped%50===0)this.onStatus('回線混雑によりPCM音声を一部スキップ');return;}
  const packet=new ArrayBuffer(16+samples.length*4),view=new DataView(packet);
  view.setUint32(0,MAGIC,true);view.setUint32(4,this.context.sampleRate,true);view.setUint32(8,sequence,true);view.setUint32(12,samples.length,true);
  for(let i=0;i<samples.length;i++)view.setFloat32(16+i*4,samples[i],true);
  try{channel.send(packet);}catch{this.onStatus('PCM送信に失敗しました');}
 }
 receive(packet){
  if(this.closed||!this.enabled||!(packet instanceof ArrayBuffer)||packet.byteLength<16||packet.byteLength>8192)return;
  const view=new DataView(packet),rate=view.getUint32(4,true),sequence=view.getUint32(8,true),frames=view.getUint32(12,true);
  if(view.getUint32(0,true)!==MAGIC||frames!==FRAMES||packet.byteLength!==16+frames*4)return;
  if(rate!==this.context.sampleRate){if(!this.rateError){this.rateError=true;this.onStatus('PCMのサンプルレートが一致しません。両者を48kHzにしてください');}return;}
  if(this.lastSequence!==null){const delta=(sequence-this.lastSequence)>>>0;if(delta===0||delta>0x7fffffff)return;if(delta>6)this.playback?.port.postMessage('clear');else for(let i=1;i<delta;i++){const silence=new Float32Array(FRAMES);this.playback?.port.postMessage(silence,[silence.buffer]);}}
  this.lastSequence=sequence;const samples=new Float32Array(frames);for(let i=0;i<frames;i++)samples[i]=view.getFloat32(16+i*4,true);
  this.playback?.port.postMessage(samples,[samples.buffer]);
 }
 detachChannel(){if(this.channel&&this.handlers)for(const [name,handler]of Object.entries(this.handlers))this.channel.removeEventListener(name,handler);this.channel=null;this.handlers=null;this.lastSequence=null;this.syncEnabled();}
 async close(){if(this.closed)return;this.closed=true;this.detachChannel();await this.ready?.catch(()=>{});for(const node of [this.source,this.capture,this.playback,this.silent])node?.disconnect();this.capture?.port.close();this.playback?.port.close();this.destination?.stream.getTracks().forEach(track=>track.stop());}
}
