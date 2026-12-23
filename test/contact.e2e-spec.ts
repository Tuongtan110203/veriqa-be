import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(60_000);

/** The website's contact form: a real email to Veriqa's mailbox, a copy to the sender, bots and bad input refused. */
describe('Contact form (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    t.mailer.sent.length = 0;
  });

  const send = (body: object) => t.http().post('/contact').send(body);
  const valid = {
    topic: 'sales',
    name: 'Lan Nguyen',
    email: ' Lan@Shop.VN ',
    company: 'Shop Co.',
    message: 'We are eight testers and would like a demo next week.',
    locale: 'vi',
  };
  const settle = () => new Promise((r) => setTimeout(r, 100));

  it('emails Veriqa (reply goes to the sender) and sends the sender a copy in their language, without signing in', async () => {
    const res = await send(valid).expect(200);
    expect(res.body.data).toEqual({ sent: true });
    await settle();
    const inbox = t.mailer.last('veriqa1102@gmail.com');
    expect(inbox).toMatchObject({ replyTo: 'lan@shop.vn' });
    expect(inbox?.subject).toContain('Sales & demo');
    expect(inbox?.text).toContain('eight testers');
    expect(inbox?.html).toContain('Shop Co.');
    const copy = t.mailer.last('lan@shop.vn');
    expect(copy?.subject).toBe('Veriqa đã nhận được tin nhắn của bạn');
  });

  it('escapes what people type in the email', async () => {
    await send({
      ...valid,
      name: '<b>Eve</b>',
      message: '<script>alert(1)</script> hello there',
    }).expect(200);
    const html = t.mailer.last('veriqa1102@gmail.com')?.html ?? '';
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('answers bots as if it worked, but sends nothing', async () => {
    await send({ ...valid, website: 'http://spam.example' }).expect(200);
    await settle();
    expect(t.mailer.sent).toHaveLength(0);
  });

  it('refuses incomplete or unknown input', async () => {
    for (const bad of [
      { ...valid, email: 'not-an-email' },
      { ...valid, message: 'short' },
      { ...valid, topic: 'jobs' },
      { ...valid, name: '' },
      { ...valid, extra: 1 },
    ]) {
      const res = await send(bad).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    }
    expect(t.mailer.sent).toHaveLength(0);
  });

  it('says so when the mail server is down, with the address to write to', async () => {
    const real = t.mailer.send.bind(t.mailer);
    t.mailer.send = () => Promise.reject(new Error('SMTP down'));
    try {
      const res = await send(valid).expect(503);
      expect((res.body as ErrorBody).error).toMatchObject({
        code: 'CONTACT_UNAVAILABLE',
      });
      expect((res.body as ErrorBody).error.message).toContain(
        'veriqa1102@gmail.com',
      );
    } finally {
      t.mailer.send = real;
    }
  });
});
