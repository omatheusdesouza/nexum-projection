// Controle remoto no celular: avançar, voltar, tela preta/espera, cronômetro e anotações.
import { io } from './socket.js';
import { h, icon, toast } from './ui.js';
import { SlideView, noteServerTime, serverNow } from './slides.js';

const $ = (id) => document.getElementById(id);
import { fileUrl, rpc, session } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);
const state = { panel: null, slides: [], live: { slideId: null, slide: null, mode: 'slide' }, timer: null };

// Celular aberto pelo QR code do painel: troca o código de uso único por uma sessão.
{
  const code = new URLSearchParams(location.search).get('parear');
  if (code) {
    try {
      const r = await rpc('nx_pair_consume', { p_code: code });
      session.set(r.token);
      history.replaceState(null, '', 'remoto.html');
    } catch (err) {
      alert(err.message || 'Este código expirou. Gere um novo QR code no painel do professor.');
      location.href = 'index.html';
    }
  }
}

$('r-prev').append(icon('prev'));
$('r-next').append(icon('next'));
$('r-full').addEventListener('click', () => sessionStorage.setItem('painel-completo', '1'));

const current = new SlideView($('r-current'), {
  srcFor, aspect: '16:9', staticVideo: true,
  placeholder: () => h('div', { class: 'waiting-mini', text: 'Tela de espera · toque em "Próximo" para começar' }),
});
const nextView = new SlideView($('r-next-view'), {
  srcFor, aspect: '16:9', staticVideo: true,
  placeholder: () => h('div', { class: 'waiting-mini', text: 'Fim da apresentação' }),
});

const buzz = () => { try { navigator.vibrate && navigator.vibrate(15); } catch { /* sem vibração */ } };
const liveIdx = () => (state.live.slideId == null ? -1 : state.slides.findIndex((s) => s.id === state.live.slideId));

function render() {
  const idx = liveIdx();
  const total = state.slides.length;
  current.show(state.live.slide || null);
  $('r-count').textContent = state.live.slide ? (idx >= 0 ? `Slide ${idx + 1} de ${total}` : 'Slide removido da lista') : `${total} slides · tela de espera`;
  const next = state.live.slide ? (idx >= 0 ? state.slides[idx + 1] : null) : state.slides[0];
  nextView.show(next || null);
  $('r-notes').textContent = (state.live.slide && (state.slides[idx] || state.live.slide).notes) || '';
  $('r-prev').disabled = !(idx > 0);
  $('r-next').disabled = !next;
  const mode = state.live.mode || 'slide';
  $('r-black').classList.toggle('on', mode === 'black');
  $('r-logo').classList.toggle('on', mode === 'logo');
  renderModeText();
}

const clock = (ms) => fmt(Math.ceil(ms / 1000));

