import { io } from './socket.js';
import { api, h, icon, toast, formDialog, confirmDialog, popupMenu, copyText, logout, openModal, uploadFiles, fmtDuration } from './ui.js';
import { renderThumb } from './slides.js';
import { fileUrl, uploadLogo } from './backend.js';
import { createLiveView } from './gestor-live.js';
import { importAgendaDialog, missingFromAgenda } from './agenda-2027.js';
import { messageDialog, openTrash, periodDialog, periodText, downloadPdf, createHistory } from './gestor-tools.js';

const ASPECTS = [
  { value: 'auto', label: 'Automático (tela inteira)' },
  { value: '4:3', label: '4:3 · mais quadrado' },
  { value: '16:10', label: '16:10 · retangular' },
  { value: '16:9', label: '16:9 · retangular (Full HD)' },
];
const FITS = [
  { value: 'contain', label: 'Ajustar (sem cortar)' },
  { value: 'cover', label: 'Preencher (corta bordas)' },
  { value: 'fill', label: 'Esticar (deforma)' },
];

const state = { panels: [], info: null };
const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const $ = (id) => document.getElementById(id);

/** Endereço usado nos links das telas. Se o gestor abriu pelo "localhost", usa o endereço da rede local. */
function linkBase() {
  if (isLocalHost && state.info && state.info.lan.length) {
    return `${location.protocol}//${state.info.lan[0]}${location.port ? `:${location.port}` : ''}`;
  }
  return new URL('.', location.href).href.replace(/\/$/, '');
}
// A TV de retorno abre em /r/ e as telas de projeção em /p/.
const screenPath = (s) => `${s.kind === 'retorno' ? 'retorno' : 'projecao'}.html?t=${s.token}`;
const screenLink = (s) => `${linkBase()}/${screenPath(s)}`;
const LAYOUTS = [
  { value: 'split', label: 'Slide + timer' },
  { value: 'timer', label: 'Timer grande' },
];
const openPanelPage = (id) => window.open(`painel.html?painel=${id}`, `painel-${id}`);

// ---------- Cabeçalho ----------

$('brand').append(
  h('span', { class: 'brand-mark' }, icon('logo')),
  h('span', {}, 'NEXUM PROJECTION', h('small', { text: 'Área do gestor' })),
);
$('btn-my-password').append(icon('key'), 'Minha senha');
$('btn-my-password').addEventListener('click', changeMyPassword);
$('btn-logout').append(icon('logout'), 'Sair');
$('btn-logout').addEventListener('click', logout);
$('btn-new-panel').append(icon('plus'), 'Novo painel');
$('btn-new-panel').addEventListener('click', createPanel);
$('btn-agenda').append(icon('clock'), 'Importar agenda 2027');
$('btn-agenda').addEventListener('click', () => importAgendaDialog(state.panels, reloadPanels));
$('btn-branding').append(icon('monitor'), 'Tela de espera');
$('btn-branding').addEventListener('click', brandingDialog);
$('btn-clear-all').append(icon('trash'), 'Excluir todos os slides');
$('btn-clear-all').addEventListener('click', () => clearSlidesDialog(null));

/** Exclui todos os slides de um painel (panel) ou de todos os painéis (panel = null). */
async function clearSlidesDialog(panel) {
  const total = panel ? panel.slideCount : state.panels.reduce((n, p) => n + p.slideCount, 0);
  const trash = panel ? panel.trashCount : state.panels.reduce((n, p) => n + p.trashCount, 0);
  if (!total && !trash) { toast(panel ? 'Este painel não tem slides.' : 'Nenhum painel tem slides.'); return; }
  const where = panel ? `do painel "${panel.name}"` : `de todos os ${state.panels.length} painéis`;
  const ok = await formDialog({
    title: panel ? `Excluir todos os slides – ${panel.name}` : 'Excluir os slides de todos os painéis',
    description: `${total} slide${total === 1 ? '' : 's'} ${where}. As projeções passam a mostrar a tela de espera. Os painéis, logins e telas continuam como estão.`,
    submitLabel: 'Excluir', danger: true,
    fields: [
      {
        name: 'mode', label: 'Como excluir', type: 'select', value: 'trash',
        options: [
          { value: 'trash', label: 'Enviar para a lixeira (dá para restaurar depois)' },
          { value: 'purge', label: 'Apagar de vez, inclusive a lixeira (libera espaço; não dá para desfazer)' },
        ],
      },
      { name: 'confirm', label: 'Para apagar de vez, digite EXCLUIR', required: false, hint: 'Não precisa preencher se for só para a lixeira.' },
    ],
    onSubmit: (v) => {
      const purge = v.mode === 'purge';
      if (purge && v.confirm.trim().toUpperCase() !== 'EXCLUIR') throw new Error('Para apagar de vez, digite EXCLUIR no campo de confirmação.');
      const url = panel ? `/api/gestor/panels/${panel.id}/slides` : '/api/gestor/slides';
      return api(`${url}${purge ? '?purge=1' : ''}`, { method: 'DELETE' });
    },
  });
  if (!ok) return;
  toast(ok.purged
    ? `${ok.removed} slide${ok.removed === 1 ? '' : 's'} excluído${ok.removed === 1 ? '' : 's'} e lixeira esvaziada (${ok.purged} apagados de vez).`
    : `${ok.removed} slide${ok.removed === 1 ? '' : 's'} enviado${ok.removed === 1 ? '' : 's'} para a lixeira.`, 'ok', 6000);
  reloadPanels();
}

