// GirlsLink UI: hanya bicara dengan node lokal lewat /api/*.
// Node-lah yang meneruskan pesan ke peer lain (HTTP POST /message).
let convo = 'group';          // 'group' atau id peer
let state = null;
let lastSig = '';
let loading = false;
let seen = {};
try { seen = JSON.parse(localStorage.getItem('peerlink_seen') || '{}'); } catch (e) {}

const $ = (id) => document.getElementById(id);
const saveSeen = () => { try { localStorage.setItem('peerlink_seen', JSON.stringify(seen)); } catch (e) {} };
const isImageFile = (name) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name || '');
const isVoiceNote = (name) => /^vn_.*\.(webm|ogg|mp3|wav|m4a)$/i.test(name || '');

let noticeTimer;
const notice = (text, type = '') => {
  $('notice').textContent = text; $('notice').className = `notice ${type}`;
  clearTimeout(noticeTimer);
  if (text) noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 5000);
};

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `Error ${response.status}`);
  return data;
}
const post = (path, payload) => api(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
});

function formatTime(value) {
  const d = new Date(value);
  return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function formatSize(bytes) {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes || 0) + ' B';
}

// ---------------------------------------------------------------- sidebar
function peerButton(id, icon, name, sub, online, unread) {
  const button = h('button', `peer-item ${convo === id ? 'active' : ''}`);
  button.type = 'button';
  button.appendChild(h('span', `peer-icon ${online ? '' : 'off'}`, icon));
  button.appendChild(document.createTextNode(name));
  if (unread > 0) button.appendChild(h('span', 'badge', unread > 99 ? '99+' : String(unread)));
  button.appendChild(h('small', '', sub));
  button.addEventListener('click', () => selectConvo(id));
  return button;
}

function renderPeers() {
  const list = $('peer-list'); list.replaceChildren();
  const unread = (id) => id === convo ? 0 : Math.max(0, (state.counts[id] || 0) - (seen[id] || 0));
  const online = state.peers.filter(p => p.online).length;
  list.appendChild(peerButton('group', '✦', 'Grup (semua peer)', `${online} peer online`, true, unread('group')));
  if (!state.peers.length) list.appendChild(h('p', 'empty', 'No peers added yet'));
  state.peers.forEach(p => {
    list.appendChild(peerButton(p.id, p.online ? '●' : '○', p.name, p.address, p.online, unread(p.id)));
  });
  $('profile-name').textContent = `♡ ${state.username}`;
  $('my-address-text').textContent = state.address;
  $('node-status').textContent = `● ${online}/${state.peers.length} peer online`;
}

function renderHeader() {
  const callBtn = $('video-call-button');
  if (convo === 'group') {
    const online = state.peers.filter(p => p.online).length;
    $('chat-title').textContent = 'Grup ♡';
    $('chat-subtitle').textContent = `Pesan dikirim ke semua peer dan diteruskan · ${online} online`;
    callBtn.title = 'Mulai Video Call Grup';
    callBtn.classList.toggle('hidden', online === 0);
    return;
  }
  const peer = state.peers.find(p => p.id === convo);
  if (!peer) { convo = 'group'; lastSig = ''; return renderHeader(); }
  $('chat-title').textContent = `${peer.name} ♡`;
  $('chat-subtitle').textContent = `${peer.online ? '● Connected' : '○ Offline'} · ${peer.address}`;
  callBtn.title = `Video Call ${peer.name}`;
  callBtn.classList.toggle('hidden', !peer.online);
}

