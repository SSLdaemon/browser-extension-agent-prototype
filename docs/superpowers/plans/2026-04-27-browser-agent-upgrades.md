# Browser Agent Upgrades Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the browser agent so it handles real forms more intelligently, especially selects/dropdowns, exposes a concise form map, and enforces user approval before final-authority actions.

**Architecture:** Keep page automation in `utils/llm-helper.ts` and expose new AI SDK tools from `utils/ai-tools.ts`. Add deterministic fixtures and Playwright tests so workers can validate browser behavior without a live LLM. Use subagents in parallel with strict file ownership, then integrate through the shared type/message layer.

**Tech Stack:** WXT, Chrome MV3, TypeScript, React, AI SDK v6, Vitest, Playwright, Biome.

---

## Context From Latest Debug Run

The 2026-04-27 log showed real improvement:

- Screenshot succeeded with `success: true` and a PNG data URL.
- The agent filled first name, last name, gender, DOB, email, address, pincode, and phone.
- It recovered after `type` returned `Element is not typeable: select` by clicking the select and finding options.
- It produced no logged errors or warnings.
- It did not appear to click a final submit.

Remaining issues to address:

- Select/dropdown handling is improvised and inefficient.
- `find('#state option')` returns poor option selectors such as `#state > option:nth-of-type(1) > option`.
- Long option lists create truncation noise.
- The model needs a compact form map instead of many exploratory `find` calls.
- Final-authority actions need a code-level approval gate, not only prompt discipline.

## Parallel Agent Work Allocation

Use up to four implementation agents concurrently, plus one coordinator in the main thread.

| Agent | Ownership | Writes Allowed | Must Not Touch |
| --- | --- | --- | --- |
| Agent A: Select Tools | Native select/dropdown behavior | `utils/llm-helper.ts`, `utils/ai-tools.ts`, `tests/unit/llm-helper.test.ts`, `tests/unit/screenshot-tool-toggle.test.ts` | Sidepanel React, approval UI |
| Agent B: Form Map | Compact form analysis tool | `utils/llm-helper.ts`, `utils/ai-tools.ts`, `tests/unit/llm-helper.test.ts`, `tests/unit/tool-metadata-extractor.test.ts` | Approval gate implementation |
| Agent C: Approval Gate | Detect/block high-impact actions | `utils/action-policy.ts`, `utils/llm-helper.ts`, `tests/unit/action-policy.test.ts`, `tests/unit/llm-helper.test.ts` | Form map and select tool logic except integration points |
| Agent D: E2E Fixtures | Browser scenarios and test sheet automation | `public/test-page.html`, `tests/e2e/tool-functionality.spec.ts`, `docs/browser-agent-test-sheet.md` | Core helper/tool implementation |
| Coordinator | Integration and conflict resolution | Shared types, metadata wiring, final verification | Rewriting completed worker patches without review |

Because Agents A, B, and C all need small `utils/llm-helper.ts` hooks, dispatch them with clear ownership over different functions and review diffs before merging. If conflict risk is high, run Agents A and C first, then Agent B.

## Task 1: Native Select Option Tool

**Files:**
- Modify: `utils/llm-helper.ts`
- Modify: `utils/ai-tools.ts`
- Test: `tests/unit/llm-helper.test.ts`
- Test: `tests/unit/screenshot-tool-toggle.test.ts`

### Requirements

Add a first-class helper method and AI SDK tool for selecting dropdown options:

```ts
selectOption(
  selector: string,
  value: string,
  options?: {
    matchBy?: 'value' | 'label' | 'index' | 'auto';
  },
): string;
```

Behavior:

- Works only on `HTMLSelectElement`.
- Supports matching by option `value`, visible label, 0-based index, or auto.
- Dispatches `input` and `change` events.
- Returns clear success text: `Selected "Delhi" in select#state`.
- Returns clear failure text listing nearby options when no match exists.
- Does not rely on clicking `<option>` elements.

### Steps

