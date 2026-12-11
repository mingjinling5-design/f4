const { ECampusError, pickValue } = require('./ecampus');

function parseCookieHeader(value) {
  const result = {};
  if (!value) return result;
  const source = Array.isArray(value) ? value.join(';') : String(value);
  for (const part of source.split(/[;,]/)) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    const item = part.slice(index + 1).trim();
    if (key) result[key] = item;
  }
  return result;
}

// 归一化用户输入的手机号：去掉空白和分隔符、去掉 +86 / 86 / 086 国际区号前缀。
// 用户从通讯录复制的号码常带 +86，服务端只接受 11 位大陆号码，这里统一收敛。
function normalisePhone(phone) {
  const compact = String(phone || '').replace(/[\s\-()+]/g, '');
  const withoutCountryCode = compact.replace(/^0?86(?=1\d{10}$)/, '');
  return withoutCountryCode;
}

function findToken(body, keys) {
  const value = pickValue(body, keys);
  return value === undefined || value === null ? '' : String(value);
}

function extractSessionTokens(body, headers) {
  const cookieTokens = parseCookieHeader(headers?.get?.('set-cookie'));
  const cookieFields = parseCookieHeader(pickValue(body, ['cookie', 'cookies', 'setCookie']));
  const shiroJID =
    cookieTokens.shiroJID ||
    cookieTokens.shiroJid ||
    cookieFields.shiroJID ||
    cookieFields.shiroJid ||
    findToken(body, ['shiroJID', 'shiroJid', 'shirojid']);
  const ymId = findToken(body, ['ymId', 'ymID', 'ymid', 'yunmaId']);

  return { shiroJID, ymId };
}

async function postAuth(url, payload, timeoutMs = 20000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new ECampusError('手机号登录网关返回了无法解析的数据');
    }

    const success =
      response.ok &&
      body &&
      body.success !== false &&
      body.code !== 1 &&
      body.error !== true;

    if (!success) {
      throw new ECampusError(
        pickValue(body, ['message', 'msg', 'error_description', 'errorDescription']) ||
          '手机号登录失败',
        { status: response.status, body }
      );
    }

    return { body, headers: response.headers };
  } catch (error) {
    if (error.name === 'AbortError') throw new ECampusError('手机号登录请求超时，请稍后重试');
    if (error instanceof ECampusError) throw error;
    throw new ECampusError(`无法连接手机号登录网关：${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

class PhoneAuthGateway {
  constructor({ sendCodeUrl = '', loginUrl = '' } = {}) {
    this.sendCodeUrl = String(sendCodeUrl || '').trim();
    this.loginUrl = String(loginUrl || '').trim();
  }

  get configured() {
    return Boolean(this.sendCodeUrl && this.loginUrl);
  }

  async sendCode(phone) {
    if (!this.sendCodeUrl) {
      const error = new ECampusError(
        '当前未接通易校园官方手机号验证码接口。电费接口本身只接受 shiroJID + ymId；请使用下方已有会话参数，或提供官方登录请求抓包后完成适配。'
      );
      error.code = 'AUTH_GATEWAY_NOT_CONFIGURED';
      throw error;
    }
    return postAuth(this.sendCodeUrl, { phone: normalisePhone(phone) });
  }

  async login(phone, code) {
    if (!this.loginUrl) {
      const error = new ECampusError(
        '当前未接通易校园官方手机号登录接口。电费接口本身只接受 shiroJID + ymId；请使用下方已有会话参数，或提供官方登录请求抓包后完成适配。'
      );
      error.code = 'AUTH_GATEWAY_NOT_CONFIGURED';
      throw error;
    }

    const response = await postAuth(this.loginUrl, {
      phone: normalisePhone(phone),
      code: String(code || '').trim()
    });
    const tokens = extractSessionTokens(response.body, response.headers);

    if (!tokens.shiroJID || !tokens.ymId) {
      const error = new ECampusError(
        '手机号登录成功，但网关响应中没有找到 shiroJID 或 ymId。请在适配层映射真实字段后重试。'
      );
      error.code = 'AUTH_TOKEN_MAPPING_MISSING';
      error.details = { responseKeys: Object.keys(response.body || {}) };
      throw error;
    }

    return tokens;
  }
}

module.exports = {
  PhoneAuthGateway,
  extractSessionTokens,
  normalisePhone
};
