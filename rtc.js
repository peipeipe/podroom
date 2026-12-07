/**
 * Two-person, authenticated PeerJS studio. Requires vendor/peerjs.min.js.
 * Host: await host(MediaStream) -> URL; guest: await join(stream,room,key).
 * Callbacks: onStatus(string), onStream(MediaStream), onMessage(any),
 * onFile(Blob, metadata), onStats({rttMs,jitterMs,lostPackets,state}), onDisconnect().
 * send(data) returns whether queued; sendFile(blob, metadata) resolves after ACK.
 * localStorage['podroom-turn'] may contain an RTCIceServer or array of servers.
 * PeerJS public signaling + STUN do not guarantee traversal of restrictive NATs;
 * configure your own TURN credentials for such networks. Audio never uses broker.
 */
const CHUNK = 16 * 1024;
const MAX_FILE = 1024 * 1024 * 1024;
const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// Opus remains lossy; full-resolution originals travel separately as WAV files.
// A 10ms packet target reduces packetization delay, subject to browser support.
function audioSDP(sdp) {
  const payloads = [...sdp.matchAll(/^a=rtpmap:(\d+) opus\//gmi)].map(match => match[1]);
  for (const payload of payloads) {
    const line = new RegExp(`^a=fmtp:${payload} ([^\\r\\n]*)(\\r?)$`, 'mi');
    if (line.test(sdp)) sdp = sdp.replace(line, (_, parameters, ending) => {
      const kept = parameters.trim().split(';').filter(p => !/^(maxaveragebitrate|useinbandfec|usedtx|maxplaybackrate)=/i.test(p.trim()));
      return `a=fmtp:${payload} ${kept.join(';')};maxaveragebitrate=510000;useinbandfec=1;usedtx=0;maxplaybackrate=48000${ending}`;
    });
  }
  return sdp.replace(/^a=ptime:\d+(\r?)$/gm, 'a=ptime:10$1');
}

export class StudioConnection {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.peer = null;
    this.conn = null;
    this.call = null;
    this.authorized = null;
    this.closed = false;
    this.incoming = new Map();
    this.acks = new Map();
    this.fileQueue = Promise.resolve();
  }
  status(message) { this.cb.onStatus?.(message); }
  async initialize(stream, id) {
    if (!globalThis.Peer) throw new Error('接続ライブラリを読み込めませんでした。再読み込みしてください。');
    this.stream = stream;
    this.closed = false;
    let extra = [];
    try {
      const value = JSON.parse(localStorage.getItem('podroom-turn') || '[]');
      extra = (Array.isArray(value) ? value : [value]).filter(x => x && typeof x.urls !== 'undefined');
    } catch { this.status('TURN設定を読み込めません。STUNのみで接続します。'); }
    this.peer = new Peer(id, { config: { iceServers: [
      { urls: 'stun:stun.l.google.com:19302' }, ...extra
    ] } });
    this.peer.on('error', e => {
      this.status(`接続エラー: ${e.type || e.message}`);
      if (['peer-unavailable', 'webrtc', 'network'].includes(e.type)) this.cb.onMessage?.({type:'connection-error', message:e.message});
    });
    this.peer.on('disconnected', () => this.status('招待サーバーとの接続が切れました。進行中の通話は継続します。'));
    this.peer.on('call', call => {
      if (this.role !== 'host' || call.peer !== this.authorized || this.call) { call.close(); return; }
      this.watchCall(call);
      call.answer(this.stream, {sdpTransform:audioSDP});
    });
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.peer?.destroy(); reject(new Error('招待サーバーへの接続がタイムアウトしました。')); }, 20000);
      this.peer.once('open', peerId => { clearTimeout(timeout); resolve(peerId); });
      this.peer.once('error', err => { clearTimeout(timeout); reject(new Error(`接続できません: ${err.type || err.message}`)); });
    });
  }
  async host(stream) {
    this.role = 'host';
    this.key = random();
    const id = await this.initialize(stream, `podroom-${random()}`);
    this.peer.on('connection', conn => {
      if (this.conn && this.conn.open) { conn.on('open', () => conn.close()); return; }
      this.attach(conn);
    });
    const url = new URL(location.href);
    url.hash = new URLSearchParams({ room: id, key: this.key }).toString();
    this.status('ゲストの参加を待っています');
    return url.href;
  }
  async join(stream, room, key) {
    if (!/^podroom-[a-f0-9]{48}$/.test(room) || !/^[a-f0-9]{48}$/.test(key)) throw new Error('招待リンクが正しくありません。');
    this.role = 'guest';
    this.key = key;
    await this.initialize(stream);
    this.peer.on('connection', conn => conn.on('open', () => conn.close()));
    const conn = this.peer.connect(room, { reliable:true, serialization:'binary' });
    this.attach(conn);
    this.status('ホストに接続しています');
    await new Promise((resolve, reject) => {
      this.authResolve = resolve;
      this.authReject = reject;
      this.authTimer = setTimeout(() => { reject(new Error('ホストに接続できません。リンクとネットワークを確認してください。')); this.close(); }, 20000);
    });
  }
  attach(conn) {
    // Reserve a slot before open, so simultaneous third peers cannot replace it.
    if (this.conn && this.conn !== conn) { conn.on('open', () => conn.close()); return; }
    this.conn = conn;
    let authenticated = false;
    let pendingPCM;
    const acceptPCM = channel => {if(channel.label!=='podroom-pcm')return;if(authenticated)this.cb.onPCMChannel?.(channel);else pendingPCM=channel;};
    const timeout = setTimeout(() => { if (!authenticated) conn.close(); }, 15000);
    conn.on('open', () => {
      conn.peerConnection?.addEventListener?.('datachannel',e=>acceptPCM(e.channel));
      if (this.role === 'guest') conn.send({ kind:'auth', key:this.key });
    });
    conn.on('data', message => {
      if (!message || typeof message !== 'object') return;
      if (!authenticated) {
        if (this.role === 'host' && message.kind === 'auth' && message.key === this.key) {
          authenticated = true;
          clearTimeout(timeout);
          this.authorized = conn.peer;
          conn.send({kind:'accepted'});
          const pcm=conn.peerConnection?.createDataChannel?.('podroom-pcm',{ordered:false,maxRetransmits:0});if(pcm)this.cb.onPCMChannel?.(pcm);
          this.status('ゲストが参加しました');
        } else if (this.role === 'guest' && message.kind === 'accepted') {
          authenticated = true;
          clearTimeout(timeout);
          clearTimeout(this.authTimer);
          this.authorized = conn.peer;
          if(pendingPCM){this.cb.onPCMChannel?.(pendingPCM);pendingPCM=null;}
          this.watchCall(this.peer.call(conn.peer, this.stream, {sdpTransform:audioSDP}));
          this.authResolve?.();
          this.status('ホストに接続しました');
        } else conn.close();
        return;
      }
      this.receive(message).catch(error => this.status(`受信エラー: ${error.message}`));
    });
    conn.on('close', () => {
      clearTimeout(timeout);
      if (this.conn !== conn) return;
      this.conn = null;
      this.authorized = null;
      this.call?.close();
      this.call = null;
      clearInterval(this.statsTimer);
      for (const ack of this.acks.values()) ack.reject(new Error('転送中に接続が切れました。元のWAVは録音一覧から保存してください。'));
      this.acks.clear();
      this.incoming.clear();
      this.authReject?.(new Error('接続が閉じられました。'));
      if (!this.closed) { this.status('相手との接続が切れました'); this.cb.onDisconnect?.(); }
    });
    conn.on('error', e => { this.status(`データ接続エラー: ${e.message}`); conn.close(); });
  }
  watchCall(call) {
    if (!call) throw new Error('通話を開始できません。');
    this.call = call;
    call.on('stream', stream => { this.cb.onStream?.(stream); this.status('通話中'); });
    call.on('error', e => this.status(`通話エラー: ${e.message}`));
    call.on('close', () => { clearInterval(this.statsTimer); if (this.call === call) this.call = null; if (!this.closed) this.cb.onDisconnect?.(); });
    clearInterval(this.statsTimer);
    this.statsTimer = setInterval(async () => {
      const pc = call.peerConnection;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        const result = {rttMs:null,jitterMs:null,lostPackets:0,state:pc.connectionState};
        stats.forEach(s => {
          if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) result.rttMs = s.currentRoundTripTime == null ? null : s.currentRoundTripTime * 1000;
          if (s.type === 'inbound-rtp' && (s.kind === 'audio' || s.mediaType === 'audio')) {
            result.jitterMs = s.jitter == null ? null : s.jitter * 1000;
            result.lostPackets = s.packetsLost || 0;
          }
        });
        this.cb.onStats?.(result);
      } catch { /* peer may close while stats are being gathered */ }
    }, 2000);
  }
  send(data) {
    if (!this.conn?.open || !this.authorized) return false;
    this.conn.send({kind:'app',data});
    return true;
  }
  async receive(message) {
    if (message.kind === 'app') { await this.cb.onMessage?.(message.data); return; }
    if (message.kind === 'file-start') {
      if (this.incoming.size || !Number.isSafeInteger(message.size) || message.size < 0 || message.size > MAX_FILE || typeof message.id !== 'string') return;
      this.incoming.set(message.id, {size:message.size,type:message.type,meta:message.meta,chunks:[],received:0,index:0});
    } else if (message.kind === 'file-chunk') {
      const file = this.incoming.get(message.id);
      if (!file || message.index !== file.index) return;
      const data = message.data;
      if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) { this.incoming.delete(message.id); return; }
      if (data.byteLength > CHUNK || file.received + data.byteLength > file.size) { this.incoming.delete(message.id); return; }
      file.chunks.push(data);
      file.received += data.byteLength;
      file.index++;
    } else if (message.kind === 'file-end') {
      const file = this.incoming.get(message.id);
      if (!file || file.received !== file.size) return;
      this.incoming.delete(message.id);
      const blob = new Blob(file.chunks, {type:file.type || 'application/octet-stream'});
      try {
        await this.cb.onFile?.(blob,file.meta);
        this.conn?.send({kind:'file-ack',id:message.id});
      } catch {
        this.status('受信した録音を読み込めませんでした。相手の端末からWAVを保存してください。');
      }
    } else if (message.kind === 'file-ack') {
      this.acks.get(message.id)?.resolve();
      this.acks.delete(message.id);
    }
  }
  sendFile(blob, meta = {}) {
    const work = this.fileQueue.catch(() => {}).then(() => this.transfer(blob, meta));
    this.fileQueue = work;
    return work;
  }
  async readyToSend() {
    const started = Date.now();
    while (true) {
      if (!this.conn?.open || !this.authorized || this.closed) throw new Error('相手と接続されていません。');
      if ((this.conn.dataChannel?.bufferedAmount || 0) < 256 * 1024 && (this.conn.bufferSize || 0) < 16) return;
      if (Date.now() - started > 30000) throw new Error('録音の転送がタイムアウトしました。元のWAVを保存してください。');
      await delay(30);
    }
  }
  async transfer(blob, meta) {
    if (!(blob instanceof Blob) || blob.size > MAX_FILE) throw new Error('転送は1GB以下のファイルに対応しています。');
    await this.readyToSend();
    const id = random();
    this.conn.send({kind:'file-start',id,size:blob.size,type:blob.type,meta});
    for (let start = 0, index = 0; start < blob.size; start += CHUNK, index++) {
      await this.readyToSend();
      const data = await blob.slice(start,start + CHUNK).arrayBuffer();
      this.conn.send({kind:'file-chunk',id,index,data});
    }
    await this.readyToSend();
    await new Promise((resolve,reject) => {
      const timer = setTimeout(() => { this.acks.delete(id); reject(new Error('録音の受信確認がタイムアウトしました。')); },60000);
      this.acks.set(id, {resolve:() => {clearTimeout(timer); resolve();},reject:e => {clearTimeout(timer); reject(e);}});
      this.conn.send({kind:'file-end',id});
    });
  }
  close() {
    this.closed = true;
    clearInterval(this.statsTimer);
    clearTimeout(this.authTimer);
    this.call?.close();
    this.conn?.close();
    this.peer?.destroy();
    this.call = null;
    this.conn = null;
    this.peer = null;
    this.incoming.clear();
    for (const ack of this.acks.values()) ack.reject(new Error('接続を終了しました。'));
    this.acks.clear();
  }
}