/** Logo mostrado nas telas de projeção antes da palestra e quando o professor aciona a "tela de espera". */
async function brandingDialog() {
  const preview = h('div', { class: 'logo-preview' });
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true });
  const upload = h('button', { class: 'btn btn-primary', type: 'button' }, icon('upload'), 'Enviar logo');
  const remove = h('button', { class: 'btn btn-danger', type: 'button' }, icon('trash'), 'Remover logo');
  const show = (b) => {
    preview.replaceChildren(b.logo ? h('img', { src: b.logo, alt: 'Logo atual' }) : h('span', { text: 'Sem logo: a tela de espera mostra só o nome da palestra.' }));
    remove.disabled = !b.logo;
  };
  openModal({
    title: 'Tela de espera',
    description: 'O logo aparece nas telas de projeção antes de a palestra começar e quando o professor aciona "Tela de espera" (por exemplo, nos intervalos). Vale para todos os painéis. Prefira PNG com fundo transparente.',
    content: [preview, input],
    footer: [upload, remove],
  });
  show(await api('/api/gestor/branding').catch(() => ({ logo: null })));
  upload.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    upload.disabled = true;
    try {
      show(await uploadLogo(f));
      toast('Logo atualizado. As telas de projeção já estão mostrando.', 'ok');
    } catch (err) { toast(err.message, 'error'); } finally { upload.disabled = false; }
  });
  remove.addEventListener('click', async () => {
    try { show(await api('/api/gestor/logo', { method: 'DELETE' })); toast('Logo removido.', 'ok'); } catch (err) { toast(err.message, 'error'); }
  });
}
$('btn-msg-all').append(icon('edit'), 'Mensagem para vários painéis');
$('btn-msg-all').addEventListener('click', () => messageDialog(state.panels.map((p) => ({ id: p.id, name: p.name, active: p.active }))));

// ---------- Abas ----------

const TABS = ['ao-vivo', 'paineis', 'biblioteca', 'historico'];
function showTab() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'paineis';
  for (const t of TABS) $(`tab-${t}`).hidden = t !== tab;
  document.querySelectorAll('.tab').forEach((a) => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('active', on);
    a.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (tab === 'historico') history.reload();
  if (tab === 'biblioteca') loadLibrary();
  if (tab === 'ao-vivo') live.refresh();
  if (tab === 'paineis' && state.info) refreshPanelsQuietly();
}
window.addEventListener('hashchange', showTab);

// Mantém as contagens da aba Painéis em dia quando o professor muda os slides.
let refreshTimer = null;
function refreshPanelsQuietly() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    if (document.querySelector('dialog[open]')) return; // não mexe na tela com uma janela aberta
    try {
      state.panels = await api('/api/gestor/panels');
      history.setPanels(state.panels);
      render();
    } catch { /* tenta de novo no próximo aviso */ }
  }, 400);
}

// ---------- Tempo real ----------

const socket = io({ auth: { kind: 'gestor' } });
socket.on('connect', () => { $('live-conn').className = 'conn-dot on'; $('live-conn').title = 'Conectado em tempo real'; });
socket.on('disconnect', () => { $('live-conn').className = 'conn-dot off'; $('live-conn').title = 'Sem conexão em tempo real'; });
socket.on('connect_error', (err) => {
  if (['nao-autenticado', 'nao-autorizado'].includes(err.message)) { location.href = 'index.html'; return; }
  $('live-conn').className = 'conn-dot off';
  setTimeout(() => { if (!socket.connected) socket.connect(); }, 4000);
});
socket.on('slides', () => { if (!$('tab-paineis').hidden) refreshPanelsQuietly(); });

const live = createLiveView($('live-grid'), {
  socket,
  onMessage: (ids) => messageDialog(state.panels.map((p) => ({ id: p.id, name: p.name, active: p.active })), ids),
  onOpenPanel: openPanelPage,
});

const history = createHistory({ filter: $('history-filter'), body: $('history-body'), more: $('history-more') });

// ---------- Dados ----------

