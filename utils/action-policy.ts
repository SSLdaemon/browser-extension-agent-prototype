import { generateSelector, getElementText, getFieldLabel } from './browser-agent-dom';

export type ActionRisk = 'safe' | 'approval_required' | 'blocked';

export interface ActionRiskResult {
  risk: ActionRisk;
  reason?: string;
  element: {
    selector: string;
    tag: string;
    text: string;
    label?: string;
    id?: string;
    name?: string;
    type?: string;
  };
}

const ORDINARY_SAFE_WORDS = /\b(review|preview|search|find|filter|lookup)\b/i;
const FINAL_AUTHORITY_WORDS =
  /\b(submit|register|apply|checkout|pay|payment|purchase|buy|place\s+order|confirm|book|reserve|send|delete|remove|cancel\s+account|save\s+changes)\b/i;
const FINAL_AUTHORITY_CONTEXT_WORDS =
  /\b(application|checkout|cart|payment|purchase|order|booking|reservation|account|final|destructive|send|message)\b/i;
const ORDER_WORD = /\border\b/i;

function getControlName(element: HTMLElement): string | undefined {
  if (
    element instanceof HTMLButtonElement ||
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return element.name || undefined;
  }

  return element.getAttribute('name') || undefined;
}

function getControlType(element: HTMLElement): string | undefined {
  if (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) {
    return element.type;
  }

  return element.getAttribute('type') || undefined;
}

function summarizeElement(element: HTMLElement): ActionRiskResult['element'] {
  return {
    selector: generateSelector(element),
    tag: element.tagName.toLowerCase(),
    text: getElementText(element),
    label: getFieldLabel(element) || undefined,
    id: element.id || undefined,
    name: getControlName(element),
    type: getControlType(element),
  };
}

function searchableText(element: HTMLElement): string {
  return [
    element.textContent || '',
    getElementText(element),
    getFieldLabel(element),
    element.getAttribute('aria-label') || '',
    element.getAttribute('title') || '',
    element.getAttribute('href') || '',
    element.getAttribute('name') || '',
    element.id,
    element.getAttribute('value') || '',
    element.getAttribute('data-dangerous-action') || '',
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/[-_]+/g, ' ');
}

function collectContextText(element: HTMLElement): string {
  const contextParts: string[] = [];
  const form = element.closest('form');

  if (form) {
    contextParts.push(
      form.id,
      form.getAttribute('name') || '',
      form.getAttribute('aria-label') || '',
      form.getAttribute('title') || '',
      form.getAttribute('action') || '',
      form.getAttribute('data-dangerous-action') || '',
      getFieldLabel(form),
    );
  }

  const container = element.closest(
    'section, article, main, aside, dialog, [role="form"], [aria-label], [data-dangerous-action]',
  );
  if (container instanceof HTMLElement && container !== form) {
    contextParts.push(
      container.id,
      container.getAttribute('aria-label') || '',
      container.getAttribute('title') || '',
      container.getAttribute('data-dangerous-action') || '',
      getFieldLabel(container),
    );

    contextParts.push(
      ...Array.from(container.querySelectorAll('h1, h2, h3, legend'))
        .slice(0, 5)
        .map((heading) => heading.textContent?.trim() || ''),
    );
  }

  return contextParts.filter(Boolean).join(' ').replace(/[-_]+/g, ' ');
}

function isSubmitCapableControl(element: HTMLElement): boolean {
  if (element instanceof HTMLButtonElement) {
    return element.type === 'submit';
  }

  if (element instanceof HTMLInputElement) {
    return element.type === 'submit' || element.type === 'image';
  }

  return element.getAttribute('type')?.toLowerCase() === 'submit';
}

function hasFinalAuthorityContext(element: HTMLElement): boolean {
  const context = collectContextText(element);
  if (!context) return false;

  return (
    FINAL_AUTHORITY_WORDS.test(context) ||
    FINAL_AUTHORITY_CONTEXT_WORDS.test(context) ||
    (ORDER_WORD.test(context) && !ORDINARY_SAFE_WORDS.test(context))
  );
}

function hasFinalAuthoritySignal(element: HTMLElement): boolean {
  const dangerousAction = element.getAttribute('data-dangerous-action');
  if (dangerousAction && !/^(false|none|no)$/i.test(dangerousAction.trim())) {
    return true;
  }

  const text = searchableText(element);
  if (FINAL_AUTHORITY_WORDS.test(text)) {
    return true;
  }

  if (isSubmitCapableControl(element)) {
    if (ORDINARY_SAFE_WORDS.test(text)) {
      return false;
    }

    return true;
  }

  return ORDER_WORD.test(text) && !ORDINARY_SAFE_WORDS.test(text);
}

export function classifyClickRisk(element: HTMLElement): ActionRiskResult {
  const summary = summarizeElement(element);

  if (hasFinalAuthoritySignal(element)) {
    return {
      risk: 'approval_required',
      reason: 'This looks like a final-authority action.',
      element: summary,
    };
  }

  return {
    risk: 'safe',
    element: summary,
  };
}

export function classifyKeyboardSubmitRisk(element: HTMLElement): ActionRiskResult {
  const summary = summarizeElement(element);
  const form = element.closest('form');

  if (!form) {
    return {
      risk: 'safe',
      element: summary,
    };
  }

  const controls = Array.from(
    form.querySelectorAll(
      'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]',
    ),
  ).filter((control): control is HTMLElement => control instanceof HTMLElement);

  const riskyControl = controls
    .map((control) => classifyClickRisk(control))
    .find((result) => result.risk !== 'safe');

  if (riskyControl) {
    return {
      risk: 'approval_required',
      reason: `Pressing Enter may trigger ${riskyControl.element.text || riskyControl.element.selector}. User approval is required before submitting this form.`,
      element: summary,
    };
  }

  if (hasFinalAuthorityContext(form) && !ORDINARY_SAFE_WORDS.test(collectContextText(form))) {
    return {
      risk: 'approval_required',
      reason:
        'Pressing Enter may submit a final-authority form. User approval is required before submitting this form.',
      element: summary,
    };
  }

  return {
    risk: 'safe',
    element: summary,
  };
}
