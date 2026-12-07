/** Browser PCM audio engine. Recorded samples precede monitor gains; exports are 16-bit PCM WAV.
 * const engine = new AudioEngine(); await engine.init(stream); await engine.addRemote(stream);
 * await engine.startRecording(); const tracks = await engine.stopRecording();
 * renderMix(tracks, {start,end,cuts:[[from,to]],gains:{local:1,remote:1},fadeIn:.01,fadeOut:.01})
 * returns an AudioBuffer. encodeWav(AudioBuffer | {sampleRate, channels:[Float32Array]}) returns Blob.
 */
const WORKLET = `class PCMRecorder extends AudioWorkletProcessor {
 constructor(){super();this.active=false;this.buffer=new Float32Array(8192);this.offset=0;this.port.onmessage=e=>{if(e.data==='stop'){this.flush();this.active=false;this.port.postMessage({stopped:true});}else{this.offset=0;this.active=e.data==='start';}};}
 flush(){if(this.offset){const samples=this.buffer.slice(0,this.offset);this.port.postMessage({samples},[samples.buffer]);this.offset=0;}}
 process(inputs){if(this.active){const input=inputs[0]?.[0];const count=input?.length||128;for(let i=0;i<count;i++){this.buffer[this.offset++]=input?input[i]:0;if(this.offset===this.buffer.length)this.flush();}}return true;}
}registerProcessor('pcm-recorder',PCMRecorder);`;

const dbPromise = typeof indexedDB !== 'undefined' ? new Promise((resolve,reject)=>{
 const req=indexedDB.open('podroom-recordings',1);
 req.onupgradeneeded=()=>req.result.createObjectStore('chunks',{keyPath:['session','track','index']});
 req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
}) : Promise.resolve(null);

