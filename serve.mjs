// Local static server; also receives film-render frames into ./renders
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const renders = path.join(root, 'renders');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const port = Number(process.env.PORT) || 5173;

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/save') {
      // only accept same-origin posts, and only image names inside renders/
      const name = url.searchParams.get('name') || '';
      const origin = req.headers.origin;
      if ((origin && new URL(origin).host !== req.headers.host) || !/^([\w-]+\/)?[\w-]+\.(png|jpg)$/.test(name)) { res.writeHead(400); return res.end(); }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const file = path.join(renders, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, Buffer.concat(chunks));
      res.writeHead(200); return res.end('ok');
    }
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Sea scene: http://localhost:${port}`));
