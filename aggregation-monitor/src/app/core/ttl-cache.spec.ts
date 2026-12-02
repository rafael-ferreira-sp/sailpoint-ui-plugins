import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  it('serves a value until it expires', () => {
    let now = 1000;
    const cache = new TtlCache(100, () => now);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    now = 1099;
    expect(cache.get('a')).toBe(1);
    now = 1100;
    expect(cache.get('a')).toBeUndefined();
  });

  it('loads once, shares an in-flight load and caches the result', async () => {
    const cache = new TtlCache(1000);
    const loader = vi.fn().mockResolvedValue('v');
    const [a, b] = await Promise.all([cache.getOrLoad('k', loader), cache.getOrLoad('k', loader)]);
    expect([a, b]).toEqual(['v', 'v']);
    await cache.getOrLoad('k', loader);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures and reloads after clear', async () => {
    const cache = new TtlCache(1000);
    const loader = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue('ok');
    await expect(cache.getOrLoad('k', loader)).rejects.toThrow('x');
    await expect(cache.getOrLoad('k', loader)).resolves.toBe('ok');
    cache.clear();
    await cache.getOrLoad('k', loader);
    expect(loader).toHaveBeenCalledTimes(3);
  });
});
