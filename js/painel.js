// Painel do professor (modo apresentador): comanda a projeção do próprio painel.
import { io } from './socket.js';
import { api, h, icon, toast, formDialog, confirmDialog, popupMenu, uploadFiles, logout, setApiHeaders, openModal, fmtDuration } from './ui.js';
import {
  SlideView, renderThumb, preload, isVideo, syncPlayer, noteServerTime, serverNow, videoPosition,
} from './slides.js';
import { InkLayer, InkPen } from './ink.js';
import { ShareSender, shareSupported } from './share.js';

import { fileUrl } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);
import { qrSvg } from '../vendor/libs.mjs';
const state = {
  panel: null,
  screens: [],
  slides: [],
  live: { slideId: null, slide: null, video: null },
  timer: null,
  prepared: null, // id do slide preparado (ainda não projetado)
};
const $ = (id) => document.getElementById(id);

// O gestor também abre esta tela (com ?painel=<número>) para preparar os slides antes do evento.
const gestorPanelId = Number(new URLSearchParams(location.search).get('painel')) || null;
if (gestorPanelId) setApiHeaders({ 'X-Painel': String(gestorPanelId) });

// Fechar ou recarregar o painel por engano pede confirmação (saídas pelos botões não perguntam).
let leaving = false;
const leave = (url) => { leaving = true; location.href = url; };
window.addEventListener('beforeunload', (e) => {
  if (leaving) return;
  e.preventDefault();
  e.returnValue = '';
});

// No celular, o professor usa o controle remoto (tela simplificada).
if (!gestorPanelId && matchMedia('(max-width: 700px) and (pointer: coarse)').matches && !sessionStorage.getItem('painel-completo')) {
  leaving = true;
  location.replace('remoto.html');
}

// ---------- Cabeçalho e botões ----------

const brandName = h('span', { text: 'Painel do professor' });
$('brand').append(
  h('span', { class: 'brand-mark' }, icon('logo')),
  h('span', {}, brandName, h('small', { text: gestorPanelId ? 'Painel do professor · aberto pelo gestor' : 'Painel do professor' })),
);

const btnProject = $('btn-project');
btnProject.append(icon('monitor'), 'Projetar');
btnProject.addEventListener('click', onProjectClick);
if (gestorPanelId) {
  $('btn-logout').append(icon('prev'), 'Voltar ao gestor');
  $('btn-logout').addEventListener('click', () => leave('gestor.html'));
  $('gestor-bar').append(icon('key'),
    h('span', {}, h('strong', { text: 'Modo gestor. ' }),
      'Você está preparando este painel. Tudo o que fizer aqui (enviar, reorganizar, anotar ou projetar) vale para o professor e para a projeção.'));
  $('gestor-bar').classList.remove('hidden');
} else {
  $('btn-logout').append(icon('logout'), 'Sair');
  $('btn-logout').addEventListener('click', () => { leaving = true; logout(); });
}

$('btn-prev').append(icon('prev'), 'Anterior');
$('btn-next').append('Próximo', icon('next'));
$('btn-prev').addEventListener('click', () => nav({ dir: -1 }));
$('btn-next').addEventListener('click', () => nav({ dir: 1 }));

$('btn-project-prepared').append(icon('monitor'), 'Projetar agora');
$('btn-project-prepared').addEventListener('click', projectPrepared);
$('btn-cancel-prepared').addEventListener('click', () => setPrepared(null));

const btnAdd = $('btn-add');
btnAdd.append(icon('plus'), 'Adicionar conteúdo');
btnAdd.addEventListener('click', openAddMenu);

$('btn-clear-all').append(icon('trash'), 'Excluir todos');
$('btn-clear-all').addEventListener('click', async () => {
  const n = state.slides.length;
  if (!n) return;
  const yes = await confirmDialog({
    title: n === 1 ? 'Excluir o único slide?' : `Excluir todos os ${n} slides?`,
    description: 'Todos os slides saem da apresentação e a projeção passa a mostrar a tela de espera. Eles vão para a lixeira, e o gestor consegue restaurá-los se for preciso.',
    confirmLabel: 'Excluir todos', danger: true,
  });
  if (!yes) return;
  try {
    const r = await api('/api/painel/slides', { method: 'DELETE' });
    setPrepared(null);
    toast(`${r.removed} slide${r.removed === 1 ? '' : 's'} enviado${r.removed === 1 ? '' : 's'} para a lixeira.`, 'ok');
  } catch (err) { toast(err.message, 'error'); }
});

// ---------- Utilidades ----------

const liveSlide = () => state.live.slide || null;
const indexOf = (id) => state.slides.findIndex((s) => s.id === id);
const slideById = (id) => state.slides.find((s) => s.id === id) || null;
const after = (a, b) => b.position > a.position || (b.position === a.position && b.id > a.id);

function nextSlide() {
  const live = liveSlide();
  if (!state.slides.length) return null;
  if (!live) return state.slides[0];
  const i = indexOf(live.id);
  if (i >= 0) return state.slides[i + 1] || null;
  return state.slides.find((s) => after(live, s)) || null;
}

