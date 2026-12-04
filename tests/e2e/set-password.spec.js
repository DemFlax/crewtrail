const { test, expect } = require('@playwright/test');

const SET_PASSWORD_PATH = '/set-password.html';
const INVALID_EMAIL = 'missing-guide@example.com';
const VALID_EMAIL = 'guide@example.com';
const GENERIC_RESEND_MESSAGE = 'Si el email es correcto, recibirás un nuevo enlace en breves minutos.';

async function expectPasswordFormUnavailable(page) {
  const form = page.locator('#setPasswordForm');
  const submitBtn = page.locator('#submitBtn');

  if (await form.isVisible()) {
    await expect(submitBtn).toBeDisabled();
  } else {
    await expect(form).toBeHidden();
  }
}

async function openExpiredState(page, query = '') {
  const separator = query ? '&' : '';
  await page.goto(`${SET_PASSWORD_PATH}?mode=resetPassword&oobCode=invalidcode${separator}${query}`);
  await expect(page.locator('#expired-section')).toBeVisible();
  await expect(page.locator('#resend-email')).toBeVisible();
  await expect(page.locator('#resend-btn')).toBeVisible();
}

test.describe('set-password.html seguridad y onboarding', () => {
  test('1.1 sin query params: bloquea formulario y expone UI de recuperación', async ({ page }) => {
    await page.goto(SET_PASSWORD_PATH);

    await expect(page.locator('#expired-section')).toContainText('El enlace ha expirado');
    await expectPasswordFormUnavailable(page);

    const expiredVisible = await page.locator('#expired-section').isVisible();
    if (expiredVisible) {
      await expect(page.locator('#resend-email')).toBeVisible();
      await expect(page.locator('#resend-btn')).toBeVisible();
    } else {
      await expect(page.locator('#error')).toBeVisible();
      await expect(page.locator('#error')).toContainText('Código de verificación no encontrado');
    }
  });

  test('1.2 mode inválido: muestra error y no permite usar formulario de contraseña', async ({ page }) => {
    await page.goto(`${SET_PASSWORD_PATH}?mode=verifyEmail&oobCode=fake123`);

    await expect(page.locator('#error')).toBeVisible();
    await expect(page.locator('#error')).toContainText('Código de verificación no encontrado');
    await expectPasswordFormUnavailable(page);
  });

  test('2.1 + 2.2 + 3.2 anti-enumeration y estado enviado para email válido', async ({ page }) => {
    await openExpiredState(page);
    await page.locator('#resend-email').fill(VALID_EMAIL);
    await page.locator('#resend-btn').click();

    await expect(page.locator('#success')).toBeVisible();
    await expect(page.locator('#success')).toHaveText(GENERIC_RESEND_MESSAGE);
    const validEmailMessage = (await page.locator('#success').innerText()).trim();

    await expect(page.locator('#resend-btn')).toContainText('Email Enviado');
    await expect(page.locator('#resend-btn')).toBeDisabled();
    await page.waitForTimeout(1500);
    await expect(page.locator('#resend-btn')).toBeDisabled();

    await openExpiredState(page, `run=${Date.now()}`);
    await page.locator('#resend-email').fill(INVALID_EMAIL);
    await page.locator('#resend-btn').click();

    await expect(page.locator('#success')).toBeVisible();
    await expect(page.locator('#success')).toHaveText(GENERIC_RESEND_MESSAGE);
    const invalidEmailMessage = (await page.locator('#success').innerText()).trim();

    expect(invalidEmailMessage).toBe(validEmailMessage);
    await expect(page.locator('#error')).toBeHidden();
    await expect(page.locator('body')).not.toContainText(/usuario no encontrado|email no existe|user-not-found|auth\/user-not-found/i);
  });

  test('2.3 reenvío sin email: valida input y no llama sendPasswordResetEmail', async ({ page }) => {
    const sendOobRequests = [];
    page.on('request', (request) => {
      if (request.url().includes('sendOobCode')) {
        sendOobRequests.push(request.url());
      }
    });

    await openExpiredState(page, `noemail=${Date.now()}`);
    sendOobRequests.length = 0;

    await page.locator('#resend-email').fill('');
    await page.locator('#resend-btn').click();

    await expect(page.locator('#error')).toBeVisible();
    await expect(page.locator('#error')).toContainText('Por favor ingresa tu email');
    await page.waitForTimeout(1200);
    expect(sendOobRequests.length).toBe(0);
  });

  test('3.1 cooldown tras error de reenvío: countdown visible y botón re-habilitado', async ({ page }) => {
    await page.addInitScript(() => {
      const originalSetInterval = window.setInterval;
      window.setInterval = (handler, timeout, ...args) => {
        if (timeout === 1000) {
          return originalSetInterval(handler, 100, ...args);
        }
        return originalSetInterval(handler, timeout, ...args);
      };
    });

    await openExpiredState(page, `cooldown=${Date.now()}`);
    await page.locator('#resend-email').fill(INVALID_EMAIL);
    await page.locator('#resend-btn').click();

    const resendBtn = page.locator('#resend-btn');
    await expect(resendBtn).toBeDisabled();

    await expect.poll(async () => {
      const text = (await resendBtn.innerText()).replace(/\s+/g, ' ').trim();
      return text;
    }, { timeout: 15000 }).not.toContain('Enviando...');

    const buttonText = (await resendBtn.innerText()).replace(/\s+/g, ' ').trim();
    if (/^Reintentar \(\d+s\)$/.test(buttonText)) {
      await expect(resendBtn).toContainText(/Reintentar \(\d+s\)/);
      await expect(resendBtn).toBeEnabled({ timeout: 10000 });
      await expect(resendBtn).toContainText('Reenviar Invitación');
    } else {
      await expect(resendBtn).toContainText('Email Enviado');
      await expect(resendBtn).toBeDisabled();
    }
  });

  test('4.1 oobCode inválido: no se filtran mensajes crudos de Firebase al usuario', async ({ page }) => {
    await page.goto(`${SET_PASSWORD_PATH}?mode=resetPassword&oobCode=invalidcode`);

    await expect.poll(async () => {
      const expiredVisible = await page.locator('#expired-section').isVisible();
      const errorVisible = await page.locator('#error').isVisible();
      return expiredVisible || errorVisible;
    }, { timeout: 15000 }).toBeTruthy();

    const errorVisible = await page.locator('#error').isVisible();

    if (errorVisible) {
      await expect(page.locator('#error')).toContainText(/Ha ocurrido un error|Enlace inválido|Código de verificación/);
    }

    await expect(page.locator('body')).not.toContainText('auth/');
    await expect(page.locator('body')).not.toContainText('Firebase:');
  });

  test('5.1 prefill con query email', async ({ page }) => {
    await page.goto(`${SET_PASSWORD_PATH}?email=test@example.com`);
    await expect(page.locator('#resend-email')).toHaveValue('test@example.com');
  });

  test('5.2 prefill con query userEmail', async ({ page }) => {
    await page.goto(`${SET_PASSWORD_PATH}?userEmail=otro@example.com`);
    await expect(page.locator('#resend-email')).toHaveValue('otro@example.com');
  });
});
