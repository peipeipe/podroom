import test from 'node:test';
import assert from 'node:assert/strict';
import {PCMTransport} from '../pcm.js';

function fixture() {
  const sent = [], received = [], status = [], capture = [];
  const transport = new PCMTransport({sampleRate:48000}, null, () => {}, value => status.push(value));
  transport.channel = {readyState:'open', bufferedAmount:0, send:packet => sent.push(packet)};
  transport.playback = {port:{postMessage:value => received.push(value)}};
  transport.capture = {port:{postMessage:value => capture.push(value)}};
  const samples = Float32Array.from({length:960}, (_, index) => Math.sin(index) * 1.25);
  return {transport, sent, received, status, capture, samples};
}

test('live PCM preserves every Float32 sample without clipping or quantization', () => {
  const {transport, sent, received, samples} = fixture();
  transport.send(samples);
  const header = new DataView(sent[0]);
  assert.equal(header.getUint32(4, true), 48000);
  assert.equal(header.getUint32(12, true), 960);
  assert.equal(sent[0].byteLength, 16 + 960 * 4);
  transport.receive(sent[0]);
  assert.deepEqual(received[0], samples);
  assert.ok(received[0].some(value => Math.abs(value) > 1));
});

test('unreliable delivery inserts silence for missing packets and drops late duplicates', () => {
  const {transport, sent, received, samples} = fixture();
  for (let index = 0; index < 4; index++) transport.send(samples);
  transport.receive(sent[0]);
  transport.receive(sent[2]);
  assert.equal(received.length, 3);
  assert.deepEqual(received[1], new Float32Array(960));
  assert.deepEqual(received[2], samples);
  transport.receive(sent[1]);
  transport.receive(sent[2]);
  assert.equal(received.length, 3);
  transport.receive(sent[3]);
  assert.equal(received.length, 4);
});

test('backpressure skips audio without building a send queue and maintains sequence gaps', () => {
  const {transport, sent, status, samples} = fixture();
  transport.send(samples);
  transport.channel.bufferedAmount = 20000;
  transport.send(samples);
  transport.send(samples);
  assert.equal(sent.length, 1);
  assert.equal(transport.dropped, 2);
  assert.ok(status.some(value => value.includes('回線混雑')));
  transport.channel.bufferedAmount = 0;
  transport.send(samples);
  assert.equal(sent.length, 2);
  assert.equal(new DataView(sent[1]).getUint32(8, true), 3);
});

test('disabling PCM gates capture, transmission and reception until re-enabled', () => {
  const {transport, sent, received, capture, samples} = fixture();
  transport.send(samples);
  transport.setEnabled(false);
  assert.equal(capture.at(-1), false);
  assert.deepEqual(received, ['clear']);
  transport.send(samples);
  transport.receive(sent[0]);
  assert.equal(sent.length, 1);
  assert.deepEqual(received, ['clear']);
  transport.setEnabled(true);
  assert.equal(capture.at(-1), true);
  transport.send(samples);
  assert.equal(sent.length, 2);
  transport.receive(sent[1]);
  assert.deepEqual(received[1], samples);
});
