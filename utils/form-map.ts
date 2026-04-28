import { type ActionRisk, classifyClickRisk } from './action-policy';
import { generateSelector, getElementText, getFieldLabel, isVisible } from './browser-agent-dom';

export type FormFieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'file'
  | 'date'
  | 'unknown';

export interface FormMapField {
  selector: string;
  tag: string;
  kind: FormFieldKind;
  text: string;
  label: string;
  name?: string;
  id?: string;
  type?: string;
  required: boolean;
  disabled: boolean;
  readonly: boolean;
  visible: boolean;
  value?: string;
  checked?: boolean;
  options?: Array<{ value: string; text: string; selected: boolean; disabled: boolean }>;
}

export interface SubmitControlSummary {
  selector: string;
  tag: string;
  text: string;
  label?: string;
  name?: string;
  id?: string;
  type?: string;
  risk: ActionRisk;
  reason?: string;
}

export interface FormMapResult {
  pageTitle: string;
  url: string;
  forms: Array<{
    selector: string;
    label: string;
    fields: FormMapField[];
    submitControls: SubmitControlSummary[];
  }>;
  unownedFields: FormMapField[];
  redactedHiddenFieldCount: number;
}

type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const FIELD_SELECTOR = 'input, textarea, select';
const SUBMIT_CONTROL_SELECTOR =
  'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]';

function isFormControl(element: Element): element is FormControl {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  );
}

function isHiddenInput(element: Element): element is HTMLInputElement {
  return element instanceof HTMLInputElement && element.type === 'hidden';
}

function fieldKind(element: Element): FormFieldKind {
  if (element instanceof HTMLTextAreaElement) return 'textarea';
  if (element instanceof HTMLSelectElement) return 'select';
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox') return 'checkbox';
    if (element.type === 'radio') return 'radio';
    if (element.type === 'file') return 'file';
    if (['date', 'datetime-local', 'month', 'time', 'week'].includes(element.type)) return 'date';
    return 'text';
  }

  return 'unknown';
}

function fieldText(element: Element): string {
  if (element instanceof HTMLInputElement && element.type === 'password') {
    return '[redacted]';
  }

  return getElementText(element);
}

function fieldValue(element: Element): string | undefined {
  if (element instanceof HTMLInputElement) {
    if (element.type === 'password') return '[redacted]';
    if (element.type === 'file') return '';
    return element.value;
  }

  if (element instanceof HTMLTextAreaElement) return element.value;
  if (element instanceof HTMLSelectElement) return element.value;

  return undefined;
}

function describeField(element: FormControl): FormMapField {
  const base: FormMapField = {
    selector: generateSelector(element),
    tag: element.tagName.toLowerCase(),
    kind: fieldKind(element),
    text: fieldText(element),
    label: getFieldLabel(element),
    name: element.name || undefined,
    id: element.id || undefined,
    type: element instanceof HTMLInputElement ? element.type : undefined,
    required: element.required,
    disabled: element.disabled,
    readonly:
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? element.readOnly
        : false,
    visible: isVisible(element),
    value: fieldValue(element),
  };

  if (element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)) {
    base.checked = element.checked;
  }

  if (element instanceof HTMLSelectElement) {
    base.options = Array.from(element.options).map((option) => ({
      value: option.value,
      text: option.textContent?.trim() || option.label || option.value,
      selected: option.selected,
      disabled: option.disabled,
    }));
  }

  return base;
}

function formLabel(form: HTMLFormElement): string {
  return getFieldLabel(form) || form.getAttribute('aria-label') || form.id || 'form';
}

function submitControls(root: ParentNode): SubmitControlSummary[] {
  return Array.from(root.querySelectorAll(SUBMIT_CONTROL_SELECTOR))
    .filter((element): element is HTMLElement => element instanceof HTMLElement)
    .map((element) => {
      const classification = classifyClickRisk(element);

      return {
        ...classification.element,
        risk: classification.risk,
        reason: classification.reason,
      };
    });
}

function queryWithinScope(scope: Document | Element, selector: string): Element[] {
  const matches = scope instanceof Element && scope.matches(selector) ? [scope] : [];

  return [...matches, ...Array.from(scope.querySelectorAll(selector))];
}

function findScope(selector?: string): Document | Element | null {
  return selector ? document.querySelector(selector) : document;
}

function formOwner(control: FormControl): HTMLFormElement | null {
  return control.form;
}

export function buildFormMap(selector?: string): FormMapResult {
  const scope = findScope(selector);

  if (!scope) {
    return {
      pageTitle: document.title,
      url: location.href,
      forms: [],
      unownedFields: [],
      redactedHiddenFieldCount: 0,
    };
  }

  const fields = queryWithinScope(scope, FIELD_SELECTOR).filter(isFormControl);
  const visibleFields = fields.filter((field) => !isHiddenInput(field));
  const forms = queryWithinScope(scope, 'form').filter(
    (element): element is HTMLFormElement => element instanceof HTMLFormElement,
  );

  return {
    pageTitle: document.title,
    url: location.href,
    forms: forms.map((form) => ({
      selector: generateSelector(form),
      label: formLabel(form),
      fields: visibleFields.filter((field) => formOwner(field) === form).map(describeField),
      submitControls: submitControls(form),
    })),
    unownedFields: visibleFields.filter((field) => formOwner(field) === null).map(describeField),
    redactedHiddenFieldCount: fields.filter(isHiddenInput).length,
  };
}