async function load() {
  try {
    const [info, panels] = await Promise.all([api('/api/gestor/info'), api('/api/gestor/panels')]);
    state.info = info;
    state.panels = panels;
    history.setPanels(panels);
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function reloadPanels() {
  state.panels = await api('/api/gestor/panels');
  history.setPanels(state.panels);
  render();
  live.refresh();
}

// ---------- Aba Painéis ----------

function render() {
  const note = $('network-note');
  if (isLocalHost && state.info && state.info.lan.length) {
    note.replaceChildren(icon('link'), h('div', {},
      'Os links das telas usam o endereço da rede local ', h('strong', { text: linkBase() }),
      '. Para abrir a projeção em outro computador, ele precisa estar na mesma rede (Wi-Fi ou cabo) que este computador.'));
    note.classList.remove('hidden');
  } else {
    note.classList.add('hidden');
  }

  $('btn-agenda').classList.toggle('hidden', !missingFromAgenda(state.panels).length);
  const box = $('panels');
  renderFilter();
  if (!state.panels.length) {
    const btn = h('button', { class: 'btn btn-primary', type: 'button', onclick: createPanel }, icon('plus'), 'Criar o primeiro painel');
    box.replaceChildren(h('div', { class: 'empty' },
      h('h2', { text: 'Nenhum painel criado ainda' }),
      h('p', { text: 'Crie um painel para cada palestra. Cada um recebe um login, uma senha e uma tela de projeção.' }),
      btn));
    return;
  }
  const shown = state.panels.filter((p) => filter === 'todos' || STATUS[courseStatus(p)].group === filter);
  if (!shown.length) {
    box.replaceChildren(h('div', { class: 'empty' }, h('h2', { text: FILTERS.find((f) => f.id === filter).empty }),
      h('p', { text: 'Coloque as datas do curso no menu ⋮ de cada sala ("Datas do curso") ou em "Controlar sala › Editar programação".' })));
    return;
  }
  box.replaceChildren(...shown.map(panelCard));
}

// ---------- Situação do curso (pelas datas) ----------

const pad2 = (n) => String(n).padStart(2, '0');
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const STATUS = {
  semdata: { label: 'Sem data', badge: 'badge', group: 'previsto' },
  previsto: { label: 'Previsto', badge: 'badge badge-info', group: 'previsto' },
  andamento: { label: 'Em andamento', badge: 'badge badge-live', group: 'andamento' },
  concluido: { label: 'Concluído', badge: 'badge badge-done', group: 'concluido' },
};
const FILTERS = [
  { id: 'todos', label: 'Todos', empty: 'Nenhuma sala' },
  { id: 'previsto', label: 'Previstos', empty: 'Nenhum curso previsto' },
  { id: 'andamento', label: 'Em andamento', empty: 'Nenhum curso em andamento hoje' },
  { id: 'concluido', label: 'Concluídos', empty: 'Nenhum curso concluído' },
];
let filter = localStorage.getItem('nexum-filtro-salas') || 'todos';
if (!FILTERS.some((f) => f.id === filter)) filter = 'todos';

function courseStatus(p) {
  const days = p.courseDays || [];
  if (!days.length) return 'semdata';
  const t = isoToday();
  if (t < days[0]) return 'previsto';
  if (t > days[days.length - 1]) return 'concluido';
  return 'andamento';
}

function datesText(days) {
  if (!days || !days.length) return '';
  const f = (d) => { const [y, m, dd] = d.split('-'); return `${dd}/${m}`; };
  const y = days[days.length - 1].slice(0, 4);
  const txt = days.length === 1 ? `${f(days[0])}/${y}` : days.length === 2 ? `${f(days[0])} e ${f(days[1])}/${y}` : `${f(days[0])} a ${f(days[days.length - 1])}/${y}`;
  return `${txt} · ${days.length} dia${days.length > 1 ? 's' : ''}`;
}

function renderFilter() {
  const bar = $('panel-filter');
  bar.classList.toggle('hidden', !state.panels.length);
  bar.replaceChildren(...FILTERS.map((f) => {
    const n = f.id === 'todos' ? state.panels.length : state.panels.filter((p) => STATUS[courseStatus(p)].group === f.id).length;
    const b = h('button', { type: 'button', role: 'tab', class: `seg${filter === f.id ? ' on' : ''}`, 'aria-selected': filter === f.id ? 'true' : 'false' },
      f.label, h('span', { class: 'seg-n', text: String(n) }));
    b.addEventListener('click', () => { filter = f.id; localStorage.setItem('nexum-filtro-salas', filter); render(); });
    return b;
  }));
}

async function courseDatesDialog(p) {
  const d = p.courseDays || [];
  const ok = await formDialog({
    title: 'Datas do curso',
    description: 'Os dias em que o curso acontece. Elas definem se a sala aparece em Previstos, Em andamento ou Concluídos, e os dias da programação. Deixe em branco os dias que não usar.',
    submitLabel: 'Salvar datas',
    fields: [
      { name: 'd1', label: 'Dia 1', type: 'date', value: d[0] || '', required: false },
      { name: 'd2', label: 'Dia 2', type: 'date', value: d[1] || '', required: false },
      { name: 'd3', label: 'Dia 3', type: 'date', value: d[2] || '', required: false, hint: d.length > 3 ? `Este curso tem ${d.length} dias: os demais continuam salvos.` : 'Mais de 3 dias? Use "Controlar sala › Editar programação".' },
    ],
    onSubmit: (v) => {
      const list = [v.d1, v.d2, v.d3].filter(Boolean).concat(d.slice(3));
      return api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { courseDays: list } });
    },
  });
  if (ok) { toast('Datas do curso salvas.', 'ok'); reloadPanels(); }
}