// --------------------------------------------------------------- messages
function renderMessages() {
  if (state.convo !== convo) return;
  const last = state.messages[state.messages.length - 1];
  const sig = `${convo}|${state.messages.length}|${last ? last.id : ''}`;
  if (sig === lastSig) return;
  const area = $('messages');
  const stick = lastSig.split('|')[0] !== convo ||
    area.scrollHeight - area.scrollTop - area.clientHeight < 80;
  lastSig = sig;
  area.replaceChildren();

  if (!state.messages.length) {
    const empty = h('div', 'welcome');
    empty.append(h('div', 'welcome-icon', '♡'), h('h2', '', 'Say hello!'),
      h('p', '', convo === 'group' ? 'Pesan grup akan sampai ke semua peer.' : 'Your conversation will appear here.'));
    area.appendChild(empty);
    return;
  }
  state.messages.forEach(m => {
    const row = h('div', `bubble-row ${m.mine ? 'mine' : 'theirs'}`);
    const bubble = h('div', 'bubble');
    if (m.kind === 'file' && isImageFile(m.filename)) {
      bubble.classList.add('has-image');
      const wrap = h('div', 'image-card');
      const img = h('img', 'chat-image');
      img.src = `/api/files/${encodeURIComponent(m.id)}`;
      img.alt = m.filename || 'gambar';
      img.loading = 'lazy';
      img.addEventListener('click', () => {
        const overlay = h('div', 'lightbox');
        const full = h('img');
        full.src = img.src;
        overlay.appendChild(full);
        overlay.addEventListener('click', () => overlay.remove());
        document.body.appendChild(overlay);
      });
      if (stick) img.addEventListener('load', () => { area.scrollTop = area.scrollHeight; });

      const dl = h('a', 'image-download', '⬇ Unduh');
      dl.href = `/api/files/${encodeURIComponent(m.id)}?download=1`;

      wrap.append(img, dl);
      bubble.appendChild(wrap);
    } else if (m.kind === 'file' && isVoiceNote(m.filename)) {
      const audio = h('audio', 'vn-player');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = `/api/files/${encodeURIComponent(m.id)}`;
      bubble.appendChild(audio);
    } else if (m.kind === 'file') {
      const link = h('a', 'file-card');
      link.href = `/api/files/${encodeURIComponent(m.id)}?download=1`;
      link.appendChild(h('span', 'file-icon', '📄'));
      const info = h('span', 'file-info');
      info.append(h('b', '', m.filename || 'file'), h('small', '', `${formatSize(m.filesize)} · klik untuk simpan`));
      link.appendChild(info);
      bubble.appendChild(link);
    } else {
      bubble.textContent = m.isi;
    }
    const meta = h('div', 'bubble-meta', `${m.mine ? 'You' : m.dari} · ${formatTime(m.waktu)}`);
    row.append(bubble, meta);
    area.appendChild(row);
  });
  if (stick) area.scrollTop = area.scrollHeight;
}

async function render() {
  if (!state) return;
  if (state.convo === convo) { seen[convo] = state.counts[convo] || 0; saveSeen(); }
  renderHeader(); renderPeers(); renderMessages();
  if (Array.isArray(state.signals)) {
    for (const sig of state.signals) {
      await handleIncomingSignal(sig);
    }
  }
}

async function refreshState() {
  if (loading) return;
  loading = true;
  try {
    state = await api(`/api/state?convo=${encodeURIComponent(convo)}`);
    await render();
  } catch (e) { $('node-status').textContent = '○ Node tidak merespons'; }
  finally { loading = false; }
}

function selectConvo(id) {
  convo = id; lastSig = '';
  $('messages').replaceChildren();
  loading = false; refreshState();
  $('message-input').focus();
}

// ----------------------------------------------------------------- actions
function reportDelivery(result) {
  if (result.total > 0 && result.delivered < result.total) {
    notice(`Terkirim ke ${result.delivered}/${result.total} peer`, 'error');
  } else if (convo === 'group' && result.total === 0) {
    notice('Belum ada peer online, pesan hanya tersimpan di kamu.', 'error');
  }
}

$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = $('peer-url').value.trim();
  if (!address) return;
  $('add-button').disabled = true;
  notice('Menghubungkan ke peer...');
  try {
    const result = await post('/api/connect', { address });
    $('peer-url').value = '';
    notice(result.message, 'success');
    selectConvo(result.peer.id);
  } catch (e) { notice(e.message, 'error'); }
  $('add-button').disabled = false;
});

$('message-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('message-input'), isi = input.value.trim();
  if (!isi) return;
  input.value = '';
  try {
    reportDelivery(await post('/api/send', { isi, ke: convo }));
  } catch (e) { input.value = isi; notice(e.message, 'error'); }
  loading = false; refreshState();
});

