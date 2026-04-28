import { describe, expect, it, vi } from 'vitest';
import { selectOption } from '../../utils/select-control';

describe('selectOption', () => {
  it('selects an option by value and dispatches input and change', () => {
    document.body.innerHTML = `
      <select id="state">
        <option value="">Choose</option>
        <option value="CA">California</option>
      </select>
    `;
    const select = document.querySelector('#state') as HTMLSelectElement;
    const inputSpy = vi.fn();
    const changeSpy = vi.fn();
    select.addEventListener('input', inputSpy);
    select.addEventListener('change', changeSpy);

    const result = selectOption({ selector: '#state', value: 'CA' });

    expect(result).toMatchObject({
      success: true,
      selector: '#state',
      selectedValue: 'CA',
      selectedText: 'California',
    });
    expect(select.value).toBe('CA');
    expect(inputSpy).toHaveBeenCalledTimes(1);
    expect(changeSpy).toHaveBeenCalledTimes(1);
  });

  it('selects an option by visible label', () => {
    document.body.innerHTML = `
      <select id="country">
        <option value="">Choose</option>
        <option value="uk">United Kingdom</option>
      </select>
    `;

    const result = selectOption({ selector: '#country', label: 'United Kingdom' });

    expect(result.success).toBe(true);
    expect(result.selectedValue).toBe('uk');
  });

  it('ignores blank value and label inputs when matching options', () => {
    document.body.innerHTML = `
      <select id="state">
        <option value="">Choose</option>
        <option value="CA">California</option>
      </select>
    `;

    const result = selectOption({ selector: '#state', value: '', label: 'California' });

    expect(result).toMatchObject({
      success: true,
      selectedValue: 'CA',
      selectedText: 'California',
    });
  });

  it('selects an option by zero-based index', () => {
    document.body.innerHTML = `
      <select id="window">
        <option value="am">Morning</option>
        <option value="pm">Afternoon</option>
      </select>
    `;

    const result = selectOption({ selector: '#window', index: 1 });

    expect(result.success).toBe(true);
    expect(result.selectedValue).toBe('pm');
    expect(result.selectedText).toBe('Afternoon');
  });

  it('returns a structured error for a non-select target', () => {
    document.body.innerHTML = '<input id="state" value="">';

    expect(selectOption({ selector: '#state', value: 'CA' })).toMatchObject({
      success: false,
      selector: '#state',
      error: 'Element is not a select: input',
    });
  });

  it('returns available options when no match is found', () => {
    document.body.innerHTML = `
      <select id="state">
        <option value="CA">California</option>
        <option value="NY">New York</option>
      </select>
    `;

    expect(selectOption({ selector: '#state', label: 'Nevada' })).toMatchObject({
      success: false,
      error: 'No matching option found',
      availableOptions: [
        { value: 'CA', text: 'California', disabled: false },
        { value: 'NY', text: 'New York', disabled: false },
      ],
    });
  });

  it('returns available options when the matching option is disabled', () => {
    document.body.innerHTML = `
      <select id="shipping">
        <option value="standard">Standard</option>
        <option value="overnight" disabled>Overnight</option>
      </select>
    `;

    expect(selectOption({ selector: '#shipping', value: 'overnight' })).toMatchObject({
      success: false,
      selector: '#shipping',
      error: 'Matching option is disabled',
      availableOptions: [
        { value: 'standard', text: 'Standard', disabled: false },
        { value: 'overnight', text: 'Overnight', disabled: true },
      ],
    });
  });
});
