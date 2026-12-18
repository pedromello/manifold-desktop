import { expect, it } from 'vitest';
import { carriers, updateDelivery, strideDuration } from './delivery';

const MB = 1024 ** 2;
it.each([
  [0.5, 'parcel'],
  [1, 'turtle'],
  [3, 'horse'],
  [8, 'car'],
  [15, 'racer'],
  [30, 'jet'],
  [60, 'rocket'],
  [100, 'ufo'],
] as const)(
  'selects a %s MB/s delivery after sustained progress',
  (rate, expected) => {
    const first = updateDelivery(undefined, rate * MB, 0);
    expect(first.level).toBe(0);
    const warm = updateDelivery(first, rate * MB, 1999);
    expect(warm.level).toBe(0);
    const ready = updateDelivery(warm, rate * MB, 2000);
    expect(carriers[ready.level].name).toBe(expected);
  },
);
it('uses the lower hysteresis boundary and a three-second wait to slow down', () => {
  const initial = { level: 6 };
  expect(updateDelivery(initial, 51 * MB, 0).level).toBe(6);
  const dip = updateDelivery(initial, 50 * MB, 100);
  expect(updateDelivery(dip, 50 * MB, 3099).level).toBe(6);
  expect(updateDelivery(dip, 50 * MB, 3100)).toEqual({
    level: 5,
    change: 'down',
  });
  const recovered = updateDelivery(dip, 59 * MB, 3200);
  expect(recovered.pending).toBeUndefined();
  expect(recovered.level).toBe(6);
});
it('does not use an earlier burst to promote to a different level', () => {
  const first = updateDelivery({ level: 2 }, 20 * MB, 0);
  const second = updateDelivery(first, 120 * MB, 1900);
  expect(updateDelivery(second, 120 * MB, 2250).level).toBe(2);
  expect(updateDelivery(second, 120 * MB, 3900).level).toBe(7);
  expect(updateDelivery(first, undefined, 2000)).toEqual({ level: 2 });
});
it('adjusts cadence within the same band', () => {
  expect(strideDuration(2, 7 * MB)).toBeLessThan(strideDuration(2, 3 * MB));
});