function renderModeText() {
  const live = state.live;
  const mode = live.mode || 'slide';
  let text = { black: 'A plateia está vendo a TELA PRETA', logo: 'A plateia está vendo a TELA DE ESPERA', share: 'A plateia está vendo a tela do computador' }[mode];
  if (live.gvideo) text = `Vídeo da organização na tela: ${live.gvideo.item.label}`;
  else if (live.pres && live.pres.where !== 'standby') text = `Apresentação da organização na tela: ${live.pres.item.label}`;
  else if (mode === 'break' && live.breakUntil) text = `PAUSA da organização · volta em ${clock(live.breakUntil - serverNow())}`;
  else if (live.moment && live.moment.kind !== 'palestra' && live.moment.startedAt) {
    text = `${live.moment.title} · ${clock((live.moment.endsAt || live.moment.startedAt + live.moment.durationMin * 60e3) - serverNow())} · aguardando a organização`;
  }
  $('r-mode').textContent = text || '';
  $('r-mode').classList.toggle('hidden', !text);
}
setInterval(renderModeText, 500);

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60);
  const hh = Math.floor(m / 60);
  return hh ? `${hh}:${String(m % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : `${m}:${String(sec % 60).padStart(2, '0')}`;
}

function renderTimer() {
  const t = state.timer;
  const el = $('r-timer');
  if (!t) return;
  const elapsed = (t.elapsed + (t.running && t.startedAt ? Math.max(0, serverNow() - t.startedAt) : 0)) / 1000;
  el.className = 'r-timer';
  if (t.durationMin) {
    const rem = t.durationMin * 60 - elapsed;
    if (rem < 0) { el.textContent = `+${fmt(-rem)}`; el.classList.add('over'); $('r-timer-sub').textContent = 'tempo esgotado'; }
    else {
      el.textContent = fmt(Math.ceil(rem));
      if (rem <= 300) el.classList.add('danger'); else if (rem <= 600) el.classList.add('warn');
      $('r-timer-sub').textContent = t.running ? 'restantes' : t.started ? 'restantes (pausado)' : 'a organização inicia';
    }
  } else {
    el.textContent = fmt(elapsed);
    $('r-timer-sub').textContent = t.running ? 'decorridos' : t.started ? 'cronômetro pausado' : 'a organização inicia';
  }
}
setInterval(renderTimer, 500);

// ---------- Comandos ----------

const socket = io({ auth: { kind: 'painel' } });
const send = (ev, msg) => {
  buzz();
  if (!socket.connected) { toast('Sem conexão com o servidor.', 'error'); return; }
  socket.emit(ev, msg, (r) => { if (r && !r.ok) toast(r.error, 'error'); });
};
$('r-next').addEventListener('click', () => send('nav', { dir: 1 }));
$('r-prev').addEventListener('click', () => send('nav', { dir: -1 }));
$('r-black').addEventListener('click', () => send('mode', { mode: state.live.mode === 'black' ? 'slide' : 'black' }));
$('r-logo').addEventListener('click', () => send('mode', { mode: state.live.mode === 'logo' ? 'slide' : 'logo' }));

// Deslizar o dedo sobre o slide também troca de slide.
let touchX = null;
$('r-current').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$('r-current').addEventListener('touchend', (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 50) send('nav', { dir: dx < 0 ? 1 : -1 });
});

// ---------- Tempo real ----------

socket.on('connect', () => { $('r-conn').classList.add('on'); $('r-offline').classList.add('hidden'); });
socket.on('disconnect', () => { $('r-conn').classList.remove('on'); $('r-offline').classList.remove('hidden'); });
socket.on('connect_error', (err) => {
  if (['nao-autenticado', 'nao-autorizado'].includes(err.message)) { location.href = 'index.html'; return; }
  $('r-offline').classList.remove('hidden');
  setTimeout(() => { if (!socket.connected) socket.connect(); }, 4000);
});

socket.on('snapshot', (s) => {
  noteServerTime(s.live && s.live.serverNow);
  state.panel = s.panel;
  state.slides = s.slides;
  state.live = s.live;
  state.timer = s.timer;
  $('r-name').textContent = s.panel.name;
  document.title = `${s.panel.name} · Controle remoto`;
  $('r-messages').replaceChildren();
  (s.messages || []).forEach(showMessage);
  render();
  renderTimer();
});
socket.on('slides', (slides) => { state.slides = slides; render(); });
socket.on('live', (live) => { noteServerTime(live.serverNow); state.live = live; render(); });
socket.on('timer', (t) => { noteServerTime(t.serverNow); state.timer = t; renderTimer(); });
socket.on('notes', ({ slideId, notes }) => {
  const s = state.slides.find((x) => x.id === slideId);
  if (s) s.notes = notes;
  if (state.live.slide && state.live.slide.id === slideId) state.live.slide.notes = notes;
  render();
});
socket.on('panel', (p) => { $('r-name').textContent = p.name; });
socket.on('encerrado', () => { alert('Este acesso foi encerrado pelo gestor. Entre de novo.'); location.href = 'index.html'; });

function showMessage(m) {
  if (document.querySelector(`.r-msg[data-id="${m.id}"]`)) return;
  const ok = h('button', { type: 'button', text: 'OK' });
  const card = h('div', { class: 'r-msg', dataset: { id: String(m.id) } }, h('div', { text: m.text }), ok);
  ok.addEventListener('click', () => { card.remove(); socket.emit('message:read', { id: m.id }); });
  $('r-messages').append(card);
  buzz();
}
socket.on('message', showMessage);
socket.on('message:read', ({ id }) => document.querySelector(`.r-msg[data-id="${id}"]`)?.remove());

// Mantém a tela do celular acesa durante a palestra.
let lock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch { /* não suportado */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
document.addEventListener('click', keepAwake, { once: true });
