// Controle da sala (gestor): programação, pausa, cronômetro, música, QR code e vídeos do repositório.
import { io } from './socket.js';
import { api, h, icon, toast, formDialog, confirmDialog, openModal, fmtDuration, durationInput } from './ui.js';
import { noteServerTime, serverNow, presPage } from './slides.js';
import { messageDialog } from './gestor-tools.js';

const panelId = Number(new URLSearchParams(location.search).get('id'));
const $ = (id) => document.getElementById(id);
const state = { panel: null, screens: [], live: null, timer: null, moments: [], qrLinks: [], library: [], tvAlert: null };
const projScreens = () => state.screens.filter((s) => s.kind !== 'retorno');
const tvScreens = () => state.screens.filter((s) => s.kind === 'retorno');

const KINDS = { checkin: 'Check-in', palestra: 'Curso', coffee: 'Coffee break', almoco: 'Almoço', pausa: 'Pausa', outro: 'Outro' };
const MUSIC = { animada: 'Animada', cafe: 'Café', calma: 'Calma' };

const clock = (ms) => {
  const neg = ms < 0;
  const s = Math.floor(Math.abs(ms) / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const t = hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${mm}:${String(s % 60).padStart(2, '0')}`;
  return neg ? `+${t}` : t;
};
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function send(ev, msg) {
  return new Promise((resolve) => {
    if (!socket.connected) { toast('Sem conexão com o servidor.', 'error'); resolve(false); return; }
    socket.emit(ev, msg, (r) => {
      if (r && !r.ok) { toast(r.error, 'error'); resolve(false); } else resolve(true);
    });
  });
}

// ---------- Cabeçalho ----------

$('btn-back').append(icon('prev'), 'Voltar');
$('btn-open-proj').append(icon('external'), 'Abrir projeção');
$('btn-open-panel').append(icon('monitor'), 'Painel do professor');
$('btn-open-proj').addEventListener('click', () => {
  const s = projScreens()[0];
  if (s) window.open(`projecao.html?t=${encodeURIComponent(s.token)}`, `projecao-${s.id}`, 'popup=yes,width=1280,height=760');
});
$('btn-open-tv').append(icon('monitor'), 'Abrir TV de retorno');
$('btn-open-tv').addEventListener('click', () => {
  const s = tvScreens()[0];
  if (s) window.open(`retorno.html?t=${encodeURIComponent(s.token)}`, `projecao-${s.id}`, 'popup=yes,width=1280,height=760');
});
$('btn-open-panel').addEventListener('click', () => window.open(`painel.html?painel=${panelId}`, `painel-${panelId}`));
$('btn-msg').append(icon('edit'), 'Enviar mensagem');
$('btn-msg').addEventListener('click', () => messageDialog([{ id: panelId, name: state.panel ? state.panel.name : '', active: true }], [panelId]));
$('btn-clear-alert').append(icon('close'), 'Tirar da TV');
$('btn-clear-alert').addEventListener('click', () => send('tvalert:clear', {}));

// ---------- Alerta na TV de retorno ----------

function renderAlert() {
  const a = state.tvAlert;
  const hasTv = tvScreens().length > 0;
  $('btn-open-tv').classList.toggle('hidden', !hasTv);
  $('a-help').textContent = hasTv
    ? 'A mensagem aparece no painel do professor e, em destaque, na TV de retorno. Na TV, ela fica até você tirar.'
    : 'A mensagem aparece no painel do professor. Para mostrar também numa TV de retorno, crie uma na aba Painéis.';
  const st = $('a-state');
  st.textContent = a ? 'Na TV agora' : hasTv ? 'TV sem alerta' : '';
  st.className = `badge ${a ? 'badge-warn' : ''}`;
  st.classList.toggle('hidden', !a && !hasTv);
  $('a-now').classList.toggle('hidden', !a);
  if (a) $('a-now').replaceChildren(h('span', { class: 'small muted', text: `Enviada às ${hhmm(a.createdAt)}` }), h('strong', { text: a.text }));
  $('btn-clear-alert').classList.toggle('hidden', !a);
}

// ---------- O que a plateia vê ----------

function audienceSees() {
  const l = state.live;
  if (!l) return ['', ''];
  if (l.gvideo) return ['Vídeo da organização', `Passando "${l.gvideo.item.label}"${l.gvideo.playing ? '' : ' (pausado)'}.`];
  const pr = l.pres;
  const presText = pr ? `Apresentação "${pr.item.label}"${pr.item.type === 'pdf' ? ` (página ${presPage(pr) + 1} de ${pr.item.pages})` : ''}.` : '';
  if (pr && pr.where !== 'standby') return ['Apresentação', presText];
  if (l.mode === 'black') return ['Tela preta', 'O professor apagou a tela.'];
  if (l.mode === 'break') return ['Pausa', `Contagem da pausa até ${hhmm(l.breakUntil)}.`];
  if (l.moment && l.moment.kind !== 'palestra') return [l.moment.title, 'Contagem do momento da programação.'];
  if (l.mode === 'share') return ['Tela do professor', 'O professor está mostrando a tela do computador.'];
  if (l.mode === 'logo' && l.dayClosed && !pr) return ['Tela de espera', `Dia ${l.dayClosed} encerrado: a plateia vê a despedida até o próximo dia.`];
  if (l.mode === 'logo') return pr ? ['Apresentação', `${presText} No lugar da tela de espera.`] : ['Tela de espera', 'O professor pôs a tela de espera.'];
  if (l.slide) return ['Palestra', `Slides do professor.${pr ? ` A apresentação "${pr.item.label}" volta quando a tela de espera aparecer.` : ''}`];
  return pr ? ['Apresentação', `${presText} No lugar da tela de espera.`] : ['Tela de espera', 'Nenhum slide projetado ainda.'];
}

function renderStatus() {
  const [title, text] = audienceSees();
  const b = $('s-status');
  b.textContent = title;
  b.className = `badge ${state.live && (state.live.gvideo || title === 'Apresentação') ? 'badge-live' : state.live && state.live.slide && title === 'Palestra' ? 'badge-ok' : 'badge-warn'}`;
  const extra = [];
  if (state.live && state.live.qr) extra.push(`QR "${state.live.qr.label || state.live.qr.url}" na tela`);
  if (state.live && state.live.music && state.live.music.on) extra.push(`música ${MUSIC[state.live.music.style]} ligada`);
  $('s-status-text').textContent = [text, ...extra].join(' · ');
}

// ---------- Programação (cursos de 1, 2 ou 3 dias, com horário) ----------

const pad = (n) => String(n).padStart(2, '0');
const toMin = (hm) => { const [a, b] = String(hm || '').split(':').map(Number); return Number.isFinite(a) && Number.isFinite(b) ? a * 60 + b : null; };
const toHm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
function dayLabel(n, days) {
  const d = days[n - 1];
  if (!d) return `Dia ${n}`;
  const dt = new Date(`${d}T12:00:00`);
  return `Dia ${n} · ${WEEK[dt.getDay()]}, ${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}`;
}
const todayIso = () => { const d = new Date(serverNow()); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const courseDays = () => (state.live && state.live.courseDays) || (state.panel && state.panel.courseDays) || [];
const momentEnd = (m) => m.endsAt || m.startedAt + m.durationMin * 60e3;
const timeRange = (m) => (m.start ? `até ${toHm(toMin(m.start) + m.durationMin)}` : fmtDuration(m.durationMin));

/** Dia que o botão "Começar" libera: o seguinte ao último encerrado, o de hoje pela data, ou o 1º. */
function dayToStart(list) {
  const days = [...new Set(list.map((m) => m.day || 1))].sort((a, b) => a - b);
  const closed = state.live && state.live.dayClosed;
  if (closed) return days.find((d) => d > closed) || null;
  const idx = courseDays().indexOf(todayIso());
  if (idx >= 0 && days.includes(idx + 1)) return idx + 1;
  return days[0] || null;
}

$('btn-edit-moments').append(icon('edit'), 'Editar programação');
$('btn-edit-moments').addEventListener('click', editMoments);
$('btn-prev-moment').append(icon('prev'), 'Voltar um momento');
$('btn-prev-moment').addEventListener('click', () => send('moment', { dir: -1 }));
$('btn-end-program').addEventListener('click', () => endDay());

async function endDay() {
  const cur = state.live && state.live.moment;
  if (!cur) return;
  const last = !state.moments.some((m) => (m.day || 1) > (cur.day || 1));
  const yes = await confirmDialog({
    title: last ? 'Encerrar o curso?' : `Encerrar o dia ${cur.day || 1}?`,
    description: last
      ? 'A programação termina e a projeção vai para a tela de espera.'
      : 'A programação para e a projeção vai para a tela de espera. O slide do professor fica guardado: no dia seguinte, clique em "Começar" e o curso continua de onde parou.',
    confirmLabel: last ? 'Encerrar o curso' : 'Encerrar o dia',
  });
  if (yes) send('moment', { endDay: true });
}

function renderMoments() {
  const cur = state.live && state.live.moment;
  const list = state.moments;
  const days = courseDays();
  const now = $('moment-now');
  const curIdx = cur ? list.findIndex((m) => m.id === cur.id) : -1;
  const closed = state.live && state.live.dayClosed;
  const startDay = cur ? null : dayToStart(list);
  now.className = 'moment-now';
  if (!list.length) {
    now.replaceChildren(h('div', { class: 'mn-sub', text: 'Sem programação. Clique em "Editar programação" para colocar as datas do curso e montar os horários.' }));
  } else if (!cur) {
    const title = closed ? (startDay ? `Dia ${closed} encerrado` : 'Curso encerrado') : 'Programação não iniciada';
    const sub = closed
      ? (startDay ? `O slide do professor está guardado. No dia ${startDay}${days[startDay - 1] ? ` (${dayLabel(startDay, days).split(' · ')[1]})` : ''}, clique em "Começar dia ${startDay}" e o curso continua de onde parou.` : 'Todos os dias da programação foram concluídos.')
      : 'Clique em "Começar" para liberar o primeiro momento.';
    now.replaceChildren(h('div', { class: 'mn-title', text: title }), h('div', { class: 'mn-sub', text: sub }));
  } else {
    const left = momentEnd(cur) - serverNow();
    now.className = `moment-now${left < 0 ? ' over' : ''}`;
    now.replaceChildren(
      h('div', { class: 'mn-sub', text: `Agora · ${dayLabel(cur.day || 1, days)} · ${KINDS[cur.kind] || ''}` }),
      h('div', { class: 'mn-title', text: cur.title }),
      h('div', { class: 'mn-time', id: 'mn-time', text: clock(left) }),
      h('div', { class: 'mn-sub', text: left < 0 ? 'O horário previsto já passou: avance quando quiser.' : `Previsto até ${hhmm(momentEnd(cur))}` }));
  }

  const nb = $('btn-next-moment');
  const next = cur ? list[curIdx + 1] : null;
  const nextSameDay = next && (next.day || 1) === (cur.day || 1) ? next : null;
  nb.onclick = null;
  if (cur && nextSameDay) {
    nb.replaceChildren(icon('next'), `Liberar próximo: ${nextSameDay.title}${nextSameDay.start ? ` (${nextSameDay.start})` : ''}`);
    nb.disabled = false;
    nb.onclick = () => send('moment', { dir: 1 });
  } else if (cur) {
    const last = !list.some((m) => (m.day || 1) > (cur.day || 1));
    nb.replaceChildren(icon('check'), last ? 'Encerrar o curso' : `Encerrar o dia ${cur.day || 1}`);
    nb.disabled = false;
    nb.onclick = endDay;
  } else if (startDay) {
    const first = list.find((m) => (m.day || 1) === startDay);
    nb.replaceChildren(icon('next'), `Começar dia ${startDay}: ${first.title}${first.start ? ` (${first.start})` : ''}`);
    nb.disabled = false;
    nb.onclick = () => send('moment', { day: startDay });
  } else {
    nb.replaceChildren(icon('check'), list.length ? 'Programação concluída' : 'Sem programação');
    nb.disabled = true;
  }
  const prev = cur && curIdx > 0 ? list[curIdx - 1] : null;
  $('btn-prev-moment').classList.toggle('hidden', !prev || (prev.day || 1) !== (cur.day || 1));
  $('btn-end-program').replaceChildren(icon('close'), cur ? `Encerrar o dia ${cur.day || 1}` : 'Encerrar o dia');
  $('btn-end-program').classList.toggle('hidden', !cur || !nextSameDay);

  let lastDay = 0;
  const items = [];
  list.forEach((m, i) => {
    const d = m.day || 1;
    if (d !== lastDay) {
      lastDay = d;
      const isToday = days[d - 1] === todayIso();
      items.push(h('li', { class: 'mi-day' }, h('span', { text: dayLabel(d, days) }), isToday ? h('span', { class: 'badge badge-ok', text: 'Hoje' }) : null));
    }
    const go = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Ir direto para este momento' }, 'Ir');
    go.addEventListener('click', async () => {
      const yes = await confirmDialog({ title: `Ir para "${m.title}" (dia ${d})?`, description: 'A tela da plateia muda na hora.', confirmLabel: 'Ir para este momento' });
      if (yes) send('moment', { id: m.id });
    });
    const done = cur ? i < curIdx : closed && d <= closed;
    items.push(h('li', { class: i === curIdx ? 'current' : done ? 'done' : '' },
      h('span', { class: 'mi-n', text: m.start || String(i + 1) }),
      h('div', {}, h('strong', { text: m.title }), h('div', { class: 'mi-kind', text: `${KINDS[m.kind] || m.kind}${m.music ? ' · com música' : ''}` })),
      h('span', { class: 'mi-time', text: timeRange(m) }),
      i === curIdx ? h('span', { class: 'badge badge-live', text: 'AGORA' }) : go));
  });
  $('moments').replaceChildren(...items);
}

/** Dia padrão do curso. lunchEnd: '13:00' ou '14:00'; end: '17:00' ou '18:00'. */
function dayTemplate(day, lunchEnd = '13:00', end = '17:00') {
  const rows = [
    ['checkin', 'Check-in', '07:30', '08:00', true],
    ['palestra', 'Curso', '08:00', '09:30', false],
    ['coffee', 'Coffee break', '09:30', '10:00', true],
    ['palestra', 'Curso', '10:00', '12:00', false],
    ['almoco', 'Almoço', '12:00', lunchEnd, true],
    ['palestra', 'Curso', lunchEnd, '15:30', false],
    ['coffee', 'Coffee da tarde', '15:30', '16:00', true],
    ['palestra', 'Curso', '16:00', end, false],
  ];
  return rows.map(([kind, title, start, fim, music]) => ({ day, kind, title, start, end: fim, music }));
}

function editMoments() {
  // Linhas com início e fim; programações antigas (só duração) ganham horários a partir das 08:00.
  const fromState = () => {
    const out = [];
    let clockMin = {};
    for (const m of state.moments) {
      const d = m.day || 1;
      const st = m.start ? toMin(m.start) : (clockMin[d] ?? 480);
      out.push({ day: d, kind: m.kind, title: m.title, start: toHm(st), end: toHm(st + m.durationMin), music: !!m.music });
      clockMin[d] = st + m.durationMin;
    }
    return out;
  };
  let rows = fromState();
  let days = [...courseDays()];
  const maxDay = Math.max(1, ...rows.map((r) => r.day));
  while (days.length < maxDay) days.push('');
  if (!days.length) days.push('');
  const opts = {}; // por dia: { lunch, end }

  const wrap = h('div');
  const err = h('div', { class: 'form-error hidden', role: 'alert' });

  const draw = () => {
    const parts = [];
    // Datas do curso
    const dateList = h('div', { class: 'md-dates' }, ...days.map((d, i) => {
      const inp = h('input', { type: 'date', value: d, 'aria-label': `Data do dia ${i + 1}` });
      inp.addEventListener('change', () => { days[i] = inp.value; });
      const rm = h('button', { class: 'icon-btn danger', type: 'button', title: `Tirar o dia ${i + 1}`, 'aria-label': `Tirar o dia ${i + 1}` }, icon('trash'));
      rm.disabled = days.length === 1;
      rm.addEventListener('click', () => {
        days.splice(i, 1);
        rows = rows.filter((r) => r.day !== i + 1).map((r) => (r.day > i + 1 ? { ...r, day: r.day - 1 } : r));
        draw();
      });
      return h('label', { class: 'md-date' }, h('span', { text: `Dia ${i + 1}` }), inp, rm);
    }));
    const addDay = h('button', { class: 'btn btn-sm', type: 'button' }, icon('plus'), 'Adicionar dia');
    addDay.disabled = days.length >= 10;
    addDay.addEventListener('click', () => {
      const last = days[days.length - 1];
      let next = '';
      if (last) { const dt = new Date(`${last}T12:00:00`); dt.setDate(dt.getDate() + 1); next = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`; }
      days.push(next);
      const n = days.length;
      if (!rows.some((r) => r.day === n)) rows.push(...dayTemplate(n, (opts[n - 1] || {}).lunch, (opts[n - 1] || {}).end));
      draw();
    });
    parts.push(h('div', { class: 'md-section' }, h('h3', { text: 'Datas do curso' }), dateList, h('div', { class: 'row-actions' }, addDay)));

    // Um bloco por dia
    days.forEach((_, di) => {
      const d = di + 1;
      const o = opts[d] || (opts[d] = { lunch: '13:00', end: '17:00' });
      const lunch = h('select', { class: 'compact', 'aria-label': `Almoço do dia ${d}` }, h('option', { value: '13:00', text: 'Almoço 12h às 13h' }), h('option', { value: '14:00', text: 'Almoço 12h às 14h' }));
      lunch.value = o.lunch;
      lunch.addEventListener('change', () => { o.lunch = lunch.value; });
      const end = h('select', { class: 'compact', 'aria-label': `Término do dia ${d}` }, h('option', { value: '17:00', text: 'Término às 17h' }), h('option', { value: '18:00', text: 'Término às 18h' }));
      end.value = o.end;
      end.addEventListener('change', () => { o.end = end.value; });
      const apply = h('button', { class: 'btn btn-sm', type: 'button', title: 'Troca os horários deste dia pelo modelo padrão' }, icon('refresh'), 'Usar modelo padrão');
      apply.addEventListener('click', () => {
        rows = [...rows.filter((r) => r.day !== d), ...dayTemplate(d, o.lunch, o.end)].sort((a, b) => a.day - b.day);
        draw();
      });
      const dayRows = rows.filter((r) => r.day === d);
      const lines = dayRows.map((r) => {
        const kind = h('select', { 'aria-label': 'Tipo' }, Object.entries(KINDS).map(([v, l]) => h('option', { value: v, text: l })));
        kind.value = r.kind;
        kind.addEventListener('change', () => {
          if (!r.title || Object.values(KINDS).includes(r.title) || r.title === 'Curso') r.title = kind.value === 'palestra' ? 'Curso' : KINDS[kind.value];
          r.kind = kind.value;
          r.music = ['coffee', 'pausa', 'checkin', 'almoco'].includes(r.kind);
          draw();
        });
        const title = h('input', { type: 'text', maxlength: '60', 'aria-label': 'Nome na tela' });
        title.value = r.title;
        title.addEventListener('input', () => { r.title = title.value; });
        const st = h('input', { type: 'time', value: r.start, 'aria-label': 'Início' });
        st.addEventListener('change', () => { r.start = st.value; });
        const en = h('input', { type: 'time', value: r.end, 'aria-label': 'Fim' });
        en.addEventListener('change', () => { r.end = en.value; });
        const mus = h('select', { 'aria-label': 'Música' }, h('option', { value: '1', text: 'Com música' }), h('option', { value: '0', text: 'Sem música' }));
        mus.title = 'Música ambiente neste momento';
        mus.value = r.music ? '1' : '0';
        mus.addEventListener('change', () => { r.music = mus.value === '1'; });
        const del = h('button', { class: 'icon-btn danger', type: 'button', title: 'Remover', 'aria-label': 'Remover' }, icon('trash'));
        del.addEventListener('click', () => { rows.splice(rows.indexOf(r), 1); draw(); });
        return h('div', { class: 'md-row' }, kind, title, h('div', { class: 'md-times' }, st, h('span', { text: 'às' }), en), mus, del);
      });
      const addRow = h('button', { class: 'btn btn-sm btn-ghost', type: 'button' }, icon('plus'), 'Adicionar momento');
      addRow.addEventListener('click', () => {
        const lastRow = dayRows[dayRows.length - 1];
        const s0 = lastRow ? lastRow.end : '08:00';
        const at = lastRow ? rows.indexOf(lastRow) + 1 : rows.length;
        rows.splice(at, 0, { day: d, kind: 'palestra', title: 'Curso', start: s0, end: toHm(toMin(s0) + 60), music: false });
        draw();
      });
      parts.push(h('div', { class: 'md-section md-day' },
        h('div', { class: 'md-day-head' }, h('h3', { text: dayLabel(d, days) }), h('div', { class: 'md-day-opts' }, lunch, end, apply)),
        dayRows.length ? h('div', { class: 'md-rows' }, h('div', { class: 'md-head' }, h('span', { text: 'Tipo' }), h('span', { text: 'Nome na tela' }), h('span', { text: 'Horário' }), h('span', { text: 'Música' }), h('span')), ...lines)
          : h('p', { class: 'muted small', text: 'Dia sem programação. Use o modelo padrão ou adicione momentos.' }),
        h('div', { class: 'row-actions' }, addRow)));
    });
    wrap.replaceChildren(...parts);
  };
  draw();

  const save = h('button', { class: 'btn btn-primary', type: 'button' }, icon('check'), 'Salvar programação');
  const m = openModal({
    title: 'Programação do curso',
    description: 'Coloque as datas do curso e os horários de cada dia. Na sala, cada momento só começa quando você liberar; no fim do dia, "Encerrar o dia" guarda o slide do professor para continuar no dia seguinte.',
    content: [err, wrap],
    wide: true,
    closeLabel: 'Cancelar',
    footer: [],
  });
  m.el.classList.add('modal-moments');
  m.el.querySelector('.modal-foot').append(save);
  save.addEventListener('click', async () => {
    err.classList.add('hidden');
    try {
      const filled = days.filter(Boolean);
      if (filled.length && filled.length !== days.length) throw new Error('Preencha a data de todos os dias (ou deixe todas em branco).');
      if (new Set(filled).size !== filled.length) throw new Error('Há dois dias com a mesma data.');
      if ([...filled].sort().join() !== filled.join()) throw new Error('Coloque as datas em ordem: dia 1 primeiro.');
      const list = [];
      for (const r of [...rows].sort((a, b) => a.day - b.day || toMin(a.start) - toMin(b.start))) {
        const a = toMin(r.start); const b = toMin(r.end);
        if (!r.title.trim()) throw new Error(`Dê um nome a cada momento (dia ${r.day}).`);
        if (a == null || b == null) throw new Error(`Preencha o horário de "${r.title}" (dia ${r.day}).`);
        if (b <= a) throw new Error(`Em "${r.title}" (dia ${r.day}), o fim precisa ser depois do início.`);
        list.push({ day: r.day, kind: r.kind, title: r.title.trim(), start: r.start, durationMin: b - a, music: r.music });
      }
      await api(`/api/gestor/panels/${panelId}`, { method: 'PATCH', body: { courseDays: filled } });
      state.moments = await api(`/api/gestor/panels/${panelId}/moments`, { method: 'PUT', body: { moments: list } });
      if (state.live) state.live.courseDays = filled;
      m.close();
      toast('Programação salva.', 'ok');
      renderMoments();
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); err.scrollIntoView({ block: 'nearest' }); }
  });
}

