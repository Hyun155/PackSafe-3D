import {createHash, randomBytes} from 'node:crypto';

const resource = 'https://agent.hi3d.ai/mcp';
const authorization = 'https://www.hi3d.ai/authorize';
const accountAPI = 'https://www.hi3d.ai/aigc/api/auth/mcp';
const scope = 'account:read generation:create task:read';
const oauthPath = '/api/hi3d/oauth';
const sessions = new Map();
const registrations = new Map();

const random = () => randomBytes(32).toString('base64url');
const timeout = () => AbortSignal.timeout(75_000);

function fail(message, status = 502) {
  return Object.assign(new Error(message), {status});
}

function send(res, status, body) {
  res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(body));
}

function redirect(res, location, cookie) {
  res.writeHead(303, {...(cookie ? {'Set-Cookie': cookie} : {}), Location: location, 'Cache-Control': 'no-store'});
  res.end();
}

function getSession(req) {
  const id = (req.headers.cookie ?? '').match(/(?:^|;\s*)safepack-hi3d=([A-Za-z0-9_-]+)/)?.[1];
  const session = sessions.get(id);
  if (!session || session.expires < Date.now()) {
    sessions.delete(id);
    return null;
  }
  return session;
}

async function readBytes(stream, cap) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > cap) throw fail('File exceeds the size limit.', 413);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function externalJSON(url, options) {
  const response = await fetch(url, {...options, signal: timeout(), redirect: 'error'});
  if (!response.ok) throw fail('Hi3D could not complete the account sign-in request.');
  return response.json();
}

async function registration(callback) {
  if (!registrations.has(callback)) {
    const client = await externalJSON(accountAPI + '/register', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({client_name: 'SafePack local demo', redirect_uris: [callback],
        response_types: ['code'], grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'none', scope}),
    });
    if (!client.client_id) throw fail('Hi3D did not return an OAuth client ID.');
    registrations.set(callback, client.client_id);
  }
  return registrations.get(callback);
}

async function tokenExchange(session, fields) {
  const account = await externalJSON(accountAPI + '/token', {
    method: 'POST',
    body: new URLSearchParams({client_id: session.clientId, resource, ...fields}),
  });
  if (!account.access_token) throw fail('Hi3D did not return an access token.');
  session.access = account.access_token;
  session.refresh = account.refresh_token || session.refresh;
  session.tokenExpires = Date.now() + 1000 * (Number(account.expires_in) || 300);
}

async function rpc(session, method, params, notification = false) {
  if (session.tokenExpires < Date.now() + 15_000) {
    if (!session.refresh) throw fail('Reconnect your Hi3D account.', 401);
    session.refreshing ??= tokenExchange(session, {grant_type: 'refresh_token', refresh_token: session.refresh})
      .finally(() => { session.refreshing = null; });
    await session.refreshing;
  }
  const id = ++session.sequence;
  const headers = {Authorization: 'Bearer ' + session.access,
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'};
  if (session.mcpSession) headers['Mcp-Session-Id'] = session.mcpSession;
  if (session.protocol) headers['MCP-Protocol-Version'] = session.protocol;
  const response = await fetch(resource, {
    method: 'POST', headers, signal: timeout(), redirect: 'error',
    body: JSON.stringify({jsonrpc: '2.0', ...(notification ? {} : {id}), method, params}),
  });
  if (response.status === 401) throw fail('Reconnect your Hi3D account.', 401);
  if (!response.ok) throw fail('The Hi3D connection could not complete this request.');
  const sessionId = response.headers.get('mcp-session-id');
  if (sessionId) session.mcpSession = sessionId;
  if (notification) return;
  const reply = response.headers.get('content-type')?.includes('text/event-stream')
    ? await streamReply(response, id) : await response.json();
  if (!reply || reply.error || !reply.result) throw fail('Hi3D returned an invalid response.');
  return reply.result;
}

async function streamReply(response, id) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return null;
      buffer += value;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const message = JSON.parse(data);
        if (message.id === id) return message;
      }
    }
  } finally {
    await reader.cancel();
  }
}

async function tool(session, name, args) {
  session.connection ??= (async () => {
    const result = await rpc(session, 'initialize', {protocolVersion: '2025-03-26', capabilities: {},
      clientInfo: {name: 'SafePack', version: '1.0.0'}});
    session.protocol = result.protocolVersion;
    await rpc(session, 'notifications/initialized', undefined, true);
  })().catch(error => { session.connection = null; throw error; });
  await session.connection;
  const result = await rpc(session, 'tools/call', {name, arguments: args});
  const first = result.content?.find(value => value.type === 'text')?.text;
  let data = result.structuredContent;
  if (!data && first) {
    try { data = JSON.parse(first); } catch { /* plain text errors handled below */ }
  }
  if (result.isError || !data || data.error) throw fail('Hi3D could not complete ' + name.replaceAll('_', ' ') + '. Check the account and task in Hi3D.');
  return data;
}

export function hi3dSignedIn(req) {
  return Boolean(getSession(req)?.access);
}

