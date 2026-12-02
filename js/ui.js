// Funções compartilhadas pelas telas: chamadas ao banco (Supabase), criação de elementos, avisos e diálogos.
import { handle, upload } from './rest.js';
import { goLogin } from './backend.js';

// Cabeçalhos extras em todos os pedidos (ex.: o gestor indicando qual painel está preparando).
const extraHeaders = {};
export function setApiHeaders(headers) { Object.assign(extraHeaders, headers); }

export async function api(path, { method = 'GET', body, redirectOn401 = true } = {}) {
  try {
    return await handle(method, path, body, extraHeaders);
  } catch (err) {
    if (err && err.code === 'NX401' && redirectOn401) {
      goLogin();
      throw new Error('Sua sessão terminou.');
    }
    throw new Error((err && err.message) || 'Ocorreu um erro. Tente novamente.');
  }
}

/** Envia arquivos mostrando o progresso (0 a 1). */
export async function uploadFiles(path, files, onProgress) {
  try {
    return await upload(path, files, onProgress, extraHeaders);
  } catch (err) {
    if (err && err.code === 'NX401') { goLogin(); throw new Error('Sua sessão terminou.'); }
    throw new Error((err && err.message) || 'Não foi possível enviar os arquivos.');
  }
}

/** Cria um elemento. Textos sempre entram como texto puro (nunca como HTML). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Ícones fixos (desenhados aqui, nunca vindos de dados do usuário).
const ICONS = {
  // Símbolo NEXUM: o "N" com o facho de luz do projetor.
  logo: '<path d="M4 19.5V4.5l11 15V4.5" stroke-width="2.6"/><path d="m17.5 9.6 4 2.4-4 2.4z" fill="currentColor" stroke="none"/>',
  prev: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.8-4M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l5-5-5-5M15 12H4"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  more: '<circle cx="12" cy="5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="19" r="1.4" fill="currentColor"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  pause: '<rect x="6.5" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.7" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none"/>',
  back10: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/><text x="12" y="15.3" font-size="7.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="Segoe UI, Arial" font-weight="700">10</text>',
  fwd10: '<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4"/><text x="12" y="15.3" font-size="7.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="Segoe UI, Arial" font-weight="700">10</text>',
  restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  insert: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><path d="M12 14v6M9 17h6"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/><path d="M12 8v4l2.5 1.5"/>',
};

export function icon(name, cls = 'icon') {
  const wrap = document.createElement('span');
  wrap.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return wrap.firstChild;
}

export function toast(message, type = 'info', ms = 3800) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const t = h('div', { class: `toast ${type}`, text: message });
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

/** Duração em minutos para leitura: "45 min", "2h", "1h30". */
export function fmtDuration(min) {
  min = Math.round(Number(min) || 0);
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  if (!hh) return `${mm} min`;
  return mm ? `${hh}h${String(mm).padStart(2, '0')}` : `${hh}h`;
}

/**
 * Campos de duração em horas e minutos. value: minutos (ou vazio).
 * Retorna { el, get } — get() devolve o total em minutos, ou '' se os dois campos estiverem vazios.
 */
export function durationInput(value, { label = 'Duração', onChange } = {}) {
  const total = value === '' || value == null ? null : Math.round(Number(value) || 0);
  const hours = h('input', { type: 'number', min: '0', max: '12', step: '1', inputmode: 'numeric', class: 'dur-h', 'aria-label': `${label}: horas` });
  const mins = h('input', { type: 'number', min: '0', max: '59', step: '5', inputmode: 'numeric', class: 'dur-m', 'aria-label': `${label}: minutos` });
  if (total != null) { hours.value = String(Math.floor(total / 60)); mins.value = String(total % 60); }
  const get = () => {
    const a = hours.value.trim();
    const b = mins.value.trim();
    if (a === '' && b === '') return '';
    return (Number(a) || 0) * 60 + (Number(b) || 0);
  };
  const changed = () => { if (onChange) onChange(get()); };
  hours.addEventListener('input', changed);
  mins.addEventListener('input', changed);
  const el = h('div', { class: 'dur-input' }, hours, h('span', { text: 'h' }), mins, h('span', { text: 'min' }));
  return { el, get };
}

/**
 * Abre um formulário em janela.
 * fields: [{ name, label, type, value, hint, options:[{value,label}], autocomplete, required }]
 * type 'duration' mostra horas e minutos e devolve o total em minutos (ou '').
 * onSubmit(values) pode lançar erro para mostrar a mensagem no próprio formulário.
 */
