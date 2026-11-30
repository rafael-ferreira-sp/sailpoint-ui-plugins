import { and, co, eq, inList, isNull, ne, quote } from './filters';

describe('filter builders', () => {
  it('quotes and escapes values so input cannot alter the expression', () => {
    expect(quote('HR "Prod"\\AD')).toBe('"HR \\"Prod\\"\\\\AD"');
    expect(eq('name', 'a" or id eq "x')).toBe('name eq "a\\" or id eq \\"x"');
  });

  it('builds the operators the plugin uses', () => {
    expect(co('name', 'AD')).toBe('name co "AD"');
    expect(ne('status', 'SOURCE_STATE_HEALTHY')).toBe('status ne "SOURCE_STATE_HEALTHY"');
    expect(isNull('completionStatus')).toBe('completionStatus isnull');
    expect(inList('sourceId', ['a', 'b'])).toBe('sourceId in ("a","b")');
    expect(() => inList('sourceId', [])).toThrow();
  });

  it('joins clauses with and, skipping empty ones', () => {
    expect(and(eq('type', 'X'), undefined, false, isNull('completionStatus'))).toBe('type eq "X" and completionStatus isnull');
    expect(and(eq('type', 'X'))).toBe('type eq "X"');
    expect(and(undefined, '')).toBeUndefined();
  });
});
