import { afterEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  deliveryLocation: { findMany: vi.fn(async () => [{ latitude: 17.535976, longitude: 78.481781, radiusKm: 5, isActive: true }]) },
  vendor: { findMany: vi.fn(async () => [{ latitude: 17.43, longitude: 78.4, serviceRadiusKm: 25, isActive: true, isAcceptingOrders: true, locationSetAt: new Date() }]) },
}));
vi.mock('@/lib/db', () => ({ db }));

import { isCovered } from '@/lib/coverage';

const banjara = { lat: 17.4126, lng: 78.4392 };
const nearLocation1 = { lat: 17.5, lng: 78.481781 };

describe('coverage while the admin makes every order', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('ignores bakeries: a pin only a bakery reaches is refused', async () => {
    vi.stubEnv('ADMIN_KITCHEN', 'true');
    vi.stubEnv('SERVICE_AREA', 'off');
    expect(await isCovered(banjara)).toBe(false);
    expect(await isCovered(nearLocation1)).toBe(true);
  });

  it('counts bakeries again once the admin kitchen is off', async () => {
    vi.stubEnv('ADMIN_KITCHEN', '');
    vi.stubEnv('SERVICE_AREA', 'off');
    expect(await isCovered(banjara)).toBe(true);
  });
});
