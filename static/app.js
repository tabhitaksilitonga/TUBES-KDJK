// GirlsLink UI: hanya bicara dengan node lokal lewat /api/*.
// Node-lah yang meneruskan pesan ke peer lain (HTTP POST /message).
let convo = 'group';          // 'group' atau id peer
let state = null;
let lastSig = '';
let loading = false;
let refreshQueued = false;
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
    callBtn.setAttribute('aria-label', callBtn.title);
    callBtn.classList.toggle('hidden', online === 0);
    return;
  }
  const peer = state.peers.find(p => p.id === convo);
  if (!peer) { convo = 'group'; lastSig = ''; return renderHeader(); }
  $('chat-title').textContent = `${peer.name} ♡`;
  $('chat-subtitle').textContent = `${peer.online ? '● Connected' : '○ Offline'} · ${peer.address}`;
  callBtn.title = `Video Call ${peer.name}`;
  callBtn.setAttribute('aria-label', callBtn.title);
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
  if (loading) { refreshQueued = true; return; }
  loading = true;
  try {
    state = await api(`/api/state?convo=${encodeURIComponent(convo)}`);
    await render();
  } catch (e) { $('node-status').textContent = '○ Node tidak merespons'; }
  finally {
    loading = false;
    if (refreshQueued) {
      refreshQueued = false;
      refreshState();
    }
  }
}

function selectConvo(id) {
  convo = id; lastSig = '';
  $('messages').replaceChildren();
  refreshState();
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
  refreshState();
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
  refreshState();
});

$('rename-button').addEventListener('click', async () => {
  const name = prompt('Nama kamu:', state ? state.username : '');
  if (!name || !name.trim()) return;
  try { await post('/api/rename', { name }); refreshState(); }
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
      refreshState();
    };
    mediaRecorder.start();
    $('vn-button').classList.add('recording');
    $('vn-button').textContent = '⏹';
    notice('Merekam suara... klik tombol ⏹ untuk kirim.');
  } catch (e) {
    notice('Gagal mengakses mikrofon. Izinkan akses mic di browser.', 'error');
  }
});

// Flask forwards signaling; each pair of participants exchanges media directly.
const INVITE_TIMEOUT = 45000;
const CONNECT_TIMEOUT = 20000;
let activeCall = null;
let incomingCall = null;

function sendCallSignal(peerId, call, type, details = {}) {
  return post('/api/signal', { ke: peerId, signal: { type, callId: call.id, ...details } });
}

function sendCallDeparture(peerId, call) {
  const type = call.mode === 'group' ? 'group-leave' : 'hangup';
  return sendCallSignal(peerId, call, type).catch(() => {});
}

function clearIncomingCall() {
  clearTimeout(incomingCall?.timeout);
  incomingCall = null;
  $('incoming-call-modal').classList.add('hidden');
}

function showIncomingCall(invite) {
  incomingCall = invite;
  invite.timeout = setTimeout(() => {
    clearIncomingCall();
    sendCallDeparture(invite.hostId, invite);
  }, INVITE_TIMEOUT);
  $('caller-name').textContent = `${invite.name} memanggil...`;
  $('caller-subtitle').textContent = invite.mode === 'group'
    ? 'Panggilan video grup masuk' : 'Panggilan video pribadi masuk';
  $('incoming-call-modal').classList.remove('hidden');
}

function showCallStatus(call) {
  if (activeCall !== call) return;
  const links = [...call.links.values()];
  const connected = links.filter(link => link.connection.connectionState === 'connected').length;
  let message = 'Tidak ada peserta terhubung';
  if (connected) message = `${connected + 1} peserta terhubung`;
  else if (!call.stream || !call.admitted || links.length) message = 'Menyambungkan...';
  else if (call.waiting.size) message = 'Menunggu teman bergabung...';
  $('call-status-label').textContent = message;
}

function openCall(call, name) {
  activeCall = call;
  $('call-peer-label').textContent = call.mode === 'group' ? 'Video Call Grup' : name;
  $('video-call-overlay').classList.remove('hidden');
  showCallStatus(call);
}

