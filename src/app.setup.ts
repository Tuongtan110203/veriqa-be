import { type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AllExceptionsFilter } from './common/http/all-exceptions.filter';
import {
  corsOrigins,
  crossSiteWriteGuard,
  trustedOrigins,
} from './common/http/origins';
import { ResponseEnvelopeInterceptor } from './common/http/response.interceptor';
import { appValidationPipe } from './common/http/validation';

/**
 * Everything main.ts and the e2e tests share: cookies, validation, the response envelope,
 * CORS, Swagger UI at /swagger.
 */
export function setupApp(app: INestApplication) {
  // Largest bodies: a test-case import (≤ 1000 rows, see test-cases.dto.ts) and an inline avatar
  // (≤ 150 KB, see profile.dto.ts). Express' default is 100 KB.
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  // Behind a reverse proxy every request arrives from the proxy, so all users would share one rate limit.
  // TRUST_PROXY = how many proxies to believe; unset, X-Forwarded-For is ignored (anyone can send it).
  const proxies = Number(process.env.TRUST_PROXY ?? 0);
  if (Number.isInteger(proxies) && proxies > 0)
    (app as NestExpressApplication).set('trust proxy', proxies);
  app.use(cookieParser());
  // the product and admin session cookies (auth.config.ts)
  app.use(
    crossSiteWriteGuard(trustedOrigins(), [
      'veriqa_session',
      'veriqa_admin_session',
    ]),
  );
  app.useGlobalPipes(appValidationPipe());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors({
    // one origin or several, separated by commas (e.g. the site and a Vercel preview domain)
    origin: corsOrigins(),
    credentials: true,
    // lets the FE read the file name of downloads (run reports)
    exposedHeaders: ['Content-Disposition'],
  });

  const doc = new DocumentBuilder()
    .setTitle('Veriqa API')
    .setDescription(
      'Phase 0. Sign in with POST /auth/login (or /auth/verify-email) — the browser keeps the ' +
        'veriqa_session cookie and sends it on the next calls. Without SMTP configured, verification codes and reset links are printed in the server log.\n\n' +
        'Every response uses one envelope. Success: `{ "success": true, "data": …, "meta"?: … }`. ' +
        'Failure: `{ "success": false, "error": { "code", "message", "details"?, "path", "timestamp" } }` — ' +
        'switch on `error.code`; validation failures are `VALIDATION_FAILED` with per-field messages in `error.details`. ' +
        'The schemas below describe the `data` part.',
    )
    .setVersion('0.1')
    .addCookieAuth('veriqa_session')
    .build();
  SwaggerModule.setup(
    'swagger',
    app,
    () => SwaggerModule.createDocument(app, doc),
    {
      swaggerOptions: { withCredentials: true, persistAuthorization: true },
    },
  );
}
