const TRADES_PATH = '/guide-trades.html';

function getGuideTradesLabel() {
  return localStorage.getItem('lang') === 'es' ? 'Intercambios' : 'Trades';
}

function getGuideTradesHref() {
  const impersonateId = new URLSearchParams(window.location.search).get('impersonate');
  return impersonateId
    ? `${TRADES_PATH}?impersonate=${encodeURIComponent(impersonateId)}`
    : TRADES_PATH;
}

function isTradesPage() {
  return window.location.pathname === TRADES_PATH;
}

function setLinkText(link, label) {
  const spanElement = link.querySelector('[data-guide-trades-label]');
  if (spanElement) {
    spanElement.textContent = label;
    return;
  }

  const textNode = Array.from(link.childNodes)
    .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0);

  if (textNode) {
    textNode.textContent = ` ${label}`;
  }
}

function applyTradesLinkState(link, isMobile) {
  link.href = getGuideTradesHref();
  setLinkText(link, getGuideTradesLabel());

  if (isTradesPage()) {
    link.className = isMobile
      ? 'flex items-center gap-3 px-4 py-3 bg-white/20 rounded-lg text-white font-medium'
      : 'flex items-center gap-2 px-4 py-2 bg-sky-500 rounded-lg font-medium shadow-sm transition-all border border-sky-400';
  } else {
    link.className = isMobile
      ? 'flex items-center gap-3 px-4 py-3 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-all'
      : 'flex items-center gap-2 px-4 py-2 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-all font-medium';
  }
}

function createTradesLink(isMobile) {
  const link = document.createElement('a');
  link.dataset.guideTradesLink = isMobile ? 'mobile' : 'desktop';
  link.innerHTML = `
    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
        d="M8 7h11m0 0l-3-3m3 3l-3 3M16 17H5m0 0l3-3m-3 3l3 3"></path>
    </svg>
    <span data-guide-trades-label>${getGuideTradesLabel()}</span>
  `;
  applyTradesLinkState(link, isMobile);
  return link;
}

function syncTradesLinks() {
  let desktopLink = document.querySelector('[data-guide-trades-link="desktop"]');
  let mobileLink = document.querySelector('[data-guide-trades-link="mobile"]');

  if (!desktopLink) {
    const desktopInvoicesLink = document.querySelector('nav a[href="/my-invoices.html"]');
    if (desktopInvoicesLink?.parentElement) {
      desktopLink = createTradesLink(false);
      desktopInvoicesLink.insertAdjacentElement('afterend', desktopLink);
    }
  }

  if (!mobileLink) {
    const mobileInvoicesLink = document.querySelector('#mobile-menu a[href="/my-invoices.html"]');
    if (mobileInvoicesLink?.parentElement) {
      mobileLink = createTradesLink(true);
      mobileInvoicesLink.insertAdjacentElement('afterend', mobileLink);
    }
  }

  if (desktopLink) applyTradesLinkState(desktopLink, false);
  if (mobileLink) applyTradesLinkState(mobileLink, true);
}

function bindTradesLanguageSync() {
  const langToggle = document.getElementById('lang-toggle');
  if (!langToggle || langToggle.dataset.guideTradesBound === 'true') {
    return;
  }

  langToggle.dataset.guideTradesBound = 'true';
  langToggle.addEventListener('click', () => {
    window.setTimeout(syncTradesLinks, 0);
  });

  window.addEventListener('languagechange', syncTradesLinks);
}

export function initGuideMenu() {
  const menuToggle = document.getElementById('menu-toggle');
  const closeMenu = document.getElementById('close-menu');
  const mobileMenu = document.getElementById('mobile-menu');

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener('click', () => {
      mobileMenu.classList.remove('hidden');
    });
  }

  if (closeMenu && mobileMenu) {
    closeMenu.addEventListener('click', () => {
      mobileMenu.classList.add('hidden');
    });
  }

  if (mobileMenu) {
    mobileMenu.addEventListener('click', (e) => {
      if (e.target.id === 'mobile-menu') {
        mobileMenu.classList.add('hidden');
      }
    });
  }

  const logoutBtnMobile = document.getElementById('mobile-logout-btn');
  if (logoutBtnMobile) {
    logoutBtnMobile.addEventListener('click', (e) => {
      e.preventDefault();
      const mainLogout = document.getElementById('logout-btn');
      if (mainLogout) {
        mainLogout.click();
      }
    });
  }

  syncTradesLinks();
  bindTradesLanguageSync();
}
