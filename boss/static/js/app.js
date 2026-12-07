// ── Tab switching ──
document.addEventListener('DOMContentLoaded', function() {
  var nav = document.querySelector('nav.sidebar');
  if (!nav) { console.error('nav.sidebar not found in DOM'); return; }
  nav.addEventListener('click', function(e) {
    var a = e.target.closest('a[data-tab]');
    if (!a) return;
    e.preventDefault();
    switchTab(a.getAttribute('data-tab'));
  });
});

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(function(t) { t.style.display = 'none'; });
  var target = document.getElementById('tab-' + tab);
  if (target) target.style.display = 'block';
  document.querySelectorAll('nav a').forEach(function(a) { a.classList.remove('active'); });
  var nav = document.querySelector('nav a[data-tab="' + tab + '"]');
  if (nav) nav.classList.add('active');
  var titles = {
    search:'岗位搜索',applications:'投递记录',chat:'聊天',wechat:'微信记录',
    transfer:'转人工',settings:'设置',agent:'AI Agent',kb:'知识库管理',
    'qa-ask':'知识库问答',review:'模拟面试',assistant:'AI实时面试助手'
  };
  var el = document.getElementById('pageTitle');
  if (el) el.textContent = titles[tab] || '';

  // auto-load
  if (tab === 'applications') loadApplications();
  if (tab === 'chat') loadConversations();
  if (tab === 'settings') loadSettings();
  if (tab === 'wechat') loadWechatExchanges();
  if (tab === 'transfer') loadTransferRequests();
  if (tab === 'kb') loadKbStats();
  if (tab === 'review') { if (typeof initMockTab === 'function') initMockTab(); }
  if (tab === 'assistant') { if (typeof assistantCheckStatus === 'function') assistantCheckStatus(); }
}

// ── State ──
var _statusData = {}, _statsData = {}, _jobList = [], _convList = [];
var _ws = null;

function connectWS() {
  if (_ws) _ws.close();
  _ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  _ws.onmessage = function(e) {
    try {
      var d = JSON.parse(e.data);
      if (d.type === 'connected') { _statusData = d.status; renderStatus(); }
      // 投递类事件：刷新统计；投递记录页开着就顺手刷新列表
      if (d.type === 'batch_complete' || d.type === 'scan_apply_complete' || d.type === 'apply_complete') {
        getStatus();
        getStats();
        var appTab = document.getElementById('tab-applications');
        if (appTab && appTab.style.display !== 'none') loadApplications();
      }
    } catch(ex) {}
  };
  _ws.onclose = function() { setTimeout(connectWS, 3000); };
}

function renderStatus() {
  var r = _statusData || {};
  var b = document.getElementById('browserDot');
  if (b) b.className = r.browser_running ? 'dot on' : 'dot off';
  var bs = document.getElementById('browserStatus');
  if (bs) bs.textContent = r.browser_running ? '浏览器在线' : '浏览器离线';
  var ms = document.getElementById('monitorStatus');
  if (ms) ms.textContent = r.monitor_running ? '监控中' : '已停止';
  var md = document.getElementById('monitorDot');
  if (md) md.className = r.monitor_running ? 'dot on' : 'dot off';
}

function renderStats() {
  var s = _statsData || {};
  ['statToday','statPending','statReplied','statLimit'].forEach(function(id) {
    var el = document.getElementById(id); if (el) el.textContent = s[id.replace('stat','').toLowerCase()] || 0;
  });
  var el = document.getElementById('statToday'); if (el) el.textContent = (s.today || s.today_applications || 0);
  el = document.getElementById('statPending'); if (el) el.textContent = s.pending || 0;
  el = document.getElementById('statReplied'); if (el) el.textContent = s.replied || 0;
  // 每日上限在设置表里，/api/stats 不带；批量投递前 dailyBudget() 会补上真实值，这里别覆盖成 0
  el = document.getElementById('statLimit'); if (el && s.limit) el.textContent = s.limit;
}

