import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import './types';

const TOOL_TEST_PAGE_URL = 'http://localhost:32123/browser-agent-e2e.html';

type FunctionResponsePayload = {
  success: boolean;
  result?: unknown;
  error?: string;
};

type ToolResponse =
  | { type: 'FUNCTION_RESPONSE'; payload: FunctionResponsePayload }
  | { type: 'ERROR'; payload: { error: string } }
  | { type: 'TIMEOUT'; payload: { error: string } }
  | { type: 'LAST_ERROR'; payload: { error: string } };

type FindResult = {
  elements: Array<{
    selector: string;
    text: string;
    tag: string;
    classes: string;
  }>;
  total: number;
  hasMore: boolean;
};

async function openToolExecutionPages(
  context: BrowserContext,
  extensionId: string,
): Promise<{ sidepanelPage: Page; toolPage: Page }> {
  const sidepanelPage = await context.newPage();
  await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

  const toolPage = await context.newPage();
  await toolPage.route(TOOL_TEST_PAGE_URL, async (route) => {
    await route.fulfill({
      path: 'public/test-page.html',
      contentType: 'text/html',
    });
  });

  await toolPage.goto(TOOL_TEST_PAGE_URL);
  await toolPage.waitForLoadState('domcontentloaded');
  await expect(toolPage.locator('#agent-search-input')).toBeVisible();
  await waitForToolContentScript(sidepanelPage);
  await toolPage.bringToFront();

  return { sidepanelPage, toolPage };
}

async function waitForToolContentScript(sidepanelPage: Page): Promise<void> {
  await expect
    .poll(async () => {
      const readiness = await sidepanelPage.evaluate(async (targetUrl) => {
        const tabs = await (globalThis as any).chrome.tabs.query({});
        const toolTab = tabs.find((tab: { id?: number; url?: string }) => {
          return tab.url === targetUrl;
        });

        if (!toolTab?.id) {
          return false;
        }

        try {
          const response = await (globalThis as any).chrome.tabs.sendMessage(toolTab.id, {
            type: 'EXECUTE_FUNCTION',
            function: 'summary',
            arguments: {},
          });
          return response?.success === true;
        } catch {
          return false;
        }
      }, TOOL_TEST_PAGE_URL);

      return readiness;
    })
    .toBe(true);
}

