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

  // Trust single reverse proxy hop (e.g., Nginx) so req.ip reflects real client IP safely
  const expressApp = app.getHttpAdapter().getInstance() as {
    set?: (key: string, value: unknown) => void;
  };
  expressApp.set?.('trust proxy', 1);

  app.use(helmet());
  app.useGlobalFilters(new AllExceptionsFilter());

  const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
  app.enableCors({
    origin: corsOrigin.split(',').map((o) => o.trim()),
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
  await app.listen(port);
  console.log(`TermTem API listening on http://localhost:${port}/api/v1`);
}

bootstrap();