function renderJobs() {
  var tbody = document.getElementById('appTableBody');
  if (!tbody) return;
  if (!_jobList.length) { tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:20px;color:var(--text-3)">暂无数据</td></tr>'; return; }
  var h = '';
  _jobList.forEach(function(j) {
    h += '<tr><td>' + esc(j.job_title) + '</td><td>' + esc(j.company||'') + '</td><td>' + esc(j.salary||'') +
      '</td><td>' + esc(j.city||'') + '</td><td>' + esc(j.status||'') + '</td><td>' + (j.created_at||'').substring(0,10) + '</td></tr>';
  });
  tbody.innerHTML = h;
}

function renderConversations() {
  var list = document.getElementById('conversationList');
  if (!list) return;
  if (!_convList.length) { list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-3)">暂无活跃会话</div>'; return; }
  var h = '';
  _convList.forEach(function(c) {
    h += '<div class="card" style="margin-bottom:8px;padding:10px 14px;"><div style="font-weight:500;">' + esc(c.hr_name||'') +
      ' <span style="font-size:10px;color:var(--text-3)">' + esc(c.hr_company||'') + '</span></div>' +
      '<div style="font-size:11px;color:var(--text-2)">' + esc(c.last_message_text||'') + '</div></div>';
  });
  list.innerHTML = h;
}

// ── Data loaders ──
async function getStatus() { try { var r = await fetch('/api/status'); _statusData = await r.json(); renderStatus(); } catch(e) {} }
async function getStats() { try { var r = await fetch('/api/stats'); _statsData = await r.json(); renderStats(); } catch(e) {} }
async function loadApplications() { try { var r = await fetch('/api/jobs?limit=500'); var d = await r.json(); _jobList = Array.isArray(d) ? d : (d.jobs||[]); renderJobs(); } catch(e) {} }
async function loadConversations() { try { var r = await fetch('/api/conversations'); _convList = await r.json(); renderConversations(); } catch(e) {} }

// ── BOSS 操作 ──
async function startSystem() {
  var btn = document.getElementById('sysStartBtn');
  if (btn) { btn.disabled = true; btn.textContent = '启动中...'; }
  try {
    var r = await fetch('/api/system/start', { method: 'POST' }); var d = await r.json();
    if (d.status === 'started' || d.status === 'already_started') { getStatus(); }
    else { alert('启动失败: ' + (d.message || d.status)); }
  } catch(e) { alert('启动失败: ' + e.message); }
  if (btn) { btn.disabled = false; btn.textContent = '启动浏览器'; }
}
async function stopSystem() { try { await fetch('/api/system/stop', { method: 'POST' }); getStatus(); } catch(e) {} }
async function doRelogin() { try { var r = await fetch('/api/system/relogin', { method: 'POST' }); alert('请在浏览器中扫码登录'); } catch(e) {} }
async function navigateBrowserToChat() { try { await fetch('/api/system/navigate-chat', { method: 'POST' }); } catch(e) {} }

async function toggleAutoReply() {
  try {
    var r = await fetch('/api/settings'); var d = await r.json();
    var cur = d.auto_reply_enabled === 'true';
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'auto_reply_enabled', value: cur ? 'false' : 'true' }) });
    getStatus();
  } catch(e) {}
}

async function doSearch() {
  var payload = buildSearchPayload();
  if (!payload) return;

  // 检查浏览器状态
  try {
    var sr = await fetch('/api/status'); var sd = await sr.json();
    if (!sd.browser_running) { alert('请先点击「启动浏览器」'); return; }
  } catch(e) {}

  var btn = document.getElementById('btnSearch');
  if (btn) { btn.disabled = true; btn.textContent = '搜索中...'; }
  try {
    var r = await fetch('/api/jobs/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      var ed = await r.json().catch(function() { return { detail: r.statusText }; });
      alert('搜索失败: ' + (ed.detail || ed.message || 'HTTP ' + r.status));
      return;
    }
    var d = await r.json();
    if (d.error) { alert('搜索失败: ' + d.error); return; }
    if (d.jobs_found !== undefined) {
      alert('找到 ' + d.jobs_found + ' 个岗位');
      // 切换 tab 时渲染
      setTimeout(function() { switchTab('applications'); loadApplications(); }, 300);
    } else {
      alert('搜索完成');
      setTimeout(function() { loadApplications(); }, 300);
    }
  } catch(e) { alert('搜索失败: ' + e.message); }
  if (btn) { btn.disabled = false; btn.textContent = '搜索'; }
}
function batchSearch() { doSearch(); }

