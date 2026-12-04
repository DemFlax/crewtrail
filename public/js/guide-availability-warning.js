const texts = {
  es: {
    title: 'Tenemos un posible tour para ti',
    message: 'Hay un posible tour para este turno y hemos pensado en asignártelo. No bloquees el turno si te interesa.',
    keep: 'Me interesa', block: 'Bloquear igualmente', confirm: '¿Confirmas que quieres bloquear esta tarde?',
    back: 'Volver', confirmBlock: 'Confirmar bloqueo', afternoon: 'Tarde'
  },
  en: {
    title: 'We have a possible tour for you',
    message: 'There may be a tour for this shift, and we have you in mind to guide it. Keep your availability open if you are interested.',
    keep: 'I’m interested', block: 'Block anyway', confirm: 'Are you sure you want to block this afternoon?',
    back: 'Go back', confirmBlock: 'Confirm block', afternoon: 'Afternoon'
  }
};

export function confirmAfternoonBlock(fecha, language = 'en') {
  const copy = texts[language === 'es' ? 'es' : 'en'];
  const previousFocus = document.activeElement;
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.id = 'afternoon-availability-warning';
    overlay.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4';
    overlay.innerHTML = `
      <section role="dialog" aria-modal="true" aria-labelledby="availability-warning-title" aria-describedby="availability-warning-message"
        class="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 p-6 shadow-xl text-gray-900 dark:text-gray-100">
        <p data-date class="text-sm text-gray-500 dark:text-gray-400 mb-2"></p>
        <h2 id="availability-warning-title" class="text-lg font-semibold mb-3"></h2>
        <p id="availability-warning-message" class="text-base leading-relaxed mb-6"></p>
        <button type="button" data-keep class="w-full rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-3 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"></button>
        <div class="mt-5 text-center">
          <button type="button" data-block class="rounded px-3 py-2 text-sm text-gray-600 dark:text-gray-300 underline underline-offset-4 hover:text-gray-900 dark:hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500"></button>
        </div>
      </section>`;
    const keep = overlay.querySelector('[data-keep]');
    const block = overlay.querySelector('[data-block]');
    let confirming = false;
    let finished = false;
    function finish(value) {
      if (finished) return;
      finished = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      previousFocus?.focus();
      resolve(value);
    }
    function render() {
      overlay.querySelector('[data-date]').textContent = `${fecha.split('-').reverse().join('/')} · ${copy.afternoon}`;
      overlay.querySelector('h2').textContent = copy.title;
      overlay.querySelector('#availability-warning-message').textContent = confirming ? copy.confirm : copy.message;
      keep.textContent = confirming ? copy.back : copy.keep;
      block.textContent = confirming ? copy.confirmBlock : copy.block;
      keep.focus();
    }
    function onKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      if (event.key === 'Tab') {
        event.preventDefault();
        (document.activeElement === keep ? block : keep).focus();
      }
    }
    keep.addEventListener('click', () => {
      if (confirming) { confirming = false; render(); }
      else finish(false);
    });
    block.addEventListener('click', () => {
      if (confirming) finish(true);
      else { confirming = true; render(); }
    });
    overlay.addEventListener('click', event => { if (event.target === overlay) finish(false); });
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    render();
  });
}