// ---------- Cronômetro ----------

$('t-reset').append(icon('reset'), 'Zerar');
$('t-toggle').addEventListener('click', () => send('timer', { action: state.timer && state.timer.running ? 'pause' : 'start' }));
$('t-reset').addEventListener('click', async () => {
  const yes = await confirmDialog({ title: 'Zerar o cronômetro da palestra?', description: 'Ele volta para o início e só começa de novo quando você clicar em "Iniciar cronômetro".', confirmLabel: 'Zerar' });
  if (yes) send('timer', { action: 'reset' });
});

function renderTimer() {
  const t = state.timer;
  if (!t) return;
  const elapsed = t.elapsed + (t.running && t.startedAt ? Math.max(0, serverNow() - t.startedAt) : 0);
  const el = $('t-value');
  el.className = 'big-time';
  if (t.durationMin) {
    const rem = t.durationMin * 60e3 - elapsed;
    el.textContent = clock(rem);
    if (rem < 0) el.classList.add('over'); else if (rem <= 300e3) el.classList.add('danger'); else if (rem <= 600e3) el.classList.add('warn');
    $('t-sub').textContent = `Duração ${fmtDuration(t.durationMin)} · decorrido ${clock(elapsed)}`;
  } else {
    el.textContent = clock(elapsed);
    $('t-sub').textContent = 'Sem duração definida (defina na programação ou em "Duração da palestra").';
  }
  const st = $('t-state');
  st.textContent = t.running ? 'Contando' : t.started ? 'Pausado' : 'Aguardando você iniciar';
  st.className = `badge ${t.running ? 'badge-ok' : 'badge-warn'}`;
  const label = t.running ? 'Pausar' : t.started ? 'Retomar' : 'Iniciar cronômetro';
  if ($('t-toggle').dataset.label !== label) {
    $('t-toggle').dataset.label = label;
    $('t-toggle').replaceChildren(icon(t.running ? 'pause' : 'play'), label);
  }
  // Antes de começar, o botão de iniciar fica em destaque.
  $('t-toggle').classList.toggle('btn-primary', !t.running);
  $('t-reset').disabled = !t.started;
}

