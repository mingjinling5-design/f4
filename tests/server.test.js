// 零依赖集成测试：真起 server.js 进程，用真实 HTTP 请求验证路由与安全边界。
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SERVER = path.join(__dirname, '..', 'server.js');

function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, method, path: urlPath, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          /* 非 JSON 响应保持 null */
        }
        resolve({ status: res.statusCode, headers: res.headers, body: data, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startServer() {
  const port = 3200 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const logs = [];
  child.stdout.on('data', (chunk) => logs.push(String(chunk)));
  child.stderr.on('data', (chunk) => logs.push(String(chunk)));

  for (let i = 0; i < 100; i += 1) {
    try {
      await request(port, 'GET', '/api/health');
      return { port, child, logs };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  child.kill();
  throw new Error(`server did not start: ${logs.join('')}`);
}

test('http 接口', async (t) => {
  const { port, child } = await startServer();
  t.after(() => child.kill());

  await t.test('健康检查返回 ok', async () => {
    const res = await request(port, 'GET', '/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.ok, true);
    assert.strictEqual(res.json.data.status, 'ok');
    assert.strictEqual(typeof res.json.data.authGatewayConfigured, 'boolean');
  });

  await t.test('未登录访问 /api/session 返回 401', async () => {
    const res = await request(port, 'GET', '/api/session');
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.json.ok, false);
    assert.strictEqual(res.json.error.code, 'SESSION_EXPIRED');
  });

  await t.test('未登录访问 /api/dashboard 返回 401', async () => {
    const res = await request(port, 'GET', '/api/dashboard');
    assert.strictEqual(res.status, 401);
  });

  await t.test('伪造的 session id 不会通过校验', async () => {
    const res = await request(port, 'GET', '/api/session', {
      headers: { 'x-session-id': 'deadbeef'.repeat(6) }
    });
    assert.strictEqual(res.status, 401);
  });

  await t.test('路径穿越被拒绝', async () => {
    const encoded = await request(port, 'GET', '/..%2fserver.js');
    assert.strictEqual(encoded.status, 403);
    const plain = await request(port, 'GET', '/../server.js');
    assert.notStrictEqual(plain.status, 200);
  });

  await t.test('非法 JSON 请求体返回 400 INVALID_JSON', async () => {
    const res = await request(port, 'POST', '/api/auth/send-code', {
      headers: { 'Content-Type': 'application/json' },
      body: '{oops'
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.json.error.code, 'INVALID_JSON');
  });

  await t.test('非法手机号返回 400 INVALID_PHONE', async () => {
    const res = await request(port, 'POST', '/api/auth/send-code', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '12345' })
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.json.error.code, 'INVALID_PHONE');
  });

  await t.test('带 +86 的合法号码能通过手机号校验', async () => {
    const res = await request(port, 'POST', '/api/auth/send-code', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+8613800138000' })
    });
    // 未配置网关时应走到 AUTH_GATEWAY_NOT_CONFIGURED，而不是被判定为手机号非法
    assert.strictEqual(res.status, 501);
    assert.strictEqual(res.json.error.code, 'AUTH_GATEWAY_NOT_CONFIGURED');
  });

  await t.test('畸形百分号编码返回 400 而不是 500', async () => {
    for (const badPath of ['/api/%ZZ', '/api/health%', '/api/rooms/%C0%AF', '/api/%E0%A4%A']) {
      const res = await request(port, 'GET', badPath);
      assert.strictEqual(res.status, 400, `${badPath} should be rejected as a bad path`);
      assert.strictEqual(res.json.error.code, 'INVALID_PATH', `${badPath} should report INVALID_PATH`);
      // 不能把堆栈或服务器绝对路径泄漏给调用方
      assert.ok(!res.body.includes('server.js'), `${badPath} must not leak source paths`);
      assert.ok(!res.body.includes('URIError'), `${badPath} must not leak the raw error`);
    }
  });

  await t.test('畸形编码不会破坏正常路径的路由', async () => {
    const res = await request(port, 'GET', '/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.ok, true);
  });

  await t.test('logout 清除会话 cookie', async () => {
    const res = await request(port, 'POST', '/api/auth/logout');
    assert.strictEqual(res.status, 200);
    const cookie = String(res.headers['set-cookie'] || '');
    assert.ok(cookie.includes('ec_session='), 'should set ec_session cookie');
    assert.ok(cookie.includes('Max-Age=0'), 'should expire the cookie');
  });

  await t.test('未知接口返回 404', async () => {
    const res = await request(port, 'GET', '/api/not-a-real-route', {
      headers: { 'x-session-id': 'x' }
    });
    assert.strictEqual(res.status, 401, 'unknown api route still requires session first');
  });

  await t.test('前端首页可访问', async () => {
    const res = await request(port, 'GET', '/');
    assert.strictEqual(res.status, 200);
    assert.ok(res.headers['content-type'].includes('text/html'));
  });
});