async function deletePanelForever(p) {
  const ok = await formDialog({
    title: `Excluir "${p.name}" definitivamente?`,
    description: 'Apaga a sala e todos os dados dela: slides e arquivos enviados, telas de projeção, programação, mensagens, histórico e o login do professor. Os links das telas param de funcionar. NÃO dá para desfazer.',
    submitLabel: 'Excluir definitivamente',
    danger: true,
    fields: [{ name: 'confirm', label: 'Para confirmar, digite EXCLUIR', hint: 'O conteúdo do Repositório (PDFs e vídeos da organização) não é apagado.' }],
    onSubmit: (v) => {
      if (v.confirm.trim().toUpperCase() !== 'EXCLUIR') throw new Error('Digite EXCLUIR para confirmar.');
      return api(`/api/gestor/panels/${p.id}`, { method: 'DELETE' });
    },
  });
  if (ok) { toast('Sala excluída definitivamente.', 'ok'); reloadPanels(); }
}

function panelCard(p) {
  let status;
  if (!p.active) status = h('span', { class: 'badge badge-off' }, h('span', { class: 'dot' }), 'Desativado');
  else if (p.blocked === 'fora-do-periodo') status = h('span', { class: 'badge badge-warn' }, h('span', { class: 'dot' }), 'Fora do horário');
  else status = h('span', { class: 'badge badge-ok' }, h('span', { class: 'dot' }), 'Ativo');
  const period = periodText(p);
  const cs = courseStatus(p);
  const course = h('span', { class: STATUS[cs].badge, text: STATUS[cs].label });

  const more = h('button', { class: 'icon-btn', type: 'button', title: 'Mais opções', 'aria-label': 'Mais opções' }, icon('more'));
  more.addEventListener('click', () => popupMenu(more, [
    { label: 'Enviar mensagem ao palestrante', icon: 'edit', onClick: () => messageDialog([{ id: p.id, name: p.name, active: p.active }], [p.id]) },
    { label: 'Datas do curso', icon: 'clock', onClick: () => courseDatesDialog(p) },
    { label: 'Período de acesso', icon: 'clock', onClick: async () => { if (await periodDialog(p)) { toast('Período de acesso atualizado.', 'ok'); reloadPanels(); } } },
    { label: 'Controlar sala (programação, pausas, música, QR, vídeos)', icon: 'monitor', onClick: () => window.open(`sala.html?id=${p.id}`, `sala-${p.id}`) },
    { label: 'Duração da palestra (sem programação)', icon: 'clock', onClick: () => changeDuration(p) },
    { label: 'Links do QR code', icon: 'link', onClick: () => qrLinksDialog(p) },
    { label: `Lixeira${p.trashCount ? ` (${p.trashCount})` : ''}`, icon: 'trash', onClick: () => openTrash(p, reloadPanels) },
    { label: 'Excluir todos os slides', icon: 'trash', onClick: () => clearSlidesDialog(p) },
    { label: 'Histórico do painel', icon: 'file', onClick: () => { location.hash = '#historico'; history.showPanel(p.id); } },
    { label: 'Baixar apresentação final (PDF)', icon: 'upload', onClick: () => downloadPdf(p) },
    { label: 'Renomear painel', icon: 'edit', onClick: () => renamePanel(p) },
    { label: 'Alterar login', icon: 'key', onClick: () => changePanelLogin(p) },
    { label: p.active ? 'Desativar painel' : 'Ativar painel', icon: 'power', onClick: () => togglePanel(p) },
    { label: 'Excluir sala definitivamente', icon: 'trash', onClick: () => deletePanelForever(p) },
  ]));

  const head = h('div', { class: 'panel-head' },
    h('div', { class: 'panel-title' },
      h('h2', { text: p.name }),
      h('div', { class: 'panel-meta' },
        course,
        status,
        p.courseDays && p.courseDays.length ? h('span', { class: 'panel-dates', text: datesText(p.courseDays) }) : null,
        h('span', {}, 'Login: ', h('code', { text: p.username || '—' })),
        h('span', { text: `· ${p.slideCount} slide${p.slideCount === 1 ? '' : 's'}` }),
        p.durationMin ? h('span', { text: `· duração ${fmtDuration(p.durationMin)}` }) : null,
        period ? h('span', { text: `· ${period}` }) : null)),
    h('div', { class: 'panel-actions' },
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPanelPage(p.id), title: 'Abre o painel do professor para enviar e organizar os slides' }, icon('upload'), 'Preparar slides'),
      cs === 'concluido'
        ? h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => deletePanelForever(p), title: 'Apaga a sala e todos os dados dela, sem volta' }, icon('trash'), 'Excluir sala')
        : h('button', { class: 'btn btn-sm', type: 'button', onclick: () => changePanelPassword(p) }, icon('key'), 'Trocar senha'),
      more));

  const addScreen = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => createScreen(p) }, icon('plus'), 'Adicionar tela');
  const addTv = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => createTv(p), title: 'Tela do palestrante, com timer, alertas e o slide atual' }, icon('plus'), 'Adicionar TV de retorno');
  const tvs = p.screens.filter((s) => s.kind === 'retorno');
  const screens = h('div', { class: 'screens' },
    h('div', { class: 'screens-title' }, h('h3', { text: 'Telas de projeção' }), h('div', { class: 'screens-add' }, addScreen, addTv)),
    p.screens.filter((s) => s.kind !== 'retorno').map((s) => screenRow(p, s)),
    tvs.length ? h('div', { class: 'screens-title' }, h('h3', { text: 'TV de retorno (palestrante)' })) : null,
    tvs.map((s) => tvRow(p, s)));

  return h('section', { class: `card panel-card${p.active && !p.blocked ? '' : ' is-off'}` }, head, screens);
}

