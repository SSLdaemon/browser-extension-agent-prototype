export type ScreenshotVisionSupportLevel = 'native' | 'limited' | 'unavailable';

export type ProviderDescriptor = {
  endpoint: string;
  model?: string;
  name?: string;
};

export type ScreenshotVisionSupport = {
  level: ScreenshotVisionSupportLevel;
  title: string;
  message: string;
  canUseScreenshotTool: boolean;
};

const OPENAI_API_HOST = 'api.openai.com';

function getEndpointHostname(endpoint: string): string | null {
  try {
    return new URL(endpoint).hostname.toLowerCase();
  } catch {
    try {
      return new URL(`https://${endpoint}`).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
}

export function getScreenshotVisionSupport(provider: ProviderDescriptor): ScreenshotVisionSupport {
  const endpoint = provider.endpoint.trim();

  if (endpoint.length === 0) {
    return {
      level: 'unavailable',
      title: 'Screenshot vision unavailable',
      message: 'Set a provider endpoint before using screenshot tools.',
      canUseScreenshotTool: false,
    };
  }

  if (getEndpointHostname(endpoint) === OPENAI_API_HOST) {
    return {
      level: 'native',
      title: 'Native screenshot vision support',
      message: 'OpenAI Responses can receive screenshot image data directly.',
      canUseScreenshotTool: true,
    };
  }

  return {
    level: 'limited',
    title: 'Screenshot vision depends on provider',
    message:
      'OpenAI-compatible chat endpoints may receive screenshot results as text or JSON, so image understanding depends on the provider.',
    canUseScreenshotTool: true,
  };
}