// ---------- Pausa ----------

function renderBreak() {
  const l = state.live;
  const box = $('b-actions');
  const active = l && l.mode === 'break';
  const st = $('b-state');
  st.textContent = active ? `Na tela · ${clock(l.breakUntil - serverNow())}` : 'Desligada';
  st.className = `badge ${active ? 'badge-warn' : ''}`;
  const key = active ? 'on' : 'off';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (active) {
    const plus = h('button', { class: 'btn btn-sm', type: 'button' }, '+5 min');
    plus.addEventListener('click', () => send('break', { add: 5 }));
    const end = h('button', { class: 'btn btn-sm btn-primary', type: 'button' }, 'Encerrar pausa');
    end.addEventListener('click', () => send('break', { end: true }));
    box.replaceChildren(plus, end);
  } else {
    const btns = [5, 10, 15].map((m) => {
      const b = h('button', { class: 'btn btn-sm', type: 'button' }, `${m} min`);
      b.addEventListener('click', () => send('break', { minutes: m, music: true }));
      return b;
    });
    const other = h('button', { class: 'btn btn-sm btn-ghost', type: 'button' }, 'Outra…');
    other.addEventListener('click', async () => {
      const v = await formDialog({
        title: 'Pausa', submitLabel: 'Começar pausa',
        fields: [
          { name: 'minutes', label: 'Minutos', value: '20' },
          { name: 'music', label: 'Música', type: 'select', value: 'sim', options: [{ value: 'sim', label: 'Com música' }, { value: 'nao', label: 'Sem música' }] },
        ],
      });
      if (v) send('break', { minutes: Number(v.minutes), music: v.music === 'sim' });
    });
    box.replaceChildren(...btns, other);
  }
}

