// 零依赖测试：ECampusClient 的错误映射。
// 用本地 HTTP 服务模拟易校园的各种响应，不访问真实接口。
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const { ECampusClient, ECampusError, pickValue } = require('../api/ecampus');

let server;
let port;
let responder;

test.before(async () => {
  server = http.createServer((req, res) => {
    const { status, body } = responder(req);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === null || body === undefined ? '' : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
});

test.after(() => server.close());

function client() {
  return new ECampusClient({ shiroJID: 'stub', ymId: '1', baseUrl: `http://127.0.0.1:${port}` });
}

async function expectError(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ECampusError, `expected ECampusError, got ${error}`);
    return error;
  }
  assert.fail('expected the request to throw');
}

test('204 空响应被视为会话失效，而不是成功', async () => {
  responder = () => ({ status: 204, body: null });

  const error = await expectError(client().request('queryRoomSurplus', {}));

  assert.strictEqual(error.details.statusCode, 204);
  assert.match(error.message, /会话已失效/);
});

test('200 但响应体为空不被当成成功', async () => {
  responder = () => ({ status: 200, body: null });

  const error = await expectError(client().request('queryArea', {}));

  assert.match(error.message, /会话已失效/);
});

test('success:false 且 statusCode 为 0 时保留 0，不被替换成 HTTP 状态', async () => {
  responder = () => ({ status: 200, body: { success: false, statusCode: 0 } });

  const error = await expectError(client().request('queryArea', {}));

  assert.strictEqual(error.details.statusCode, 0);
  assert.strictEqual(error.details.status, 200);
});

test('success:false 且 status 为字符串 "0" 时归一化为 0', async () => {
  responder = () => ({ status: 200, body: { success: false, status: '0' } });

  const error = await expectError(client().request('queryArea', {}));

  assert.strictEqual(Number(error.details.statusCode), 0);
});

test('success:false 带 message 时透出上游消息', async () => {
  responder = () => ({ status: 200, body: { success: false, statusCode: 500, message: '服务器内部错误' } });

  const error = await expectError(client().request('queryArea', {}));

  assert.strictEqual(error.details.statusCode, 500);
  assert.strictEqual(error.message, '服务器内部错误');
});

test('HTTP 非 2xx 时透出上游消息', async () => {
  responder = () => ({ status: 401, body: { message: '未授权' } });

  const error = await expectError(client().request('queryArea', {}));

  assert.strictEqual(error.details.status, 401);
  assert.strictEqual(error.message, '未授权');
});

test('无 message 的非 2xx 回退到通用文案', async () => {
  responder = () => ({ status: 500, body: {} });

  const error = await expectError(client().request('queryArea', {}));

  assert.strictEqual(error.message, '易校园接口返回了未知错误');
});

test('超时会转成可读的提示', async () => {
  responder = () => ({ status: 200, body: {} });
  const slow = new ECampusClient({
    shiroJID: 'stub',
    ymId: '1',
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 1
  });

  // 用永远不响应的服务制造超时
  const hanging = http.createServer(() => {});
  await new Promise((resolve) => hanging.listen(0, resolve));
  const hangingClient = new ECampusClient({
    shiroJID: 'stub',
    ymId: '1',
    baseUrl: `http://127.0.0.1:${hanging.address().port}`,
    timeoutMs: 50
  });

  try {
    const error = await expectError(hangingClient.request('queryArea', {}));
    assert.match(error.message, /超时/);
  } finally {
    hanging.close();
  }
});

test('缺少会话参数时构造即失败', () => {
  assert.throws(() => new ECampusClient({}), ECampusError);
  assert.throws(() => new ECampusClient({ shiroJID: 'x' }), ECampusError);
});

test('pickValue 能穿透嵌套结构', () => {
  assert.strictEqual(pickValue({ data: { inner: { schoolName: '示例大学' } } }, ['schoolName']), '示例大学');
  assert.strictEqual(pickValue({ a: { b: { c: 1 } } }, ['missing']), undefined);
  assert.strictEqual(pickValue(null, ['x']), undefined);
});
