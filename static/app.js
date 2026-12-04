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
    callBtn.classList.add('hidden');
    return;
  }
  const peer = state.peers.find(p => p.id === convo);
  if (!peer) { convo = 'group'; lastSig = ''; return renderHeader(); }
  $('chat-title').textContent = `${peer.name} ♡`;
  $('chat-subtitle').textContent = `${peer.online ? '● Connected' : '○ Offline'} · ${peer.address}`;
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

// --------------------------------------------------------- WebRTC Video Call
let pc = null;
let localStream = null;
let remoteStream = null;
let callPeerId = null;
let pendingOffer = null;
let pendingIce = [];

const sendSig = (ke, signal) => post('/api/signal', { ke, signal }).catch(() => {});

function createPeerConnection(targetId) {
  const conn = new RTCPeerConnection({ iceServers: [] });
  remoteStream = new MediaStream();
  $('remote-video').srcObject = remoteStream;

  conn.onicecandidate = (e) => {
    if (e.candidate) sendSig(targetId, { type: 'candidate', candidate: e.candidate });
  };
  conn.ontrack = (e) => {
    if (e.streams && e.streams[0]) {
      $('remote-video').srcObject = e.streams[0];
    } else if (e.track) {
      remoteStream.addTrack(e.track);
      $('remote-video').srcObject = remoteStream;
    }
    $('remote-video').play().catch(() => {});
    $('call-status-label').textContent = '● Terhubung';
  };
  conn.onconnectionstatechange = () => {
    if (['disconnected', 'failed', 'closed'].includes(conn.connectionState)) {
      cleanupCall(false);
    }
  };
  return conn;
}

async function openLocalMedia() {
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  $('local-video').srcObject = localStream;
  return localStream;
}

function cleanupCall(notifyPeer = true) {
  if (notifyPeer && callPeerId) sendSig(callPeerId, { type: 'hangup' });
  if (pc) { pc.close(); pc = null; }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  remoteStream = null;
  $('remote-video').srcObject = null;
  $('local-video').srcObject = null;
  $('video-call-overlay').classList.add('hidden');
  $('incoming-call-modal').classList.add('hidden');
  $('toggle-mic-btn').classList.remove('off');
  $('toggle-cam-btn').classList.remove('off');
  callPeerId = null;
  pendingOffer = null;
  pendingIce = [];
}

$('video-call-button').addEventListener('click', async () => {
  if (convo === 'group' || callPeerId) return;
  const peer = state.peers.find(p => p.id === convo);
  if (!peer || !peer.online) return notice('Peer sedang offline.', 'error');
  try {
    callPeerId = peer.id;
    $('call-peer-label').textContent = `♡ ${peer.name}`;
    $('call-status-label').textContent = 'Memanggil...';
    $('video-call-overlay').classList.remove('hidden');
    const stream = await openLocalMedia();
    pc = createPeerConnection(callPeerId);
    stream.getTracks().forEach(track => pc.addTrack(track, stream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sendSig(callPeerId, { type: 'offer', sdp: pc.localDescription });
  } catch (e) {
    cleanupCall(false);
    notice('Gagal menyalakan kamera/mic.', 'error');
  }
});

$('accept-call-btn').addEventListener('click', async () => {
  if (!pendingOffer) return;
  const { dari_id, dari, sdp } = pendingOffer;
  pendingOffer = null;
  $('incoming-call-modal').classList.add('hidden');
  try {
    callPeerId = dari_id;
    $('call-peer-label').textContent = `♡ ${dari}`;
    $('call-status-label').textContent = 'Menyambungkan...';
    $('video-call-overlay').classList.remove('hidden');
    const stream = await openLocalMedia();
    pc = createPeerConnection(callPeerId);
    stream.getTracks().forEach(track => pc.addTrack(track, stream));
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    for (const c of pendingIce) await pc.addIceCandidate(new RTCIceCandidate(c));
    pendingIce = [];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await sendSig(callPeerId, { type: 'answer', sdp: pc.localDescription });
  } catch (e) {
    cleanupCall(true);
    notice('Gagal menerima panggilan video.', 'error');
  }
});

$('reject-call-btn').addEventListener('click', () => {
  if (pendingOffer) sendSig(pendingOffer.dari_id, { type: 'hangup' });
  cleanupCall(false);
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
    if (callPeerId || pendingOffer) {
      sendSig(dari_id, { type: 'hangup' });
      return;
    }
    pendingOffer = { dari_id, dari, sdp: signal.sdp };
    pendingIce = [];
    $('caller-name').textContent = `${dari} memanggil...`;
    $('incoming-call-modal').classList.remove('hidden');
  } else if (signal.type === 'answer' && pc && callPeerId === dari_id) {
    await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
    for (const c of pendingIce) await pc.addIceCandidate(new RTCIceCandidate(c));
    pendingIce = [];
  } else if (signal.type === 'candidate' && signal.candidate) {
    if (pc && pc.remoteDescription && callPeerId === dari_id) {
      await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
    } else if ((callPeerId === dari_id) || (pendingOffer && pendingOffer.dari_id === dari_id)) {
      pendingIce.push(signal.candidate);
    }
  } else if (signal.type === 'hangup') {
    if (callPeerId === dari_id || (pendingOffer && pendingOffer.dari_id === dari_id)) {
      cleanupCall(false);
      notice('Panggilan video berakhir.');
    }
  }
}

refreshState();
setInterval(refreshState, 1000);