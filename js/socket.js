// Tempo real com o Supabase, no mesmo formato que as telas usavam com o servidor (Socket.IO):
// socket.on('live', ...), socket.emit('nav', {...}, resposta) etc.
//
// Como funciona: o banco avisa "mudou X" num canal secreto do painel; cada tela busca o estado de novo
// com a própria permissão (link da tela ou sessão) e dispara os eventos do que mudou.
// Caneta, ponteiro e o compartilhamento de tela vão direto entre as telas pelo mesmo canal.
import { sb, rpc, session, fileUrl, goLogin } from './backend.js';
import { qrSvg } from '../vendor/libs.mjs';

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const json = (v) => JSON.stringify(v ?? null);
const without = (o, ...keys) => { if (!o) return o; const c = { ...o }; for (const k of keys) delete c[k]; return c; };
const slidesNoNotes = (list) => (list || []).map((s) => without(s, 'notes'));

const qrCache = new Map();
function decorateLive(l) {
  if (l && l.qr && !l.qr.svg) {
    if (!qrCache.has(l.qr.url)) qrCache.set(l.qr.url, qrSvg(l.qr.url));
    l.qr.svg = qrCache.get(l.qr.url);
  }
  return l;
}
function decorate(s) {
  if (s.branding) s.branding = { ...s.branding, logo: s.branding.logo ? fileUrl(s.branding.logo) : null };
  if (s.live) decorateLive(s.live);
  if (Array.isArray(s.panels)) for (const p of s.panels) decorateLive(p.live);
  return s;
}

class Socket {
  constructor(auth) {
    this.auth = auth || {};
    this.id = newId();
    this.handlers = new Map();
    this.connected = false;
    this.everConnected = false;
    this.state = null;
    this.channel = null;
    this.topic = null;
    this.stopped = false;
    this.busy = false;
    this.again = false;
    this.presence = new Map(); // gestor: painel -> { professor, screens }
    this.presenceChannels = new Map();
    setTimeout(() => this.start(), 0);
  }

  on(ev, fn) { if (!this.handlers.has(ev)) this.handlers.set(ev, []); this.handlers.get(ev).push(fn); return this; }
  off(ev, fn) { const l = this.handlers.get(ev); if (l) this.handlers.set(ev, fn ? l.filter((f) => f !== fn) : []); return this; }
  onAny() { return this; }
  get volatile() { return this; }
  fire(ev, data) { for (const fn of this.handlers.get(ev) || []) { try { fn(data); } catch (e) { console.error(e); } } }

