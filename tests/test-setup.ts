import { vi } from 'vitest';

// Mock webextension-polyfill for unit tests
vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: {
      query: vi.fn(),
      sendMessage: vi.fn(),
      captureVisibleTab: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  },
}));

// Mock settings manager if needed
vi.mock('~/utils/settings-manager', () => ({
  settingsManager: {
    getSettings: vi.fn().mockResolvedValue({ truncationLimit: 5000 }),
    getGlobalTruncationLimit: vi.fn().mockReturnValue(5000),
  },
}));