// 搜索表单 → /api/jobs/search 请求体；「一键投递 / 翻5页」复用同一份筛选条件
function buildSearchPayload(extra) {
  var kw = document.getElementById('searchKeyword');
  if (!kw || !kw.value.trim()) { alert('请输入搜索关键词'); return null; }
  var cityEl = document.getElementById('searchCity');
  var payload = { keyword: kw.value.trim(), city: cityEl ? cityEl.value.trim() : '', limit: 30 };
  // 区/商圈、公司规模是多选组件，值分别是区 code 和规模 code
  var districts = getMultiSelectValues('searchDistrict');
  if (districts.length) payload.districts = districts;
  var scales = getMultiSelectValues('searchScale');
  if (scales.length) payload.company_size = scales;
  var welfare = document.getElementById('searchWelfare');
  if (welfare && welfare.value.trim()) payload.welfare = welfare.value.trim();
  // 薪资/经验/学历/类型/融资阶段：BOSS 招聘页的筛选编码，带上才真正参与搜索
  [['searchSalary', 'salary'], ['searchExperience', 'experience'], ['searchDegree', 'degree'],
   ['searchJobType', 'job_type'], ['searchStage', 'stage']].forEach(function (pair) {
    var el = document.getElementById(pair[0]);
    if (el && el.value) payload[pair[1]] = el.value;
  });
  if (extra) {
    Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
  }
  return payload;
}

// ── Settings ──
async function loadSettings() {
  if (typeof ModelSettings !== 'undefined') ModelSettings.load();
  if (typeof ServiceSettings !== 'undefined') ServiceSettings.load();
  try {
    var r = await fetch('/api/settings'); var d = await r.json();
    // 填充原有表单字段（设置页是硬编码的 input 表单，不是动态表格）
    var mapping = {
      setLocation: 'default_city', setWechat: 'wechat_id', setResume: 'resume_summary',
      setGreeting: 'greeting_template', setDailyLimit: 'daily_apply_limit',
      setMinDelay: 'min_reply_delay_sec', setMaxDelay: 'max_reply_delay_sec',
      setSearchKeywords: 'search_keywords', setAutoReply: 'auto_reply_enabled'
    };
    Object.keys(mapping).forEach(function(elId) {
      var el = document.getElementById(elId), key = mapping[elId];
      if (el && d[key] !== undefined) { el.value = d[key]; }
    });
  } catch(e) {}
}

async function saveSettings() {
  try {
    var fields = {
      setLocation: 'default_city', setWechat: 'wechat_id', setResume: 'resume_summary',
      setGreeting: 'greeting_template', setDailyLimit: 'daily_apply_limit',
      setMinDelay: 'min_reply_delay_sec', setMaxDelay: 'max_reply_delay_sec',
      setSearchKeywords: 'search_keywords', setAutoReply: 'auto_reply_enabled'
    };
    var ps = [];
    Object.keys(fields).forEach(function(elId) {
      var el = document.getElementById(elId);
      // 密钥留空 = 保持已存储的那把（后端不会用空串覆盖）
      if (el && el.value !== undefined) ps.push(saveSetting(fields[elId], el.value));
    });
    await Promise.all(ps);
    loadSettings();
    alert('设置已保存');
  } catch(e) { alert('保存失败: ' + e.message); }
}
async function saveSetting(key, val) {
  var body = {}; body[key] = val || '';
  try { await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch(e) {}
}

// ── Wechat / Transfer ──
async function loadWechatExchanges() {
  try {
    var r = await fetch('/api/wechat-exchanges'); var list = await r.json();
    var el = document.getElementById('wechatList'); if (!el) return;
    if (!list.length) { el.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-3)">暂无记录</div>'; return; }
    var h = '';
    list.forEach(function(w) {
      h += '<div class="card" style="margin-bottom:8px;padding:10px 14px;"><div><strong>' + esc(w.hr_name||'') + '</strong> | ' + esc(w.hr_company||'') +
        '</div><div style="font-size:12px;color:var(--accent)">' + esc(w.hr_wechat||'') + '</div><div style="font-size:11px;color:var(--text-3)">' + esc(w.job_title||'') + ' | ' + esc(w.city||'') + '</div></div>';
    });
    el.innerHTML = h;
  } catch(e) {}
}
async function loadTransferRequests() {
  try {
    var r = await fetch('/api/transfer-requests'); var list = await r.json();
    var el = document.getElementById('transferList'); if (!el) return;
    if (!list.length) { el.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-3)">暂无请求</div>'; return; }
    var h = '';
    list.forEach(function(t) {
      h += '<div class="card" style="margin-bottom:8px;padding:10px 14px;"><div><strong>' + esc(t.hr_name||'') + '</strong> | ' + esc(t.hr_company||'') +
        '</div><div style="font-size:12px;">' + esc(t.last_message_text||'') + '</div><div style="font-size:11px;color:var(--text-3)">' + esc(t.job_title||'') + ' | ' + (t.transfer_requested_at||'') + '</div></div>';
    });
    el.innerHTML = h;
  } catch(e) {}
}

// ── Utils ──
function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function toast(msg) { console.log('[BOSS]', msg); }
function loadReviewDashboard() {}
function loadKbStats() {}
function loadShortlists() {}

// ── 批量投递：搜索页「一键投递 / 翻5页」+ 投递记录「一键投递待投递」 ──
// 三者最终都落到真实接口：/api/jobs/search（可多页）→ 过滤 → /api/jobs/apply-batch。

function setBtnBusy(btn, text) {
  if (!btn) return;
  if (text) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.textContent = text;
  } else {
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
    btn.disabled = false;
  }
}

