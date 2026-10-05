const state = {
  sessionId: localStorage.getItem('ec_session_id') || '',
  session: null,
  dashboard: null,
  countdown: 0
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function toast(message, type = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  $('#toast-region').appendChild(node);
  window.setTimeout(() => node.remove(), 4200);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.sessionId) headers['X-Session-Id'] = state.sessionId;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  const payload = await response.json().catch(() => ({ ok: false, error: { message: '服务返回了无法解析的数据' } }));
  if (!response.ok || !payload.ok) {
    const error = new Error(payload.error?.message || `请求失败（${response.status}）`);
    error.code = payload.error?.code;
    error.status = response.status;
    throw error;
  }
  return payload.data;
}

function setSession(sessionId) {
  state.sessionId = sessionId || '';
  if (state.sessionId) localStorage.setItem('ec_session_id', state.sessionId);
  else localStorage.removeItem('ec_session_id');
}

function showDashboard() {
  $('#login-view').classList.add('hidden');
  $('#dashboard-view').classList.remove('hidden');
}

function showLogin() {
  $('#dashboard-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
}

function setButtonLoading(button, loading, text) {
  button.disabled = loading;
  if (loading) {
    button.dataset.originalText = button.textContent;
    button.textContent = text || '处理中…';
  } else if (button.dataset.originalText) {
    button.textContent = button.dataset.originalText;
    delete button.dataset.originalText;
  }
}

function fillSelect(select, items, placeholder) {
  select.innerHTML = '';
  const first = document.createElement('option');
  first.value = '';
  first.textContent = placeholder;
  select.appendChild(first);
  for (const item of items) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    option.dataset.name = item.name;
    select.appendChild(option);
  }
  select.disabled = items.length === 0;
}