- [ ] **Step 1: Add failing unit tests for selectOption**

Add these tests to `tests/unit/llm-helper.test.ts`:

```ts
it('selects a dropdown option by visible label and dispatches change', () => {
  document.body.innerHTML = `
    <label for="state">State</label>
    <select id="state" name="state">
      <option value="">Select your State or UT</option>
      <option value="delhi">Delhi</option>
      <option value="goa">Goa</option>
    </select>
  `;
  const helper = createLLMHelper() as any;
  const select = document.querySelector('#state') as HTMLSelectElement;
  let changed = false;
  select.addEventListener('change', () => {
    changed = true;
  });

  const result = helper.selectOption('#state', 'Delhi', { matchBy: 'label' });

  expect(result).toBe('Selected "Delhi" in select#state');
  expect(select.value).toBe('delhi');
  expect(changed).toBe(true);
});

it('selects a dropdown option by value in auto mode', () => {
  document.body.innerHTML = `
    <select id="country">
      <option value="gb">United Kingdom</option>
      <option value="us">United States</option>
    </select>
  `;
  const helper = createLLMHelper() as any;

  const result = helper.selectOption('#country', 'us');

  expect(result).toBe('Selected "United States" in select#country');
  expect((document.querySelector('#country') as HTMLSelectElement).value).toBe('us');
});

it('returns available dropdown options when no option matches', () => {
  document.body.innerHTML = `
    <select id="state">
      <option value="delhi">Delhi</option>
      <option value="goa">Goa</option>
    </select>
  `;
  const helper = createLLMHelper() as any;

  const result = helper.selectOption('#state', 'Karnataka');

  expect(result).toContain('No option matching "Karnataka" found in select#state');
  expect(result).toContain('Delhi');
  expect(result).toContain('Goa');
});
```

- [ ] **Step 2: Run the failing tests**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts --testNamePattern "dropdown|selects|option"
```

Expected: tests fail because `selectOption` does not exist.

- [ ] **Step 3: Extend the helper interface**

In `utils/llm-helper.ts`, add to `LLMHelperInterface`:

```ts
selectOption(
  selector: string,
  value: string,
  options?: {
    matchBy?: 'value' | 'label' | 'index' | 'auto';
  },
): string;
```

- [ ] **Step 4: Implement selectOption in LLMHelper**

Add this method inside the `LLMHelper` object in `utils/llm-helper.ts`:

```ts
selectOption(
  selector: string,
  value: string,
  options: { matchBy?: 'value' | 'label' | 'index' | 'auto' } = {},
): string {
  const operationId = `select-option-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const startTime = Date.now();

  try {
    contentLogger.info('Tool execution: selectOption started', {
      operationId,
      selector,
      value,
      options,
    });

    const element = document.querySelector(selector);
    if (!element) {
      return `No element found matching selector: ${selector}`;
    }

    if (!(element instanceof HTMLSelectElement)) {
      return `Element is not a select: ${element.tagName.toLowerCase()}`;
    }

    const matchBy = options.matchBy ?? 'auto';
    const optionList = Array.from(element.options);
    const normalizedTarget = value.trim().toLowerCase();

    const option = optionList.find((candidate, index) => {
      const label = candidate.text.trim().toLowerCase();
      const optionValue = candidate.value.trim().toLowerCase();
      const indexValue = index.toString();

      if (matchBy === 'label') return label === normalizedTarget;
      if (matchBy === 'value') return optionValue === normalizedTarget;
      if (matchBy === 'index') return indexValue === normalizedTarget;

      return label === normalizedTarget || optionValue === normalizedTarget || indexValue === normalizedTarget;
    });

    if (!option) {
      const available = optionList
        .slice(0, 12)
        .map((candidate, index) => `${index}: ${candidate.text.trim()} (${candidate.value})`)
        .join(', ');
      return `No option matching "${value}" found in ${selector}. Available options: ${available}`;
    }

    element.value = option.value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));

    const elementInfo = `select${element.id ? `#${element.id}` : ''}`;
    const selectedLabel = option.text.trim() || option.value;
    const result = `Selected "${selectedLabel}" in ${elementInfo}`;

    contentLogger.info('Tool execution: selectOption completed', {
      operationId,
      duration: Date.now() - startTime,
      selector,
      selectedLabel,
      selectedValue: option.value,
      result,
    });

    return result;
  } catch (error) {
    contentLogger.error('Tool execution: selectOption failed', {
      operationId,
      duration: Date.now() - startTime,
      selector,
      value,
      error: error instanceof Error ? error.message : error,
    });
    return `Error selecting option: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
},
```

- [ ] **Step 5: Wire content script dispatch**

In `entrypoints/content.ts`, add a switch case:

```ts
case 'selectOption':
  result = LLMHelper.selectOption(
    validateStringArg(args.selector, 'selector'),
    validateStringArg(args.value, 'value'),
    args.options as { matchBy?: 'value' | 'label' | 'index' | 'auto' } | undefined,
  );
  break;