// 搜索页上的两个开关 + 跳过天数
function applyFilterOptions() {
  var dedupEl = document.getElementById('chkDedupCompany');
  var inactiveEl = document.getElementById('chkFilterInactiveHr');
  var daysEl = document.getElementById('inactiveDays');
  return {
    dedup: dedupEl ? dedupEl.checked : true,
    filterInactive: inactiveEl ? inactiveEl.checked : true,
    inactiveDays: parseInt(daysEl ? daysEl.value : '7', 10) || 7
  };
}

// 从岗位列表里挑出真正要投的 URL，并统计被跳过的原因
function pickApplyTargets(jobs, opt) {
  var skipped = { applied: 0, dup: 0, inactive: 0, bad: 0 };
  var seen = {};
  var urls = [];
  (jobs || []).forEach(function (j) {
    if (!j) return;
    var url = j.job_url || j.url || '';
    if (!url || j.status === 'missing_url') { skipped.bad += 1; return; }
    if (j.status && j.status !== 'pending') { skipped.applied += 1; return; }
    if (opt.dedup && j.company_already_applied) { skipped.applied += 1; return; }
    if (opt.dedup) {
      var key = String(j.company_id || j.company || '').trim().toLowerCase();
      if (key) {
        if (seen[key]) { skipped.dup += 1; return; }
        seen[key] = true;
      }
    }
    if (opt.filterInactive) {
      var days = Number(j.hr_active_days);
      if (isFinite(days) && days > opt.inactiveDays) { skipped.inactive += 1; return; }
    }
    urls.push(url);
  });
  return { urls: urls, skipped: skipped };
}

function skipSummary(skipped) {
  if (!skipped) return '';
  var parts = [];
  if (skipped.applied) parts.push('已投递/已沟通 ' + skipped.applied);
  if (skipped.dup) parts.push('同公司重复 ' + skipped.dup);
  if (skipped.inactive) parts.push('HR 不活跃 ' + skipped.inactive);
  if (skipped.bad) parts.push('缺链接 ' + skipped.bad);
  return parts.length ? '跳过：' + parts.join(' / ') : '';
}

function showBatchReport(hostId, title, detailHtml, tone) {
  var el = document.getElementById(hostId);
  if (!el) return;
  el.innerHTML = '<div class="batch-report' + (tone ? ' ' + tone : '') + '">' +
    '<strong>' + esc(title) + '</strong>' +
    (detailHtml ? '<div class="batch-report-detail">' + detailHtml + '</div>' : '') +
    '</div>';
}

async function ensureBrowserRunning() {
  try {
    var r = await fetch('/api/status');
    var d = await r.json();
    if (!d.browser_running) { alert('请先点击「启动浏览器」并扫码登录'); return false; }
    return true;
  } catch (e) {
    alert('无法连接服务: ' + e.message);
    return false;
  }
}

async function dailyBudget() {
  var today = 0, limit = 15;
  try {
    var s = await (await fetch('/api/stats')).json();
    today = Number(s.today_applications || 0);
  } catch (e) {}
  try {
    var st = await (await fetch('/api/settings')).json();
    var v = parseInt((st.settings || {}).daily_apply_limit, 10);
    if (v > 0) limit = v;
  } catch (e) {}
  var el = document.getElementById('statLimit');
  if (el) el.textContent = limit;
  return { today: today, limit: limit };
}

