// Import types for AI SDK integration
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { convertToModelMessages, type ModelMessage, stepCountIs, streamText } from 'ai';
import { availableTools, getToolsForSettings } from './ai-tools';
import { backgroundLogger } from './debug-logger';
import type { ExtendedPart, ExtendedToolCallPart, LLMProvider } from './types';

const TOOL_ONLY_FALLBACK_TEXT =
  'I used browser tools, but the model ended without a final answer. Please review the page before continuing.';

/**
 * LLM Service
 *
 * This provides LLM integration with streaming and tool calling capabilities.
 */

export class LLMService {
  private model: any;

  constructor(config: LLMProvider) {
    this.updateProvider(config);
  }

  updateProvider(config: LLMProvider) {
    if (config.endpoint.includes('api.openai.com')) {
      const openaiProvider = createOpenAI({
        apiKey: config.apiKey,
      });
      this.model =
        'responses' in openaiProvider && typeof openaiProvider.responses === 'function'
          ? openaiProvider.responses(config.model)
          : openaiProvider(config.model);
    } else {
      // Custom provider (LM Studio, etc.)
      const normalizedEndpoint = this.normalizeEndpoint(config.endpoint);

      const customProvider = createOpenAICompatible({
        name: 'lmstudio',
        baseURL: normalizedEndpoint,
        apiKey: config.apiKey || 'not-needed',
      });
      this.model = customProvider(config.model);
    }
  }

  /**
   * Convert ChatMessage[] to proper UI message format that convertToModelMessages expects
   */
  private convertToUIMessages(messages: any[]): Array<Omit<any, 'id'>> {
    return messages.map((msg) => {
      if (msg.role === 'tool') {
        // AI SDK v6 UI messages no longer support a standalone tool role.
        // Preserve legacy tool results as assistant tool parts for conversion.
        const toolName = msg.toolName || msg.name || 'unknown';
        return {
          role: 'assistant' as const,
          parts: [
            {
              type: `tool-${toolName}`,
              toolCallId: msg.tool_call_id,
              input: msg.input ?? {},
              output: msg.content,
              state: 'output-available' as const,
            },
          ],
        };
      }

      // Check if message already has parts (modern format from storage)
      if (msg.parts && Array.isArray(msg.parts)) {
        return {
          role: msg.role as 'user' | 'assistant' | 'system',
          parts: msg.parts.map((part: any) => this.normalizePartForModelConversion(part)),
        };
      }

      if (msg.role === 'assistant' && msg.tool_calls) {
        // Legacy assistant message with tool calls - convert to modern format
        const parts: Array<any> = [];

        // Add text content if present
        if (msg.content?.trim()) {
          parts.push({
            type: 'text' as const,
            text: msg.content,
          });
        }

        // Add tool calls as parts
        msg.tool_calls.forEach((toolCall: any) => {
          const toolName = toolCall.function.name;
          parts.push({
            type: `tool-${toolName}`,
            toolCallId: toolCall.id,
            toolName,
            input: JSON.parse(toolCall.function.arguments),
            state: 'input-available' as const,
            providerExecuted: false,
          });
        });

        return {
          role: 'assistant' as const,
          parts,
        };
      }

      // Regular user, assistant, or system message
      const parts = [];
      if (msg.content?.trim()) {
        parts.push({
          type: 'text' as const,
          text: msg.content,
        });
      }

      return {
        role: msg.role as 'user' | 'assistant' | 'system',
        parts,
      };
    });
  }

  private normalizePartForModelConversion(part: any): any {
    if (!part || typeof part !== 'object') {
      return part;
    }

    if (part.type === 'tool-call') {
      const toolName = part.toolName || 'unknown';
      const state =
        part.state || (part.output !== undefined ? 'output-available' : 'input-available');
      const sdkPart: Record<string, unknown> = {
        ...part,
        type: `tool-${toolName}`,
        toolCallId: part.toolCallId,
        input: part.input,
        state,
      };

      delete sdkPart.toolName;

      return sdkPart;
    }

    if (part.type === 'tool-result') {
      const toolName = part.toolName || 'unknown';
      const isError =
        part.state === 'output-error' ||
        part.isError === true ||
        (part.output &&
          typeof part.output === 'object' &&
          'error' in part.output &&
          !('success' in part.output && (part.output as { success?: boolean }).success === true));

      return {
        type: `tool-${toolName}`,
        toolCallId: part.toolCallId,
        input: part.input ?? {},
        state: isError ? 'output-error' : 'output-available',
        ...(isError
          ? { errorText: this.extractToolErrorText(part.output ?? part.errorText ?? part.error) }
          : { output: part.output }),
      };
    }

    if (
      typeof part.type === 'string' &&
      (part.type.startsWith('tool-') || part.type === 'dynamic-tool')
    ) {
      return part;
    }

    return part;
  }

