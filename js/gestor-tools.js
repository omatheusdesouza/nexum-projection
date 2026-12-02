// Ferramentas do gestor: mensagem ao palestrante, lixeira, período de acesso, histórico e PDF final.
import { api, h, icon, toast, formDialog, confirmDialog, openModal } from './ui.js';
import { renderThumb } from './slides.js';
import { exportPanelPdf } from './backend.js';

import { fileUrl } from './backend.js';
const srcFor = (s) => fileUrl(s.fileKey);
const fmtDateTime = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtShort = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// ---------- Mensagem para o palestrante ----------

const PRESETS = [
  'Faltam 10 minutos',
  'Faltam 5 minutos',
  'Seu tempo acabou, por favor encerre',
  'Vamos para o intervalo',
  'Por favor, repita a pergunta no microfone',
  'Fale mais perto do microfone',
];

/** panels: [{id, name, active}] ; preselected: ids já marcados (vazio = escolher) */
export function messageDialog(panels, preselected = []) {
  return new Promise((resolve) => {
    const error = h('div', { class: 'form-error hidden', role: 'alert' });
    const text = h('textarea', { maxlength: '300', placeholder: 'Escreva a mensagem ou escolha uma pronta acima.' });
    const chips = h('div', { class: 'chips' }, PRESETS.map((p) => h('button', {
      class: 'chip', type: 'button', text: p, onclick: () => { text.value = p; text.focus(); },
    })));
    const single = preselected.length === 1;
    const boxes = panels.map((p) => {
      const cb = h('input', { type: 'checkbox', value: String(p.id) });
      cb.checked = preselected.includes(p.id) || (!preselected.length && p.active);
      return { p, cb };
    });
    const targets = single ? null : h('div', { class: 'field' }, h('span', { text: 'Enviar para' }),
      h('div', { class: 'targets' }, boxes.map(({ p, cb }) => h('label', {}, cb, p.name, p.active ? null : h('span', { class: 'muted small', text: ' (desativado)' })))));
    const target = single ? panels.find((p) => p.id === preselected[0]) : null;

    const m = openModal({
      title: single ? `Mensagem para "${target ? target.name : 'o painel'}"` : 'Mensagem para os palestrantes',
      description: 'Aparece em destaque no painel do professor e na TV de retorno (onde fica até você tirar). A plateia não vê. Você fica sabendo quando alguém confirmar a leitura no painel.',
      content: [error, chips, h('label', { class: 'field' }, h('span', { text: 'Mensagem' }), text), targets],
      closeLabel: 'Cancelar',
    });
    const send = h('button', { class: 'btn btn-primary', type: 'button' }, icon('check'), 'Enviar mensagem');
    m.el.querySelector('.modal-foot').append(send);
    m.onClose = () => resolve(false);
    send.addEventListener('click', async () => {
      const ids = single ? preselected : boxes.filter((b) => b.cb.checked).map((b) => Number(b.cb.value));
      error.classList.add('hidden');
      send.disabled = true;
      try {
        if (!text.value.trim()) throw new Error('Escreva a mensagem ou escolha uma pronta.');
        if (!ids.length) throw new Error('Marque pelo menos um painel.');
        const r = await api('/api/gestor/messages', { method: 'POST', body: { text: text.value, panelIds: ids } });
        toast(r.sent === 1 ? 'Mensagem enviada.' : `Mensagem enviada para ${r.sent} painéis.`, 'ok');
        m.onClose = null;
        m.close();
        resolve(true);
      } catch (err) {
        error.textContent = err.message;
        error.classList.remove('hidden');
        send.disabled = false;
      }
    });
    text.focus();
  });
}

// ---------- Lixeira ----------

