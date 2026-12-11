import { createAllowanceBucketService } from './allowance-bucket.service';
import { listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket } from '@/modules/control-plane/quota';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/control-plane/quota', () => ({
  listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket: vi.fn(),
}));

const raw = {
  metadata: { uid: 'u1', name: 'cpu', namespace: 'milo-system', resourceVersion: '7' },
  spec: { resourceType: 'cpu' },
};

describe('createAllowanceBucketService', () => {
  it('keeps the version the list was read at', async () => {
    vi.mocked(listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket).mockResolvedValue({
      data: { items: [raw], metadata: { resourceVersion: '42' } },
    } as never);

    const list = await createAllowanceBucketService().listWithVersion('project', 'p1');

    expect(list.resourceVersion).toBe('42');
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ name: 'cpu', resourceVersion: '7' });
  });

  it('still lists plain rows for server callers', async () => {
    vi.mocked(listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket).mockResolvedValue({
      data: { items: [raw], metadata: { resourceVersion: '42' } },
    } as never);

    const rows = await createAllowanceBucketService().list('project', 'p1');

    expect(rows).toEqual([expect.objectContaining({ name: 'cpu' })]);
  });
});
