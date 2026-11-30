import { previousPageStart, resolveTotal } from './paging';

describe('resolveTotal', () => {
  it('trusts the server total when X-Total-Count was readable', () => {
    expect(resolveTotal({ first: 0, pageSize: 25, itemCount: 25, serverTotal: 140 })).toBe(140);
    expect(resolveTotal({ first: 25, pageSize: 25, itemCount: 25, serverTotal: 0 })).toBe(0);
  });

  it('keeps "next" available after a full page when the total is unreadable', () => {
    expect(resolveTotal({ first: 0, pageSize: 25, itemCount: 25 })).toBe(26);
    expect(resolveTotal({ first: 50, pageSize: 25, itemCount: 25 })).toBe(76);
  });

  it('ends the list at a short page when the total is unreadable', () => {
    expect(resolveTotal({ first: 0, pageSize: 25, itemCount: 10 })).toBe(10);
    expect(resolveTotal({ first: 50, pageSize: 25, itemCount: 7 })).toBe(57);
    expect(resolveTotal({ first: 0, pageSize: 25, itemCount: 0 })).toBe(0);
  });

  it('uses an end proven earlier instead of one more page', () => {
    expect(resolveTotal({ first: 0, pageSize: 25, itemCount: 25, knownEnd: 50 })).toBe(50);
    expect(resolveTotal({ first: 25, pageSize: 25, itemCount: 25, knownEnd: 50 })).toBe(50);
    expect(resolveTotal({ first: 50, pageSize: 25, itemCount: 25, knownEnd: 50 })).toBe(76);
  });
});

describe('previousPageStart', () => {
  it('steps back one page without going below zero', () => {
    expect(previousPageStart(50, 25)).toBe(25);
    expect(previousPageStart(10, 25)).toBe(0);
  });
});
