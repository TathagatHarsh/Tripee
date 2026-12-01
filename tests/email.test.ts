import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const loadInvoicePdf = vi.hoisted(() => vi.fn());
vi.mock('../lib/invoiceLoad', () => ({ loadInvoicePdf }));
import { sendEmail } from '../lib/email';

const fetchMock = vi.fn();
const row = { id: 'n1', destination: 'asha@example.com', payload: { subject: 'S', text: 'T', html: '<p>H</p>' } };

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('EMAIL_FROM', 'MakeYourCakes <orders@makeyourcakes.com>');
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('posts one Resend email with idempotency key, from and reply-to', async () => {
  await sendEmail(row);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(init.method).toBe('POST');
  expect(init.headers.authorization).toBe('Bearer re_test');
  expect(init.headers['idempotency-key']).toBe('n1');
  expect(JSON.parse(init.body)).toEqual({
    from: 'MakeYourCakes <orders@makeyourcakes.com>',
    to: ['asha@example.com'],
    reply_to: 'hello@makeyourcakes.com',
    subject: 'S', text: 'T', html: '<p>H</p>',
  });
});

it('maps failures to error codes', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 429 });
  await expect(sendEmail(row)).rejects.toThrow('email_provider_429');
  await expect(sendEmail({ ...row, destination: null })).rejects.toThrow('email_destination_missing');
  vi.stubEnv('RESEND_API_KEY', '');
  await expect(sendEmail(row)).rejects.toThrow('email_provider_unconfigured');
});

it('attaches the invoice when the payload names one', async () => {
  loadInvoicePdf.mockResolvedValue({ filename: 'INV-2627-00008.pdf', bytes: Uint8Array.of(37, 80, 68, 70) });
  await sendEmail({ ...row, payload: { ...row.payload, invoiceOrderId: 'o1' } });
  expect(loadInvoicePdf).toHaveBeenCalledWith({ id: 'o1' }, 'system');
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.attachments).toEqual([{ filename: 'INV-2627-00008.pdf', content: 'JVBERg==' }]);
  expect(body).not.toHaveProperty('invoiceOrderId');
});

it('fails the send when the invoice cannot be loaded, so the outbox retries', async () => {
  loadInvoicePdf.mockResolvedValue(null);
  await expect(sendEmail({ ...row, payload: { ...row.payload, invoiceOrderId: 'o1' } })).rejects.toThrow('email_invoice_missing');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('on the final attempt, sends without the invoice rather than not at all', async () => {
  loadInvoicePdf.mockRejectedValue(new Error('render exploded'));
  const payload = { subject: 'S', text: 'Hi\n\nYour invoice INV/2627/00008 is attached.\n\nBye', html: '<p>Your invoice INV/2627/00008 is attached.</p>', invoiceOrderId: 'o1' };
  await sendEmail({ ...row, payload }, { finalAttempt: true });
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body).not.toHaveProperty('attachments');
  expect(body.text).toContain('Your invoice INV/2627/00008 is available on request: just reply to this email.');
  expect(body.html).toContain('Your invoice INV/2627/00008 is available on request: just reply to this email.');
});

it('before the final attempt, a failed invoice still fails the send for retry', async () => {
  loadInvoicePdf.mockRejectedValue(new Error('render exploded'));
  await expect(sendEmail({ ...row, payload: { ...row.payload, invoiceOrderId: 'o1' } })).rejects.toThrow('render exploded');
  expect(fetchMock).not.toHaveBeenCalled();
});
