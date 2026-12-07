// TV de retorno: a tela do palestrante, com o slide que a plateia vê, o timer da palestra,
// a hora, o próximo slide, as anotações (se o gestor ligar) e os alertas da organização.
// Aberta por um link gerado pelo gestor, sem senha. Nunca toca som.
import { io } from './socket.js';
import { SlideView, preload, syncPlayer, noteServerTime, serverNow } from './slides.js';
import { InkLayer } from './ink.js';

const token = new URLSearchParams(location.search).get('t') || '';
import { fileUrl } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);
const $ = (id) => document.getElementById(id);

let state = null;
let player = null;

const empty = (text) => () => {
  const d = document.createElement('div');
  d.className = 'rt-empty';
  d.textContent = text;
  return d;
};

// ---------- Slide atual e próximo ----------

const current = new SlideView($('rt-current'), {
  srcFor,
  muted: true,
  placeholder: empty('Nenhum slide no projetor'),
  onPlayer: (p) => { player = p; applyVideo(); },
});
const ink = new InkLayer(current);
const next = new SlideView($('rt-next'), { srcFor, staticVideo: true, placeholder: empty('') });

function applyVideo() {
  if (!player || !state || !state.live || !state.live.video) return;
  player.setMuted(true);
  syncPlayer(player, state.live.video).catch(() => {});
}
setInterval(() => { if (player && state && state.live && state.live.video && state.live.video.playing) applyVideo(); }, 3000);

function liveSlide() {
  if (!state || !state.live || state.live.slideId == null) return null;
  return state.slides.find((s) => s.id === state.live.slideId) || state.live.slide || null;
}

function renderSlides() {
  const live = liveSlide();
  current.show(live);
  const idx = live ? state.slides.findIndex((s) => s.id === live.id) : -1;
  $('rt-counter').textContent = live && idx >= 0 ? `Slide ${idx + 1} de ${state.slides.length}` : '';
  const nx = live ? (idx >= 0 ? state.slides[idx + 1] : null) : state.slides[0];
  next.show(nx || null);
  next.root.querySelector('.rt-next-end')?.remove();
  if (!nx && state.slides.length) {
    const end = document.createElement('div');
    end.className = 'rt-next-end';
    end.textContent = 'Último slide';
    next.root.append(end);
  }
  renderNotes();
}

function renderNotes() {
  const on = !!(state && state.screen && state.screen.notes);
  $('rt-notes-box').classList.toggle('hidden', !on);
  if (!on) return;
  const live = liveSlide();
  const text = live && live.notes ? live.notes.trim() : '';
  const box = $('rt-notes');
  box.textContent = text || 'Sem anotações neste slide.';
  box.classList.toggle('empty', !text);
}

// ---------- O que a plateia vê (quando não é o slide) ----------

const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function audienceNotice() {
  const l = state && state.live;
  if (!l) return '';
  if (l.gvideo) return `A plateia está vendo um vídeo da organização: "${l.gvideo.item.label}"`;
  if (l.pres && l.pres.where !== 'standby') return `A plateia está vendo a apresentação da organização: "${l.pres.item.label}"`;
  if (l.mode === 'black') return 'Tela preta na projeção';
  if (l.mode === 'break') return `PAUSA · volta às ${hhmm(l.breakUntil)}`;
  if (l.moment && l.moment.kind !== 'palestra') return `${l.moment.title} · a plateia vê a contagem deste momento`;
  if (l.mode === 'share') return 'A plateia está vendo a tela do computador';
  if (l.mode === 'logo') return l.pres ? `Tela de espera com a apresentação "${l.pres.item.label}"` : 'Tela de espera na projeção';
  return '';
}

function renderStatus() {
  const text = audienceNotice();
  const el = $('rt-status');
  el.textContent = text;
  el.classList.toggle('hidden', !text);
  el.parentElement.classList.toggle('covered', !!text);
  const l = state && state.live;
  ink.setVisible(!!l && l.mode === 'slide' && !l.gvideo && !(l.pres && l.pres.where !== 'standby') && !(l.moment && l.moment.kind !== 'palestra'));
}