$('attach-button').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) return notice('File terlalu besar (maks 8 MB).', 'error');
  const form = new FormData();
  form.append('file', file); form.append('ke', convo);
  notice(`Mengirim ${file.name}...`);
  try {
    const result = await api('/api/send-file', { method: 'POST', body: form });
    notice('File terkirim ♡', 'success'); reportDelivery(result);
  } catch (e) { notice(e.message, 'error'); }
  loading = false; refreshState();
});

$('rename-button').addEventListener('click', async () => {
  const name = prompt('Nama kamu:', state ? state.username : '');
  if (!name || !name.trim()) return;
  try { await post('/api/rename', { name }); loading = false; refreshState(); }
  catch (e) { notice(e.message, 'error'); }
});

$('my-address').addEventListener('click', async () => {
  if (!state) return;
  try { await navigator.clipboard.writeText(state.address); notice('Alamat disalin ♡', 'success'); }
  catch (e) { notice(`Salin manual: ${state.address}`); }
});

// -------------------------------------------------------------- Voice Note
let mediaRecorder = null;
let vnChunks = [];
let vnStream = null;

$('vn-button').addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }
  try {
    vnStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    vnChunks = [];
    mediaRecorder = new MediaRecorder(vnStream);
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) vnChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      vnStream.getTracks().forEach(t => t.stop());
      $('vn-button').classList.remove('recording');
      $('vn-button').textContent = '🎤';
      const blob = new Blob(vnChunks, { type: 'audio/webm' });
      if (blob.size < 500) return;
      if (blob.size > 8 * 1024 * 1024) return notice('Voice note terlalu panjang (maks 8 MB).', 'error');
      const form = new FormData();
      form.append('file', blob, `vn_${Date.now()}.webm`);
      form.append('ke', convo);
      notice('Mengirim voice note...');
      try {
        const result = await api('/api/send-file', { method: 'POST', body: form });
        notice('Voice note terkirim ♡', 'success');
        reportDelivery(result);
      } catch (e) { notice(e.message, 'error'); }
      loading = false; refreshState();
    };
    mediaRecorder.start();
    $('vn-button').classList.add('recording');
    $('vn-button').textContent = '⏹';
    notice('Merekam suara... klik tombol ⏹ untuk kirim.');
  } catch (e) {
    notice('Gagal mengakses mikrofon. Izinkan akses mic di browser.', 'error');
  }
});

// ---------------------------------------------- Group & 1-on-1 WebRTC Video Call
let inCall = false;
let callMode = 'group';       // 'group' atau 'private'
let localStream = null;
const pcs = {};               // peerId -> RTCPeerConnection
const remoteStreams = {};     // peerId -> MediaStream
const pendingIce = {};        // peerId -> [candidate]
let pendingOffers = [];       // antrean tawaran panggilan masuk [{dari_id, dari, mode, sdp}]

const sendSig = (ke, signal) => post('/api/signal', { ke, signal }).catch(() => {});

function updateCallStatus() {
  const count = Object.keys(pcs).length;
  const connected = Object.values(pcs).filter(c => c.connectionState === 'connected').length;
  if (connected > 0) {
    $('call-status-label').textContent = `● ${connected + 1} peserta terhubung`;
  } else if (count > 0) {
    $('call-status-label').textContent = 'Memanggil...';
  } else {
    $('call-status-label').textContent = 'Menunggu teman bergabung...';
  }
}

function ensureRemoteTile(peerId, peerName) {
  let tile = document.getElementById(`tile-${peerId}`);
  if (tile) return tile.querySelector('video');
  tile = h('div', 'video-tile');
  tile.id = `tile-${peerId}`;
  const video = h('video');
  video.autoplay = true;
  video.playsInline = true;
  const label = h('span', 'video-label', `${peerName || 'Peer'} ♡`);
  tile.append(video, label);
  $('video-grid').appendChild(tile);
  return video;
}

