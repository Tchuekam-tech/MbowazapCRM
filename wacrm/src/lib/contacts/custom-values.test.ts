import { expect, it } from 'vitest';
import { customValueChanges } from './custom-values';

it('writes only the fields that changed', () => {
  expect(
    customValueChanges(
      'c1',
      { city: 'Douala', size: 'M', plan: 'Gold' },
      { city: 'Douala ', size: 'L', plan: ' ', note: 'new', empty: '' }
    )
  ).toEqual({
    upserts: [
      { contact_id: 'c1', custom_field_id: 'size', value: 'L' },
      { contact_id: 'c1', custom_field_id: 'note', value: 'new' },
    ],
    removedFieldIds: ['plan'],
  });
});