function makeCall({ id, mode, hostId, allowed = [] }) {
  return { id, mode, hostId, allowed: new Set(allowed), waiting: new Set(),
    links: new Map(), stream: null, admitted: false, timeout: null, earlyCandidates: [] };
}

async function openCallMedia(call) {
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    throw new Error('Buka GirlsLink lewat localhost di laptopmu untuk memakai kamera dan mikrofon.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (error) {
    throw new Error('Kamera atau mikrofon tidak bisa diakses. Cek izin browser dan apakah perangkat sedang dipakai.');
  }
  if (activeCall !== call) {
    stream.getTracks().forEach(track => track.stop());
    return false;
  }
  call.stream = stream;
  $('local-video').srcObject = stream;
  showCallStatus(call);
  return true;
}

function removeCallLink(call, peerId) {
  const link = call.links.get(peerId);
  if (!link) return;
  call.links.delete(peerId);
  clearTimeout(link.timeout);
  link.connection.close();
  link.tile.remove();
  showCallStatus(call);
}

function endVideoCall(call, notify = true) {
  if (activeCall !== call) return;
  activeCall = null;
  clearTimeout(call.timeout);
  if (notify) {
    const targets = new Set([...call.links.keys(), ...call.waiting, call.hostId]);
    targets.delete(state.id);
    targets.forEach(peerId => sendCallDeparture(peerId, call));
  }
  for (const peerId of call.links.keys()) removeCallLink(call, peerId);
  call.stream?.getTracks().forEach(track => track.stop());
  $('local-video').srcObject = null;
  $('video-call-overlay').classList.add('hidden');
  $('toggle-mic-btn').classList.remove('off');
  $('toggle-cam-btn').classList.remove('off');
}

function failCallLink(call, peerId) {
  if (!call.links.has(peerId)) return;
  sendCallDeparture(peerId, call);
  removeCallLink(call, peerId);
  if (call.mode === 'private') {
    endVideoCall(call, false);
    notice('Panggilan video gagal terhubung.', 'error');
  }
}

function createCallLink(call, peerId, name) {
  const connection = new RTCPeerConnection({ iceServers: [] });
  const tile = h('div', 'video-tile');
  const video = h('video');
  video.autoplay = true;
  video.playsInline = true;
  tile.append(video, h('span', 'video-label', name));
  $('video-grid').appendChild(tile);

  const link = { connection, tile, localIce: [], remoteIce: [], sentDescription: false,
    timeout: setTimeout(() => failCallLink(call, peerId), CONNECT_TIMEOUT) };
  call.links.set(peerId, link);
  call.stream.getTracks().forEach(track => connection.addTrack(track, call.stream));
  const remoteStream = new MediaStream();
  connection.ontrack = ({ streams, track }) => {
    if (!streams[0]) remoteStream.addTrack(track);
    video.srcObject = streams[0] || remoteStream;
    video.play().catch(() => {});
  };
  connection.onicecandidate = ({ candidate }) => {
    if (!candidate || call.links.get(peerId) !== link) return;
    if (link.sentDescription) sendCallCandidate(call, peerId, candidate);
    else link.localIce.push(candidate);
  };
  connection.onconnectionstatechange = () => {
    if (call.links.get(peerId) !== link) return;
    if (connection.connectionState === 'connected') {
      clearTimeout(link.timeout);
      link.timeout = null;
    } else if (connection.connectionState === 'disconnected' && link.timeout === null) {
      link.timeout = setTimeout(() => failCallLink(call, peerId), CONNECT_TIMEOUT);
    } else if (connection.connectionState === 'failed') {
      failCallLink(call, peerId);
    }
    showCallStatus(call);
  };
  showCallStatus(call);
  return link;
}

function sendCallCandidate(call, peerId, candidate) {
  const type = call.mode === 'group' ? 'group-candidate' : 'candidate';
  return sendCallSignal(peerId, call, type, { candidate }).catch(() => {});
}

