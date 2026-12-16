// Minimal, hardened static server. Run: node server.js  (Railway: set start command "node server.js")
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ALLOW = new Set(['index.html','robots.txt','sitemap.xml','site.config.js']);
const TYPES = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8','.xml':'application/xml'};
const ENDPOINT = process.env.FORM_ENDPOINT_ORIGIN || '';
const CSP = `default-src 'self'; img-src 'self' data:; font-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' ${ENDPOINT}; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`;
http.createServer(async (req, res) => {
  const H = {'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':CSP,'Strict-Transport-Security':'max-age=31536000; includeSubDomains','Cross-Origin-Opener-Policy':'same-origin'};
  try {
    if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, {...H, Allow:'GET, HEAD'}); return res.end(); }
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.includes('\0') || p.includes('..')) { res.writeHead(400, H); return res.end(); }
    if (p === '/') p = '/index.html';
    const name = p.replace(/^\/+/, '');
    if (!(ALLOW.has(name) || /^assets\/[A-Za-z0-9._\/-]+$/.test(name))) { res.writeHead(404, H); return res.end('Not found'); }
    const file = path.join(ROOT, name);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(400, H); return res.end(); }
    const body = await fs.readFile(file);
    res.writeHead(200, {...H, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': name.startsWith('assets/') ? 'public, max-age=604800' : 'no-cache'});
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404, H); res.end('Not found'); }
}).listen(Number(process.env.PORT || 3000), '0.0.0.0');