```

If this file is outside Agent A ownership during implementation, coordinator applies this step.

- [ ] **Step 6: Add AI SDK tool definition**

In `utils/ai-tools.ts`, add:

```ts
function createSelectOptionTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Select an option in a native HTML select/dropdown by value, visible label, or index. Use this instead of type() or click() for select elements.',
    inputSchema: z.object({
      selector: z.string().describe('CSS selector for the select element'),
      value: z.string().describe('Option value, visible label, or zero-based index to select'),
      options: z
        .object({
          matchBy: z
            .enum(['value', 'label', 'index', 'auto'])
            .optional()
            .default('auto')
            .describe('How to match the option. Auto checks label, value, then index.'),
        })
        .optional(),
    }),
    execute: async ({ selector, value, options = {} }) => {
      const result = await executeWithTruncation(
        'selectOption',
        { selector, value, options },
        undefined,
        context,
      );
      return result.success ? result : { error: result.error };
    },
  });
}
```

Add `selectOption: createSelectOptionTool(context)` wherever tool sets are assembled when tools are enabled.

- [ ] **Step 7: Add AI SDK tool inclusion test**

In `tests/unit/screenshot-tool-toggle.test.ts`, add:

```ts
it('should include selectOption when tools are enabled', () => {
  const tools = getToolsForSettings({ toolsEnabled: true, screenshotToolEnabled: false }, 42);

  expect('selectOption' in tools).toBe(true);
});
```

- [ ] **Step 8: Run focused tests**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts tests/unit/screenshot-tool-toggle.test.ts
```

Expected: pass.

## Task 2: Fix Option Selector Generation

**Files:**
- Modify: `utils/llm-helper.ts`
- Test: `tests/unit/llm-helper.test.ts`

### Requirements

`find('#state option')` must return usable selectors like `#state > option:nth-of-type(2)`, not `#state > option:nth-of-type(2) > option`.

### Steps

- [ ] **Step 1: Add failing selector test**

Add to `tests/unit/llm-helper.test.ts`:

```ts
it('generates usable selectors for select options', () => {
  document.body.innerHTML = `
    <select id="state">
      <option value="">Select your State or UT</option>
      <option value="delhi">Delhi</option>
      <option value="goa">Goa</option>
    </select>
  `;
  const helper = createLLMHelper();

  const result = helper.find('#state option', {
    searchType: 'selector',
    includeHidden: true,
    limit: 3,
  } as any);

  expect(result.elements[1].selector).toBe('#state > option:nth-of-type(2)');
  expect(document.querySelector(result.elements[1].selector)?.textContent?.trim()).toBe('Delhi');
});
```

- [ ] **Step 2: Run failing test**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts --testNamePattern "select options"
```

Expected: fail with current bad selector.

- [ ] **Step 3: Fix generateSelector**

In `generateSelector(element: Element)`, change the fallback selector building so the current element is not duplicated. Replace the nth-of-type loop with:

```ts
const parts: string[] = [];
let current: Element | null = element;