// 真正执行批量投递：确认 → POST /api/jobs/apply-batch → 汇总结果
async function executeBatch(urls, skipped, btn, hostId) {
  var budget = await dailyBudget();
  var remaining = Math.max(0, budget.limit - budget.today);
  var willApply = Math.min(urls.length, remaining);
  if (willApply <= 0) {
    showBatchReport(hostId, '今日投递额度已用完',
      '今日已投 ' + budget.today + '/' + budget.limit + ' 条，明天再试或到设置页调高每日上限。', 'warn');
    return null;
  }
  var lines = [
    '准备投递 ' + willApply + ' 个岗位' +
      (willApply < urls.length ? '（超出今日剩余额度的 ' + (urls.length - willApply) + ' 个会自动跳过）' : ''),
    '今日已投 ' + budget.today + '/' + budget.limit + ' 条'
  ];
  var skipText = skipSummary(skipped);
  if (skipText) lines.push(skipText);
  lines.push('投递间隔 30-90 秒，过程中请不要关闭页面。继续？');
  if (!confirm(lines.join('\n'))) return null;

  setBtnBusy(btn, '投递中（' + willApply + ' 条）…');
  showBatchReport(hostId, '正在投递…', '共 ' + willApply + ' 条，页面保持打开即可。', 'info');
  try {
    var r = await fetch('/api/jobs/apply-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_urls: urls })
    });
    if (!r.ok) {
      var ed = await r.json().catch(function () { return { detail: 'HTTP ' + r.status }; });
      throw new Error(ed.detail || ('HTTP ' + r.status));
    }
    var d = await r.json();
    var results = d.results || [];
    var ok = results.filter(function (x) { return x && x.success; }).length;
    var failed = results.length - ok;
    var limitSkipped = d.skipped_by_limit || 0;
    var reasons = {};
    results.forEach(function (x) {
      if (x && !x.success) {
        var msg = String(x.message || '未知原因').slice(0, 40);
        reasons[msg] = (reasons[msg] || 0) + 1;
      }
    });
    var detail = '提交 ' + (d.submitted || results.length) + ' · 成功 <b>' + ok + '</b> · 失败 ' + failed +
      (limitSkipped ? ' · 超出额度跳过 ' + limitSkipped : '');
    var reasonText = Object.keys(reasons).map(function (k) { return esc(k) + ' ×' + reasons[k]; }).join('；');
    if (reasonText) detail += '<div class="batch-report-sub">' + reasonText + '</div>';
    showBatchReport(hostId, failed ? '批量投递完成（有失败）' : '批量投递完成', detail, failed ? 'warn' : 'ok');
    return { success: ok, failed: failed };
  } catch (err) {
    showBatchReport(hostId, '批量投递失败', esc(err.message), 'warn');
    return null;
  } finally {
    setBtnBusy(btn, '');
    loadApplications();
    getStats();
    getStatus();
  }
}

// 搜索页「一键投递」(pages=1) /「翻5页」(pages=5)：搜索 → 过滤 → 批量投递
async function batchApplyAll(pages, btn) {
  pages = Math.max(1, Math.min(5, parseInt(pages, 10) || 1));
  var payload = buildSearchPayload({ pages: pages, limit: 200 });
  if (!payload) return;
  if (!(await ensureBrowserRunning())) return;

  setBtnBusy(btn, pages > 1 ? '搜索 ' + pages + ' 页…' : '搜索中…');
  showBatchReport('searchStatus', '正在搜索' + (pages > 1 ? ' ' + pages + ' 页' : ''),
    '关键词：' + esc(payload.keyword) + (payload.city ? ' · ' + esc(payload.city) : ' · 全国'), 'info');
  var d = null;
  try {
    var r = await fetch('/api/jobs/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      var ed = await r.json().catch(function () { return { detail: 'HTTP ' + r.status }; });
      throw new Error(ed.detail || ('HTTP ' + r.status));
    }
    d = await r.json();
  } catch (err) {
    showBatchReport('searchStatus', '搜索失败', esc(err.message), 'warn');
    setBtnBusy(btn, '');
    return;
  }
  setBtnBusy(btn, '');

  var jobs = d.jobs || [];
  if (!jobs.length) {
    showBatchReport('searchStatus', '没有搜到岗位', '换个关键词或放宽筛选条件再试。', 'warn');
    return;
  }
  var picked = pickApplyTargets(jobs, applyFilterOptions());
  if (!picked.urls.length) {
    showBatchReport('searchStatus', '没有可投递的岗位',
      '搜索到 ' + jobs.length + ' 个；' + esc(skipSummary(picked.skipped) || '全部被过滤掉了。'), 'warn');
    return;
  }
  await executeBatch(picked.urls, picked.skipped, btn, 'searchStatus');
}

