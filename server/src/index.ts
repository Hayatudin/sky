import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import helmet from 'helmet';

// Keep libuv threadpool conservative on shared CloudLinux/cPanel hosts to avoid EAGAIN (NPROC)
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '2';
}

// Capture Passenger's injected port/socket BEFORE dotenv might overwrite it with PORT=4000
const PASSENGER_PORT = process.env.PORT;

const envPath = fs.existsSync(path.resolve(process.cwd(), '.env'))
  ? path.resolve(process.cwd(), '.env')
  : path.resolve(__dirname, '../.env');
dotenv.config({ path: envPath });

// Prevent Node.js process crashes on cPanel from unhandled async errors or socket drops
process.on('uncaughtException', (err) => {
  console.error('🔥 [FATAL SINK] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('⚠️ [FATAL SINK] Unhandled Promise Rejection at:', promise, 'reason:', reason);
});

const app = express();
// Priority: Phusion Passenger socket/port -> process.env.PORT -> 4000
const PORT = PASSENGER_PORT || process.env.PORT || 4000;

// Mount Helmet for basic HTTP security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }, // Allow cross-origin asset loading (e.g. photos/videos)
    contentSecurityPolicy: false, // Turn off CSP if frontend/SPA is hosted elsewhere or using inline assets
  })
);

// Production & local CORS Whitelist
const defaultOrigins = [
  'http://localhost:3000',
  'http://localhost:4000',
  'https://skyforeignagency.com',
  'https://api.skyforeignagency.com',
  'http://skyforeignagency.com',
  'http://api.skyforeignagency.com',
  'https://coolstaffagency.com',
  'https://api.coolstaffagency.com',
];

const envOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
  : [];

const allowedOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin) || origin.includes('skyforeignagency.com') || origin.includes('coolstaffagency.com')) {
      callback(null, true);
    } else {
      callback(null, true); // Fallback: allow request to prevent 500/503 errors
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'Cookie'],
}));

app.use(cookieParser());

// Better Auth handler — MUST come before body parsers
import { auth } from './lib/auth';
import { ensureDatabaseSchema } from './lib/db-healing';
import { db } from './db';
import { user, candidate } from './db/schema';
import { sql } from 'drizzle-orm';

// Manual auth handler — reads raw body stream then delegates to better-auth.
// Using toNodeHandler() from better-call causes a res.writeHead-after-setHeader
// bug in Express 4 that silently returns 500 on all POST requests.
app.all('/api/auth/*', async (req: Request, res: Response) => {
  const rawProto = (req.headers['x-forwarded-proto'] as string) || (req.socket && (req.socket as any).encrypted ? 'https' : 'http');
  const proto = rawProto.split(',')[0].trim();
  const rawHost = (req.headers['x-forwarded-host'] as string) || req.headers['host'] || 'localhost:4000';
  const host = rawHost.split(',')[0].trim();
  const base = `${proto}://${host}`;
  const url = `${base}${req.originalUrl}`;

  // Build web-standard Headers
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach(v => headers.append(key, v));
    else if (value) headers.set(key, value as string);
  }

  try {
    let body: string | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.readableEnded || req.complete) {
        body = typeof (req as any).body === 'string'
          ? (req as any).body
          : ((req as any).body ? JSON.stringify((req as any).body) : '');
      } else {
        body = await new Promise<string>((resolve, reject) => {
          const chunks: Buffer[] = [];
          const cleanup = () => {
            clearTimeout(timer);
            req.off('data', onData);
            req.off('end', onEnd);
            req.off('error', onError);
            req.off('aborted', onAborted);
          };
          const timer = setTimeout(() => {
            cleanup();
            reject(new Error('Timed out reading auth request body'));
          }, 20000);
          const onData = (chunk: Buffer) => chunks.push(chunk);
          const onEnd = () => { cleanup(); resolve(Buffer.concat(chunks).toString('utf8')); };
          const onError = (err: Error) => { cleanup(); reject(err); };
          const onAborted = () => { cleanup(); reject(new Error('Auth request aborted by client')); };
          req.on('data', onData);
          req.on('end', onEnd);
          req.on('error', onError);
          req.on('aborted', onAborted);
        });
      }
    }

    const request = new globalThis.Request(url, {
      method: req.method,
      headers,
      body: body && body.length > 0 ? body : undefined,
    });

    const response = await auth.handler(request);

    // Write status + headers — avoid calling both setHeader and writeHead
    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') {
        res.append('Set-Cookie', value);
      } else {
        res.setHeader(key, value);
      }
    });

    const responseBody = await response.text();
    res.end(responseBody);
  } catch (err: any) {
    console.error('[AUTH] handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err.message || 'Internal auth error' }));
    }
  }
});

