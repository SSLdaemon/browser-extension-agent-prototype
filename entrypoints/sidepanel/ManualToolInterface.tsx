import type React from 'react';
import { useCallback, useEffect, useId, useState } from 'react';
import browser from 'webextension-polyfill';
import {
  buildManualToolArguments,
  initializeManualToolFormData,
} from '~/utils/manual-tool-arguments';
import {
  createStableId,
  type MessageFromSidebar,
  type MessageToSidebar,
  type ParameterDefinition,
  type ToolMetadata,
} from '~/utils/types';

interface ManualToolInterfaceProps {
  onExecuteTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  isExecuting?: boolean;
}

type JsonRecord = Record<string, unknown>;

interface LastExecution {
  toolName: string;
  output?: unknown;
  error?: string;
}

const outputStyles = {
  panel: {
    backgroundColor: '#fffaf2',
    border: '1px solid #d7d0c5',
    borderRadius: '8px',
    color: '#172027',
    marginTop: '8px',
    padding: '10px',
  },
  approvalPanel: {
    backgroundColor: '#fff0e7',
    border: '2px solid #d97d4f',
    borderRadius: '8px',
    boxShadow: 'inset 4px 0 0 #c56b45',
    color: '#642d19',
    marginTop: '8px',
    padding: '10px 10px 10px 12px',
  },
  titleRow: {
    alignItems: 'flex-start',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    justifyContent: 'space-between',
  },
  muted: {
    color: '#61707a',
    fontSize: '0.82em',
  },
  code: {
    backgroundColor: '#dff9f2',
    border: '1px solid #9bd7c9',
    borderRadius: '4px',
    color: '#075145',
    display: 'inline-block',
    fontFamily: '"Monaco", "Menlo", "Ubuntu Mono", monospace',
    fontSize: '0.82em',
    maxWidth: '100%',
    overflowWrap: 'anywhere',
    padding: '1px 4px',
  },
  badge: {
    border: '1px solid rgba(23, 32, 39, 0.18)',
    borderRadius: '999px',
    display: 'inline-block',
    fontSize: '0.74em',
    fontWeight: 700,
    lineHeight: 1.2,
    padding: '2px 6px',
    textTransform: 'uppercase',
  },
  section: {
    borderTop: '1px solid #ece5d8',
    marginTop: '8px',
    paddingTop: '8px',
  },
  compactList: {
    display: 'grid',
    gap: '5px',
    marginTop: '6px',
  },
  compactRow: {
    backgroundColor: 'rgba(255, 250, 242, 0.62)',
    border: '1px solid rgba(215, 208, 197, 0.72)',
    borderRadius: '4px',
    padding: '6px 7px',
  },
  pre: {
    backgroundColor: '#ffffff',
    border: '1px solid #ece5d8',
    borderRadius: '4px',
    color: '#172027',
    margin: '6px 0 0',
    maxHeight: '180px',
    overflow: 'auto',
    padding: '6px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
} satisfies Record<string, React.CSSProperties>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (_error) {
    return value;
  }
}

function getDisplayValue(output: unknown): unknown {
  const parsedOutput = parseMaybeJson(output);

  if (isRecord(parsedOutput) && parsedOutput.approvalRequired === true) {
    return parsedOutput;
  }

  if (
    isRecord(parsedOutput) &&
    Array.isArray(parsedOutput.forms) &&
    Array.isArray(parsedOutput.unownedFields) &&
    typeof parsedOutput.pageTitle === 'string'
  ) {
    return parsedOutput;
  }

  if (isRecord(parsedOutput) && 'result' in parsedOutput) {
    const parsedResult = parseMaybeJson(parsedOutput.result);
    const siblingKeys = Object.keys(parsedOutput).filter((key) => key !== 'result');

    if (siblingKeys.length > 0) {
      return {
        ...parsedOutput,
        result: parsedResult,
      };
    }

    return parsedResult;
  }

  return parsedOutput;
}

function getStructuredResult(output: unknown): unknown {
  const parsedOutput = parseMaybeJson(output);

  if (isRecord(parsedOutput) && 'result' in parsedOutput) {
    return parseMaybeJson(parsedOutput.result);
  }

  return parseMaybeJson(parsedOutput);
}

function isApprovalRequiredResult(value: unknown): value is JsonRecord {
  const result = parseMaybeJson(value);
  return isRecord(result) && result.approvalRequired === true;
}

