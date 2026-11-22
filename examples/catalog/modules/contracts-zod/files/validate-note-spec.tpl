import { validateNote } from './validate-note';

describe('validateNote', () => {
  it('accepts what the API accepts and fills the defaults', () => {
    expect(validateNote({ title: 'Buy milk' })).toEqual({ ok: true, note: { title: 'Buy milk', body: '' } });
  });

  it('names the failing field, as the API does', () => {
    expect(validateNote({ title: '   ' })).toEqual({ ok: false, fields: ['title'] });
  });
});
