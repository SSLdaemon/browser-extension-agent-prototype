import { defineConfig } from 'wxt';

export default defineConfig({
  webExt: {
    disabled: process.env.WXT_WEB_EXT_DISABLED === '1',
    firefoxPrefs: { 'datareporting.policy.firstRunURL': '' },
    chromiumArgs: ['--ozone-platform=x11', '--disable-gpu'],
  },
  vite: () => ({
    base: './',
    server: {
      port: 3000,
    },
    publicDir: 'public',
  }),
  manifest: ({ browser }) => ({
    name: 'LLM actions',
    description: 'Create actions for any website using an LLM',
    permissions: ['storage', 'activeTab', 'tabs', ...(browser === 'chrome' ? ['sidePanel'] : [])],
    host_permissions: [
      '<all_urls>',
      'http://localhost:*/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
    ],
    icons: {
      16: 'icons/icon-16.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    // Chrome sidepanel
    ...(browser === 'chrome'
      ? {
          side_panel: {
            default_path: 'sidepanel.html',
          },
        }
      : {}),
    // Firefox sidebar and background
    ...(browser === 'firefox'
      ? {
          sidebar_action: {
            default_title: 'LLM Chat',
            default_panel: 'sidepanel.html',
            default_icon: {
              16: 'icons/icon-16.png',
              48: 'icons/icon-48.png',
              128: 'icons/icon-128.png',
            },
          },
        }
      : {}),
  }),
});
