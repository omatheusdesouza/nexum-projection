// Aba "Ao vivo" do gestor: o que cada sala está projetando, cronômetro, conexões e mensagens.
import { h, icon, fmtDuration, api, toast } from './ui.js';
import { SlideView, noteServerTime, serverNow } from './slides.js';

import { fileUrl } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function createLiveView(grid, { socket, onMessage, onOpenPanel }) {
  const panels = new Map(); // id -> dados
  const cards = new Map(); // id -> { el, view, refs }

  function blockedNow(p) {
    if (!p.active) return 'off';
    const t = serverNow();
    if ((p.validFrom && t < p.validFrom) || (p.validUntil && t > p.validUntil)) return 'period';
    return null;
  }

  function buildCard(p) {
    const refs = {};
    refs.badge = h('span', { class: 'badge' });
    refs.title = h('h2', { text: p.name, title: p.name });
    refs.view = h('div', { class: 'lc-view' });
    refs.slide = h('span');
    refs.video = h('span');
    refs.timer = h('span', { class: 'lc-timer' });
    refs.timerLabel = h('span', { class: 'small' });
    refs.prof = h('span', { class: 'presence' });
    refs.screens = h('span');
    refs.msg = h('div', { class: 'lc-msg hidden' });
    refs.alert = h('div', { class: 'lc-alert hidden' });
    // O cronômetro da palestra é iniciado (e pausado) pelo gestor.
    refs.timerBtn = h('button', { class: 'btn btn-sm lc-timer-btn', type: 'button' });
    refs.timerBtn.addEventListener('click', async () => {
      const t = panels.get(p.id) && panels.get(p.id).timer;
      try {
        await api(`/api/gestor/panels/${p.id}/timer`, { method: 'POST', body: { action: t && t.running ? 'pause' : 'start' } });
      } catch (err) { toast(err.message, 'error'); }
    });
    const msgBtn = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => onMessage([p.id]) }, icon('edit'), 'Mensagem');
    const openBtn = h('a', { class: 'btn btn-sm btn-primary', href: `sala.html?id=${p.id}`, target: `sala-${p.id}` }, icon('monitor'), 'Controlar sala');
    const el = h('section', { class: 'card live-card' },
      h('div', { class: 'lc-head' }, refs.title, refs.badge),
      refs.view,
      h('div', { class: 'lc-info' },
        h('div', { class: 'lc-row' }, refs.slide, refs.video),
        h('div', { class: 'lc-row' }, h('div', {}, refs.timer, ' ', refs.timerLabel), refs.timerBtn),
        h('div', { class: 'lc-row' }, refs.prof, refs.screens),
        refs.alert,
        refs.msg),
      h('div', { class: 'lc-actions' }, msgBtn, openBtn));
    const view = new SlideView(refs.view, {
      srcFor,
      aspect: '16:9',
      staticVideo: true,
      placeholder: () => h('div', { class: 'waiting-mini', text: 'Tela de espera' }),
    });
    return { el, view, refs };
  }

  function renderCard(id) {
    const p = panels.get(id);
    const c = cards.get(id);
    if (!p || !c) return;
    const { refs } = c;
    refs.title.textContent = p.name;
    const blocked = blockedNow(p);
    c.el.classList.toggle('is-off', !!blocked);
    const liveSlide = p.live && p.live.slide;
    if (blocked === 'off') { refs.badge.className = 'badge badge-off'; refs.badge.textContent = 'Desativado'; }
    else if (blocked === 'period') { refs.badge.className = 'badge badge-warn'; refs.badge.textContent = 'Fora do horário'; }
    else if (p.live && p.live.mode === 'black') { refs.badge.className = 'badge badge-warn'; refs.badge.textContent = 'Tela preta'; }
    else if (p.live && p.live.mode === 'logo') { refs.badge.className = 'badge badge-warn'; refs.badge.textContent = 'Tela de espera'; }
    else if (p.live && p.live.mode === 'break') {
      const left = Math.max(0, Math.ceil(((p.live.breakUntil || 0) - serverNow()) / 1000));
      refs.badge.className = 'badge badge-warn';
      refs.badge.textContent = `Intervalo · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    }
    else if (p.live && p.live.gvideo) { refs.badge.className = 'badge badge-live'; refs.badge.replaceChildren(h('span', { class: 'dot' }), 'Vídeo da organização'); }
    else if (p.live && p.live.pres && p.live.pres.where !== 'standby') { refs.badge.className = 'badge badge-live'; refs.badge.replaceChildren(h('span', { class: 'dot' }), 'Apresentação'); }
    else if (p.live && p.live.moment && p.live.moment.kind !== 'palestra') { refs.badge.className = 'badge badge-warn'; refs.badge.textContent = p.live.moment.title; }
    else if (p.live && p.live.mode === 'share') { refs.badge.className = 'badge badge-live'; refs.badge.replaceChildren(h('span', { class: 'dot' }), 'Mostrando a tela'); }
    else if (liveSlide) { refs.badge.className = 'badge badge-live'; refs.badge.replaceChildren(h('span', { class: 'dot' }), 'No ar'); }
    else { refs.badge.className = 'badge'; refs.badge.textContent = 'Tela de espera'; }

    c.view.show(liveSlide || null);
    const idx = liveSlide ? p.slideIds.indexOf(liveSlide.id) : -1;
    refs.slide.replaceChildren(liveSlide
      ? (idx >= 0 ? h('span', {}, 'Slide ', h('strong', { text: String(idx + 1) }), ` de ${p.slideIds.length}`) : h('span', { text: 'Slide removido da lista (ainda no ar)' }))
      : h('span', { text: `${p.slideIds.length} slide${p.slideIds.length === 1 ? '' : 's'} · nada no projetor` }));
    const playing = liveSlide && p.live.video && p.live.video.playing && ['video', 'youtube', 'vimeo', 'videourl'].includes(liveSlide.type);
    refs.video.replaceChildren(...[
      playing ? h('span', { class: 'badge badge-ok' }, icon('play'), 'Vídeo tocando') : null,
      p.live && p.live.qr ? h('span', { class: 'badge', title: p.live.qr.url }, 'QR na tela') : null,
      p.live && p.live.music && p.live.music.on ? h('span', { class: 'badge' }, 'Música') : null,
    ].filter(Boolean));

    const pr = p.presence || { professor: 0, screens: {} };
    refs.prof.className = `presence${pr.professor ? ' on' : ''}`;
    refs.prof.textContent = pr.professor ? 'Professor conectado' : 'Professor desconectado';
    const proj = p.screens.filter((s) => s.kind !== 'retorno');
    const tvs = p.screens.filter((s) => s.kind === 'retorno');
    const on = proj.filter((s) => (pr.screens[s.id] || 0) > 0).length;
    const tvOn = tvs.filter((s) => (pr.screens[s.id] || 0) > 0).length;
    refs.screens.textContent = `Telas: ${on} de ${proj.length} conectada${proj.length === 1 ? '' : 's'}`
      + (tvs.length ? ` · TV de retorno: ${tvOn ? 'ligada' : 'desligada'}` : '');

    const a = p.tvAlert;
    refs.alert.classList.toggle('hidden', !a || !tvs.length);
    if (a && tvs.length && refs.alert.dataset.id !== String(a.id)) {
      refs.alert.dataset.id = String(a.id);
      const clear = h('button', { class: 'btn btn-sm', type: 'button' }, icon('close'), 'Tirar da TV');
      clear.addEventListener('click', async () => {
        try { await api(`/api/gestor/panels/${p.id}/tv-alert`, { method: 'DELETE' }); } catch (err) { toast(err.message, 'error'); }
      });
      refs.alert.replaceChildren(h('span', { text: `Na TV: "${a.text}"`, title: a.text }), clear);
    }
    if (!a) refs.alert.dataset.id = '';

    const m = p.lastMessage;
    refs.msg.classList.toggle('hidden', !m);
    if (m) {
      refs.msg.replaceChildren(
        h('span', { text: `Mensagem das ${hhmm(m.createdAt)}: "${m.text}" · ` }),
        m.readAt ? h('span', { class: 'read', text: `lida às ${hhmm(m.readAt)}` }) : h('span', { class: 'unread', text: 'ainda não lida' }));
    }
    renderTimer(id);
  }

  function renderTimer(id) {
    const p = panels.get(id);
    const c = cards.get(id);
    if (!p || !c || !p.timer) return;
    const t = p.timer;
    const elapsed = (t.elapsed + (t.running && t.startedAt ? Math.max(0, serverNow() - t.startedAt) : 0)) / 1000;
    const el = c.refs.timer;
    el.className = 'lc-timer';
    if (t.durationMin) {
      const remaining = t.durationMin * 60 - elapsed;
      if (remaining < 0) { el.textContent = `+${fmtTime(-remaining)}`; el.classList.add('over'); c.refs.timerLabel.textContent = 'tempo esgotado'; }
      else {
        el.textContent = fmtTime(Math.ceil(remaining));
        if (remaining <= 300) el.classList.add('danger'); else if (remaining <= 600) el.classList.add('warn');
        c.refs.timerLabel.textContent = `restantes de ${fmtDuration(t.durationMin)}${t.running ? '' : ' (pausado)'}`;
      }
    } else {
      el.textContent = fmtTime(elapsed);
      c.refs.timerLabel.textContent = t.running ? 'decorridos' : elapsed ? 'decorridos (pausado)' : 'cronômetro parado';
    }
    if (!t.started) c.refs.timerLabel.textContent = t.durationMin ? `duração ${fmtDuration(t.durationMin)} · aguardando você iniciar` : 'aguardando você iniciar';
    const label = t.running ? 'Pausar' : t.started ? 'Retomar' : 'Iniciar cronômetro';
    const btn = c.refs.timerBtn;
    if (btn.dataset.label !== label) {
      btn.dataset.label = label;
      btn.replaceChildren(icon(t.running ? 'pause' : 'play'), label);
      btn.classList.toggle('btn-primary', !t.started);
    }
  }

  /** Fora do Ao vivo: 'done' = concluído (última data passou ou "Encerrar o curso"); 'future' = curso que ainda não chegou. */
  function offLive(p) {
    const days = (p.live && p.live.courseDays) || [];
    if (!days.length) return null;
    const d = new Date(serverNow());
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (today > days[days.length - 1]) return 'done';
    if (p.live && p.live.moment) return null;
    if (today < days[0]) return 'future';
    const closed = p.live && p.live.dayClosed;
    return closed && closed >= days.length ? 'done' : null;
  }
  const concluded = (p) => offLive(p) !== null;

  let lastList = [];
  function renderAll(list) {
    lastList = list;
    panels.clear();
    for (const p of list) panels.set(p.id, p);
    const shown = list.filter((p) => !concluded(p));
    const done = list.filter((p) => offLive(p) === 'done').length;
    const future = list.length - shown.length - done;
    for (const [id, c] of cards) if (!shown.some((p) => p.id === id)) { c.el.remove(); cards.delete(id); }
    grid.querySelector('.live-hidden-note')?.remove();
    const parts = [];
    if (future) parts.push(`${future} curso${future > 1 ? 's previstos' : ' previsto'} (aparece${future > 1 ? 'm' : ''} aqui no dia) · Painéis › Previstos`);
    if (done) parts.push(`${done} curso${done > 1 ? 's concluídos' : ' concluído'} · Painéis › Concluídos`);
    const note = parts.length ? h('p', { class: 'live-hidden-note muted small' }, 'Fora desta tela: ' + parts.join(' · ') + '.') : null;
    if (!shown.length) {
      grid.replaceChildren(h('div', { class: 'empty' },
        h('h2', { text: list.length ? 'Nenhum curso em andamento' : 'Nenhum painel criado ainda' }),
        h('p', { text: list.length ? 'Aqui aparecem só os cursos do dia. Os previstos entram sozinhos na data, e os concluídos saem sozinhos.' : 'Crie os painéis na aba "Painéis". Eles aparecem aqui durante o evento.' })));
      return;
    }
    grid.querySelector('.empty')?.remove();
    for (const p of shown) {
      if (!cards.has(p.id)) cards.set(p.id, buildCard(p));
      grid.append(cards.get(p.id).el); // mantém a ordem
      renderCard(p.id);
    }
    if (note) grid.append(note);
  }
  // Virou o dia (ou o curso terminou): confere de minuto em minuto.
  setInterval(() => { if (lastList.length) renderAll(lastList); }, 60000);

  const update = (panelId, fn) => {
    const p = panels.get(panelId);
    if (!p) return;
    const was = concluded(p);
    fn(p);
    if (was !== concluded(p)) { renderAll(lastList); return; }
    renderCard(panelId);
  };

  socket.on('overview', (o) => { noteServerTime(o.serverNow); renderAll(o.panels); });
  socket.on('live', ({ panelId, live }) => { noteServerTime(live.serverNow); update(panelId, (p) => { p.live = live; }); });
  socket.on('video', (v) => update(v.panelId, (p) => { if (p.live && p.live.slideId === v.slideId) p.live.video = v; }));
  socket.on('timer', ({ panelId, timer }) => { noteServerTime(timer.serverNow); update(panelId, (p) => { p.timer = timer; }); });
  socket.on('slides', ({ panelId, slideIds }) => update(panelId, (p) => { p.slideIds = slideIds; }));
  socket.on('presence', ({ panelId, presence }) => update(panelId, (p) => { p.presence = presence; }));
  socket.on('message', (m) => update(m.panelId, (p) => {
    if (!p.lastMessage || m.createdAt >= p.lastMessage.createdAt || m.id === p.lastMessage.id) p.lastMessage = m;
  }));
  socket.on('tvalert', ({ panelId, alert }) => update(panelId, (p) => { p.tvAlert = alert; }));

  setInterval(() => {
    for (const [id, p] of panels) {
      renderTimer(id);
      if (p.live && p.live.mode === 'break') renderCard(id); // contagem do intervalo
    }
  }, 1000);
  // Revê o status "fora do horário" a cada minuto.
  setInterval(() => { for (const id of panels.keys()) renderCard(id); }, 60e3);

  return { refresh: () => socket.emit('overview'), panelNames: () => [...panels.values()].map((p) => ({ id: p.id, name: p.name, active: p.active })) };
}
