// Desenho dos slides: PDF (via pdf.js), imagens e vídeos (arquivo, YouTube, Vimeo, link direto),
// com formato de tela, modo de encaixe e sincronização do vídeo.
import * as pdfjsLib from '../vendor/pdfjs/build/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/build/pdf.worker.min.mjs', import.meta.url).href;
const PDF_OPTS = {
  cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
  wasmUrl: new URL('../vendor/pdfjs/wasm/', import.meta.url).href,
  iccUrl: new URL('../vendor/pdfjs/iccs/', import.meta.url).href,
  isEvalSupported: false,
  verbosity: 0,
};

export const VIDEO_TYPES = new Set(['video', 'youtube', 'vimeo', 'videourl']);
export const isVideo = (slide) => !!slide && VIDEO_TYPES.has(slide.type);

// ---------- Carregamento (o arquivo inteiro fica na memória, para não depender da internet depois) ----------

const pdfDocs = new Map();
export function getPdf(url) {
  let p = pdfDocs.get(url);
  if (!p) {
    p = fetch(url, { credentials: 'same-origin' })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => pdfjsLib.getDocument({ ...PDF_OPTS, data: new Uint8Array(buf) }).promise);
    p.catch(() => pdfDocs.delete(url));
    pdfDocs.set(url, p);
  }
  return p;
}

const images = new Map();
export function getImage(url) {
  let p = images.get(url);
  if (!p) {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    p = img.decode().then(() => img);
    p.catch(() => images.delete(url));
    images.set(url, p);
  }
  return p;
}

/** Baixa antes todos os arquivos usados pelos slides (vídeos ficam por conta do navegador). */
export function preload(slides, srcFor) {
  const seen = new Set();
  for (const s of slides) {
    if (!s.fileId || seen.has(s.fileId)) continue;
    seen.add(s.fileId);
    const url = srcFor(s);
    if (s.type === 'pdf') getPdf(url).catch(() => {});
    else if (s.type === 'image') getImage(url).catch(() => {});
  }
}

// ---------- Geometria ----------

export function aspectRatio(aspect) {
  if (!aspect || aspect === 'auto') return null;
  const [a, b] = aspect.split(':').map(Number);
  return a / b;
}