function screenRow(p, s) {
  const aspect = h('select', { class: 'compact', 'aria-label': `Formato da tela ${s.name}` },
    ASPECTS.map((o) => h('option', { value: o.value, text: o.label })));
  aspect.value = s.aspect;
  aspect.addEventListener('change', () => updateScreen(s, { aspect: aspect.value }, 'Formato da tela atualizado.'));

  const fit = h('select', { class: 'compact', 'aria-label': `Encaixe da tela ${s.name}` },
    FITS.map((o) => h('option', { value: o.value, text: o.label })));
  fit.value = s.fit;
  fit.addEventListener('change', () => updateScreen(s, { fit: fit.value }, 'Encaixe atualizado.'));

  const sound = h('select', { class: 'compact', 'aria-label': `Som da tela ${s.name}` },
    h('option', { value: 'on', text: 'Com som' }), h('option', { value: 'off', text: 'Sem som' }));
  sound.value = s.sound === false ? 'off' : 'on';
  sound.addEventListener('change', () => updateScreen(s, { sound: sound.value }, sound.value === 'on' ? 'Som ligado nesta tela.' : 'Som desligado nesta tela.'));

  const copy = h('button', { class: 'btn btn-sm', type: 'button', title: 'Copiar o link desta tela' }, icon('copy'), 'Copiar link');
  copy.addEventListener('click', async () => { await copyText(screenLink(s)); toast('Link copiado. Abra-o no computador ligado ao projetor ou à TV.', 'ok'); });

  const open = h('a', {
    class: 'icon-btn', href: screenPath(s), target: '_blank', rel: 'noopener',
    title: 'Abrir a projeção neste computador', 'aria-label': 'Abrir a projeção neste computador',
  }, icon('external'));

  const more = h('button', { class: 'icon-btn', type: 'button', title: 'Mais opções', 'aria-label': 'Mais opções da tela' }, icon('more'));
  more.addEventListener('click', () => popupMenu(more, [
    { label: 'Renomear tela', icon: 'edit', onClick: () => renameScreen(s) },
    { label: 'Gerar novo link', icon: 'refresh', onClick: () => regenerateLink(s) },
    { label: 'Remover tela', icon: 'trash', onClick: () => removeScreen(p, s) },
  ]));

  return h('div', { class: 'screen-row' },
    h('div', { class: 'screen-name' }, icon('monitor'), h('span', { text: s.name, title: s.name })),
    h('label', {}, 'Formato', aspect),
    h('label', {}, 'Encaixe', fit),
    h('label', { title: 'Com dois telões na mesma sala, deixe o som só em um deles para não dar eco.' }, 'Som', sound),
    h('div', { class: 'screen-actions' }, copy, open, more));
}

/** Linha da TV de retorno: modelo da tela e anotações. Nunca toca som. */
function tvRow(p, s) {
  const layout = h('select', { class: 'compact', 'aria-label': `Modelo da TV ${s.name}` },
    LAYOUTS.map((o) => h('option', { value: o.value, text: o.label })));
  layout.value = s.layout || 'split';
  layout.addEventListener('change', () => updateScreen(s, { layout: layout.value }, 'Modelo da TV atualizado.'));

  const notes = h('select', { class: 'compact', 'aria-label': `Anotações na TV ${s.name}` },
    h('option', { value: 'off', text: 'Sem anotações' }), h('option', { value: 'on', text: 'Com anotações' }));
  notes.value = s.notes ? 'on' : 'off';
  notes.addEventListener('change', () => updateScreen(s, { notes: notes.value }, notes.value === 'on' ? 'As anotações do palestrante aparecem na TV.' : 'Anotações tiradas da TV.'));

  const copy = h('button', { class: 'btn btn-sm', type: 'button', title: 'Copiar o link desta TV' }, icon('copy'), 'Copiar link');
  copy.addEventListener('click', async () => { await copyText(screenLink(s)); toast('Link copiado. Abra-o no computador ligado à TV de retorno.', 'ok'); });
  const open = h('a', {
    class: 'icon-btn', href: screenPath(s), target: '_blank', rel: 'noopener',
    title: 'Abrir a TV de retorno neste computador', 'aria-label': 'Abrir a TV de retorno neste computador',
  }, icon('external'));
  const more = h('button', { class: 'icon-btn', type: 'button', title: 'Mais opções', 'aria-label': 'Mais opções da TV' }, icon('more'));
  more.addEventListener('click', () => popupMenu(more, [
    { label: 'Renomear', icon: 'edit', onClick: () => renameScreen(s) },
    { label: 'Gerar novo link', icon: 'refresh', onClick: () => regenerateLink(s) },
    { label: 'Remover TV de retorno', icon: 'trash', onClick: () => removeScreen(p, s) },
  ]));

  return h('div', { class: 'screen-row' },
    h('div', { class: 'screen-name' }, icon('monitor'), h('span', { text: s.name, title: s.name })),
    h('label', { title: '"Slide + timer": slide grande e timer ao lado. "Timer grande": o timer ocupa quase toda a tela.' }, 'Modelo', layout),
    h('label', { title: 'Mostra as anotações do slide atual (as mesmas do painel do professor).' }, 'Anotações', notes),
    h('span'),
    h('div', { class: 'screen-actions' }, copy, open, more));
}

