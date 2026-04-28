export interface SelectOptionInput {
  selector: string;
  value?: string;
  label?: string;
  index?: number;
  match?: 'exact' | 'contains';
}

export interface SelectOptionResult {
  success: boolean;
  selector: string;
  selectedValue?: string;
  selectedText?: string;
  availableOptions?: Array<{ value: string; text: string; disabled: boolean }>;
  error?: string;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function optionText(option: HTMLOptionElement): string {
  return option.textContent?.trim() || option.label || option.value;
}

function availableOptions(options: HTMLOptionElement[]) {
  return options.map((option) => ({
    value: option.value,
    text: optionText(option),
    disabled: option.disabled,
  }));
}

function matchesLabel(option: HTMLOptionElement, label: string, match: 'exact' | 'contains') {
  const optionLabel = normalize(optionText(option));
  const requestedLabel = normalize(label);
  return match === 'contains'
    ? optionLabel.includes(requestedLabel)
    : optionLabel === requestedLabel;
}

export function selectOption(input: SelectOptionInput): SelectOptionResult {
  const element = document.querySelector(input.selector);

  if (!element) {
    return { success: false, selector: input.selector, error: 'No element found' };
  }

  if (!(element instanceof HTMLSelectElement)) {
    return {
      success: false,
      selector: input.selector,
      error: `Element is not a select: ${element.tagName.toLowerCase()}`,
    };
  }

  const options = Array.from(element.options);
  const optionSummaries = availableOptions(options);
  const matchMode = input.match || 'exact';
  const requestedValue = input.value?.trim();
  const requestedLabel = input.label?.trim();

  let option: HTMLOptionElement | undefined;
  if (typeof input.index === 'number') {
    option = options[input.index];
  } else if (requestedValue) {
    option = options.find((candidate) => candidate.value === requestedValue);
  } else if (requestedLabel) {
    option = options.find((candidate) => matchesLabel(candidate, requestedLabel, matchMode));
  }

  if (!option) {
    return {
      success: false,
      selector: input.selector,
      error: 'No matching option found',
      availableOptions: optionSummaries,
    };
  }

  if (element.disabled) {
    return {
      success: false,
      selector: input.selector,
      error: 'Select is disabled',
      availableOptions: optionSummaries,
    };
  }

  if (option.disabled) {
    return {
      success: false,
      selector: input.selector,
      error: 'Matching option is disabled',
      availableOptions: optionSummaries,
    };
  }

  element.value = option.value;
  option.selected = true;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));

  return {
    success: true,
    selector: input.selector,
    selectedValue: option.value,
    selectedText: optionText(option),
  };
}
