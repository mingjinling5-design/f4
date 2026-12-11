const DEFAULT_BASE_URL = 'https://application.xiaofubao.com/app/electric';

class ECampusError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ECampusError';
    this.details = details;
  }
}

function pickValue(value, keys) {
  if (!value || typeof value !== 'object') return undefined;
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  const queue = [value];

  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') continue;

    for (const [key, item] of Object.entries(current)) {
      if (wanted.has(key.toLowerCase()) && item !== undefined && item !== null && item !== '') {
        return item;
      }
      if (item && typeof item === 'object') queue.push(item);
    }
  }

  return undefined;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.rows)) return value.rows;
  if (value && Array.isArray(value.data)) return value.data;
  return [];
}

function makeQuery(params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  return query;
}

function errorDescription(body, statusCode) {
  if (statusCode === 204) return '易校园会话已失效，请重新登录';
  return (
    pickValue(body, ['error_description', 'errorDescription', 'message', 'msg']) ||
    '易校园接口返回了未知错误'
  );
}

class ECampusClient {
  constructor({ shiroJID, ymId, baseUrl = DEFAULT_BASE_URL, timeoutMs = 20000 }) {
    if (!shiroJID || !ymId) {
      throw new ECampusError('缺少易校园会话参数');
    }

    this.shiroJID = String(shiroJID);
    this.ymId = String(ymId);
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
  }

  async request(uri, params = {}) {
    const query = makeQuery({ ymId: this.ymId, platform: 'YUNMA_APP', ...params });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/${uri}?${query.toString()}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Cookie: `shiroJID=${this.shiroJID}`
        },
        signal: controller.signal
      });

      const text = await response.text();

      // 易校园在会话失效时会返回 204 且响应体为空。这是 2xx，不会进入下面的
      // response.ok 判断，必须单独识别，否则上层会拿到空对象当成成功，
      // 把"会话失效"静默显示成电费 0 元。
      if (response.status === 204 || !text.trim()) {
        throw new ECampusError(errorDescription(null, 204), {
          status: response.status,
          statusCode: 204,
          body: null
        });
      }

      let body;
      try {
        body = JSON.parse(text);
      } catch {
        throw new ECampusError('易校园接口返回了无法解析的数据', { status: response.status });
      }

      if (!response.ok || (body && body.success === false)) {
        // 状态码 0 是易校园常见返回，不能被 `||` 当成 falsy 吞掉后替换成 HTTP 状态。
        const upstreamStatus = pickValue(body, ['statusCode', 'status']);
        const statusCode =
          upstreamStatus === undefined || upstreamStatus === null ? response.status : upstreamStatus;
        throw new ECampusError(errorDescription(body, Number(statusCode)), {
          status: response.status,
          statusCode,
          body
        });
      }

      return body || {};
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new ECampusError('易校园接口请求超时，请稍后重试');
      }
      if (error instanceof ECampusError) throw error;
      throw new ECampusError(`无法连接易校园接口：${error.message}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  async schoolInfo() {
    const body = await this.request('getCoutomConfig', { customType: 1 });
    return {
      schoolCode: pickValue(body, ['schoolCode']) || '',
      schoolName: pickValue(body, ['schoolName']) || ''
    };
  }

  async queryArea() {
    const body = await this.request('queryArea', { type: 1 });
    return asArray(body.rows || body.data || body).map((item) => ({ ...item }));
  }

  async queryBuilding(areaId) {
    const body = await this.request('queryBuilding', { areaId });
    return asArray(body.rows || body.data || body);
  }

  async queryFloor(areaId, buildingCode) {
    const body = await this.request('queryFloor', { areaId, buildingCode });
    return asArray(body.rows || body.data || body);
  }

  async queryRoom(areaId, buildingCode, floorCode) {
    const body = await this.request('queryRoom', { areaId, buildingCode, floorCode });
    return asArray(body.rows || body.data || body);
  }

  async queryRoomSurplus(areaId, buildingCode, floorCode, roomCode) {
    const body = await this.request('queryRoomSurplus', {
      areaId,
      buildingCode,
      floorCode,
      roomCode
    });
    const data = body.data ?? body;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ECampusError('易校园余额格式异常，请稍后重试');
    }
    const amount = data.amount ?? data.surplus;
    // Number() also accepts empty strings, booleans and arrays; none is a balance.
    if (
      (typeof amount !== 'number' && typeof amount !== 'string') ||
      (typeof amount === 'string' && !amount.trim())
    ) {
      throw new ECampusError('易校园余额格式异常，请稍后重试');
    }
    const surplus = Number(amount);
    if (!Number.isFinite(surplus)) {
      throw new ECampusError('易校园余额不是有效数值，请稍后重试');
    }
    return {
      surplus,
      roomName: data.displayRoomName || data.roomName || ''
    };
  }
}

module.exports = {
  DEFAULT_BASE_URL,
  ECampusClient,
  ECampusError,
  pickValue
};