/** Maior área com a proporção pedida que cabe na janela, centralizada. */
export function stageRect(W, H, aspect) {
  const r = aspectRatio(aspect);
  if (!r) return { x: 0, y: 0, w: W, h: H };
  let w = W;
  let h = w / r;
  if (h > H) { h = H; w = h * r; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

export function fitRect(nw, nh, bw, bh, fit) {
  if (!nw || !nh) { nw = 16; nh = 9; }
  if (fit === 'fill') return { x: 0, y: 0, w: bw, h: bh };
  const s = fit === 'cover' ? Math.max(bw / nw, bh / nh) : Math.min(bw / nw, bh / nh);
  const w = nw * s;
  const h = nh * s;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

function place(el, r) {
  el._rect = r; // guardado para a caneta e o ponteiro saberem onde o slide está
  Object.assign(el.style, {
    position: 'absolute', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`,
  });
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// ---------- Players de vídeo (mesma interface para todos) ----------

const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => { scripts.delete(src); reject(new Error('Sem acesso ao serviço de vídeo (verifique a internet).')); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}

let ytPromise = null;
function youTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (!ytPromise) {
    ytPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(window.YT); };
      loadScript('https://www.youtube.com/iframe_api').catch((e) => { ytPromise = null; reject(e); });
    });
  }
  return ytPromise;
}

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

class BasePlayer {
  constructor() {
    this.listeners = {};
    this.time = 0;
    this.duration = 0;
    this.width = 16;
    this.height = 9;
  }
  on(ev, cb) { (this.listeners[ev] ||= []).push(cb); return this; }
  emit(ev, data) { (this.listeners[ev] || []).forEach((cb) => cb(data)); }
}

class FilePlayer extends BasePlayer {
  constructor(src, muted) {
    super();
    const v = el('video', 'media-video');
    v.src = src;
    v.preload = 'auto';
    v.playsInline = true;
    v.muted = muted;
    v.disablePictureInPicture = true;
    this.v = v;
    this.el = v;
    const dur = () => (Number.isFinite(v.duration) ? v.duration : 0);
    v.addEventListener('timeupdate', () => { this.time = v.currentTime; this.emit('time'); });
    v.addEventListener('durationchange', () => { this.duration = dur(); this.emit('time'); });
    v.addEventListener('ended', () => this.emit('ended'));
    v.addEventListener('play', () => this.emit('state'));
    v.addEventListener('pause', () => this.emit('state'));
    this.ready = new Promise((resolve, reject) => {
      v.addEventListener('loadedmetadata', () => {
        this.width = v.videoWidth || 16;
        this.height = v.videoHeight || 9;
        this.duration = dur();
        resolve();
      }, { once: true });
      v.addEventListener('error', () => reject(new Error('Não foi possível abrir este vídeo. O formato pode não ser compatível com o navegador.')), { once: true });
    });
  }
  get paused() { return this.v.paused; }
  setLoop(on) { this.v.loop = !!on; }
  play() { return this.v.play(); }
  pause() { this.v.pause(); }
  seek(t) { this.v.currentTime = Math.max(0, t); this.time = this.v.currentTime; }
  setMuted(m) { this.v.muted = m; }
  get muted() { return this.v.muted; }
  destroy() { try { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); } catch { /* nada */ } }
}

const YT_ERRORS = {
  2: 'O link do YouTube parece inválido.',
  5: 'O YouTube não conseguiu tocar este vídeo neste navegador.',
  100: 'Este vídeo do YouTube não existe mais ou é privado.',
  101: 'O dono deste vídeo do YouTube não permite que ele seja exibido em outros sites.',
  150: 'O dono deste vídeo do YouTube não permite que ele seja exibido em outros sites.',
  153: 'O YouTube recusou exibir o vídeo aqui.',
};

class YouTubePlayer extends BasePlayer {
  constructor(videoId, muted) {
    super();
    this.el = el('div', 'media-embed');
    const inner = el('div');
    this.el.append(inner, el('div', 'media-shield'));
    this.state = -1;
    this.ready = withTimeout(youTubeApi().then((YT) => new Promise((resolve, reject) => {
      this.p = new YT.Player(inner, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars: { controls: 0, rel: 0, playsinline: 1, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, origin: location.origin },
        events: {
          onReady: () => {
            if (muted) this.p.mute();
            this.duration = this.p.getDuration() || 0;
            resolve();
          },
          onStateChange: (e) => {
            this.state = e.data;
            if (e.data === 0 && this.loop) { this.p.seekTo(0, true); this.p.playVideo(); return; }
            if (e.data === 0) this.emit('ended');
            this.emit('state');
          },
          onError: (e) => {
            const msg = YT_ERRORS[e.data] || 'O YouTube não conseguiu tocar este vídeo.';
            this.emit('error', msg);
            reject(new Error(msg));
          },
        },
      });
    })), 20000, 'O YouTube demorou demais para responder.');
    this.poll = setInterval(() => {
      if (!this.p || !this.p.getCurrentTime) return;
      this.time = this.p.getCurrentTime() || 0;
      this.duration = this.p.getDuration() || this.duration;
      this.emit('time');
    }, 250);
  }
  get paused() { return this.state !== 1 && this.state !== 3; }
  setLoop(on) { this.loop = !!on; }
  play() { this.p?.playVideo(); return Promise.resolve(); }
  pause() { this.p?.pauseVideo(); }
  seek(t) { this.p?.seekTo(Math.max(0, t), true); this.time = t; }
  setMuted(m) { if (!this.p) return; if (m) this.p.mute(); else this.p.unMute(); }
  get muted() { return this.p ? this.p.isMuted() : true; }
  destroy() { clearInterval(this.poll); try { this.p?.destroy(); } catch { /* nada */ } }
}

class VimeoPlayer extends BasePlayer {
  constructor(ref, muted) {
    super();
    this.el = el('div', 'media-embed');
    const inner = el('div', 'media-vimeo');
    this.el.append(inner, el('div', 'media-shield'));
    this._paused = true;
    this._muted = muted;
    const [id, hash] = String(ref).split('?h=');
    this.ready = withTimeout(loadScript('https://player.vimeo.com/api/player.js').then(() => {
      const opts = { controls: false, autopause: false, dnt: true, muted, playsinline: true, title: false, byline: false, portrait: false };
      if (hash) opts.url = `https://vimeo.com/${id}/${hash}`; else opts.id = Number(id);
      this.p = new window.Vimeo.Player(inner, opts);
      this.p.on('timeupdate', (d) => { this.time = d.seconds; this.duration = d.duration; this.emit('time'); });
      this.p.on('play', () => { this._paused = false; this.emit('state'); });
      this.p.on('pause', () => { this._paused = true; this.emit('state'); });
      this.p.on('ended', () => { this._paused = true; this.emit('ended'); });
      this.p.on('error', (e) => this.emit('error', (e && e.message) || 'O Vimeo não conseguiu tocar este vídeo.'));
      return this.p.ready()
        .then(() => Promise.all([this.p.getDuration(), this.p.getVideoWidth(), this.p.getVideoHeight()]))
        .then(([d, w, h]) => { this.duration = d; this.width = w || 16; this.height = h || 9; });
    }), 20000, 'O Vimeo demorou demais para responder.')
      .catch((e) => { throw new Error(/privacy|private|not found/i.test(e.message) ? 'Este vídeo do Vimeo é privado ou não permite ser exibido em outros sites.' : e.message); });
  }
  get paused() { return this._paused; }
  setLoop(on) {
    if (this._loop === !!on) return;
    this._loop = !!on;
    this.p?.setLoop(!!on).catch(() => {});
  }
  play() { this._paused = false; return this.p ? this.p.play() : Promise.resolve(); }
  pause() { this._paused = true; this.p?.pause().catch(() => {}); }
  seek(t) { this.time = t; this.p?.setCurrentTime(Math.max(0, t)).catch(() => {}); }
  setMuted(m) { this._muted = m; this.p?.setMuted(m).catch(() => {}); }
  get muted() { return this._muted; }
  destroy() { try { this.p?.destroy(); } catch { /* nada */ } }
}

export function createPlayer(slide, src, { muted }) {
  if (slide.type === 'video') return new FilePlayer(src, muted);
  if (slide.type === 'videourl') return new FilePlayer(slide.url, muted);
  if (slide.type === 'youtube') return new YouTubePlayer(slide.url, muted);
  if (slide.type === 'vimeo') return new VimeoPlayer(slide.url, muted);
  throw new Error('Tipo de vídeo desconhecido.');
}

// Diferença entre o relógio do servidor e o deste computador (atualizada a cada mensagem).
let clockOffset = 0;
export function noteServerTime(serverNow) {
  if (serverNow) clockOffset = serverNow - Date.now();
}
export const serverNow = () => Date.now() + clockOffset;

/** Posição atual (em segundos) de um estado de vídeo vindo do servidor. */
export function videoPosition(vs) {
  if (!vs) return 0;
  return vs.position + (vs.playing ? Math.max(0, serverNow() - vs.updatedAt) / 1000 : 0);
}

/** Ajusta o player ao estado combinado no servidor (tocando/pausado e posição). */
export function syncPlayer(player, vs) {
  if (!player || !vs) return Promise.resolve();
  if (player.setLoop) player.setLoop(vs.loop);
  let target = videoPosition(vs);
  // Em repetição, a posição "dá a volta" no fim do vídeo.
  if (vs.loop && player.duration > 1) target %= player.duration;
  else if (player.duration && target > player.duration) target = player.duration;
  if (Math.abs((player.time || 0) - target) > 0.8) player.seek(target);
  if (vs.playing && player.paused) {
    if (player.duration && target >= player.duration - 0.2) return Promise.resolve();
    return Promise.resolve(player.play());
  }
  if (!vs.playing && !player.paused) player.pause();
  return Promise.resolve();
}

// ---------- Desenho de um slide ----------

const MAX_CANVAS_PIXELS = 4096 * 4096;

async function renderPdfPage(url, pageNum, targetW, targetH, stretch) {
  const doc = await getPdf(url);
  const page = await doc.getPage(pageNum);
  const vp1 = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let scale = Math.max(targetW / vp1.width, stretch ? targetH / vp1.height : 0) * dpr;
  const area = vp1.width * vp1.height * scale * scale;
  if (area > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(vp.width));
  canvas.height = Math.max(1, Math.ceil(vp.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

const VIDEO_LABELS = { video: 'Vídeo', youtube: 'YouTube', vimeo: 'Vimeo', videourl: 'Vídeo (link)' };

/** Capa de um vídeo (usada em miniaturas e prévias, sem tocar). */
function videoPoster(slide, url, bw, bh, fit) {
  const box = el('div', 'video-poster');
  place(box, fitRect(16, 9, bw, bh, fit === 'fill' ? 'fill' : 'contain'));
  if (slide.type === 'youtube') {
    box.style.backgroundImage = `url("https://i.ytimg.com/vi/${encodeURIComponent(slide.url)}/hqdefault.jpg")`;
  } else if (slide.type === 'video') {
    const v = el('video', 'poster-frame');
    v.muted = true;
    v.preload = 'metadata';
    v.src = `${url}#t=0.5`;
    box.append(v);
  }
  const tag = el('div', 'poster-tag');
  tag.append(el('span', 'poster-play'), el('span', '', VIDEO_LABELS[slide.type] || 'Vídeo'));
  box.append(tag);
  if (slide.label && slide.type !== 'youtube') box.append(el('div', 'poster-label', slide.label));
  return box;
}

/**
 * Cria o elemento do slide já posicionado dentro de uma área de bw × bh pixels.
 * opts: { staticVideo, muted } — staticVideo mostra só a capa do vídeo.
 */
export async function renderSlide(slide, url, bw, bh, fit, opts = {}) {
  if (slide.type === 'image') {
    // As medidas vêm da imagem original: a cópia ainda não tem largura/altura no momento em que é criada.
    const original = await getImage(url);
    const img = original.cloneNode();
    img.draggable = false;
    img.alt = '';
    place(img, fitRect(original.naturalWidth, original.naturalHeight, bw, bh, fit));
    return img;
  }
  if (slide.type === 'pdf') {
    const doc = await getPdf(url);
    const vp = (await doc.getPage(slide.page)).getViewport({ scale: 1 });
    const r = fitRect(vp.width, vp.height, bw, bh, fit);
    const canvas = await renderPdfPage(url, slide.page, r.w, r.h, fit === 'fill');
    place(canvas, r);
    return canvas;
  }
  if (VIDEO_TYPES.has(slide.type)) {
    if (opts.staticVideo) return videoPoster(slide, url, bw, bh, fit);
    const player = createPlayer(slide, url, { muted: !!opts.muted });
    const wrap = el('div', 'media-wrap');
    wrap.append(player.el);
    wrap._player = player;
    wrap._relayout = (w, h, f) => place(wrap, fitRect(player.width, player.height, w, h, f));
    wrap._relayout(bw, bh, fit);
    // YouTube e Vimeo só carregam quando o player já está na página (ainda invisível).
    if (opts.mount) opts.mount.append(wrap);
    try {
      await player.ready;
    } catch (err) {
      player.destroy();
      wrap.remove();
      throw err;
    }
    wrap._relayout(bw, bh, fit);
    return wrap;
  }
  throw new Error('Tipo de slide desconhecido.');
}

// ---------- Visualizador com troca suave ----------

export class SlideView {
  /**
   * root: elemento que recebe a visualização (ocupa todo o espaço dele).
   * options: { srcFor(slide), aspect, fit, placeholder(): Node, staticVideo, muted,
   *            onPlayer(player, slide), onError(err, slide) }
   */
  constructor(root, options) {
    this.root = root;
    this.opt = options;
    this.aspect = options.aspect || 'auto';
    this.fit = options.fit || 'contain';
    this.slide = null;
    this.ticket = 0;
    this.player = null;
    this.layoutListeners = [];
    root.classList.add('sv-root');
    this.stage = document.createElement('div');
    this.stage.className = 'sv-stage';
    root.append(this.stage);
    this.resizeObs = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.redraw(true), 100);
    });
    this.resizeObs.observe(root);
  }

  setFormat(aspect, fit) {
    if (aspect === this.aspect && fit === this.fit) return;
    this.aspect = aspect || 'auto';
    this.fit = fit || 'contain';
    this.redraw(true);
  }

  /** Mostra um slide. force: redesenha mesmo se for o mesmo slide. */
  show(slide, force = false) {
    const same = slide && this.slide && slide.id === this.slide.id;
    this.slide = slide || null;
    if (!same || force || !this.stage.firstChild) this.redraw(false);
  }

  /** Avisa quando o slide muda de lugar ou de tamanho (troca de slide, redimensionamento). */
  onLayout(fn) { this.layoutListeners.push(fn); }
  emitLayout() { this.layoutListeners.forEach((fn) => fn(this.contentRect())); }

  /** Retângulo do slide desenhado, relativo à área da tela (stage). null se não há slide. */
  contentRect() {
    const layer = this.currentLayer();
    const el = layer && layer.firstElementChild;
    return el && el._rect ? el._rect : null;
  }

  /** Camada visível mais nova (a de maior z-index entre as que já apareceram). */
  currentLayer() {
    const shown = [...this.stage.querySelectorAll(':scope > .sv-layer.in')];
    return shown.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0] || null;
  }

  async redraw(isResize) {
    const ticket = ++this.ticket;
    const r = stageRect(this.root.clientWidth, this.root.clientHeight, this.aspect);
    place(this.stage, r);
    if (r.w < 2 || r.h < 2) return;

    // Vídeo tocando: só reposiciona, para não reiniciar.
    const layer0 = this.currentLayer();
    const media = layer0 && layer0.firstElementChild;
    if (isResize && media && media._relayout && this.slide && layer0._slideId === this.slide.id) {
      media._relayout(r.w, r.h, this.fit);
      this.emitLayout();
      return;
    }

    // A camada nova entra invisível por cima da antiga e só aparece quando estiver pronta.
    const old = [...this.stage.querySelectorAll(':scope > .sv-layer')];
    const layer = el('div', 'sv-layer');
    const slide = this.slide;
    layer._slideId = slide ? slide.id : null;
    this.stage.append(layer);

    let content = null;
    if (!slide) {
      content = this.opt.placeholder ? this.opt.placeholder() : null;
    } else {
      try {
        content = await renderSlide(slide, this.opt.srcFor(slide), r.w, r.h, this.fit,
          { staticVideo: this.opt.staticVideo, muted: this.opt.muted, mount: layer });
      } catch (err) {
        if (this.opt.onError) this.opt.onError(err, slide);
        content = el('div', 'sv-error', err && err.message ? err.message : 'Não foi possível mostrar este slide.');
      }
    }
    if (ticket !== this.ticket) {
      if (content && content._player) content._player.destroy();
      layer.remove();
      return; // já existe um desenho mais novo
    }

    if (content && content.parentNode !== layer) layer.append(content);
    // A mais nova fica por cima (sem mover no DOM: mover um vídeo do YouTube o recarregaria).
    layer.style.zIndex = String(ticket);
    // Força o navegador a calcular a camada antes de iniciar o esmaecimento
    // (funciona mesmo com a janela em segundo plano, onde requestAnimationFrame fica pausado).
    void layer.offsetWidth;
    layer.classList.add('in');
    setTimeout(() => old.forEach((o) => {
      const m = o.firstElementChild;
      if (m && m._player) m._player.destroy();
      o.remove();
    }), 220);

    this.player = content && content._player ? content._player : null;
    if (this.opt.onPlayer) this.opt.onPlayer(this.player, slide);
    this.emitLayout();
  }
}

