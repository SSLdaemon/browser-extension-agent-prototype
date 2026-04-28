import { tool } from 'ai';
import browser from 'webextension-polyfill';
import { z } from 'zod/v3';
import { backgroundLogger } from './debug-logger';
import { responseManager } from './response-manager';
import type {
  ContentScriptFunctionRequest,
  ContentScriptFunctionResponse,
  ToolMetadata,
} from './types';

type ToolExecutionContext = {
  tabId?: number;
};

type ScreenshotToolOutput =
  | {
      type: 'screenshot';
      success: true;
      dataUrl: string;
      timestamp: number;
      fullPage?: boolean;
    }
  | {
      type: 'screenshot';
      success: false;
      error: string;
    };

/**
 * AI SDK Tool Definitions
 *
 * These tools provide the LLM with the ability to interact with web pages
 * through browser automation. Each tool is defined using the AI SDK's tool()
 * function with Zod schemas for type safety and automatic validation.
 */

/**
 * Convert string boolean values to actual booleans recursively
 */
function convertStringBooleans(obj: any): any {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'string') {
    // Convert string "true"/"false" to boolean, case-insensitive
    const lowerStr = obj.toLowerCase();
    if (lowerStr === 'true') return true;
    if (lowerStr === 'false') return false;
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(convertStringBooleans);
  }

  if (typeof obj === 'object') {
    const converted: any = {};
    for (const [key, value] of Object.entries(obj)) {
      converted[key] = convertStringBooleans(value);
    }
    return converted;
  }

  return obj;
}

/**
 * Zod preprocessor for converting string booleans to actual booleans
 */
const booleanPreprocessor = (val: any) => {
  if (typeof val === 'string') {
    const lowerStr = val.toLowerCase();
    if (lowerStr === 'true') return true;
    if (lowerStr === 'false') return false;
  }
  return val;
};

/**
 * Helper to create a boolean schema with string boolean preprocessing
 */
const booleanWithStringConversion = () => z.preprocess(booleanPreprocessor, z.boolean());

async function getActiveTabId(): Promise<number | undefined> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

function parseScreenshotDataUrl(dataUrl: string): { data: string; mediaType: string } {
  const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl);

  if (!match) {
    return {
      data: dataUrl,
      mediaType: 'image/png',
    };
  }

  return {
    mediaType: match[1] || 'image/png',
    data: match[2],
  };
}

function createScreenshotModelOutput(output: ScreenshotToolOutput) {
  if (!output.success) {
    return {
      type: 'json' as const,
      value: output,
    };
  }

  const { data, mediaType } = parseScreenshotDataUrl(output.dataUrl);

  return {
    type: 'content' as const,
    value: [
      {
        type: 'text' as const,
        text: output.fullPage
          ? 'Screenshot captured from the full browser page.'
          : 'Screenshot captured from the browser viewport.',
      },
      {
        type: 'image-data' as const,
        data,
        mediaType,
      },
    ],
  };
}

/**
 * Execute a function in the content script context
 */
