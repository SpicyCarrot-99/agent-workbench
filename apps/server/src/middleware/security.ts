import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Context, Next } from 'hono';

const ALLOWED_HOSTS = new Set([
  '127.0.0.1:4311',
  'localhost:4311',
  '127.0.0.1:4310',
  'localhost:4310'
]);

const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:4310',
  'http://localhost:4310',
  'http://127.0.0.1:4311',
  'http://localhost:4311'
]);

export class SecurityManager {
  public readonly token: string;
  public readonly internalToken = crypto.randomBytes(24).toString('hex');
  private readonly sseTickets = new Map<string, number>();
  private desktopHost?: string;

  bindDesktopPort(port: number): void {
    this.desktopHost = `127.0.0.1:${port}`;
  }

  constructor(tmpDir: string, fixedToken?: string) {
    fs.mkdirSync(tmpDir, { recursive: true });
    const tokenFile = path.join(tmpDir, 'session-token.txt');
    const configured = fixedToken || process.env.WORKBENCH_TOKEN;
    if (configured) {
      this.token = configured;
      fs.writeFileSync(tokenFile, configured, { encoding: 'utf8', mode: 0o600 });
      return;
    }
    try {
      fs.writeFileSync(tokenFile, crypto.randomBytes(24).toString('hex'), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    this.token = fs.readFileSync(tokenFile, 'utf8').trim();
    if (!this.token) throw new Error('Workbench token file is empty');
  }

  issueSseTicket(): string {
    const now = Date.now();
    for (const [k, exp] of this.sseTickets) {
      if (exp < now) this.sseTickets.delete(k);
    }
    const ticket = crypto.randomBytes(16).toString('hex');
    this.sseTickets.set(ticket, now + 30_000);
    return ticket;
  }

  consumeSseTicket(ticket: string | undefined): boolean {
    if (!ticket) return false;
    const exp = this.sseTickets.get(ticket);
    if (!exp) return false;
    this.sseTickets.delete(ticket);
    return exp >= Date.now();
  }

  middleware() {
    return async (c: Context, next: Next) => {
      const host = c.req.header('host');
      if (this.desktopHost ? host !== this.desktopHost : host && !ALLOWED_HOSTS.has(host)) {
        return c.json({ error: 'Forbidden Host' }, 403);
      }

      const origin = c.req.header('origin');
      if (origin && (this.desktopHost ? origin !== `http://${this.desktopHost}` : !ALLOWED_ORIGINS.has(origin))) {
        return c.json({ error: 'Forbidden Origin' }, 403);
      }

      const reqPath = c.req.path;
      if (!reqPath.startsWith('/api/')) {
        return next();
      }
      if (reqPath === '/api/health') {
        return next();
      }

      // SSE endpoints accept one-time ticket or X-Workbench-Token
      if (reqPath.endsWith('/events') || reqPath === '/api/events/global') {
        const headerToken = c.req.header('x-workbench-token');
        const ticket = c.req.query('ticket');
        if (headerToken === this.token || this.consumeSseTicket(ticket)) {
          return next();
        }
        return c.json({ error: 'Unauthorized SSE connection' }, 403);
      }

      const token = c.req.header('x-workbench-token');
      const validInternalToken = reqPath === '/api/internal/delegate' && token === this.internalToken;
      if (token !== this.token && !validInternalToken) {
        return c.json({ error: 'Invalid X-Workbench-Token' }, 403);
      }

      const method = c.req.method.toUpperCase();
      if ((method === 'POST' || method === 'PATCH' || method === 'PUT') && reqPath !== '/api/attachments') {
        const ct = c.req.header('content-type') || '';
        if (!ct.includes('application/json')) {
          return c.json({ error: 'Content-Type must be application/json' }, 415);
        }
      }

      return next();
    };
  }
}
