import { describe, expect, it } from 'vitest';
import { buildFormMap } from '../../utils/form-map';

describe('buildFormMap', () => {
  it('returns labels, required flags, select options, and submit controls', () => {
    document.title = 'Application Page';
    document.body.innerHTML = `
      <form id="application-form" aria-label="Student application">
        <label for="full-name">Full name</label>
        <input id="full-name" name="fullName" required value="Ada Lovelace">
        <label for="state">State</label>
        <select id="state" name="state">
          <option value="">Choose</option>
          <option value="CA" selected>California</option>
        </select>
        <button id="review" type="button">Review for Approval</button>
        <button id="submit" name="submitApplication" type="submit">Submit Application</button>
      </form>
    `;

    const result = buildFormMap();

    expect(result.pageTitle).toBe('Application Page');
    expect(result.url).toBe(location.href);
    expect(result.forms).toHaveLength(1);
    expect(result.forms[0].selector).toBe('#application-form');
    expect(result.forms[0].label).toBe('Student application');
    expect(result.forms[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#full-name',
          tag: 'input',
          kind: 'text',
          text: 'Ada Lovelace',
          label: 'Full name',
          name: 'fullName',
          id: 'full-name',
          type: 'text',
          required: true,
          disabled: false,
          readonly: false,
          visible: true,
          value: 'Ada Lovelace',
        }),
        expect.objectContaining({
          selector: '#state',
          tag: 'select',
          kind: 'select',
          label: 'State',
          name: 'state',
          id: 'state',
          required: false,
          disabled: false,
          readonly: false,
          visible: true,
          value: 'CA',
          options: expect.arrayContaining([
            expect.objectContaining({
              value: 'CA',
              text: 'California',
              selected: true,
              disabled: false,
            }),
          ]),
        }),
      ]),
    );
    expect(result.forms[0].submitControls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#review',
          tag: 'button',
          text: 'Review for Approval',
          risk: 'safe',
        }),
        expect.objectContaining({
          selector: '#submit',
          tag: 'button',
          text: 'Submit Application',
          id: 'submit',
          name: 'submitApplication',
          type: 'submit',
          risk: 'approval_required',
          reason: expect.stringContaining('final-authority'),
        }),
      ]),
    );
  });

  it('redacts hidden fields and password values instead of exposing secrets', () => {
    document.body.innerHTML = `
      <form id="secure-form">
        <input type="hidden" name="csrf" value="secret-token">
        <label for="password">Password</label>
        <input id="password" type="password" value="super-secret-password">
        <input id="email" type="email" value="visible@example.test">
      </form>
      <input type="hidden" name="outsideToken" value="outside-secret">
    `;

    const result = buildFormMap();
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('outside-secret');
    expect(serialized).not.toContain('super-secret-password');
    expect(result.redactedHiddenFieldCount).toBe(2);
    expect(result.forms[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#password',
          kind: 'text',
          text: '[redacted]',
          value: '[redacted]',
        }),
        expect.objectContaining({
          selector: '#email',
          value: 'visible@example.test',
        }),
      ]),
    );
  });

  it('returns unowned fields and honors an optional selector scope', () => {
    document.body.innerHTML = `
      <section id="checkout">
        <form id="shipping-form">
          <label for="street">Street</label>
          <textarea id="street" name="street" readonly>123 Main</textarea>
          <label>
            <input id="gift" name="gift" type="checkbox" checked>
            Gift wrap
          </label>
          <button id="continue" type="button">Continue</button>
        </form>
        <label for="coupon">Coupon</label>
        <input id="coupon" name="coupon" disabled value="SAVE10">
      </section>
      <form id="account-form">
        <input id="account-name">
      </form>
    `;

    const result = buildFormMap('#checkout');

    expect(result.forms).toHaveLength(1);
    expect(result.forms[0].selector).toBe('#shipping-form');
    expect(result.forms[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          selector: '#street',
          kind: 'textarea',
          readonly: true,
          value: '123 Main',
        }),
        expect.objectContaining({
          selector: '#gift',
          kind: 'checkbox',
          checked: true,
        }),
      ]),
    );
    expect(result.unownedFields).toEqual([
      expect.objectContaining({
        selector: '#coupon',
        label: 'Coupon',
        disabled: true,
        value: 'SAVE10',
      }),
    ]);
  });

  it('returns an empty map for a missing selector', () => {
    document.body.innerHTML = '<form id="profile-form"><input id="name"></form>';

    const result = buildFormMap('#missing');

    expect(result.forms).toEqual([]);
    expect(result.unownedFields).toEqual([]);
    expect(result.redactedHiddenFieldCount).toBe(0);
  });
});
