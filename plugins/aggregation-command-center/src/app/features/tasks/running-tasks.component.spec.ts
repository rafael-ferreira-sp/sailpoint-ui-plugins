import { mergeRunning } from './running-tasks.component';

describe('mergeRunning', () => {
  it('merges both kinds, newest first', () => {
    const rows = mergeRunning(
      [
        { id: 'a-old', created: '2026-11-30T09:00:00Z' },
        { id: 'a-new', created: '2026-11-30T11:00:00Z' },
      ],
      [{ id: 'e-mid', created: '2026-11-30T10:00:00Z' }],
    );
    expect(rows.map((r) => [r.kind, r.task.id])).toEqual([
      ['account', 'a-new'],
      ['entitlement', 'e-mid'],
      ['account', 'a-old'],
    ]);
  });
});
