import { assertTransition, canTransition } from './order-state';

describe('order state machine', () => {
  it('follows the portal path from draft to closed', () => {
    const path = [
      'draft',
      'new',
      'insurance_verified',
      'scheduled',
      'test_in_progress',
      'test_performed',
      'pending_result',
      'report_in_progress',
      'result_finalized',
      'delivered',
      'closed',
    ] as const;
    for (let i = 0; i < path.length - 1; i++)
      expect(canTransition(path[i], path[i + 1])).toBe(true);
  });

  it('rejects skipping steps and leaving terminal states', () => {
    expect(canTransition('draft', 'scheduled')).toBe(false);
    expect(canTransition('cancelled', 'new')).toBe(false);
    expect(canTransition('test_in_progress', 'cancelled')).toBe(false);
    expect(() => assertTransition('closed', 'delivered')).toThrow(
      /cannot move/,
    );
  });

  it('lets results go back to the technician only before the report is signed (L5)', () => {
    expect(canTransition('pending_result', 'test_in_progress')).toBe(true);
    expect(canTransition('report_in_progress', 'test_in_progress')).toBe(true);
    expect(canTransition('result_finalized', 'test_in_progress')).toBe(false);
    expect(canTransition('delivered', 'test_in_progress')).toBe(false);
  });

  it('lets a failed delivery recover', () => {
    expect(canTransition('result_finalized', 'delivery_failed')).toBe(true);
    expect(canTransition('delivery_failed', 'delivered')).toBe(true);
  });
});
