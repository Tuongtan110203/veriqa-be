import { Controller, Get, INestApplication, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { setupApp } from '../src/app.setup';

@Controller('ip')
class IpController {
  @Get()
  ip(@Req() req: Request) {
    return { ip: req.ip };
  }
}

/** TRUST_PROXY decides which address rate limiting sees. */
describe('trust proxy (e2e)', () => {
  const before = process.env.TRUST_PROXY;
  let app: INestApplication;

  async function ipSeen(setting: string | undefined, forwarded: string) {
    if (setting === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = setting;
    const mod = await Test.createTestingModule({
      controllers: [IpController],
    }).compile();
    app = mod.createNestApplication();
    setupApp(app);
    await app.init();
    const res = await request(app.getHttpServer() as never)
      .get('/ip')
      .set('X-Forwarded-For', forwarded);
    await app.close();
    return (res.body as { data: { ip: string } }).data.ip;
  }

  afterAll(() => {
    if (before === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = before;
  });

  it.each([undefined, '', '0', '-1', 'true', '1.5'])(
    'ignores X-Forwarded-For when TRUST_PROXY is %p',
    async (setting) => {
      expect(await ipSeen(setting, '203.0.113.9')).not.toBe('203.0.113.9');
    },
  );

  it('uses the address added by one proxy, not one the client made up', async () => {
    expect(await ipSeen('1', '198.51.100.1, 203.0.113.9')).toBe('203.0.113.9');
  });
});