// ---------- Timer ----------

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
function fmtDuration(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

function renderTimer() {
  $('rt-clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const t = state && state.timer;
  if (!t) return;
  const box = document.querySelector('.rt-timer-box');
  box.classList.remove('warn', 'danger', 'over', 'waiting');
  const moment = state.live && state.live.moment;
  // Antes de a palestra começar: a contagem do momento atual (check-in, coffee break...).
  if (!t.started && moment && moment.kind !== 'palestra' && moment.startedAt) {
    const left = ((moment.endsAt || moment.startedAt + moment.durationMin * 60e3) - serverNow()) / 1000;
    $('rt-timer-title').textContent = moment.title;
    $('rt-timer').textContent = fmt(Math.ceil(left));
    $('rt-timer-sub').textContent = moment.next ? `A seguir: ${moment.next.title}` : 'Aguardando a organização';
    box.classList.add('waiting');
    return;
  }
  $('rt-timer-title').textContent = 'Tempo da palestra';
  const elapsed = (t.elapsed + (t.running && t.startedAt ? Math.max(0, serverNow() - t.startedAt) : 0)) / 1000;
  let sub;
  if (t.durationMin) {
    const remaining = t.durationMin * 60 - elapsed;
    if (remaining < 0) {
      $('rt-timer').textContent = `+${fmt(-remaining)}`;
      box.classList.add('over');
      sub = 'Tempo esgotado';
    } else {
      $('rt-timer').textContent = fmt(Math.ceil(remaining));
      if (remaining <= 300) box.classList.add('danger');
      else if (remaining <= 600) box.classList.add('warn');
      sub = `restantes de ${fmtDuration(t.durationMin)}`;
    }
  } else {
    $('rt-timer').textContent = fmt(elapsed);
    sub = 'tempo decorrido';
  }
  if (!t.started) { sub = t.durationMin ? `Duração: ${fmtDuration(t.durationMin)} · aguardando a organização iniciar` : 'Aguardando a organização iniciar'; box.classList.add('waiting'); }
  else if (!t.running) sub += ' · pausado';
  $('rt-timer-sub').textContent = sub;
}
setInterval(renderTimer, 250);

// ---------- Alerta da organização ----------

let alertId = null;
function renderAlert() {
  const a = state && state.alert;
  const box = $('rt-alert');
  box.classList.toggle('hidden', !a);
  if (!a) { alertId = null; return; }
  if (a.id === alertId) return;
  alertId = a.id;
  const tag = document.createElement('span');
  tag.className = 'rt-alert-tag';
  tag.textContent = `Organização · ${hhmm(a.createdAt)}`;
  const text = document.createElement('span');
  text.className = 'rt-alert-text';
  text.textContent = a.text;
  box.replaceChildren(tag, text);
  // Pisca nos primeiros segundos para chamar a atenção.
  box.classList.remove('fresh');
  void box.offsetWidth;
  box.classList.add('fresh');
}

// ---------- Tudo ----------

function applyLayout() {
  const layout = state && state.screen && state.screen.layout === 'timer' ? 'timer' : 'split';
  document.body.classList.toggle('layout-timer', layout === 'timer');
  document.body.classList.toggle('layout-split', layout === 'split');
}

function render() {
  if (!state) return;
  applyLayout();
  renderSlides();
  renderStatus();
  renderTimer();
  renderAlert();
  if (player && state.live && state.live.mode !== 'slide' && !player.paused) player.pause();
}

// ---------- Mensagens (link inválido, painel desativado...) ----------

const MESSAGES = {
  'link-invalido': ['Este link da TV de retorno não é válido', 'Ele pode ter sido substituído ou removido pelo gestor. Peça o link atualizado.'],
  'link-substituido': ['Este link da TV de retorno foi substituído', 'O gestor gerou um link novo para esta TV. Abra o link atualizado.'],
  'tela-removida': ['Esta TV de retorno foi removida', 'Fale com o gestor para receber um novo link.'],
  'painel-desativado': ['TV de retorno indisponível', 'Este painel está desativado no momento. A tela volta sozinha quando o gestor ativá-lo.'],
  'fora-do-periodo': ['Fora do horário', 'Este painel não está liberado agora. A tela começa sozinha no horário definido.'],
  'painel-indisponivel': ['TV de retorno indisponível', 'A tela volta sozinha quando o painel for liberado.'],
  conectando: ['Conectando…', 'Aguardando o servidor. Verifique se este computador está na mesma rede.'],
};
const FINAL = new Set(['link-invalido', 'link-substituido', 'tela-removida']);

function showMessage(code) {
  const [title, text] = MESSAGES[code] || ['TV de retorno indisponível', 'Tentando reconectar…'];
  const h1 = document.createElement('h1');
  h1.textContent = title;
  const p = document.createElement('p');
  p.textContent = text;
  $('message').replaceChildren(h1, p);
  $('message').classList.remove('hidden');
}
const hideMessage = () => $('message').classList.add('hidden');
function setConn(text) {
  $('conn').textContent = text || '';
  $('conn').classList.toggle('hidden', !text);
}

// ---------- Canal local com o painel aberto no mesmo computador ----------
// Sem servidor, o painel deste computador continua avisando qual slide está no ar.

let channel = null;
function openChannel(panelId) {
  if (channel || !('BroadcastChannel' in window)) return;
  channel = new BroadcastChannel(`projecao-${panelId}`);
  channel.onmessage = (e) => {
    const m = e.data || {};
    if (!state || socket.connected) return;
    if (m.type === 'live' && m.live) { state.live = m.live; render(); }
    if (m.type === 'mode' && state.live) { state.live.mode = m.mode; render(); }
  };
}

// ---------- Conexão em tempo real ----------

const socket = io({ auth: { kind: 'projecao', token }, reconnectionDelayMax: 5000 });
let stopped = false;

socket.on('connect', () => { setConn(''); hideMessage(); });

socket.on('snapshot', (snap) => {
  // Link de uma tela de projeção aberto aqui por engano: vai para a projeção.
  if (snap.screen && snap.screen.kind !== 'retorno') { stopped = true; location.replace(`projecao.html?t=${encodeURIComponent(token)}`); return; }
  state = snap;
  noteServerTime(snap.live && snap.live.serverNow);
  if (snap.timer) noteServerTime(snap.timer.serverNow);
  document.title = `${snap.panel.name} · ${snap.screen.name}`;
  openChannel(snap.panel.id);
  reportFullscreen();
  preload(snap.slides, srcFor);
  ink.setStrokes(snap.ink);
  render();
});

socket.on('slides', (slides) => {
  if (!state) return;
  // A lista com anotações (só para TVs com anotações) chega depois da lista pública: não apaga as anotações.
  const notes = new Map(state.slides.filter((s) => s.notes !== undefined).map((s) => [s.id, s.notes]));
  state.slides = slides.map((s) => (s.notes === undefined && notes.has(s.id) ? { ...s, notes: notes.get(s.id) } : s));
  preload(slides, srcFor);
  renderSlides();
});

socket.on('live', (live) => {
  if (!state) return;
  noteServerTime(live.serverNow);
  if (state.live && live.slideId !== state.live.slideId) ink.clear();
  state.live = live;
  render();
  applyVideo();
});

socket.on('video', (v) => {
  if (!state || !state.live || v.slideId !== state.live.slideId) return;
  noteServerTime(v.serverNow);
  state.live.video = { playing: v.playing, position: v.position, updatedAt: v.updatedAt, loop: v.loop };
  applyVideo();
});

socket.on('timer', (t) => { if (!state) return; noteServerTime(t.serverNow); state.timer = t; renderTimer(); });
socket.on('alert', (a) => { if (!state) return; state.alert = a; renderAlert(); });
socket.on('notes', ({ slideId, notes }) => {
  if (!state) return;
  const s = state.slides.find((x) => x.id === slideId);
  if (s) s.notes = notes;
  renderNotes();
});
socket.on('branding', (b) => { if (state) state.branding = b; });

socket.on('ink:add', (s) => ink.add(s));
socket.on('ink:clear', () => ink.clear());
socket.on('pointer', (p) => ink.setPointer(p));

socket.on('encerrado', ({ reason }) => {
  if (FINAL.has(reason)) stopped = true;
  showMessage(reason);
});

socket.on('disconnect', (reason) => {
  if (stopped) return;
  setConn('Sem conexão · mostrando a última informação');
  ink.setPointer(null);
  if (reason === 'io server disconnect') setTimeout(() => !stopped && socket.connect(), 3000);
});

socket.on('connect_error', (err) => {
  const code = err && err.message;
  if (MESSAGES[code]) {
    if (FINAL.has(code)) { stopped = true; showMessage(code); return; }
    showMessage(code);
  } else if (state) {
    setConn('Sem conexão · mostrando a última informação');
  } else {
    showMessage('conectando');
  }
  setTimeout(() => { if (!stopped && !socket.connected) socket.connect(); }, 5000);
});


// ---------- Tela cheia (mesmas proteções da projeção) ----------

const isFullscreen = () => !!document.fullscreenElement;
async function enterFullscreen() {
  if (isFullscreen()) return true;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    lockEscape();
    return true;
  } catch {
    return false;
  }
}
// Em tela cheia, um toque no Esc não tira da tela cheia: é preciso SEGURAR o Esc (Chrome/Edge, endereço seguro).
function lockEscape() {
  try { if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {}); } catch { /* sem suporte */ }
}
// Avisa o painel aberto neste computador se a TV está ou não em tela cheia.
function reportFullscreen() {
  if (!channel || !state) return;
  channel.postMessage({ type: 'fs', on: isFullscreen(), screenId: state.screen.id, name: state.screen.name });
}
// O painel pode pedir para voltar à tela cheia (o clique de quem está no painel vale para esta janela).
window.addEventListener('message', async (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== 'fullscreen') return;
  const ok = await enterFullscreen();
  if (!ok && channel && state) channel.postMessage({ type: 'fs-fail', screenId: state.screen.id });
});

