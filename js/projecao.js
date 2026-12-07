// Tela de projeção (o que a plateia vê). Aberta por um link gerado pelo gestor, sem senha.
import { io } from './socket.js';
import { SlideView, preload, syncPlayer, noteServerTime, serverNow, presPage, isVideo } from './slides.js';
import { InkLayer } from './ink.js';
import { ShareViewer } from './share.js';
import { AmbientMusic } from './music.js';

const token = new URLSearchParams(location.search).get('t') || '';
import { fileUrl } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);
// Espelho: miniatura da projeção na página "Controle da sala" do gestor (sem som e sem avisos).
const mirror = new URLSearchParams(location.search).has('espelho');
if (mirror) document.body.classList.add('mirror');

const els = {
  view: document.getElementById('view'),
  message: document.getElementById('message'),
  hint: document.getElementById('fs-hint'),
  conn: document.getElementById('conn'),
  sound: document.getElementById('sound-hint'),
  black: document.getElementById('black'),
  standby: document.getElementById('standby'),
  qr: document.getElementById('qr'),
  gvideo: document.getElementById('gvideo'),
  pres: document.getElementById('pres'),
};

let state = null;
let player = null;
const music = new AmbientMusic();

/** O gestor escolhe quais telas tocam som (para não dar eco com dois telões na mesma sala). */
const soundOn = () => !mirror && (!state || !state.screen || state.screen.sound !== false);

// ---------- Telas de espera ----------

function waitingScreen(sub) {
  const box = document.createElement('div');
  box.className = 'waiting';
  if (state && state.branding && state.branding.logo) {
    const img = document.createElement('img');
    img.className = 'w-logo';
    img.src = state.branding.logo;
    img.alt = '';
    box.append(img);
  }
  const t = document.createElement('div');
  t.className = 'w-title';
  t.textContent = state && state.panel ? state.panel.name : '';
  const s = document.createElement('div');
  s.className = 'w-sub';
  s.textContent = sub;
  box.append(t, s);
  // Assinatura dos 10 anos da Excelência Educação em todas as telas de espera.
  const sig = document.createElement('img');
  sig.className = 'w-10anos';
  sig.src = 'img/excelencia-10-anos.png';
  sig.alt = 'Excelência Educação · 10 anos';
  box.append(sig);
  return box;
}

// ---------- Vídeo ----------

/** Ajusta o vídeo ao comando do professor. Se o navegador bloquear o som, toca sem som e pede um clique. */
function applyVideo() {
  if (!player || !state || !state.live || !state.live.video) return;
  const vs = state.live.video;
  if (!soundOn()) player.setMuted(true);
  syncPlayer(player, vs).catch(() => {
    player.setMuted(true);
    els.sound.classList.remove('hidden');
    syncPlayer(player, vs).catch(() => {});
  });
  // YouTube não avisa quando bloqueia o som: confere depois de um instante.
  if (vs.playing) {
    const p = player;
    setTimeout(() => {
      if (p === player && state.live.video && state.live.video.playing && p.paused) {
        p.setMuted(true);
        els.sound.classList.remove('hidden');
        p.play();
      }
    }, 1500);
  }
}

els.sound.addEventListener('click', (e) => {
  e.stopPropagation();
  unlockSound();
});

/** Um clique na tela da projeção libera o som (regra dos navegadores). */
function unlockSound() {
  els.sound.classList.add('hidden');
  if (!soundOn()) return;
  if (player) { player.setMuted(false); applyVideo(); }
  shareVideo.muted = false;
  shareVideo.play().catch(() => {});
  music.unlock().then(() => applyMusic());
}
document.addEventListener('pointerdown', () => { if (soundOn() && (music.blocked || !els.sound.classList.contains('hidden'))) unlockSound(); });

setInterval(() => { if (player && state && state.live.video && state.live.video.playing) applyVideo(); }, 3000);

const view = new SlideView(els.view, {
  srcFor,
  onPlayer: (p) => {
    player = p;
    els.sound.classList.add('hidden');
    applyVideo();
  },
  placeholder: () => waitingScreen('A apresentação vai começar em instantes'),
});

