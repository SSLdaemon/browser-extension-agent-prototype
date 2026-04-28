import { beforeEach, describe, expect, it, vi } from 'vitest';
import browser from 'webextension-polyfill';
import { getToolsForSettings } from '~/utils/ai-tools';

describe('Screenshot Tool Toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should include screenshot tool when enabled', () => {
    const settings = { toolsEnabled: true, screenshotToolEnabled: true };
    const tools = getToolsForSettings(settings);

    expect('screenshot' in tools).toBe(true);
    expect('find' in tools).toBe(true);
    expect('click' in tools).toBe(true);
    expect('select' in tools).toBe(true);
    expect('formMap' in tools).toBe(true);
  });

  it('should exclude screenshot tool when disabled', () => {
    const settings = { toolsEnabled: true, screenshotToolEnabled: false };
    const tools = getToolsForSettings(settings);

    expect('screenshot' in tools).toBe(false);
    expect('find' in tools).toBe(true);
    expect('click' in tools).toBe(true);
    expect('select' in tools).toBe(true);
    expect('formMap' in tools).toBe(true);
  });

  it('should return empty tools when toolsEnabled is false', () => {
    const settings = { toolsEnabled: false, screenshotToolEnabled: true };
    const tools = getToolsForSettings(settings);

    expect(Object.keys(tools)).toHaveLength(0);
  });

  it('should always include pagination tool when tools are enabled', () => {
    const settings1 = { toolsEnabled: true, screenshotToolEnabled: true };
    const settings2 = { toolsEnabled: true, screenshotToolEnabled: false };

    const tools1 = getToolsForSettings(settings1);
    const tools2 = getToolsForSettings(settings2);

    expect('getResponsePage' in tools1).toBe(true);
    expect('getResponsePage' in tools2).toBe(true);
  });

  it('should bind content-script tools to the requested tab id', async () => {
    const tools = getToolsForSettings({ toolsEnabled: true, screenshotToolEnabled: false }, 42);

    vi.mocked(browser.tabs.sendMessage).mockResolvedValue({
      success: true,
      result: 'Typed "hello target tab" into input#agent-search-input',
    });

    await tools.type.execute({
      selector: '#agent-search-input',
      text: 'hello target tab',
      options: { clear: true },
    });

    expect(browser.tabs.query).not.toHaveBeenCalled();
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(42, {
      type: 'EXECUTE_FUNCTION',
      function: 'type',
      arguments: {
        selector: '#agent-search-input',
        text: 'hello target tab',
        options: {
          clear: true,
          delay: 100,
          pressEnter: false,
        },
      },
    });
  });

  it('should bind select and formMap tools to the requested tab id', async () => {
    const tools = getToolsForSettings({ toolsEnabled: true, screenshotToolEnabled: false }, 42);

    vi.mocked(browser.tabs.sendMessage).mockResolvedValueOnce({
      success: true,
      result: {
        success: true,
        selector: '#agent-state-select',
        selectedValue: 'CA',
        selectedText: 'California',
      },
    });

    await tools.select.execute({
      selector: '#agent-state-select',
      label: 'California',
      options: { match: 'exact' },
    });

    vi.mocked(browser.tabs.sendMessage).mockResolvedValueOnce({
      success: true,
      result: {
        pageTitle: 'Extension Test Page',
        url: 'http://localhost',
        forms: [],
        unownedFields: [],
        redactedHiddenFieldCount: 0,
      },
    });

    await tools.formMap.execute({ selector: '#application-checkout-fixture' });

    expect(browser.tabs.query).not.toHaveBeenCalled();
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(42, {
      type: 'EXECUTE_FUNCTION',
      function: 'select',
      arguments: {
        selector: '#agent-state-select',
        label: 'California',
        options: {
          index: undefined,
          match: 'exact',
        },
      },
    });
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(42, {
      type: 'EXECUTE_FUNCTION',
      function: 'formMap',
      arguments: {
        selector: '#application-checkout-fixture',
      },
    });
  });

  it('should expose captured screenshots as model-visible image content', async () => {
    const tools = getToolsForSettings({ toolsEnabled: true, screenshotToolEnabled: true }, 42);
    const screenshotOutput = {
      type: 'screenshot',
      success: true,
      dataUrl: 'data:image/png;base64,abc123',
      timestamp: 123456,
      fullPage: false,
    };

    const modelOutput = await tools.screenshot.toModelOutput({
      toolCallId: 'call-123',
      input: { fullPage: false },
      output: screenshotOutput,
    });

    expect(modelOutput).toEqual({
      type: 'content',
      value: [
        {
          type: 'text',
          text: 'Screenshot captured from the browser viewport.',
        },
        {
          type: 'image-data',
          data: 'abc123',
          mediaType: 'image/png',
        },
      ],
    });
  });

  it('should preserve screenshot failures as JSON model output', async () => {
    const tools = getToolsForSettings({ toolsEnabled: true, screenshotToolEnabled: true }, 42);
    const screenshotOutput = {
      type: 'screenshot',
      success: false,
      error: 'No active tab found',
    };

    const modelOutput = await tools.screenshot.toModelOutput({
      toolCallId: 'call-123',
      input: { fullPage: false },
      output: screenshotOutput,
    });

    expect(modelOutput).toEqual({
      type: 'json',
      value: screenshotOutput,
    });
  });
});