async function executeContentScriptFunction(
  functionName: string,
  args: any,
  context: ToolExecutionContext = {},
): Promise<ContentScriptFunctionResponse> {
  const operationId = `tool-${functionName}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  try {
    backgroundLogger.debug('Tool execution started', {
      operationId,
      functionName,
      args,
    });

    const targetTabId = context.tabId ?? (await getActiveTabId());

    if (!targetTabId) {
      throw new Error('No active tab found');
    }

    // Convert string booleans to actual booleans to handle LLM parameter issues
    const convertedArgs = convertStringBooleans(args);

    const message: ContentScriptFunctionRequest = {
      type: 'EXECUTE_FUNCTION',
      function: functionName,
      arguments: convertedArgs,
    };

    backgroundLogger.debug('Sending message to content script', {
      operationId,
      tabId: targetTabId,
      message,
    });

    const response = (await browser.tabs.sendMessage(
      targetTabId,
      message,
    )) as ContentScriptFunctionResponse;

    if (!response.success) {
      backgroundLogger.error('Tool execution failed', {
        operationId,
        functionName,
        error: response.error,
      });
      throw new Error(response.error || `Failed to execute ${functionName}`);
    }

    backgroundLogger.info('Tool execution completed successfully', {
      operationId,
      functionName,
      hasResult: !!response.result,
      resultType: typeof response.result,
    });

    return response;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    backgroundLogger.error('Tool execution error', {
      operationId,
      functionName,
      error: errorMessage,
      args,
    });

    backgroundLogger.error(`Error executing content script function ${functionName}`, {
      functionName,
      error,
      args,
    });

    // Provide more specific error information for debugging
    if (errorMessage.includes('not found')) {
      backgroundLogger.warn(
        `Tool '${functionName}' is not implemented in the content script. Check if it needs to be added to the llm-helper.ts interface and content script switch statement.`,
        { functionName },
      );
    }

    return {
      success: false,
      error: errorMessage,
    };
  }
}

/**
 * Execute a function and apply global response truncation
 */
async function executeWithTruncation(
  functionName: string,
  args: any,
  customPageSize?: number,
  context: ToolExecutionContext = {},
): Promise<any> {
  const result = await executeContentScriptFunction(functionName, args, context);

  if (!result.success) {
    return result; // Return errors without truncation
  }

  // Apply global truncation to the result
  const truncationResult = responseManager.truncateResponse(
    result.result,
    functionName,
    customPageSize,
  );

  const response = {
    success: true,
    result: truncationResult.content,
  };

  // Only include pagination metadata if there are multiple pages
  if (truncationResult.totalPages > 1) {
    (response as any)._meta = {
      isTruncated: truncationResult.isTruncated,
      originalLength: truncationResult.originalLength,
      currentPage: truncationResult.currentPage,
      totalPages: truncationResult.totalPages,
      hasMore: truncationResult.hasMore,
      responseId: truncationResult.responseId,
    };
  }

  return response;
}

function createScreenshotTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Capture a screenshot of the current page. Use this to see what the user is looking at or to analyze visual content.',
    inputSchema: z.object({
      fullPage: booleanWithStringConversion()
        .optional()
        .default(false)
        .describe('Whether to capture the full page (true) or just the visible viewport (false)'),
    }),
    execute: async ({ fullPage }): Promise<ScreenshotToolOutput> => {
      try {
        const targetTabId = context.tabId ?? (await getActiveTabId());

        if (!targetTabId) {
          throw new Error('No active tab found');
        }

        if (context.tabId) {
          await browser.tabs.update(context.tabId, { active: true });
        }

        // Capture screenshot using browser API
        const dataUrl = await browser.tabs.captureVisibleTab(undefined, {
          format: 'png',
          quality: 90,
        });

        return {
          type: 'screenshot',
          success: true,
          dataUrl,
          timestamp: Date.now(),
          fullPage,
        };
      } catch (error) {
        backgroundLogger.error('Screenshot capture error', { error, fullPage });
        return {
          type: 'screenshot',
          success: false,
          error: error instanceof Error ? error.message : 'Screenshot capture failed',
        };
      }
    },
    toModelOutput: ({ output }) => createScreenshotModelOutput(output),
  });
}

function createFindElementsTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Find elements on the current page by text pattern or CSS selector. Returns details about matching elements including their text content, attributes, and position.',
    inputSchema: z.object({
      pattern: z
        .string()
        .describe(
          'Text pattern to search for or CSS selector (e.g., "button", ".class-name", "#id", or "download" for text search)',
        ),
      options: z
        .object({
          limit: z.number().optional().default(10).describe('Maximum number of elements to return'),
          includeHidden: booleanWithStringConversion()
            .optional()
            .default(false)
            .describe('Whether to include hidden elements'),
          searchType: z
            .enum(['text', 'selector', 'auto'])
            .optional()
            .default('auto')
            .describe(
              'Type of search: text (search by text content), selector (CSS selector), auto (detect automatically)',
            ),
        })
        .optional(),
    }),
    execute: async ({ pattern, options = {} }) => {
      const result = await executeWithTruncation(
        'find',
        {
          pattern,
          options: {
            limit: options?.limit ?? 10,
            includeHidden: options?.includeHidden ?? false,
            searchType: options?.searchType ?? 'auto',
          },
        },
        undefined,
        context,
      );

      return result.success ? result : { error: result.error };
    },
  });
}

function createExtractTextTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Extract text content from the page. Can extract from specific elements using selectors or get all text content.',
    inputSchema: z.object({
      selector: z
        .string()
        .optional()
        .describe(
          'CSS selector to extract text from specific elements. If not provided, extracts all page text.',
        ),
      options: z
        .object({
          includeLinks: booleanWithStringConversion()
            .optional()
            .default(true)
            .describe('Whether to include link text'),
          includeButtons: booleanWithStringConversion()
            .optional()
            .default(true)
            .describe('Whether to include button text'),
          maxLength: z
            .number()
            .optional()
            .default(5000)
            .describe('Maximum length of extracted text'),
          format: z
            .enum(['plain', 'structured'])
            .optional()
            .default('plain')
            .describe('Format of output: plain (simple text) or structured (with element types)'),
        })
        .optional(),
    }),
    execute: async ({ selector, options = {} }) => {
      const customPageSize =
        options?.maxLength && options.maxLength !== 5000 ? options.maxLength : undefined;

      const result = await executeWithTruncation(
        'extract',
        {
          selector,
          options: {
            includeLinks: options?.includeLinks !== false,
            includeButtons: options?.includeButtons !== false,
            maxLength: options?.maxLength || 5000,
            format: options?.format || 'plain',
          },
        },
        customPageSize,
        context,
      );

      return result.success ? result : { error: result.error };
    },
  });
}

function createSummarizeTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Get a comprehensive summary of the current page including title, URL, main headings, key content, and important interactive elements.',
    inputSchema: z.object({
      includeMetadata: booleanWithStringConversion()
        .optional()
        .default(true)
        .describe('Whether to include page metadata (title, URL, description)'),
      includeHeadings: booleanWithStringConversion()
        .optional()
        .default(true)
        .describe('Whether to include page headings structure'),
      includeInteractiveElements: booleanWithStringConversion()
        .optional()
        .default(true)
        .describe('Whether to include buttons, forms, and links'),
      contentLength: z
        .enum(['brief', 'detailed'])
        .optional()
        .default('detailed')
        .describe('Level of detail in the summary'),
    }),
    execute: async ({
      includeMetadata = true,
      includeHeadings = true,
      includeInteractiveElements = true,
      contentLength = 'detailed',
    }) => {
      const result = await executeWithTruncation(
        'summary',
        {
          includeMetadata,
          includeHeadings,
          includeInteractiveElements,
          contentLength,
        },
        undefined,
        context,
      );

      return result.success ? result : { error: result.error };
    },
  });
}

function createClickTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Click on an element on the page. Useful for interacting with buttons, links, or other clickable elements.',
    inputSchema: z.object({
      selector: z.string().optional().describe('CSS selector of the element to click'),
      text: z
        .string()
        .optional()
        .describe('Text content of the element to click (alternative to selector)'),
      options: z
        .object({
          waitAfter: z
            .number()
            .optional()
            .default(1000)
            .describe('Milliseconds to wait after clicking'),
          scrollIntoView: booleanWithStringConversion()
            .optional()
            .default(true)
            .describe('Whether to scroll element into view before clicking'),
        })
        .optional(),
    }),
    execute: async ({ selector, text, options = {} }) => {
      if (!selector && !text) {
        return {
          success: false,
          error: 'Either selector or text must be provided',
        };
      }

      const result = await executeWithTruncation(
        'click',
        {
          selector,
          text,
          options: {
            waitAfter: options?.waitAfter || 1000,
            scrollIntoView: options?.scrollIntoView !== false,
          },
        },
        undefined,
        context,
      );

      if (!result.success) {
        return { error: result.error };
      }

      // Handle case where multiple elements were found
      if (
        typeof result.result === 'object' &&
        result.result.action === 'click' &&
        result.result.elements
      ) {
        const elements = result.result.elements;
        const searchText = result.result.searchText;

        // Create helpful guidance for each element
        const elementInstructions = elements
          .map((el: any, index: number) => {
            const elementType = el.tag;
            const elementText = el.text ? `"${el.text}"` : 'no text';
            const classes = el.classes ? ` with classes "${el.classes}"` : '';

            return `${index + 1}. ${elementType} element (${elementText})${classes}\n   Use: click(selector: "${el.selector}")`;
          })
          .join('\n');

        return {
          success: true,
          result: `Multiple elements found containing "${searchText}". Please choose one:\n\n${elementInstructions}`,
          elements: result.result.elements,
          total: result.result.total,
        };
      }

      return result;
    },
  });
}

function createTypeTool(context: ToolExecutionContext = {}) {
  return tool({
    description: 'Type text into an input field, textarea, or other editable element on the page.',
    inputSchema: z.object({
      selector: z.string().min(1).describe('CSS selector of the input element'),
      text: z.string().describe('Text to type into the element'),
      options: z
        .object({
          clear: booleanWithStringConversion()
            .optional()
            .default(true)
            .describe('Whether to clear existing content before typing'),
          delay: z
            .number()
            .optional()
            .default(10)
            .describe('Delay between keystrokes in milliseconds'),
          pressEnter: booleanWithStringConversion()
            .optional()
            .default(false)
            .describe('Whether to press Enter after typing'),
        })
        .optional(),
    }),
    execute: async ({ selector, text, options = {} }) => {
      const result = await executeWithTruncation(
        'type',
        {
          selector,
          text,
          options: {
            clear: options?.clear !== false,
            delay: options?.delay || 100,
            pressEnter: options?.pressEnter || false,
          },
        },
        undefined,
        context,
      );

      return result.success ? result : { error: result.error };
    },
  });
}

function createSelectTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Select an option in a dropdown by value, visible label, or zero-based index. Use this for select elements instead of type.',
    inputSchema: z.object({
      selector: z.string().min(1).describe('CSS selector of the select element'),
      value: z.string().optional().describe('Option value to select'),
      label: z.string().optional().describe('Visible option label to select'),
      options: z
        .object({
          index: z.number().optional().describe('Zero-based option index to select'),
          match: z
            .enum(['exact', 'contains'])
            .optional()
            .default('exact')
            .describe('How to match the visible option label'),
        })
        .optional(),
    }),
    execute: async ({ selector, value, label, options = {} }) => {
      const result = await executeWithTruncation(
        'select',
        {
          selector,
          value,
          label,
          options: {
            index: options?.index,
            match: options?.match ?? 'exact',
          },
        },
        undefined,
        context,
      );

      return result.success ? result : { error: result.error };
    },
  });
}

function createFormMapTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Inspect forms and fields on the current page. Returns labels, required flags, values, dropdown options, submit controls, and submit-control risk.',
    inputSchema: z.object({
      selector: z
        .string()
        .optional()
        .describe('Optional CSS selector to limit inspection to one section or form'),
    }),
    execute: async ({ selector }) => {
      const result = await executeWithTruncation('formMap', { selector }, undefined, context);

      return result.success ? result : { error: result.error };
    },
  });
}

function createGetResponsePageTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Get a specific page of a previously truncated tool response. Use this when a tool result shows it was truncated and you need to see more content. The response will include pagination metadata.',
    inputSchema: z.object({
      responseId: z.string().describe('The response ID from the truncated result metadata'),
      page: z.number().min(1).describe('The page number to retrieve (starting from 1)'),
    }),
    execute: async ({ responseId, page }) => {
      try {
        // Execute through content script function handler to ensure proper message routing
        const result = await executeContentScriptFunction(
          'getResponsePage',
          { responseId, page },
          context,
        );

        if (!result.success) {
          return {
            success: false,
            error: result.error || 'Failed to retrieve page',
          };
        }

        return {
          success: true,
          result: result.result,
          _meta: (result as any)._meta,
        };
      } catch (error) {
        backgroundLogger.error('Error getting response page', { error });
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Failed to get response page',
        };
      }
    },
  });
}

export const screenshotTool = createScreenshotTool();
export const findElementsTool = createFindElementsTool();
export const extractTextTool = createExtractTextTool();
export const summarizeTool = createSummarizeTool();
export const clickTool = createClickTool();
export const typeTool = createTypeTool();
export const selectTool = createSelectTool();
export const formMapTool = createFormMapTool();
export const getResponsePageTool = createGetResponsePageTool();

/**
 * Collection of all available tools
 * This object is used by the AI SDK to provide tools to the LLM
 */
export const availableTools = {
  screenshot: screenshotTool,
  find: findElementsTool,
  extract: extractTextTool,
  summary: summarizeTool,
  click: clickTool,
  type: typeTool,
  select: selectTool,
  formMap: formMapTool,
  getResponsePage: getResponsePageTool,
};

/**
 * Stable UI metadata for manual tool controls.
 *
 * Keep this explicit so GET_TOOL_METADATA does not need to inspect Zod private
 * internals during normal operation.
 */
export const availableToolMetadata = {
  screenshot: {
    name: 'screenshot',
    description:
      'Capture a screenshot of the current page. Use this to see what the user is looking at or to analyze visual content.',
    parameters: [
      {
        name: 'fullPage',
        type: 'boolean',
        required: false,
        defaultValue: false,
        description: 'Whether to capture the full page (true) or just the visible viewport (false)',
      },
    ],
  },
  find: {
    name: 'find',
    description:
      'Find elements on the current page by text pattern or CSS selector. Returns details about matching elements including their text content, attributes, and position.',
    parameters: [
      {
        name: 'pattern',
        type: 'string',
        required: true,
        description:
          'Text pattern to search for or CSS selector (e.g., "button", ".class-name", "#id", or "download" for text search)',
      },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          {
            name: 'limit',
            type: 'number',
            required: false,
            defaultValue: 10,
            description: 'Maximum number of elements to return',
          },
          {
            name: 'includeHidden',
            type: 'boolean',
            required: false,
            defaultValue: false,
            description: 'Whether to include hidden elements',
          },
          {
            name: 'searchType',
            type: 'enum',
            required: false,
            defaultValue: 'auto',
            enumValues: ['text', 'selector', 'auto'],
            description:
              'Type of search: text (search by text content), selector (CSS selector), auto (detect automatically)',
          },
        ],
      },
    ],
  },
  extract: {
    name: 'extract',
    description:
      'Extract text content from the page. Can extract from specific elements using selectors or get all text content.',
    parameters: [
      {
        name: 'selector',
        type: 'string',
        required: false,
        description:
          'CSS selector to extract text from specific elements. If not provided, extracts all page text.',
      },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          {
            name: 'includeLinks',
            type: 'boolean',
            required: false,
            defaultValue: true,
            description: 'Whether to include link text',
          },
          {
            name: 'includeButtons',
            type: 'boolean',
            required: false,
            defaultValue: true,
            description: 'Whether to include button text',
          },
          {
            name: 'maxLength',
            type: 'number',
            required: false,
            defaultValue: 5000,
            description: 'Maximum length of extracted text',
          },
          {
            name: 'format',
            type: 'enum',
            required: false,
            defaultValue: 'plain',
            enumValues: ['plain', 'structured'],
            description: 'Format of output: plain (simple text) or structured (with element types)',
          },
        ],
      },
    ],
  },
  summary: {
    name: 'summary',
    description:
      'Get a comprehensive summary of the current page including title, URL, main headings, key content, and important interactive elements.',
    parameters: [
      {
        name: 'includeMetadata',
        type: 'boolean',
        required: false,
        defaultValue: true,
        description: 'Whether to include page metadata (title, URL, description)',
      },
      {
        name: 'includeHeadings',
        type: 'boolean',
        required: false,
        defaultValue: true,
        description: 'Whether to include page headings structure',
      },
      {
        name: 'includeInteractiveElements',
        type: 'boolean',
        required: false,
        defaultValue: true,
        description: 'Whether to include buttons, forms, and links',
      },
      {
        name: 'contentLength',
        type: 'enum',
        required: false,
        defaultValue: 'detailed',
        enumValues: ['brief', 'detailed'],
        description: 'Level of detail in the summary',
      },
    ],
  },
  click: {
    name: 'click',
    description:
      'Click on an element on the page. Useful for interacting with buttons, links, or other clickable elements.',
    parameters: [
      {
        name: 'selector',
        type: 'string',
        required: false,
        description: 'CSS selector of the element to click',
      },
      {
        name: 'text',
        type: 'string',
        required: false,
        description: 'Text content of the element to click (alternative to selector)',
      },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          {
            name: 'waitAfter',
            type: 'number',
            required: false,
            defaultValue: 1000,
            description: 'Milliseconds to wait after clicking',
          },
          {
            name: 'scrollIntoView',
            type: 'boolean',
            required: false,
            defaultValue: true,
            description: 'Whether to scroll element into view before clicking',
          },
        ],
      },
    ],
  },
  type: {
    name: 'type',
    description: 'Type text into an input field, textarea, or other editable element on the page.',
    parameters: [
      {
        name: 'selector',
        type: 'string',
        required: true,
        description: 'CSS selector of the input element',
      },
      {
        name: 'text',
        type: 'string',
        required: true,
        description: 'Text to type into the element',
      },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          {
            name: 'clear',
            type: 'boolean',
            required: false,
            defaultValue: true,
            description: 'Whether to clear existing content before typing',
          },
          {
            name: 'delay',
            type: 'number',
            required: false,
            defaultValue: 10,
            description: 'Delay between keystrokes in milliseconds',
          },
          {
            name: 'pressEnter',
            type: 'boolean',
            required: false,
            defaultValue: false,
            description: 'Whether to press Enter after typing',
          },
        ],
      },
    ],
  },
  select: {
    name: 'select',
    description:
      'Select an option in a dropdown by value, visible label, or zero-based index. Use this for select elements instead of type.',
    parameters: [
      {
        name: 'selector',
        type: 'string',
        required: true,
        description: 'CSS selector of the select element',
      },
      {
        name: 'value',
        type: 'string',
        required: false,
        description: 'Option value to select',
      },
      {
        name: 'label',
        type: 'string',
        required: false,
        description: 'Visible option label to select',
      },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          {
            name: 'index',
            type: 'number',
            required: false,
            description: 'Zero-based option index to select',
          },
          {
            name: 'match',
            type: 'enum',
            required: false,
            defaultValue: 'exact',
            enumValues: ['exact', 'contains'],
            description: 'How to match the visible option label',
          },
        ],
      },
    ],
  },
  formMap: {
    name: 'formMap',
    description:
      'Inspect forms and fields on the current page. Returns labels, required flags, values, dropdown options, submit controls, and submit-control risk.',
    parameters: [
      {
        name: 'selector',
        type: 'string',
        required: false,
        description: 'Optional CSS selector to limit inspection to one section or form',
      },
    ],
  },
  getResponsePage: {
    name: 'getResponsePage',
    description:
      'Get a specific page of a previously truncated tool response. Use this when a tool result shows it was truncated and you need to see more content. The response will include pagination metadata.',
    parameters: [
      {
        name: 'responseId',
        type: 'string',
        required: true,
        description: 'The response ID from the truncated result metadata',
      },
      {
        name: 'page',
        type: 'number',
        required: true,
        description: 'The page number to retrieve (starting from 1)',
      },
    ],
  },
} satisfies Record<keyof typeof availableTools, ToolMetadata>;

/**
 * Get tools based on configuration
 * Allows enabling/disabling specific tool categories
 */
export function getConfiguredTools(
  config: {
    enableScreenshot?: boolean;
    enablePageInteraction?: boolean;
    enableTextExtraction?: boolean;
  } = {},
  targetTabId?: number,
): Record<string, any> {
  const {
    enableScreenshot = true,
    enablePageInteraction = true,
    enableTextExtraction = true,
  } = config;

  const tools: Record<string, any> = {};
  const context: ToolExecutionContext = { tabId: targetTabId };

  if (enableScreenshot) {
    tools.screenshot = createScreenshotTool(context);
  }

  if (enableTextExtraction) {
    tools.find = createFindElementsTool(context);
    tools.extract = createExtractTextTool(context);
    tools.summary = createSummarizeTool(context);
    tools.formMap = createFormMapTool(context);
  }

  if (enablePageInteraction) {
    tools.click = createClickTool(context);
    tools.type = createTypeTool(context);
    tools.select = createSelectTool(context);
  }

  // Always include pagination tool since it's needed for managing truncated responses
  tools.getResponsePage = createGetResponsePageTool(context);

  return tools;
}

/**
 * Get tools based on extension settings
 * Uses the extension configuration to determine which tools to enable
 */
export function getToolsForSettings(
  settings: {
    toolsEnabled: boolean;
    screenshotToolEnabled: boolean;
  },
  targetTabId?: number,
): Record<string, any> {
  if (!settings.toolsEnabled) {
    return {};
  }

  return getConfiguredTools(
    {
      enableScreenshot: settings.screenshotToolEnabled,
      enablePageInteraction: true,
      enableTextExtraction: true,
    },
    targetTabId,
  );
}