// 投递记录页「一键投递待投递」：数据库里的 pending → 批量投递
async function batchApplyPending(btn) {
  if (!(await ensureBrowserRunning())) return;
  setBtnBusy(btn, '读取待投递…');
  var d = null;
  try {
    var r = await fetch('/api/jobs?status=pending&limit=200');
    if (!r.ok) throw new Error('读取待投递失败：HTTP ' + r.status);
    d = await r.json();
  } catch (err) {
    showBatchReport('applyProgress', '读取待投递失败', esc(err.message), 'warn');
    setBtnBusy(btn, '');
    return;
  }
  setBtnBusy(btn, '');

  var jobs = Array.isArray(d) ? d : (d.jobs || []);
  if (!jobs.length) {
    showBatchReport('applyProgress', '没有待投递岗位', '先去「岗位搜索」页搜索岗位。', 'warn');
    return;
  }
  var picked = pickApplyTargets(jobs, applyFilterOptions());
  if (!picked.urls.length) {
    showBatchReport('applyProgress', '没有可投递的岗位',
      '待投递 ' + jobs.length + ' 个；' + esc(skipSummary(picked.skipped) || '全部被过滤掉了。'), 'warn');
    return;
  }
  await executeBatch(picked.urls, picked.skipped, btn, 'applyProgress');
}

function doKbImport() {}
function switchKbMode() {}
function qaAsk() {}
// ── AI Agent ──
var _agentRunning = false;

async function submitAgentGoal() {
  if (_agentRunning) return;
  var goalEl = document.getElementById('agentGoal'), stepsEl = document.getElementById('agentMaxSteps');
  var goal = goalEl ? goalEl.value.trim() : '';
  if (!goal || goal.length < 5) { alert('请输入求职目标（至少5个字）'); return; }
  var maxSteps = parseInt(stepsEl ? stepsEl.value : '12') || 12;

  // 检查浏览器状态
  try {
    var sr = await fetch('/api/status'); var sd = await sr.json();
    if (!sd.browser_running) { alert('请先点击「启动浏览器」'); return; }
  } catch(e) {}

  _agentRunning = true;
  var btn = document.getElementById('agentSubmitBtn');
  var stopBtn = document.getElementById('agentStopBtn');
  var running = document.getElementById('agentRunning');
  var progress = document.getElementById('agentProgress');
  if (btn) { btn.disabled = true; btn.textContent = '执行中...'; }
  if (stopBtn) stopBtn.style.display = '';
  if (running) running.style.display = 'flex';
  if (progress) { progress.innerHTML = ''; progress.style.display = 'block'; }

  try {
    var r = await fetch('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: goal, max_steps: maxSteps, auto_execute: true })
    });
    if (!r.ok) { var ed = await r.json().catch(function(){return{detail:r.statusText}}); alert('Agent 启动失败: ' + (ed.detail||'')); resetAgentUI(); return; }
    var d = await r.json();
    showAgentResult(d);
  } catch(e) { alert('Agent 启动失败: ' + e.message); }
  resetAgentUI();
}

function stopAgent() {
  if (!_agentRunning) return;
  resetAgentUI();
}

function resetAgentUI() {
  _agentRunning = false;
  var btn = document.getElementById('agentSubmitBtn');
  var stopBtn = document.getElementById('agentStopBtn');
  if (btn) { btn.disabled = false; btn.textContent = '启动 Agent'; }
  if (stopBtn) stopBtn.style.display = 'none';
}

function showAgentResult(d) {
  var progress = document.getElementById('agentProgress');
  if (!progress) return;
  var h = '';
  if (d.message) h += '<div class="agent-msg">' + esc(d.message) + '</div>';
  if (d.plan) {
    h += '<div class="agent-plan"><strong>执行计划:</strong><ol>';
    (d.plan.steps||[]).forEach(function(s) { h += '<li>' + esc(s.description||s) + '</li>'; });
    h += '</ol></div>';
  }
  if (d.steps_executed !== undefined) h += '<div style="color:var(--green)">已完成 ' + d.steps_executed + ' 步</div>';
  progress.innerHTML = h || '<div>任务已提交</div>';
  progress.style.display = 'block';
}
function sendManualMessage() {}

// ── Init ──
document.addEventListener('DOMContentLoaded', function() {
  connectWS();
  setTimeout(function() { getStatus(); getStats(); }, 500);
});
