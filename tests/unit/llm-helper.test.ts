import { beforeEach, describe, expect, it } from 'vitest';
import { createLLMHelper } from '../../utils/llm-helper';

describe('LLMHelper browser tools', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main>
        <form id="search-form">
          <label for="search-box">Search</label>
          <input id="search-box" name="q" aria-label="Search" value="" />
          <textarea id="notes" name="notes">Existing notes</textarea>
        </form>
        <button id="safe-button">Run search</button>
        <form id="application-form">
          <label for="application-name">Application name</label>
          <input id="application-name" name="applicationName" value="" />
          <label for="application-state">State</label>
          <select id="application-state" name="state">
            <option value="">Choose</option>
            <option value="CA">California</option>
          </select>
          <button id="application-review-button" type="button">Review for Approval</button>
          <button id="application-final-submit" type="submit">Submit Application</button>
        </form>
        <section>
          <p>Visible page text for extraction.</p>
        </section>
      </main>
    `;
  });

  it('finds elements by CSS selector when searchType is selector', () => {
    const helper = createLLMHelper();

    const result = helper.find("textarea[name='notes'], input[name='q']", {
      limit: 10,
      searchType: 'selector',
      includeHidden: true,
    } as any);

    expect(result.total).toBe(2);
    expect(result.elements.map((element) => element.tag)).toEqual(['input', 'textarea']);
  });

  it('finds multi-word visible text with default text search', () => {
    const helper = createLLMHelper();

    const result = helper.find('Review for Approval');

    expect(result.total).toBe(1);
    expect(result.elements[0]).toMatchObject({
      selector: '#application-review-button',
      text: 'Review for Approval',
      tag: 'button',
    });
  });

  it('clicks a single multi-word text match', () => {
    const helper = createLLMHelper();
    let reviewCount = 0;
    document.querySelector('#application-review-button')?.addEventListener('click', () => {
      reviewCount += 1;
    });

    const result = helper.click(undefined, 'Review for Approval');

    expect(result).toBe('Clicked button#application-review-button');
    expect(reviewCount).toBe(1);
  });

  it('refuses to click the document body as an unsafe fallback target', () => {
    const helper = createLLMHelper();

    const result = helper.click('body');

    expect(result).toContain('Refusing');
    expect(result).toContain('body');
  });

  it('refuses to type into the document body as an unsafe fallback target', () => {
    const helper = createLLMHelper();

    const result = helper.type('body', 'types of birds that fly at night only', {
      pressEnter: true,
    });

    expect(result).toContain('Refusing');
    expect(result).toContain('body');
  });

  it('selects a native dropdown option by label', () => {
    const helper = createLLMHelper();

    const result = helper.select('#application-state', undefined, 'California');

    expect(result).toMatchObject({
      success: true,
      selectedValue: 'CA',
      selectedText: 'California',
    });
    expect((document.querySelector('#application-state') as HTMLSelectElement).value).toBe('CA');
  });

  it('returns a form map with submit-control risk', () => {
    const helper = createLLMHelper();

    const result = helper.formMap('#application-form');

    expect(result.forms[0].fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ selector: '#application-name', label: 'Application name' }),
        expect.objectContaining({ selector: '#application-state', kind: 'select' }),
      ]),
    );
    expect(result.forms[0].submitControls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ selector: '#application-review-button', risk: 'safe' }),
        expect.objectContaining({
          selector: '#application-final-submit',
          risk: 'approval_required',
        }),
      ]),
    );
  });

  it('requires approval before final submit clicks are dispatched', () => {
    const helper = createLLMHelper();
    let submitCount = 0;
    document.querySelector('#application-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      submitCount += 1;
    });

    const result = helper.click('#application-final-submit');

    expect(result).toMatchObject({
      approvalRequired: true,
      action: 'click',
      selector: '#application-final-submit',
    });
    expect(submitCount).toBe(0);
  });

  it('allows review clicks but blocks Enter submits on final-authority forms', () => {
    const helper = createLLMHelper();
    let reviewCount = 0;
    let submitCount = 0;
    document.querySelector('#application-review-button')?.addEventListener('click', () => {
      reviewCount += 1;
    });
    document.querySelector('#application-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      submitCount += 1;
    });

    expect(helper.click('#application-review-button')).toBe(
      'Clicked button#application-review-button',
    );
    const typeResult = helper.type('#application-name', 'Casey Enter', { pressEnter: true });

    expect(typeResult).toMatchObject({
      approvalRequired: true,
      action: 'keyboardSubmit',
    });
    expect((document.querySelector('#application-name') as HTMLInputElement).value).toBe(
      'Casey Enter',
    );
    expect(reviewCount).toBe(1);
    expect(submitCount).toBe(0);
  });
});