// ---------- Música ----------

$('m-toggle').addEventListener('click', () => send('music', { on: !(state.live && state.live.music.on) }));
$('m-style').addEventListener('change', () => send('music', { style: $('m-style').value }));
$('m-up').addEventListener('click', () => send('music', { volume: Math.min(1, state.live.music.volume + 0.1) }));
$('m-down').addEventListener('click', () => send('music', { volume: Math.max(0.05, state.live.music.volume - 0.1) }));

function renderMusic() {
  const m = state.live && state.live.music;
  if (!m) return;
  const pr = state.live.pres;
  const suppressed = m.on && ((state.live.gvideo && state.live.gvideo.playing)
    || (pr && pr.playing && ['video', 'youtube', 'vimeo', 'videourl'].includes(pr.item.type) && audienceSees()[0] === 'Apresentação'));
  $('m-state').textContent = m.on ? (suppressed ? 'Aguardando o vídeo terminar' : 'Tocando') : 'Desligada';
  $('m-state').className = `badge ${m.on ? 'badge-ok' : ''}`;
  $('m-toggle').replaceChildren(icon(m.on ? 'pause' : 'play'), m.on ? 'Desligar' : 'Ligar música');
  $('m-style').value = m.style;
  $('m-vol').textContent = `${Math.round(m.volume * 100)}%`;
}