function isFormMapResult(value: unknown): value is JsonRecord {
  const result = parseMaybeJson(value);
  return (
    isRecord(result) &&
    Array.isArray(result.forms) &&
    Array.isArray(result.unownedFields) &&
    typeof result.pageTitle === 'string'
  );
}

function stringifyValue(value: unknown): string {
  if (value === undefined || value === null || value === '') {
    return '';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
}

function getRecordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function renderBadge(label: string, tone: 'neutral' | 'warning' | 'danger' = 'neutral') {
  const toneStyle =
    tone === 'danger'
      ? { backgroundColor: '#fff0e7', borderColor: '#d97d4f', color: '#642d19' }
      : tone === 'warning'
        ? { backgroundColor: '#fff7df', borderColor: '#e2c36f', color: '#6f4a08' }
        : { backgroundColor: '#dff9f2', borderColor: '#9bd7c9', color: '#075145' };

  return <span style={{ ...outputStyles.badge, ...toneStyle }}>{label}</span>;
}

function renderCode(value: unknown) {
  const text = stringifyValue(value);
  return text ? <code style={outputStyles.code}>{text}</code> : null;
}

function renderElementSummary(element: unknown) {
  if (!isRecord(element)) {
    return null;
  }

  const primary = stringifyValue(element.label) || stringifyValue(element.text) || 'Target element';

  return (
    <div style={outputStyles.compactRow}>
      <div>
        <strong>{primary}</strong>
      </div>
      <div style={outputStyles.muted}>
        {[stringifyValue(element.tag), stringifyValue(element.type), stringifyValue(element.name)]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {renderCode(element.selector)}
    </div>
  );
}

function renderField(field: JsonRecord, index: number) {
  const options = getRecordArray(field.options);
  const selectedOption = options.find((option) => option.selected === true);
  const label =
    stringifyValue(field.label) ||
    stringifyValue(field.text) ||
    stringifyValue(field.name) ||
    stringifyValue(field.selector) ||
    `Field ${index + 1}`;
  const flags = [
    stringifyValue(field.kind),
    field.required === true ? 'required' : '',
    field.disabled === true ? 'disabled' : '',
    field.readonly === true ? 'readonly' : '',
    field.visible === false ? 'hidden' : '',
    field.checked === true ? 'checked' : '',
  ].filter(Boolean);
  const selectedText = selectedOption
    ? stringifyValue(selectedOption.text) || stringifyValue(selectedOption.value)
    : '';
  const value = selectedText || stringifyValue(field.value);

  return (
    <div
      key={stringifyValue(field.selector) || `${label}-${index}`}
      style={outputStyles.compactRow}
    >
      <div style={outputStyles.titleRow}>
        <strong>{label}</strong>
        {flags.length > 0 && <span style={outputStyles.muted}>{flags.join(' · ')}</span>}
      </div>
      {value && <div style={outputStyles.muted}>Value: {value}</div>}
      {options.length > 0 && (
        <div style={outputStyles.muted}>
          Options: {options.length}
          {selectedText ? ` · selected ${selectedText}` : ''}
        </div>
      )}
      {renderCode(field.selector)}
    </div>
  );
}

function renderSubmitControl(control: JsonRecord, index: number) {
  const risk = stringifyValue(control.risk);
  const tone = risk === 'blocked' ? 'danger' : risk === 'approval_required' ? 'warning' : 'neutral';
  const label =
    stringifyValue(control.label) ||
    stringifyValue(control.text) ||
    stringifyValue(control.name) ||
    `Submit control ${index + 1}`;

  return (
    <div
      key={stringifyValue(control.selector) || `${label}-${index}`}
      style={outputStyles.compactRow}
    >
      <div style={outputStyles.titleRow}>
        <strong>{label}</strong>
        {risk && renderBadge(risk.replace(/_/g, ' '), tone)}
      </div>
      {stringifyValue(control.reason) && (
        <div style={outputStyles.muted}>{stringifyValue(control.reason)}</div>
      )}
      {renderCode(control.selector)}
    </div>
  );
}

function FormMapDisplay({ result }: { result: JsonRecord }) {
  const forms = getRecordArray(result.forms);
  const unownedFields = getRecordArray(result.unownedFields);
  const totalFields =
    forms.reduce((count, form) => count + getRecordArray(form.fields).length, 0) +
    unownedFields.length;

  return (
    <div style={outputStyles.panel}>
      <div style={outputStyles.titleRow}>
        <strong>Form Map</strong>
        <span style={outputStyles.muted}>
          {forms.length} forms · {totalFields} fields · {unownedFields.length} unowned
        </span>
      </div>
      <div style={outputStyles.muted}>{stringifyValue(result.pageTitle)}</div>
      {stringifyValue(result.url) && <div style={outputStyles.muted}>{renderCode(result.url)}</div>}
      {Number(result.redactedHiddenFieldCount) > 0 && (
        <div style={outputStyles.muted}>
          Hidden fields redacted: {String(result.redactedHiddenFieldCount)}
        </div>
      )}

      {forms.map((form, formIndex) => {
        const fields = getRecordArray(form.fields);
        const submitControls = getRecordArray(form.submitControls);
        const formLabel = stringifyValue(form.label) || `Form ${formIndex + 1}`;

        return (
          <section key={stringifyValue(form.selector) || formLabel} style={outputStyles.section}>
            <div style={outputStyles.titleRow}>
              <strong>{formLabel}</strong>
              <span style={outputStyles.muted}>
                {fields.length} fields · {submitControls.length} submit controls
              </span>
            </div>
            {renderCode(form.selector)}
            {fields.length > 0 && (
              <div style={outputStyles.compactList}>
                {fields.map((field, fieldIndex) => renderField(field, fieldIndex))}
              </div>
            )}
            {submitControls.length > 0 && (
              <div style={outputStyles.compactList}>
                {submitControls.map((control, controlIndex) =>
                  renderSubmitControl(control, controlIndex),
                )}
              </div>
            )}
          </section>
        );
      })}

      {unownedFields.length > 0 && (
        <section style={outputStyles.section}>
          <div style={outputStyles.titleRow}>
            <strong>Fields Outside Forms</strong>
            <span style={outputStyles.muted}>{unownedFields.length} fields</span>
          </div>
          <div style={outputStyles.compactList}>
            {unownedFields.map((field, fieldIndex) => renderField(field, fieldIndex))}
          </div>
        </section>
      )}
    </div>
  );
}

function ApprovalRequiredDisplay({ result }: { result: JsonRecord }) {
  const risk = stringifyValue(result.risk) || 'approval required';
  const action = stringifyValue(result.action) || 'action';

  return (
    <div style={outputStyles.approvalPanel}>
      <div style={outputStyles.titleRow}>
        <strong>Approval Required</strong>
        {renderBadge(risk.replace(/_/g, ' '), risk === 'blocked' ? 'danger' : 'warning')}
      </div>
      <div>
        Browser Agent stopped before <strong>{action}</strong>. Final authority remains with you.
      </div>
      {stringifyValue(result.reason) && <div>{stringifyValue(result.reason)}</div>}
      {renderCode(result.selector)}
      {renderElementSummary(result.element)}
      {stringifyValue(result.result) && (
        <div style={outputStyles.muted}>{stringifyValue(result.result)}</div>
      )}
    </div>
  );
}

export function ToolOutputDisplay({
  output,
  title = 'Tool Output',
}: {
  output: unknown;
  title?: string;
}) {
  const structuredResult = getStructuredResult(output);

  if (isApprovalRequiredResult(structuredResult)) {
    return <ApprovalRequiredDisplay result={structuredResult} />;
  }

  if (isFormMapResult(structuredResult)) {
    return <FormMapDisplay result={structuredResult} />;
  }

  const displayValue = getDisplayValue(output);

  return (
    <div style={outputStyles.panel}>
      <strong>{title}</strong>
      <pre style={outputStyles.pre}>
        <code>{JSON.stringify(displayValue, null, 2)}</code>
      </pre>
    </div>
  );
}

const ManualToolInterface: React.FC<ManualToolInterfaceProps> = ({
  onExecuteTool,
  isExecuting = false,
}) => {
  const selectId = useId();
  const [availableTools, setAvailableTools] = useState<ToolMetadata[]>([]);
  const [selectedTool, setSelectedTool] = useState<string>('');
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [lastExecution, setLastExecution] = useState<LastExecution | null>(null);

  const initializeFormData = useCallback(
    (params: ParameterDefinition[], target: Record<string, unknown>, prefix: string = '') => {
      initializeManualToolFormData(params, target, prefix);
    },
    [],
  );

  useEffect(() => {
    let isCancelled = false;

    const loadToolMetadata = async () => {
      const message: MessageFromSidebar = {
        type: 'GET_TOOL_METADATA',
        payload: null,
      };

      try {
        const response = (await browser.runtime.sendMessage(message)) as MessageToSidebar;
        if (isCancelled) return;

        if (response.type === 'TOOL_METADATA_RESPONSE') {
          const tools = response.payload.tools;
          setAvailableTools(tools);

          // Select first tool by default
          if (tools.length > 0) {
            setSelectedTool(tools[0].name);
          }
        } else {
          setValidationErrors(['Unable to load tool metadata']);
        }
      } catch (error) {
        if (!isCancelled) {
          setValidationErrors([
            error instanceof Error ? error.message : 'Unable to load tool metadata',
          ]);
        }
      }
    };

    loadToolMetadata();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    // Reset form when tool changes
    if (selectedTool) {
      const tool = availableTools.find((t) => t.name === selectedTool);
      if (tool) {
        const initialData: Record<string, unknown> = {};
        initializeFormData(tool.parameters, initialData);
        setFormData(initialData);
        setValidationErrors([]);
      }
    }
  }, [selectedTool, availableTools, initializeFormData]);

  const handleInputChange = (key: string, value: unknown) => {
    setFormData((prev) => ({
      ...prev,
      [key]: value,
    }));

    // Clear validation errors when user makes changes
    if (validationErrors.length > 0) {
      setValidationErrors([]);
    }
  };

  const handleExecute = async () => {
    if (!selectedTool) return;

    const tool = availableTools.find((candidate) => candidate.name === selectedTool);
    const args = tool ? buildManualToolArguments(formData, tool.parameters) : {};
    const validationErrors = tool ? validateToolArguments(tool, args) : ['Tool metadata not found'];
    if (validationErrors.length > 0) {
      setValidationErrors(validationErrors);
      return;
    }

    setValidationErrors([]);
    setLastExecution(null);

    try {
      const output = await onExecuteTool(selectedTool, args);
      setLastExecution({ toolName: selectedTool, output });
    } catch (error) {
      setLastExecution({
        toolName: selectedTool,
        error: error instanceof Error ? error.message : 'Tool execution failed',
      });
    }
  };

  const validateToolArguments = (tool: ToolMetadata, args: Record<string, unknown>): string[] => {
    return validateParameters(tool.parameters, args);
  };

  const validateParameters = (
    params: ParameterDefinition[],
    values: Record<string, unknown>,
    prefix: string = '',
  ): string[] => {
    const errors: string[] = [];

    for (const param of params) {
      const value = values[param.name];
      const path = prefix ? `${prefix}.${param.name}` : param.name;

      if (value === undefined || value === null || value === '') {
        if (param.required) {
          errors.push(`${path}: required`);
        }
        continue;
      }

      switch (param.type) {
        case 'boolean':
          if (typeof value !== 'boolean') {
            errors.push(`${path}: must be a boolean`);
          }
          break;
        case 'number':
          if (typeof value !== 'number' || Number.isNaN(value)) {
            errors.push(`${path}: must be a number`);
          }
          break;
        case 'enum':
          if (
            typeof value !== 'string' ||
            (param.enumValues && !param.enumValues.includes(value))
          ) {
            errors.push(`${path}: must be one of ${param.enumValues?.join(', ') || 'the options'}`);
          }
          break;
        case 'object':
          if (typeof value !== 'object' || Array.isArray(value)) {
            errors.push(`${path}: must be an object`);
          } else if (param.properties) {
            errors.push(
              ...validateParameters(param.properties, value as Record<string, unknown>, path),
            );
          }
          break;
        default:
          if (typeof value !== 'string') {
            errors.push(`${path}: must be a string`);
          }
          break;
      }
    }

    return errors;
  };

  const renderFormField = (param: ParameterDefinition, prefix: string = ''): React.ReactNode => {
    const key = prefix ? `${prefix}.${param.name}` : param.name;
    const value = formData[key] ?? '';

    const fieldId = `field-${key}`;

    const renderField = () => {
      switch (param.type) {
        case 'boolean':
          return (
            <label className="tool-checkbox">
              <input
                id={fieldId}
                type="checkbox"
                checked={value === true}
                onChange={(e) => handleInputChange(key, e.target.checked)}
                disabled={isExecuting}
              />
              <span className="checkmark"></span>
              {param.name}
              {!param.required && <span className="optional"> (optional)</span>}
            </label>
          );

        case 'number':
          return (
            <div className="tool-field">
              <label htmlFor={fieldId} className="tool-label">
                {param.name}
                {!param.required && <span className="optional"> (optional)</span>}
              </label>
              <input
                id={fieldId}
                type="number"
                className="tool-input"
                value={typeof value === 'number' ? value : ''}
                onChange={(e) =>
                  handleInputChange(key, e.target.value === '' ? undefined : Number(e.target.value))
                }
                disabled={isExecuting}
              />
            </div>
          );

        case 'enum':
          return (
            <div className="tool-field">
              <label htmlFor={fieldId} className="tool-label">
                {param.name}
                {!param.required && <span className="optional"> (optional)</span>}
              </label>
              <select
                id={fieldId}
                className="tool-select"
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => handleInputChange(key, e.target.value)}
                disabled={isExecuting}
              >
                <option value="">Select {param.name}</option>
                {param.enumValues?.map((enumValue) => (
                  <option key={enumValue} value={enumValue}>
                    {enumValue}
                  </option>
                ))}
              </select>
            </div>
          );

        case 'object':
          return (
            <div className="tool-object-field">
              <div className="tool-object-header">
                <strong>{param.name}</strong>
                {!param.required && <span className="optional"> (optional)</span>}
              </div>
              <div className="tool-object-content">
                {param.properties?.map((nestedParam) => (
                  <div key={nestedParam.name}>{renderFormField(nestedParam, key)}</div>
                ))}
              </div>
            </div>
          );

        default: // string
          return (
            <div className="tool-field">
              <label htmlFor={fieldId} className="tool-label">
                {param.name}
                {!param.required && <span className="optional"> (optional)</span>}
              </label>
              <input
                id={fieldId}
                type="text"
                className="tool-input"
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => handleInputChange(key, e.target.value)}
                disabled={isExecuting}
                placeholder={param.description ? `e.g. ${param.description}` : ''}
              />
            </div>
          );
      }
    };

    return (
      <div key={key} className="tool-parameter">
        {renderField()}
        {param.description && param.type !== 'boolean' && (
          <div className="tool-description">{param.description}</div>
        )}
      </div>
    );
  };

  const selectedToolData = availableTools.find((t) => t.name === selectedTool);

  return (
    <div className="manual-tool-interface">
      <div className="tool-header">
        <h4>Manual Tools</h4>
      </div>

      <div className="tool-selector">
        <label htmlFor={selectId} className="tool-label">
          Tool
        </label>
        <select
          id={selectId}
          className="tool-select tool-select-main"
          value={selectedTool}
          onChange={(e) => setSelectedTool(e.target.value)}
          disabled={isExecuting}
        >
          {availableTools.map((tool) => (
            <option key={tool.name} value={tool.name}>
              {tool.name} - {tool.description}
            </option>
          ))}
        </select>
      </div>

      {selectedToolData && (
        <div className="tool-form">
          {selectedToolData.parameters.length > 0 ? (
            <div className="tool-parameters">
              {selectedToolData.parameters.map((param) => renderFormField(param))}
            </div>
          ) : (
            <div className="no-parameters">This tool requires no parameters.</div>
          )}

          {validationErrors.length > 0 && (
            <div className="validation-errors">
              <strong>Validation Errors:</strong>
              <ul>
                {validationErrors.map((error) => (
                  <li key={createStableId('validation-error', error)}>{error}</li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            className="tool-execute-btn"
            onClick={handleExecute}
            disabled={isExecuting || !selectedTool}
          >
            {isExecuting ? 'Executing...' : `Execute ${selectedTool}`}
          </button>

          {lastExecution && (
            <div className="manual-tool-result">
              <div style={outputStyles.titleRow}>
                <strong>{lastExecution.toolName}</strong>
              </div>
              {lastExecution.error ? (
                <ToolOutputDisplay
                  title="Tool Error"
                  output={{ success: false, error: lastExecution.error }}
                />
              ) : (
                <ToolOutputDisplay output={lastExecution.output} />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ManualToolInterface;
