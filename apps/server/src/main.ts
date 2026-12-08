import { NestFactory } from '@nestjs/core';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { getFrontendOrigin } from './cors.config.js';

async function bootstrap() {
  const frontendOrigin = getFrontendOrigin(process.env.FRONTEND_URL);
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: frontendOrigin,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Idempotency-Key'],
  });
  app.enableShutdownHooks();
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
      exceptionFactory: () =>
        new BadRequestException({
          statusCode: 400,
          code: 'invalid_request',
          message: 'Request validation failed',
        }),
    }),
  );

  await app.listen(process.env.PORT ?? 3000, process.env.API_HOST ?? '127.0.0.1');
}
await bootstrap();
