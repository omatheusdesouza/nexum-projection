// Caneta e ponteiro sobre o slide.
// As posições são guardadas de 0 a 1 em relação ao slide desenhado, então caem no lugar certo
// em qualquer tela, formato (4:3, 16:9...) ou encaixe.

/** Camada de desenho sobre um SlideView (usada na projeção e na prévia do professor). */
export class InkLayer {
  constructor(view) {
    this.view = view;
    this.strokes = new Map();
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ink-layer';
    this.dot = document.createElement('div');
    this.dot.className = 'laser-dot hidden';
    view.stage.append(this.canvas, this.dot);
    this.ctx = this.canvas.getContext('2d');
    view.onLayout(() => this.redraw());
    new ResizeObserver(() => this.redraw()).observe(view.stage);
  }

  rect() { return this.view.contentRect(); }

  setVisible(on) {
    this.canvas.style.visibility = on ? '' : 'hidden';
    if (!on) this.dot.classList.add('hidden');
  }

  setStrokes(list) {
    this.strokes = new Map((list || []).map((s) => [s.id, { color: s.color, width: s.width, points: [...s.points] }]));
    this.redraw();
  }

  add({ id, color, width, points }) {
    let s = this.strokes.get(id);
    if (!s) { s = { color, width, points: [] }; this.strokes.set(id, s); }
    const from = Math.max(0, s.points.length - 1);
    s.points.push(...points);
    this.drawStroke(s, from);
  }

  clear() {
    this.strokes.clear();
    this.redraw();
  }

  setPointer(p) {
    const r = this.rect();
    if (!p || p.hide || !r) { this.dot.classList.add('hidden'); return; }
    this.dot.style.left = `${r.x + p.x * r.w}px`;
    this.dot.style.top = `${r.y + p.y * r.h}px`;
    this.dot.style.setProperty('--size', `${Math.max(10, r.w * 0.014)}px`);
    this.dot.classList.remove('hidden');
  }

  redraw() {
    const st = this.view.stage;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(st.clientWidth * dpr));
    const h = Math.max(1, Math.round(st.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.ctx.clearRect(0, 0, w, h);
    for (const s of this.strokes.values()) this.drawStroke(s, 0);
  }

  drawStroke(s, from) {
    const r = this.rect();
    if (!r || s.points.length === 0) return;
    const dpr = this.canvas.width / Math.max(1, this.view.stage.clientWidth);
    const ctx = this.ctx;
    const map = ([x, y]) => [(r.x + x * r.w) * dpr, (r.y + y * r.h) * dpr];
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = Math.max(1.5, (s.width / 1000) * r.w * dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (s.points.length === 1) {
      const [x, y] = map(s.points[0]);
      ctx.beginPath();
      ctx.arc(x, y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    const [x0, y0] = map(s.points[from]);
    ctx.moveTo(x0, y0);
    for (let i = from + 1; i < s.points.length; i++) {
      const [x, y] = map(s.points[i]);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/**
 * Captura o ponteiro e a caneta na prévia do professor.
 * send: { pointer(p), ink(stroke), clear() } — funções que enviam para a projeção.
 */
export class InkPen {
  constructor(view, ink, send) {
    this.view = view;
    this.ink = ink;
    this.send = send;
    this.tool = null; // 'pointer' | 'pen' | null
    this.color = '#ff3b30';
    this.width = 5;
    this.capture = document.createElement('div');
    this.capture.className = 'ink-capture hidden';
    view.stage.append(this.capture);
    this.stroke = null;
    this.buffer = [];
    this.lastPointer = 0;
    this.width = 7; // espessura em milésimos da largura do slide (fica visível no projetor)

    const pos = (e) => {
      const r = this.ink.rect();
      if (!r) return null;
      const b = this.view.stage.getBoundingClientRect();
      return [(e.clientX - b.left - r.x) / r.w, (e.clientY - b.top - r.y) / r.h];
    };

    this.capture.addEventListener('pointerdown', (e) => {
      if (this.tool !== 'pen') return;
      const p = pos(e);
      if (!p) return;
      this.capture.setPointerCapture(e.pointerId);
      this.stroke = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, color: this.color, width: this.width };
      this.buffer = [p];
      this.ink.add({ ...this.stroke, points: [p] });
      this.flushTimer = setInterval(() => this.flush(), 50);
    });
    this.capture.addEventListener('pointermove', (e) => {
      const p = pos(e);
      if (!p) return;
      if (this.tool === 'pointer') {
        this.ink.setPointer({ x: p[0], y: p[1] });
        const t = performance.now();
        if (t - this.lastPointer > 33) { this.lastPointer = t; this.send.pointer({ x: p[0], y: p[1] }); }
      } else if (this.tool === 'pen' && this.stroke) {
        this.buffer.push(p);
        this.ink.add({ ...this.stroke, points: [p] });
      }
    });
    const end = () => {
      if (this.stroke) { this.flush(); clearInterval(this.flushTimer); this.stroke = null; }
    };
    this.capture.addEventListener('pointerup', end);
    this.capture.addEventListener('pointercancel', end);
    this.capture.addEventListener('pointerleave', () => {
      if (this.tool === 'pointer') { this.ink.setPointer(null); this.send.pointer({ hide: true }); }
    });
  }

  flush() {
    if (!this.stroke || !this.buffer.length) return;
    this.send.ink({ ...this.stroke, points: this.buffer });
    this.buffer = [];
  }

  setTool(tool) {
    if (this.tool === 'pointer' && tool !== 'pointer') { this.ink.setPointer(null); this.send.pointer({ hide: true }); }
    this.tool = tool;
    this.capture.classList.toggle('hidden', !tool);
    this.capture.dataset.tool = tool || '';
  }
}