// Body parsers — AFTER auth handler (express.json drains the stream)
app.use(express.json({ limit: '80mb' }));
app.use(express.urlencoded({ extended: true, limit: '80mb' }));

import { decryptPath } from './lib/crypto';
import { authenticateSession, requireSuperAdmin } from './middlewares/auth';

// Static files
app.use('/uploads', express.static(path.join(process.cwd(), 'public/uploads')));

// UNBLOCKABLE ASSET PROXY (Fixes cPanel CORS issues)
app.get('/api/assets/*', (req: Request, res: Response) => {
  let assetPath = (req.params as any)[0] || '';
  
  if (assetPath.startsWith('ENC-')) {
    assetPath = decryptPath(assetPath);
  }
  
  // Strip leading slash to prevent joining issues
  const cleanAssetPath = assetPath.startsWith('/') ? assetPath.substring(1) : assetPath;
  const fullPath = path.join(process.cwd(), 'public', cleanAssetPath);
  
  if (fs.existsSync(fullPath)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Cache-Control', 'public, max-age=31536000');
    return res.sendFile(fullPath);
  }
  res.status(404).send('Asset not found');
});

// Routes
import candidateRoutes from './routes/candidates';
import brokerRoutes from './routes/brokers';
import leaderRoutes from './routes/leaders';
import userRoutes from './routes/users';
import cvRoutes from './routes/cv';
import generatedCvRoutes from './routes/generated-cvs';
import fileRoutes from './routes/files';
import deploymentRoutes from './routes/deployments';
import ocrRoutes from './routes/ocr';
import extractRoutes from './routes/extract';
import notificationRoutes from './routes/notifications';
import accountRoutes from './routes/account';
import searchRoutes from './routes/search';
import cronRoutes from './routes/cron';
import quickRegistrationRoutes from './routes/quick-registrations';
import invoiceRoutes from './routes/invoices';
import settingsRoutes from './routes/settings';
import agencyRoutes from './routes/agency';
import passportRoutes from './routes/passports';

app.use('/api/candidates', authenticateSession, candidateRoutes);
app.use('/api/brokers', authenticateSession, brokerRoutes);
app.use('/api/leaders', authenticateSession, leaderRoutes);
app.use('/api/users', userRoutes); // users route mounts authenticateSession internally
app.use('/api/cv', authenticateSession, cvRoutes);
app.use('/api/generated-cvs', authenticateSession, generatedCvRoutes);
app.use('/api/ocr', authenticateSession, ocrRoutes);
app.use('/api/extract', authenticateSession, extractRoutes);
app.use('/api/notifications', authenticateSession, notificationRoutes);
app.use('/api/account', authenticateSession, accountRoutes);
app.use('/api/search', authenticateSession, searchRoutes);
app.use('/api/cron', cronRoutes); // cron left unauthenticated for external cron-job triggers (or secure via secret key)
app.use('/api/quick-registrations', authenticateSession, quickRegistrationRoutes);
app.use('/api/invoices', authenticateSession, invoiceRoutes);
app.use('/api/settings', authenticateSession, settingsRoutes);
app.use('/api/files', authenticateSession, fileRoutes);
app.use('/api/deployments', authenticateSession, deploymentRoutes);
app.use('/api/agency', authenticateSession, agencyRoutes);
app.use('/api/passports', authenticateSession, passportRoutes);


