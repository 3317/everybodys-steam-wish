const MINUTE = 60_000;

export function secondsLeft(until, now = Date.now()) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Called under the same Web Lock in every open copy of the extension page. */
export async function claimCooldown(storage, pressedAt) {
  const { cooldownUntil = 0 } = await storage.get('cooldownUntil');
  if (pressedAt < cooldownUntil) return { started: false, until: cooldownUntil };
  const until = pressedAt + MINUTE;
  await storage.set({ cooldownUntil: until });
  return { started: true, until };
}
