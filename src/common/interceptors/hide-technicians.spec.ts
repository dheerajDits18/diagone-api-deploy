import { describe, expect, it } from 'vitest';
import { hideTechniciansFromPractice } from './response.interceptor';

describe('hideTechniciansFromPractice', () => {
  it('removes the booked technician from an order and keeps the rest', () => {
    const out = hideTechniciansFromPractice({
      id: 'DG-1',
      appointment: {
        date: '2027-01-04',
        windowId: 'w1',
        technicianId: 't_jordan',
      },
    });
    expect(out).toEqual({
      id: 'DG-1',
      appointment: { date: '2027-01-04', windowId: 'w1' },
    });
  });
  it('removes the technician from a row of the schedule', () => {
    expect(
      hideTechniciansFromPractice([
        { orderId: 'o1', windowId: 'w1', technicianId: 't_jordan' },
        { orderId: 'o2', windowId: 'w2', technicianId: null },
      ]),
    ).toEqual([
      { orderId: 'o1', windowId: 'w1' },
      { orderId: 'o2', windowId: 'w2' },
    ]);
  });
  it('shows a window as open or closed without a count', () => {
    expect(
      hideTechniciansFromPractice([
        { windowId: 'w1', capacity: 3, available: true },
        { windowId: 'w2', capacity: 0, available: false },
      ]),
    ).toEqual([
      { windowId: 'w1', capacity: 1, available: true },
      { windowId: 'w2', capacity: 0, available: false },
    ]);
  });
  it('empties the technician list and leave on the reference bundle only', () => {
    const out = hideTechniciansFromPractice({
      timeWindows: [],
      technicians: [{ id: 't1' }],
      technicianLeave: [{ technicianId: 't1' }],
      testCatalog: [{ id: 'cal' }],
    }) as Record<string, unknown>;
    expect(out.technicians).toEqual([]);
    expect(out.technicianLeave).toEqual([]);
    expect(out.testCatalog).toEqual([{ id: 'cal' }]);
    expect(
      hideTechniciansFromPractice({ technicians: [{ id: 't1' }] }),
    ).toEqual({ technicians: [{ id: 't1' }] });
  });
  it('leaves files and dates alone', () => {
    const d = new Date();
    expect(hideTechniciansFromPractice({ at: d })).toEqual({ at: d });
  });
});
