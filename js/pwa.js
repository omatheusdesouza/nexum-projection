// Modo app: registra o service worker e liga o botão "Instalar app" (quando existir na página).
(() => {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }
  const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferred = null;

  function buttons() { return [...document.querySelectorAll('[data-install-app]')]; }
  function show(on) { buttons().forEach((b) => b.classList.toggle('hidden', !on)); }

  function iosHelp() {
    alert('Para instalar no iPhone/iPad:\n\n1. Abra este site no Safari.\n2. Toque em Compartilhar (o quadrado com a seta para cima).\n3. Toque em "Adicionar à Tela de Início".');
  }

  document.addEventListener('DOMContentLoaded', () => {
    buttons().forEach((b) => b.addEventListener('click', async () => {
      if (deferred) {
        deferred.prompt();
        await deferred.userChoice.catch(() => {});
        deferred = null;
        show(false);
      } else if (ios) iosHelp();
    }));
    show(!standalone && ios);
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    if (!standalone) show(true);
  });
  window.addEventListener('appinstalled', () => { deferred = null; show(false); });

  // ---------- Atualizar o app ----------
  // Busca a versão nova do site, apaga a cópia guardada e recarrega.
  async function updateApp(btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Atualizando…'; }
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) {
        await reg.update().catch(() => {});
        if (reg.waiting) reg.waiting.postMessage('ativar');
      }
      if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    } catch (err) { /* recarrega mesmo assim */ }
    location.reload();
  }

  // Aviso quando sair uma versão nova (não aparece nas telas de projeção e TV, para não atrapalhar a plateia).
  function offerUpdate() {
    if (document.getElementById('nx-update') || /projecao|retorno/.test(location.pathname)) return;
    const bar = document.createElement('div');
    bar.id = 'nx-update';
    bar.className = 'nx-update';
    bar.innerHTML = '<span>Nova versão do NEXUM disponível.</span>';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'btn btn-primary btn-sm';
    go.textContent = 'Atualizar agora';
    go.addEventListener('click', () => updateApp(go));
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'btn btn-ghost btn-sm';
    later.textContent = 'Depois';
    later.addEventListener('click', () => bar.remove());
    bar.append(go, later);
    document.body.append(bar);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-update-app]').forEach((b) => b.addEventListener('click', () => updateApp(b)));
  });

  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) offerUpdate(); });
    // Confere se há versão nova ao abrir e a cada 30 minutos.
    window.addEventListener('load', () => {
      const check = () => navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
      setTimeout(check, 5000);
      setInterval(check, 30 * 60 * 1000);
    });
  }
})();