// Caneta e ponteiro do professor
const ink = new InkLayer(view);

// Tela compartilhada pelo professor
const shareVideo = document.createElement('video');
shareVideo.className = 'share-video hidden';
shareVideo.autoplay = true;
shareVideo.playsInline = true;
view.stage.append(shareVideo);

function liveSlide() {
  if (!state || !state.live || state.live.slideId == null) return null;
  return state.live.slide || state.slides.find((s) => s.id === state.live.slideId) || null;
}

// ---------- Intervalo, QR code e música ----------

function fmtCount(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function breakScreen() {
  const box = waitingScreen('');
  const until = state.live.breakUntil;
  const tag = document.createElement('div');
  tag.className = 'w-break';
  tag.textContent = 'Intervalo';
  const count = document.createElement('div');
  count.className = 'w-count';
  count.id = 'break-count';
  const sub = box.querySelector('.w-sub');
  box.insertBefore(tag, box.querySelector('.w-title'));
  box.insertBefore(count, sub);
  box._until = until;
  updateBreak(box);
  return box;
}

function updateBreak(box = els.standby.firstChild) {
  if (!box || !box._until) return;
  const left = box._until - serverNow();
  box.querySelector('#break-count').textContent = left > 0 ? fmtCount(left) : '0:00';
  const at = new Date(box._until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  let sub;
  if (box._next !== undefined) sub = box._next ? `A seguir: ${box._next} · previsto para ${left > 0 ? at : 'daqui a instantes'}` : (left > 0 ? `Até ${at}` : 'Em instantes');
  else sub = left > 0 ? `Voltamos às ${at}` : 'Voltamos em instantes';
  box.querySelector('.w-sub').textContent = sub;
}
setInterval(() => updateBreak(), 500);

// ---------- Vídeo da organização (repositório do gestor), por cima de tudo ----------

const gvSrc = (s) => fileUrl(s.fileKey);
let gplayer = null;
const gview = new SlideView(els.gvideo, {
  srcFor: gvSrc,
  onPlayer: (p, slide) => {
    gplayer = p;
    if (!p) return;
    if (!soundOn()) p.setMuted(true);
    p.on('ended', () => {
      const gv = state && state.live && state.live.gvideo;
      if (!mirror && soundOn() && gv && slide && gv.item.id === slide.itemId && !gv.loop) socket.emit('gvideo:ended', { itemId: slide.itemId });
    });
    syncGvideo();
  },
});

function syncGvideo() {
  const gv = state && state.live && state.live.gvideo;
  if (!gplayer || !gv) return;
  if (!soundOn()) gplayer.setMuted(true);
  syncPlayer(gplayer, gv).catch(() => {
    gplayer.setMuted(true);
    if (soundOn()) els.sound.classList.remove('hidden');
    syncPlayer(gplayer, gv).catch(() => {});
  });
}
setInterval(() => { const gv = state && state.live && state.live.gvideo; if (gv && gv.playing) syncGvideo(); }, 3000);

function applyGvideo(gv) {
  els.gvideo.classList.toggle('hidden', !gv);
  if (!gv) { if (gview.slide) gview.show(null); return; }
  const it = gv.item;
  gview.setFormat(state.screen.aspect, 'contain');
  gview.show({ id: `g${it.id}`, itemId: it.id, type: it.type, url: it.url, fileKey: it.fileKey, label: it.label });
  syncGvideo();
}

// ---------- Apresentação da organização (PDF, imagem ou vídeo do repositório) ----------

let pplayer = null;
const pview = new SlideView(els.pres, {
  srcFor: gvSrc,
  onPlayer: (p, slide) => {
    pplayer = p;
    if (!p) return;
    if (!soundOn()) p.setMuted(true);
    p.on('ended', () => {
      const pr = state && state.live && state.live.pres;
      if (!mirror && soundOn() && pr && slide && pr.item.id === slide.itemId && !pr.loop) socket.emit('pres:ended', { itemId: slide.itemId });
    });
    syncPres();
  },
});

/** A apresentação está aparecendo agora? ("tela de espera" = só quando a plateia veria a espera). */
function presVisible() {
  const pr = state && state.live && state.live.pres;
  if (!pr) return false;
  if (pr.where !== 'standby') return true;
  const mode = state.live.mode;
  if (mode === 'break' || mode === 'black' || mode === 'share' || momentCovers()) return false;
  return mode === 'logo' || !liveSlide();
}

function syncPres() {
  const pr = state && state.live && state.live.pres;
  if (!pplayer || !pr) return;
  const vs = { ...pr, playing: pr.playing && presVisible() };
  if (!soundOn()) pplayer.setMuted(true);
  syncPlayer(pplayer, vs).catch(() => {
    pplayer.setMuted(true);
    if (soundOn()) els.sound.classList.remove('hidden');
    syncPlayer(pplayer, vs).catch(() => {});
  });
}

function applyPres() {
  const pr = state && state.live && state.live.pres;
  const visible = presVisible();
  const wasHidden = els.pres.classList.contains('hidden');
  els.pres.classList.toggle('hidden', !visible);
  els.pres.classList.toggle('standby', !!pr && pr.where === 'standby');
  if (!pr) { if (pview.slide) pview.show(null); pplayer = null; return; }
  if (!visible) { if (pplayer && !pplayer.paused) pplayer.pause(); return; }
  const it = pr.item;
  const page = it.type === 'pdf' ? presPage(pr) : 0;
  pview.setFormat(state.screen.aspect, 'contain');
  // Uma tela escondida não tem tamanho: ao aparecer, desenha de novo.
  pview.show({ id: `p${it.id}-${page}`, itemId: it.id, type: it.type, url: it.url, fileKey: it.fileKey, label: it.label, page: page + 1 }, wasHidden);
  if (isVideo({ type: it.type })) syncPres();
}
// O PDF no automático vira a página sozinho; o vídeo confere a posição de tempos em tempos.
setInterval(() => {
  const pr = state && state.live && state.live.pres;
  if (!pr) return;
  if (pr.item.type === 'pdf') applyPres();
}, 500);
setInterval(() => { const pr = state && state.live && state.live.pres; if (pr && pr.playing && isVideo({ type: pr.item.type })) syncPres(); }, 3000);

function applyQR() {
  const qr = state && state.live && state.live.qr;
  const mode = state && state.live ? state.live.mode : 'slide';
  if (!qr || mode === 'black' || (state.live && state.live.gvideo)) { els.qr.classList.add('hidden'); els.qr.dataset.url = ''; return; }
  if (els.qr.dataset.url !== qr.url || els.qr.dataset.label !== qr.label) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`;
    const label = document.createElement('div');
    label.className = 'qr-label';
    label.textContent = qr.label || '';
    els.qr.replaceChildren(img, label);
    els.qr.dataset.url = qr.url;
    els.qr.dataset.label = qr.label;
  }
  els.qr.className = `qr-overlay ${qr.size === 'big' ? 'big' : 'normal'}`;
}

/** A música para enquanto um vídeo (da organização ou do professor) está tocando. */
function videoPlayingNow() {
  const live = state && state.live;
  if (!live) return false;
  if (live.gvideo && live.gvideo.playing) return true;
  if (live.pres && live.pres.playing && isVideo({ type: live.pres.item.type }) && presVisible()) return true;
  return !!(player && live.video && live.video.playing && live.mode === 'slide' && !momentCovers());
}

function applyMusic() {
  const m = state && state.live && state.live.music;
  if (!m || !soundOn() || videoPlayingNow()) { music.stop(); return; }
  music.apply(m);
  if (m.on && music.blocked) els.sound.classList.remove('hidden');
}

/** Momento da programação que não é palestra (check-in, coffee break...): a plateia vê a contagem dele. */
function momentCovers() {
  const m = state && state.live && state.live.moment;
  return !!(m && m.kind !== 'palestra');
}

/** Depois de "Encerrar o dia": a tela de espera se despede até o próximo dia do curso. */
function dayClosedText() {
  const l = state && state.live;
  if (!l || !l.dayClosed) return '';
  const next = (l.courseDays || [])[l.dayClosed];
  if (!next) return (l.courseDays || []).length ? 'Obrigado pela presença!' : 'Até amanhã!';
  const [, mm, dd] = next.split('-');
  return `Até amanhã! Voltamos no dia ${dd}/${mm}.`;
}

function momentScreen() {
  const m = state.live.moment;
  const box = waitingScreen('');
  const tag = document.createElement('div');
  tag.className = 'w-break';
  tag.textContent = m.title;
  const count = document.createElement('div');
  count.className = 'w-count';
  count.id = 'break-count';
  box.insertBefore(tag, box.querySelector('.w-title'));
  box.insertBefore(count, box.querySelector('.w-sub'));
  box._until = m.endsAt || (m.startedAt || serverNow()) + m.durationMin * 60e3;
  box._next = m.next ? m.next.title : '';
  updateBreak(box);
  return box;
}

function applyMode() {
  const mode = state && state.live ? state.live.mode : 'slide';
  const gv = state && state.live && state.live.gvideo;
  els.black.classList.toggle('hidden', mode !== 'black');
  // Ordem: pausa do gestor > momento da programação > tela de espera do professor > slide.
  let cover = null;
  if (mode === 'break') cover = 'break';
  else if (momentCovers()) cover = 'moment';
  else if (mode === 'logo') cover = 'logo';
  if (cover) {
    const m = state.live.moment;
    const key = `${cover}:${state.live.breakUntil || ''}:${m ? `${m.id}/${m.startedAt}/${m.endsAt}` : ''}:${state.branding && state.branding.logo}:${state.live.dayClosed || ''}`;
    if (els.standby.dataset.key !== key) {
      els.standby.replaceChildren(cover === 'break' ? breakScreen() : cover === 'moment' ? momentScreen() : waitingScreen(dayClosedText() || 'Voltamos em instantes'));
      els.standby.dataset.key = key;
    }
    els.standby.classList.remove('hidden');
  } else {
    els.standby.classList.add('hidden');
    els.standby.dataset.key = '';
  }
  applyGvideo(gv);
  applyPres();
  applyQR();
  applyMusic();
  shareVideo.classList.toggle('hidden', mode !== 'share');
  // O desenho e o ponteiro pertencem ao slide: somem enquanto a plateia vê outra coisa.
  ink.setVisible(mode === 'slide');
  // Pausa o vídeo do slide enquanto a plateia não está vendo o slide.
  // Pausa o vídeo do slide enquanto a plateia vê outra coisa (momento, pausa, vídeo da organização...).
  const presCover = state && state.live && state.live.pres && state.live.pres.where !== 'standby';
  if ((mode !== 'slide' || momentCovers() || gv || presCover) && player && !player.paused) player.pause();
}

function render() {
  view.show(liveSlide());
  applyMode();
}

// ---------- Mensagens (link inválido, painel desativado...) ----------

const MESSAGES = {
  'link-invalido': ['Este link de projeção não é válido', 'Ele pode ter sido substituído ou removido pelo gestor. Peça o link atualizado.'],
  'link-substituido': ['Este link de projeção foi substituído', 'O gestor gerou um link novo para esta tela. Abra o link atualizado.'],
  'tela-removida': ['Esta tela de projeção foi removida', 'Fale com o gestor para receber um novo link.'],
  'painel-desativado': ['Projeção indisponível', 'Este painel está desativado no momento. A projeção volta sozinha quando o gestor ativá-lo.'],
  'fora-do-periodo': ['Projeção fora do horário', 'Este painel não está liberado agora. A projeção começa sozinha no horário definido.'],
  'painel-indisponivel': ['Projeção indisponível', 'A projeção volta sozinha quando o painel for liberado.'],
  conectando: ['Conectando…', 'Aguardando o servidor de projeção. Verifique se este computador está na mesma rede.'],
};
const FINAL = new Set(['link-invalido', 'link-substituido', 'tela-removida']);

function showMessage(code) {
  const [title, text] = MESSAGES[code] || ['Projeção indisponível', 'Tentando reconectar…'];
  const h1 = document.createElement('h1');
  h1.textContent = title;
  const p = document.createElement('p');
  p.textContent = text;
  els.message.replaceChildren(h1, p);
  els.message.classList.remove('hidden');
}
function hideMessage() { els.message.classList.add('hidden'); }

function setConn(text) {
  els.conn.textContent = text || '';
  els.conn.classList.toggle('hidden', !text);
}

// ---------- Sem internet: canal local com o painel do professor no mesmo computador ----------
// Se a conexão com o servidor cair, o painel do professor aberto neste mesmo computador
// continua comandando esta projeção diretamente, com os slides que já foram baixados.

let channel = null;
let localOverride = false;
let holdTimer = null;

function openChannel(panelId) {
  if (channel || !('BroadcastChannel' in window)) return;
  channel = new BroadcastChannel(`projecao-${panelId}`);
  channel.onmessage = (e) => {
    const m = e.data || {};
    if (!state) return;
    if (m.type === 'live' && m.live) {
      if (m.live.slideId !== state.live.slideId) ink.clear(); // o desenho pertence ao slide anterior
      state.live = m.live;
      localOverride = true;
      render();
      applyVideo();
    }
    if (m.type === 'mode' && state.live) { state.live.mode = m.mode; localOverride = true; applyMode(); }
  };
}

// ---------- Conexão em tempo real ----------

const socket = io({ auth: { kind: 'projecao', token, mirror }, reconnectionDelayMax: 5000 });
const share = new ShareViewer(socket, shareVideo);
share.onStream = () => {
  shareVideo.muted = !soundOn();
  shareVideo.play().catch(() => {
    shareVideo.muted = true;
    shareVideo.play().catch(() => {});
    els.sound.classList.remove('hidden');
  });
};
let stopped = false;

socket.on('connect', () => { setConn(''); hideMessage(); });

socket.on('snapshot', (snap) => {
  // Link de uma TV de retorno aberto aqui por engano: vai para a página da TV.
  if (snap.screen && snap.screen.kind === 'retorno' && !mirror) { stopped = true; location.replace(`retorno.html?t=${encodeURIComponent(token)}`); return; }
  const keepLocal = localOverride && state && state.live;
  const localLive = keepLocal ? state.live : null;
  state = snap;
  noteServerTime(snap.live && snap.live.serverNow);
  document.title = `${snap.panel.name} · ${snap.screen.name}`;
  openChannel(snap.panel.id);
  reportFullscreen();
  view.setFormat(snap.screen.aspect, snap.screen.fit);
  preload(snap.slides, srcFor);
  if (localLive) {
    // O professor comandou esta tela pelo canal local enquanto o servidor estava fora:
    // mantém o que está na tela por alguns segundos, até o painel do professor sincronizar.
    state.live = localLive;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      if (!localOverride) return;
      localOverride = false;
      state.live = snap.live;
      render();
    }, 4000);
  }
  render();
  ink.setStrokes(snap.ink);
  if (state.live.mode === 'share') share.join();
});

socket.on('slides', (slides) => {
  if (!state) return;
  state.slides = slides;
  preload(slides, srcFor);
  render();
});

socket.on('live', (live) => {
  if (!state) return;
  noteServerTime(live.serverNow);
  localOverride = false;
  clearTimeout(holdTimer);
  state.live = live;
  render();
  applyVideo();
});

socket.on('video', (v) => {
  if (!state || !state.live || v.slideId !== state.live.slideId) return;
  noteServerTime(v.serverNow);
  state.live.video = { playing: v.playing, position: v.position, updatedAt: v.updatedAt, loop: v.loop };
  applyVideo();
  applyMusic(); // música pausa enquanto o vídeo do professor toca
});

socket.on('screen', (screen) => {
  if (!state) return;
  state.screen = screen;
  document.title = `${state.panel.name} · ${screen.name}`;
  view.setFormat(screen.aspect, screen.fit);
  if (!soundOn()) {
    if (player) player.setMuted(true);
    shareVideo.muted = true;
    els.sound.classList.add('hidden');
  }
  applyMusic();
});

socket.on('branding', (b) => {
  if (!state) return;
  state.branding = b;
  if (!liveSlide()) view.show(null, true);
  applyMode();
});

socket.on('ink:add', (s) => ink.add(s));
socket.on('ink:clear', () => ink.clear());
socket.on('pointer', (p) => ink.setPointer(p));

socket.on('share:start', () => share.join());
socket.on('share:stop', () => { share.close(); applyMode(); });

socket.on('encerrado', ({ reason }) => {
  if (FINAL.has(reason)) stopped = true;
  showMessage(reason);
});

socket.on('disconnect', (reason) => {
  if (stopped) return;
  // Mantém o último slide na tela; só avisa discretamente.
  setConn('Sem conexão · mostrando o último slide');
  ink.setPointer(null);
  if (reason === 'io server disconnect') setTimeout(() => !stopped && socket.connect(), 3000);
});

socket.on('connect_error', (err) => {
  const code = err && err.message;
  if (MESSAGES[code]) {
    if (FINAL.has(code)) { stopped = true; showMessage(code); return; }
    showMessage(code);
  } else if (state) {
    setConn('Sem conexão · mostrando o último slide');
  } else {
    showMessage('conectando');
  }
  // Erros recusados pelo servidor não tentam de novo sozinhos.
  setTimeout(() => { if (!stopped && !socket.connected) socket.connect(); }, 5000);
});


// ---------- Tela cheia, cursor e tela sempre ligada ----------

function isFullscreen() { return !!document.fullscreenElement; }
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

// Em tela cheia, um toque no Esc (que alguns passadores mandam) não tira da tela cheia:
// é preciso SEGURAR o Esc. (Recurso do Chrome/Edge em endereço seguro, como o "localhost".)
function lockEscape() {
  try { if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {}); } catch { /* sem suporte */ }
}

// Avisa o painel do professor (neste computador) se a projeção está ou não em tela cheia.
function reportFullscreen() {
  if (mirror || !channel || !state) return;
  channel.postMessage({ type: 'fs', on: isFullscreen(), screenId: state.screen.id, name: state.screen.name });
}

// O painel do professor pode pedir para voltar à tela cheia (o clique dele vale para esta janela).
window.addEventListener('message', async (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== 'fullscreen' || mirror) return;
  const ok = await enterFullscreen();
  if (!ok && channel && state) channel.postMessage({ type: 'fs-fail', screenId: state.screen.id });
});

let hintTimer;
function updateHint() {
  els.hint.classList.toggle('hidden', isFullscreen());
  els.hint.classList.remove('faded');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => els.hint.classList.add('faded'), 4000);
}
els.hint.addEventListener('click', enterFullscreen);
// Duplo clique só ENTRA na tela cheia (nunca sai), para não tirar a projeção da tela cheia por engano.
document.addEventListener('dblclick', () => { if (!mirror) enterFullscreen(); });

// Passador e teclado com a janela da projeção selecionada: as teclas vão para o painel do
// professor aberto neste mesmo computador (que decide o que fazer). O F5 do passador não recarrega.
const FORWARD = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'ArrowLeft', 'ArrowUp', 'PageUp',
  'Backspace', 'Home', 'End', 'b', 'B', '.', 'w', 'W', ',']);
document.addEventListener('keydown', (e) => {
  if (mirror || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'F5') { e.preventDefault(); enterFullscreen(); return; }
  if (e.key === 'f' || e.key === 'F') { enterFullscreen(); return; }
  if (FORWARD.has(e.key) && channel) {
    e.preventDefault();
    channel.postMessage({ type: 'key', key: e.key });
  }
});

// Fechar ou recarregar a projeção por engano pede confirmação.
window.addEventListener('beforeunload', (e) => {
  if (stopped || mirror) return;
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('fullscreenchange', () => {
  updateHint();
  requestWakeLock();
  if (isFullscreen()) lockEscape();
  reportFullscreen();
});
// Repete o aviso de tempos em tempos (para o painel que abrir depois também saber).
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
if (!mirror) {
  requestWakeLock();
  updateHint();
}
