const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { ECampusClient, ECampusError } = require('./api/ecampus');
const { PhoneAuthGateway, normalisePhone } = require('./api/auth');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

function loadDotEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith('#') || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

loadDotEnv();

const PORT = Number(process.env.PORT || 3100);
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 12 * 60 * 60 * 1000);
const API_BASE_URL = process.env.ECAMPUS_API_BASE_URL || undefined;
const authGateway = new PhoneAuthGateway({
  sendCodeUrl: process.env.ECAMPUS_AUTH_SEND_CODE_URL,
  loginUrl: process.env.ECAMPUS_AUTH_LOGIN_URL
});
const sessions = new Map();

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function ok(res, data = {}) {
  json(res, 200, { ok: true, data });
}

function fail(res, status, message, code = 'REQUEST_FAILED') {
  json(res, status, { ok: false, error: { code, message } });
}

function safeError(res, error) {
  if (error?.code === 'AUTH_GATEWAY_NOT_CONFIGURED') {
    return fail(res, 501, error.message, error.code);
  }
  if (error?.code === 'AUTH_TOKEN_MAPPING_MISSING') {
    return fail(res, 502, error.message, error.code);
  }
  if (error instanceof ECampusError) {
    return fail(res, 502, error.message, 'ECAMPUS_UPSTREAM_ERROR');
  }
  console.error(error);
  return fail(res, 500, '服务暂时不可用，请查看终端日志', 'INTERNAL_ERROR');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 1_000_000) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!buffer.trim()) return resolve({});
      try {
        resolve(JSON.parse(buffer));
      } catch {
        reject(new Error('请求体不是有效 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';');
  for (const cookie of cookies) {
    const index = cookie.indexOf('=');
    if (index < 0) continue;
    if (cookie.slice(0, index).trim() === name) return cookie.slice(index + 1).trim();
  }
  return '';
}

function sessionFor(req) {
  const sessionId = String(req.headers['x-session-id'] || cookieValue(req, 'ec_session') || '');
  if (!sessionId) return null;
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (Date.now() - session.updatedAt > SESSION_TTL_MS) {
    sessions.delete(sessionId);
    return null;
  }
  session.updatedAt = Date.now();
  return session;
}

function requireSession(req, res) {
  const session = sessionFor(req);
  if (!session) {
    fail(res, 401, '登录状态已失效，请重新登录', 'SESSION_EXPIRED');
    return null;
  }
  return session;
}

function createId() {
  return crypto.randomBytes(24).toString('hex');
}

function labelOf(item, fallback = '') {
  return String(
    item?.areaName ||
      item?.buildingName ||
      item?.floorName ||
      item?.roomName ||
      item?.displayRoomName ||
      item?.name ||
      item?.displayName ||
      item?.label ||
      item?.code ||
      fallback
  );
}

function idOf(item, keys, fallback = '') {
  for (const key of keys) {
    if (item?.[key] !== undefined && item?.[key] !== null && item?.[key] !== '') {
      return String(item[key]);
    }
  }
  return String(fallback);
}

function mapArea(item) {
  return {
    id: idOf(item, ['id', 'areaId', 'code']),
    name: labelOf(item, '未命名校区'),
    raw: item
  };
}

function mapBuilding(item) {
  return {
    id: idOf(item, ['buildingCode', 'id', 'code']),
    name: labelOf(item, '未命名楼栋'),
    raw: item
  };
}

function mapFloor(item) {
  return {
    id: idOf(item, ['floorCode', 'id', 'code']),
    name: labelOf(item, '未命名楼层'),
    raw: item
  };
}

function mapRoom(item) {
  return {
    id: idOf(item, ['roomCode', 'id', 'code']),
    name: labelOf(item, '未命名房间'),
    raw: item
  };
}

async function createSession({ shiroJID, ymId, phone = '' }) {
  const client = new ECampusClient({ shiroJID, ymId, baseUrl: API_BASE_URL });
  const [schoolResult, areaResult] = await Promise.allSettled([client.schoolInfo(), client.queryArea()]);
  if (schoolResult.status === 'rejected') throw schoolResult.reason;
  if (areaResult.status === 'rejected') throw areaResult.reason;

  const sessionId = createId();
  const session = {
    sessionId,
    phone: normalisePhone(phone),
    client,
    school: schoolResult.value,
    areas: areaResult.value.map(mapArea),
    selected: {
      areaId: '',
      buildingCode: '',
      floorCode: '',
      roomCode: '',
      roomName: ''
    },
    balance: null,
    updatedAt: Date.now()
  };
  sessions.set(sessionId, session);
  return session;
}

function publicSession(session) {
  return {
    sessionId: session.sessionId,
    phone: session.phone,
    school: session.school,
    areas: session.areas,
    selected: session.selected,
    balance: session.balance,
    authGatewayConfigured: authGateway.configured,
    updatedAt: session.updatedAt
  };
}

async function dashboardFor(session) {
  let balance = session.balance;
  if (
    session.selected.areaId &&
    session.selected.buildingCode &&
    session.selected.floorCode &&
    session.selected.roomCode
  ) {
    const result = await session.client.queryRoomSurplus(
      session.selected.areaId,
      session.selected.buildingCode,
      session.selected.floorCode,
      session.selected.roomCode
    );
    session.balance = result;
    balance = result;
  }

  return {
    school: session.school,
    campus: session.areas.find((area) => area.id === session.selected.areaId) || null,
    selected: session.selected,
    balance,
    // 历史账单接口不属于 FoskyTech/E-Campus-Electricity，本项目不伪造图表数据。
    historyAvailable: false,
    refreshedAt: new Date().toISOString()
  };
}

// 解析 API 路径。畸形百分号编码（如 /api/%ZZ）会让 decodeURIComponent 抛
// URIError；如果不接住，请求会冒泡成 500 INTERNAL_ERROR 并打印整段堆栈，
// 既污染日志又暴露服务器绝对路径。这里统一转成 400，与静态资源的处理保持一致。
function pathParts(urlPath) {
  return urlPath
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        const error = new Error('资源路径无效');
        error.code = 'INVALID_PATH';
        throw error;
      }
    });
}

