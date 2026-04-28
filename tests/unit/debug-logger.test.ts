import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import browser from 'webextension-polyfill';

vi.unmock('~/utils/settings-manager');

const storageMocks = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const adapter = {
    get: vi.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(async () => {
      store.clear();
    }),
    getAllKeys: vi.fn(async () => Array.from(store.keys())),
  };

  return {
    adapter,
    getLogs: () => (store.get('debug_logs_shared') as any[]) || [],
    reset: () => store.clear(),
  };
});

// Mock browser API
vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: {
      query: vi.fn(),
      sendMessage: vi.fn(),
      captureVisibleTab: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
        remove: vi.fn(),
        clear: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    runtime: {
      sendMessage: vi.fn(),
    },
  },
}));

// Mock storage adapter with simple implementation
vi.mock('~/utils/storage-adapter', () => ({
  createStorageAdapter: vi.fn().mockResolvedValue(storageMocks.adapter),
  DEFAULT_LOG_STORAGE_CONFIG: {
    maxLogEntries: 100000,
  },
}));

import { DebugLogger } from '~/utils/debug-logger';
import { SettingsManager } from '~/utils/settings-manager';

function resetDebugLoggerState() {
  (DebugLogger as any).instances = new Map();
  (DebugLogger as any).sharedStorage = storageMocks.adapter;
}

describe('DebugLogger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMocks.reset();
    resetDebugLoggerState();

    vi.mocked(browser.storage.local.get).mockResolvedValue({
      settings: { maxLogEntries: 100000 },
    });
    vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
    vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);
    vi.mocked(browser.storage.local.clear).mockResolvedValue(undefined);

    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should create singleton instances per context', () => {
    const logger1 = DebugLogger.getInstance('content');
    const logger2 = DebugLogger.getInstance('content');
    const logger3 = DebugLogger.getInstance('background');

    expect(logger1).toBe(logger2);
    expect(logger1).not.toBe(logger3);
  });

  it('should not throw when logging', () => {
    const logger = DebugLogger.getInstance('content');

    expect(() => logger.debug('Test debug')).not.toThrow();
    expect(() => logger.info('Test info')).not.toThrow();
    expect(() => logger.warn('Test warn')).not.toThrow();
    expect(() => logger.error('Test error')).not.toThrow();
  });

  it('redacts api keys and bearer/sk-style tokens before console, storage, and display export', async () => {
    const apiKey = 'plain-api-key-value-12345';
    const bearerToken = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secret';
    const skToken = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';
    const logger = DebugLogger.getInstance('background');

    logger.info(`Calling provider with ${bearerToken} and ${skToken}`, {
      provider: {
        apiKey,
      },
      headers: {
        Authorization: bearerToken,
      },
      nested: [`api_key=${apiKey}`, skToken],
    });

    await logger.destroy();

    const consoleOutput = JSON.stringify(vi.mocked(console.info).mock.calls);
    const storedOutput = JSON.stringify(storageMocks.getLogs());
    const displayOutput = await logger.getLogsForDisplay();

    for (const secret of [apiKey, bearerToken, skToken]) {
      expect(consoleOutput).not.toContain(secret);
      expect(storedOutput).not.toContain(secret);
      expect(displayOutput).not.toContain(secret);
    }

    expect(consoleOutput).toContain('[REDACTED]');
    expect(storedOutput).toContain('[REDACTED]');
    expect(displayOutput).toContain('[REDACTED]');
  });

  it('redacts data URLs and type-tool text fields before console, storage, and display export', async () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAsecretImageData';
    const typedText = 'my private typed field value';
    const logger = DebugLogger.getInstance('content');

    logger.info(`Tool execution: type started with image ${dataUrl}`, {
      operationId: 'type-123',
      selector: '#password',
      text: typedText,
      result: `Typed "${typedText}" into input#password`,
      screenshot: dataUrl,
    });

    await logger.destroy();

    const consoleOutput = JSON.stringify(vi.mocked(console.info).mock.calls);
    const storedOutput = JSON.stringify(storageMocks.getLogs());
    const displayOutput = await logger.getLogsForDisplay();

    for (const secret of [dataUrl, typedText]) {
      expect(consoleOutput).not.toContain(secret);
      expect(storedOutput).not.toContain(secret);
      expect(displayOutput).not.toContain(secret);
    }

    expect(consoleOutput).toContain('[REDACTED]');
    expect(storedOutput).toContain('[REDACTED]');
    expect(displayOutput).toContain('[REDACTED]');
  });
});

describe('SettingsManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMocks.reset();
    resetDebugLoggerState();

    vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults debugMode to false for new settings', async () => {
    vi.mocked(browser.storage.local.get).mockResolvedValue({});

    const settings = await new SettingsManager().getSettings();

    expect(settings.debugMode).toBe(false);
    expect(browser.storage.local.set).toHaveBeenCalledWith({
      settings: expect.objectContaining({
        debugMode: false,
      }),
    });
  });

  it('defaults missing debugMode to false for existing settings', async () => {
    vi.mocked(browser.storage.local.get).mockResolvedValue({
      settings: {
        provider: {
          name: 'OpenAI',
          endpoint: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          apiKey: '',
        },
        chatHistory: [],
      },
    });

    const settings = await new SettingsManager().getSettings();

    expect(settings.debugMode).toBe(false);
    expect(browser.storage.local.set).toHaveBeenCalledWith({
      settings: expect.objectContaining({
        debugMode: false,
      }),
    });
  });
});