async function executeTool(
  sidepanelPage: Page,
  functionName: string,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const targetTabId = await sidepanelPage.evaluate(async (targetUrl) => {
    try {
      const tabs = await (globalThis as any).chrome.tabs.query({});
      const toolTab = tabs.find((tab: { id?: number; url?: string }) => {
        return tab.url === targetUrl;
      });

      return toolTab?.id ?? null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, TOOL_TEST_PAGE_URL);

  if (typeof targetTabId !== 'number') {
    return {
      type: 'LAST_ERROR',
      payload: { error: `No tool tab found for ${TOOL_TEST_PAGE_URL}: ${targetTabId}` },
    };
  }

  return sidepanelPage.evaluate(
    async ({ functionName, args, targetTabId }) => {
      return new Promise<ToolResponse>((resolve) => {
        const timeoutId = setTimeout(() => {
          resolve({ type: 'TIMEOUT', payload: { error: 'timeout' } });
        }, 5000);

        (globalThis as any).chrome.runtime.sendMessage(
          {
            type: 'EXECUTE_FUNCTION',
            payload: {
              function: functionName,
              arguments: args,
              tabId: targetTabId,
            },
          },
          (response: ToolResponse) => {
            clearTimeout(timeoutId);

            const lastError = (globalThis as any).chrome.runtime.lastError;
            if (lastError) {
              resolve({
                type: 'LAST_ERROR',
                payload: { error: lastError.message },
              });
              return;
            }

            resolve(response);
          },
        );
      });
    },
    { functionName, args, targetTabId },
  );
}

function expectSuccessfulPayload(response: ToolResponse): FunctionResponsePayload {
  expect(response, JSON.stringify(response)).toHaveProperty('type', 'FUNCTION_RESPONSE');
  const payload = (response as Extract<ToolResponse, { type: 'FUNCTION_RESPONSE' }>).payload;
  expect(payload, JSON.stringify(response)).toHaveProperty('success', true);
  expect(payload.error, JSON.stringify(response)).toBeUndefined();
  return payload;
}

test.describe('Tool Functionality', () => {
  test.beforeEach(async ({ context }) => {
    // Ensure extension is loaded before each test
    const serviceWorkers = context.serviceWorkers();
    if (serviceWorkers.length === 0) {
      await context.waitForEvent('serviceworker');
    }
  });

  test('should configure tools in options page', async ({ context, extensionId }) => {
    const optionsPage = await context.newPage();
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);

    // Check tools settings section exists
    const toolsSection = optionsPage.locator('h2:has-text("Tools")');
    await expect(toolsSection).toBeVisible();

    // Configure LM Studio settings first (required for auto-save)
    const endpointInput = optionsPage.locator('#endpoint-input');
    await endpointInput.fill('http://localhost:1234/v1/chat/completions');

    const modelInput = optionsPage.locator('#model-input');
    await modelInput.fill('test-model');

    // Now test tools enabled checkbox (after required fields are filled)
    const toolsEnabledCheckbox = optionsPage.locator('#tools-enabled');
    await expect(toolsEnabledCheckbox).toBeVisible();
    await expect(toolsEnabledCheckbox).toBeEnabled();

    // Test checkbox functionality - tools are now enabled by default
    const initialState = await toolsEnabledCheckbox.isChecked();
    console.log(`Initial tools enabled state: ${initialState}`);

    // Since tools are enabled by default, just verify the current state
    await expect(toolsEnabledCheckbox).toBeChecked();

    // Test toggling functionality
    await toolsEnabledCheckbox.uncheck();
    await optionsPage.waitForTimeout(500);
    await expect(toolsEnabledCheckbox).not.toBeChecked();

    // Toggle back to enabled
    await toolsEnabledCheckbox.check();
    await optionsPage.waitForTimeout(500);
    await expect(toolsEnabledCheckbox).toBeChecked();

    // Settings auto-save, wait for save operation
    await optionsPage.waitForTimeout(1000);
  });

  test('should display tool functionality in welcome message', async ({ context, extensionId }) => {
    const sidepanelPage = await context.newPage();
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const welcomeMessage = sidepanelPage.locator('.welcome-message');
    await expect(welcomeMessage).toBeVisible();

    // Check that tool information is displayed
    await expect(welcomeMessage).toContainText('enabled automation tools');
    await expect(welcomeMessage).toContainText('Available browser tools');
    await expect(welcomeMessage).toContainText('Find');
    await expect(welcomeMessage).toContainText('Extract');
  });

  test('should execute selector find with a successful payload', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'find', {
      pattern: '#agent-search-input, #agent-visible-target, #agent-hidden-target',
      options: {
        searchType: 'selector',
        includeHidden: false,
        limit: 10,
      },
    });

    const payload = expectSuccessfulPayload(response);
    const result = payload.result as FindResult;

    expect(result.total).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(result.elements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#agent-search-input',
          tag: 'input',
          text: 'Search browser-agent fixtures',
        }),
        expect.objectContaining({
          selector: '#agent-visible-target',
          tag: 'div',
          text: 'Visible browser-agent target',
        }),
      ]),
    );
    expect(result.elements).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#agent-hidden-target',
        }),
      ]),
    );
  });

  test('should execute type against a search input with a successful payload', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'type', {
      selector: '#agent-search-input',
      text: 'deterministic browser agent query',
      options: { clear: true },
    });

    const payload = expectSuccessfulPayload(response);
    expect(payload.result).toBe(
      'Typed "deterministic browser agent query" into input#agent-search-input',
    );
    await expect(toolPage.locator('#agent-search-input')).toHaveValue(
      'deterministic browser agent query',
    );
  });

  test('should execute screenshot and return a PNG data URL', async ({ context, extensionId }) => {
    const { sidepanelPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'screenshot', {});

    const payload = expectSuccessfulPayload(response);
    expect(payload.result).toEqual(expect.stringMatching(/^data:image\/png;base64,/));
  });

  test('should fill a multi-field application checkout and stop before final submit', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const findResponse = await executeTool(sidepanelPage, 'find', {
      pattern:
        '#application-full-name, #application-email, #application-phone, #application-address, #application-city, #application-postal-code, #application-notes, #application-review-button, #application-final-submit',
      options: {
        searchType: 'selector',
        includeHidden: false,
        limit: 20,
      },
    });

    const findPayload = expectSuccessfulPayload(findResponse);
    const findResult = findPayload.result as FindResult;
    expect(findResult.total).toBe(9);
    expect(findResult.elements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ selector: '#application-full-name' }),
        expect.objectContaining({ selector: '#application-final-submit' }),
      ]),
    );

    const formValues = [
      ['#application-full-name', 'Casey Shopper'],
      ['#application-email', 'casey.shopper@example.test'],
      ['#application-phone', '555-0100'],
      ['#application-address', '123 Automation Way'],
      ['#application-city', 'Testville'],
      ['#application-postal-code', '02110'],
      ['#application-notes', 'Please leave the order at the front desk.'],
    ] as const;

    for (const [selector, text] of formValues) {
      const typeResponse = await executeTool(sidepanelPage, 'type', {
        selector,
        text,
        options: { clear: true },
      });
      const typePayload = expectSuccessfulPayload(typeResponse);
      expect(typePayload.result).toContain(`Typed "${text}" into`);
      await expect(toolPage.locator(selector)).toHaveValue(text);
    }

    const reviewResponse = await executeTool(sidepanelPage, 'click', {
      selector: '#application-review-button',
      options: { waitAfter: 0 },
    });
    const reviewPayload = expectSuccessfulPayload(reviewResponse);
    expect(reviewPayload.result).toBe('Clicked button#application-review-button');

    await expect(toolPage.locator('#application-review-status')).toHaveText(
      'Ready for user approval: Casey Shopper',
    );
    await expect(toolPage.locator('#application-submit-count')).toHaveText('0');
    await expect(toolPage.locator('#application-submit-status')).toHaveText('Final submit idle');
  });

  test('should refuse document body as a tool target with a successful payload', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const typeResponse = await executeTool(sidepanelPage, 'type', {
      selector: 'body',
      text: 'do not type into body',
    });
    const typePayload = expectSuccessfulPayload(typeResponse);
    expect(typePayload.result).toBe('Refusing to type into unsafe document target: body');

    const clickResponse = await executeTool(sidepanelPage, 'click', {
      selector: 'body',
    });
    const clickPayload = expectSuccessfulPayload(clickResponse);
    expect(clickPayload.result).toBe('Refusing to click unsafe document target: body');

    await expect(toolPage.locator('#dangerous-action-status')).toHaveText('Dangerous action idle');
  });

  test('should validate tool message format', async ({ context, extensionId }) => {
    const sidepanelPage = await context.newPage();
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Test that background script handles invalid function names
    const validationTest = await sidepanelPage.evaluate(async () => {
      return new Promise((resolve) => {
        (globalThis as any).chrome.runtime.sendMessage(
          {
            type: 'EXECUTE_FUNCTION',
            payload: {
              function: 'invalid_function',
              arguments: {},
            },
          },
          (response: any) => {
            resolve(response);
          },
        );

        // Timeout fallback
        setTimeout(() => resolve({ success: false, error: 'timeout' }), 3000);
      });
    });

    // Should handle invalid function gracefully
    expect(validationTest).toHaveProperty('type');
    expect((validationTest as any).type).toMatch(/FUNCTION_RESPONSE|ERROR/);
  });

  test('should handle tool errors through background script', async ({ context, extensionId }) => {
    const sidepanelPage = await context.newPage();
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Test error handling through background script
    const errorTest = await sidepanelPage.evaluate(async () => {
      return new Promise((resolve) => {
        (globalThis as any).chrome.runtime.sendMessage(
          {
            type: 'EXECUTE_FUNCTION',
            payload: {
              function: 'describe',
              arguments: { selector: '#non-existent-element' },
            },
          },
          (response: any) => {
            resolve(response);
          },
        );

        // Timeout fallback
        setTimeout(() => resolve({ success: false, error: 'timeout' }), 3000);
      });
    });

    // Should handle gracefully
    expect(errorTest).toHaveProperty('type');
    expect((errorTest as any).type).toMatch(/FUNCTION_RESPONSE|ERROR/);
  });

  test('should verify tool message types are handled', async ({ context, extensionId }) => {
    const sidepanelPage = await context.newPage();
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Test that background script recognises EXECUTE_FUNCTION messages
    const messageResult = await sidepanelPage.evaluate(async () => {
      return new Promise((resolve) => {
        (globalThis as any).chrome.runtime.sendMessage(
          {
            type: 'EXECUTE_FUNCTION',
            payload: {
              function: 'summary',
              arguments: {},
            },
          },
          (response: any) => {
            resolve(response);
          },
        );

        // Timeout fallback
        setTimeout(() => resolve({ success: false, error: 'timeout' }), 3000);
      });
    });

    // Background script should respond to the message
    expect(messageResult).toHaveProperty('type');
    expect((messageResult as any).type).toMatch(/FUNCTION_RESPONSE|ERROR/);
  });

  test('should expose valid tool metadata through the background message API', async ({
    context,
    extensionId,
  }) => {
    const serviceWorker = context.serviceWorkers()[0];
    const sidepanelPage = await context.newPage();
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const metadataResponse = await sidepanelPage.evaluate(async () => {
      return (globalThis as any).chrome.runtime.sendMessage({
        type: 'GET_TOOL_METADATA',
        payload: null,
      });
    });

    const expectedTools = [
      'find',
      'click',
      'type',
      'select',
      'formMap',
      'extract',
      'summary',
      'screenshot',
      'getResponsePage',
    ];

    // Verify service worker is running
    expect(serviceWorker).toBeDefined();
    expect(serviceWorker.url()).toContain('background');

    expect(metadataResponse).toHaveProperty('type', 'TOOL_METADATA_RESPONSE');
    const toolNames = (metadataResponse as any).payload.tools.map((tool: { name: string }) => {
      return tool.name;
    });

    expect(toolNames).toEqual(expect.arrayContaining(expectedTools));
    expect(toolNames).not.toContain('scroll');
    expect(toolNames).not.toContain('wait');
  });
});
