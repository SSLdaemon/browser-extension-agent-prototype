import { describe, expect, it } from 'vitest';
import { getScreenshotVisionSupport } from '../../utils/provider-capabilities';

describe('getScreenshotVisionSupport', () => {
  it.each([
    'https://api.openai.com/v1/responses',
    'https://api.openai.com/v1/chat/completions',
    'https://api.openai.com/v1',
    ' https://api.openai.com/v1/responses ',
  ])('classifies OpenAI endpoint %s as native screenshot vision support', (endpoint) => {
    expect(getScreenshotVisionSupport({ endpoint })).toMatchObject({
      level: 'native',
      canUseScreenshotTool: true,
    });
  });

  it.each([
    'http://localhost:1234/v1/chat/completions',
    'https://openrouter.ai/api/v1/chat/completions',
    'not a valid url',
  ])('classifies custom endpoint %s as limited screenshot vision support', (endpoint) => {
    expect(getScreenshotVisionSupport({ endpoint })).toMatchObject({
      level: 'limited',
      canUseScreenshotTool: true,
    });
  });

  it('classifies an empty endpoint as unavailable screenshot vision support', () => {
    expect(getScreenshotVisionSupport({ endpoint: '' })).toMatchObject({
      level: 'unavailable',
      canUseScreenshotTool: false,
    });
  });

  it('returns UI-ready title and message strings', () => {
    const support = getScreenshotVisionSupport({ endpoint: 'https://api.openai.com/v1/responses' });

    expect(typeof support.title).toBe('string');
    expect(support.title.length).toBeGreaterThan(0);
    expect(typeof support.message).toBe('string');
    expect(support.message.length).toBeGreaterThan(0);
  });

  it('explains that OpenAI-compatible screenshot vision is limited by text or JSON tool results', () => {
    const support = getScreenshotVisionSupport({
      endpoint: 'http://localhost:1234/v1/chat/completions',
    });

    expect(support.message).toContain('text or JSON');
  });
});
