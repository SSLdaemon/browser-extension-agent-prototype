import { describe, expect, it } from 'vitest';
import { buildManualToolArguments } from '../../utils/manual-tool-arguments';
import type { ParameterDefinition } from '../../utils/types';

describe('buildManualToolArguments', () => {
  it('prunes empty optional values before executing manual tools', () => {
    const parameters: ParameterDefinition[] = [
      { name: 'selector', type: 'string', required: true },
      { name: 'value', type: 'string', required: false },
      { name: 'label', type: 'string', required: false },
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          { name: 'index', type: 'number', required: false },
          { name: 'match', type: 'enum', required: false, defaultValue: 'exact' },
        ],
      },
    ];

    expect(
      buildManualToolArguments(
        {
          selector: '#state',
          value: '',
          label: 'California',
          'options.index': undefined,
          'options.match': 'exact',
        },
        parameters,
      ),
    ).toEqual({
      selector: '#state',
      label: 'California',
      options: {
        match: 'exact',
      },
    });
  });

  it('keeps meaningful false and zero values for manual tool arguments', () => {
    const parameters: ParameterDefinition[] = [
      {
        name: 'options',
        type: 'object',
        required: false,
        properties: [
          { name: 'index', type: 'number', required: false },
          { name: 'clear', type: 'boolean', required: false },
        ],
      },
    ];

    expect(
      buildManualToolArguments(
        {
          'options.index': 0,
          'options.clear': false,
        },
        parameters,
      ),
    ).toEqual({
      options: {
        index: 0,
        clear: false,
      },
    });
  });
});
