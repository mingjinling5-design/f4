// 零依赖单元测试：手机号归一化与登录网关适配层。
// 运行：node --test tests/
const test = require('node:test');
const assert = require('node:assert');

const { normalisePhone, extractSessionTokens, PhoneAuthGateway } = require('../api/auth');

test('normalisePhone 保留标准 11 位号码', () => {
  assert.strictEqual(normalisePhone('13800138000'), '13800138000');
});

test('normalisePhone 去掉空格和分隔符', () => {
  assert.strictEqual(normalisePhone('138 0013 8000'), '13800138000');
  assert.strictEqual(normalisePhone('138-0013-8000'), '13800138000');
  assert.strictEqual(normalisePhone('(138)0013-8000'), '13800138000');
});

test('normalisePhone 去掉 +86 国际区号', () => {
  assert.strictEqual(normalisePhone('+8613800138000'), '13800138000');
  assert.strictEqual(normalisePhone('+86 138 0013 8000'), '13800138000');
});

test('normalisePhone 去掉 86 / 086 前缀', () => {
  assert.strictEqual(normalisePhone('8613800138000'), '13800138000');
  assert.strictEqual(normalisePhone('08613800138000'), '13800138000');
  assert.strictEqual(normalisePhone('086 138 0013 8000'), '13800138000');
});

test('normalisePhone 不误删以 86 开头的非法输入', () => {
  // 86 后面不是 1 开头的 11 位号码时不应被当作区号剥掉
  assert.strictEqual(normalisePhone('861380013'), '861380013');
  assert.strictEqual(normalisePhone('86999138001380001'), '86999138001380001');
});

test('normalisePhone 对空值返回空串', () => {
  assert.strictEqual(normalisePhone(''), '');
  assert.strictEqual(normalisePhone(undefined), '');
  assert.strictEqual(normalisePhone(null), '');
});

test('extractSessionTokens 从响应体读取 shiroJID 和 ymId', () => {
  const tokens = extractSessionTokens({ shiroJID: 'abc', ymId: 123 }, null);
  assert.deepStrictEqual(tokens, { shiroJID: 'abc', ymId: '123' });
});

test('extractSessionTokens 从嵌套 data 读取', () => {
  const tokens = extractSessionTokens({ data: { shiroJID: 'abc', ymId: '42' } }, null);
  assert.strictEqual(tokens.shiroJID, 'abc');
  assert.strictEqual(tokens.ymId, '42');
});

test('extractSessionTokens 从 Set-Cookie 读取 shiroJID', () => {
  const headers = { get: (name) => (name === 'set-cookie' ? 'shiroJID=cookie-value; Path=/' : null) };
  const tokens = extractSessionTokens({ ymId: '42' }, headers);
  assert.strictEqual(tokens.shiroJID, 'cookie-value');
  assert.strictEqual(tokens.ymId, '42');
});

test('extractSessionTokens 缺失字段时返回空串而不是 undefined', () => {
  const tokens = extractSessionTokens({}, null);
  assert.strictEqual(tokens.shiroJID, '');
  assert.strictEqual(tokens.ymId, '');
});

test('PhoneAuthGateway 未配置时 configured 为 false 且抛 AUTH_GATEWAY_NOT_CONFIGURED', async () => {
  const gateway = new PhoneAuthGateway({});
  assert.strictEqual(gateway.configured, false);
  await assert.rejects(() => gateway.sendCode('13800138000'), (error) => {
    assert.strictEqual(error.code, 'AUTH_GATEWAY_NOT_CONFIGURED');
    return true;
  });
});

test('PhoneAuthGateway 配置齐全时 configured 为 true', () => {
  const gateway = new PhoneAuthGateway({ sendCodeUrl: 'http://x/send', loginUrl: 'http://x/login' });
  assert.strictEqual(gateway.configured, true);
});
