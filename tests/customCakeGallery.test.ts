import { beforeEach, describe, expect, it, vi } from 'vitest';

const hiddenRows: { id: string }[] = [];
const photoRows = [{ id: 'up1', group: 'kids', url: 'https://x.public.blob.vercel-storage.com/catalog/custom/kids-a.webp', alt: 'Uploaded cake', createdAt: new Date() }];
const upsert = vi.fn();
const deleteMany = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/auth', () => ({ requireAdmin: vi.fn() }));
vi.mock('@/lib/db', () => ({
  hasDatabase: () => true,
  NO_DATABASE_MESSAGE: 'no db',
  db: {
    hiddenCustomCake: { findMany: async () => hiddenRows, upsert },
    customCakePhoto: { findMany: async () => photoRows, deleteMany },
  },
}));

const { getCustomCakes } = await import('../lib/customCakeData');
const { removeCustomCake } = await import('../app/admin/custom-cakes/actions');
const { CUSTOM_CAKES, customCakeLink, customSrc } = await import('../lib/customCakes');

const form = (id: string) => { const f = new FormData(); f.set('id', id); return f; };

describe('custom cake gallery', () => {
  beforeEach(() => { upsert.mockClear(); deleteMany.mockClear(); hiddenRows.length = 0; });

  it('shows uploads first and drops hidden built-ins', async () => {
    hiddenRows.push({ id: CUSTOM_CAKES[0].id });
    const cakes = await getCustomCakes();
    expect(cakes[0].id).toBe('up1');
    expect(customSrc(cakes[0])).toBe(photoRows[0].url);
    expect(customCakeLink(cakes[0])).toBe(photoRows[0].url);
    expect(cakes.some((c) => c.id === CUSTOM_CAKES[0].id)).toBe(false);
    expect(cakes).toHaveLength(CUSTOM_CAKES.length);
  });

  it('hides a built-in but deletes an upload', async () => {
    await removeCustomCake(form(CUSTOM_CAKES[0].id));
    expect(upsert).toHaveBeenCalledOnce();
    expect(deleteMany).not.toHaveBeenCalled();
    await removeCustomCake(form('up1'));
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'up1' } });
  });
});
