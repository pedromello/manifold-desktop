// Thresholds use the same binary MB as the download counter.
export const carriers = [
  { name: 'parcel', min: 0 },
  { name: 'turtle', min: 1 },
  { name: 'horse', min: 3 },
  { name: 'car', min: 8 },
  { name: 'racer', min: 15 },
  { name: 'jet', min: 30 },
  { name: 'rocket', min: 60 },
  { name: 'ufo', min: 100 },
] as const;

export type Carrier = (typeof carriers)[number]['name'];
export type Delivery = {
  level: number;
  pending?: { level: number; since: number };
  change?: 'up' | 'down';
};

export function updateDelivery(
  previous: Delivery | undefined,
  bytesPerSecond: number | undefined,
  now: number,
): Delivery {
  const { level = 0, pending } = previous ?? {};
  const speed = (bytesPerSecond ?? 0) / 1024 ** 2;
  const falling = speed < carriers[level].min;
  // Apply the 15% margin at each boundary, even when crossing several at once.
  const factor = falling ? 0.85 : 1;
  let next = 0;
  while (next + 1 < carriers.length && speed >= carriers[next + 1].min * factor)
    next++;
  if (!Number.isFinite(speed) || speed <= 0 || next === level)
    return pending ? { level } : (previous ?? { level });
  // A sustained jump can skip tiers, but a last-second spike cannot skip the wait.
  if (!pending || pending.level !== next)
    return { level, pending: { level: next, since: now } };
  if (previous && now - pending.since < (falling ? 3000 : 2000))
    return previous;
  return { level: next, change: falling ? 'down' : 'up' };
}

export function strideDuration(level: number, bytesPerSecond: number) {
  const { min } = carriers[level];
  const max = carriers[level + 1]?.min ?? 180;
  const fraction = Math.min(
    1,
    Math.max(0, (bytesPerSecond / 1024 ** 2 - min) / (max - min)),
  );
  const base = [990, 920, 580, 490, 370, 410, 360, 650][level];
  return Math.round(base * (1 - 0.43 * fraction));
}