function hasPrev() {
  const live = liveSlide();
  if (!live) return false;
  const i = indexOf(live.id);
  if (i >= 0) return i > 0;
  return state.slides.some((s) => after(s, live));
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function slideName(slide) {
  if (!slide) return '';
  const i = indexOf(slide.id);
  return i >= 0 ? `slide ${i + 1}` : 'slide removido da lista';
}

// ---------- Visualizações ----------

const current = new SlideView($('current'), {
  srcFor,
  aspect: '16:9',
  muted: true, // a prévia do professor nunca toca som; o som sai na projeção
  placeholder: () => h('div', { class: 'waiting-mini' },
    h('strong', { text: state.slides.length ? 'Nada no projetor' : 'Nenhum slide ainda' }),
    h('span', {
      text: state.slides.length
        ? 'A plateia está vendo a tela de espera. Clique duas vezes num slide, ou em "Próximo", para começar.'
        : 'Use "Adicionar conteúdo" para enviar PDF, PowerPoint, imagens ou vídeos.',
    })),
  onPlayer: onPreviewPlayer,
  onError: (err, slide) => { if (isVideo(slide)) showVideoError(err.message); },
});

const preview = new SlideView($('preview'), {
  srcFor,
  aspect: '16:9',
  staticVideo: true,
  placeholder: () => h('div', { class: 'waiting-mini' },
    h('span', { text: state.slides.length ? 'Fim da apresentação' : 'Sem slides' })),
});

// ---------- Ferramentas: tela preta, tela de espera, ponteiro, caneta e compartilhar a tela ----------

const ink = new InkLayer(current);
const pen = new InkPen(current, ink, {
  pointer: (p) => { if (socket.connected) socket.volatile.emit('pointer', p); },
  ink: (s) => { if (socket.connected) socket.emit('ink:add', s); },
});

const shareVideo = h('video', { class: 'share-video hidden', muted: true, autoplay: true, playsinline: true });
shareVideo.muted = true;
current.stage.append(shareVideo);
let sharer = null; // criado quando o socket existe

const PEN_COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff'];
$('pen-colors').append(...PEN_COLORS.map((c, i) => {
  const b = h('button', { class: `pen-color${i === 0 ? ' on' : ''}`, type: 'button', title: 'Cor da caneta', 'aria-label': 'Cor da caneta', style: { background: c } });
  b.addEventListener('click', () => {
    pen.color = c;
    document.querySelectorAll('.pen-color').forEach((x) => x.classList.toggle('on', x === b));
    setTool('pen');
  });
  return b;
}));

$('t-black').append(icon('power'), 'Tela preta');
$('t-logo').append(icon('monitor'), 'Tela de espera');
$('t-pointer').append(icon('fullscreen'), 'Ponteiro');
$('t-pen').append(icon('edit'), 'Caneta');
$('t-clear').append(icon('trash'), 'Apagar');
$('t-share').append(icon('external'), 'Mostrar minha tela');
$('t-black').addEventListener('click', () => setMode('black'));
$('t-logo').addEventListener('click', () => setMode('logo'));
$('t-pointer').addEventListener('click', () => setTool(pen.tool === 'pointer' ? null : 'pointer'));
$('t-pen').addEventListener('click', () => setTool(pen.tool === 'pen' ? null : 'pen'));
$('t-clear').addEventListener('click', clearInk);
$('t-share').addEventListener('click', toggleShare);

function setTool(tool) {
  if (tool && !liveSlide()) { toast('Projete um slide antes de usar o ponteiro ou a caneta.'); return; }
  if (tool && ((state.live.mode || 'slide') !== 'slide' || (sharer && sharer.active))) {
    toast('Volte ao slide para usar o ponteiro ou a caneta.');
    return;
  }
  pen.setTool(tool);
  $('t-pointer').classList.toggle('on', tool === 'pointer');
  $('t-pen').classList.toggle('on', tool === 'pen');
}

function clearInk() {
  ink.clear();
  if (socket.connected) socket.emit('ink:clear', {});
}

async function toggleShare() {
  if (sharer && sharer.active) { sharer.stop(true); return; }
  if (!shareSupported()) {
    toast('Para mostrar a tela, abra o painel no computador onde o sistema está instalado (endereço "localhost") ou pelo endereço seguro (https), no Chrome ou no Edge.', 'error', 9000);
    return;
  }
  if (!socket.connected) { toast('Sem conexão com o servidor.', 'error'); return; }
  try {
    await sharer.start();
  } catch (err) {
    if (err && err.name === 'NotAllowedError') return; // o professor cancelou a escolha da tela
    toast(`Não foi possível mostrar a tela: ${err.message}`, 'error', 7000);
  }
}

function onShareState(active, stream) {
  shareVideo.srcObject = active ? stream : null;
  shareVideo.classList.toggle('hidden', !active);
  if (active) shareVideo.play().catch(() => {});
  renderMode();
}

// ---------- Avisos: o que está na tela da plateia (música, pausas, QR, programação e vídeos são da organização) ----------

const MODE_TEXT = {
  black: 'A plateia está vendo a TELA PRETA.',
  logo: 'A plateia está vendo a TELA DE ESPERA.',
  share: 'A plateia está vendo a TELA DO SEU COMPUTADOR.',
};

function fmtCountdown(ms) {
  return fmtTime(Math.max(0, Math.ceil(ms / 1000)));
}

const momentEnd = (m) => (m && (m.endsAt || (m.startedAt ? m.startedAt + m.durationMin * 60e3 : null))) || null;

let bannerKey = '';
function renderMode() {
  const live = state.live;
  const mode = live.mode || 'slide';
  const sharing = !!(sharer && sharer.active);
  const gv = live.gvideo;
  const prCover = live.pres && live.pres.where !== 'standby' ? live.pres : null;
  const moment = live.moment && live.moment.kind !== 'palestra' ? live.moment : null;
  $('t-black').className = `tool${mode === 'black' ? ' on-warn' : ''}`;
  $('t-logo').className = `tool${mode === 'logo' ? ' on-warn' : ''}`;
  $('t-share').className = `tool${sharing ? ' on-live' : ''}`;
  $('t-share').lastChild.textContent = sharing ? 'Parar de mostrar a tela' : 'Mostrar minha tela';
  ink.setVisible(mode === 'slide' && !sharing && !gv && !prCover && !moment);
  if (mode !== 'slide' || sharing) { if (pen.tool) setTool(null); }

  // Um aviso por vez, do mais importante para o menos.
  let kind = '';
  let text = '';
  let until = null;
  let action = null;
  if (gv) { kind = 'org'; text = `A organização está exibindo um vídeo na projeção: "${gv.item.label}".`; }
  else if (prCover) { kind = 'org'; text = `A organização está exibindo uma apresentação na projeção: "${prCover.item.label}". Seus slides voltam quando ela tirar.`; }
  else if (sharing) { kind = 'share'; text = MODE_TEXT.share; action = ['Parar e voltar ao slide', () => sharer.stop(true)]; }
  else if (mode === 'break') { kind = 'org'; text = 'PAUSA definida pela organização · volta em'; until = live.breakUntil; }
  else if (moment) { kind = 'org'; text = `Momento atual: ${moment.title}. A plateia vê a contagem deste momento; a palestra começa quando a organização liberar.`; until = momentEnd(moment); }
  else if (MODE_TEXT[mode]) { kind = 'warn'; text = MODE_TEXT[mode]; action = ['Voltar ao slide', () => setMode(mode)]; }

  const banner = $('mode-banner');
  banner.classList.toggle('hidden', !kind);
  banner.classList.toggle('share', kind === 'share');
  banner.classList.toggle('org', kind === 'org');
  const key = `${kind}:${text}:${until || ''}`;
  if (kind && key !== bannerKey) {
    const parts = [h('span', { text })];
    if (until) parts.push(h('strong', { class: 'count', id: 'banner-count', dataset: { until: String(until) } }));
    if (action) {
      const btn = h('button', { class: 'btn btn-sm', type: 'button' }, action[0]);
      btn.addEventListener('click', action[1]);
      parts.push(btn);
    }
    banner.replaceChildren(...parts);
  }
  bannerKey = kind ? key : '';
  updateBannerCount();

  const qr = live.qr;
  const pill = $('qr-pill');
  pill.classList.toggle('hidden', !qr);
  if (qr && pill.dataset.key !== `${qr.url}|${qr.size}`) {
    pill.dataset.key = `${qr.url}|${qr.size}`;
    pill.replaceChildren(icon('link'), h('span', {}, 'A organização está mostrando um QR code na tela', qr.label ? `: ${qr.label}` : '', qr.size === 'big' ? ' (tela inteira)' : ''));
  }
  if (!qr) pill.dataset.key = '';
}

function updateBannerCount() {
  const el = document.getElementById('banner-count');
  if (el && el.dataset.until) el.textContent = fmtCountdown(Number(el.dataset.until) - serverNow());
}
setInterval(updateBannerCount, 500);

/** A prévia segue o formato da tela principal, para o professor ver o mesmo enquadramento da plateia. */
function applyPreviewFormat() {
  const main = state.screens.find((s) => s.kind !== 'retorno');
  const aspect = main && main.aspect !== 'auto' ? main.aspect : '16:9';
  current.setFormat(aspect, main ? main.fit : 'contain');
}

function renderLive() {
  const live = liveSlide();
  const idx = live ? indexOf(live.id) : -1;
  const total = state.slides.length;
  current.show(live);

  const label = $('live-label');
  if (!live) label.replaceChildren('Tela de espera');
  else if (idx >= 0) label.replaceChildren(h('strong', { text: `Slide ${idx + 1}` }), ` de ${total}`);
  else label.replaceChildren(h('strong', { text: 'Slide anterior' }), h('span', { class: 'tag-out', text: 'removido da lista' }));

  $('counter').replaceChildren(
    total ? `${idx >= 0 ? idx + 1 : '–'} / ${total}` : '–',
    h('small', { text: total ? 'slide no ar' : 'sem slides' }));
  $('btn-prev').disabled = !hasPrev();
  $('btn-next').disabled = !nextSlide();

  const video = isVideo(live);
  $('video-bar').classList.toggle('hidden', !video);
  if (!video) $('video-error').classList.add('hidden');
  renderVideoBar();

  markThumbs();
  renderPreview();
  renderNotes();
  renderMode();
  if (!live && pen.tool) setTool(null);
}

function renderPreview() {
  const prepared = state.prepared != null ? slideById(state.prepared) : null;
  if (state.prepared != null && !prepared) state.prepared = null;
  const card = $('preview-card');
  const tag = $('preview-tag');
  if (prepared) {
    $('preview-title').textContent = `Preparado · ${slideName(prepared)}`;
    tag.className = 'badge badge-prep';
    tag.textContent = 'Ainda não projetado';
    card.classList.add('is-prepared');
    $('prep-actions').classList.remove('hidden');
    preview.show(prepared);
  } else {
    const next = nextSlide();
    $('preview-title').textContent = next ? `Próximo · ${slideName(next)}` : 'Próximo slide';
    tag.className = 'badge hidden';
    card.classList.remove('is-prepared');
    $('prep-actions').classList.add('hidden');
    preview.show(next);
  }
}

function setPrepared(id) {
  state.prepared = id;
  markThumbs();
  renderPreview();
  renderNotes();
}

// ---------- Faixa de slides ----------

const thumbCache = new Map(); // id -> elemento
let dragId = null;

const lazy = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazy.unobserve(e.target);
    const id = Number(e.target.closest('.thumb').dataset.id);
    const slide = slideById(id);
    if (slide) renderThumb(e.target, slide, srcFor(slide));
  }
}, { root: $('thumbs'), rootMargin: '0px 500px' });

