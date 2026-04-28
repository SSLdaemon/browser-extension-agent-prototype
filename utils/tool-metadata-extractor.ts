import { z } from 'zod/v3';
import { availableToolMetadata, availableTools } from './ai-tools';
import { createLogger } from './debug-logger';
import type { ParameterDefinition, ToolMetadata } from './types';

type ToolDefinitionMap = Record<string, unknown>;
type ToolMetadataMap = Partial<Record<string, ToolMetadata>>;

type ZodV3Def = {
  typeName?: unknown;
  description?: unknown;
  innerType?: unknown;
  schema?: unknown;
  values?: unknown;
  shape?: unknown;
  defaultValue?: unknown;
};

type SchemaWithParse = {
  parse: (args: unknown) => unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function getToolDescription(toolName: string, toolDefinition: unknown): string {
  if (isRecord(toolDefinition) && typeof toolDefinition.description === 'string') {
    return toolDefinition.description;
  }

  return `Execute ${toolName} tool`;
}

function getToolInputSchema(toolDefinition: unknown): unknown {
  return isRecord(toolDefinition) ? toolDefinition.inputSchema : undefined;
}

function hasParse(schema: unknown): schema is SchemaWithParse {
  return isRecord(schema) && typeof schema.parse === 'function';
}

function getZodV3Def(schema: unknown): ZodV3Def | undefined {
  if (!isRecord(schema)) return undefined;

  try {
    const def = (schema as { _def?: unknown })._def;
    return isRecord(def) ? (def as ZodV3Def) : undefined;
  } catch {
    return undefined;
  }
}

function getZodV3TypeName(schema: unknown): string | undefined {
  const typeName = getZodV3Def(schema)?.typeName;
  return typeof typeName === 'string' ? typeName : undefined;
}

function getZodV3Description(schema: unknown): string | undefined {
  if (isRecord(schema) && typeof schema.description === 'string') {
    return schema.description;
  }

  const description = getZodV3Def(schema)?.description;
  return typeof description === 'string' ? description : undefined;
}

function getZodV3InnerSchema(schema: unknown): unknown {
  return getZodV3Def(schema)?.innerType;
}

function getZodV3EffectSchema(schema: unknown): unknown {
  return getZodV3Def(schema)?.schema;
}

function getZodV3DefaultValue(schema: unknown): unknown {
  const defaultValue = getZodV3Def(schema)?.defaultValue;

  if (typeof defaultValue === 'function') {
    return (defaultValue as () => unknown)();
  }

  return defaultValue;
}

function getZodV3EnumValues(schema: unknown): string[] | undefined {
  const values = getZodV3Def(schema)?.values;
  return Array.isArray(values) && values.every((value) => typeof value === 'string')
    ? values
    : undefined;
}

function getZodV3ObjectShape(schema: unknown): Record<string, unknown> | undefined {
  const shape = getZodV3Def(schema)?.shape;

  try {
    const resolvedShape = typeof shape === 'function' ? (shape as () => unknown)() : shape;
    return isRecord(resolvedShape) ? resolvedShape : undefined;
  } catch {
    return undefined;
  }
}

function isZodV3Optional(schema: unknown): boolean {
  return getZodV3TypeName(schema) === 'ZodOptional';
}

function cloneParameterDefinition(parameter: ParameterDefinition): ParameterDefinition {
  const clone: ParameterDefinition = { ...parameter };

  if (parameter.enumValues) {
    clone.enumValues = [...parameter.enumValues];
  }

  if (parameter.properties) {
    clone.properties = parameter.properties.map(cloneParameterDefinition);
  }

  return clone;
}

function cloneToolMetadata(metadata: ToolMetadata): ToolMetadata {
  return {
    ...metadata,
    parameters: metadata.parameters.map(cloneParameterDefinition),
  };
}

/**
 * Extract metadata from Zod schema definitions
 */
function extractZodSchemaInfo(
  schema: unknown,
  name: string = '',
  required: boolean = true,
): ParameterDefinition {
  const typeName = getZodV3TypeName(schema);

  // Handle optional schemas
  if (typeName === 'ZodOptional') {
    return extractZodSchemaInfo(getZodV3InnerSchema(schema), name, false);
  }

  // Handle default values
  if (typeName === 'ZodDefault') {
    const inner = extractZodSchemaInfo(getZodV3InnerSchema(schema), name, required);
    inner.defaultValue = getZodV3DefaultValue(schema);
    inner.description ??= getZodV3Description(schema);
    return inner;
  }

  // Handle preprocessed schemas (like our boolean conversion)
  if (typeName === 'ZodEffects') {
    const inner = extractZodSchemaInfo(getZodV3EffectSchema(schema), name, required);
    inner.description ??= getZodV3Description(schema);
    return inner;
  }

  const baseParam: ParameterDefinition = {
    name,
    type: 'string',
    required,
    description: getZodV3Description(schema),
  };

  switch (typeName) {
    case 'ZodString':
      baseParam.type = 'string';
      break;

    case 'ZodNumber':
      baseParam.type = 'number';
      break;

    case 'ZodBoolean':
      baseParam.type = 'boolean';
      break;

    case 'ZodEnum':
      baseParam.type = 'enum';
      baseParam.enumValues = getZodV3EnumValues(schema);
      break;

    case 'ZodObject': {
      baseParam.type = 'object';
      baseParam.properties = [];

      const shape = getZodV3ObjectShape(schema);
      if (!shape) break;

      for (const [key, value] of Object.entries(shape)) {
        baseParam.properties.push(extractZodSchemaInfo(value, key, !isZodV3Optional(value)));
      }
      break;
    }

    default:
      // Fallback to string for unknown types
      baseParam.type = 'string';
      break;
  }

  return baseParam;
}

/**
 * Extract metadata from a set of AI SDK tools.
 *
 * Explicit metadata is preferred so normal GET_TOOL_METADATA handling avoids
 * Zod private internals. The Zod v3 compatibility path is retained as a
 * guarded fallback for unannotated tools.
 */
export function extractToolsMetadataFromDefinitions(
  toolDefinitions: ToolDefinitionMap,
  explicitMetadata: ToolMetadataMap = {},
): ToolMetadata[] {
  const logger = createLogger('background');
  const toolsMetadata: ToolMetadata[] = [];

  for (const [toolName, toolDefinition] of Object.entries(toolDefinitions)) {
    try {
      const explicitToolMetadata = explicitMetadata[toolName];
      if (explicitToolMetadata) {
        toolsMetadata.push(cloneToolMetadata(explicitToolMetadata));
        continue;
      }

      const metadata: ToolMetadata = {
        name: toolName,
        description: getToolDescription(toolName, toolDefinition),
        parameters: [],
      };

      const inputSchema = getToolInputSchema(toolDefinition);
      const shape = getZodV3ObjectShape(inputSchema);

      if (shape) {
        for (const [paramName, paramSchema] of Object.entries(shape)) {
          metadata.parameters.push(
            extractZodSchemaInfo(paramSchema, paramName, !isZodV3Optional(paramSchema)),
          );
        }
      }

      toolsMetadata.push(metadata);
    } catch (error) {
      logger.warn(`Failed to extract metadata for tool ${toolName}`, { toolName, error });

      // Fallback metadata
      toolsMetadata.push({
        name: toolName,
        description: `Execute ${toolName} tool`,
        parameters: [],
      });
    }
  }

  return toolsMetadata;
}

/**
 * Extract metadata from all available AI SDK tools
 */
export function extractToolsMetadata(): ToolMetadata[] {
  return extractToolsMetadataFromDefinitions(availableTools, availableToolMetadata);
}

/**
 * Get metadata for a specific tool
 */
export function getToolMetadata(toolName: string): ToolMetadata | undefined {
  return extractToolsMetadata().find((tool) => tool.name === toolName);
}

/**
 * Validate tool arguments against schema
 */
export function validateToolArguments(
  toolName: string,
  args: unknown,
): { valid: boolean; errors: string[] } {
  try {
    const tool = availableTools[toolName as keyof typeof availableTools];
    if (!tool) {
      return { valid: false, errors: [`Tool ${toolName} not found`] };
    }

    const inputSchema = getToolInputSchema(tool);
    if (hasParse(inputSchema)) {
      inputSchema.parse(args);
    }

    return { valid: true, errors: [] };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        valid: false,
        errors: error.errors.map((err) => `${err.path.join('.')}: ${err.message}`),
      };
    }

    return {
      valid: false,
      errors: [error instanceof Error ? error.message : 'Unknown validation error'],
    };
  }
}