function removePeerCall(peerId) {
  if (pcs[peerId]) { pcs[peerId].close(); delete pcs[peerId]; }
  delete remoteStreams[peerId];
  delete pendingIce[peerId];
  const tile = document.getElementById(`tile-${peerId}`);
  if (tile) tile.remove();
  updateCallStatus();
  if (inCall && callMode === 'private' && Object.keys(pcs).length === 0) {
    cleanupCall(false);
    notice('Panggilan video berakhir.');
  }
}

function createPeerConnection(targetId, targetName) {
  if (pcs[targetId]) return pcs[targetId];
  const conn = new RTCPeerConnection({ iceServers: [] });
  const rStream = new MediaStream();
  remoteStreams[targetId] = rStream;
  const videoEl = ensureRemoteTile(targetId, targetName);
  videoEl.srcObject = rStream;

  if (localStream) {
    localStream.getTracks().forEach(track => conn.addTrack(track, localStream));
  }

  conn.onicecandidate = (e) => {
    if (e.candidate) sendSig(targetId, { type: 'candidate', candidate: e.candidate });
  };
  conn.ontrack = (e) => {
    if (e.streams && e.streams[0]) {
      videoEl.srcObject = e.streams[0];
    } else if (e.track) {
      rStream.addTrack(e.track);
      videoEl.srcObject = rStream;
    }
    videoEl.play().catch(() => {});
    updateCallStatus();
  };
  conn.onconnectionstatechange = () => {
    updateCallStatus();
    if (['disconnected', 'failed', 'closed'].includes(conn.connectionState)) {
      removePeerCall(targetId);
    }
  };
  pcs[targetId] = conn;
  updateCallStatus();
  return conn;
}

async function openLocalMedia() {
  if (localStream) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  $('local-video').srcObject = localStream;
  return localStream;
}

function cleanupCall(notifyPeers = true) {
  if (notifyPeers) {
    Object.keys(pcs).forEach(pid => sendSig(pid, { type: 'hangup' }));
    pendingOffers.forEach(o => sendSig(o.dari_id, { type: 'hangup' }));
  }
  Object.keys(pcs).forEach(pid => {
    pcs[pid].close();
    delete pcs[pid];
    const tile = document.getElementById(`tile-${pid}`);
    if (tile) tile.remove();
  });
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  $('local-video').srcObject = null;
  $('video-call-overlay').classList.add('hidden');
  $('incoming-call-modal').classList.add('hidden');
  $('toggle-mic-btn').classList.remove('off');
  $('toggle-cam-btn').classList.remove('off');
  inCall = false;
  pendingOffers = [];
}

async function dialPeer(peer, mode) {
  const conn = createPeerConnection(peer.id, peer.name);
  const offer = await conn.createOffer();
  await conn.setLocalDescription(offer);
  await sendSig(peer.id, { type: 'offer', mode, sdp: conn.localDescription });
}

// Mulai panggilan (Grup atau Pribadi sesuai tab yang dibuka)
$('video-call-button').addEventListener('click', async () => {
  if (inCall) return;
  const targets = convo === 'group'
    ? state.peers.filter(p => p.online)
    : state.peers.filter(p => p.id === convo && p.online);

  if (!targets.length) return notice('Belum ada peer yang online.', 'error');

  try {
    inCall = true;
    callMode = convo === 'group' ? 'group' : 'private';
    $('call-peer-label').textContent = callMode === 'group' ? '♡ Video Call Grup' : `♡ ${targets[0].name}`;
    $('video-call-overlay').classList.remove('hidden');
    await openLocalMedia();
    for (const peer of targets) {
      await dialPeer(peer, callMode);
    }
    updateCallStatus();
  } catch (e) {
    cleanupCall(false);
    notice('Gagal menyalakan kamera/mic. Pastikan membuka lewat localhost:3000.', 'error');
  }
});