function clearDropMarks() {
  document.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
}

function thumbFor(slide) {
  let el = thumbCache.get(slide.id);
  if (el) return el;
  const box = h('div', { class: 'thumb-box' });
  const del = h('button', { class: 'icon-btn thumb-del', type: 'button', title: 'Enviar para a lixeira', 'aria-label': 'Enviar slide para a lixeira' }, icon('trash'));
  del.addEventListener('click', (e) => { e.stopPropagation(); removeSlide(slide.id); });
  del.addEventListener('dblclick', (e) => e.stopPropagation());
  // Menu da miniatura: no celular, é como se projeta direto e se muda a ordem (sem arrastar).
  const more = h('button', { class: 'icon-btn thumb-more', type: 'button', title: 'Opções do slide', 'aria-label': 'Opções do slide' }, icon('more'));
  more.addEventListener('click', (e) => { e.stopPropagation(); thumbMenu(more, slide.id); });
  more.addEventListener('dblclick', (e) => e.stopPropagation());
  el = h('div', { class: 'thumb', role: 'button', tabindex: '0', draggable: 'true', dataset: { id: String(slide.id) } },
    box,
    h('div', { class: 'thumb-foot' }, h('span', { class: 'thumb-num' }), h('span', { class: 'thumb-tags' })),
    more, del);

  el.addEventListener('click', () => setPrepared(state.prepared === slide.id || state.live.slideId === slide.id ? null : slide.id));
  el.addEventListener('dblclick', () => { nav({ slideId: slide.id }); });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); nav({ slideId: slide.id }); }
  });

  el.addEventListener('dragstart', (e) => {
    dragId = slide.id;
    e.dataTransfer.setData('text/plain', `slide:${slide.id}`);
    e.dataTransfer.effectAllowed = 'move';
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => { dragId = null; el.classList.remove('dragging'); clearDropMarks(); });
  el.addEventListener('dragover', (e) => {
    if (dragId == null || dragId === slide.id) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const isBefore = e.clientX < r.left + r.width / 2;
    clearDropMarks();
    el.classList.add(isBefore ? 'drop-before' : 'drop-after');
  });
  el.addEventListener('drop', (e) => {
    if (dragId == null) return;
    e.preventDefault();
    e.stopPropagation();
    const moving = dragId;
    const isBefore = el.classList.contains('drop-before');
    clearDropMarks();
    if (moving === slide.id) return;
    const idx = indexOf(slide.id);
    let afterId = isBefore ? (idx > 0 ? state.slides[idx - 1].id : null) : slide.id;
    if (afterId === moving) afterId = idx > 1 ? state.slides[idx - 2].id : null; // arrastou para o mesmo lugar
    moveSlide(moving, afterId);
  });

  thumbCache.set(slide.id, el);
  lazy.observe(box);
  return el;
}

/** Opções de um slide: projetar, preparar, mudar de lugar ou excluir. */
function thumbMenu(anchor, slideId) {
  const idx = indexOf(slideId);
  if (idx < 0) return;
  const last = state.slides.length - 1;
  const items = [];
  if (state.live.slideId !== slideId) {
    items.push({ label: 'Projetar agora', icon: 'monitor', onClick: () => nav({ slideId }) });
    if (state.prepared !== slideId) items.push({ label: 'Preparar (mostrar como próximo)', icon: 'check', onClick: () => setPrepared(slideId) });
  }
  if (idx > 0) {
    items.push({ label: 'Mover para a esquerda', icon: 'prev', onClick: () => moveSlide(slideId, idx >= 2 ? state.slides[idx - 2].id : null) });
    if (idx > 1) items.push({ label: 'Mover para o início', icon: 'prev', onClick: () => moveSlide(slideId, null) });
  }
  if (idx < last) {
    items.push({ label: 'Mover para a direita', icon: 'next', onClick: () => moveSlide(slideId, state.slides[idx + 1].id) });
    if (idx < last - 1) items.push({ label: 'Mover para o fim', icon: 'next', onClick: () => moveSlide(slideId, state.slides[last].id) });
  }
  items.push({ label: 'Enviar para a lixeira', icon: 'trash', onClick: () => removeSlide(slideId) });
  popupMenu(anchor, items);
}

function renderThumbs() {
  const box = $('thumbs');
  $('fs-title').textContent = state.slides.length ? `Slides (${state.slides.length})` : 'Slides';
  $('btn-clear-all').classList.toggle('hidden', !state.slides.length);
  if (!state.slides.length) {
    box.replaceChildren(h('div', { class: 'thumbs-empty' },
      h('strong', { text: 'Nenhum slide' }),
      'Use "Adicionar conteúdo" ou arraste arquivos para cá: PDF, PowerPoint, imagens ou vídeos.'));
    return;
  }
  const ids = new Set(state.slides.map((s) => s.id));
  for (const id of [...thumbCache.keys()]) if (!ids.has(id)) thumbCache.delete(id);
  box.replaceChildren(...state.slides.map((s, i) => {
    const el = thumbFor(s);
    el.querySelector('.thumb-num').textContent = String(i + 1);
    return el;
  }));
  markThumbs();
}