const hint = $('fs-hint');
let hintTimer;
function updateHint() {
  hint.classList.toggle('hidden', isFullscreen());
  hint.classList.remove('faded');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hint.classList.add('faded'), 4000);
}
hint.addEventListener('click', enterFullscreen);
// Duplo clique só ENTRA na tela cheia (nunca sai).
document.addEventListener('dblclick', enterFullscreen);

// Passador com esta janela selecionada: as teclas vão para o painel aberto neste computador.
const FORWARD = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'ArrowLeft', 'ArrowUp', 'PageUp',
  'Backspace', 'Home', 'End', 'b', 'B', '.', 'w', 'W', ',']);
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'F5') { e.preventDefault(); enterFullscreen(); return; }
  if (e.key === 'f' || e.key === 'F') { enterFullscreen(); return; }
  if (FORWARD.has(e.key) && channel) {
    e.preventDefault();
    channel.postMessage({ type: 'key', key: e.key });
  }
});

window.addEventListener('beforeunload', (e) => {
  if (stopped) return;
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('fullscreenchange', () => {
  updateHint();
  requestWakeLock();
  if (isFullscreen()) lockEscape();
  reportFullscreen();
});
setInterval(reportFullscreen, 5000);

let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 2500);
  if (!isFullscreen()) updateHint();
}
document.addEventListener('mousemove', wake);
wake();

let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* não suportado */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWakeLock(); });
requestWakeLock();
updateHint();