async function setRemoteCallDescription(link, sdp) {
  await link.connection.setRemoteDescription(sdp);
  for (const candidate of link.remoteIce.splice(0)) {
    await link.connection.addIceCandidate(candidate).catch(() => {});
  }
}

async function sendCallDescription(call, peerId, link, description) {
  await link.connection.setLocalDescription(description);
  if (call.links.get(peerId) !== link) return;
  const type = call.mode === 'group' ? `group-${description.type}` : description.type;
  await sendCallSignal(peerId, call, type, { sdp: link.connection.localDescription });
  if (call.links.get(peerId) !== link) return;
  link.sentDescription = true;
  for (const candidate of link.localIce.splice(0)) sendCallCandidate(call, peerId, candidate);
}

async function dialCallPeer(call, peerId, name) {
  const link = createCallLink(call, peerId, name);
  try {
    await sendCallDescription(call, peerId, link, await link.connection.createOffer());
  } catch (error) {
    failCallLink(call, peerId);
  }
}

$('video-call-button').addEventListener('click', async () => {
  if (!state || activeCall || incomingCall) return;
  const mode = convo === 'group' ? 'group' : 'private';
  const targets = state.peers.filter(peer => peer.online && (mode === 'group' || peer.id === convo));
  if (!targets.length) return notice('Belum ada peer online.', 'error');
  const call = makeCall({ id: globalThis.crypto?.randomUUID?.(), mode, hostId: state.id,
    allowed: targets.map(peer => peer.id) });
  if (!call.id) return notice('Buka GirlsLink lewat localhost untuk memulai video call.', 'error');
  call.admitted = true;
  openCall(call, targets[0].name);
  try {
    if (!await openCallMedia(call)) return;
    if (mode === 'private') {
      await dialCallPeer(call, targets[0].id, targets[0].name);
      return;
    }
    call.waiting = new Set(call.allowed);
    call.timeout = setTimeout(() => {
      call.waiting.clear();
      showCallStatus(call);
    }, INVITE_TIMEOUT);
    showCallStatus(call);
    for (const peer of targets) {
      sendCallSignal(peer.id, call, 'group-invite', { invited: [...call.allowed] }).catch(() => {
        call.waiting.delete(peer.id);
        showCallStatus(call);
      });
    }
  } catch (error) {
    if (activeCall !== call) return;
    endVideoCall(call);
    notice(error.message, 'error');
  }
});

$('accept-call-btn').addEventListener('click', async () => {
  if (!incomingCall) return;
  const invite = incomingCall;
  clearIncomingCall();
  const call = makeCall(invite);
  call.earlyCandidates = invite.candidates;
  call.admitted = invite.mode === 'private';
  openCall(call, invite.name);
  try {
    if (!await openCallMedia(call)) return;
    if (invite.mode === 'group') {
      call.timeout = setTimeout(() => {
        endVideoCall(call);
        notice('Panggilan grup sudah tidak tersedia.', 'error');
      }, CONNECT_TIMEOUT);
      await sendCallSignal(call.hostId, call, 'group-join');
    } else {
      const link = createCallLink(call, call.hostId, invite.name);
      link.remoteIce.push(...call.earlyCandidates);
      await setRemoteCallDescription(link, invite.sdp);
      await sendCallDescription(call, call.hostId, link, await link.connection.createAnswer());
    }
  } catch (error) {
    if (activeCall !== call) return;
    endVideoCall(call);
    notice(error.message, 'error');
  }
});

$('reject-call-btn').addEventListener('click', () => {
  if (!incomingCall) return;
  sendCallDeparture(incomingCall.hostId, incomingCall);
  clearIncomingCall();
});
$('end-call-btn').addEventListener('click', () => {
  if (activeCall) endVideoCall(activeCall);
});