export async function handleHi3DOAuth(req, res, url) {
  if (!url.pathname.startsWith(oauthPath + '/')) return false;
  try {
    const route = url.pathname.slice(oauthPath.length);
    const host = req.headers.host ?? '';
    if (!/^127\.0\.0\.1:\d+$/.test(host)) throw fail('Open SafePack using its 127.0.0.1 URL.', 400);
    const origin = 'http://' + host;
    const callback = origin + oauthPath + '/callback';
    if (route === '/login' && req.method === 'GET') {
      for (const [id, session] of sessions) if (session.expires < Date.now()) sessions.delete(id);
      const id = random();
      const verifier = random();
      const state = random();
      const clientId = await registration(callback);
      sessions.set(id, {clientId, verifier, state, expires: Date.now() + 10 * 60_000,
        returnToBatch: url.searchParams.get('studio') === 'batch', quotes: new Map(), sequence: 0});
      const query = new URLSearchParams({client_id: clientId, redirect_uri: callback, response_type: 'code',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256', scope, state, resource});
      redirect(res, authorization + '?' + query, 'safepack-hi3d=' + id + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800');
      return true;
    }

    const session = getSession(req);
    if (route === '/callback' && req.method === 'GET') {
      if (!session?.state || session.state !== url.searchParams.get('state') || !url.searchParams.get('code')) {
        throw fail('Hi3D sign-in was canceled or expired. Return to SafePack to try again.', 400);
      }
      session.state = null;
      await tokenExchange(session, {grant_type: 'authorization_code', code: url.searchParams.get('code'),
        code_verifier: session.verifier, redirect_uri: callback});
      session.verifier = null;
      session.expires = Date.now() + 8 * 60 * 60_000;
      redirect(res, session.returnToBatch ? '/#studio-batch' : '/#photo-title');
      return true;
    }
    if (!session?.access) throw fail('Connect your Hi3D account first.', 401);
    if (req.method === 'POST' && req.headers.origin !== origin) throw fail('Start this request from SafePack.', 403);

    if (route === '/quote' && req.method === 'POST') {
      if (req.headers['x-hi3d-confirm'] !== 'yes') throw fail('Allow SafePack to send the photo to Hi3D first.', 403);
      const mime = req.headers['content-type'];
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw fail('Choose a JPG, PNG, or WebP photo.', 415);
      const max = 20 * 1024 * 1024;
      if (Number(req.headers['content-length']) > max) throw fail('Choose a photo up to 20 MB.', 413);
      const bytes = await readBytes(req, max);
      const input = await tool(session, 'upload_input', {image_base64: bytes.toString('base64'), mime_type: mime});
      const quote = await tool(session, 'quote_generation', {file_tokens: [input.file_token], version: 'v3.0',
        model_type: 'quality', generation_type: 'model_with_texture', license: 'private', pbr: true});
      const points = quote.estimated_points ?? quote.total_points ?? quote.points ?? quote.cost_points;
      if (quote.can_submit === false) throw fail('Hi3D reports insufficient credits or an unavailable quote.', 409);
      if (!quote.quote_id || !Number.isFinite(Number(points)) || points === '' || points == null) {
        throw fail('Hi3D did not return a usable credit estimate.');
      }
      for (const [id, value] of session.quotes) if (value.expires < Date.now()) session.quotes.delete(id);
      const id = random();
      session.quotes.set(id, {quoteId: quote.quote_id, expires: Date.now() + 5 * 60_000});
      send(res, 200, {id, points: Number(points)});
      return true;
    }
    if (route === '/tasks' && req.method === 'POST') {
      if (req.headers['x-hi3d-confirm'] !== 'yes') throw fail('Confirm the quoted credits to continue.', 403);
      const {id} = JSON.parse((await readBytes(req, 1024)).toString());
      const quote = session.quotes.get(id);
      if (!quote || quote.expires < Date.now()) throw fail('This quote expired. Get a new quote.', 409);
      session.quotes.delete(id);
      const task = await tool(session, 'create_generation', {confirmed: true, quote_id: quote.quoteId});
      if (!task.task_id) throw fail('Hi3D did not return a task ID. Check task history before submitting again.');
      send(res, 202, {id: task.task_id});
      return true;
    }
    const task = route.match(/^\/tasks\/([a-z0-9_-]{1,120})(\/model)?$/i);
    if (req.method !== 'GET' || !task) throw fail('Unknown request.', 404);
    if (!task[2]) {
      const result = await tool(session, 'get_task', {task_id: task[1]});
      const state = {succeeded: 'success', success: 'success', failed: 'failed', canceled: 'failed', cancelled: 'failed'}[result.status]
        ?? 'processing';
      send(res, 200, {state, delay: result.next_poll_after});
      return true;
    }
    const result = await tool(session, 'get_task_outputs', {task_id: task[1]});
    const asset = (result.assets ?? []).find(asset => String(asset.format).toUpperCase() === 'GLB');
    if (!asset?.url) throw fail('Hi3D has not returned a GLB yet.');
    const download = new URL(asset.url);
    if (download.protocol !== 'https:' || download.username || download.password) throw fail('Hi3D returned an invalid model link.');
    const response = await fetch(download, {signal: timeout(), redirect: 'error'});
    if (!response.ok || !response.body) throw fail('Hi3D model download failed. Resume the same task to try again.');
    if (Number(response.headers.get('content-length')) > 100 * 1024 * 1024) {
      await response.body.cancel();
      throw fail('The returned model is larger than 100 MB.', 413);
    }
    const model = await readBytes(response.body, 100 * 1024 * 1024);
    if (model.length < 12 || model.toString('ascii', 0, 4) !== 'glTF') throw fail('Hi3D returned a file that is not a GLB.');
    res.writeHead(200, {'Content-Type': 'model/gltf-binary', 'Cache-Control': 'no-store'});
    res.end(model);
  } catch (error) {
    send(res, error.status ?? 502, {error: error.status ? error.message :
      'Hi3D could not be reached. Check its task history before starting another generation.'});
  }
  return true;
}