export function formDialog({ title, description, fields = [], submitLabel = 'Salvar', danger = false, onSubmit }) {
  return new Promise((resolve) => {
    const error = h('div', { class: 'form-error hidden', role: 'alert' });
    const inputs = {};
    const body = h('div', { class: 'modal-body' }, error);
    for (const f of fields) {
      let input;
      if (f.type === 'duration') {
        const d = durationInput(f.value, { label: f.label });
        inputs[f.name] = { get value() { return d.get(); } };
        body.append(h('div', { class: 'field' }, h('span', { text: f.label }), d.el, f.hint ? h('small', { class: 'hint', text: f.hint }) : null));
        continue;
      }
      if (f.type === 'select') {
        input = h('select', { name: f.name }, (f.options || []).map((o) => h('option', { value: o.value, text: o.label })));
        if (f.value != null) input.value = f.value;
      } else if (f.type === 'textarea') {
        input = h('textarea', { name: f.name });
        input.value = f.value ?? '';
      } else {
        input = h('input', {
          name: f.name, type: f.type || 'text', autocomplete: f.autocomplete || 'off',
          required: f.required !== false, spellcheck: 'false',
        });
        input.value = f.value ?? '';
      }
      inputs[f.name] = input;
      body.append(h('label', { class: 'field' }, h('span', { text: f.label }), input, f.hint ? h('small', { class: 'hint', text: f.hint }) : null));
    }
    const cancel = h('button', { type: 'button', class: 'btn', text: 'Cancelar' });
    const submit = h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger-solid' : 'btn-primary'}`, text: submitLabel });
    const form = h('form', { method: 'dialog', novalidate: true },
      h('div', { class: 'modal-head' }, h('h2', { text: title }), description ? h('p', { text: description }) : null),
      body,
      h('div', { class: 'modal-foot' }, cancel, submit));
    const dlg = h('dialog', { class: 'modal' }, form);
    document.body.append(dlg);

    let done = false;
    const close = (value) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(value); };
    cancel.addEventListener('click', () => close(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      for (const [k, el] of Object.entries(inputs)) values[k] = el.value;
      submit.disabled = true;
      error.classList.add('hidden');
      try {
        const result = onSubmit ? await onSubmit(values) : values;
        close(result ?? values);
      } catch (err) {
        error.textContent = err.message;
        error.classList.remove('hidden');
        submit.disabled = false;
      }
    });
    dlg.showModal();
    const first = form.querySelector('input, select, textarea');
    if (first) first.focus();
  });
}

/** Janela simples com conteúdo livre. Retorna { el, body, close }. */
export function openModal({ title, description, content, wide = false, closeLabel = 'Fechar', footer = [] }) {
  const body = h('div', { class: 'modal-body modal-scroll' }, content);
  const closeBtn = h('button', { type: 'button', class: 'btn', text: closeLabel });
  const dlg = h('dialog', { class: `modal${wide ? ' modal-wide' : ''}` },
    h('div', { class: 'modal-head' }, h('h2', { text: title }), description ? h('p', { text: description }) : null),
    body,
    h('div', { class: 'modal-foot' }, ...footer, h('span', { style: { flex: '1' } }), closeBtn));
  document.body.append(dlg);
  let onClose = null;
  const close = () => { if (!dlg.isConnected) return; dlg.close(); dlg.remove(); if (onClose) onClose(); };
  closeBtn.addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  return { el: dlg, body, close, set onClose(fn) { onClose = fn; } };
}

export function confirmDialog({ title, description, confirmLabel = 'Confirmar', danger = false }) {
  return formDialog({ title, description, fields: [], submitLabel: confirmLabel, danger, onSubmit: () => true })
    .then((v) => v === true);
}

/** Mostra um menu suspenso abaixo do botão. items: [{ label, meta, icon, onClick }] */
export function popupMenu(anchor, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = h('div', { class: 'menu', role: 'menu' },
    items.map((it) => h('button', {
      type: 'button', role: 'menuitem',
      onclick: () => { close(); it.onClick(); },
    }, it.icon ? icon(it.icon) : null, h('span', { text: it.label }), it.meta ? h('span', { class: 'menu-meta', text: it.meta }) : null)));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8);
  menu.style.left = `${Math.max(8, left) + window.scrollX}px`;
  // Sem espaço embaixo (comum no celular): abre para cima.
  const below = r.bottom + 6 + menu.offsetHeight <= window.innerHeight - 8;
  const top = below || r.top - 6 - menu.offsetHeight < 8 ? r.bottom + 6 : r.top - 6 - menu.offsetHeight;
  menu.style.top = `${top + window.scrollY}px`;
  const close = () => {
    menu.remove();
    document.removeEventListener('pointerdown', away);
    document.removeEventListener('keydown', onKey, true);
  };
  const away = (e) => { if (!menu.contains(e.target) && e.target !== anchor) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); } };
  setTimeout(() => document.addEventListener('pointerdown', away), 0);
  document.addEventListener('keydown', onKey, true);
  menu.querySelector('button')?.focus();
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

export async function logout() {
  try { await api('/api/logout', { method: 'POST', redirectOn401: false }); } finally { location.href = 'index.html'; }
}
