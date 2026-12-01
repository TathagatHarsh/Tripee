/* eslint-disable @typescript-eslint/no-explicit-any -- test fixtures poke at the message union */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/log', () => ({ log: vi.fn() }));
vi.mock('../lib/db', () => ({ db: {} }));
import { photoUrl, type WhatsAppMessage } from '../lib/whatsapp';
import { acceptedMessage, orderContacts, handedOverMessage, adminNewOrderMessage, cleanParam, adminCustomRequestMessage, customQuoteMessage, formatDue, offerMessage, queueWhatsApp, rupees, textMessage, updateMessage, verifyCodeMessage } from '../lib/whatsappMessages';

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

const facts = { orderId: 'ord1', ref: 'MC-AB12CD', totalPaise: 125000, dueAt: new Date('2026-10-10T10:30:00Z'), area: 'Jubilee Hills, Hyderabad 500033', cake: 'Chocolate Truffle · 1kg · eggless · message "Happy\nBirthday"' };
const params = (m: WhatsAppMessage, type: string) => (m as any).components.find((c: any) => c.type === type).parameters;
const bodyTexts = (m: WhatsAppMessage) => params(m, 'body').map((p: any) => p.text);

describe('builders', () => {
  it('cleanParam flattens whitespace, caps length, never returns empty', () => {
    expect(cleanParam('a\n\tb    c')).toBe('a b c'); expect(cleanParam('')).toBe('-'); expect(cleanParam(null)).toBe('-');
    expect(cleanParam('x'.repeat(200), 10)).toBe('x'.repeat(9) + '…');
  });
  it('rupees uses Indian grouping', () => { expect(rupees(125000)).toBe('1,250'); expect(rupees(189950)).toBe('1,899.50'); expect(rupees(10000000)).toBe('1,00,000'); });
  it('formatDue is IST', () => { expect(formatDue(new Date('2026-10-10T10:30:00Z'))).toBe('Sat 10 Oct, 4:00 pm'); expect(formatDue(null)).toBe('not set'); });
  it('offerMessage: photo header, 7 clean params, accept/reject payloads', () => {
    const m = offerMessage(facts, { assignmentId: 'as1', distanceKm: 2.04, earningPaise: 100000, replyMinutes: 15 });
    expect(m).toMatchObject({ type: 'template', name: 'order_offer' });
    expect(params(m, 'header')[0].image.link).toContain('/api/whatsapp/photo/ord1?s=');
    expect(bodyTexts(m)).toEqual(['MC-AB12CD', 'Chocolate Truffle · 1kg · eggless · message "Happy Birthday"', 'Sat 10 Oct, 4:00 pm', 'Jubilee Hills, Hyderabad 500033', '2.0', '1,000', '15']);
    const payloads = (m as any).components.filter((c: any) => c.type === 'button').map((c: any) => [c.index, c.parameters[0].payload]);
    expect(payloads).toEqual([['0', 'accept:as1'], ['1', 'reject:as1']]);
  });
  it('offerMessage handles unknown distance and earning', () => {
    const body = bodyTexts(offerMessage(facts, { assignmentId: 'as1', distanceKm: null, earningPaise: null, replyMinutes: 15 }));
    expect(body[4]).toBe('?'); expect(body[5]).toBe('-');
  });
  it('adminNewOrderMessage: photo + [ref, rupees, cake, due, area, contact]', () => {
    const m = adminNewOrderMessage({ ...facts, customerContact: 'Asha · +91 98765 43210' });
    expect(m).toMatchObject({ type: 'template', name: 'admin_new_order_v2' });
    expect(params(m, 'header')[0].image.link).toContain('/api/whatsapp/photo/ord1?s=');
    expect(bodyTexts(m)).toEqual(['MC-AB12CD', '1,250', 'Chocolate Truffle · 1kg · eggless · message "Happy Birthday"', 'Sat 10 Oct, 4:00 pm', 'Jubilee Hills, Hyderabad 500033', 'Asha · +91 98765 43210']);
  });
  it('adminNewOrderMessage in admin kitchen: v3 with Baking / Out for delivery / Delivered buttons', () => {
    const m = adminNewOrderMessage({ ...facts, customerContact: 'Asha' }, true);
    expect(m).toMatchObject({ type: 'template', name: 'admin_new_order_v3' });
    expect(bodyTexts(m)).toHaveLength(6);
    expect((m as any).components.filter((c: any) => c.type === 'button')).toEqual([
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'kitchen:baking MC-AB12CD' }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'kitchen:out for delivery MC-AB12CD' }] },
      { type: 'button', sub_type: 'quick_reply', index: '2', parameters: [{ type: 'payload', payload: 'kitchen:delivered MC-AB12CD' }] },
    ]);
  });
  it('adminNewOrderMessage contact: someone-else order, and "-" when missing', () => {
    const c = orderContacts({ customerName: 'Asha', customerPhone: '9876543210', recipientName: 'Ravi', deliveryLocation: { phone: '9123456789' } });
    expect(c.admin).toBe('Asha · +91 98765 43210 (deliver to Ravi · +91 91234 56789)');
    expect(bodyTexts(adminNewOrderMessage({ ...facts, customerContact: c.admin }))[5]).toBe(c.admin);
    expect(bodyTexts(adminNewOrderMessage(facts))).toHaveLength(6);
    expect(bodyTexts(adminNewOrderMessage(facts))[5]).toBe('-');
  });
  it('updateMessage: [ref, text]', () => {
    const m = updateMessage('MC-1', 'Sweet Crumbs accepted');
    expect(m).toMatchObject({ type: 'template', name: 'order_update' });
    expect(bodyTexts(m)).toEqual(['MC-1', 'Sweet Crumbs accepted']);
  });
  it('updateMessage allows 400 chars of text', () => {
    expect(bodyTexts(updateMessage('MC-1', 'y'.repeat(500)))[1]).toBe('y'.repeat(399) + '…');
  });
  const steps = [{ id: 'start:as1', title: 'Started' }, { id: 'ready:as1', title: 'Ready' }, { id: 'handover:as1', title: 'Handed over' }];
  const asha = { name: 'Asha', phone: '9876543210' };
  it('acceptedMessage gives the customer contact and the three steps', () => {
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1', customer: asha })).toEqual({ type: 'buttons',
      body: 'MC-1 is yours. Customer: Asha · +91 98765 43210. Tap each step as you go.', buttons: steps });
  });
  it('acceptedMessage formats a stored +91 number, falls back to raw and "Customer"', () => {
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1', customer: { name: ' Asha ', phone: '+91 98765 43210' } }).body).toContain('Customer: Asha · +91 98765 43210.');
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1', customer: { name: null, phone: ' 12345 ' } }).body).toContain('Customer: Customer · 12345.');
  });
  it('acceptedMessage adds the receiver for someone-else orders', () => {
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1', customer: asha, recipient: { name: 'Ravi', phone: '91234 56789' } }).body)
      .toBe('MC-1 is yours. Customer: Asha · +91 98765 43210. Deliver to: Ravi · +91 91234 56789. Tap each step as you go.');
  });
  it('acceptedMessage words the last step as collection for a pickup', () => {
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1', pickup: true, customer: asha }).buttons[2]).toEqual({ id: 'handover:as1', title: 'Ready for collection' });
  });
  it('acceptedMessage without a customer keeps the plain wording', () => {
    expect(acceptedMessage({ ref: 'MC-1', assignmentId: 'as1' }).body).toBe('MC-1 is yours. Tap each step as you go.');
  });
  it('orderContacts only reports a recipient who differs from the customer', () => {
    const o = { customerName: 'Asha', customerPhone: '9876543210', recipientName: 'Asha', deliveryLocation: { phone: '9876543210' } };
    expect(orderContacts(o).recipient).toBeUndefined();
    expect(orderContacts({ ...o, recipientName: 'Ravi', deliveryLocation: { phone: '9123456789' } }).recipient).toEqual({ name: 'Ravi', phone: '9123456789' });
    expect(orderContacts({ ...o, recipientName: null, deliveryLocation: null }).recipient).toBeUndefined();
  });
  it('handedOverMessage offers the final step, delivered or collected', () => {
    expect(handedOverMessage('MC-1', 'as1', false)).toEqual({ type: 'buttons', body: "✅ MC-1: out for delivery. Tap Delivered when the customer has the cake.",
      buttons: [{ id: 'deliver:as1', title: 'Delivered' }] });
    expect(handedOverMessage('MC-1', 'as1', true)).toEqual({ type: 'buttons', body: "✅ MC-1: ready for collection. Tap Collected when the customer has the cake.",
      buttons: [{ id: 'deliver:as1', title: 'Collected' }] });
  });
  it('textMessage wraps the body', () => { expect(textMessage('hi')).toEqual({ type: 'text', body: 'hi' }); });
  it('verifyCodeMessage: code in body and copy-code button 0', () => {
    const m = verifyCodeMessage('042917');
    expect(m).toEqual({ type: 'template', name: 'verify_code', components: [
      { type: 'body', parameters: [{ type: 'text', text: '042917' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '042917' }] },
    ] });
  });
});