  start() {
    if (!sb) { this.fire('connect_error', new Error('conectando')); return; }
    this.refresh();
    setInterval(() => this.refresh(), 60e3); // horários de liberação mudam sem aviso
    window.addEventListener('online', () => this.refresh());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refresh(); });
  }

  connect() { this.refresh(); return this; }
  disconnect() { this.stopped = true; this.unsubscribe(); return this; }
  close() { return this.disconnect(); }

  fetch() {
    const a = this.auth;
    if (a.kind === 'projecao') {
      return rpc('nx_screen_snapshot', { p_screen_token: a.token || '', p_session: a.mirror ? session.get() : null, p_mirror: !!a.mirror });
    }
    if (a.kind === 'gestor') return rpc('nx_gestor_overview', { p_token: session.get() || '' });
    return rpc('nx_panel_snapshot', { p_token: session.get() || '', p_panel: a.panelId ?? null });
  }

  schedule(ms = 120) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), ms);
  }

  async refresh() {
    if (this.stopped) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      const snap = decorate(await this.fetch());
      if (!this.connected || !this.state) {
        this.connected = true;
        this.everConnected = true;
        this.state = snap;
        this.subscribe(snap.topic);
        this.fire('connect');
        if (this.auth.kind === 'gestor') { this.syncPresenceChannels(snap); this.fire('overview', this.withPresence(snap)); }
        else this.fire('snapshot', snap);
      } else {
        const prev = this.state;
        this.state = snap;
        if (snap.topic !== this.topic) this.subscribe(snap.topic);
        this.diff(prev, snap);
      }
    } catch (err) {
      this.fail(err);
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; this.schedule(50); }
    }
  }

  fail(err) {
    const code = err && err.code;
    const msg = (err && err.message) || '';
    const kind = this.auth.kind;
    if (code === 'NXNET' || !code) {
      if (this.connected) { this.connected = false; this.fire('disconnect', 'transport close'); }
      else this.fire('connect_error', new Error('conectando'));
      this.schedule(5000);
      return;
    }
    if (kind === 'projecao') {
      const reason = code === 'NX404' ? 'link-invalido' : msg; // painel-desativado / fora-do-periodo
      const final = reason === 'link-invalido';
      if (final) { this.stopped = true; this.unsubscribe(); }
      if (this.everConnected) { this.connected = false; this.fire('encerrado', { reason }); }
      else this.fire('connect_error', new Error(reason));
      if (!final) this.connected = false;
      return;
    }
    if (code === 'NX401') {
      this.stopped = true;
      this.unsubscribe();
      this.fire('connect_error', new Error('nao-autenticado'));
      goLogin();
      return;
    }
    this.fire('connect_error', new Error(msg === 'painel-inexistente' ? 'painel-inexistente' : 'nao-autorizado'));
  }

  // ---------- Canal do painel ----------

  subscribe(topic) {
    if (!topic || (this.channel && this.topic === topic)) return;
    this.unsubscribe();
    this.topic = topic;
    const ch = sb.channel(topic, { config: { broadcast: { self: false }, presence: { key: this.id } } });
    ch.on('broadcast', { event: 'sync' }, () => this.schedule());
    ch.on('broadcast', { event: 'x' }, ({ payload }) => this.ephemeral(payload));
    ch.on('presence', { event: 'leave' }, ({ key }) => { if (this.auth.kind === 'painel') this.fire('share:viewer-left', { viewerId: key }); });
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') { this.track(); this.schedule(50); }
    });
    this.channel = ch;
  }

  unsubscribe() {
    if (this.channel) { sb.removeChannel(this.channel); this.channel = null; this.topic = null; }
  }

  track() {
    if (!this.channel || !this.state) return;
    const a = this.auth;
    if (a.kind === 'projecao' && !a.mirror && this.state.screen) this.channel.track({ k: 'screen', s: this.state.screen.id }).catch(() => {});
    else if (a.kind === 'painel' && !this.state.isGestor) this.channel.track({ k: 'prof' }).catch(() => {});
  }

  broadcast(payload) {
    if (this.channel) this.channel.send({ type: 'broadcast', event: 'x', payload }).catch(() => {});
  }

  ephemeral(p) {
    if (!p) return;
    if (p.ev === 'pointer' || p.ev === 'ink:add' || p.ev === 'ink:clear') { this.fire(p.ev, p.data); return; }
    if (p.ev === 'share:join' && this.auth.kind === 'painel') { this.fire('share:viewer', { viewerId: p.from }); return; }
    if (p.ev === 'rtc:signal' && p.to === this.id) this.fire('rtc:signal', { from: p.from, data: p.data });
  }

  // ---------- Comandos ----------

  emit(ev, msg, ack) {
    if (typeof msg === 'function') { ack = msg; msg = {}; }
    msg = msg || {};
    const reply = typeof ack === 'function' ? ack : () => {};
    if (ev === 'overview') { this.refresh(); return this; }
    if (ev === 'pointer' || ev === 'ink:add' || ev === 'ink:clear') { this.broadcast({ ev, data: msg }); reply({ ok: true }); return this; }
    if (ev === 'share:join') { this.broadcast({ ev: 'share:join', from: this.id }); return this; }
    if (ev === 'rtc:signal') { this.broadcast({ ev: 'rtc:signal', to: msg.to, from: this.id, data: msg.data }); return this; }
    if (ev === 'gvideo:ended') {
      rpc('nx_screen_gvideo_ended', { p_screen_token: this.auth.token || '', p_item: Number(msg.itemId) }).catch(() => {});
      return this;
    }
    if (ev === 'pres:ended') {
      rpc('nx_screen_pres_ended', { p_screen_token: this.auth.token || '', p_item: Number(msg.itemId) }).catch(() => {});
      return this;
    }
    rpc('nx_panel_cmd', { p_token: session.get() || '', p_panel: this.auth.panelId ?? null, p_event: ev, p_msg: msg })
      .then(() => { reply({ ok: true }); this.schedule(30); })
      .catch((err) => {
        if (err.code === 'NX401') { goLogin(); return; }
        reply({ ok: false, error: err.message });
      });
    return this;
  }

  // ---------- O que mudou ----------

  diff(prev, next) {
    const kind = this.auth.kind;
    if (kind === 'gestor') {
      this.syncPresenceChannels(next);
      for (const p of next.panels) {
        const old = prev.panels.find((x) => x.id === p.id);
        if (!old || json(old.slideIds) !== json(p.slideIds)) this.fire('slides', { panelId: p.id, slideIds: p.slideIds });
      }
      this.fire('overview', this.withPresence(next));
      return;
    }

    if (kind === 'projecao') {
      if (json(prev.screen) !== json(next.screen)) {
        if (next.screen.kind === 'retorno' || prev.screen.kind !== next.screen.kind) { this.fire('snapshot', next); return; }
        this.fire('screen', next.screen);
      }
    } else if (json(prev.screens) !== json(next.screens)) {
      this.fire('snapshot', next);
      return;
    } else if (json(prev.panel) !== json(next.panel)) {
      this.fire('panel', next.panel);
    }

    // Slides e anotações
    if (json(slidesNoNotes(prev.slides)) !== json(slidesNoNotes(next.slides))) {
      this.fire('slides', next.slides);
    } else if (json(prev.slides) !== json(next.slides)) {
      for (const s of next.slides) {
        const o = prev.slides.find((x) => x.id === s.id);
        if (o && o.notes !== s.notes) this.fire('notes', { slideId: s.id, notes: s.notes });
      }
    }

    // O que está no ar
    const pl = prev.live || {};
    const nl = next.live || {};
    if (json(without(pl, 'serverNow', 'video')) !== json(without(nl, 'serverNow', 'video'))) {
      if (pl.slideId !== nl.slideId) this.fire('ink:clear', {});
      if (kind === 'projecao') {
        if (pl.mode !== 'share' && nl.mode === 'share') this.fire('share:start', {});
        if (pl.mode === 'share' && nl.mode !== 'share') this.fire('share:stop', {});
      } else if (pl.mode === 'share' && nl.mode !== 'share') {
        this.fire('share:ended', {});
      }
      this.fire('live', nl);
    } else if (json(pl.video) !== json(nl.video)) {
      this.fire('video', { slideId: nl.slideId, ...nl.video, serverNow: nl.serverNow });
    }

    if (json(prev.branding) !== json(next.branding)) this.fire('branding', next.branding);
    if (next.timer && json(without(prev.timer, 'serverNow')) !== json(without(next.timer, 'serverNow'))) this.fire('timer', next.timer);

    if (kind === 'projecao') {
      if (json(prev.alert) !== json(next.alert)) this.fire('alert', next.alert);
      return;
    }
    if (json(prev.moments) !== json(next.moments)) this.fire('moments', next.moments);
    if (json(prev.qrLinks) !== json(next.qrLinks)) this.fire('qrLinks', next.qrLinks);
    if (json(prev.tvAlert) !== json(next.tvAlert)) this.fire('tvalert', next.tvAlert);
    const before = new Set((prev.messages || []).map((m) => m.id));
    const now = new Set((next.messages || []).map((m) => m.id));
    for (const m of next.messages || []) if (!before.has(m.id)) this.fire('message', m);
    for (const id of before) if (!now.has(id)) this.fire('message:read', { id });
  }

  // ---------- Presença (gestor: quem está conectado em cada sala) ----------

  withPresence(ov) {
    for (const p of ov.panels) p.presence = this.presence.get(p.id) || { professor: 0, screens: {} };
    return ov;
  }

  syncPresenceChannels(ov) {
    const want = new Map(ov.panels.map((p) => [p.id, p.topic]));
    for (const [id, ch] of this.presenceChannels) {
      if (want.get(id) !== ch.topicName) { sb.removeChannel(ch.channel); this.presenceChannels.delete(id); }
    }
    for (const [id, topic] of want) {
      if (this.presenceChannels.has(id) || !topic) continue;
      const channel = sb.channel(topic, { config: { broadcast: { self: false }, presence: { key: `g-${this.id}` } } });
      channel.on('presence', { event: 'sync' }, () => {
        const pres = { professor: 0, screens: {} };
        for (const metas of Object.values(channel.presenceState())) {
          for (const m of metas) {
            if (m.k === 'prof') pres.professor++;
            if (m.k === 'screen') pres.screens[m.s] = (pres.screens[m.s] || 0) + 1;
          }
        }
        this.presence.set(id, pres);
        this.fire('presence', { panelId: id, presence: pres });
      });
      channel.subscribe();
      this.presenceChannels.set(id, { channel, topicName: topic });
    }
  }
}

/** Mesmo formato do Socket.IO: io({ auth: { kind, token, panelId, mirror } }). */
export function io(opts = {}) {
  return new Socket(opts.auth || {});
}
