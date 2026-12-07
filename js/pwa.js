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
})();