describe('queueWhatsApp', () => {
  const tx = { notificationOutbox: { upsert: vi.fn() } } as any;
  it('writes nothing when WhatsApp is not configured', async () => {
    expect(await queueWhatsApp(tx, { orderId: 'o', kind: 'status_changed', to: ['9876543210'], dedupeKey: 'k', message: textMessage('x') })).toBe(0);
    expect(tx.notificationOutbox.upsert).not.toHaveBeenCalled();
  });
  it('one idempotent whatsapp row per unique normalised number', async () => {
    vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'tok'); vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', 'PNID');
    expect(await queueWhatsApp(tx, { orderId: 'o', kind: 'status_changed', to: ['98765 43210', '+919876543210', null, 'junk'], dedupeKey: 'k', message: textMessage('x') })).toBe(1);
    expect(tx.notificationOutbox.upsert).toHaveBeenCalledTimes(1);
    expect(tx.notificationOutbox.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { dedupeKey: 'k:919876543210' }, update: {},
      create: expect.objectContaining({ channel: 'whatsapp', destination: '919876543210', dedupeKey: 'k:919876543210' }) }));
  });
});

describe('custom cake builders', () => {
  const dueAt = new Date('2026-10-10T10:30:00Z');
  it('adminCustomRequestMessage: photo, cake, customer and address, a Maps pin button, Quote price and Cancel request', () => {
    const m = adminCustomRequestMessage({ id: 'cr1', ref: 'CR-ABC234', sizeKg: '1.5', flavour: 'Mango', cakeMessage: 'Happy\nBirthday', dueAt,
      name: 'Asha', phone: '919822200000', address: 'Road 1, Hyderabad 500034', lat: 17.4639, lng: 78.3671 });
    expect(m).toEqual({ type: 'template', name: 'admin_custom_request_v2', components: [
      { type: 'header', parameters: [{ type: 'image', image: { link: photoUrl('cr1') } }] },
      { type: 'body', parameters: ['CR-ABC234', '1.5 kg · Mango', 'Happy Birthday', 'Sat 10 Oct, 4:00 pm', 'Asha · +91 98222 00000', 'Road 1, Hyderabad 500034'].map((text) => ({ type: 'text', text })) },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '17.4639,78.3671' }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'cq_quote:cr1' }] },
      { type: 'button', sub_type: 'quick_reply', index: '2', parameters: [{ type: 'payload', payload: 'cq_no:cr1' }] },
    ] });
    expect(bodyTexts(adminCustomRequestMessage({ id: 'c', ref: 'R', sizeKg: '1', flavour: 'f', cakeMessage: null, dueAt, name: 'A', phone: '919822200000', address: 'x', lat: 1, lng: 2 }))[2]).toBe('-');
  });
  it('customQuoteMessage shows the chosen window when known', () => {
    const m = customQuoteMessage({ id: 'cr1', ref: 'CR-ABC234', token: 'tok', sizeKg: '2', dueAt, requestedFor: new Date(dueAt.getTime() - 2 * 3600000), requestedWindow: '14:00–16:00', quotePaise: 222000 });
    expect(bodyTexts(m)[2]).toBe('Sat 10 Oct, 14:00–16:00');
  });
  it('customQuoteMessage: exact components', () => {
    const m = customQuoteMessage({ id: 'cr1', ref: 'CR-ABC234', token: 'tok', sizeKg: '2', dueAt, quotePaise: 207000 });
    expect(m).toEqual({ type: 'template', name: 'custom_quote', components: [
      { type: 'header', parameters: [{ type: 'image', image: { link: photoUrl('cr1') } }] },
      { type: 'body', parameters: ['CR-ABC234', '2 kg', 'Sat 10 Oct, 4:00 pm', '2,070'].map((text) => ({ type: 'text', text })) },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok' }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'cq_decline:cr1' }] },
    ] });
  });
});