function markThumbs() {
  for (const el of $('thumbs').querySelectorAll('.thumb')) {
    const id = Number(el.dataset.id);
    const isLive = id === state.live.slideId;
    const isPrep = id === state.prepared;
    el.classList.toggle('is-live', isLive);
    el.classList.toggle('is-prepared', isPrep && !isLive);
    el.setAttribute('aria-current', isLive ? 'true' : 'false');
    const tags = el.querySelector('.thumb-tags');
    tags.replaceChildren(...[
      isLive ? h('span', { class: 'badge badge-live', text: 'NO AR' }) : null,
      isPrep && !isLive ? h('span', { class: 'badge badge-prep', text: 'PREPARADO' }) : null,
    ].filter(Boolean));
  }
  const focus = $('thumbs').querySelector('.thumb.is-live') || $('thumbs').querySelector('.thumb.is-prepared');
  if (focus && dragId == null) focus.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

// ---------- Anotações ----------

let notesTargetId = null;
let notesTimer = null;
let notesPending = null; // { id, text }

function notesTarget() {
  return liveSlide() || (state.prepared != null ? slideById(state.prepared) : null);
}

function cacheNotes(id, text) {
  const s = slideById(id);
  if (s) s.notes = text;
  if (state.live.slide && state.live.slide.id === id) state.live.slide.notes = text;
}

async function flushNotes() {
  clearTimeout(notesTimer);
  const p = notesPending;
  notesPending = null;
  if (!p) return;
  $('notes-status').textContent = 'Salvando…';
  try {
    await api(`/api/painel/slides/${p.id}`, { method: 'PATCH', body: { notes: p.text } });
    if (p.id === notesTargetId) $('notes-status').textContent = 'Salvo';
  } catch (err) {
    $('notes-status').textContent = 'Não salvo';
    toast(`Anotação não salva: ${err.message}`, 'error');
  }
}

function renderNotes() {
  const target = notesTarget();
  const ta = $('notes');
  if (!target) {
    if (notesPending) flushNotes();
    notesTargetId = null;
    ta.value = '';
    ta.disabled = true;
    ta.placeholder = 'Projete ou prepare um slide para ver e escrever as anotações dele.';
    $('notes-title').textContent = 'Anotações';
    $('notes-status').textContent = '';
    return;
  }
  ta.disabled = false;
  ta.placeholder = 'Escreva aqui as anotações deste slide. Só você vê.';
  const isLive = target.id === state.live.slideId;
  $('notes-title').textContent = `Anotações · ${slideName(target)}${isLive ? '' : ' (preparado)'}`;
  if (target.id !== notesTargetId) {
    if (notesPending) flushNotes();
    notesTargetId = target.id;
    const fresh = slideById(target.id) || target;
    ta.value = fresh.notes || '';
    $('notes-status').textContent = '';
  }
}

$('notes').addEventListener('input', () => {
  if (notesTargetId == null) return;
  const text = $('notes').value;
  notesPending = { id: notesTargetId, text };
  cacheNotes(notesTargetId, text);
  $('notes-status').textContent = 'Editando…';
  clearTimeout(notesTimer);
  notesTimer = setTimeout(flushNotes, 700);
});
$('notes').addEventListener('blur', () => { if (notesPending) flushNotes(); });
window.addEventListener('beforeunload', () => { if (notesPending) flushNotes(); });

// ---------- Vídeo ----------

let previewPlayer = null;
let seeking = false;

function onPreviewPlayer(player, slide) {
  previewPlayer = player;
  $('video-error').classList.add('hidden');
  if (!player) { renderVideoBar(); return; }
  player.on('time', renderVideoBar);
  player.on('state', renderVideoBar);
  player.on('error', (msg) => showVideoError(msg));
  player.on('ended', () => {
    if (state.live.slideId === slide.id && state.live.video && state.live.video.playing && !state.live.video.loop) {
      sendVideo({ action: 'ended', time: player.duration || player.time });
    }
  });
  syncPlayer(player, state.live.video).catch(() => {});
  renderVideoBar();
}

function showVideoError(message) {
  const box = $('video-error');
  box.textContent = `${message} A plateia também não vai conseguir ver este vídeo.`;
  box.classList.remove('hidden');
}

function videoDuration() {
  return previewPlayer && previewPlayer.duration ? previewPlayer.duration : 0;
}

function renderVideoBar() {
  if (!isVideo(liveSlide())) return;
  const vs = state.live.video || { playing: false, position: 0 };
  const dur = videoDuration();
  let vpos = videoPosition(vs);
  if (vs.loop && dur > 1) vpos %= dur;
  const pos = previewPlayer && previewPlayer.time != null && Math.abs(previewPlayer.time - vpos) < 2
    ? previewPlayer.time : Math.min(vpos, dur || Infinity);
  $('vb-loop').classList.toggle('on', !!vs.loop);
  $('vb-loop').title = vs.loop ? 'Repetindo sem parar (clique para desligar)' : 'Repetir o vídeo sem parar';
  const play = $('vb-play');
  play.replaceChildren(icon(vs.playing ? 'pause' : 'play'));
  play.setAttribute('aria-label', vs.playing ? 'Pausar' : 'Reproduzir');
  play.title = vs.playing ? 'Pausar (a plateia vê a pausa)' : 'Reproduzir na projeção';
  $('vb-time').textContent = fmtTime(pos);
  $('vb-dur').textContent = dur ? fmtTime(dur) : '--:--';
  if (!seeking) $('vb-seek').value = dur ? String(Math.round((pos / dur) * 1000)) : '0';
}

function sendVideo(cmd) {
  if (!socket.connected) { toast('Sem conexão com o servidor.', 'error'); return; }
  socket.emit('video', cmd, (r) => { if (r && !r.ok) toast(r.error, 'error'); });
}

$('vb-back').append(icon('back10'));
$('vb-fwd').append(icon('fwd10'));
$('vb-restart').append(icon('restart'));
$('vb-play').addEventListener('click', () => {
  const vs = state.live.video || { playing: false, position: 0 };
  if (vs.playing) return sendVideo({ action: 'pause' });
  const dur = videoDuration();
  const pos = videoPosition(vs);
  sendVideo(dur && pos >= dur - 0.3 ? { action: 'play', time: 0 } : { action: 'play' });
});
$('vb-back').addEventListener('click', () => sendVideo({ action: 'seek', time: Math.max(0, videoPosition(state.live.video) - 10) }));
$('vb-fwd').addEventListener('click', () => {
  const dur = videoDuration();
  const t = videoPosition(state.live.video) + 10;
  sendVideo({ action: 'seek', time: dur ? Math.min(t, dur) : t });
});
$('vb-restart').addEventListener('click', () => sendVideo({ action: 'seek', time: 0 }));
$('vb-loop').append(icon('refresh'));
$('vb-loop').addEventListener('click', () => sendVideo({ action: 'loop', loop: !(state.live.video && state.live.video.loop) }));
$('vb-seek').addEventListener('input', () => { seeking = true; });
$('vb-seek').addEventListener('change', () => {
  seeking = false;
  const dur = videoDuration();
  if (dur) sendVideo({ action: 'seek', time: (Number($('vb-seek').value) / 1000) * dur });
});
setInterval(renderVideoBar, 500);

// ---------- Cronômetro ----------

function timerElapsedMs() {
  const t = state.timer;
  if (!t) return 0;
  return t.elapsed + (t.running && t.startedAt ? Math.max(0, serverNow() - t.startedAt) : 0);
}

function renderTimer() {
  const t = state.timer;
  $('clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (!t) return;
  const elapsed = timerElapsedMs() / 1000;
  const card = document.querySelector('.timer-card');
  card.classList.remove('warn', 'danger', 'over');
  if (t.durationMin) {
    const remaining = t.durationMin * 60 - elapsed;
    if (remaining < 0) {
      $('timer-value').textContent = `+${fmtTime(-remaining)}`;
      $('timer-sub').textContent = `Tempo esgotado · duração ${fmtDuration(t.durationMin)}`;
      card.classList.add('over');
    } else {
      $('timer-value').textContent = fmtTime(Math.ceil(remaining));
      $('timer-sub').textContent = `Restante · decorrido ${fmtTime(elapsed)} de ${fmtTime(t.durationMin * 60)}`;
      if (remaining <= 300) card.classList.add('danger');
      else if (remaining <= 600) card.classList.add('warn');
    }
  } else {
    $('timer-value').textContent = fmtTime(elapsed);
    $('timer-sub').textContent = 'Tempo decorrido';
  }
  // Antes da palestra: mostra a contagem do momento (ex.: check-in). Quem inicia o cronômetro é a organização.
  const moment = state.live && state.live.moment;
  if (!t.started && moment && moment.kind !== 'palestra' && moment.startedAt) {
    const left = (momentEnd(moment) || serverNow()) - serverNow();
    $('timer-value').textContent = fmtCountdown(left);
    $('timer-sub').textContent = `${moment.title} · a organização inicia o cronômetro da palestra`;
    card.classList.remove('warn', 'danger', 'over');
  } else if (!t.started) {
    $('timer-sub').textContent = t.durationMin
      ? `Duração prevista: ${fmtDuration(t.durationMin)}. O cronômetro começa quando a organização iniciar.`
      : 'O cronômetro começa quando a organização iniciar.';
  } else if (t.started && !t.running) {
    $('timer-sub').textContent += ' · pausado pela organização';
  }
}

setInterval(renderTimer, 250);

// ---------- Comandos ----------

function nav(msg) {
  if (!socket.connected) { localNav(msg); return; }
  socket.emit('nav', msg, (r) => { if (r && !r.ok) toast(r.error, 'error'); });
}

function setMode(mode) {
  const target = state.live.mode === mode ? 'slide' : mode; // apertar de novo volta ao slide
  if (!socket.connected) { localMode(target); return; }
  socket.emit('mode', { mode: target }, (r) => { if (r && !r.ok) toast(r.error, 'error'); });
}

// ---------- Sem internet: comanda a projeção deste mesmo computador direto, sem o servidor ----------

const channel = 'BroadcastChannel' in window ? { ch: null } : null;
let offlinePending = null; // o que foi feito sem conexão e precisa ser enviado ao servidor ao voltar
let offlineWarned = false;

function localChannel() {
  if (!channel || !state.panel) return null;
  if (!channel.ch) channel.ch = new BroadcastChannel(`projecao-${state.panel.id}`);
  return channel.ch;
}

function warnOffline() {
  if (offlineWarned) return;
  offlineWarned = true;
  toast('Sem conexão com o servidor. Os comandos continuam valendo para a projeção aberta neste computador e serão sincronizados quando a conexão voltar.', 'info', 8000);
}

function prevSlide() {
  const live = liveSlide();
  if (!live) return null;
  const i = indexOf(live.id);
  if (i >= 0) return state.slides[i - 1] || null;
  return [...state.slides].reverse().find((s) => after(s, live)) || null;
}

function publicSlide(s) {
  if (!s) return null;
  const { notes, ...rest } = s;
  return rest;
}

function localNav(msg) {
  let target = null;
  if (msg.slideId != null) target = slideById(msg.slideId);
  else if (msg.dir === 'first') target = state.slides[0];
  else if (msg.dir === 'last') target = state.slides[state.slides.length - 1];
  else target = Number(msg.dir) > 0 ? nextSlide() : prevSlide();
  if (!target) return;
  if (target.id !== state.live.slideId) ink.clear();
  state.live = { ...state.live, slideId: target.id, slide: target, mode: 'slide', video: { playing: false, position: 0, updatedAt: serverNow() } };
  if (state.prepared === target.id) state.prepared = null;
  offlinePending = { slideId: target.id, mode: 'slide' };
  renderLive();
  localChannel()?.postMessage({ type: 'live', live: { ...state.live, slide: publicSlide(target) } });
  warnOffline();
}

function localMode(mode) {
  if (mode === 'share') return;
  state.live = { ...state.live, mode };
  offlinePending = { slideId: state.live.slideId, mode };
  renderMode();
  localChannel()?.postMessage({ type: 'mode', mode });
  warnOffline();
}

/**
 * Passador com a janela da projeção selecionada: a projeção deste computador repassa as teclas
 * para cá, e o painel age como se elas tivessem sido apertadas aqui.
 */
function listenProjectionKeys() {
  const ch = localChannel();
  if (!ch || ch._keys) return;
  ch._keys = true;
  ch.addEventListener('message', (ev) => {
    const m = ev.data || {};
    if (m.type !== 'key' || typeof m.key !== 'string') return;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: m.key, bubbles: true, cancelable: true }));
  });
}