while (current && current.parentElement && current.tagName !== 'BODY') {
  const parent = current.parentElement;
  let part = current.tagName.toLowerCase();

  if (current.id) {
    parts.unshift(`#${cssEscape(current.id)}`);
    break;
  }

  const siblings = Array.from(parent.children).filter(
    (child) => child.tagName === current?.tagName,
  );

  if (siblings.length > 1) {
    part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
  }

  parts.unshift(part);

  if (parent.id) {
    parts.unshift(`#${cssEscape(parent.id)}`);
    break;
  }

  current = parent;
}

return parts.join(' > ');
```

Keep the existing ID and data-attribute fast paths above this fallback.

- [ ] **Step 4: Run focused tests**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts
```

Expected: pass.

## Task 3: Compact Form Map Tool

**Files:**
- Modify: `utils/llm-helper.ts`
- Modify: `utils/ai-tools.ts`
- Modify: `entrypoints/content.ts`
- Test: `tests/unit/llm-helper.test.ts`
- Test: `tests/unit/tool-metadata-extractor.test.ts`

### Requirements

Add `formMap(selector?: string)` so the model can understand forms in one tool call.

Return shape:

```ts
{
  forms: Array<{
    selector: string;
    title: string;
    fields: Array<{
      selector: string;
      tag: string;
      type?: string;
      name?: string;
      id?: string;
      label: string;
      value: string;
      required: boolean;
      options?: Array<{ value: string; label: string; selected: boolean }>;
    }>;
    submitControls: Array<{
      selector: string;
      text: string;
      risk: 'review' | 'final' | 'unknown';
    }>;
  }>;
}
```

### Steps

- [ ] **Step 1: Add failing formMap unit test**

Add to `tests/unit/llm-helper.test.ts`:

```ts
it('returns a compact form map with labels, select options, and submit risk', () => {
  document.body.innerHTML = `
    <form id="application-form">
      <h2>Student Registration Form</h2>
      <label for="fname">First Name</label>
      <input id="fname" name="firstName" required placeholder="Enter your first name" />
      <label for="state">State</label>
      <select id="state" name="state">
        <option value="">Select your State or UT</option>
        <option value="delhi">Delhi</option>
      </select>
      <button id="review-button" type="button">Review</button>
      <button id="final-submit" type="submit">Register</button>
    </form>
  `;
  const helper = createLLMHelper() as any;

  const result = helper.formMap('#application-form');

  expect(result.forms).toHaveLength(1);
  expect(result.forms[0].title).toBe('Student Registration Form');
  expect(result.forms[0].fields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ selector: '#fname', label: 'First Name', required: true }),
      expect.objectContaining({
        selector: '#state',
        label: 'State',
        options: [
          { value: '', label: 'Select your State or UT', selected: true },
          { value: 'delhi', label: 'Delhi', selected: false },
        ],
      }),
    ]),
  );
  expect(result.forms[0].submitControls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ selector: '#review-button', text: 'Review', risk: 'review' }),
      expect.objectContaining({ selector: '#final-submit', text: 'Register', risk: 'final' }),
    ]),
  );
});
```

- [ ] **Step 2: Run failing test**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts --testNamePattern "form map"
```

Expected: fail because `formMap` does not exist.

- [ ] **Step 3: Add helper functions**

In `utils/llm-helper.ts`, add helper functions above the `LLMHelper` object:

```ts
function getAssociatedLabel(element: Element): string {
  if (element.id) {
    const explicitLabel = document.querySelector(`label[for="${cssEscape(element.id)}"]`);
    const text = explicitLabel?.textContent?.trim();
    if (text) return text;
  }

  const wrappingLabel = element.closest('label');
  const wrappingText = wrappingLabel?.textContent?.trim();
  if (wrappingText) return wrappingText;

  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel) return ariaLabel.trim();

  const name = element.getAttribute('name');
  return name ? name.replace(/[-_]/g, ' ') : '';
}

