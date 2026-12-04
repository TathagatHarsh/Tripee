import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({ vendor: { count: vi.fn(async () => 1) } }));
vi.mock('@/lib/db', () => ({ db }));

import { hasActivePartners } from '@/app/admin/data';

describe('whether the admin panel shows bakery screens', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('hides them while the admin makes every order, even with a bakery still active', async () => {
    vi.stubEnv('ADMIN_KITCHEN', 'true');
    expect(await hasActivePartners()).toBe(false);
  });

  it('shows them for an active bakery once the admin kitchen is off', async () => {
    vi.stubEnv('ADMIN_KITCHEN', '');
    expect(await hasActivePartners()).toBe(true);
  });
});