async function createTv(p) {
  const ok = await formDialog({
    title: 'Nova TV de retorno',
    description: `Tela do palestrante de "${p.name}": o slide que a plateia vê, o timer da palestra, a hora, o próximo slide e as suas mensagens em destaque. Não toca som.`,
    submitLabel: 'Adicionar TV',
    fields: [
      { name: 'name', label: 'Nome', value: 'TV de retorno', hint: 'Exemplo: "TV de retorno – palco"' },
      { name: 'layout', label: 'Modelo da tela', type: 'select', options: LAYOUTS, value: 'split' },
      { name: 'notes', label: 'Anotações do palestrante', type: 'select', value: 'off', options: [{ value: 'off', label: 'Sem anotações' }, { value: 'on', label: 'Com anotações' }] },
    ],
    onSubmit: (v) => api(`/api/gestor/panels/${p.id}/screens`, { method: 'POST', body: { ...v, kind: 'retorno' } }),
  });
  if (ok) { toast('TV de retorno adicionada. Copie o link e abra no computador ligado à TV.', 'ok', 5000); reloadPanels(); }
}

// ---------- Ações dos painéis ----------

async function createPanel() {
  const ok = await formDialog({
    title: 'Novo painel',
    description: 'Cada painel é uma palestra. O professor entra com o login e a senha definidos aqui e só vê o próprio painel.',
    submitLabel: 'Criar painel',
    fields: [
      { name: 'name', label: 'Nome do painel', hint: 'Exemplo: "Palestra de abertura – Auditório"' },
      { name: 'username', label: 'Login do professor', hint: 'Letras, números, ponto, hífen ou sublinhado. Sem espaços.' },
      { name: 'password', label: 'Senha do professor', type: 'password', autocomplete: 'new-password', hint: 'Pelo menos 8 caracteres.' },
      { name: 'd1', label: 'Data do curso – dia 1', type: 'date', required: false },
      { name: 'd2', label: 'Dia 2 (se tiver)', type: 'date', required: false },
      { name: 'd3', label: 'Dia 3 (se tiver)', type: 'date', required: false },
    ],
    onSubmit: async (v) => {
      const p = await api('/api/gestor/panels', { method: 'POST', body: { name: v.name, username: v.username.trim(), password: v.password } });
      const days = [v.d1, v.d2, v.d3].filter(Boolean);
      if (days.length) await api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { courseDays: days } });
      return p;
    },
  });
  if (ok) { toast('Painel criado.', 'ok'); reloadPanels(); }
}

async function renamePanel(p) {
  const ok = await formDialog({
    title: 'Renomear painel', submitLabel: 'Salvar',
    fields: [{ name: 'name', label: 'Nome do painel', value: p.name }],
    onSubmit: (v) => api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { name: v.name } }),
  });
  if (ok) { toast('Nome atualizado.', 'ok'); reloadPanels(); }
}

async function changePanelLogin(p) {
  const ok = await formDialog({
    title: 'Alterar login do painel',
    description: 'O professor passa a entrar com o novo login. A senha continua a mesma.',
    submitLabel: 'Salvar',
    fields: [{ name: 'username', label: 'Novo login', value: p.username || '' }],
    onSubmit: (v) => api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { username: v.username.trim() } }),
  });
  if (ok) { toast('Login atualizado.', 'ok'); reloadPanels(); }
}

async function changeDuration(p) {
  const ok = await formDialog({
    title: 'Duração da palestra',
    description: 'Vale quando a sala não tem programação. O cronômetro do professor mostra o tempo restante e muda de cor quando faltam 10 e 5 minutos. Deixe em branco para mostrar só o tempo decorrido.',
    submitLabel: 'Salvar',
    fields: [{ name: 'minutes', label: 'Duração', type: 'duration', value: p.durationMin ?? '', required: false, hint: 'Exemplo: 1 h e 30 min. Até 12 horas.' }],
    onSubmit: (v) => api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { durationMin: v.minutes === '' ? null : v.minutes } }),
  });
  if (ok) { toast('Duração atualizada.', 'ok'); reloadPanels(); }
}

/** Links que o professor mostra em QR code para a plateia com um clique (ex.: avaliação, materiais). */
async function qrLinksDialog(p) {
  const links = p.qrLinks || [];
  const fields = [];
  for (let i = 0; i < 4; i++) {
    fields.push(
      { name: `label${i}`, label: `Link ${i + 1}: nome`, value: links[i] ? links[i].label : '', required: false, hint: i === 0 ? 'Exemplo: "Avaliação" ou "Materiais"' : undefined },
      { name: `url${i}`, label: `Link ${i + 1}: endereço`, type: 'url', value: links[i] ? links[i].url : '', required: false });
  }
  const ok = await formDialog({
    title: `Links do QR code – ${p.name}`,
    description: 'O professor mostra estes links em QR code na projeção com um clique, pelo botão "QR code". Deixe em branco o que não for usar.',
    submitLabel: 'Salvar',
    fields,
    onSubmit: (v) => {
      const list = [0, 1, 2, 3].map((i) => ({ label: v[`label${i}`].trim(), url: v[`url${i}`].trim() })).filter((l) => l.label || l.url);
      return api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { qrLinks: list } });
    },
  });
  if (ok) { toast('Links do QR code salvos.', 'ok'); reloadPanels(); }
}

