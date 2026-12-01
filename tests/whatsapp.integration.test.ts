import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/auth', () => ({ getViewer: async () => ({ userId: 'test-admin', profile: { role: 'ADMIN' } }) }));
const defaultDistance = vi.hoisted(() => async (origins: unknown[]) => origins.map(() => ({ distanceKm: 2, estimatedMinutes: 10, source: 'test' })));
vi.mock('../lib/mapping', () => ({ getDistanceMatrix: vi.fn(defaultDistance) }));
import { db } from '../lib/db';
import { manualAssignment, moveFulfillment, respondToAssignment, startAssignment } from '../lib/assignment';
import { applyStatusTransition } from '../lib/orderTransition';
import { loadOrderFacts, whatsappNewOrder } from '../lib/whatsappEvents';
import { offerMessage } from '../lib/whatsappMessages';
import { handleInbound } from '../lib/whatsappInbound';
const url = process.env.ASSIGNMENT_TEST_DATABASE_URL;
const vendorIds: string[] = [], orderIds: string[] = [], orderRefs: string[] = [], productIds: string[] = [];
let serial = 0;
const ADMIN = '919000000001';
describe.skipIf(!url)('WhatsApp messages for every order step on isolated PostgreSQL', () => {
  beforeAll(() => { process.env.DATABASE_URL = url!; delete process.env.ASSIGNMENT_AUTO_REASSIGN; });
  beforeEach(() => {
    vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'tok'); vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', 'PNID');
    vi.stubEnv('WHATSAPP_APP_SECRET', 'secret'); vi.stubEnv('WHATSAPP_ADMIN_NUMBERS', '9000000001');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    delete process.env.ASSIGNMENT_AUTO_REASSIGN; delete process.env.ASSIGNMENT_AUTO_START;
    await db.order.updateMany({ where: { id: { in: orderIds } }, data: { currentAssignmentId: null } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.vendorInventory.deleteMany({ where: { vendorId: { in: vendorIds } } });
    await db.portalNotification.deleteMany({ where: { OR: [{ vendorId: { in: vendorIds } }, { orderRef: { in: orderRefs } }] } });
    await db.whatsAppCommand.deleteMany({ where: { vendorId: { in: vendorIds } } });
    await db.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await db.cakeProduct.deleteMany({ where: { id: { in: productIds } } });
    orderIds.length = orderRefs.length = vendorIds.length = productIds.length = 0;
  });
  afterAll(async () => { await db.$disconnect(); });
  async function fixture(available = true, count = 2) {
    const product = await db.cakeProduct.create({ data: { slug: `wa-test-${Date.now()}-${++serial}`, name: 'Chocolate Truffle', description: 'Test', category: 'chocolate', pricePaise: 189900, sizeBand: '2kg' } }); productIds.push(product.id);
    const vendors = [];
    for (let i = 0; i < count; i++) {
      const v = await db.vendor.create({ data: { name: `Test Bakery ${i}`, locationSetAt: new Date(), phone: `98765 4321${i}`, isAcceptingOrders: true, fulfillsAllProducts: true, latitude: 17.43 + i * 0.001, longitude: 78.4, serviceRadiusKm: 20 } }); vendorIds.push(v.id); vendors.push(v);
      await db.vendorInventory.create({ data: { vendorId: v.id, productId: product.id, productName: product.name, sizeBand: '2kg', eggType: 'eggless', isAvailable: available } });
    }
    const order = await db.order.create({ data: { ref: `WA-${Date.now()}-${++serial}`, cakeProductId: product.id, config: { size: '2kg', eggless: true }, cakeName: 'Chocolate Truffle', status: 'confirmed', totalPaise: 189900, productSubtotalPaise: 180000, payablePaise: 189900, priceBreakdown: {}, deliverySlot: 'standard', leadHours: 24, dueAt: new Date(Date.now() + 86400000), deliveryLocation: { latitude: 17.43, longitude: 78.4 } } });
    orderIds.push(order.id); orderRefs.push(order.ref);
    return { product, vendors, order };
  }
  const wa = (orderId: string) => db.notificationOutbox.findMany({ where: { orderId, channel: 'whatsapp' }, orderBy: { createdAt: 'asc' } });
  const current = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { currentAssignment: true } })).currentAssignment!;
  type Comp = { type: string; parameters: { text?: string; image?: { link: string } }[] };
  const comps = (row: { payload: unknown }) => (row.payload as { components: Comp[] }).components;
  const bodyText = (row: { payload: unknown }) => comps(row).find(c => c.type === 'body')!.parameters.map(p => p.text);
  const adminTexts = async (orderId: string) => (await wa(orderId)).filter(r => r.destination === ADMIN).map(r => bodyText(r)[1]);
  const cakeRow = (orderId: string, position: number, cakeName: string, sizeBand: string, eggType: 'egg' | 'eggless', message?: string) =>
    db.orderCake.create({ data: { orderId, position, cakeName, sizeBand, eggType, message, config: {}, priceBreakdown: {}, totalPaise: 100, allergens: [], servesMin: 1, servesMax: 2, productionSpec: {} } });

  it('a message with no matching order stays non-actionable when an order arrives later', async () => {
    const { order, vendors } = await fixture(true, 1);
    const fetchMock = vi.fn().mockImplementation(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    const message = { id: 'wamid.no-target', from: '919876543210', text: 'accept' };
    await handleInbound(message);
    await manualAssignment(order.ref, vendors[0].id, null);
    await handleInbound(message);
    expect((await current(order.id)).assignmentStatus).toBe('OFFERED');
  });
  it('a retry after reply-write failure never acts on a different order', async () => {
    const { order, vendors, product } = await fixture(true, 1);
    await manualAssignment(order.ref, vendors[0].id, null);
    const original = db.notificationOutbox.upsert.bind(db.notificationOutbox);
    const spy = vi.spyOn(db.notificationOutbox, 'upsert').mockImplementation((args) => {
      if (args.where.dedupeKey?.startsWith('wa-reply:audit-replayed:')) throw new Error('simulated reply database failure');
      return original(args);
    });
    const message = { id: 'audit-replayed', from: '919876543210', text: 'accept' };
    await expect(handleInbound(message)).rejects.toThrow('simulated reply database failure');
    spy.mockRestore();
    expect((await current(order.id)).assignmentStatus).toBe('ACCEPTED');
    const second = await db.order.create({ data: { ref: `AUDIT-${Date.now()}`, cakeProductId: product.id, config: {size:'2kg',eggless:true}, cakeName:'Test', status:'confirmed', totalPaise:189900, productSubtotalPaise:180000, payablePaise:189900, priceBreakdown:{}, deliverySlot:'standard', leadHours:24, dueAt:new Date(Date.now()+86400000), deliveryLocation:{latitude:17.43,longitude:78.4} } });
    orderIds.push(second.id); orderRefs.push(second.ref);
    await manualAssignment(second.ref, vendors[0].id, null);
    await handleInbound(message);
    expect((await current(second.id)).assignmentStatus).toBe('OFFERED');
  });

  it('an offer queues the vendor template and an admin update', async () => {
    const { order, vendors } = await fixture(); await manualAssignment(order.ref, vendors[0].id, null);
    const rows = await wa(order.id); const offer = await current(order.id);
    const toVendor = rows.find(r => r.destination === '919876543210')!;
    expect(toVendor.payload).toMatchObject({ type: 'template', name: 'order_offer' });
    expect(JSON.stringify(toVendor.payload)).toContain(`accept:${offer.id}`);
    expect(bodyText(toVendor)).toEqual([order.ref, 'Chocolate Truffle · 2kg · eggless', expect.any(String), '-', '2.0', expect.any(String), '15']);
    expect(bodyText(rows.find(r => r.destination === ADMIN)!)).toEqual([order.ref, 'Offered to Test Bakery 0 (2.0 km)']);
  });
  it('a vendor without a phone is flagged to the admin', async () => {
    const { order, vendors } = await fixture(); await db.vendor.update({ where: { id: vendors[0].id }, data: { phone: null } });
    await manualAssignment(order.ref, vendors[0].id, null);
    const rows = await wa(order.id);
    expect(rows).toHaveLength(1);
    expect(bodyText(rows[0])[1]).toBe('Offered to Test Bakery 0 (2.0 km) - no WhatsApp number on file');
  });
  it('rejection, acceptance and every production step reach the admin', async () => {
    const { order, vendors } = await fixture(); await manualAssignment(order.ref, vendors[0].id, null);
    await respondToAssignment(vendors[0].id, order.ref, (await current(order.id)).id, 'REJECTED', 'Oven unavailable');
    await manualAssignment(order.ref, vendors[1].id, null);
    const row = await current(order.id); await respondToAssignment(vendors[1].id, order.ref, row.id, 'ACCEPTED');
    for (const status of ['in_preparation', 'ready', 'handed_over'] as const) expect(await moveFulfillment(vendors[1].id, order.ref, status, row.id)).toBe(true);
    expect(await adminTexts(order.id)).toEqual([
      'Offered to Test Bakery 0 (2.0 km)', 'Test Bakery 0 rejected: Oven unavailable', 'Offered to Test Bakery 1 (2.0 km)', 'Test Bakery 1 accepted',
      'Test Bakery 1 started preparing', 'Test Bakery 1 marked it ready', 'Test Bakery 1 handed it over',
    ]);
  });
  it('cancellation tells the admin and the vendor that held it', async () => {
    const { order, vendors } = await fixture(); await manualAssignment(order.ref, vendors[0].id, null);
    await respondToAssignment(vendors[0].id, order.ref, (await current(order.id)).id, 'ACCEPTED');
    expect(await applyStatusTransition(order.ref, 'cancelled', null, 'Customer asked')).toBe(true);
    const rows = await wa(order.id);
    expect(rows.filter(r => r.destination === ADMIN).map(r => bodyText(r)[1])).toContain('Cancelled: Customer asked');
    const toVendor = rows.filter(r => r.destination === '919876543210' && r.kind === 'order_cancelled');
    expect(toVendor.map(r => bodyText(r))).toEqual([[order.ref, 'Cancelled. Please stop work on this order.']]);
  });
  it('taking an order back from a bakery tells that bakery and the admin', async () => {
    const { order, vendors } = await fixture(); await manualAssignment(order.ref, vendors[0].id, null);
    await respondToAssignment(vendors[0].id, order.ref, (await current(order.id)).id, 'ACCEPTED');
    await manualAssignment(order.ref, vendors[1].id, null);
    const rows = await wa(order.id);
    expect(rows.filter(r => r.destination === '919876543210' && r.kind === 'status_changed').map(r => bodyText(r)[1])).toContain('Taken back by MakeYourCakes. Please stop work on this order.');
    expect(await adminTexts(order.id)).toContain('Taken from Test Bakery 0 and reassigned');
  });
  it('no bakery left: the order is cancelled and the admin told once, for information', async () => {
    process.env.ASSIGNMENT_AUTO_START = 'true'; const { order } = await fixture(false); await startAssignment(order.ref);
    const [text] = await adminTexts(order.id);
    expect(text).toContain('Cancelled: No bakery near you'); expect(text).not.toContain('Assign it');
    await startAssignment(order.ref); expect(await adminTexts(order.id)).toHaveLength(1);
  });
  it('new order: admin template with the signed photo link and every cake named', async () => {
    const { order } = await fixture();
    await cakeRow(order.id, 0, 'Chocolate Truffle', '1kg', 'eggless'); await cakeRow(order.id, 1, 'Red Velvet', '500g', 'egg');
    await db.$transaction(tx => whatsappNewOrder(tx, order.id));
    const row = (await wa(order.id)).find(r => r.destination === ADMIN)!;
    expect(row.payload).toMatchObject({ type: 'template', name: 'admin_new_order_v2' });
    expect(comps(row).find(c => c.type === 'header')!.parameters[0].image!.link).toContain(`/api/whatsapp/photo/${order.id}?s=`);
    expect(bodyText(row)[2]).toContain('Chocolate Truffle'); expect(bodyText(row)[2]).toContain('Red Velvet');
  });
  it("a long multi-cake order keeps the customer's message inside the offer's cake param", async () => {
    const { order } = await fixture();
    for (let i = 0; i < 4; i++) await cakeRow(order.id, i, `Celebration Chocolate Truffle Deluxe ${i}`, '2kg', 'eggless', i === 1 ? 'Happy  birthday\nAsha' : undefined);
    const facts = await db.$transaction(tx => loadOrderFacts(tx, order.id));
    expect(facts.cake.length).toBeLessThanOrEqual(120); expect(facts.cake).toContain('…'); expect(facts.cake.endsWith('· message "Happy birthday Asha"')).toBe(true);
    const offer = offerMessage(facts, { assignmentId: 'a1', distanceKm: 1, earningPaise: 100, replyMinutes: 15 });
    expect(JSON.stringify(offer)).toContain('message \\"Happy birthday Asha\\"');
  });
  /* The customer hears from us only when the order is confirmed, sent out and delivered, or cancelled. */
  const customerTemplates = async (orderId: string) =>
    (await wa(orderId)).filter(r => r.destination === '919988776655').map(r => (r.payload as { name: string }).name);
  it('the customer gets confirmed, out for delivery and delivered, and nothing while it is baked', async () => {
    const { order } = await fixture();
    await db.order.update({ where: { id: order.id }, data: { customerPhone: '99887 76655', customerName: 'Asha Rao' } });
    await db.$transaction(tx => whatsappNewOrder(tx, order.id));
    const [confirmed] = (await wa(order.id)).filter(r => r.destination === '919988776655');
    expect(confirmed.payload).toMatchObject({ type: 'template', name: 'customer_order_confirmed' });
    expect(bodyText(confirmed)[0]).toBe('Asha'); expect(bodyText(confirmed)[1]).toContain('Chocolate Truffle');
    await applyStatusTransition(order.ref, 'in_kitchen', null);
    await applyStatusTransition(order.ref, 'out_for_delivery', null);
    await applyStatusTransition(order.ref, 'delivered', null);
    expect(await customerTemplates(order.id)).toEqual(['customer_order_confirmed', 'customer_out_for_delivery', 'customer_order_delivered']);
  });
  it('a cancelled customer is told, without the staff cancel reason', async () => {
    const { order } = await fixture();
    await db.order.update({ where: { id: order.id }, data: { customerPhone: '99887 76655', customerName: null } });
    await applyStatusTransition(order.ref, 'cancelled', null, 'Internal: supplier ran out');
    const rows = (await wa(order.id)).filter(r => r.destination === '919988776655');
    expect(rows.map(r => (r.payload as { name: string }).name)).toEqual(['customer_order_cancelled']);
    expect(bodyText(rows[0])[0]).toBe('there');
    expect(JSON.stringify(rows[0].payload)).not.toContain('supplier');
  });
  it('nothing is queued when WhatsApp is not configured', async () => {
    vi.unstubAllEnvs(); const { order, vendors } = await fixture(); await manualAssignment(order.ref, vendors[0].id, null);
    expect(await wa(order.id)).toHaveLength(0);
  });
  describe('vendor replies', () => {
    const sent = vi.fn();
    beforeEach(() => { sent.mockReset(); sent.mockResolvedValue({ ok: true, json: async () => ({}) }); vi.stubGlobal('fetch', sent); });
    // Answers not tied to an order (help, a stranger's auto-reply) outlive the order: clear them, or a rerun's same ids look answered.
    afterEach(async () => { vi.unstubAllGlobals(); await db.notificationOutbox.deleteMany({ where: { orderId: null, dedupeKey: { startsWith: 'wa-' } } }); });
    /** A queued answer's text: every answer goes through the outbox, so a redelivered message is answered once. */
    const queuedText = async (key: string) => ((await db.notificationOutbox.findFirst({ where: { dedupeKey: { startsWith: key } } }))?.payload as { body?: string } | undefined)?.body;
    const directTexts = () => sent.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body).text.body as string);
    const offered = async () => { const f = await fixture(); await manualAssignment(f.order.ref, f.vendors[0].id, null); return { ...f, offer: await current(f.order.id) }; };

    it('accept by button accepts and replies with the step buttons', async () => {
      const { order, offer } = await offered();
      await handleInbound({ id: 'wamid.1', from: '919876543210', payload: `accept:${offer.id}` });
      expect((await current(order.id)).assignmentStatus).toBe('ACCEPTED');
      const reply = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: 'wa-reply:wamid.1:919876543210' } });
      expect(reply.payload).toMatchObject({ type: 'buttons', buttons: [{ id: `start:${offer.id}` }, {}, {}] });
    });
    it('typed "order started" after a website accept starts preparation', async () => {
      const { order, vendors, offer } = await offered();
      await respondToAssignment(vendors[0].id, order.ref, offer.id, 'ACCEPTED');
      await handleInbound({ id: 'wamid.2', from: '919876543210', text: 'Order started' });
      expect((await current(order.id)).status).toBe('in_preparation');
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('in_kitchen');
    });
    const orderStatus = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status;
    const replyTo = (msgId: string) => db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: `wa-reply:${msgId}:919876543210` } });
    it('handed over sends the order out and offers Delivered, which closes it', async () => {
      const { order, vendors, offer } = await offered();
      await respondToAssignment(vendors[0].id, order.ref, offer.id, 'ACCEPTED');
      for (const s of ['in_preparation', 'ready'] as const) await moveFulfillment(vendors[0].id, order.ref, s, offer.id);
      await handleInbound({ id: 'wamid.7', from: '919876543210', payload: `handover:${offer.id}` });
      expect(await orderStatus(order.id)).toBe('out_for_delivery');
      expect((await replyTo('wamid.7')).payload).toMatchObject({ type: 'buttons', buttons: [{ id: `deliver:${offer.id}`, title: 'Delivered' }] });
      await handleInbound({ id: 'wamid.8', from: '919876543210', text: 'delivered' });
      expect(await orderStatus(order.id)).toBe('delivered');
      expect((await replyTo('wamid.8')).payload).toEqual({ type: 'text', body: `✅ ${order.ref}: delivered. Thank you!` });
    });
    it('a pickup reads as collection all the way, and Collected closes it', async () => {
      const { order, offer } = await offered();
      await db.order.update({ where: { id: order.id }, data: { fulfillmentMethod: 'pickup' } });
      await handleInbound({ id: 'wamid.9', from: '919876543210', payload: `accept:${offer.id}` });
      expect((await replyTo('wamid.9')).payload).toMatchObject({ buttons: [{}, {}, { id: `handover:${offer.id}`, title: 'Ready for collection' }] });
      for (const [id, text] of [['wamid.10', 'started'], ['wamid.11', 'ready'], ['wamid.12', 'handed over']]) await handleInbound({ id, from: '919876543210', text });
      expect(await orderStatus(order.id)).toBe('out_for_delivery');
      expect((await replyTo('wamid.12')).payload).toMatchObject({ buttons: [{ id: `deliver:${offer.id}`, title: 'Collected' }] });
      await handleInbound({ id: 'wamid.13', from: '919876543210', text: 'Collected' });
      expect(await orderStatus(order.id)).toBe('delivered');
      expect((await replyTo('wamid.13')).payload).toEqual({ type: 'text', body: `✅ ${order.ref}: collected. Thank you!` });
    });
    it('delivered before the cake has left is refused', async () => {
      const { order, vendors, offer } = await offered();
      await respondToAssignment(vendors[0].id, order.ref, offer.id, 'ACCEPTED');
      await handleInbound({ id: 'wamid.14', from: '919876543210', text: 'delivered' });
      expect(await orderStatus(order.id)).toBe('confirmed');
      expect(await queuedText('wa-reply:wamid.14:')).toBe('Nothing to mark delivered right now.');
      expect(sent).not.toHaveBeenCalled();
    });
    it('a retried webhook message gets one reply', async () => {
      const { order, offer } = await offered();
      for (let i = 0; i < 2; i++) await handleInbound({ id: 'wamid.3', from: '919876543210', payload: `accept:${offer.id}` });
      expect((await current(order.id)).assignmentStatus).toBe('ACCEPTED');
      expect(await db.notificationOutbox.count({ where: { dedupeKey: { startsWith: 'wa-reply:wamid.3:' } } })).toBe(1);
      expect(directTexts()).toEqual([]); expect(sent).not.toHaveBeenCalled();
    });
    it("another vendor's assignment id is refused", async () => {
      const { order, offer } = await offered();
      await handleInbound({ id: 'wamid.4', from: '919876543211', payload: `accept:${offer.id}` });
      expect((await current(order.id)).assignmentStatus).toBe('OFFERED');
      expect(await queuedText('wa-reply:wamid.4:919876543211')).toBe("That order isn't waiting on you any more.");
    });
    it('the admin number that is also a vendor acts as that vendor', async () => {
      vi.stubEnv('WHATSAPP_ADMIN_NUMBERS', '9876543210');
      const { order } = await offered();
      await handleInbound({ id: 'wamid.5', from: '919876543210', text: 'yes' });
      expect((await current(order.id)).assignmentStatus).toBe('ACCEPTED');
      expect(directTexts()).toEqual([]);
    });
    it('a stranger gets the fixed line, once a day', async () => {
      await handleInbound({ id: 'wamid.6', from: '919111111111', text: 'hi' });
      await handleInbound({ id: 'wamid.6b', from: '919111111111', text: 'hello?' });
      expect(await queuedText('wa-auto:')).toContain('only sends MakeYourCakes order updates');
      expect(await db.notificationOutbox.count({ where: { dedupeKey: { startsWith: 'wa-auto:' }, destination: '919111111111' } })).toBe(1);
    });
  });
  describe('admin kitchen: the admin moves orders by replying', () => {
    const adminReplies = async (orderId: string) => (await wa(orderId)).filter(r => r.destination === ADMIN && (r.payload as { type: string }).type === 'text').map(r => (r.payload as { body: string }).body);
    async function kitchenOrder() {
      vi.stubEnv('ADMIN_KITCHEN', 'true');
      const { order } = await fixture(true, 0);
      const ref = `MC-T${Date.now()}${++serial}`;
      await db.order.update({ where: { id: order.id }, data: { ref, customerPhone: '99887 76655' } });
      orderRefs.push(ref);
      return { ...order, ref };
    }
    it('out for delivery then delivered moves the order and tells the customer', async () => {
      const order = await kitchenOrder();
      await handleInbound({ id: 'wamid.k1', from: ADMIN, text: `Out for delivery ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('out_for_delivery');
      await handleInbound({ id: 'wamid.k2', from: ADMIN, text: `delivered ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('delivered');
      expect(await customerTemplates(order.id)).toEqual(['customer_out_for_delivery', 'customer_order_delivered']);
      expect(await adminReplies(order.id)).toEqual([`✅ ${order.ref}: Out for delivery`, `✅ ${order.ref}: Delivered`]);
    });
    it('the new-order buttons move the order like typing does', async () => {
      const order = await kitchenOrder();
      await handleInbound({ id: 'wamid.kb1', from: ADMIN, text: 'Out for delivery', payload: `kitchen:out for delivery ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('out_for_delivery');
      await handleInbound({ id: 'wamid.kb2', from: ADMIN, text: 'Delivered', payload: `kitchen:delivered ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('delivered');
      expect(await adminReplies(order.id)).toEqual([`✅ ${order.ref}: Out for delivery`, `✅ ${order.ref}: Delivered`]);
    });
    it('a re-delivered message acts once', async () => {
      const order = await kitchenOrder();
      for (let i = 0; i < 2; i++) await handleInbound({ id: 'wamid.k3', from: ADMIN, text: `baking ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('in_kitchen');
      expect(await adminReplies(order.id)).toEqual([`✅ ${order.ref}: In the kitchen`]);
    });
    it('without admin kitchen the admin number still only gets updates', async () => {
      const order = await kitchenOrder();
      vi.stubEnv('ADMIN_KITCHEN', 'false');
      await handleInbound({ id: 'wamid.k4', from: ADMIN, text: `delivered ${order.ref}` });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('confirmed');
    });
  });
  it('queues the confirmation email when a pickup order is confirmed', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test'); vi.stubEnv('EMAIL_FROM', 'orders@example.com');
    const { order } = await fixture(true, 1);
    await db.order.update({ where: { id: order.id }, data: { status: 'draft', fulfillmentMethod: 'pickup', customerEmail: 'asha@example.com' } });
    expect(await applyStatusTransition(order.ref, 'confirmed', null)).toBe(true);
    const rows = await db.notificationOutbox.findMany({ where: { orderId: order.id, channel: 'email' } });
    expect(rows).toMatchObject([{ destination: 'asha@example.com', dedupeKey: `email:order:${order.id}:confirmed` }]);
  });
  it('retires an unsent confirmation email when the order is cancelled', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test'); vi.stubEnv('EMAIL_FROM', 'orders@example.com');
    const { order } = await fixture(true, 1);
    await db.order.update({ where: { id: order.id }, data: { status: 'draft', fulfillmentMethod: 'pickup', customerEmail: 'asha@example.com' } });
    await applyStatusTransition(order.ref, 'confirmed', null);
    expect(await applyStatusTransition(order.ref, 'cancelled', null, 'Customer asked')).toBe(true);
    const [row] = await db.notificationOutbox.findMany({ where: { orderId: order.id, channel: 'email' } });
    expect(row).toMatchObject({ status: 'failed', attempts: 8, lastError: 'order_cancelled' });
  });
});