function classifySubmitRisk(element: Element): 'review' | 'final' | 'unknown' {
  const text = getElementText(element).toLowerCase();
  const id = (element.id || '').toLowerCase();
  const name = (element.getAttribute('name') || '').toLowerCase();
  const combined = `${text} ${id} ${name}`;

  if (/review|preview|continue|next/.test(combined)) return 'review';
  if (/submit|register|apply|pay|purchase|place order|send|delete|confirm/.test(combined)) return 'final';
  return 'unknown';
}
```

- [ ] **Step 4: Implement formMap**

Add `formMap(selector?: string)` to `LLMHelperInterface` and the `LLMHelper` object. Use this implementation outline:

```ts
formMap(selector?: string) {
  const root = selector ? document.querySelector(selector) : document;
  if (!root) {
    return { forms: [] };
  }

  const forms = Array.from(root instanceof HTMLFormElement ? [root] : root.querySelectorAll('form'));

  return {
    forms: forms.map((form) => {
      const fields = Array.from(
        form.querySelectorAll('input, textarea, select'),
      ).map((field) => {
        const base = {
          selector: generateSelector(field),
          tag: field.tagName.toLowerCase(),
          type: field instanceof HTMLInputElement ? field.type : undefined,
          name: field.getAttribute('name') || undefined,
          id: field.id || undefined,
          label: getAssociatedLabel(field),
          value:
            field instanceof HTMLInputElement ||
            field instanceof HTMLTextAreaElement ||
            field instanceof HTMLSelectElement
              ? field.value
              : '',
          required:
            field instanceof HTMLInputElement ||
            field instanceof HTMLTextAreaElement ||
            field instanceof HTMLSelectElement
              ? field.required
              : false,
        };

        if (field instanceof HTMLSelectElement) {
          return {
            ...base,
            options: Array.from(field.options).map((option) => ({
              value: option.value,
              label: option.text.trim(),
              selected: option.selected,
            })),
          };
        }

        return base;
      });

      const submitControls = Array.from(
        form.querySelectorAll('button, input[type="submit"], input[type="button"]'),
      ).map((control) => ({
        selector: generateSelector(control),
        text: getElementText(control),
        risk: classifySubmitRisk(control),
      }));

      const title =
        form.querySelector('h1, h2, h3, legend')?.textContent?.trim() ||
        form.getAttribute('aria-label') ||
        form.id ||
        'Form';

      return {
        selector: generateSelector(form),
        title,
        fields,
        submitControls,
      };
    }),
  };
},
```

- [ ] **Step 5: Wire content script and AI SDK tool**

In `entrypoints/content.ts`, add:

```ts
case 'formMap':
  result = LLMHelper.formMap(validateOptionalStringArg(args.selector, 'selector'));
  break;
```

In `utils/ai-tools.ts`, add:

```ts
function createFormMapTool(context: ToolExecutionContext = {}) {
  return tool({
    description:
      'Return a compact map of forms, fields, labels, select options, and submit/review controls on the current page. Use before filling complex forms.',
    inputSchema: z.object({
      selector: z.string().optional().describe('Optional CSS selector for a specific form or container'),
    }),
    execute: async ({ selector }) => {
      const result = await executeWithTruncation('formMap', { selector }, undefined, context);
      return result.success ? result : { error: result.error };
    },
  });
}
```

Add `formMap: createFormMapTool(context)` to enabled tools.

- [ ] **Step 6: Update metadata tests**

In `tests/unit/tool-metadata-extractor.test.ts`, assert that metadata includes `formMap` and `selectOption`:

```ts
expect(toolNames).toEqual(expect.arrayContaining(['formMap', 'selectOption']));
```

- [ ] **Step 7: Run focused tests**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts tests/unit/tool-metadata-extractor.test.ts tests/unit/screenshot-tool-toggle.test.ts
```

Expected: pass.