async function persistChunk(chunk){const db=await dbPromise;if(!db)return;await new Promise((resolve,reject)=>{const tx=db.transaction('chunks','readwrite');tx.objectStore('chunks').put(chunk);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
export async function recoverRecording(session){const db=await dbPromise;if(!db)return [];const rows=await new Promise((resolve,reject)=>{const req=db.transaction('chunks').objectStore('chunks').getAll();req.onsuccess=()=>resolve(req.result.filter(r=>r.session===session));req.onerror=()=>reject(req.error);});const groups=new Map();for(const row of rows){if(!groups.has(row.track))groups.set(row.track,[]);groups.get(row.track).push(row);}return [...groups].map(([id,chunks])=>{chunks.sort((a,b)=>a.index-b.index);const samples=concat(chunks.map(c=>c.samples));return {id,name:chunks[0].name,sampleRate:chunks[0].sampleRate,samples,duration:samples.length/chunks[0].sampleRate};});}
export async function deleteRecording(session){const db=await dbPromise;if(!db)return;await new Promise((resolve,reject)=>{const tx=db.transaction('chunks','readwrite');const req=tx.objectStore('chunks').openCursor();req.onsuccess=()=>{const cursor=req.result;if(cursor){if(cursor.value.session===session)cursor.delete();cursor.continue();}};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
function concat(chunks){const samples=new Float32Array(chunks.reduce((n,c)=>n+c.length,0));let offset=0;for(const chunk of chunks){samples.set(chunk,offset);offset+=chunk.length;}return samples;}

export class AudioEngine {
 constructor(){this.tracks=new Map();this.recording=false;this.pending=new Set();this.storageError=null;this.session=null;}
 async init(stream){if(!this.context){this.context=new AudioContext({sampleRate:48000,latencyHint:'interactive'});const url=URL.createObjectURL(new Blob([WORKLET],{type:'text/javascript'}));try{await this.context.audioWorklet.addModule(url);}finally{URL.revokeObjectURL(url);}this.silent=this.context.createGain();this.silent.gain.value=0;this.silent.connect(this.context.destination);}await this.context.resume();if(stream)await this.addTrack('local',stream,'あなた',false);return this;}
 async addRemote(stream){return this.addTrack('remote',stream,'ゲスト',true);}
 async addTrack(id,stream,name=id,monitor=false){if(this.recording)throw new Error('収録中は音声トラックを追加できません');this.removeTrack(id);const source=this.context.createMediaStreamSource(stream),gain=this.context.createGain(),analyser=this.context.createAnalyser(),recorder=new AudioWorkletNode(this.context,'pcm-recorder');analyser.fftSize=1024;source.connect(gain);gain.connect(analyser);if(monitor)gain.connect(this.context.destination);source.connect(recorder);recorder.connect(this.silent);const track={id,name,source,gain,analyser,recorder,stream,chunks:[],index:0,meter:new Float32Array(analyser.fftSize)};recorder.port.onmessage=({data})=>{if(data.stopped){track.stopResolve?.();return;}if(!data.samples)return;track.chunks.push(data.samples);const task=persistChunk({session:this.session,track:id,name,sampleRate:this.context.sampleRate,index:track.index++,samples:data.samples}).catch(error=>{this.storageError=error;}).finally(()=>this.pending.delete(task));this.pending.add(task);};this.tracks.set(id,track);return track;}
 removeTrack(id){const track=this.tracks.get(id);if(!track)return;track.source.disconnect();track.gain.disconnect();track.analyser.disconnect();track.recorder.disconnect();track.recorder.port.close();this.tracks.delete(id);}
 setGain(id,value){const track=this.tracks.get(id);if(track)track.gain.gain.setTargetAtTime(Math.max(0,Math.min(2,Number(value)||0)),this.context.currentTime,.015);}
 meters(){return Object.fromEntries([...this.tracks].map(([id,t])=>{t.analyser.getFloatTimeDomainData(t.meter);let peak=0,sum=0;for(const v of t.meter){peak=Math.max(peak,Math.abs(v));sum+=v*v;}return [id,{peak,rms:Math.sqrt(sum/t.meter.length),db:20*Math.log10(Math.max(peak,1e-6))}];}));}
 async startRecording(){if(this.recording)throw new Error('すでに収録中です');if(!this.tracks.size)throw new Error('マイクを接続してください');await this.context.resume();this.session=crypto.randomUUID();this.storageError=null;this.recording=true;this.startedAt=this.context.currentTime;for(const t of this.tracks.values()){t.chunks=[];t.index=0;t.recorder.port.postMessage('start');}return this.session;}
 async stopRecording(){if(!this.recording)return [];await Promise.all([...this.tracks.values()].map(t=>new Promise(resolve=>{t.stopResolve=resolve;t.recorder.port.postMessage('stop');})));this.recording=false;await Promise.all([...this.pending]);return [...this.tracks.values()].map(t=>{const samples=concat(t.chunks);return {id:t.id,name:t.name,sampleRate:this.context.sampleRate,samples,duration:samples.length/this.context.sampleRate};});}
 async close(){if(this.recording)await this.stopRecording();for(const id of [...this.tracks.keys()])this.removeTrack(id);await this.context?.close();}
}

/** Non-destructive edit render. Times are in source seconds; cuts are removed from every track. */
export function renderMix(tracks,options={}){
 if(!tracks.length)throw new Error('音声トラックがありません');const sampleRate=tracks[0].sampleRate;
 if(tracks.some(t=>t.sampleRate!==sampleRate))throw new Error('トラックのサンプルレートを揃えてください');
 const duration=Math.max(...tracks.map(t=>t.samples.length/sampleRate)),start=Math.max(0,Number(options.start)||0),end=Math.min(duration,options.end==null?duration:Number(options.end));
 if(!(end>start))throw new Error('有効な編集範囲を指定してください');
 const cuts=(options.cuts||[]).map(([a,b])=>[Math.max(start,a),Math.min(end,b)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
 const segments=[];let cursor=start;for(const [a,b] of cuts){if(a>cursor)segments.push([cursor,a]);cursor=Math.max(cursor,b);}if(cursor<end)segments.push([cursor,end]);
 const frames=segments.reduce((n,[a,b])=>n+Math.max(0,Math.round(b*sampleRate)-Math.round(a*sampleRate)),0);if(!frames)throw new Error('削除後の音声がありません');
 const output=new Float32Array(frames);let offset=0;for(const [a,b] of segments){const from=Math.round(a*sampleRate),to=Math.round(b*sampleRate);for(const track of tracks){const gain=options.gains?.[track.id]??1;for(let i=from;i<to&&i<track.samples.length;i++)output[offset+i-from]+=track.samples[i]*gain;}offset+=to-from;}
 const fadeIn=Math.min(frames,Math.round((options.fadeIn??.01)*sampleRate)),fadeOut=Math.min(frames,Math.round((options.fadeOut??.01)*sampleRate));for(let i=0;i<frames;i++){let envelope=1;if(i<fadeIn)envelope=Math.min(envelope,i/fadeIn);if(i>=frames-fadeOut)envelope=Math.min(envelope,(frames-1-i)/fadeOut);output[i]=Math.max(-1,Math.min(1,output[i]*envelope));}
 return {sampleRate,channels:[output],duration:frames/sampleRate,length:frames,getChannelData:()=>output,numberOfChannels:1};
}

export function encodeWav(audio){const channels=audio.channels||Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i)),sampleRate=audio.sampleRate,frames=channels[0].length,count=channels.length,bytes=frames*count*2,buffer=new ArrayBuffer(44+bytes),view=new DataView(buffer);const str=(at,s)=>{for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));};str(0,'RIFF');view.setUint32(4,36+bytes,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,count,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*count*2,true);view.setUint16(32,count*2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,bytes,true);let at=44;for(let i=0;i<frames;i++)for(const channel of channels){const value=Math.max(-1,Math.min(1,channel[i]||0));view.setInt16(at,value<0?value*32768:value*32767,true);at+=2;}return new Blob([buffer],{type:'audio/wav'});}