// ---------- Miniaturas ----------

const queue = [];
let running = 0;
function enqueue(job) {
  return new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    pump();
  });
}
function pump() {
  while (running < 2 && queue.length) {
    const { job, resolve, reject } = queue.shift();
    running++;
    job().then(resolve, reject).finally(() => { running--; pump(); });
  }
}

/** Desenha a miniatura de um slide dentro de "box" (que define a largura e a altura). */
export function renderThumb(box, slide, url) {
  box.replaceChildren();
  const w = box.clientWidth || 240;
  const hgt = box.clientHeight || 135;
  return enqueue(async () => {
    const content = await renderSlide(slide, url, w, hgt, 'contain', { staticVideo: true });
    box.replaceChildren(content);
  }).catch(() => {
    box.replaceChildren(el('span', 'thumb-error', 'Erro ao carregar'));
  });
}

// ---------- Apresentação da organização ----------

/** Página (0, 1, 2...) da apresentação agora. No automático ela anda sozinha com o relógio do servidor. */
export function presPage(pr) {
  if (!pr) return 0;
  const n = Math.max(1, pr.item.pages || 1);
  let k = pr.page || 0;
  if (pr.auto && pr.playing && pr.startedAt) k += Math.floor((serverNow() - pr.startedAt) / (Math.max(pr.interval || 10, 2) * 1000));
  return pr.loop ? ((k % n) + n) % n : Math.min(Math.max(k, 0), n - 1);
}