// ---------- QR code ----------

function renderQR() {
  const qr = state.live && state.live.qr;
  $('q-state').textContent = qr ? `Na tela: ${qr.label || 'link'}${qr.size === 'big' ? ' (tela inteira)' : ''}` : 'Desligado';
  $('q-state').className = `badge ${qr ? 'badge-ok' : ''}`;
  const box = $('q-actions');
  const key = JSON.stringify([qr && qr.url, qr && qr.size, state.qrLinks]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const btns = state.qrLinks.map((l) => {
    const b = h('button', { class: `btn btn-sm${qr && qr.url === l.url ? ' btn-primary' : ''}`, type: 'button' }, l.label);
    b.addEventListener('click', () => send('qr', { url: l.url, label: l.label, size: qr ? qr.size : 'normal' }));
    return b;
  });
  const other = h('button', { class: 'btn btn-sm btn-ghost', type: 'button' }, 'Outro link…');
  other.addEventListener('click', async () => {
    const v = await formDialog({
      title: 'QR code na tela', submitLabel: 'Mostrar',
      fields: [{ name: 'url', label: 'Link', type: 'url' }, { name: 'label', label: 'Texto embaixo do QR', required: false }],
    });
    if (v) send('qr', { url: v.url.trim(), label: v.label, size: 'normal' });
  });
  const edit = h('button', { class: 'btn btn-sm btn-ghost', type: 'button' }, icon('edit'), 'Links prontos');
  edit.addEventListener('click', editQrLinks);
  const extra = [];
  if (qr) {
    const size = h('button', { class: 'btn btn-sm', type: 'button' }, qr.size === 'big' ? 'Diminuir (canto)' : 'Tela inteira');
    size.addEventListener('click', () => send('qr', { size: qr.size === 'big' ? 'normal' : 'big' }));
    const off = h('button', { class: 'btn btn-sm btn-danger', type: 'button' }, 'Tirar da tela');
    off.addEventListener('click', () => send('qr', { clear: true }));
    extra.push(size, off);
  }
  box.replaceChildren(...btns, other, ...extra, edit);
}

async function editQrLinks() {
  const links = state.qrLinks;
  const fields = [];
  for (let i = 0; i < 4; i++) {
    fields.push(
      { name: `label${i}`, label: `Link ${i + 1}: nome`, value: links[i] ? links[i].label : '', required: false },
      { name: `url${i}`, label: `Link ${i + 1}: endereço`, type: 'url', value: links[i] ? links[i].url : '', required: false });
  }
  const ok = await formDialog({
    title: 'Links prontos do QR code', submitLabel: 'Salvar', fields,
    onSubmit: (v) => {
      const list = [0, 1, 2, 3].map((i) => ({ label: v[`label${i}`].trim(), url: v[`url${i}`].trim() })).filter((l) => l.label || l.url);
      return api(`/api/gestor/panels/${panelId}`, { method: 'PATCH', body: { qrLinks: list } });
    },
  });
  if (ok) toast('Links salvos.', 'ok');
}

// ---------- Vídeos do repositório ----------

$('btn-repo').append(icon('upload'), 'Enviar vídeos');

async function loadLibrary() {
  try {
    state.library = await api('/api/gestor/library');
  } catch (err) { toast(err.message, 'error'); }
  renderVideos(true);
  renderPres(true);
}

function renderVideos(force) {
  const gv = state.live && state.live.gvideo;
  const now = $('gv-now');
  now.classList.toggle('hidden', !gv);
  const key = gv ? `${gv.item.id}|${gv.playing}|${gv.loop}` : '';
  if (gv && (force || now.dataset.key !== key)) {
    now.dataset.key = key;
    const play = h('button', { class: 'btn btn-sm', type: 'button' }, icon(gv.playing ? 'pause' : 'play'), gv.playing ? 'Pausar' : 'Continuar');
    play.addEventListener('click', () => send('gvideo', { action: gv.playing ? 'pause' : 'resume' }));
    const restart = h('button', { class: 'btn btn-sm', type: 'button' }, icon('restart'), 'Do início');
    restart.addEventListener('click', () => send('gvideo', { action: 'seek', time: 0 }));
    const loop = h('button', { class: 'btn btn-sm', type: 'button' }, icon('refresh'), gv.loop ? 'Repetindo' : 'Repetir');
    loop.addEventListener('click', () => send('gvideo', { action: 'loop', loop: !gv.loop }));
    const stop = h('button', { class: 'btn btn-sm', type: 'button' }, icon('close'), 'Tirar da tela');
    stop.addEventListener('click', () => send('gvideo', { action: 'stop' }));
    now.replaceChildren(h('strong', { text: `Na tela: ${gv.item.label}` }),
      h('span', { class: 'small', text: gv.loop ? 'Em repetição até você tirar da tela.' : 'Sai da tela sozinho quando terminar.' }),
      h('div', { class: 'row-actions' }, play, restart, loop, stop));
  }
  if (!gv) now.dataset.key = '';
  if (!force) return;
  const list = $('gv-list');
  const videos = state.library.filter((i) => i.kind === 'video' || i.kind === 'link');
  if (!videos.length) {
    list.replaceChildren(h('p', { class: 'muted small', text: 'Nenhum vídeo no repositório ainda. Envie pela aba "Repositório" da área do gestor.' }));
    return;
  }
  list.replaceChildren(...videos.map((it) => {
    const playBtn = h('button', { class: 'btn btn-sm btn-primary', type: 'button' }, icon('play'), 'Tocar agora');
    playBtn.addEventListener('click', () => send('gvideo', { action: 'play', itemId: it.id, loop: false }));
    const loopBtn = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Tocar em repetição' }, icon('refresh'));
    loopBtn.addEventListener('click', () => send('gvideo', { action: 'play', itemId: it.id, loop: true }));
    return h('div', { class: 'gv-item' }, icon('video'),
      h('div', {}, h('strong', { text: it.label, title: it.label }), h('span', { text: it.kind === 'link' ? it.linkName : 'Arquivo de vídeo' })),
      playBtn, loopBtn);
  }));
}

// ---------- Apresentação na tela (PDF, imagem ou vídeo, automática ou manual) ----------

$('btn-repo-pres').append(icon('upload'), 'Enviar PDF ou vídeo');
const PR_VIDEO = new Set(['video', 'youtube', 'vimeo', 'videourl']);
const KIND_NAME = { pdf: 'PDF', image: 'Imagem', video: 'Arquivo de vídeo' };

function presOptions() {
  return {
    where: $('pr-where').value,
    auto: $('pr-auto').value === '1',
    interval: Math.min(3600, Math.max(2, Math.round(Number($('pr-interval').value) || 10))),
    loop: $('pr-loop').checked,
  };
}

// Mudou uma opção com algo na tela: vale na hora.
for (const id of ['pr-where', 'pr-auto', 'pr-interval', 'pr-loop']) {
  $(id).addEventListener('change', () => {
    $('pr-interval-wrap').classList.toggle('hidden', $('pr-auto').value !== '1');
    if (state.live && state.live.pres) send('pres', { action: 'settings', ...presOptions() });
  });
}

function presPageText(pr) {
  if (pr.item.type !== 'pdf') return '';
  return `Página ${presPage(pr) + 1} de ${pr.item.pages}`;
}

function renderPres(force) {
  const pr = state.live && state.live.pres;
  const now = $('pr-now');
  now.classList.toggle('hidden', !pr);
  if (pr) {
    // As opções mostram o que está valendo (menos o campo que você está editando).
    if (document.activeElement !== $('pr-where')) $('pr-where').value = pr.where;
    if (document.activeElement !== $('pr-auto')) $('pr-auto').value = pr.auto ? '1' : '0';
    if (document.activeElement !== $('pr-interval')) $('pr-interval').value = pr.interval;
    $('pr-loop').checked = pr.loop;
  }
  $('pr-interval-wrap').classList.toggle('hidden', $('pr-auto').value !== '1');
  const key = pr ? JSON.stringify([pr.item.id, pr.where, pr.auto, pr.interval, pr.loop, pr.playing]) : '';
  if (pr && (force || now.dataset.key !== key)) {
    now.dataset.key = key;
    const it = pr.item;
    const isVid = PR_VIDEO.has(it.type);
    const btns = [];
    if (it.type === 'pdf') {
      const prev = h('button', { class: 'btn btn-sm', type: 'button', title: 'Página anterior' }, icon('prev'), 'Voltar');
      prev.addEventListener('click', () => send('pres', { action: 'page', dir: -1 }));
      const next = h('button', { class: 'btn btn-sm', type: 'button', title: 'Próxima página' }, 'Avançar', icon('next'));
      next.addEventListener('click', () => send('pres', { action: 'page', dir: 1 }));
      btns.push(prev, next);
    }
    if (isVid || (it.type === 'pdf' && pr.auto)) {
      const play = h('button', { class: 'btn btn-sm', type: 'button' }, icon(pr.playing ? 'pause' : 'play'), pr.playing ? 'Pausar' : 'Continuar');
      play.addEventListener('click', () => send('pres', { action: pr.playing ? 'pause' : 'resume' }));
      btns.push(play);
    }
    if (isVid || it.type === 'pdf') {
      const restart = h('button', { class: 'btn btn-sm', type: 'button' }, icon('restart'), 'Do início');
      restart.addEventListener('click', () => send('pres', { action: 'restart' }));
      btns.push(restart);
    }
    const stop = h('button', { class: 'btn btn-sm', type: 'button' }, icon('close'), 'Tirar da tela');
    stop.addEventListener('click', () => send('pres', { action: 'stop' }));
    btns.push(stop);
    let how;
    if (isVid) how = pr.loop ? 'Vídeo em repetição até você tirar.' : 'Vídeo: sai da tela sozinho quando terminar.';
    else if (it.type === 'pdf') how = pr.auto ? (pr.playing ? `Troca a cada ${pr.interval} s${pr.loop ? ', em loop' : ' e para na última página'}.` : 'Troca automática pausada.') : 'Você passa as páginas.';
    else how = 'Imagem parada até você tirar.';
    const where = pr.where === 'standby' ? 'Aparece só no lugar da tela de espera.' : 'Aparece por cima de tudo.';
    now.replaceChildren(h('strong', { text: `Na tela: ${it.label}` }),
      h('span', { class: 'small', id: 'pr-page', text: presPageText(pr) }),
      h('span', { class: 'small', text: `${it.type === 'pdf' ? ' · ' : ''}${how} ${where}` }),
      h('div', { class: 'row-actions' }, ...btns));
  }
  if (!pr) now.dataset.key = '';
  if (!force) return;
  const list = $('pr-list');
  if (!state.library.length) {
    list.replaceChildren(h('p', { class: 'muted small', text: 'O repositório está vazio. Envie o PDF, a imagem ou o vídeo pela aba "Repositório" da área do gestor.' }));
    return;
  }
  list.replaceChildren(...state.library.map((it) => {
    const show = h('button', { class: 'btn btn-sm btn-primary', type: 'button' }, icon('play'), 'Mostrar');
    show.addEventListener('click', () => send('pres', { action: 'show', itemId: it.id, ...presOptions() }));
    const info = it.kind === 'link' ? it.linkName : it.kind === 'pdf' ? `PDF · ${it.pages || 1} página${(it.pages || 1) > 1 ? 's' : ''}` : KIND_NAME[it.kind] || '';
    return h('div', { class: 'gv-item' }, icon(it.kind === 'video' || it.kind === 'link' ? 'video' : 'file'),
      h('div', {}, h('strong', { text: it.label, title: it.label }), h('span', { text: info })),
      show);
  }));
}

// ---------- Tempo real ----------

const socket = io({ auth: { kind: 'painel', panelId } });
socket.on('connect', () => { $('s-conn').className = 'conn-dot on'; });
socket.on('disconnect', () => { $('s-conn').className = 'conn-dot off'; });
socket.on('connect_error', (err) => {
  if (['nao-autenticado', 'nao-autorizado'].includes(err.message)) { location.href = 'index.html'; return; }
  if (err.message === 'painel-inexistente') { location.href = 'gestor.html'; return; }
  $('s-conn').className = 'conn-dot off';
  setTimeout(() => { if (!socket.connected) socket.connect(); }, 4000);
});

function renderAll() {
  renderAlert();
  renderStatus();
  renderMoments();
  renderTimer();
  renderBreak();
  renderMusic();
  renderQR();
  renderVideos(false);
  renderPres(false);
}

socket.on('snapshot', (s) => {
  noteServerTime(s.live && s.live.serverNow);
  state.panel = s.panel;
  state.screens = s.screens;
  state.live = s.live;
  state.timer = s.timer;
  state.moments = s.moments || [];
  state.qrLinks = s.qrLinks || [];
  state.tvAlert = s.tvAlert || null;
  $('s-name').textContent = `Controle da sala · ${s.panel.name}`;
  document.title = `${s.panel.name} · Controle da sala`;
  const scr = projScreens()[0];
  const src = scr ? `projecao.html?t=${encodeURIComponent(scr.token)}&espelho=1` : '';
  if (scr && $('mirror').dataset.src !== src) { $('mirror').src = src; $('mirror').dataset.src = src; }
  renderAll();
});
socket.on('live', (l) => { noteServerTime(l.serverNow); state.live = l; renderAll(); });
socket.on('timer', (t) => { noteServerTime(t.serverNow); state.timer = t; renderTimer(); });
socket.on('moments', (m) => { state.moments = m; renderMoments(); });
socket.on('qrLinks', (links) => { state.qrLinks = links; renderQR(); });
socket.on('tvalert', (a) => { state.tvAlert = a; renderAlert(); });

setInterval(() => {
  if (!state.live) return;
  renderTimer();
  renderBreak();
  if (state.live.pres) { const pg = document.getElementById('pr-page'); if (pg) pg.textContent = presPageText(state.live.pres); renderStatus(); }
  const el = document.getElementById('mn-time');
  const cur = state.live.moment;
  if (el && cur) el.textContent = clock(momentEnd(cur) - serverNow());
}, 500);

loadLibrary();
