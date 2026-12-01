import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createWorkbenchApp } from './index.js';

const dataDir = process.env.WORKBENCH_DESKTOP_DATA_DIR;
if (!dataDir || !path.isAbsolute(dataDir) || !process.send) throw new Error('Desktop backend requires its launcher');

const webRoot = path.resolve(import.meta.dirname, 'web');
const { app, automations, engine, security } = createWorkbenchApp({ dataDir, port: 0 });
const shell = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
if (!shell.includes('__WORKBENCH_TOKEN__')) throw new Error('Packaged HTML does not contain the token marker');
const html = shell.replace('__WORKBENCH_TOKEN__', () => security.token.replace(/[&"<>' ]/g, (char) => `&#${char.charCodeAt(0)};`));
app.get('/', (c) => {
  c.header('Cache-Control', 'no-store');
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src http://127.0.0.1:* http://localhost:* http://[::1]:* https://127.0.0.1:* https://localhost:* https://[::1]:*; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  return c.html(html);
});
app.use('/assets/*', serveStatic({ root: webRoot }));

const timer = setInterval(() => automations.tick(), 1000);
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, ({ port }) => {
  security.bindDesktopPort(port);
  engine.bindServerPort(port);
  process.send?.({ type: 'ready', port });
});
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  engine.cancelAll();
  server.close();
  if ('closeAllConnections' in server) server.closeAllConnections();
  setTimeout(() => process.exit(0), 1200);
}
process.on('disconnect', shutdown);
process.on('message', (message) => { if (message === 'shutdown') shutdown(); });
