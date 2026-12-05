import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleHi3D } from './hi3d-api.mjs';
import { handleHi3DOAuth } from './hi3d-oauth.mjs';
import { handlePhotoAnalysis, handleBatchReview } from './product-agents.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const port = Number(process.env.SAFEPACK_PORT || 4173);
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (await handlePhotoAnalysis(req, res, url)) return;
    if (await handleBatchReview(req, res, url)) return;
    if (await handleHi3DOAuth(req, res, url)) return;
    if (await handleHi3D(req, res, url)) return;
    const pathname = decodeURIComponent(url.pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const type = types[extname(file)] ?? {
      '/assets/life-sos-cili.glb': 'model/gltf-binary',
      '/assets/hi3d-packsafe-baseline-item-a-open_1.glb': 'model/gltf-binary',
      '/assets/hi3d-packsafe-baseline-item-a-cutaway_1.glb': 'model/gltf-binary',
      '/assets/hi3d-packsafe-baseline-item-a-closed_1.glb': 'model/gltf-binary',
      '/assets/PackSafe3D_SME_Order_List-v2.csv': 'text/csv',
    }[pathname];
    if (!file.startsWith(root + sep) || !type) throw new Error('Unavailable');
    const body = await readFile(file);
    const headers = {'Content-Type': type.startsWith('model/') ? type : type + '; charset=utf-8'};
    if (type.startsWith('model/')) headers['Cache-Control'] = 'private, max-age=3600';
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404).end('File unavailable');
  }
}).listen(port, '127.0.0.1', () => console.log('SafePack 3D — http://127.0.0.1:' + port));
