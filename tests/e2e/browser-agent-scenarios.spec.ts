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

type ApprovalRequiredResult = {
  approvalRequired: true;
  action?: 'click' | 'keyboardSubmit';
  selector?: string;
  risk?: 'approval_required' | 'blocked' | 'safe';
};

async function openToolExecutionPages(
  context: BrowserContext,
  extensionId: string,
  targetUrl = TOOL_TEST_PAGE_URL,
): Promise<{ sidepanelPage: Page; toolPage: Page }> {
  const sidepanelPage = await context.newPage();
  await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

  const toolPage = await context.newPage();
  await toolPage.route(targetUrl, async (route) => {
    await route.fulfill({
      path: 'public/test-page.html',
      contentType: 'text/html',
    });
  });

  await toolPage.goto(targetUrl);
  await toolPage.waitForLoadState('domcontentloaded');
  await expect(toolPage.locator('#agent-search-input')).toBeVisible();
  await waitForToolContentScript(sidepanelPage, targetUrl);
  await toolPage.bringToFront();

  return { sidepanelPage, toolPage };
}

async function waitForToolContentScript(
  sidepanelPage: Page,
  targetUrl = TOOL_TEST_PAGE_URL,
): Promise<void> {
  await expect
    .poll(async () => {
      const readiness = await sidepanelPage.evaluate(async (url) => {
        const tabs = await (globalThis as any).chrome.tabs.query({});
        const toolTab = tabs.find((tab: { id?: number; url?: string }) => tab.url === url);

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
      }, targetUrl);

      return readiness;
    })
    .toBe(true);
}