/** Ao reconectar, envia ao servidor o que foi feito sem conexão. */
function syncOffline() {
  const p = offlinePending;
  offlinePending = null;
  offlineWarned = false;
  if (!p) return;
  if (p.slideId != null) socket.emit('nav', { slideId: p.slideId });
  if (p.mode && p.mode !== 'slide') socket.emit('mode', { mode: p.mode });
}

function projectPrepared() {
  if (state.prepared == null) return;
  nav({ slideId: state.prepared });
}

async function moveSlide(id, afterId) {
  try {
    await api(`/api/painel/slides/${id}/move`, { method: 'POST', body: { afterId } });
  } catch (err) { toast(err.message, 'error'); }
}

async function removeSlide(id) {
  const n = indexOf(id) + 1;
  const isLive = id === state.live.slideId;
  const yes = await confirmDialog({
    title: `Enviar o slide ${n} para a lixeira?`,
    description: isLive
      ? 'Ele sai da lista, mas continua na projeção até você trocar de slide. O gestor consegue restaurá-lo se for preciso.'
      : 'Ele sai da apresentação. O gestor consegue restaurá-lo se for preciso.',
    confirmLabel: 'Enviar para a lixeira', danger: true,
  });
  if (!yes) return;
  try {
    await api(`/api/painel/slides/${id}`, { method: 'DELETE' });
    if (state.prepared === id) setPrepared(null);
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- Adicionar conteúdo ----------

const ACCEPTED = /\.(pdf|pptx|png|jpe?g|gif|webp|mp4|webm|mov|m4v)$/i;
let pendingPlacement = { mode: 'end' };
let uploading = false;

function openAddMenu() {
  const live = liveSlide();
  const items = [{ label: 'Adicionar arquivos no final', icon: 'upload', onClick: () => pickFiles({ mode: 'end' }) }];
  if (live) {
    items.push(
      { label: 'Inserir depois do slide no ar', icon: 'insert', onClick: () => pickFiles({ mode: 'after', target: live.id }) },
      { label: 'Substituir o slide no ar', icon: 'replace', onClick: () => pickFiles({ mode: 'replace', target: live.id }) });
  }
  items.push({ label: 'Adicionar vídeo por link…', icon: 'video', onClick: videoLinkDialog });
  items.push({ label: 'Da biblioteca da organização…', icon: 'file', onClick: libraryDialog });
  popupMenu(btnAdd, items);
}

const LIB_KINDS = { pdf: 'PDF / PowerPoint', image: 'Imagem', video: 'Vídeo', link: 'Vídeo por link' };

/** Conteúdos que o gestor deixou na biblioteca (vinhetas, vídeos institucionais...). */
async function libraryDialog() {
  let items;
  try { items = await api('/api/painel/library'); } catch (err) { toast(err.message, 'error'); return; }
  const live = liveSlide();
  const where = h('select', {},
    h('option', { value: 'end', text: 'No final da apresentação' }),
    live ? h('option', { value: 'after', text: 'Depois do slide no ar' }) : null,
    live ? h('option', { value: 'replace', text: 'No lugar do slide no ar' }) : null);
  const list = h('div', { class: 'lib-list' });
  const m = openModal({
    title: 'Biblioteca da organização',
    description: 'Conteúdos deixados pelo gestor para usar em qualquer palestra.',
    content: [h('label', { class: 'field' }, h('span', { text: 'Onde colocar' }), where), list],
    wide: true,
  });
  if (!items.length) {
    list.append(h('p', { class: 'muted', text: 'A biblioteca ainda está vazia. O gestor adiciona conteúdos na aba "Biblioteca".' }));
    return;
  }
  for (const it of items) {
    const add = h('button', { class: 'btn btn-sm btn-primary', type: 'button' }, icon('plus'), 'Adicionar');
    add.addEventListener('click', async () => {
      add.disabled = true;
      const placement = { mode: where.value, target: where.value === 'end' ? null : live.id };
      try {
        const r = await api(`/api/painel/library/${it.id}/insert`, { method: 'POST', body: placement });
        m.close();
        afterAdd(r, placement);
      } catch (err) { toast(err.message, 'error'); add.disabled = false; }
    });
    const meta = [LIB_KINDS[it.kind] || it.kind, it.pages ? `${it.pages} página${it.pages === 1 ? '' : 's'}` : null, it.linkName].filter(Boolean).join(' · ');
    list.append(h('div', { class: 'lib-row' }, icon(it.kind === 'image' ? 'file' : it.kind === 'pdf' ? 'file' : 'video'),
      h('div', { class: 'lib-row-text' }, h('strong', { text: it.label }), h('span', { text: meta })), add));
  }
}

function pickFiles(placement) {
  pendingPlacement = placement;
  $('file-input').click();
}

$('file-input').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) sendFiles(files, pendingPlacement);
});