async function changePanelPassword(p) {
  const ok = await formDialog({
    title: `Trocar senha – ${p.name}`,
    description: 'Quem estiver conectado a este painel com a senha antiga precisa entrar de novo.',
    submitLabel: 'Trocar senha',
    fields: [
      { name: 'password', label: 'Nova senha', type: 'password', autocomplete: 'new-password', hint: 'Pelo menos 8 caracteres.' },
      { name: 'confirm', label: 'Repita a nova senha', type: 'password', autocomplete: 'new-password' },
    ],
    onSubmit: (v) => {
      if (v.password !== v.confirm) throw new Error('As duas senhas não são iguais.');
      return api(`/api/gestor/panels/${p.id}/password`, { method: 'POST', body: { password: v.password } });
    },
  });
  if (ok) toast('Senha do painel trocada.', 'ok');
}

async function togglePanel(p) {
  if (p.active) {
    const yes = await confirmDialog({
      title: `Desativar "${p.name}"?`,
      description: 'O professor não consegue mais entrar e as telas de projeção deste painel param de mostrar os slides. Os slides ficam guardados, e você pode ativar o painel de novo quando quiser.',
      confirmLabel: 'Desativar', danger: true,
    });
    if (!yes) return;
  }
  try {
    await api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { active: !p.active } });
    toast(p.active ? 'Painel desativado.' : 'Painel ativado.', 'ok');
    reloadPanels();
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- Ações das telas ----------

async function createScreen(p) {
  const ok = await formDialog({
    title: 'Nova tela de projeção',
    description: `Mais uma tela para "${p.name}". Ela mostra a mesma apresentação, com formato próprio.`,
    submitLabel: 'Adicionar tela',
    fields: [
      { name: 'name', label: 'Nome da tela', hint: 'Exemplo: "Sala 2 – TV" ou "Telão lateral"' },
      { name: 'aspect', label: 'Formato', type: 'select', options: ASPECTS, value: 'auto' },
      { name: 'fit', label: 'Encaixe do slide', type: 'select', options: FITS, value: 'contain' },
    ],
    onSubmit: (v) => api(`/api/gestor/panels/${p.id}/screens`, { method: 'POST', body: v }),
  });
  if (ok) { toast('Tela adicionada.', 'ok'); reloadPanels(); }
}

async function updateScreen(s, body, message) {
  try {
    await api(`/api/gestor/screens/${s.id}`, { method: 'PATCH', body });
    toast(message, 'ok', 2200);
    reloadPanels();
  } catch (err) { toast(err.message, 'error'); reloadPanels(); }
}

async function renameScreen(s) {
  const ok = await formDialog({
    title: 'Renomear tela', submitLabel: 'Salvar',
    fields: [{ name: 'name', label: 'Nome da tela', value: s.name }],
    onSubmit: (v) => api(`/api/gestor/screens/${s.id}`, { method: 'PATCH', body: { name: v.name } }),
  });
  if (ok) { toast('Nome atualizado.', 'ok'); reloadPanels(); }
}

async function regenerateLink(s) {
  const yes = await confirmDialog({
    title: 'Gerar novo link?',
    description: `O link atual de "${s.name}" para de funcionar na hora, e quem estiver com ele aberto deixa de ver a projeção. Depois, abra o link novo no computador da sala.`,
    confirmLabel: 'Gerar novo link', danger: true,
  });
  if (!yes) return;
  try {
    const r = await api(`/api/gestor/screens/${s.id}/regenerate`, { method: 'POST' });
    await copyText(screenLink({ ...s, token: r.token }));
    toast('Novo link gerado e copiado.', 'ok');
    reloadPanels();
  } catch (err) { toast(err.message, 'error'); }
}