export async function openTrash(panel, onChange) {
  const list = h('div');
  const emptyBtn = h('button', { class: 'btn btn-danger', type: 'button' }, icon('trash'), 'Esvaziar lixeira');
  const m = openModal({
    title: `Lixeira – ${panel.name}`,
    description: 'Slides que o professor tirou da apresentação. Restaurar devolve o slide ao lugar de onde saiu.',
    content: list, wide: true, footer: [emptyBtn],
  });

  async function load() {
    let items;
    try { items = await api(`/api/gestor/panels/${panel.id}/trash`); } catch (err) { toast(err.message, 'error'); return; }
    emptyBtn.disabled = !items.length;
    if (!items.length) { list.replaceChildren(h('p', { class: 'muted', text: 'A lixeira está vazia.' })); return; }
    list.replaceChildren(...items.map((s) => {
      const thumb = h('div', { class: 'trash-thumb' });
      const restore = h('button', { class: 'btn btn-sm', type: 'button' }, icon('restart'), 'Restaurar');
      const purge = h('button', { class: 'btn btn-sm btn-danger', type: 'button' }, icon('trash'), 'Excluir de vez');
      restore.addEventListener('click', async () => {
        try { await api(`/api/gestor/slides/${s.id}/restore`, { method: 'POST' }); toast('Slide restaurado.', 'ok'); load(); onChange(); } catch (err) { toast(err.message, 'error'); }
      });
      purge.addEventListener('click', async () => {
        const yes = await confirmDialog({ title: 'Excluir de vez?', description: `"${s.description}" será apagado permanentemente. Não dá para desfazer.`, confirmLabel: 'Excluir de vez', danger: true });
        if (!yes) return;
        try { await api(`/api/gestor/slides/${s.id}`, { method: 'DELETE' }); toast('Slide excluído.', 'ok'); load(); onChange(); } catch (err) { toast(err.message, 'error'); }
      });
      const row = h('div', { class: 'trash-row' }, thumb,
        h('div', { class: 'trash-desc' }, h('strong', { text: s.description }), h('span', { text: `Na lixeira desde ${fmtShort(s.deletedAt)}` })),
        h('div', { class: 'trash-actions' }, restore, purge));
      requestAnimationFrame(() => renderThumb(thumb, s, srcFor(s)));
      return row;
    }));
  }

  emptyBtn.addEventListener('click', async () => {
    const yes = await confirmDialog({ title: 'Esvaziar a lixeira?', description: `Todos os slides da lixeira de "${panel.name}" serão apagados permanentemente. Não dá para desfazer.`, confirmLabel: 'Esvaziar lixeira', danger: true });
    if (!yes) return;
    try {
      const r = await api(`/api/gestor/panels/${panel.id}/trash`, { method: 'DELETE' });
      toast(r.skipped ? `${r.removed} excluídos. ${r.skipped} não puderam ser excluídos porque ainda estão no projetor.` : 'Lixeira esvaziada.', r.skipped ? 'info' : 'ok', 6000);
      load(); onChange();
    } catch (err) { toast(err.message, 'error'); }
  });
  load();
}

// ---------- Período de acesso ----------

const toLocalInput = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export async function periodDialog(panel) {
  return formDialog({
    title: `Período de acesso – ${panel.name}`,
    description: 'Fora desse período o professor não consegue entrar e as telas mostram "fora do horário". Deixe em branco para não limitar. Você continua podendo preparar os slides a qualquer hora.',
    submitLabel: 'Salvar',
    fields: [
      { name: 'from', label: 'Liberado a partir de', type: 'datetime-local', value: toLocalInput(panel.validFrom), required: false },
      { name: 'until', label: 'Liberado até', type: 'datetime-local', value: toLocalInput(panel.validUntil), required: false },
    ],
    onSubmit: (v) => api(`/api/gestor/panels/${panel.id}`, {
      method: 'PATCH',
      body: { validFrom: v.from ? new Date(v.from).getTime() : null, validUntil: v.until ? new Date(v.until).getTime() : null },
    }),
  });
}

export function periodText(p) {
  if (!p.validFrom && !p.validUntil) return null;
  if (p.validFrom && p.validUntil) return `liberado de ${fmtShort(p.validFrom)} até ${fmtShort(p.validUntil)}`;
  if (p.validFrom) return `liberado a partir de ${fmtShort(p.validFrom)}`;
  return `liberado até ${fmtShort(p.validUntil)}`;
}

// ---------- Apresentação final ----------

export async function downloadPdf(panel) {
  toast('Montando o PDF da apresentação…', 'info', 2500);
  try {
    // O PDF é montado aqui no navegador, a partir dos arquivos guardados no Supabase.
    await exportPanelPdf(panel.id);
  } catch (err) { toast(err.message || 'Não foi possível gerar o PDF.', 'error'); }
}

// ---------- Histórico ----------

export function createHistory({ filter, body, more }) {
  let lastId = null;
  let loading = false;

  function setPanels(panels, keep = true) {
    const current = keep ? filter.value : 'todos';
    filter.replaceChildren(
      h('option', { value: 'todos', text: 'Todos os registros' }),
      h('option', { value: 'geral', text: 'Gerais (gestor e sistema)' }),
      ...panels.map((p) => h('option', { value: String(p.id), text: `Painel: ${p.name}` })));
    filter.value = [...filter.options].some((o) => o.value === current) ? current : 'todos';
  }

  async function load(reset) {
    if (loading) return;
    loading = true;
    if (reset) { lastId = null; body.replaceChildren(); }
    try {
      const q = new URLSearchParams({ panel: filter.value || 'todos', limit: '100' });
      if (lastId) q.set('before', String(lastId));
      const r = await api(`/api/gestor/logs?${q}`);
      if (reset && !r.items.length) body.replaceChildren(h('tr', {}, h('td', { colspan: '4', class: 'history-empty', text: 'Nada registrado ainda.' })));
      for (const l of r.items) {
        body.append(h('tr', {},
          h('td', { text: fmtDateTime(l.at) }),
          h('td', { text: l.panelName || (l.panelId ? '(painel removido)' : '—') }),
          h('td', { text: l.actor }),
          h('td', {}, l.action, l.detail ? h('span', { class: 'detail', text: l.detail }) : null)));
        lastId = l.id;
      }
      more.classList.toggle('hidden', !r.more);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      loading = false;
    }
  }

  filter.addEventListener('change', () => load(true));
  more.addEventListener('click', () => load(false));
  return { setPanels, reload: () => load(true), showPanel: (id) => { filter.value = String(id); load(true); } };
}
