import { type Server, createServer } from "node:http";

import express, {
  type Express,
  type Request,
  Response,
  NextFunction,
} from "express";

import { registerVercelApiRoutes } from "./vercel-api-adapter";
import { applyUnknownPageHttpPolicy } from "../api/_lib/unknownPageHttp.js";
import faviconHandler from "../api/public/favicon.js";
import manifestHandler from "../api/public/manifest.js";
import { FAVICON_PATHS } from "../shared/tenantFavicon.js";
import { isSharedReportPage, privateReportHeaders } from "../api/_lib/reportShareHeaders.js";

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

export const app = express();

app.use('/article-preview', (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use('/shared-reports', (_req, res, next) => {
  privateReportHeaders(res);
  next();
});

declare module 'http' {
  interface IncomingMessage {
    rawBody: unknown
  }
}
// Only this endpoint accepts base64 PDF payloads (2 MB decoded, <3 MB JSON).
app.use('/api/badge-instructions', express.json({ limit: '3mb' }));
// Badge template image uploads are base64 JSON (2 MB decoded, <3 MB JSON).
app.use('/api/badge-templates', express.json({ limit: '3mb' }));
// XLSX uploads are base64 JSON; signed reviewed plans use the same bounded route.
app.use('/api/article-briefs/publication-import', express.json({ limit: '2mb' }));
app.use('/api/public/cookie-consent', express.json({ limit: '4kb' }));
// A support screenshot arrives as base64 JSON (3 MB decoded).
app.use('/api/public/aire-support', express.json({ limit: '4.5mb' }));
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: false }));

// Allow iframe embedding for /embed/* routes (form embedding feature)
app.use('/embed', (req, res, next) => {
  res.setHeader('X-Frame-Options', 'ALLOWALL');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', "frame-ancestors *");
  next();
});

// Allow iframe embedding for secure storage URLs (document preview feature)
app.use('/api/storage/secure-url', (req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  next();
});

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      // Registration responses contain bearer links and delegate details.
      if (capturedJsonResponse && !["/api/public/sales-ticket-registration", "/api/public/article-preview",
        "/api/public/custom-object-report"].includes(path) && !/\/report-sharing$/.test(path)
        && !path.startsWith("/api/internal-reports/")) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

export default async function runApp(
  setup: (app: Express, server: Server) => Promise<void>,
) {
  // Route /api/* requests to the Vercel serverless functions in /api/
  registerVercelApiRoutes(app);
  app.all(FAVICON_PATHS, faviconHandler);
  app.all('/site.webmanifest', manifestHandler);
  app.use(async (req, res, next) => {
    if (!isSharedReportPage(req) && await applyUnknownPageHttpPolicy(req, res)) return;
    next();
  });

  const server = createServer(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly run the final setup after setting up all the other routes so
  // the catch-all route doesn't interfere with the other routes
  await setup(app, server);

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`serving on port ${port}`);
  });
}
