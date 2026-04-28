import { describe, expect, it } from 'vitest';
import {
  generateSelector,
  getElementText,
  getFieldLabel,
  isVisible,
} from '../../utils/browser-agent-dom';

describe('browser-agent DOM helpers', () => {
  it('generates a usable selector for an option inside a select', () => {
    document.body.innerHTML = `
      <label for="state">State</label>
      <select id="state">
        <option value="">Choose</option>
        <option value="CA">California</option>
      </select>
    `;

    const option = document.querySelector('option[value="CA"]');

    expect(option).toBeInstanceOf(HTMLOptionElement);
    expect(generateSelector(option as Element)).toBe('#state > option[value="CA"]');
    expect(document.querySelector(generateSelector(option as Element))?.textContent).toBe(
      'California',
    );
  });

  it('generates an nth-of-type selector for an option without a value', () => {
    document.body.innerHTML = `
      <select id="meal">
        <option>Choose</option>
        <option>Lunch</option>
      </select>
    `;

    const option = document.querySelectorAll('option')[1];

    expect(generateSelector(option)).toBe('#meal > option:nth-of-type(2)');
    expect(document.querySelector(generateSelector(option))?.textContent).toBe('Lunch');
  });

  it('reads label and placeholder text for fields', () => {
    document.body.innerHTML = `
      <label for="email">Email address</label>
      <input id="email" name="email" placeholder="name@example.test" />
    `;

    const input = document.querySelector('#email') as HTMLInputElement;

    expect(getFieldLabel(input)).toBe('Email address');
    expect(getElementText(input)).toBe('name@example.test');
  });

  it('uses aria-label before surrounding label text', () => {
    document.body.innerHTML = `
      <label>
        Wrapped label
        <input id="phone" aria-label="Mobile phone" />
      </label>
    `;

    const input = document.querySelector('#phone') as HTMLInputElement;

    expect(getFieldLabel(input)).toBe('Mobile phone');
  });

  it('reports style-hidden elements as not visible', () => {
    document.body.innerHTML = '<button id="hidden" style="display: none">Hidden</button>';

    expect(isVisible(document.querySelector('#hidden') as Element)).toBe(false);
  });
});
