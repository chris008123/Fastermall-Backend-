import { preOrderPayBy } from './preorder-payment';

describe('preOrderPayBy', () => {
  const accepted = new Date('2026-12-14T09:00:00Z');

  it('is 48 hours after accepting', () => {
    expect(preOrderPayBy({ createdAt: accepted, deliveryWindowStart: new Date('2026-12-17T10:00:00Z') }).toISOString()).toBe('2026-12-16T09:00:00.000Z');
    expect(preOrderPayBy({ createdAt: accepted, deliveryWindowStart: null }).toISOString()).toBe('2026-12-16T09:00:00.000Z');
  });

  it('or the delivery window start, if that comes first', () => {
    expect(preOrderPayBy({ createdAt: accepted, deliveryWindowStart: new Date('2026-12-14T16:00:00Z') }).toISOString()).toBe('2026-12-14T16:00:00.000Z');
  });
});