async function removeScreen(p, s) {
  const yes = await confirmDialog({
    title: `Remover "${s.name}"?`,
    description: 'O link desta tela para de funcionar. A apresentação e as outras telas não são afetadas.',
    confirmLabel: 'Remover tela', danger: true,
  });
  if (!yes) return;
  try {
    await api(`/api/gestor/screens/${s.id}`, { method: 'DELETE' });
    toast('Tela removida.', 'ok');
    reloadPanels();
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- Biblioteca da organização ----------

const KIND_NAMES = { pdf: 'PDF / PowerPoint', image: 'Imagem', video: 'Vídeo', link: 'Vídeo por link' };
$('btn-lib-upload').append(icon('upload'), 'Enviar arquivos');
$('btn-lib-link').append(icon('video'), 'Vídeo por link');
$('btn-lib-upload').addEventListener('click', () => $('lib-input').click());
$('lib-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const prog = $('lib-progress');
  prog.classList.remove('hidden');
  const label = files.length === 1 ? files[0].name : `${files.length} arquivos`;
  try {
    await uploadFiles('/api/gestor/library', files, (p) => {
      prog.textContent = p < 1 ? `Enviando ${label}… ${Math.round(p * 100)}%` : `Preparando ${label}… (PowerPoint pode levar alguns segundos)`;
    });
    toast('Adicionado à biblioteca.', 'ok');
    loadLibrary();
  } catch (err) { toast(err.message, 'error', 7000); } finally { prog.classList.add('hidden'); }
});
$('btn-lib-link').addEventListener('click', async () => {
  const ok = await formDialog({
    title: 'Vídeo por link na biblioteca',
    description: 'YouTube, Vimeo ou link direto para um arquivo de vídeo (.mp4).',
    submitLabel: 'Adicionar',
    fields: [
      { name: 'url', label: 'Link do vídeo', type: 'url' },
      { name: 'label', label: 'Nome', required: false, hint: 'Exemplo: "Vinheta de abertura"' },
    ],
    onSubmit: (v) => api('/api/gestor/library/link', { method: 'POST', body: { url: v.url.trim(), label: v.label } }),
  });
  if (ok) { toast('Adicionado à biblioteca.', 'ok'); loadLibrary(); }
});

function libSlide(it) {
  if (it.kind === 'link') return { id: `lib${it.id}`, type: it.linkType, url: it.url, label: it.label };
  return { id: `lib${it.id}`, type: it.kind, page: 1, fileId: it.id, fileKey: it.fileKey, label: it.label };
}

async function loadLibrary() {
  let items;
  try { items = await api('/api/gestor/library'); } catch (err) { toast(err.message, 'error'); return; }
  const grid = $('lib-grid');
  if (!items.length) {
    grid.replaceChildren(h('div', { class: 'empty', style: { gridColumn: '1 / -1' } },
      h('h2', { text: 'A biblioteca está vazia' }),
      h('p', { text: 'Envie vinhetas, vídeos institucionais, slides de abertura ou qualquer conteúdo usado em várias palestras.' })));
    return;
  }
  grid.replaceChildren(...items.map((it) => {
    const thumb = h('div', { class: 'lib-thumb' });
    const ren = h('button', { class: 'icon-btn', type: 'button', title: 'Renomear', 'aria-label': 'Renomear' }, icon('edit'));
    const del = h('button', { class: 'icon-btn danger', type: 'button', title: 'Tirar da biblioteca', 'aria-label': 'Tirar da biblioteca' }, icon('trash'));
    ren.addEventListener('click', async () => {
      const ok = await formDialog({
        title: 'Renomear', submitLabel: 'Salvar',
        fields: [{ name: 'label', label: 'Nome', value: it.label }],
        onSubmit: (v) => api(`/api/gestor/library/${it.id}`, { method: 'PATCH', body: { label: v.label } }),
      });
      if (ok) loadLibrary();
    });
    del.addEventListener('click', async () => {
      const yes = await confirmDialog({
        title: `Tirar "${it.label}" da biblioteca?`,
        description: 'Ele deixa de aparecer para os professores. Os painéis que já usam este conteúdo continuam com ele.',
        confirmLabel: 'Tirar da biblioteca', danger: true,
      });
      if (!yes) return;
      try { await api(`/api/gestor/library/${it.id}`, { method: 'DELETE' }); toast('Removido da biblioteca.', 'ok'); loadLibrary(); } catch (err) { toast(err.message, 'error'); }
    });
    const meta = [KIND_NAMES[it.kind] || it.kind];
    if (it.pages) meta.push(`${it.pages} página${it.pages === 1 ? '' : 's'}`);
    if (it.linkName) meta.push(it.linkName);
    if (it.size) meta.push(`${(it.size / 1048576).toFixed(1).replace('.', ',')} MB`);
    const card = h('section', { class: 'card lib-card' }, thumb,
      h('div', { class: 'lib-body' }, h('strong', { text: it.label }), h('span', { text: meta.join(' · ') })),
      h('div', { class: 'lib-actions' }, ren, del));
    requestAnimationFrame(() => renderThumb(thumb, libSlide(it), it.fileKey ? fileUrl(it.fileKey) : ''));
    return card;
  }));
}

// ---------- Senha do gestor ----------

async function changeMyPassword() {
  const ok = await formDialog({
    title: 'Trocar minha senha',
    description: 'Os outros computadores em que você estiver conectado como gestor serão desconectados.',
    submitLabel: 'Trocar senha',
    fields: [
      { name: 'current', label: 'Senha atual', type: 'password', autocomplete: 'current-password' },
      { name: 'password', label: 'Nova senha', type: 'password', autocomplete: 'new-password', hint: 'Pelo menos 8 caracteres.' },
      { name: 'confirm', label: 'Repita a nova senha', type: 'password', autocomplete: 'new-password' },
    ],
    onSubmit: (v) => {
      if (v.password !== v.confirm) throw new Error('As duas senhas novas não são iguais.');
      return api('/api/gestor/me/password', { method: 'POST', body: { current: v.current, password: v.password } });
    },
  });
  if (ok) toast('Sua senha foi trocada.', 'ok');
}

load().then(showTab);
