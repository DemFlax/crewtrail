const { loadRealModule } = require('./helpers/load-real-module');

describe('last guide availability dialog', () => {
  let confirmAfternoonBlock;
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.body.innerHTML = '<button id="origin">Bloquear tarde</button>';
    document.getElementById('origin').focus();
    confirmAfternoonBlock = loadRealModule('public/js/guide-availability-warning.js').confirmAfternoonBlock;
  });

  test('interested keeps availability and restores focus', async () => {
    const response = confirmAfternoonBlock('2026-10-10');
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('we have you in mind to guide it');
    expect(dialog.querySelector('h2').textContent).toBe('We have a possible tour for you');
    expect(dialog.textContent).toContain('10/10/2026');
    expect(dialog.textContent).not.toContain('Pablo');
    expect(document.activeElement).toBe(dialog.querySelector('[data-keep]'));
    dialog.querySelector('[data-keep]').click();
    expect(await response).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement.id).toBe('origin');
  });

  test('requires a second click and lets the guide go back before confirming', async () => {
    const response = confirmAfternoonBlock('2026-10-10');
    const keep = document.querySelector('[data-keep]');
    const block = document.querySelector('[data-block]');
    block.click();
    expect(document.querySelector('[role="dialog"]').textContent).toContain('Are you sure you want to block this afternoon?');
    expect(block.textContent).toBe('Confirm block');
    keep.click();
    expect(keep.textContent).toBe('I’m interested');
    block.click();
    block.click();
    expect(await response).toBe(true);
  });

  test.each(['Escape', 'outside'])('cancels safely through %s', async action => {
    const response = confirmAfternoonBlock('2026-10-10');
    document.querySelector('[data-block]').click();
    if (action === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else document.getElementById('afternoon-availability-warning').click();
    expect(await response).toBe(false);
  });

  test('traps keyboard focus and supports the English interface', async () => {
    const response = confirmAfternoonBlock('2026-10-10', 'en');
    expect(document.querySelector('h2').textContent).toBe('We have a possible tour for you');
    expect(document.querySelector('[role="dialog"]').textContent).toContain('I’m interested');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(document.querySelector('[data-block]'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(document.querySelector('[data-keep]'));
    document.querySelector('[data-keep]').click();
    await response;
  });

  test.each([['false', false], ['true', true]])('inherits the saved theme %s without changing it', async (savedTheme, isDark) => {
    localStorage.setItem('darkMode', savedTheme);
    const { toggleTheme } = loadRealModule('public/js/theme-toggle.js');
    const response = confirmAfternoonBlock('2026-10-10');
    const dialog = document.querySelector('[role="dialog"]');
    expect(document.documentElement.classList.contains('dark')).toBe(isDark);
    expect(dialog.classList.contains('dark:bg-gray-800')).toBe(true);
    expect(dialog.classList.contains('dark:text-gray-100')).toBe(true);
    expect(localStorage.getItem('darkMode')).toBe(savedTheme);
    toggleTheme();
    expect(document.documentElement.classList.contains('dark')).toBe(!isDark);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    dialog.querySelector('[data-keep]').click();
    await response;
  });
});