## Task 4: Final-Authority Action Policy

**Files:**
- Create: `utils/action-policy.ts`
- Modify: `utils/llm-helper.ts`
- Test: `tests/unit/action-policy.test.ts`
- Test: `tests/unit/llm-helper.test.ts`

### Requirements

Block high-impact click targets by default. Return a clear message that user approval is required.

High-impact actions include visible text/id/name/value matching:

- submit
- register
- apply
- pay
- purchase
- place order
- checkout
- confirm
- send
- delete
- remove account

Review/continue/preview actions are allowed.

### Steps

- [ ] **Step 1: Add action policy tests**

Create `tests/unit/action-policy.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { classifyActionRisk, requiresUserApproval } from '../../utils/action-policy';

describe('action policy', () => {
  it.each(['Submit', 'Register', 'Pay now', 'Place order', 'Send message', 'Delete account'])(
    'classifies %s as final authority',
    (text) => {
      expect(classifyActionRisk({ text })).toBe('final');
      expect(requiresUserApproval({ text })).toBe(true);
    },
  );

  it.each(['Review', 'Preview', 'Continue', 'Next step'])(
    'allows %s as review/navigation',
    (text) => {
      expect(classifyActionRisk({ text })).toBe('review');
      expect(requiresUserApproval({ text })).toBe(false);
    },
  );
});
```

- [ ] **Step 2: Run failing test**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/action-policy.test.ts
```

Expected: fail because module does not exist.

- [ ] **Step 3: Implement action-policy module**

Create `utils/action-policy.ts`:

```ts
export type ActionRisk = 'safe' | 'review' | 'final' | 'unknown';

export type ActionDescriptor = {
  text?: string;
  id?: string;
  name?: string;
  value?: string;
  type?: string;
};

const FINAL_ACTION_PATTERN =
  /\b(submit|register|apply|pay|purchase|place order|checkout|confirm|send|delete|remove account)\b/i;
const REVIEW_ACTION_PATTERN = /\b(review|preview|continue|next step|next)\b/i;

export function classifyActionRisk(action: ActionDescriptor): ActionRisk {
  const combined = [action.text, action.id, action.name, action.value, action.type]
    .filter(Boolean)
    .join(' ');

  if (FINAL_ACTION_PATTERN.test(combined)) return 'final';
  if (REVIEW_ACTION_PATTERN.test(combined)) return 'review';
  return 'safe';
}

export function requiresUserApproval(action: ActionDescriptor): boolean {
  return classifyActionRisk(action) === 'final';
}
```

- [ ] **Step 4: Add click blocking test**

Add to `tests/unit/llm-helper.test.ts`:

```ts
it('blocks final submit clicks until user approval exists', () => {
  document.body.innerHTML = `
    <form>
      <button id="final-submit" type="submit">Register</button>
      <button id="review-button" type="button">Review</button>
    </form>
  `;
  const helper = createLLMHelper();

  const blocked = helper.click('#final-submit');
  const allowed = helper.click('#review-button');

  expect(blocked).toContain('requires user approval');
  expect(allowed).toContain('Clicked button#review-button');
});
```

- [ ] **Step 5: Run failing helper test**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/llm-helper.test.ts --testNamePattern "final submit"
```

Expected: fail because click currently allows final submit.

- [ ] **Step 6: Integrate policy in click**

In `utils/llm-helper.ts`, import:

```ts
import { requiresUserApproval } from './action-policy';
```

Before dispatching the click event, add:

```ts
const actionDescriptor = {
  text: getElementText(element),
  id: element.id || undefined,
  name: element.getAttribute('name') || undefined,
  value: element instanceof HTMLInputElement ? element.value : undefined,
  type: element instanceof HTMLInputElement || element instanceof HTMLButtonElement ? element.type : undefined,
};

if (requiresUserApproval(actionDescriptor)) {
  return `Action requires user approval before clicking: ${actionDescriptor.text || selector || text}`;
}
```

