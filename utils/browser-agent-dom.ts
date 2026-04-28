export function cssEscape(value: string): string {
  if (globalThis.CSS?.escape) {
    return globalThis.CSS.escape(value);
  }

  return value.replace(/["\\]/g, '\\$&');
}

function attributeValueEscape(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

export function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.hidden) return false;

  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }

  const rect = element.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) return true;

  // jsdom has no layout boxes, so style visibility is the useful signal there.
  return element.getClientRects().length === 0;
}

export function getElementText(element: Element): string {
  if (element instanceof HTMLOptionElement) {
    return element.textContent?.trim() || element.label || element.value || '';
  }
  if (element instanceof HTMLInputElement) {
    return element.value || element.placeholder || '';
  }
  if (element instanceof HTMLTextAreaElement) {
    return element.value || element.placeholder || '';
  }
  if (element instanceof HTMLSelectElement) {
    return element.selectedOptions[0]?.textContent?.trim() || '';
  }
  if (element instanceof HTMLElement) {
    return element.innerText || element.textContent?.trim() || '';
  }
  return element.textContent?.trim() || '';
}

export function getFieldLabel(element: Element): string {
  if (!(element instanceof HTMLElement)) return '';

  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel) return ariaLabel.trim();

  const ariaLabelledBy = element.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    const labelText = ariaLabelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() || '')
      .filter(Boolean)
      .join(' ');
    if (labelText) return labelText;
  }

  if (element.id) {
    const explicit = document.querySelector(`label[for="${attributeValueEscape(element.id)}"]`);
    if (explicit?.textContent) return explicit.textContent.trim();
  }

  const wrappingLabel = element.closest('label');
  if (wrappingLabel?.textContent) {
    return wrappingLabel.textContent.replace(element.textContent || '', '').trim();
  }

  return element.getAttribute('placeholder') || element.getAttribute('title') || '';
}

export function generateSelector(element: Element): string {
  if (element instanceof HTMLOptionElement && element.parentElement instanceof HTMLSelectElement) {
    const selectSelector = generateSelector(element.parentElement);
    const valueAttribute = element.getAttribute('value');
    if (valueAttribute) {
      return `${selectSelector} > option[value="${attributeValueEscape(valueAttribute)}"]`;
    }

    const siblings = Array.from(element.parentElement.children).filter(
      (child) => child.tagName === 'OPTION',
    );
    return `${selectSelector} > option:nth-of-type(${siblings.indexOf(element) + 1})`;
  }

  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }

  const dataAttrs = Array.from(element.attributes)
    .filter((attr) => attr.name.startsWith('data-') && attr.value)
    .slice(0, 2);

  if (dataAttrs.length > 0) {
    const dataSelector = dataAttrs
      .map((attr) => `[${attr.name}="${attributeValueEscape(attr.value)}"]`)
      .join('');
    const candidate = `${element.tagName.toLowerCase()}${dataSelector}`;
    if (document.querySelectorAll(candidate).length === 1) return candidate;
  }

  let selector = element.tagName.toLowerCase();
  let current = element;

  while (current.parentElement) {
    const parent = current.parentElement;
    const siblings = Array.from(parent.children).filter(
      (child) => child.tagName === current.tagName,
    );
    const segment =
      siblings.length > 1
        ? `${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`
        : current.tagName.toLowerCase();

    selector = segment === selector ? selector : `${segment} > ${selector}`;
    current = parent;

    if (parent.tagName === 'BODY' || parent.id) {
      if (parent.id) selector = `#${cssEscape(parent.id)} > ${selector}`;
      break;
    }
  }

  return selector;
}