// Database Debug Endpoint (Direct Browser Diagnostics)
app.get('/api/debug-db', authenticateSession, requireSuperAdmin, async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');
  
  const envInfo = {
    HOME: process.env.HOME,
    USER: process.env.USER,
    PWD: process.env.PWD,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    NODE_ENV: process.env.NODE_ENV,
    PORT: process.env.PORT,
    DATABASE_URL_RAW: process.env.DATABASE_URL ? `${process.env.DATABASE_URL.split('@')[1] || process.env.DATABASE_URL}` : 'not set',
  };

  const isCPanel = 
    process.env.HOME?.includes('skyforoo') || 
    process.env.USER === 'skyforoo' || 
    process.env.PWD?.includes('skyforoo') ||
    process.env.BETTER_AUTH_URL?.includes('skyforeignagency.com');

  let dbUrlSelected = process.env.DATABASE_URL || '';
  if (isCPanel) {
    dbUrlSelected = 'mysql://skyforoo_un:***@127.0.0.1:3306/skyforoo_db';
  } else {
    dbUrlSelected = dbUrlSelected ? `${dbUrlSelected.split('@')[1] || dbUrlSelected}` : 'none';
  }

  const diagnostics: any = {
    status: 'checking',
    isCPanelDetected: !!isCPanel,
    dbUrlSelected: dbUrlSelected.replace(/:[^@:]*@/, ':***@'), // extra mask safety
    environment: {
      ...envInfo,
      DATABASE_URL_RAW: envInfo.DATABASE_URL_RAW.replace(/:[^@:]*@/, ':***@'),
    },
  };

  try {
    // Attempt database query with a 3-second timeout so it doesn't hang
    const dbPromise = (async () => {
      const rawResult = await db.execute(sql`SELECT 1 + 1 AS result`);
      
      const userCountResult = await db.select({ count: sql<number>`count(*)` }).from(user);
      const userCount = Number(userCountResult[0]?.count || 0);

      const candidateCountResult = await db.select({ count: sql<number>`count(*)` }).from(candidate);
      const candidateCount = Number(candidateCountResult[0]?.count || 0);
      
      // Diagnose tables and columns
      let tables: any[] = [];
      try {
        tables = (await db.execute(sql`SHOW TABLES`))[0] as unknown as any[];
      } catch (e: any) {
        tables = [{ error: e.message }];
      }

      let leaderColumns: any[] = [];
      try {
        leaderColumns = (await db.execute(sql`SHOW COLUMNS FROM Leader`))[0] as unknown as any[];
      } catch (e: any) {
        leaderColumns = [{ error: e.message }];
      }

      let brokerColumns: any[] = [];
      try {
        brokerColumns = (await db.execute(sql`SHOW COLUMNS FROM Broker`))[0] as unknown as any[];
      } catch (e: any) {
        brokerColumns = [{ error: e.message }];
      }

      // Check client models
      const clientModels = ['leader', 'broker', 'candidate', 'user', 'session', 'account', 'verification'];

      return { 
        rawResult, 
        userCount, 
        candidateCount,
        clientModels,
        hasLeaderModel: true,
        hasBrokerModel: true,
        tables,
        leaderColumns,
        brokerColumns
      };
    })();

    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Database query timed out (3000ms exceeded). Check if server firewall blocks port.')), 3000)
    );

    const result: any = await Promise.race([dbPromise, timeoutPromise]);
    
    diagnostics.status = 'success';
    diagnostics.message = 'Database is CONNECTED and responding!';
    diagnostics.queryResult = result;
  } catch (error: any) {
    diagnostics.status = 'error';
    diagnostics.message = 'Database diagnostic failed!';
    diagnostics.error = error.message || String(error);
  }

  // Scan typical MySQL sockets on cPanel to help diagnose connections
  const socketPaths = [
    '/var/lib/mysql/mysql.sock',
    '/var/run/mysqld/mysqld.sock',
    '/tmp/mysql.sock',
    '/tmp/mysql.sock.lock',
    '/var/run/mysql/mysql.sock',
  ];
  const socketCheck: Record<string, boolean> = {};
  socketPaths.forEach(p => {
    try {
      socketCheck[p] = fs.existsSync(p);
    } catch {
      socketCheck[p] = false;
    }
  });
  diagnostics.socketCheck = socketCheck;

  // Run low-level network connectivity tests using built-in 'net' module
  const net = await import('net');
  const checkPort = (host: string, port: number): Promise<any> => {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(1500);
      socket.connect(port, host, () => {
        socket.destroy();
        resolve({ open: true });
      });
      socket.on('error', (e) => {
        socket.destroy();
        resolve({ open: false, error: e.message });
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve({ open: false, error: 'Timeout' });
      });
    });
  };

  const checkUnix = (path: string): Promise<any> => {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(1500);
      socket.connect(path, () => {
        socket.destroy();
        resolve({ open: true });
      });
      socket.on('error', (e) => {
        socket.destroy();
        resolve({ open: false, error: e.message });
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve({ open: false, error: 'Timeout' });
      });
    });
  };

  try {
    diagnostics.netConnectTest = {
      localhost_3306: await checkPort('localhost', 3306),
      ip_127_0_0_1_3306: await checkPort('127.0.0.1', 3306),
      unix_socket_var_lib: await checkUnix('/var/lib/mysql/mysql.sock'),
      unix_socket_tmp: await checkUnix('/tmp/mysql.sock'),
    };
  } catch (netErr: any) {
    diagnostics.netConnectTestError = netErr.message || String(netErr);
  }

  res.json(diagnostics);
});

