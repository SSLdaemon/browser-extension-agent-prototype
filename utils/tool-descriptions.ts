/**
 * Lightweight tool labels for UI display.
 *
 * Keep this separate from ai-tools so sidepanel UI can render tool names without
 * bundling AI SDK tool execution code.
 */
export const toolDescriptions = {
  screenshot: 'Capture page screenshots',
  find: 'Find elements by text or selector',
  extract: 'Extract text content from page',
  summary: 'Get page summary and overview',
  click: 'Click on page elements',
  type: 'Type text into input fields',
  select: 'Select dropdown options',
  formMap: 'Inspect forms and fields',
  getResponsePage: 'Get additional pages of truncated responses',
};