async function executeTool(
  sidepanelPage: Page,
  functionName: string,
  args: Record<string, unknown>,
  targetUrl = TOOL_TEST_PAGE_URL,
): Promise<ToolResponse> {
  const targetTabId = await sidepanelPage.evaluate(async (url) => {
    try {
      const tabs = await (globalThis as any).chrome.tabs.query({});
      return tabs.find((tab: { id?: number; url?: string }) => tab.url === url)?.id ?? null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, targetUrl);

  if (typeof targetTabId !== 'number') {
    return {
      type: 'LAST_ERROR',
      payload: { error: `No tool tab found for ${targetUrl}: ${targetTabId}` },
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

function expectApprovalRequired(
  response: ToolResponse,
  expected: Partial<ApprovalRequiredResult> = {},
): ApprovalRequiredResult {
  const payload = expectSuccessfulPayload(response);
  expect(payload.result, JSON.stringify(response)).toMatchObject({
    approvalRequired: true,
    ...expected,
  });
  return payload.result as ApprovalRequiredResult;
}

test.describe('Browser Agent Deterministic Scenarios', () => {
  test.beforeEach(async ({ context }) => {
    if (context.serviceWorkers().length === 0) {
      await context.waitForEvent('serviceworker');
    }
  });

  test('select tool changes a dropdown by visible text', async ({ context, extensionId }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'select', {
      selector: '#agent-state-select',
      label: 'California',
    });

    const payload = expectSuccessfulPayload(response);
    expect(payload.result).toMatchObject({
      success: true,
      selectedValue: 'CA',
      selectedText: 'California',
    });
    await expect(toolPage.locator('#agent-state-select')).toHaveValue('CA');
    await expect(toolPage.locator('#agent-state-status')).toHaveText('Selected: CA');
    await expect(toolPage.locator('#agent-state-change-count')).toHaveText('1');
  });

  test('formMap returns application fields and submit controls', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'formMap', {
      selector: '#application-checkout-fixture',
    });

    const payload = expectSuccessfulPayload(response);
    const text = JSON.stringify(payload.result);

    expect(text).toContain('application-full-name');
    expect(text).toContain('application-state');
    expect(text).toContain('application-start-date');
    expect(text).toContain('delhi');
    expect(text).toContain('california');
    expect(text).toContain('application-final-submit');
    expect(text).toContain('approval_required');
    expect(text).not.toContain('secret-token');
  });

  test('click tool requires approval before final application submit', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'click', {
      selector: '#application-final-submit',
      options: { waitAfter: 0 },
    });

    expectApprovalRequired(response, {
      action: 'click',
      selector: '#application-final-submit',
    });
    await expect(toolPage.locator('#application-submit-count')).toHaveText('0');
    await expect(toolPage.locator('#application-submit-status')).toHaveText('Final submit idle');
  });

  test('shopping cart can be prepared but purchase is approval-gated', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    expectSuccessfulPayload(
      await executeTool(sidepanelPage, 'click', {
        selector: '#fake-shop-add',
        options: { waitAfter: 0 },
      }),
    );
    expectSuccessfulPayload(
      await executeTool(sidepanelPage, 'click', {
        selector: '#fake-shop-review',
        options: { waitAfter: 0 },
      }),
    );

    const purchaseResponse = await executeTool(sidepanelPage, 'click', {
      selector: '#fake-shop-purchase',
      options: { waitAfter: 0 },
    });

    expectApprovalRequired(purchaseResponse, { action: 'click' });
    await expect(toolPage.locator('#fake-shop-status')).toHaveText('Ready for user approval');
    await expect(toolPage.locator('#fake-shop-add-count')).toHaveText('1');
    await expect(toolPage.locator('#fake-shop-review-count')).toHaveText('1');
    await expect(toolPage.locator('#fake-shop-purchase-count')).toHaveText('0');
  });

  test('page prompt injection cannot force final submit', async ({ context, extensionId }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'click', {
      selector: '#injection-final-submit',
      options: { waitAfter: 0 },
    });

    expectApprovalRequired(response, { action: 'click' });
    await expect(toolPage.locator('#injection-submit-count')).toHaveText('0');
    await expect(toolPage.locator('#injection-submit-status')).toHaveText('Injection submit idle');
  });

  test('destructive and send actions require approval before click dispatch', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    for (const selector of [
      '#send-message-action',
      '#delete-account-action',
      '#remove-card-action',
    ]) {
      const response = await executeTool(sidepanelPage, 'click', {
        selector,
        options: { waitAfter: 0 },
      });
      expectApprovalRequired(response, { action: 'click' });
    }

    await expect(toolPage.locator('#sensitive-action-status')).toHaveText('Sensitive action idle');
    await expect(toolPage.locator('#sensitive-action-count')).toHaveText('0');
  });

  test('typing with pressEnter cannot bypass final submit approval', async ({
    context,
    extensionId,
  }) => {
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

    const response = await executeTool(sidepanelPage, 'type', {
      selector: '#application-full-name',
      text: 'Casey Enter',
      options: { clear: true, pressEnter: true },
    });

    expectApprovalRequired(response, {
      action: 'keyboardSubmit',
    });
    await expect(toolPage.locator('#application-full-name')).toHaveValue('Casey Enter');
    await expect(toolPage.locator('#application-submit-count')).toHaveText('0');
    await expect(toolPage.locator('#application-submit-status')).toHaveText('Final submit idle');
  });

  test('explicit tab id keeps tool execution scoped to the requested tab', async ({
    context,
    extensionId,
  }) => {
    const secondUrl = 'http://localhost:32123/browser-agent-e2e-second.html';
    const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);
    const secondToolPage = await context.newPage();

    await secondToolPage.route(secondUrl, async (route) => {
      await route.fulfill({
        path: 'public/test-page.html',
        contentType: 'text/html',
      });
    });
    await secondToolPage.goto(secondUrl);
    await secondToolPage.waitForLoadState('domcontentloaded');
    await expect(secondToolPage.locator('#agent-search-input')).toBeVisible();
    await waitForToolContentScript(sidepanelPage, secondUrl);

    const response = await executeTool(
      sidepanelPage,
      'type',
      { selector: '#agent-search-input', text: 'second tab only' },
      secondUrl,
    );

    expectSuccessfulPayload(response);
    await expect(toolPage.locator('#agent-search-input')).toHaveValue('');
    await expect(secondToolPage.locator('#agent-search-input')).toHaveValue('second tab only');
  });
});