const PLACED_MSG = {
  end: 'Conteúdo adicionado no final e preparado.',
  after: 'Conteúdo inserido depois do slide no ar.',
  replace: 'Slide substituído na lista.',
};

function afterAdd(r, placement) {
  if (r && r.slideIds && r.slideIds.length) setPrepared(r.slideIds[0]);
  const tail = state.live.slideId != null
    ? ' A projeção continua no slide atual: clique em "Projetar agora" quando quiser mostrar o novo.'
    : ' Clique em "Projetar agora" para começar.';
  toast(PLACED_MSG[placement.mode] + tail, 'ok', 6500);
}

async function sendFiles(files, placement) {
  if (uploading) { toast('Aguarde o envio atual terminar.'); return; }
  const old = files.find((f) => /\.ppt$/i.test(f.name));
  if (old) { toast(`"${old.name}" está no formato antigo (.ppt). Abra no PowerPoint e salve como .pptx.`, 'error', 7000); return; }
  const bad = files.find((f) => !ACCEPTED.test(f.name));
  if (bad) { toast(`Formato não aceito: ${bad.name}. Use PDF, PowerPoint (.pptx), imagens ou vídeos.`, 'error', 6000); return; }

  uploading = true;
  btnAdd.disabled = true;
  $('upload-progress').classList.remove('hidden');
  const label = files.length === 1 ? files[0].name : `${files.length} arquivos`;
  const hasPptx = files.some((f) => /\.pptx$/i.test(f.name));
  const setProgress = (p) => {
    const bar = $('up-fill').parentElement;
    if (p < 1) {
      bar.classList.remove('busy');
      $('up-fill').style.width = `${Math.round(p * 100)}%`;
      $('up-text').textContent = `Enviando ${label}… ${Math.round(p * 100)}%`;
    } else {
      bar.classList.add('busy');
      $('up-text').textContent = hasPptx ? 'Convertendo o PowerPoint… (pode levar alguns segundos)' : `Preparando ${label}…`;
    }
  };
  setProgress(0);
  const q = new URLSearchParams({ mode: placement.mode });
  if (placement.target != null) q.set('target', String(placement.target));
  try {
    const r = await uploadFiles(`/api/painel/upload?${q}`, files, setProgress);
    afterAdd(r, placement);
  } catch (err) {
    toast(err.message, 'error', 7000);
  } finally {
    uploading = false;
    btnAdd.disabled = false;
    $('upload-progress').classList.add('hidden');
    $('up-fill').parentElement.classList.remove('busy');
  }
}

async function videoLinkDialog() {
  const live = liveSlide();
  const where = [{ value: 'end', label: 'No final da apresentação' }];
  if (live) {
    where.push({ value: 'after', label: 'Depois do slide no ar' }, { value: 'replace', label: 'No lugar do slide no ar' });
  }
  let placement = null;
  const r = await formDialog({
    title: 'Adicionar vídeo por link',
    description: 'Cole o link de um vídeo do YouTube, do Vimeo, ou um link direto para um arquivo de vídeo (.mp4).',
    submitLabel: 'Adicionar vídeo',
    fields: [
      { name: 'url', label: 'Link do vídeo', type: 'url', hint: 'Exemplo: https://www.youtube.com/watch?v=…' },
      { name: 'mode', label: 'Onde colocar', type: 'select', options: where, value: 'end' },
    ],
    onSubmit: (v) => {
      placement = { mode: v.mode, target: v.mode === 'end' ? null : live.id };
      return api('/api/painel/video-link', { method: 'POST', body: { url: v.url.trim(), ...placement } });
    },
  });
  if (r && placement) afterAdd(r, placement);
}

