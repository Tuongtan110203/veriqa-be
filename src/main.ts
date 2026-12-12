import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupApp } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // webhooks are verified against the bytes as they arrived
    rawBody: true,
  });
  setupApp(app);
  app.enableShutdownHooks();
  const port = process.env.PORT ?? 4000;
  await app.listen(port);
  Logger.log(
    `API on http://localhost:${port} · Swagger UI on http://localhost:${port}/swagger`,
    'Bootstrap',
  );
}
void bootstrap();
