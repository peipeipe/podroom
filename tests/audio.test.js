import {test} from 'node:test';import assert from 'node:assert/strict';import {renderMix,encodeWav} from '../audio.js';
const track={id:'local',sampleRate:100,samples:Float32Array.from({length:100},(_,i)=>i/100)};
test('trim and overlapping cuts preserve aligned source samples',()=>{const mix=renderMix([track],{start:.1,end:.9,cuts:[[.2,.4],[.3,.5]],fadeIn:0,fadeOut:0});assert.equal(mix.length,50);assert.ok(Math.abs(mix.channels[0][10]-.5)<1e-6);});
test('gain and saturation prevent PCM overflow',()=>{const m=renderMix([track,{...track,id:'remote'}],{gains:{local:2,remote:2},fadeIn:0,fadeOut:0});assert.equal(m.channels[0][90],1);});
test('WAV header encodes correct duration and sample format',async()=>{const wav=encodeWav({sampleRate:48000,channels:[new Float32Array(48000)]});const v=new DataView(await wav.arrayBuffer());assert.equal(v.getUint32(24,true),48000);assert.equal(v.getUint32(40,true),192000);assert.equal(v.getUint16(34,true),32);assert.equal(wav.size,192044);});
test('fully cut audio reports useful validation error',()=>assert.throws(()=>renderMix([track],{cuts:[[0,1]]}),/削除/));