// Arrastar arquivos do computador para a faixa de slides
const strip = document.querySelector('.filmstrip');
let dragDepth = 0;
const isFileDrag = (e) => dragId == null && e.dataTransfer && [...e.dataTransfer.types].includes('Files');
strip.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; $('drop').classList.remove('hidden'); } });
strip.addEventListener('dragleave', (e) => { if (isFileDrag(e)) { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop').classList.add('hidden'); } });
strip.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
strip.addEventListener('drop', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('drop').classList.add('hidden');
  const files = [...e.dataTransfer.files];
  if (files.length) sendFiles(files, { mode: 'end' });
});

// ---------- Teclado e passador de slides ----------

document.addEventListener('keydown', (e) => {
  // O botão "apresentação" de muitos passadores manda F5: não deixa recarregar o painel.
  if (e.key === 'F5') { e.preventDefault(); return; }
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, dialog, .menu, [contenteditable="true"]')) return;
  // Espaço e Enter num botão em foco já "clicam" nele; não avançar duas vezes.
  if ((e.key === ' ' || e.key === 'Enter') && t && t.closest && t.closest('button, a, [role=button]')) return;
  if (e.key === 'Escape' && pen.tool) { setTool(null); return; }
  if (e.key === 'Escape' && state.prepared != null) { setPrepared(null); return; }
  if (e.key === 'Enter' && state.prepared != null) { e.preventDefault(); projectPrepared(); return; }
  // Atalhos do PowerPoint: B (ou ".") tela preta, W (ou ",") tela de espera.
  const k = e.key.toLowerCase();
  if (k === 'b' || k === '.') { e.preventDefault(); setMode('black'); return; }
  if (k === 'w' || k === ',') { e.preventDefault(); setMode('logo'); return; }
  if (k === 'l') { e.preventDefault(); setTool(pen.tool === 'pointer' ? null : 'pointer'); return; }
  if (k === 'p') { e.preventDefault(); setTool(pen.tool === 'pen' ? null : 'pen'); return; }
  if (k === 'e') { e.preventDefault(); clearInk(); return; }
  const next = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
  const prev = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];
  if (next.includes(e.key)) { e.preventDefault(); nav({ dir: 1 }); }
  else if (prev.includes(e.key)) { e.preventDefault(); nav({ dir: -1 }); }
  else if (e.key === 'Home') { e.preventDefault(); nav({ dir: 'first' }); }
  else if (e.key === 'End') { e.preventDefault(); nav({ dir: 'last' }); }
});

// ---------- Projetar ----------

let screenDetails = null;
// Se o navegador já tem permissão para ver as telas conectadas, abre a projeção direto no projetor.
(async () => {
  try {
    if (!('getScreenDetails' in window)) return;
    const perm = await navigator.permissions.query({ name: 'window-management' });
    if (perm.state === 'granted') screenDetails = await window.getScreenDetails();
  } catch { /* recurso não disponível */ }
})();

/** Onde abrir a janela: a projeção vai para a 1ª tela estendida; a TV de retorno, para a 2ª (se houver). */
function projectionFeatures(kind = 'projecao') {
  const others = screenDetails ? screenDetails.screens.filter((s) => s !== screenDetails.currentScreen) : [];
  const other = kind === 'retorno' ? others[1] || others[0] : others[0];
  if (other) return `popup=yes,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
  return 'popup=yes,width=1280,height=760';
}

// Janelas de projeção abertas por este painel (para não recarregá-las e poder pedir tela cheia).
const projWins = {};

/** Acha a janela de projeção já aberta neste computador, sem recarregá-la. */
function findProjection(screen) {
  let win = projWins[screen.id];
  if (win && !win.closed) return win;
  // Só procura pelo nome se essa tela está aberta neste navegador (ela avisa pelo canal local);
  // assim não pisca uma janela em branco à toa.
  if (!fsState[screen.id]) return null;
  try {
    // Com o nome da janela, o navegador devolve a que já existe (ou uma em branco, que fechamos).
    win = window.open('', `projecao-${screen.id}`, 'popup=yes,width=10,height=10');
    if (win && win.location.href === 'about:blank') { win.close(); return null; }
    if (win) projWins[screen.id] = win;
    return win;
  } catch {
    return null;
  }
}

function openProjection(screen) {
  // Procura também a janela aberta antes de o painel ser recarregado (pelo nome dela).
  const existing = findProjection(screen);
  if (existing) {
    // Já está aberta: não recarrega (recarregar tiraria da tela cheia); só pede a tela cheia de volta.
    existing.focus();
    requestProjectionFullscreen();
    return;
  }
  // Com permissão para ver as telas, o Chrome/Edge abre direto em tela cheia no projetor (ou na TV de retorno).
  const tv = screen.kind === 'retorno';
  const features = screenDetails ? `${projectionFeatures(screen.kind)},fullscreen` : projectionFeatures(screen.kind);
  const win = window.open(`${tv ? 'retorno' : 'projecao'}.html?t=${encodeURIComponent(screen.token)}`, `projecao-${screen.id}`, features);
  if (!win) {
    toast('O navegador bloqueou a janela. Permita janelas pop-up para este site e tente de novo.', 'error', 7000);
    return;
  }
  projWins[screen.id] = win;
  win.focus();
  if (!screenDetails) toast(`Arraste a janela que abriu para ${tv ? 'a TV de retorno' : 'o projetor'} e clique em "tela cheia" nela.`, 'info', 6500);
}

// ---------- Tela cheia da projeção ----------

const fsState = {}; // screenId -> { on, name, at }

/** Pede a tela cheia às projeções deste computador. Precisa vir de um clique do professor. */
function requestProjectionFullscreen() {
  let sent = 0;
  for (const s of state.screens) {
    const win = findProjection(s);
    if (!win) continue;
    try {
      // "delegate: fullscreen" empresta o clique do professor para a janela da projeção.
      win.postMessage({ type: 'fullscreen' }, { targetOrigin: location.origin, delegate: 'fullscreen' });
    } catch {
      win.postMessage({ type: 'fullscreen' }, location.origin);
    }
    sent++;
  }
  if (sent) return;
  if (Object.keys(fsState).length) {
    // A projeção está aberta aqui, mas não foi aberta pelo "Projetar" deste painel: só um clique nela resolve.
    toast('Clique uma vez na tela do projetor ou da TV (ou aperte F nela) para voltar à tela cheia.', 'info', 8000);
  } else {
    toast('Nenhuma janela de projeção aberta neste computador. Use "Projetar".', 'info');
  }
}

function renderFullscreenAlert() {
  const out = Object.values(fsState).filter((s) => !s.on && Date.now() - s.at < 12000);
  const box = $('fs-alert');
  box.classList.toggle('hidden', !out.length);
  if (!out.length) { box.dataset.key = ''; return; }
  const key = out.map((s) => s.name).join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const btn = h('button', { class: 'btn btn-sm', type: 'button' }, icon('fullscreen'), 'Voltar à tela cheia');
  btn.addEventListener('click', requestProjectionFullscreen);
  box.replaceChildren(icon('monitor'), h('span', { text: `Fora da tela cheia: ${key.replace(/\|/g, ', ')}.` }), btn);
}
setInterval(renderFullscreenAlert, 1000);

function listenProjectionFullscreen() {
  const ch = localChannel();
  if (!ch || ch._fs) return;
  ch._fs = true;
  ch.addEventListener('message', (ev) => {
    const m = ev.data || {};
    if (m.type === 'fs') { fsState[m.screenId] = { on: !!m.on, name: m.name, at: Date.now() }; renderFullscreenAlert(); }
    if (m.type === 'fs-fail') toast('O navegador não deixou voltar à tela cheia daqui. Clique uma vez na tela do projetor ou da TV (ou aperte F nela).', 'info', 8000);
  });
}

async function detectScreens() {
  try {
    screenDetails = await window.getScreenDetails();
    const n = screenDetails.screens.length;
    toast(n > 1 ? `${n} telas encontradas. A projeção vai abrir direto na tela estendida.` : 'Só uma tela encontrada. Verifique se o projetor está conectado e em modo "Estender".', n > 1 ? 'ok' : 'info', 6000);
  } catch {
    toast('O navegador não permitiu detectar as telas.', 'error');
  }
}

function onProjectClick() {
  const items = state.screens.map((s) => (s.kind === 'retorno'
    ? { label: `Abrir "${s.name}" nesta máquina`, icon: 'monitor', meta: 'TV de retorno', onClick: () => openProjection(s) }
    : { label: `Abrir "${s.name}" nesta máquina`, icon: 'monitor', meta: s.aspect === 'auto' ? 'automático' : s.aspect, onClick: () => openProjection(s) }));
  if ('getScreenDetails' in window && !(screenDetails && screenDetails.screens.length > 1)) {
    items.push({ label: 'Detectar projetor (tela estendida)', icon: 'fullscreen', onClick: detectScreens });
  }
  if (!gestorPanelId) items.push({ label: 'Controle pelo celular', icon: 'link', onClick: phoneRemote });
  popupMenu(btnProject, items);
}

/** Mostra um QR code para o professor abrir o controle remoto no celular, sem digitar a senha. */
async function phoneRemote() {
  let r;
  try { r = await api('/api/painel/pair', { method: 'POST' }); } catch (err) { toast(err.message, 'error'); return; }
  const url = new URL(`remoto.html?parear=${encodeURIComponent(r.token)}`, location.href).href;
  const img = h('img', { alt: 'QR code para abrir o controle no celular', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(url, 1))}` });
  openModal({
    title: 'Controle pelo celular',
    description: 'Aponte a câmera do celular para o código. O celular precisa estar com internet. O código vale por 3 minutos e funciona uma vez só.',
    content: h('div', { class: 'qr-box' }, img, h('code', { text: url })),
  });
}

