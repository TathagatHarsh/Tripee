import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/db', () => ({ db: {} }));
vi.mock('../lib/assignment', () => ({ respondToAssignment: vi.fn(), moveFulfillment: vi.fn(), AssignmentConflict: class extends Error {} }));
import { parseAdminCommand, parseInbound, pickOrderToMove, pickTarget, type OpenRow } from '../lib/whatsappInbound';

describe('parseInbound', () => {
  it.each([
    [{ payload: 'accept:as1' }, { action: 'accept', assignmentId: 'as1' }], [{ payload: 'handover:as1', text: 'Handed over' }, { action: 'handover', assignmentId: 'as1' }],
    [{ text: 'Order started' }, { action: 'start' }], [{ text: 'STARTED mc-ab12cd' }, { action: 'start', ref: 'MC-AB12CD' }],
    [{ text: 'Started ✅' }, { action: 'start' }], [{ text: 'READY!!' }, { action: 'ready' }], [{ text: 'picked up' }, { action: 'handover' }],
    [{ text: 'order\nstarted' }, { action: 'start' }], [{ text: 'handed\tover' }, { action: 'handover' }], [{ text: 'ok' }, { action: 'accept' }], [{ text: 'No' }, { action: 'reject' }],
    [{ payload: 'deliver:as1', text: 'Delivered' }, { action: 'deliver', assignmentId: 'as1' }], [{ text: 'Delivered' }, { action: 'deliver' }],
    [{ text: 'order delivered MC-AB12' }, { action: 'deliver', ref: 'MC-AB12' }], [{ text: 'Collected' }, { action: 'deliver' }],
  ])('parses %j', (input, want) => expect(parseInbound(input)).toEqual(want));
  it.each([{ text: 'hello' }, { text: '' }, { payload: 'delete:as1' }, {}])('ignores %j', input => expect(parseInbound(input)).toBeNull());
});

const row = (id: string, ref: string, assignmentStatus: string, status: string, orderStatus = 'confirmed') => ({ id, orderId: `o-${id}`, ref, assignmentStatus, status, orderStatus, pickup: false }) as OpenRow;
describe('pickTarget', () => {
  it('none / one / many / ref filter / step fit', () => {
    const offered = [row('a', 'MC-1', 'OFFERED', 'assigned'), row('b', 'MC-2', 'OFFERED', 'assigned')];
    expect(pickTarget('start', offered)).toEqual({ kind: 'none' });
    expect(pickTarget('accept', offered)).toEqual({ kind: 'many', refs: ['MC-1', 'MC-2'] });
    expect(pickTarget('accept', offered, 'MC-2')).toEqual({ kind: 'one', row: offered[1] });
    expect(pickTarget('ready', [row('c', 'MC-3', 'ACCEPTED', 'in_preparation')])).toMatchObject({ kind: 'one' });
    expect(pickTarget('handover', [row('c', 'MC-3', 'ACCEPTED', 'in_preparation')])).toEqual({ kind: 'none' });
  });
  it('delivered fits only a handed-over order that is out for delivery', () => {
    expect(pickTarget('deliver', [row('d', 'MC-4', 'ACCEPTED', 'handed_over', 'out_for_delivery')])).toMatchObject({ kind: 'one' });
    expect(pickTarget('deliver', [row('d', 'MC-4', 'ACCEPTED', 'handed_over', 'in_kitchen')])).toEqual({ kind: 'none' });
    expect(pickTarget('deliver', [row('d', 'MC-4', 'ACCEPTED', 'ready', 'in_kitchen')])).toEqual({ kind: 'none' });
  });
});

describe('parseAdminCommand', () => {
  it.each([
    ['Out for delivery MC-AB12', { to: 'out_for_delivery', ref: 'MC-AB12' }], ['dispatched', { to: 'out_for_delivery' }],
    ['Delivered ✅', { to: 'delivered' }], ['delivered mc-x9', { to: 'delivered', ref: 'MC-X9' }], ['Baking', { to: 'in_kitchen' }],
    ['started MC-1', { to: 'in_kitchen', ref: 'MC-1' }], ['on the way', { to: 'out_for_delivery' }],
  ])('parses %j', (text, want) => expect(parseAdminCommand(text)).toEqual(want));
  it.each(['1800', 'hello', 'accept', '', null])('ignores %j', (text) => expect(parseAdminCommand(text)).toBeNull());
});

describe('pickOrderToMove', () => {
  const rows = [{ ref: 'MC-A', status: 'confirmed' }, { ref: 'MC-B', status: 'in_kitchen' }, { ref: 'MC-C', status: 'out_for_delivery' }] as const;
  it('without a ref, only orders one step away count', () => {
    expect(pickOrderToMove('delivered', [...rows])).toEqual({ kind: 'one', row: rows[2] });
    expect(pickOrderToMove('out_for_delivery', [...rows])).toEqual({ kind: 'one', row: rows[1] });
    expect(pickOrderToMove('in_kitchen', [rows[1]])).toEqual({ kind: 'none' });
  });
  it('two orders one step away asks which', () => {
    expect(pickOrderToMove('in_kitchen', [rows[0], { ref: 'MC-D', status: 'confirmed' }])).toEqual({ kind: 'many', refs: ['MC-A', 'MC-D'] });
  });
  it('with a ref, any earlier step moves forward; a later one does not', () => {
    expect(pickOrderToMove('delivered', [...rows], 'MC-A')).toEqual({ kind: 'one', row: rows[0] });
    expect(pickOrderToMove('in_kitchen', [...rows], 'MC-C')).toEqual({ kind: 'none' });
  });
});