for (const [id, kind] of [['toggle-mic-btn', 'audio'], ['toggle-cam-btn', 'video']]) {
  $(id).addEventListener('click', () => {
    const track = activeCall?.stream?.getTracks().find(item => item.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    $(id).classList.toggle('off', !track.enabled);
  });
}

function matchesCall(call, mode, callId) {
  return call?.mode === mode && (call.id === callId || (mode === 'private' && !callId));
}

async function handleIncomingSignal({ dari_id: peerId, dari: name, signal }) {
  if (typeof signal?.type !== 'string') return;
  const { type, callId } = signal;
  const mode = type.startsWith('group-') ? 'group' : 'private';
  const call = activeCall;
  const invite = incomingCall;

  if (type === 'group-invite' || (type === 'offer' && signal.mode !== 'group')) {
    if (mode === 'group' && (!callId || !Array.isArray(signal.invited) || !signal.invited.includes(state.id))) return;
    if (activeCall || incomingCall) {
      if (invite?.hostId !== peerId || !matchesCall(invite, mode, callId)) {
        await sendCallDeparture(peerId, { id: callId, mode });
      }
      return;
    }
    showIncomingCall({ id: callId, mode, hostId: peerId, name, sdp: signal.sdp, candidates: [],
      allowed: mode === 'group' ? [peerId, ...signal.invited] : [peerId] });
    return;
  }

  if (invite?.hostId === peerId && matchesCall(invite, mode, callId)) {
    if (type === 'hangup' || type === 'group-leave') clearIncomingCall();
    else if (type === 'candidate' && signal.candidate) invite.candidates.push(signal.candidate);
    return;
  }
  if (!matchesCall(call, mode, callId) || !call.allowed.has(peerId)) return;

  if (type === 'group-join' && call.hostId === state.id && call.waiting.delete(peerId)) {
    // The new participant offers to everyone already admitted, so each pair negotiates once.
    const members = [state.id, ...call.links.keys()];
    createCallLink(call, peerId, name);
    try {
      await sendCallSignal(peerId, call, 'group-ready', { members });
    } catch (error) {
      failCallLink(call, peerId);
    }
    return;
  }
  if (type === 'group-ready' && peerId === call.hostId && !call.admitted && Array.isArray(signal.members)) {
    call.admitted = true;
    clearTimeout(call.timeout);
    for (const memberId of new Set(signal.members)) {
      if (memberId === state.id || !call.allowed.has(memberId)) continue;
      const memberName = state.peers.find(peer => peer.id === memberId)?.name || 'Peer';
      dialCallPeer(call, memberId, memberName);
    }
    return;
  }
  if (type === 'group-leave' || type === 'hangup') {
    call.allowed.delete(peerId);
    call.waiting.delete(peerId);
    removeCallLink(call, peerId);
    if (mode === 'private' || (!call.admitted && peerId === call.hostId)) {
      endVideoCall(call, false);
      notice('Panggilan video berakhir.');
    } else showCallStatus(call);
    return;
  }
  if (type === 'candidate' && signal.candidate && !call.stream && peerId === call.hostId) {
    call.earlyCandidates.push(signal.candidate);
    return;
  }
  if (!call.admitted || !call.stream) return;

  let link = call.links.get(peerId);
  try {
    if (type === 'group-offer') {
      if (!link && call.hostId === state.id) return;
      link ||= createCallLink(call, peerId, name);
      if (link.connection.remoteDescription) return;
      await setRemoteCallDescription(link, signal.sdp);
      await sendCallDescription(call, peerId, link, await link.connection.createAnswer());
    } else if (link && (type === 'answer' || type === 'group-answer')) {
      if (link.connection.signalingState === 'have-local-offer') await setRemoteCallDescription(link, signal.sdp);
    } else if (link && (type === 'candidate' || type === 'group-candidate') && signal.candidate) {
      if (link.connection.remoteDescription) await link.connection.addIceCandidate(signal.candidate).catch(() => {});
      else link.remoteIce.push(signal.candidate);
    }
  } catch (error) {
    failCallLink(call, peerId);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshState();
  setInterval(refreshState, 1000);
});
