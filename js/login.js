import { api, h, icon } from './ui.js';
import { configured } from './backend.js';

// A marca (logo NEXUM PROJECTION) fica no alto da página de entrada.
document.getElementById('brand')?.append(
  h('span', { class: 'brand-mark' }, icon('logo')),
  h('span', {}, 'NEXUM PROJECTION', h('small', { text: 'Projetando experiências, conectando conhecimento.' })),
);

function showError(el, message) {
  el.textContent = message;
  el.classList.toggle('hidden', !message);
}

function bindForm(form, errorEl, handler) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    const values = Object.fromEntries(new FormData(form));
    btn.disabled = true;
    showError(errorEl, '');
    try {
      const r = await handler(values);
      location.href = r.redirect;
    } catch (err) {
      showError(errorEl, err.message);
      btn.disabled = false;
    }
  });
}

async function start() {
  if (!configured) {
    const box = document.getElementById('setup-blocked');
    box.replaceChildren(h('h1', { text: 'Site ainda não ligado ao Supabase' }),
      h('p', { class: 'lead', text: 'Preencha o endereço e a chave pública do seu projeto Supabase no arquivo js/config.js e publique de novo.' }));
    box.classList.remove('hidden');
    return;
  }
  const me = await api('/api/me', { redirectOn401: false }).catch(() => null);
  if (me && me.account) { location.href = me.redirect; return; }

  const status = await api('/api/setup-status', { redirectOn401: false }).catch(() => ({ needsSetup: false }));
  if (status.needsSetup) {
    if (!status.canSetupHere) {
      document.getElementById('setup-blocked').classList.remove('hidden');
      return;
    }
    const form = document.getElementById('setup-form');
    form.classList.remove('hidden');
    form.username.focus();
    bindForm(form, document.getElementById('setup-error'), (v) => {
      if (v.password !== v.confirm) throw new Error('As duas senhas não são iguais.');
      return api('/api/setup', { method: 'POST', body: { username: v.username.trim(), password: v.password }, redirectOn401: false });
    });
    return;
  }

  const form = document.getElementById('login-form');
  form.classList.remove('hidden');
  form.username.focus();
  bindForm(form, document.getElementById('login-error'), (v) => {
    if (!v.username.trim() || !v.password) throw new Error('Preencha o login e a senha.');
    return api('/api/login', { method: 'POST', body: { username: v.username.trim(), password: v.password }, redirectOn401: false });
  });
}

start();