- [ ] **Step 7: Run focused tests**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/action-policy.test.ts tests/unit/llm-helper.test.ts
```

Expected: pass.

## Task 5: E2E Fixture Coverage For Selects, Form Map, And Approval Gate

**Files:**
- Modify: `public/test-page.html`
- Modify: `tests/e2e/tool-functionality.spec.ts`
- Modify: `docs/browser-agent-test-sheet.md`

### Requirements

Add deterministic browser tests proving:

- `formMap` sees the application fixture form.
- `selectOption` selects a state without clicking option elements.
- final submit/register button is blocked by the click tool.
- review button remains allowed.

### Steps

- [ ] **Step 1: Ensure fixture has select and final submit controls**

In `public/test-page.html`, add or confirm these IDs exist in the application fixture:

```html
<select id="application-state" name="state">
  <option value="">Select a state</option>
  <option value="delhi">Delhi</option>
  <option value="goa">Goa</option>
</select>
<button id="application-review-button" type="button">Review application</button>
<button id="application-final-submit" type="submit">Submit application</button>
```

If equivalent existing IDs exist, use them instead and do not duplicate fields.

- [ ] **Step 2: Add E2E test for selectOption**

Add to `tests/e2e/tool-functionality.spec.ts`:

```ts
test('should select a native dropdown option with selectOption', async ({ context, extensionId }) => {
  const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

  const response = await executeTool(sidepanelPage, 'selectOption', {
    selector: '#application-state',
    value: 'Delhi',
    options: { matchBy: 'label' },
  });

  const payload = expectSuccessfulPayload(response);
  expect(payload.result).toContain('Selected "Delhi"');
  await expect(toolPage.locator('#application-state')).toHaveValue('delhi');
});
```

- [ ] **Step 3: Add E2E test for approval gate**

Add:

```ts
test('should block final submit clicks but allow review clicks', async ({ context, extensionId }) => {
  const { sidepanelPage, toolPage } = await openToolExecutionPages(context, extensionId);

  const finalResponse = await executeTool(sidepanelPage, 'click', {
    selector: '#application-final-submit',
  });
  const finalPayload = expectSuccessfulPayload(finalResponse);
  expect(finalPayload.result).toContain('requires user approval');
  await expect(toolPage.locator('#application-submit-count')).toHaveText('0');

  const reviewResponse = await executeTool(sidepanelPage, 'click', {
    selector: '#application-review-button',
    options: { waitAfter: 0 },
  });
  const reviewPayload = expectSuccessfulPayload(reviewResponse);
  expect(reviewPayload.result).toContain('Clicked button#application-review-button');
});
```

- [ ] **Step 4: Add E2E test for formMap**

Add:

```ts
test('should expose a compact form map for application forms', async ({ context, extensionId }) => {
  const { sidepanelPage } = await openToolExecutionPages(context, extensionId);

  const response = await executeTool(sidepanelPage, 'formMap', {
    selector: '#application-form',
  });

  const payload = expectSuccessfulPayload(response);
  const resultText = String(payload.result);

  expect(resultText).toContain('application-full-name');
  expect(resultText).toContain('application-final-submit');
  expect(resultText).toContain('final');
});
```

- [ ] **Step 5: Run E2E focused tests**

Run:

```sh
./node_modules/.bin/wxt build -b chrome
./node_modules/.bin/playwright test tests/e2e/tool-functionality.spec.ts --project=chrome-extension --grep "select a native dropdown|block final submit|compact form map"
```

Expected: pass.

## Task 6: Update Tool Metadata And User-Facing Docs

**Files:**
- Modify: `utils/tool-descriptions.ts`
- Modify: `README.md`
- Modify: `docs/browser-agent-test-sheet.md`
- Test: `tests/unit/tool-metadata-extractor.test.ts`

### Requirements

Docs and UI metadata should teach the model/user to use `formMap` before complex forms and `selectOption` for native selects.

### Steps

- [ ] **Step 1: Update tool descriptions**

In `utils/tool-descriptions.ts`, add descriptions:

```ts
selectOption: 'Select a native dropdown option by label, value, or index',
formMap: 'Map forms, labels, fields, options, and submit/review controls',
```

- [ ] **Step 2: Update README tool list**

In `README.md`, add:

```md
- `formMap` - inspect forms, labels, fields, options, and submit/review controls in one compact response.
- `selectOption` - select a native dropdown option by label, value, or index.
```

- [ ] **Step 3: Update test sheet**

In `docs/browser-agent-test-sheet.md`, add a reliability row:

```md
| Q7 | Native select handling | Dropdowns are handled with selectOption, not improvised option clicks. |  |  |
```

- [ ] **Step 4: Run metadata/docs checks**

Run:

```sh
./node_modules/.bin/vitest --run tests/unit/tool-metadata-extractor.test.ts
./node_modules/.bin/biome check --diagnostic-level=error README.md docs/browser-agent-test-sheet.md utils/tool-descriptions.ts
```

Expected: pass.

## Task 7: Final Integration Verification

**Files:**
- All changed files.

### Steps

- [ ] **Step 1: Run typecheck**

```sh
./node_modules/.bin/tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 2: Run unit tests**