async function handleApi(req, res, parsedUrl) {
  let parts;
  try {
    parts = pathParts(parsedUrl.pathname);
  } catch (error) {
    if (error.code === 'INVALID_PATH') {
      return fail(res, 400, error.message, 'INVALID_PATH');
    }
    throw error;
  }
  const route = parts.join('/');

  if (req.method === 'GET' && route === 'api/health') {
    return ok(res, {
      status: 'ok',
      authGatewayConfigured: authGateway.configured,
      apiBaseUrl: API_BASE_URL || 'https://application.xiaofubao.com/app/electric'
    });
  }

  if (req.method === 'POST' && route === 'api/auth/send-code') {
    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      return fail(res, 400, error.message, 'INVALID_JSON');
    }
    const phone = normalisePhone(body.phone);
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '请输入正确的手机号', 'INVALID_PHONE');
    try {
      await authGateway.sendCode(phone);
      return ok(res, { message: '验证码已发送' });
    } catch (error) {
      return safeError(res, error);
    }
  }

  if (req.method === 'POST' && route === 'api/auth/login') {
    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      return fail(res, 400, error.message, 'INVALID_JSON');
    }

    const phone = normalisePhone(body.phone);
    let shiroJID = String(body.shiroJID || body.shiroJid || '').trim();
    let ymId = String(body.ymId || body.ymID || '').trim();

    if (!shiroJID || !ymId) {
      if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '请输入正确的手机号', 'INVALID_PHONE');
      if (!String(body.code || '').trim()) return fail(res, 400, '请输入短信验证码', 'INVALID_CODE');
      try {
        const tokens = await authGateway.login(phone, body.code);
        shiroJID = tokens.shiroJID;
        ymId = tokens.ymId;
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (!shiroJID || !ymId) return fail(res, 400, '缺少有效的易校园会话参数', 'MISSING_SESSION_PARAMS');

    try {
      const session = await createSession({ shiroJID, ymId, phone });
      res.setHeader('Set-Cookie', `ec_session=${session.sessionId}; HttpOnly; SameSite=Lax; Path=/`);
      return ok(res, publicSession(session));
    } catch (error) {
      return safeError(res, error);
    }
  }

  if (req.method === 'POST' && route === 'api/auth/logout') {
    const session = sessionFor(req);
    if (session) sessions.delete(session.sessionId);
    res.setHeader('Set-Cookie', 'ec_session=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/');
    return ok(res);
  }

  if (route.startsWith('api/')) {
    const session = requireSession(req, res);
    if (!session) return;

    if (req.method === 'GET' && route === 'api/session') {
      return ok(res, publicSession(session));
    }

    if (req.method === 'GET' && route === 'api/dashboard') {
      try {
        return ok(res, await dashboardFor(session));
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (req.method === 'POST' && route === 'api/refresh') {
      try {
        return ok(res, await dashboardFor(session));
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (req.method === 'GET' && route === 'api/areas') {
      return ok(res, { school: session.school, areas: session.areas });
    }

    if (
      req.method === 'GET' &&
      parts.length === 4 &&
      parts[0] === 'api' &&
      parts[1] === 'campuses' &&
      parts[3] === 'buildings'
    ) {
      try {
        const areaId = parts[2];
        return ok(res, { items: (await session.client.queryBuilding(areaId)).map(mapBuilding) });
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (
      req.method === 'GET' &&
      parts[0] === 'api' &&
      parts[1] === 'campuses' &&
      parts[3] === 'buildings' &&
      parts.length === 6 &&
      parts[5] === 'floors'
    ) {
      try {
        const areaId = parts[2];
        const buildingCode = parts[4];
        return ok(res, {
          items: (await session.client.queryFloor(areaId, buildingCode)).map(mapFloor)
        });
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (
      req.method === 'GET' &&
      parts[0] === 'api' &&
      parts[1] === 'campuses' &&
      parts[3] === 'buildings' &&
      parts[5] === 'floors' &&
      parts.length === 8 &&
      parts[7] === 'rooms'
    ) {
      try {
        const areaId = parts[2];
        const buildingCode = parts[4];
        const floorCode = parts[6];
        return ok(res, {
          items: (await session.client.queryRoom(areaId, buildingCode, floorCode)).map(mapRoom)
        });
      } catch (error) {
        return safeError(res, error);
      }
    }

    if (req.method === 'POST' && route === 'api/session/select-room') {
      let body;
      try {
        body = await readJson(req);
      } catch (error) {
        return fail(res, 400, error.message, 'INVALID_JSON');
      }
      const selected = {
        areaId: String(body.areaId || '').trim(),
        buildingCode: String(body.buildingCode || '').trim(),
        floorCode: String(body.floorCode || '').trim(),
        roomCode: String(body.roomCode || '').trim(),
        roomName: String(body.roomName || '').trim()
      };
      if (Object.values(selected).slice(0, 4).some((value) => !value)) {
        return fail(res, 400, '请完整选择校区、楼栋、楼层和房间', 'INCOMPLETE_ROOM');
      }

      try {
        const result = await session.client.queryRoomSurplus(
          selected.areaId,
          selected.buildingCode,
          selected.floorCode,
          selected.roomCode
        );
        session.selected = selected;
        session.balance = result;
        return ok(res, await dashboardFor(session));
      } catch (error) {
        return safeError(res, error);
      }
    }

    return fail(res, 404, '接口不存在', 'NOT_FOUND');
  }

  return false;
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.ico': 'image/x-icon'
    }[ext] || 'application/octet-stream'
  );
}

function serveStatic(req, res, parsedUrl) {
  let relative = parsedUrl.pathname === '/' ? 'index.html' : parsedUrl.pathname.replace(/^\/+/, '');
  try {
    relative = decodeURIComponent(relative);
  } catch {
    return fail(res, 400, '资源路径无效', 'INVALID_PATH');
  }

  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) && filePath !== PUBLIC_DIR) {
    return fail(res, 403, '禁止访问该资源', 'FORBIDDEN');
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (!path.extname(relative)) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      res.writeHead(200, { 'Content-Type': contentType(fallback), 'Cache-Control': 'no-store' });
      return fs.createReadStream(fallback).pipe(res);
    }
    return fail(res, 404, '资源不存在', 'NOT_FOUND');
  }

  res.writeHead(200, {
    'Content-Type': contentType(filePath),
    // 本地一键启动应用不需要长缓存；否则更新登录适配器后浏览器可能继续执行旧的 app.js。
    'Cache-Control': 'no-store'
  });
  return fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Session-Id' });
    return res.end();
  }

  try {
    if (parsedUrl.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, parsedUrl);
      if (handled !== false) return;
    }
    return serveStatic(req, res, parsedUrl);
  } catch (error) {
    return safeError(res, error);
  }
});

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt > SESSION_TTL_MS) sessions.delete(id);
  }
}, Math.min(SESSION_TTL_MS, 15 * 60 * 1000)).unref();

server.listen(PORT, () => {
  console.log(`易校园电费看板已启动：http://localhost:${PORT}`);
  console.log(`手机号登录网关：${authGateway.configured ? '已配置' : '未配置（可用已有会话参数登录）'}`);
});
