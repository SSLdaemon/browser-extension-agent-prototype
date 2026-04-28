import type { ParameterDefinition } from './types';

function isPresentManualValue(value: unknown, parameter: ParameterDefinition): boolean {
  if (value === undefined || value === null) {
    return parameter.required;
  }

  if (typeof value === 'string' && value.length === 0) {
    return parameter.required;
  }

  if (typeof value === 'number' && Number.isNaN(value)) {
    return parameter.required;
  }

  return true;
}

export function buildManualToolArguments(
  flatData: Record<string, unknown>,
  parameters: ParameterDefinition[],
  prefix: string = '',
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const parameter of parameters) {
    const key = prefix ? `${prefix}.${parameter.name}` : parameter.name;

    if (parameter.type === 'object') {
      const child = buildManualToolArguments(flatData, parameter.properties || [], key);
      if (Object.keys(child).length > 0 || parameter.required) {
        result[parameter.name] = child;
      }
      continue;
    }

    const value = flatData[key];
    if (isPresentManualValue(value, parameter)) {
      result[parameter.name] = value;
    }
  }

  return result;
}

export function initializeManualToolFormData(
  parameters: ParameterDefinition[],
  target: Record<string, unknown>,
  prefix: string = '',
): void {
  for (const parameter of parameters) {
    const key = prefix ? `${prefix}.${parameter.name}` : parameter.name;

    if (parameter.defaultValue !== undefined) {
      target[key] = parameter.defaultValue;
      continue;
    }

    if (!parameter.required) {
      if (parameter.type === 'object' && parameter.properties) {
        initializeManualToolFormData(parameter.properties, target, key);
      }
      continue;
    }

    if (parameter.type === 'boolean') {
      target[key] = false;
    } else if (parameter.type === 'number') {
      target[key] = 0;
    } else if (parameter.type === 'object' && parameter.properties) {
      initializeManualToolFormData(parameter.properties, target, key);
    } else {
      target[key] = '';
    }
  }
}