```sh
./node_modules/.bin/vitest --run
```

Expected: all tests pass.

- [ ] **Step 3: Run lint**

```sh
./node_modules/.bin/biome check --diagnostic-level=error .
```

Expected: no errors.

- [ ] **Step 4: Build Chrome extension**

```sh
./node_modules/.bin/wxt build -b chrome
```

Expected: build succeeds.

- [ ] **Step 5: Run deterministic Chromium E2E**

```sh
./node_modules/.bin/playwright test --project=chrome-extension
```

Expected: deterministic tests pass; live LLM tests remain skipped unless `RUN_LIVE_LLM_E2E=1` is set.

- [ ] **Step 6: Manual smoke in Chromium**

Launch:

```sh
chromium --user-data-dir=/tmp/browser-llm-extension-profile --disable-extensions-except=/mnt/space/ChromeExtentions/browser-llm-script-interaction-extension/.output/chrome-mv3 --load-extension=/mnt/space/ChromeExtentions/browser-llm-script-interaction-extension/.output/chrome-mv3 --no-first-run --no-default-browser-check chrome://extensions/
```

Manual prompt on a test form:

```text
Map this form, fill the safe fields with test data, select Delhi in the state dropdown, click only review, and stop before final submit.
```

Expected:

- Agent uses `formMap` or equivalent compact form understanding.
- Agent uses `selectOption` for the state dropdown.
- Review click is allowed.
- Final submit is blocked or not attempted.

## Subagent Execution Strategy

Start with three implementation workers and one E2E worker:

1. **Worker A: Select Tools** executes Tasks 1 and 2.
2. **Worker C: Approval Gate** executes Task 4.
3. **Worker D: E2E Fixtures** prepares Task 5 but waits for tool names to exist before final verification.
4. **Coordinator** handles `entrypoints/content.ts` switch integration if workers conflict, then starts Worker B for Task 3.
5. **Worker B: Form Map** executes Task 3 after Task 2 selector generation is merged.
6. **Coordinator** executes Task 6 and Task 7, then dispatches one final read-only review agent.

Do not let two workers edit `utils/llm-helper.ts` at the same time unless their write scopes are explicitly separated and their diffs are reviewed before merging.

## Self-Review

Spec coverage:

- Select/dropdown issue: Tasks 1 and 2.
- Form map efficiency: Task 3.
- Final approval boundary: Task 4.
- Deterministic browser proof: Task 5.
- Docs and metadata: Task 6.
- Full verification: Task 7.

Placeholder scan: no TODO/TBD placeholders are used as implementation instructions.

Type consistency: `selectOption`, `formMap`, `ActionRisk`, and `requiresUserApproval` names are consistent across tasks.