function resetSelect(select, placeholder) {
  select.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>`;
  select.disabled = true;
}

function selectedName(select) {
  return select.options[select.selectedIndex]?.dataset.name || select.options[select.selectedIndex]?.textContent || '';
}

async function loadAreas(session) {
  const areaSelect = $('#area-select');
  fillSelect(areaSelect, session.areas || [], session.areas?.length ? '选择校区' : '未检测到校区');
  if (session.areas?.length === 1) {
    areaSelect.value = session.areas[0].id;
    await loadBuildings(session.areas[0].id);
  }
}

async function loadBuildings(areaId) {
  const buildingSelect = $('#building-select');
  const floorSelect = $('#floor-select');
  const roomSelect = $('#room-select');
  resetSelect(buildingSelect, '加载楼栋…');
  resetSelect(floorSelect, '先选择楼栋');
  resetSelect(roomSelect, '先选择楼层');
  $('#load-room-button').disabled = true;
  if (!areaId) {
    resetSelect(buildingSelect, '先选择校区');
    return;
  }
  try {
    const data = await request(`/api/campuses/${encodeURIComponent(areaId)}/buildings`);
    fillSelect(buildingSelect, data.items, data.items.length ? '选择楼栋' : '未检测到楼栋');
  } catch (error) {
    toast(error.message, 'error');
    resetSelect(buildingSelect, '加载失败');
  }
}

async function loadFloors(areaId, buildingCode) {
  const floorSelect = $('#floor-select');
  const roomSelect = $('#room-select');
  resetSelect(floorSelect, '加载楼层…');
  resetSelect(roomSelect, '先选择楼层');
  $('#load-room-button').disabled = true;
  if (!areaId || !buildingCode) {
    resetSelect(floorSelect, '先选择楼栋');
    return;
  }
  try {
    const data = await request(`/api/campuses/${encodeURIComponent(areaId)}/buildings/${encodeURIComponent(buildingCode)}/floors`);
    fillSelect(floorSelect, data.items, data.items.length ? '选择楼层' : '未检测到楼层');
  } catch (error) {
    toast(error.message, 'error');
    resetSelect(floorSelect, '加载失败');
  }
}

async function loadRooms(areaId, buildingCode, floorCode) {
  const roomSelect = $('#room-select');
  resetSelect(roomSelect, '加载房间…');
  $('#load-room-button').disabled = true;
  if (!areaId || !buildingCode || !floorCode) {
    resetSelect(roomSelect, '先选择楼层');
    return;
  }
  try {
    const data = await request(`/api/campuses/${encodeURIComponent(areaId)}/buildings/${encodeURIComponent(buildingCode)}/floors/${encodeURIComponent(floorCode)}/rooms`);
    fillSelect(roomSelect, data.items, data.items.length ? '选择房间' : '未检测到房间');
  } catch (error) {
    toast(error.message, 'error');
    resetSelect(roomSelect, '加载失败');
  }
}

function money(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(2);
}

function renderInsights(dashboard) {
  const grid = $('#insights-grid');
  const room = dashboard.selected?.roomName || dashboard.selected?.roomCode;
  const cards = [];
  if (dashboard.balance && room) {
    cards.push({ icon: 'ϟ', title: '余额已更新', body: `${escapeHtml(room)} 的实时余额已读取。` });
  }
  cards.push({ icon: '◌', title: '历史账单待接入', body: '当前接口仓库只提供实时余额与房间查询，未提供历史账单。' });
  cards.push({ icon: '⌖', title: dashboard.campus ? '校区已识别' : '等待校区选择', body: dashboard.campus ? escapeHtml(dashboard.campus.name) : '请选择一个校区开始定位。' });
  cards.push({ icon: '＋', title: '保持数据新鲜', body: '需要最新读数时，点击顶部刷新按钮。' });
  grid.innerHTML = cards
    .map((card) => `<article class="insight-card"><div class="insight-top"><span class="insight-icon">${card.icon}</span></div><h3>${card.title}</h3><p>${card.body}</p></article>`)
    .join('');
}

function renderDashboard(dashboard) {
  state.dashboard = dashboard;
  const schoolName = dashboard.school?.schoolName || '易校园电费';
  $('#school-title').textContent = schoolName;
  $('#school-subtitle').textContent = dashboard.campus ? `${dashboard.campus.name} · 自动识别完成` : '已登录，选择宿舍后读取实时余额';
  $('#user-phone').textContent = state.session?.phone ? `+86 ${state.session.phone}` : '易校园会话';
  $('#last-refresh').textContent = dashboard.refreshedAt ? `更新于 ${new Date(dashboard.refreshedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : '尚未刷新';
  $('#balance-value').textContent = money(dashboard.balance?.surplus);
  $('#balance-room').textContent = dashboard.balance?.roomName ? `房间：${dashboard.balance.roomName}` : '完成房间选择后显示实时余额';
  $('#today-value').textContent = '—';
  $('#week-value').textContent = '—';
  $('#average-value').textContent = '—';
  renderInsights(dashboard);
}

async function enterDashboard(session) {
  state.session = session;
  showDashboard();
  await loadAreas(session);
  try {
    const dashboard = await request('/api/dashboard');
    renderDashboard(dashboard);
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function login(event) {
  event.preventDefault();
  const submit = $('#login-submit');
  const directSession = $('#shiro-jid').value.trim() && $('#ym-id').value.trim();
  const payload = {
    phone: $('#phone').value.trim(),
    code: $('#code').value.trim(),
    shiroJID: $('#shiro-jid').value.trim(),
    ymId: $('#ym-id').value.trim()
  };
  if (!directSession && !/^1\d{10}$/.test(payload.phone)) {
    toast('请输入正确的手机号，或展开备用登录填入会话参数', 'error');
    $('#phone').focus();
    return;
  }
  if (!directSession && !payload.code) {
    toast('请输入短信验证码', 'error');
    $('#code').focus();
    return;
  }
  setButtonLoading(submit, true, '正在登录…');
  try {
    const session = await request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
    setSession(session.sessionId);
    await enterDashboard(session);
    toast('登录成功，校区信息已自动检测', 'success');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setButtonLoading(submit, false);
  }
}

async function sendCode() {
  const button = $('#send-code');
  const phone = $('#phone').value.trim();
  if (!/^1\d{10}$/.test(phone)) {
    toast('请先输入正确的手机号', 'error');
    $('#phone').focus();
    return;
  }
  button.disabled = true;
  try {
    await request('/api/auth/send-code', { method: 'POST', body: JSON.stringify({ phone }) });
    state.countdown = 60;
    button.textContent = `${state.countdown}s 后重发`;
    const timer = window.setInterval(() => {
      state.countdown -= 1;
      if (state.countdown <= 0) {
        window.clearInterval(timer);
        button.disabled = false;
        button.textContent = '获取验证码';
      } else {
        button.textContent = `${state.countdown}s 后重发`;
      }
    }, 1000);
    toast('验证码已发送', 'success');
  } catch (error) {
    button.disabled = false;
    toast(error.message, 'error');
  }
}

async function selectRoom() {
  const button = $('#load-room-button');
  const area = $('#area-select');
  const building = $('#building-select');
  const floor = $('#floor-select');
  const room = $('#room-select');
  if (!area.value || !building.value || !floor.value || !room.value) return;
  setButtonLoading(button, true, '读取中…');
  try {
    const dashboard = await request('/api/session/select-room', {
      method: 'POST',
      body: JSON.stringify({
        areaId: area.value,
        buildingCode: building.value,
        floorCode: floor.value,
        roomCode: room.value,
        roomName: selectedName(room)
      })
    });
    renderDashboard(dashboard);
    toast('房间余额已更新', 'success');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setButtonLoading(button, false);
  }
}

async function refresh() {
  const button = $('#refresh-button');
  button.disabled = true;
  button.textContent = '…';
  try {
    renderDashboard(await request('/api/refresh', { method: 'POST' }));
    toast('数据已刷新', 'success');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = '↻';
  }
}

async function logout() {
  try { await request('/api/auth/logout', { method: 'POST' }); } catch { /* 会话已失效也继续清理本地状态 */ }
  setSession('');
  state.session = null;
  showLogin();
  toast('已退出登录');
}

function bindLocationEvents() {
  $('#area-select').addEventListener('change', (event) => loadBuildings(event.target.value));
  $('#building-select').addEventListener('change', (event) => loadFloors($('#area-select').value, event.target.value));
  $('#floor-select').addEventListener('change', (event) => loadRooms($('#area-select').value, $('#building-select').value, event.target.value));
  $('#room-select').addEventListener('change', (event) => { $('#load-room-button').disabled = !event.target.value; });
  $('#load-room-button').addEventListener('click', selectRoom);
}

function bindRangeTabs() {
  $$('.range-tab').forEach((tab) => tab.addEventListener('click', () => {
    const siblings = tab.parentElement.querySelectorAll('.range-tab');
    siblings.forEach((item) => item.classList.remove('active'));
    tab.classList.add('active');
  }));
}

function bindEstimator() {
  const power = $('#power-input');
  const hours = $('#hours-input');
  const result = $('#estimate-result');
  const calculate = () => {
    const kw = Math.max(0, Number(power.value || 0)) / 1000;
    const dailyHours = Math.max(0, Number(hours.value || 0));
    const monthlyKwh = kw * dailyHours * 30;
    const monthlyCost = monthlyKwh * 0.54;
    result.textContent = `一个月约 ${monthlyKwh.toFixed(1)} 度（${monthlyCost.toFixed(2)} 元）`;
  };
  [power, hours].forEach((input) => input.addEventListener('input', calculate));
  $$('.appliance-tags button').forEach((button) => button.addEventListener('click', () => {
    power.value = button.dataset.power;
    hours.value = button.dataset.hours;
    calculate();
  }));
  calculate();
}

function renderEmptyHeatmap() {
  const heatmap = $('#heatmap');
  const cells = [];
  for (let index = 0; index < 192; index += 1) cells.push('<span class="heat-cell"></span>');
  heatmap.innerHTML = cells.join('');
}

async function checkHealth() {
  try {
    const health = await request('/api/health');
    const codeButton = $('#send-code');
    if (health.authGatewayConfigured) {
      $('#health-label').textContent = '服务正常 · 手机登录适配器已配置';
      $('#login-hint').textContent = '手机号和验证码只会转发到你配置的易校园登录适配器。';
      codeButton.disabled = false;
      codeButton.textContent = '获取验证码';
      codeButton.title = '';
    } else {
      $('#health-label').textContent = '服务正常 · 手机登录适配器待接入';
      $('#login-hint').textContent = '当前没有可验证的官方手机号登录协议；请展开“已有易校园会话参数”，或提供官方登录请求抓包后完成适配。';
      codeButton.disabled = true;
      codeButton.textContent = '待接入登录接口';
      codeButton.title = '需要官方手机号验证码接口的请求结构';
    }
  } catch {
    $('#health-label').textContent = '服务不可用，请检查启动状态';
  }
}

async function restoreSession() {
  if (!state.sessionId) return;
  try {
    const session = await request('/api/session');
    await enterDashboard(session);
  } catch {
    setSession('');
  }
}

function bootstrap() {
  $('#login-form').addEventListener('submit', login);
  $('#send-code').addEventListener('click', sendCode);
  $('#refresh-button').addEventListener('click', refresh);
  $('#logout-button').addEventListener('click', logout);
  bindLocationEvents();
  bindRangeTabs();
  bindEstimator();
  renderEmptyHeatmap();
  checkHealth();
  restoreSession();
}

document.addEventListener('DOMContentLoaded', bootstrap);
