import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

const DEV_DEFAULT_JWT_SECRET = 'termtem-dev-secret-change-in-production';

async function bootstrap() {
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.JWT_SECRET ||
      process.env.JWT_SECRET === DEV_DEFAULT_JWT_SECRET)
  ) {
    throw new Error(
      'FATAL: JWT_SECRET must be set to a strong secret in production.',
    );
  }

  const app = await NestFactory.create(AppModule);

  // BUG-V2-003: Only trust proxy headers when explicitly configured (e.g., behind internal Nginx)
  const expressApp = app.getHttpAdapter().getInstance() as {
    set?: (key: string, value: unknown) => void;
  };
  const trustProxyEnv = process.env.TRUST_PROXY?.trim();
  if (trustProxyEnv) {
    const parsedTrustProxy =
      trustProxyEnv === 'true'
        ? true
        : trustProxyEnv === 'false'
          ? false
          : /^\d+$/.test(trustProxyEnv)
            ? Number(trustProxyEnv)
            : trustProxyEnv;
    expressApp.set?.('trust proxy', parsedTrustProxy);
  } else {
    expressApp.set?.('trust proxy', false);
  }

  app.use(helmet());
  app.useGlobalFilters(new AllExceptionsFilter());

  const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
  const allowedOrigins = corsOrigin
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      try {
        return new URL(entry).origin;
      } catch {
        return entry.replace(/\/+$/, '');
      }
    });
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (process.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('TermTem (เติมเต็ม) API')
      .setDescription(
        'Digital Social Network Platform API สำหรับคุ้มครองและพัฒนาคุณภาพชีวิตเด็ก เยาวชน และครอบครัวกลุ่มเปราะบาง 4 มิติ',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.PORT || 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`TermTem API listening on http://0.0.0.0:${port}/api/v1`);
}

bootstrap();