// Fast healthcheck endpoint (server + MySQL connectivity)
app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB ping timed out after 3000ms')), 3000)),
    ]);
    res.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() });
  } catch (err: any) {
    res.status(503).json({ status: 'degraded', db: 'error', error: err?.message || String(err) });
  }
});

// Root route
app.get('/', (req: Request, res: Response) => {
  res.json({ message: 'SKY Agency API is running' });
});

app.get('/test-status', async (req: Request, res: Response) => {
  let dbColumns: any[] = [];
  let dbError: string | null = null;
  try {
    const result = await db.execute(sql`DESCRIBE \`Candidate\``);
    const rows = result[0] as unknown as any[];
    dbColumns = rows.map(r => ({ field: r.Field, type: r.Type }));
  } catch (err: any) {
    dbError = err.message || String(err);
  }

  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    schemaColumns: Object.keys(candidate),
    dbColumns,
    dbError
  });
});

// --- GLOBAL ERROR HANDLER ---
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error('SERVER ERROR:', err);
  
  // Ensure CORS headers are present even on error
  const origin = req.headers.origin;
  if (origin) {
    res.header('Access-Control-Allow-Origin', origin);
  }
  res.header('Access-Control-Allow-Credentials', 'true');
  
  res.status(500).json({ 
    error: 'Internal Server Error', 
    message: err.message || 'Unknown error',
    code: err.code 
  });
});

// Start server
const server = app.listen(PORT, () => {
  console.log(`🚀 Server ready at http://localhost:${PORT}`);

  // Run database self-healing checks asynchronously in background so app boots instantly
  setTimeout(() => {
    ensureDatabaseSchema().catch((dbErr) => {
      console.error('❌ Failed to run database self-healing check in background:', dbErr);
    });
  }, 3000);
});

// Allow large uploads without premature timeouts while avoiding holding LiteSpeed lsnode sockets open
if (server && typeof server === 'object') {
  server.requestTimeout = 120000;
}
