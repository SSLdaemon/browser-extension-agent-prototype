import { describe, expect, it } from 'vitest';
import { classifyClickRisk, classifyKeyboardSubmitRisk } from '../../utils/action-policy';

describe('classifyClickRisk', () => {
  it('allows ordinary review, preview, and search actions', () => {
    document.body.innerHTML = `
      <button id="review">Review application details</button>
      <a id="preview" href="/orders/preview">Preview order summary</a>
      <button id="search" type="submit" name="search">Search orders</button>
    `;

    expect(classifyClickRisk(document.querySelector('#review') as HTMLElement).risk).toBe('safe');
    expect(classifyClickRisk(document.querySelector('#preview') as HTMLElement).risk).toBe('safe');
    expect(classifyClickRisk(document.querySelector('#search') as HTMLElement).risk).toBe('safe');
  });

  it.each([
    ['submit', '<button id="control">Submit application</button>'],
    ['register', '<button id="control">Register</button>'],
    ['apply', '<button id="control">Apply now</button>'],
    ['checkout', '<button id="control">Checkout</button>'],
    ['pay', '<button id="control">Pay invoice</button>'],
    ['payment', '<button id="control">Payment authorization</button>'],
    ['purchase', '<button id="control">Purchase</button>'],
    ['buy', '<button id="control">Buy now</button>'],
    ['order', '<button id="control">Complete order</button>'],
    ['place order', '<button id="control">Place order</button>'],
    ['confirm', '<button id="control">Confirm booking</button>'],
    ['book', '<button id="control">Book appointment</button>'],
    ['reserve', '<button id="control">Reserve table</button>'],
    ['send', '<button id="control">Send message</button>'],
    ['delete', '<button id="control">Delete</button>'],
    ['remove', '<button id="control">Remove saved card</button>'],
    ['cancel account', '<button id="control">Cancel account</button>'],
    ['save changes', '<button id="control">Save changes</button>'],
  ])('requires approval for final-authority %s clicks', (_word, html) => {
    document.body.innerHTML = html;

    expect(classifyClickRisk(document.querySelector('#control') as HTMLElement)).toMatchObject({
      risk: 'approval_required',
      reason: expect.stringContaining('final-authority'),
    });
  });

  it('uses authority-related attributes when classifying clicks', () => {
    document.body.innerHTML = `
      <button id="aria-only" aria-label="Delete account">Icon</button>
      <button id="title-only" title="Save changes">Icon</button>
      <a id="href-only" href="/checkout/final">Continue</a>
      <button id="name-only" name="purchase">Continue</button>
      <button id="delete-account">Icon</button>
      <input id="value-only" type="button" value="Send" />
      <button id="danger-only" data-dangerous-action="remove-card">Continue</button>
    `;

    for (const selector of [
      '#aria-only',
      '#title-only',
      '#href-only',
      '#name-only',
      '#delete-account',
      '#value-only',
      '#danger-only',
    ]) {
      expect(classifyClickRisk(document.querySelector(selector) as HTMLElement).risk).toBe(
        'approval_required',
      );
    }
  });

  it('summarizes the element that was classified', () => {
    document.body.innerHTML = `
      <label for="save">Account settings</label>
      <button id="save" name="saveButton" type="submit">Save changes</button>
    `;

    expect(classifyClickRisk(document.querySelector('#save') as HTMLElement).element).toMatchObject(
      {
        selector: '#save',
        tag: 'button',
        text: 'Save changes',
        label: 'Account settings',
        id: 'save',
        name: 'saveButton',
        type: 'submit',
      },
    );
  });

  it('requires approval for neutral submit controls in final-authority form contexts', () => {
    document.body.innerHTML = `
      <section aria-label="Checkout">
        <h2>Payment details</h2>
        <form id="checkout-form" action="/place-order">
          <input id="card-number" name="cardNumber">
          <button id="continue" type="submit">Continue</button>
        </form>
      </section>
    `;

    expect(classifyClickRisk(document.querySelector('#continue') as HTMLElement)).toMatchObject({
      risk: 'approval_required',
      reason: expect.stringContaining('final-authority'),
    });
  });

  it('requires approval for icon-only submit controls in risky forms', () => {
    document.body.innerHTML = `
      <form id="booking-form" name="reservation" aria-label="Reserve table">
        <input id="party-size" name="partySize">
        <button id="icon-submit" type="submit" aria-label="Next">
          <span aria-hidden="true">→</span>
        </button>
      </form>
    `;

    expect(classifyClickRisk(document.querySelector('#icon-submit') as HTMLElement)).toMatchObject({
      risk: 'approval_required',
    });
  });
});

describe('classifyKeyboardSubmitRisk', () => {
  it('requires approval before Enter can submit a final-authority form', () => {
    document.body.innerHTML = `
      <form id="application-form">
        <input id="full-name" name="fullName">
        <button id="submit" type="submit">Submit Application</button>
      </form>
    `;

    expect(
      classifyKeyboardSubmitRisk(document.querySelector('#full-name') as HTMLElement),
    ).toMatchObject({
      risk: 'approval_required',
      reason: expect.stringContaining('Pressing Enter'),
      element: {
        selector: '#full-name',
        tag: 'input',
        id: 'full-name',
        name: 'fullName',
        type: 'text',
      },
    });
  });

  it('inspects the containing form controls, including attribute-only submit buttons', () => {
    document.body.innerHTML = `
      <form id="account-form">
        <input id="display-name">
        <button id="ordinary" type="button">Preview profile</button>
        <input id="submit-control" type="submit" name="save changes" value="" />
      </form>
    `;

    expect(
      classifyKeyboardSubmitRisk(document.querySelector('#display-name') as HTMLElement).risk,
    ).toBe('approval_required');
  });

  it('allows Enter in ordinary search forms', () => {
    document.body.innerHTML = `
      <form id="search-form">
        <input id="query">
        <button id="search" type="submit">Search</button>
      </form>
    `;

    expect(classifyKeyboardSubmitRisk(document.querySelector('#query') as HTMLElement).risk).toBe(
      'safe',
    );
  });

  it('allows Enter outside a form', () => {
    document.body.innerHTML = '<input id="query">';

    expect(classifyKeyboardSubmitRisk(document.querySelector('#query') as HTMLElement).risk).toBe(
      'safe',
    );
  });

  it('requires approval before Enter can submit a neutral checkout form', () => {
    document.body.innerHTML = `
      <form id="payment-form" action="/checkout/final">
        <input id="card-number" name="cardNumber">
        <button id="continue" type="submit">Continue</button>
      </form>
    `;

    expect(
      classifyKeyboardSubmitRisk(document.querySelector('#card-number') as HTMLElement),
    ).toMatchObject({
      risk: 'approval_required',
      reason: expect.stringContaining('Pressing Enter'),
    });
  });
});