// Terima panggilan masuk (bisa dari 1 peer atau otomatis menyambung ke seluruh peserta grup)
$('accept-call-btn').addEventListener('click', async () => {
  if (!pendingOffers.length) return;
  const offersToAccept = [...pendingOffers];
  pendingOffers = [];
  $('incoming-call-modal').classList.add('hidden');

  try {
    inCall = true;
    callMode = offersToAccept[0].mode || 'group';
    $('call-peer-label').textContent = callMode === 'group' ? '♡ Video Call Grup' : `♡ ${offersToAccept[0].dari}`;
    $('video-call-overlay').classList.remove('hidden');
    await openLocalMedia();

    for (const item of offersToAccept) {
      const conn = createPeerConnection(item.dari_id, item.dari);
      await conn.setRemoteDescription(new RTCSessionDescription(item.sdp));
      for (const c of (pendingIce[item.dari_id] || [])) {
        await conn.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      delete pendingIce[item.dari_id];
      const answer = await conn.createAnswer();
      await conn.setLocalDescription(answer);
      await sendSig(item.dari_id, { type: 'answer', sdp: conn.localDescription });
    }
    updateCallStatus();
  } catch (e) {
    cleanupCall(true);
    notice('Gagal menerima panggilan video.', 'error');
  }
});

$('reject-call-btn').addEventListener('click', () => {
  pendingOffers.forEach(o => sendSig(o.dari_id, { type: 'hangup' }));
  pendingOffers = [];
  $('incoming-call-modal').classList.add('hidden');
});

$('end-call-btn').addEventListener('click', () => cleanupCall(true));

$('toggle-mic-btn').addEventListener('click', () => {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (track) { track.enabled = !track.enabled; $('toggle-mic-btn').classList.toggle('off', !track.enabled); }
});

$('toggle-cam-btn').addEventListener('click', () => {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (track) { track.enabled = !track.enabled; $('toggle-cam-btn').classList.toggle('off', !track.enabled); }
});

async function handleIncomingSignal(item) {
  const { dari_id, dari, signal } = item;
  if (!signal || !signal.type) return;

  if (signal.type === 'offer') {
    const mode = signal.mode || 'private';
    // Kalau kita sudah di dalam Video Call Grup, otomatis terima peserta tambahan tanpa pop-up
    if (inCall && callMode === 'group' && mode === 'group') {
      const conn = createPeerConnection(dari_id, dari);
      await conn.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      for (const c of (pendingIce[dari_id] || [])) {
        await conn.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      delete pendingIce[dari_id];
      const answer = await conn.createAnswer();
      await conn.setLocalDescription(answer);
      await sendSig(dari_id, { type: 'answer', sdp: conn.localDescription });
      return;
    }

    // Tolak otomatis jika sedang sibuk panggilan pribadi lain
    if (inCall && callMode === 'private') {
      sendSig(dari_id, { type: 'hangup' });
      return;
    }

    // Simpan ke daftar panggilan masuk (jika 2 teman memanggil bersamaan dalam 1 grup)
    pendingOffers = pendingOffers.filter(o => o.dari_id !== dari_id);
    pendingOffers.push({ dari_id, dari, mode, sdp: signal.sdp });
    const names = pendingOffers.map(o => o.dari).join(' & ');
    $('caller-name').textContent = `${names} memanggil...`;
    $('caller-subtitle').textContent = mode === 'group' ? 'Panggilan Video Grup masuk ♡' : 'Panggilan Video P2P masuk ♡';
    $('incoming-call-modal').classList.remove('hidden');

  } else if (signal.type === 'answer' && pcs[dari_id]) {
    const conn = pcs[dari_id];
    await conn.setRemoteDescription(new RTCSessionDescription(signal.sdp));
    for (const c of (pendingIce[dari_id] || [])) {
      await conn.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    delete pendingIce[dari_id];

  } else if (signal.type === 'candidate' && signal.candidate) {
    const conn = pcs[dari_id];
    if (conn && conn.remoteDescription) {
      await conn.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
    } else {
      if (!pendingIce[dari_id]) pendingIce[dari_id] = [];
      pendingIce[dari_id].push(signal.candidate);
    }

  } else if (signal.type === 'hangup') {
    if (pcs[dari_id]) {
      removePeerCall(dari_id);
      notice(`${dari} keluar dari panggilan.`);
    }
    pendingOffers = pendingOffers.filter(o => o.dari_id !== dari_id);
    if (!inCall && pendingOffers.length === 0) {
      $('incoming-call-modal').classList.add('hidden');
    }
  }
}

refreshState();
setInterval(refreshState, 1000);