  private extractToolErrorText(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    if (typeof error === 'string') {
      return error;
    }

    if (error && typeof error === 'object' && 'error' in error) {
      const nestedError = (error as { error?: unknown }).error;
      if (typeof nestedError === 'string') {
        return nestedError;
      }
      if (nestedError instanceof Error) {
        return nestedError.message;
      }
    }

    return 'Tool execution failed';
  }

  private normalizeEndpoint(endpoint: string): string {
    // For LM Studio and other OpenAI-compatible APIs, we need to strip the specific endpoint
    // and keep just the base URL for the AI SDK to work with
    if (endpoint.includes('/v1/chat/completions')) {
      return endpoint.replace('/v1/chat/completions', '/v1');
    }
    if (endpoint.includes('/chat/completions')) {
      return endpoint.replace('/chat/completions', '/v1');
    }
    // If no specific endpoint path, assume it's already a base URL
    if (!endpoint.endsWith('/v1')) {
      return `${endpoint}/v1`;
    }
    return endpoint;
  }

  /**
   * Send a streaming message with proper AI SDK tool call handling
   */
  async streamMessage(
    messages: any[],
    onChunk: (
      textOrUIMessage: string | { role: string; parts: any[]; text?: string },
    ) => void | Promise<void>,
    onComplete: (
      fullText: string,
      toolCalls?: any[],
      toolResults?: any[],
      uiMessage?: any,
    ) => void | Promise<void>,
    onError: (error: string) => void | Promise<void>,
    enableTools: boolean = false,
    toolSettings?: { toolsEnabled: boolean; screenshotToolEnabled: boolean },
    targetTabId?: number,
  ): Promise<void> {
    const operationId = `llm-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();

    try {
      // Get tools based on settings
      const toolsToUse = toolSettings
        ? getToolsForSettings(toolSettings, targetTabId)
        : availableTools;

      backgroundLogger.info('LLM streaming operation started', {
        operationId,
        enableTools,
        messageCount: messages?.length,
        availableToolsCount: Object.keys(toolsToUse).length,
        toolNames: Object.keys(toolsToUse),
        model: this.model?.modelId || 'unknown',
        toolSettings,
      });
      if (!enableTools) {
        // Simple streaming without tools
        backgroundLogger.info('Simple streaming - converting messages', {
          operationId,
          messageCount: messages?.length || 0,
          messageType: typeof messages,
        });

        if (!messages || !Array.isArray(messages)) {
          throw new Error(`messages is not an array: ${typeof messages}`);
        }

        backgroundLogger.debug('Converting to UI messages', { operationId });
        const uiMessages = this.convertToUIMessages(messages);
        backgroundLogger.debug('Converting to model messages', {
          operationId,
          uiMessageCount: uiMessages?.length,
        });

        let modelMessages: ModelMessage[];
        try {
          // Validate that uiMessages is an array and has expected structure
          if (!Array.isArray(uiMessages)) {
            throw new Error(`uiMessages is not an array: ${typeof uiMessages}`);
          }

          if (uiMessages.length === 0) {
            throw new Error('uiMessages is empty');
          }

          // Log the structure of the first message to help debug
          backgroundLogger.debug('First UI message structure', {
            operationId,
            firstMessage: uiMessages[0],
          });

          modelMessages = await convertToModelMessages(uiMessages);
          backgroundLogger.debug('Model message conversion succeeded', { operationId });
        } catch (convertError) {
          backgroundLogger.error('Model message conversion failed', {
            operationId,
            error: convertError instanceof Error ? convertError.message : convertError,
            uiMessageCount: uiMessages?.length,
          });
          throw convertError;
        }

        const result = streamText({
          model: this.model,
          messages: modelMessages,
          temperature: 0.1,
        });

        let fullText = '';

        for await (const textChunk of result.textStream) {
          fullText += textChunk;
          await onChunk(fullText);
        }

        await result.response;
        if (!fullText.trim()) {
          await onError('Model returned an empty response.');
          return;
        }
        await onComplete(fullText, [], []);
        return;
      }

      // Use AI SDK's streaming tool calling

      if (!messages || !Array.isArray(messages)) {
        throw new Error(`messages is not an array: ${typeof messages}`);
      }

      const uiMessages = this.convertToUIMessages(messages);
      backgroundLogger.debug('Converting to model messages with tools', {
        operationId,
        uiMessageCount: uiMessages?.length,
      });

      let modelMessages: ModelMessage[];
      try {
        // Validate that uiMessages is an array and has expected structure
        if (!Array.isArray(uiMessages)) {
          throw new Error(`uiMessages is not an array: ${typeof uiMessages}`);
        }

        if (uiMessages.length === 0) {
          throw new Error('uiMessages is empty');
        }

        // Log the structure of the first message to help debug
        backgroundLogger.debug('First UI message structure with tools', {
          operationId,
          firstMessage: uiMessages[0],
        });

        modelMessages = await convertToModelMessages(uiMessages, { tools: toolsToUse });
        backgroundLogger.debug('Model message conversion with tools succeeded', { operationId });
      } catch (convertError) {
        backgroundLogger.error('Model message conversion with tools failed', {
          operationId,
          error: convertError instanceof Error ? convertError.message : convertError,
          uiMessageCount: uiMessages?.length,
        });
        throw convertError;
      }

      let finalText = '';

      const result = streamText({
        model: this.model,
        messages: modelMessages,
        tools: toolsToUse,
        temperature: 0.1,
        stopWhen: stepCountIs(50),
      });

      backgroundLogger.info('AI SDK streaming started', {
        operationId,
        toolCount: Object.keys(toolsToUse).length,
        maxSteps: 50,
        temperature: 0.1,
      });

      // Build UI message parts as we stream
      const messageParts: Array<ExtendedPart> = [];
      let lastTextIndex = 0;
      let previousResponseLength = 0;

      // Stream the full stream with all event types
      for await (const part of result.fullStream) {
        switch (part.type) {
          case 'start-step':
            messageParts.push({ type: 'step-start' });
            break;

          case 'text-delta':
            finalText += part.text;
            await onChunk(finalText);
            break;

          case 'tool-call': {
            backgroundLogger.info('Tool call with input values', {
              operationId,
              toolName: part.toolName,
              toolCallId: part.toolCallId,
              input: part.input,
              fullToolCall: {
                name: part.toolName,
                id: part.toolCallId,
                parameters: part.input,
              },
            });

            // Add any new text that came before this tool call
            const textBeforeTool = finalText.substring(lastTextIndex);
            if (textBeforeTool.trim()) {
              messageParts.push({
                type: 'text',
                text: textBeforeTool,
              });
            }

            // Add tool call part
            const toolCallPart: ExtendedToolCallPart = {
              type: 'tool-call',
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              input: part.input,
              state: 'input-available',
            };
            messageParts.push(toolCallPart);

            // Update text tracking position
            lastTextIndex = finalText.length;

            // Send real-time update with proper chronological ordering
            const toolCallUIMessage = {
              role: 'assistant',
              parts: [...messageParts],
              text: finalText,
            };
            await onChunk(toolCallUIMessage);
            break;
          }

          case 'tool-result': {
            const isError =
              (part as unknown as { isError?: boolean }).isError ||
              (part.output &&
                typeof part.output === 'object' &&
                'error' in part.output &&
                !(
                  'success' in part.output && (part.output as { success: boolean }).success === true
                ));

            backgroundLogger.info('Tool results with values', {
              operationId,
              toolCallId: part.toolCallId,
              output: part.output,
              success: !isError,
              fullToolResult: {
                id: part.toolCallId,
                result: part.output,
                isError,
                timestamp: Date.now(),
              },
            });

            // Update the tool part with result or error
            const toolResultIndex = messageParts.findIndex(
              (p) =>
                p.type === 'tool-call' &&
                (p as ExtendedToolCallPart).toolCallId === part.toolCallId,
            );
            if (toolResultIndex >= 0) {
              const toolPart = messageParts[toolResultIndex] as ExtendedToolCallPart;

              if (isError) {
                toolPart.state = 'output-error';
                // Extract error message from various formats
                let errorText = 'Tool execution failed';
                if (typeof part.output === 'string') {
                  errorText = part.output;
                } else if (
                  part.output &&
                  typeof part.output === 'object' &&
                  'error' in part.output
                ) {
                  errorText = (part.output as { error: string }).error;
                }
                toolPart.errorText = errorText;
              } else {
                toolPart.state = 'output-available';
                toolPart.output = part.output;
              }
            }

            // Add any new text that came after the tool call
            const textAfterTool = finalText.substring(lastTextIndex);
            if (textAfterTool.trim()) {
              messageParts.push({
                type: 'text',
                text: textAfterTool,
              });
              lastTextIndex = finalText.length;
            }

            // Send real-time update with tool result
            const toolResultUIMessage = {
              role: 'assistant',
              parts: [...messageParts],
              text: finalText,
            };
            await onChunk(toolResultUIMessage);

            // Log LLM response after each turn (tool call + result cycle) - only new text since last turn
            const newResponseText = finalText.substring(previousResponseLength);
            backgroundLogger.info('LLM response after turn completed', {
              operationId,
              turnType: 'tool-cycle',
              responseText: newResponseText,
              currentParts: messageParts.length,
              lastPartType: messageParts[messageParts.length - 1]?.type,
            });
            previousResponseLength = finalText.length;
            break;
          }

          case 'tool-error': {
            const errorText = this.extractToolErrorText(part.error);

            backgroundLogger.error('Tool execution stream error', {
              operationId,
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              error: errorText,
            });

            const toolErrorIndex = messageParts.findIndex(
              (p) =>
                p.type === 'tool-call' &&
                (p as ExtendedToolCallPart).toolCallId === part.toolCallId,
            );

            if (toolErrorIndex >= 0) {
              const toolPart = messageParts[toolErrorIndex] as ExtendedToolCallPart;
              toolPart.state = 'output-error';
              toolPart.errorText = errorText;
            } else {
              messageParts.push({
                type: 'tool-call',
                toolCallId: part.toolCallId,
                toolName: part.toolName,
                input: part.input,
                state: 'output-error',
                errorText,
              });
            }

            await onChunk({
              role: 'assistant',
              parts: [...messageParts],
              text: finalText,
            });
            break;
          }

          case 'finish-step':
            backgroundLogger.debug('LLM stream step finished', {
              operationId,
              finishReason: part.finishReason,
              usage: part.usage,
            });
            break;

          case 'finish':
            backgroundLogger.info('LLM stream finish received', {
              operationId,
              finishReason: part.finishReason,
              totalUsage: part.totalUsage,
            });
            break;

          case 'abort':
            backgroundLogger.warn('LLM stream aborted', {
              operationId,
              reason: part.reason,
            });
            await onError(part.reason ? `Stream aborted: ${part.reason}` : 'Stream aborted');
            return;

          case 'error':
            backgroundLogger.error('Stream error', { error: part });
            await onError('Stream error occurred');
            return;

          default:
            backgroundLogger.debug('LLM stream part ignored', {
              operationId,
              partType: (part as { type?: string }).type,
            });
            break;
        }
      }

      // Add any remaining text after all tool calls
      const remainingText = finalText.substring(lastTextIndex);
      if (remainingText.trim()) {
        messageParts.push({
          type: 'text',
          text: remainingText,
        });
      }

      const toolPartCount = messageParts.filter((p) => p.type === 'tool-call').length;

      if (!finalText.trim() && toolPartCount === 0) {
        const emptyResponseMessage = 'Model returned an empty response.';
        backgroundLogger.warn('LLM stream ended without content or tool parts', {
          operationId,
          duration: Date.now() - startTime,
          enableTools,
          toolCount: Object.keys(toolsToUse).length,
        });
        await onError(emptyResponseMessage);
        return;
      }

      if (!finalText.trim() && messageParts.length > 0) {
        finalText = TOOL_ONLY_FALLBACK_TEXT;
        messageParts.push({
          type: 'text',
          text: TOOL_ONLY_FALLBACK_TEXT,
        });
        backgroundLogger.warn('LLM stream ended after tool use without final text', {
          operationId,
          duration: Date.now() - startTime,
          toolParts: toolPartCount,
        });
      }

      const duration = Date.now() - startTime;
      backgroundLogger.info('LLM streaming operation completed', {
        operationId,
        duration,
        textLength: finalText.length,
        partsCount: messageParts.length,
        toolCalls: toolPartCount,
      });

      // Create a UI message structure
      const uiMessage = {
        role: 'assistant',
        parts: messageParts,
      };

      await onComplete(finalText, [], [], uiMessage);
    } catch (error) {
      const duration = Date.now() - startTime;
      backgroundLogger.error('LLM streaming operation failed', {
        operationId,
        duration,
        error: error instanceof Error ? error.message : error,
        enableTools,
        messageCount: messages?.length,
      });
      await onError(error instanceof Error ? error.message : 'Unknown streaming error');
    }
  }

  /**
   * Test the connection using streaming (what we actually use)
   */
  async testConnection(): Promise<{ success: boolean; error?: string }> {
    return new Promise((resolve) => {
      let resolved = false;

      // Set a timeout for the test
      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve({ success: false, error: 'Connection test timeout' });
        }
      }, 30000); // 30 second timeout

      const testMessages = [
        {
          role: 'user',
          content: 'Hello, this is a connection test. Please respond briefly.',
        },
      ];

      this.streamMessage(
        testMessages,
        (_textOrUIMessage: string | { role: string; parts: any[]; text?: string }) => {
          // If we receive any chunk, the connection is working
        },
        (fullText: string) => {
          // On successful completion
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            backgroundLogger.info('Test connection successful', {
              provider: this.model?.modelId || 'unknown',
              responseLength: fullText.length,
            });
            resolve({ success: true });
          }
        },
        (error: string) => {
          // On error
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            backgroundLogger.error('Test connection failed', {
              provider: this.model?.modelId || 'unknown',
              error,
            });
            resolve({ success: false, error });
          }
        },
        false, // No tools for connection test
      );
    });
  }
}

/**
 * Create an LLM service instance
 */
export function createLLMService(config: LLMProvider): LLMService {
  return new LLMService(config);
}
