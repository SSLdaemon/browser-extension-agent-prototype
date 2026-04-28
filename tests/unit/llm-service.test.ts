import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getToolsForSettings } from '../../utils/ai-tools';

const providerMocks = vi.hoisted(() => ({
  openai: vi.fn((modelId: string) => ({ modelId, provider: 'default-openai' })),
  createOpenAI: vi.fn((options: { apiKey?: string }) => {
    return Object.assign(
      vi.fn((modelId: string) => ({
        modelId,
        provider: 'configured-openai',
        apiKey: options.apiKey,
      })),
      {
        responses: vi.fn((modelId: string) => ({
          modelId,
          provider: 'configured-openai-responses',
          apiKey: options.apiKey,
        })),
      },
    );
  }),
  createOpenAICompatible: vi.fn((options: { name: string; baseURL: string; apiKey?: string }) => {
    return vi.fn((modelId: string) => ({
      modelId,
      provider: options.name,
      baseURL: options.baseURL,
      apiKey: options.apiKey,
    }));
  }),
}));

import { LLMService } from '../../utils/llm-service';
import type { ChatMessage, LLMProvider } from '../../utils/types';

// Mock the AI SDK
vi.mock('ai', () => ({
  streamText: vi.fn(),
  convertToModelMessages: vi.fn((messages) => messages),
  stepCountIs: vi.fn(),
}));

vi.mock('@ai-sdk/openai', () => ({
  openai: providerMocks.openai,
  createOpenAI: providerMocks.createOpenAI,
}));

vi.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: providerMocks.createOpenAICompatible,
}));

// Mock available tools
vi.mock('../../utils/ai-tools', () => ({
  availableTools: [],
  getToolsForSettings: vi.fn(() => []),
}));

