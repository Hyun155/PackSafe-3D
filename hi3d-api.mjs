import { hi3dSignedIn } from './hi3d-oauth.mjs';

const base = 'https://api.hitem3d.ai/open-api/v1';
const maxImage = 20 * 1024 * 1024;
const maxModel = 100 * 1024 * 1024;
const endpoint = '/api/hi3d';
const enabled = () => Boolean(process.env.HI3D_ACCESS_KEY && process.env.HI3D_SECRET_KEY);

function problem(message, status = 502) {
  return Object.assign(new Error(message), {status});
}

function json(res, status, data) {
  res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(data));
}

async function receive(stream, max, status = 413) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > max) {
      await stream.cancel?.();
      throw problem('The file exceeds the size limit.', status);
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function call(path, options = {}) {
  const response = await fetch(base + path, {...options, signal: AbortSignal.timeout(65_000)});
  const data = await response.json();
  if (!response.ok || String(data.code) !== '200') {
    throw problem('Hi3D could not complete the request. Check credentials, credits, or task status in Hi3D.');
  }
  return data.data;
}

let cachedToken;
let tokenExpiry = 0;
async function authorization() {
  if (cachedToken && Date.now() < tokenExpiry) return 'Bearer ' + cachedToken;
  const basic = Buffer.from(process.env.HI3D_ACCESS_KEY + ':' + process.env.HI3D_SECRET_KEY).toString('base64');
  const data = await call('/auth/token', {method: 'POST', headers: {
    Authorization: 'Basic ' + basic, 'Content-Type': 'application/json',
  }});
  if (!data?.accessToken) throw problem('Hi3D did not return an access token.');
  cachedToken = data.accessToken;
  tokenExpiry = Date.now() + 60_000;
  return 'Bearer ' + cachedToken;
}

export async function handleHi3D(req, res, url) {
  if (!url.pathname.startsWith(endpoint + '/')) return false;
  try {
    if (req.method === 'GET' && url.pathname === endpoint + '/config') {
      json(res, 200, {enabled: enabled(), signedIn: hi3dSignedIn(req)});
      return true;
    }
    const submitting = req.method === 'POST' && url.pathname === endpoint + '/tasks';
    const task = url.pathname.match(/^\/api\/hi3d\/tasks\/([a-z0-9_-]{1,120})(\/model)?$/i);
    if (!submitting && !(req.method === 'GET' && task)) throw problem('Unknown request.', 404);
    if (!enabled()) throw problem('Hi3D API keys are missing. Open Hi3D to generate and import a GLB.', 503);

    if (submitting) {
      if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-hi3d-confirm'] !== 'yes') {
        throw problem('Confirm the Hi3D generation request from SafePack.', 403);
      }
      const type = req.headers['content-type'];
      const extension = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'}[type];
      if (!extension) throw problem('Choose a JPG, PNG, or WebP photo.', 415);
      if (Number(req.headers['content-length']) > maxImage) throw problem('Choose a photo up to 20 MB.', 413);
      const image = await receive(req, maxImage);
      const valid = extension === 'jpg' ? image.subarray(0, 3).equals(Buffer.from([255,216,255]))
        : extension === 'png' ? image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex'))
        : image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP';
      if (!valid) throw problem('The photo format does not match its file type.', 415);
      const body = new FormData();
      body.append('images', new Blob([image], {type}), 'product.' + extension);
      for (const [key, value] of Object.entries({request_type: '3', model: 'hi3dv3.0', resolution: '2048quality', format: '2', pbr: '1'})) {
        body.append(key, value);
      }
      const Authorization = await authorization();
      const result = await call('/submit-task', {method: 'POST', headers: {Authorization}, body});
      if (!/^[a-z0-9_-]{1,120}$/i.test(result?.task_id ?? '')) throw problem('Hi3D did not return a task ID. Check task history before retrying.');
      json(res, 202, {id: result.task_id});
      return true;
    }

    const params = new URLSearchParams({task_id: task[1]});
    const result = await call('/query-task?' + params, {headers: {Authorization: await authorization()}});
    if (!task[2]) {
      json(res, 200, {state: result?.state});
      return true;
    }
    if (result?.state !== 'success' || !result.url) throw problem('The model is not ready for download.', 409);
    const download = new URL(result.url);
    if (download.protocol !== 'https:' || download.username || download.password) throw problem('Hi3D returned an invalid model link.');
    const response = await fetch(download, {redirect: 'error', signal: AbortSignal.timeout(65_000)});
    if (!response.ok || !response.body) throw problem('The model download failed. Try again or export a GLB from Hi3D.');
    if (Number(response.headers.get('content-length')) > maxModel) {
      await response.body.cancel();
      throw problem('The returned model is larger than 100 MB.', 413);
    }
    const model = await receive(response.body, maxModel, 413);
    if (model.length < 12 || model.toString('ascii', 0, 4) !== 'glTF') throw problem('Hi3D returned a file that is not a GLB.');
    res.writeHead(200, {'Content-Type': 'model/gltf-binary', 'Cache-Control': 'no-store'});
    res.end(model);
  } catch (error) {
    json(res, error.status ?? 502, {error: error.status ? error.message :
      'Hi3D could not be reached. Check its task history before starting another generation.'});
  }
  return true;
}