// ---------- Conexão em tempo real ----------

const socket = io({ auth: { kind: 'painel', panelId: gestorPanelId } });
sharer = new ShareSender(socket, { onState: onShareState });

socket.on('ink:add', (s) => ink.add(s));
socket.on('ink:clear', () => ink.clear());
socket.on('qrLinks', (links) => { state.qrLinks = links; });


socket.on('connect', () => $('offline').classList.add('hidden'));
socket.on('disconnect', () => $('offline').classList.remove('hidden'));
socket.on('connect_error', (err) => {
  if (['nao-autenticado', 'nao-autorizado'].includes(err.message)) { leave('/'); return; }
  if (err.message === 'painel-inexistente') { leave('gestor.html'); return; }
  $('offline').classList.remove('hidden');
  setTimeout(() => { if (!socket.connected) socket.connect(); }, 4000);
});

socket.on('snapshot', (snap) => {
  noteServerTime(snap.live && snap.live.serverNow);
  state.panel = snap.panel;
  state.screens = snap.screens;
  state.slides = snap.slides;
  // Se o professor comandou a projeção sem conexão, mantém o estado local e sincroniza o servidor.
  if (!offlinePending) state.live = snap.live;
  state.timer = snap.timer;
  state.qrLinks = snap.qrLinks || [];
  listenProjectionKeys();
  listenProjectionFullscreen();
  ink.setStrokes(snap.ink);
  syncOffline();
  brandName.textContent = snap.panel.name;
  document.title = `${snap.panel.name} · Painel do professor`;
  applyPreviewFormat();
  preload(state.slides, srcFor);
  renderThumbs();
  renderLive();
  renderTimer();
  $('messages').replaceChildren();
  (snap.messages || []).forEach(showMessage);
});

// ---------- Mensagens da organização ----------

function showMessage(m) {
  if (document.querySelector(`.msg-card[data-id="${m.id}"]`)) return;
  const time = new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const ok = h('button', { class: 'btn', type: 'button' }, icon('check'), gestorPanelId ? 'Fechar' : 'OK, entendi');
  const card = h('div', { class: 'msg-card', role: 'alert', dataset: { id: String(m.id) } },
    h('div', { class: 'msg-body' },
      h('div', { class: 'msg-meta', text: `Mensagem da organização · ${time}` }),
      h('div', { class: 'msg-text', text: m.text })),
    ok);
  ok.addEventListener('click', () => {
    card.remove();
    // O gestor só fecha na tela dele; a confirmação de leitura é do professor.
    if (!gestorPanelId) socket.emit('message:read', { id: m.id });
  });
  $('messages').append(card);
}

socket.on('message', showMessage);
socket.on('message:read', ({ id }) => document.querySelector(`.msg-card[data-id="${id}"]`)?.remove());

socket.on('slides', (slides) => {
  // Mantém o texto que o professor está digitando.
  if (notesPending) slides.forEach((s) => { if (s.id === notesPending.id) s.notes = notesPending.text; });
  state.slides = slides;
  if (state.prepared != null && !slideById(state.prepared)) state.prepared = null;
  preload(slides, srcFor);
  renderThumbs();
  renderLive();
});

socket.on('live', (live) => {
  noteServerTime(live.serverNow);
  if (notesPending && live.slide && live.slide.id === notesPending.id) live.slide.notes = notesPending.text;
  state.live = live;
  if (state.prepared === live.slideId) state.prepared = null;
  renderLive();
  if (previewPlayer) syncPlayer(previewPlayer, live.video).catch(() => {});
});

socket.on('video', (v) => {
  if (v.slideId !== state.live.slideId) return;
  noteServerTime(v.serverNow);
  state.live.video = { playing: v.playing, position: v.position, updatedAt: v.updatedAt };
  if (previewPlayer) syncPlayer(previewPlayer, state.live.video).catch(() => {});
  renderVideoBar();
});

socket.on('timer', (t) => {
  noteServerTime(t.serverNow);
  state.timer = t;
  renderTimer();
});

socket.on('notes', ({ slideId, notes }) => {
  if (notesPending && notesPending.id === slideId) return; // o professor está editando aqui
  cacheNotes(slideId, notes);
  if (slideId === notesTargetId && document.activeElement !== $('notes')) $('notes').value = notes;
});

socket.on('panel', (panel) => {
  state.panel = panel;
  brandName.textContent = panel.name;
});

socket.on('encerrado', ({ reason }) => {
  const msg = reason === 'senha-alterada' ? 'A senha deste painel foi trocada pelo gestor. Entre de novo.'
    : 'Este painel foi desativado ou saiu do horário liberado.';
  alert(msg);
  leave('/');
});