// Mock background logger
vi.mock('../../utils/debug-logger', () => ({
  backgroundLogger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

describe('LLMService', () => {
  let llmService: LLMService;
  let mockProvider: LLMProvider;

  beforeEach(() => {
    mockProvider = {
      name: 'Test Provider',
      endpoint: 'http://localhost:1234/v1/chat/completions',
      model: 'test-model',
      apiKey: 'test-key',
    };

    llmService = new LLMService(mockProvider);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('streamMessage', () => {
    it('should call streamMessage with correct parameters', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Hello',
          timestamp: Date.now(),
        },
      ];

      const mockOnChunk = vi.fn();
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      // Mock streamText to simulate successful streaming
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield 'Hello! ';
          yield 'How can ';
          yield 'I help you?';
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve('Hello! How can I help you?'),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 10, completionTokens: 20 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      await llmService.streamMessage(mockMessages, mockOnChunk, mockOnComplete, mockOnError, false);

      expect(streamText).toHaveBeenCalledWith({
        model: expect.any(Object),
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            parts: expect.arrayContaining([
              expect.objectContaining({
                type: 'text',
                text: 'Hello',
              }),
            ]),
          }),
        ]),
        temperature: 0.1,
      });

      // Wait a bit for async iteration to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mockOnChunk).toHaveBeenCalledWith('Hello! ');
      expect(mockOnChunk).toHaveBeenCalledWith('Hello! How can ');
      expect(mockOnChunk).toHaveBeenCalledWith('Hello! How can I help you?');
      expect(mockOnComplete).toHaveBeenCalledWith('Hello! How can I help you?', [], []);
      expect(mockOnError).not.toHaveBeenCalled();
    });

    it('should handle streaming errors', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Hello',
          timestamp: Date.now(),
        },
      ];

      const mockOnChunk = vi.fn();
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      // Mock streamText to simulate an error in streaming
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield ''; // Add yield to satisfy linter
          throw new Error('Network error');
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve(''),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 0, completionTokens: 0 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      await llmService.streamMessage(mockMessages, mockOnChunk, mockOnComplete, mockOnError, false);

      expect(mockOnError).toHaveBeenCalledWith('Network error');
      expect(mockOnComplete).not.toHaveBeenCalled();
    });

    it('should report an error when a no-tools stream ends blank', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Hello',
          timestamp: Date.now(),
        },
      ];
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      (streamText as any).mockReturnValue({
        textStream: {
          async *[Symbol.asyncIterator]() {
            yield ' ';
            yield '\n';
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), mockOnComplete, mockOnError, false);

      expect(mockOnError).toHaveBeenCalledWith('Model returned an empty response.');
      expect(mockOnComplete).not.toHaveBeenCalled();
    });

    it('should include tools when enabled', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Hello',
          timestamp: Date.now(),
        },
      ];

      const mockOnChunk = vi.fn();
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      // Mock streamText
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield 'Hello!';
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve('Hello!'),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 10, completionTokens: 5 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      await llmService.streamMessage(
        mockMessages,
        mockOnChunk,
        mockOnComplete,
        mockOnError,
        true, // Enable tools
      );

      expect(streamText).toHaveBeenCalledWith({
        model: expect.any(Object),
        messages: expect.any(Array),
        temperature: 0.1,
        tools: expect.any(Array),
      });
    });

    it('should bind tools to the chat tab when a tab id is provided', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Use a tool on this tab',
          timestamp: Date.now(),
        },
      ];

      const mockResult = {
        fullStream: {
          async *[Symbol.asyncIterator]() {
            yield { type: 'text-delta', text: 'Done' };
          },
        },
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      await llmService.streamMessage(
        mockMessages,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        true,
        { toolsEnabled: true, screenshotToolEnabled: false },
        321,
      );

      expect(getToolsForSettings).toHaveBeenCalledWith(
        { toolsEnabled: true, screenshotToolEnabled: false },
        321,
      );
    });

    it('should await asynchronous model message conversion before streaming', async () => {
      const { convertToModelMessages, streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Hello',
          timestamp: Date.now(),
        },
      ];
      const convertedMessages = [
        {
          role: 'user',
          content: [{ type: 'text', text: 'converted hello' }],
        },
      ];

      (convertToModelMessages as any).mockResolvedValueOnce(convertedMessages);
      (streamText as any).mockReturnValue({
        textStream: {
          async *[Symbol.asyncIterator]() {
            yield 'Hello';
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), vi.fn(), vi.fn(), false);

      expect(streamText).toHaveBeenCalledWith({
        model: expect.any(Object),
        messages: convertedMessages,
        temperature: 0.1,
      });
    });

    it('should normalize stored tool call parts to AI SDK v6 UI tool parts', async () => {
      const { convertToModelMessages, streamText } = await import('ai');
      const mockMessages = [
        {
          id: 'assistant-1',
          role: 'assistant',
          content: '',
          timestamp: Date.now(),
          parts: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'find',
              input: { pattern: 'Login' },
              state: 'output-available',
              output: { success: true, result: ['#login'] },
            },
          ],
        },
        {
          id: 'user-2',
          role: 'user',
          content: 'Click it',
          timestamp: Date.now(),
        },
      ];

      (streamText as any).mockReturnValue({
        textStream: {
          async *[Symbol.asyncIterator]() {
            yield 'Done';
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), vi.fn(), vi.fn(), false);

      expect(convertToModelMessages).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'assistant',
            parts: [
              expect.objectContaining({
                type: 'tool-find',
                toolCallId: 'call-1',
                input: { pattern: 'Login' },
                state: 'output-available',
                output: { success: true, result: ['#login'] },
              }),
            ],
          }),
        ]),
      );
    });

    it('should surface AI SDK v6 tool-error stream parts as output-error UI parts', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Use a tool',
          timestamp: Date.now(),
        },
      ];
      const mockOnChunk = vi.fn();
      const mockOnComplete = vi.fn();

      (streamText as any).mockReturnValue({
        fullStream: {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'find',
              input: { pattern: 'Missing' },
            };
            yield {
              type: 'tool-error',
              toolCallId: 'call-1',
              toolName: 'find',
              input: { pattern: 'Missing' },
              error: new Error('Element not found'),
            };
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, mockOnChunk, mockOnComplete, vi.fn(), true);

      expect(mockOnChunk).toHaveBeenLastCalledWith({
        role: 'assistant',
        parts: [
          expect.objectContaining({
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'find',
            input: { pattern: 'Missing' },
            state: 'output-error',
            errorText: 'Element not found',
          }),
        ],
        text: '',
      });
      expect(mockOnComplete).toHaveBeenCalledWith(
        'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
        [],
        [],
        {
          role: 'assistant',
          parts: [
            expect.objectContaining({
              type: 'tool-call',
              toolCallId: 'call-1',
              state: 'output-error',
              errorText: 'Element not found',
            }),
            {
              type: 'text',
              text: 'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
            },
          ],
        },
      );
    });

    it('should report an error when a tool stream ends without content or tool parts', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Look at the page',
          timestamp: Date.now(),
        },
      ];
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      (streamText as any).mockReturnValue({
        fullStream: {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                return { done: true, value: undefined };
              },
            };
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), mockOnComplete, mockOnError, true);

      expect(mockOnError).toHaveBeenCalledWith('Model returned an empty response.');
      expect(mockOnComplete).not.toHaveBeenCalled();
    });

    it('should report an error when a tool stream only emits step boundaries', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Look at the page',
          timestamp: Date.now(),
        },
      ];
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      (streamText as any).mockReturnValue({
        fullStream: {
          async *[Symbol.asyncIterator]() {
            yield { type: 'start-step' };
            yield { type: 'finish-step', finishReason: 'stop' };
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), mockOnComplete, mockOnError, true);

      expect(mockOnError).toHaveBeenCalledWith('Model returned an empty response.');
      expect(mockOnComplete).not.toHaveBeenCalled();
    });

    it('should add a visible fallback when a tool stream ends without final text', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Use a browser tool',
          timestamp: Date.now(),
        },
      ];
      const mockOnComplete = vi.fn();
      const mockOnError = vi.fn();

      (streamText as any).mockReturnValue({
        fullStream: {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'find',
              input: { pattern: 'Academic' },
            };
            yield {
              type: 'tool-result',
              toolCallId: 'call-1',
              toolName: 'find',
              output: { success: true, result: ['Academic Qualification'] },
            };
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), mockOnComplete, mockOnError, true);

      expect(mockOnError).not.toHaveBeenCalled();
      expect(mockOnComplete).toHaveBeenCalledWith(
        'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
        [],
        [],
        {
          role: 'assistant',
          parts: expect.arrayContaining([
            expect.objectContaining({
              type: 'tool-call',
              toolCallId: 'call-1',
              state: 'output-available',
            }),
            {
              type: 'text',
              text: 'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
            },
          ]),
        },
      );
    });

    it('should preserve tool stream step boundaries before tool-only fallback text', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Use a browser tool',
          timestamp: Date.now(),
        },
      ];
      const mockOnComplete = vi.fn();

      (streamText as any).mockReturnValue({
        fullStream: {
          async *[Symbol.asyncIterator]() {
            yield { type: 'start-step' };
            yield {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'find',
              input: { pattern: 'Academic' },
            };
            yield {
              type: 'tool-result',
              toolCallId: 'call-1',
              toolName: 'find',
              output: { success: true, result: ['Academic Qualification'] },
            };
            yield { type: 'finish-step', finishReason: 'tool-calls' };
          },
        },
        response: Promise.resolve({}),
      });

      await llmService.streamMessage(mockMessages, vi.fn(), mockOnComplete, vi.fn(), true);

      expect(mockOnComplete).toHaveBeenCalledWith(
        'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
        [],
        [],
        {
          role: 'assistant',
          parts: [
            { type: 'step-start' },
            expect.objectContaining({
              type: 'tool-call',
              toolCallId: 'call-1',
              state: 'output-available',
            }),
            {
              type: 'text',
              text: 'I used browser tools, but the model ended without a final answer. Please review the page before continuing.',
            },
          ],
        },
      );
    });

    it('should await async error callbacks before returning', async () => {
      const { streamText } = await import('ai');
      const mockMessages: ChatMessage[] = [
        {
          id: '1',
          role: 'user',
          content: 'Look at the page',
          timestamp: Date.now(),
        },
      ];
      let releaseErrorCallback!: () => void;
      let errorCallbackCompleted = false;
      let streamReturned = false;
      const errorCallbackGate = new Promise<void>((resolve) => {
        releaseErrorCallback = resolve;
      });

      (streamText as any).mockReturnValue({
        fullStream: {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                return { done: true, value: undefined };
              },
            };
          },
        },
        response: Promise.resolve({}),
      });

      const streamPromise = llmService
        .streamMessage(
          mockMessages,
          vi.fn(),
          vi.fn(),
          async () => {
            await errorCallbackGate;
            errorCallbackCompleted = true;
          },
          true,
        )
        .then(() => {
          streamReturned = true;
        });

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(streamReturned).toBe(false);
      expect(errorCallbackCompleted).toBe(false);

      releaseErrorCallback();
      await streamPromise;

      expect(errorCallbackCompleted).toBe(true);
      expect(streamReturned).toBe(true);
    });
  });

  describe('testConnection', () => {
    it('should return success when streaming works', async () => {
      const { streamText } = await import('ai');

      // Mock successful streaming
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield 'Connection test response';
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve('Connection test response'),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 10, completionTokens: 5 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      const result = await llmService.testConnection();

      expect(result).toEqual({ success: true });
    });

    it('should return failure when streaming fails', async () => {
      const { streamText } = await import('ai');

      // Mock streaming failure
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield ''; // Add yield to satisfy linter
          throw new Error('Connection failed');
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve(''),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 0, completionTokens: 0 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      const result = await llmService.testConnection();

      expect(result).toEqual({
        success: false,
        error: 'Connection failed',
      });
    });

    it('should test with correct message format', async () => {
      const { streamText } = await import('ai');

      // Mock successful streaming
      const mockTextStream = {
        async *[Symbol.asyncIterator]() {
          yield 'Hello';
        },
      };

      const mockResult = {
        textStream: mockTextStream,
        text: Promise.resolve('Hello'),
        finishReason: Promise.resolve('stop'),
        usage: Promise.resolve({ promptTokens: 10, completionTokens: 5 }),
        response: Promise.resolve({}),
      };

      (streamText as any).mockReturnValue(mockResult);

      await llmService.testConnection();

      expect(streamText).toHaveBeenCalledWith({
        model: expect.any(Object),
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            parts: expect.arrayContaining([
              expect.objectContaining({
                type: 'text',
                text: expect.stringContaining('connection test'),
              }),
            ]),
          }),
        ]),
        temperature: 0.1,
      });
    });
  });

  describe('updateProvider', () => {
    it('should use configured API key when creating OpenAI models', () => {
      const openaiProvider: LLMProvider = {
        name: 'OpenAI',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4.1',
        apiKey: 'sk-configured-key',
      };

      llmService.updateProvider(openaiProvider);

      expect(providerMocks.createOpenAI).toHaveBeenCalledWith({ apiKey: 'sk-configured-key' });
      expect(providerMocks.openai).not.toHaveBeenCalled();
      expect(providerMocks.createOpenAICompatible).not.toHaveBeenCalled();
      const configuredProvider = providerMocks.createOpenAI.mock.results[0]?.value as ReturnType<
        typeof vi.fn
      > & { responses: ReturnType<typeof vi.fn> };
      expect(configuredProvider.responses).toHaveBeenCalledWith('gpt-4.1');
      expect((llmService as any).model).toEqual(
        expect.objectContaining({
          modelId: 'gpt-4.1',
          provider: 'configured-openai-responses',
          apiKey: 'sk-configured-key',
        }),
      );
    });

    it('should explicitly select the OpenAI Responses API for official OpenAI providers', () => {
      const openaiProvider: LLMProvider = {
        name: 'OpenAI',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4.1',
        apiKey: 'sk-configured-key',
      };

      llmService.updateProvider(openaiProvider);

      const configuredProvider = providerMocks.createOpenAI.mock.results[0]?.value as ReturnType<
        typeof vi.fn
      > & { responses: ReturnType<typeof vi.fn> };
      expect(configuredProvider).not.toHaveBeenCalled();
      expect(configuredProvider.responses).toHaveBeenCalledWith('gpt-4.1');
      expect((llmService as any).model).toEqual(
        expect.objectContaining({
          modelId: 'gpt-4.1',
          provider: 'configured-openai-responses',
          apiKey: 'sk-configured-key',
        }),
      );
    });

    it('should normalize OpenAI-compatible chat completion endpoints to v1 base URLs', () => {
      const compatibleProvider: LLMProvider = {
        name: 'LM Studio',
        endpoint: 'http://localhost:1234/v1/chat/completions',
        model: 'local-model',
        apiKey: '',
      };

      llmService.updateProvider(compatibleProvider);

      expect(providerMocks.createOpenAICompatible).toHaveBeenCalledWith({
        name: 'lmstudio',
        baseURL: 'http://localhost:1234/v1',
        apiKey: 'not-needed',
      });
      expect(providerMocks.openai).not.toHaveBeenCalled();
      expect(providerMocks.createOpenAI).not.toHaveBeenCalled();
    });

    it('should update the model when using custom endpoint', () => {
      const newProvider: LLMProvider = {
        name: 'New Provider',
        endpoint: 'http://new-endpoint.com/v1/chat/completions',
        model: 'new-model',
        apiKey: 'new-key',
      };

      llmService.updateProvider(newProvider);

      // Check that model was created (it should be defined and have the correct modelId)
      expect((llmService as any).model).toBeDefined();
      expect((llmService as any).model.modelId).toBe('new-model');
    });

    it('should create OpenAI model when using OpenAI endpoint', () => {
      const openaiProvider: LLMProvider = {
        name: 'OpenAI',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4',
        apiKey: 'sk-test',
      };

      llmService.updateProvider(openaiProvider);

      // Check that model was created
      expect((llmService as any).model).toBeDefined();
      expect((llmService as any).model.modelId).toBe('gpt-4');
    });
  });
});
