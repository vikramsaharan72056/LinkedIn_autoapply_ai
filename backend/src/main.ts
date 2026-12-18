import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { lanAddresses } from './common/network';
import { APP_ROLE, HIRIST_URL } from './common/role';
import { SettingsService } from './modules/settings/settings.service';
import { EventsGateway } from './gateways/events.gateway';

/** True for requests that originate on this PC (the web board, Claude Desktop's MCP server, scripts). */
function isLoopback(req: express.Request): boolean {
  // Behind nginx / the Cloudflare tunnel every visitor arrives from 127.0.0.1; the proxy headers give them away.
  if (req.header('x-forwarded-for') || req.header('x-real-ip') || req.header('cf-connecting-ip') || req.header('cf-ray')) return false;
  const ip = (req.socket?.remoteAddress || req.ip || '').replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

/** Token from the x-api-token header, ?token=, or the aa_token cookie the board sets (links and images send that one). */
function givenToken(headers: Record<string, any>, query: Record<string, any>): string {
  const cookie = String(headers.cookie || '').match(/(?:^|;\s*)aa_token=([^;]+)/)?.[1];
  const header = headers['x-api-token'];
  return String((Array.isArray(header) ? header[0] : header) || (typeof query?.token === 'string' ? query.token : '') || (cookie ? decodeURIComponent(cookie) : '')).trim();
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    cors: {
      // The board (localhost) and a board opened from the LAN; native apps send no Origin and are unaffected.
      origin: /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|100\.\d+\.\d+\.\d+)(:\d+)?$/,
      credentials: true,
    },
  });

  // Increase payload limits for screenshot uploads
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // API token for other devices (the Android app). Generated once, stored in settings.security.apiToken,
  // shown on the board's Settings page. Requests from this PC itself never need it.
  const settings = app.get(SettingsService);
  if (!settings.getRaw().security?.apiToken) {
    settings.updateSettings({ security: { apiToken: randomBytes(24).toString('base64url') } } as any);
  }
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (isLoopback(req)) return next();
    // The APK download page is what the phone opens before it has a token.
    if (req.path.startsWith('/generated/apk')) return next();
    const token = settings.getRaw().security?.apiToken;
    if (token && givenToken(req.headers, req.query) === token) return next();
    res.status(401).json({ statusCode: 401, message: 'API token required (Settings > Connection on the board shows it)' });
  });

  // Split setup: the Hirist worker is its own process; the board keeps talking to this one, so /hirist/* is
  // forwarded to the worker (a worker that is down answers 503 with the command to start it).
  if (APP_ROLE === 'linkedin') {
    app.use('/hirist', async (req: express.Request, res: express.Response) => {
      try {
        const upstream = await fetch(`${HIRIST_URL}${req.originalUrl}`, {
          method: req.method,
          headers: { 'content-type': 'application/json' },
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body ?? {}),
          signal: AbortSignal.timeout(20 * 60_000),
        });
        res.status(upstream.status);
        res.setHeader('content-type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
        res.send(await upstream.text());
      } catch (err: any) {
        res.status(503).json({ statusCode: 503, message: `Hirist worker not reachable at ${HIRIST_URL} (${err?.cause?.code || err?.name || err?.message}). Start it with "npm run start:hirist" in backend/ (scripts\\start-all.ps1 does).` });
      }
    });
  }

  // Serve screenshots directory static files
  const screenshotsPath = path.join(process.cwd(), '..', 'screenshots');
  app.use('/screenshots', express.static(screenshotsPath));

  // Serve generated tailored resumes
  const generatedPath = path.join(process.cwd(), 'generated');
  app.use('/generated', express.static(generatedPath));
  // Post card images for the daily LinkedIn post
  app.use('/generated/posts', express.static(path.join(process.cwd(), 'data', 'posts', 'images')));
  // The Android app's APK, built by android/scripts/build-apk.ps1, downloadable from the phone on the LAN
  app.use('/generated/apk', express.static(path.join(process.cwd(), 'generated', 'apk')));

  // Real error messages for the UI
  app.useGlobalFilters(new AllExceptionsFilter());

  // Global validation
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );

  // Swagger docs
  const config = new DocumentBuilder()
    .setTitle('AutoApply AI API')
    .setDescription('LinkedIn Easy Apply automation: Chrome CDP + Claude Desktop (MCP) / Claude API')
    .setVersion('1.0')
    .addTag('applications')
    .addTag('job-processing')
    .addTag('profile')
    .addTag('notification-ingestion')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  const port = process.env.PORT || 3000;
  await app.listen(port, process.env.HOST || '0.0.0.0');

  // The live-update socket skips the Express middleware above, so it gets the same rule: this machine, or the token.
  const io = app.get(EventsGateway).server;
  io?.use((socket, next) => {
    const h = socket.handshake;
    const proxied = h.headers['x-forwarded-for'] || h.headers['x-real-ip'] || h.headers['cf-connecting-ip'] || h.headers['cf-ray'];
    const ip = String(h.address || '').replace(/^::ffff:/, '');
    if (!proxied && (ip === '127.0.0.1' || ip === '::1')) return next();
    const token = settings.getRaw().security?.apiToken;
    const given = givenToken(h.headers as any, { token: (h.auth as any)?.token || h.query?.token });
    return token && given === token ? next() : next(new Error('API token required'));
  });

  // Last line of defence: a stray error event or rejected promise in a background task (IMAP socket
  // reset, Playwright navigation during a reload...) must not take the whole backend down. Log it
  // and keep serving; the affected task reports its own failure to the UI.
  const crashLogger = new Logger('Process');
  process.on('uncaughtException', (err: any) => crashLogger.error(`Uncaught exception: ${err?.stack || err}`));
  process.on('unhandledRejection', (reason: any) => crashLogger.error(`Unhandled rejection: ${reason?.stack || reason}`));

  const roleLabel = APP_ROLE === 'hirist' ? 'Hirist worker' : APP_ROLE === 'linkedin' ? `LinkedIn + core (Hirist worker expected at ${HIRIST_URL})` : 'single process (all roles)';
  console.log(`🚀 AutoApply AI Backend running at http://localhost:${port} as ${roleLabel}`);
  console.log(`📚 API Docs available at http://localhost:${port}/docs`);
  const lan = lanAddresses();
  if (lan.length) console.log(`📱 Phone app: use http://${lan[0]}:${port} with the API token from the board's Settings page`);
}

bootstrap();
