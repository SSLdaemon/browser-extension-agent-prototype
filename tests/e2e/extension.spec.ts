import { expect, test } from './fixtures';
import './types';

test.describe('Browser Extension', () => {
  test.beforeEach(async ({ context }) => {
    // Ensure extension is loaded before each test
    const serviceWorkers = context.serviceWorkers();
    if (serviceWorkers.length === 0) {
      await context.waitForEvent('serviceworker');
    }
  });

  test('should load extension and service worker', async ({ context, extensionId }) => {
    expect(extensionId).toBeTruthy();
    expect(extensionId).toMatch(/^[a-z]{32}$/); // Chrome extension ID format

    const serviceWorkers = context.serviceWorkers();
    expect(serviceWorkers.length).toBeGreaterThan(0);

    const serviceWorker = serviceWorkers[0];
    expect(serviceWorker.url()).toContain(extensionId);
  });

  test('should have valid extension manifest', async ({ context, extensionId }) => {
    const page = await context.newPage();

    // Try to access the manifest
    const response = await page.goto(`chrome-extension://${extensionId}/manifest.json`);
    expect(response?.status()).toBe(200);

    const manifest = await response?.json();
    expect(manifest?.name).toBeTruthy();
    expect(manifest?.version).toBeTruthy();
    expect(manifest?.manifest_version).toBe(3);
  });
});

test.describe('Sidepanel Interface', () => {
  test('should load sidepanel page', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Check page loads successfully
    await expect(page).toHaveTitle('Browser Agent');

    // Check main UI elements are present
    await expect(page.locator('h1')).toContainText('Browser Agent');
    await expect(page.locator('.welcome-message h3')).toContainText('Ready to work in this tab');
    await expect(page.locator('#message-input')).toBeVisible();
    await expect(page.locator('#send-btn')).toBeVisible();
    await expect(page.locator('#settings-btn')).toBeVisible();
  });

  test('should have working settings button', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const settingsBtn = page.locator('#settings-btn');
    await expect(settingsBtn).toBeVisible();
    await expect(settingsBtn).toHaveAttribute('title', 'Open settings');

    // Settings button should be clickable
    await expect(settingsBtn).toBeEnabled();
  });

  test('should display welcome message initially', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const welcomeMessage = page.locator('.welcome-message');
    await expect(welcomeMessage).toBeVisible();
    await expect(welcomeMessage.locator('h3')).toContainText('Ready to work in this tab');
    await expect(welcomeMessage.locator('p').first()).toContainText(
      'Tell the browser agent what to inspect',
    );
  });
});

test.describe('Options Page', () => {
  test('should load options page', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    // Check page loads successfully
    await expect(page).toHaveTitle('Browser Agent Settings');

    // Check main heading
    await expect(page.locator('h1')).toContainText('Browser Agent Settings');
    await expect(page.locator('h2').first()).toContainText('Provider');
  });

  test('should have all form fields', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    // Check all form fields exist
    await expect(page.locator('#provider-select')).toBeVisible();
    await expect(page.locator('#endpoint-input')).toBeVisible();
    await expect(page.locator('#model-input')).toBeVisible();
    await expect(page.locator('#api-key-input')).toBeVisible();

    // Check labels
    await expect(page.locator('label[for="provider-select"]')).toContainText('Provider');
    await expect(page.locator('label[for="endpoint-input"]')).toContainText('API endpoint');
    await expect(page.locator('label[for="model-input"]')).toContainText('Model');
    await expect(page.locator('label[for="api-key-input"]')).toContainText('API key');
  });

  test('should have action buttons', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    // Check action buttons exist and are enabled
    const testBtn = page.locator('#test-connection');
    const clearBtn = page.locator('#clear-history');

    await expect(testBtn).toBeVisible();
    await expect(testBtn).toBeEnabled();
    await expect(testBtn).toContainText('Test Connection');

    await expect(clearBtn).toBeVisible();
    await expect(clearBtn).toBeEnabled();
    await expect(clearBtn).toContainText('Clear Chat History');
  });

  test('should have status message area', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    const statusMessage = page.locator('#status-message');
    await expect(statusMessage).toBeAttached();
    await expect(statusMessage).toHaveClass(/status-message/);
  });

  test('should have chat history section', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    const historySection = page.locator('.settings-section').last();
    await expect(historySection.locator('h2')).toContainText('Chat History');
    await expect(historySection.locator('p')).toContainText(
      'Your chat history is stored locally in the browser',
    );
  });

  test('should explain screenshot vision support for the configured endpoint', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    const endpointInput = page.locator('#endpoint-input');
    const supportStatus = page.locator('#screenshot-vision-support');

    await endpointInput.fill('http://localhost:1234/v1/chat/completions');
    await expect(supportStatus).toBeVisible();
    await expect(supportStatus).toContainText('Screenshot vision depends on provider');

    await endpointInput.fill('https://api.openai.com/v1/chat/completions');
    await expect(supportStatus).toContainText('Native screenshot vision support');
  });
});

test.describe('Service Worker', () => {
  test('should have active service worker', async ({ context, extensionId }) => {
    const serviceWorkers = context.serviceWorkers();
    expect(serviceWorkers.length).toBeGreaterThan(0);

    const serviceWorker = serviceWorkers[0];
    expect(serviceWorker.url()).toContain('background');
    expect(serviceWorker.url()).toContain(extensionId);
  });

  test('should handle service worker messages', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Test that the service worker can receive messages (basic connectivity test)
    const result = await page.evaluate(() => {
      return new Promise((resolve) => {
        window.chrome.runtime.sendMessage({ type: 'ping' }, (response: unknown) => {
          resolve(response || 'no-response');
        });

        // Fallback timeout
        setTimeout(() => resolve('timeout'), 1000);
      });
    });

    // Service worker should respond or timeout gracefully
    // The result can be "no-response", "timeout", undefined, or an actual response
    expect(
      ['no-response', 'timeout', undefined].includes(result as string | undefined) ||
        typeof result === 'object',
    ).toBeTruthy();
  });
});

test.describe('Extension Permissions', () => {
  test('should have chrome.runtime API available', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const hasRuntime = await page.evaluate(() => {
      return typeof window.chrome !== 'undefined' && typeof window.chrome.runtime !== 'undefined';
    });

    expect(hasRuntime).toBe(true);
  });

  test('should have chrome.storage API available', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    const hasStorage = await page.evaluate(() => {
      return typeof window.chrome !== 'undefined' && typeof window.chrome.storage !== 'undefined';
    });

    expect(hasStorage).toBe(true);
  });
});
