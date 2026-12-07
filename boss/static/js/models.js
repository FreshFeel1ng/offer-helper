/* ===== 模型设置（参照 dsh 的「模型」页） =====
   一家提供商一行：名称 + 密钥状态点 + 地址 + 模型数，点开才展开编辑卡片，一次只开一张。
   密钥只写不读（回传只有 key_configured / key_hint），留空 = 保持已存储的那把。
   卡片里改的是草稿，点「保存」才落库；「获取可用模型」直接问提供商要 /models 列表。

   后端：GET/PUT/DELETE /api/ai/providers[/{id}]、POST /api/ai/active、/api/ai/discover、/api/ai/test
   本文件挂在 window.ModelSettings，HTML 里用 onclick 直接调。 */
(function (global) {
  'use strict';

  var API_PROVIDERS = '/api/ai/providers';
  var API_ACTIVE = '/api/ai/active';
  var API_DISCOVER = '/api/ai/discover';
  var API_TEST = '/api/ai/test';
  var DRAFT = '__draft__';

  var state = {
    providers: [],
    catalog: [],
    active: { provider: '', model: '' },
    open: '',        // 当前展开的提供商 id
    drafts: {},      // id -> 编辑中的草稿
    draft: null,     // 新增提供商的草稿
    busy: ''
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function icon(name, cls) {
    return global.Icons ? global.Icons.svg(name, cls) : '';
  }

  function icons(root) {
    if (global.Icons) global.Icons.hydrate(root || document);
  }

  function cloneModels(models) {
    return (models || []).map(function (m) {
      var copy = { id: m.id || '' };
      if (m.name) copy.name = m.name;
      if (m.context_window) copy.context_window = m.context_window;
      if (m.max_tokens) copy.max_tokens = m.max_tokens;
      return copy;
    });
  }

  function providerOf(target) {
    return state.providers.filter(function (p) { return p.id === target; })[0] || null;
  }

  function draftOf(target) {
    if (target === DRAFT) return state.draft;
    return state.drafts[target] || null;
  }

  function shortUrl(url) {
    return String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }

  /* ── 草稿 ── */

  function draftFromProvider(provider) {
    var models = cloneModels(provider.models);
    return {
      name: provider.name,
      base_url: provider.base_url,
      api_key: '',
      builtin: !!provider.builtin,
      models: models,
      selectedModel: provider.active ? (state.active.model || (models[0] && models[0].id) || '')
        : ((models[0] && models[0].id) || ''),
      openCustom: false
    };
  }

  function newDraft() {
    return {
      mode: 'catalog',
      id: '',
      name: '',
      base_url: '',
      api_key: '',
      builtin: true,
      models: [],
      selectedModel: '',
      openCustom: true
    };
  }

  /* ── 加载 ── */

  function load() {
    var host = document.getElementById('modelRows');
    if (host && (!state.providers.length && !state.draft)) {
      host.innerHTML = '<div class="models-loading">正在读取提供商…</div>';
    }
    return fetch(API_PROVIDERS)
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); })
      .then(function (data) {
        state.providers = data.providers || [];
        state.catalog = data.catalog || [];
        state.active = data.active || { provider: '', model: '' };
        // 展开中的卡片若已被删除，收起
        if (state.open && !providerOf(state.open)) state.open = '';
        render();
      })
      .catch(function (err) {
        if (host) host.innerHTML = '<div class="models-error">读取提供商失败：' + esc(err.message) + '</div>';
      });
  }

  /* ── 渲染 ── */

  function render() {
    var host = document.getElementById('modelRows');
    if (!host) return;
    var html = state.providers.map(rowHtml).join('');
    if (state.draft) html += draftHtml();
    if (!state.providers.length && !state.draft) {
      html = '<div class="models-empty">还没有配置任何提供商。添加 DeepSeek（或任意 OpenAI 兼容服务）并填入 API 密钥，AI 分析、回复和 Agent 就能用了。</div>';
    }
    host.innerHTML = html;
    icons(host);
  }

  function rowHtml(provider) {
    var open = state.open === provider.id;
    var configured = provider.key_configured === 'true';
    var modelsText = provider.model_count
      ? provider.model_count + ' 个模型'
      : '未配置模型';
    var badge = provider.active
      ? '<span class="model-badge">使用中' + (state.active.model ? ' · ' + esc(state.active.model) : '') + '</span>'
      : '';
    return '' +
      '<div class="model-card' + (open ? ' open' : '') + '" data-id="' + esc(provider.id) + '">' +
        '<div class="model-row-head" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '"' +
          ' onclick="ModelSettings.toggle(\'' + provider.id + '\')"' +
          ' onkeydown="ModelSettings.headKey(event,\'' + provider.id + '\')">' +
          '<span class="model-dot ' + (configured ? 'ok' : 'missing') + '" title="' +
            (configured ? 'API 密钥已配置' : 'API 密钥缺失') + '"></span>' +
          '<span class="model-row-name">' + esc(provider.name) + '</span>' +
          badge +
          '<span class="model-row-route">' + esc(shortUrl(provider.base_url)) + '</span>' +
          '<span class="model-row-meta">' + esc(modelsText) + '</span>' +
          '<span class="model-row-chevron">' + icon('chevron-down') + '</span>' +
        '</div>' +
        (open ? editorHtml(provider) : '') +
      '</div>';
  }

  function editorHtml(provider) {
    var draft = state.drafts[provider.id];
    if (!draft) return '';
    var keySaved = provider.key_configured === 'true';
    var keyPlaceholder = keySaved
      ? '留空使用已保存的密钥（' + (provider.key_hint || '已配置') + '）'
      : '输入 API 密钥';
    return '' +
      '<div class="model-editor">' +
        '<div class="model-field">' +
          '<div class="model-field-head">' +
            '<label>API 密钥</label>' +
            keyStatusHtml(keySaved, provider.key_hint) +
          '</div>' +
          '<div class="model-key">' +
            '<input type="password" class="model-input" autocomplete="new-password" id="modelKey-' + esc(provider.id) + '"' +
              ' placeholder="' + esc(keyPlaceholder) + '" value="' + esc(draft.api_key) + '"' +
              ' oninput="ModelSettings.field(\'' + provider.id + '\',\'api_key\',this.value)">' +
            '<button type="button" class="model-key-toggle" title="显示 / 隐藏密钥"' +
              ' onclick="ModelSettings.toggleKey(\'' + provider.id + '\')">' + icon('eye') + '</button>' +
          '</div>' +
        '</div>' +
        fieldHtml('API 地址', '<input type="text" class="mono" list="modelBaseUrlHints" placeholder="https://api.deepseek.com"' +
          ' value="' + esc(draft.base_url) + '"' +
          ' oninput="ModelSettings.field(\'' + provider.id + '\',\'base_url\',this.value)">',
          '需兼容 OpenAI Chat Completions 协议：请求发往 <code>/chat/completions</code>，模型列表读取 <code>/models</code>。') +
        '<details class="model-custom"' + (draft.openCustom ? ' open' : '') + ' ontoggle="ModelSettings.customToggle(\'' + provider.id + '\',this.open)">' +
          '<summary>自定义设置</summary>' +
          '<div class="model-custom-body">' +
            fieldHtml('显示名称', '<input type="text" class="model-input" placeholder="显示在提供商行上的名字" value="' + esc(draft.name) + '"' +
              ' oninput="ModelSettings.field(\'' + provider.id + '\',\'name\',this.value)">') +
            fieldHtml('Provider ID', '<input type="text" class="mono" value="' + esc(provider.id) + '" readonly>' +
              '<span class="model-hint">设置项与凭据都以它为键，创建后不可修改。</span>') +
          '</div>' +
        '</details>' +
        catalogHtml(provider.id, draft) +
        '<div class="model-editor-foot">' +
          '<button type="button" class="model-text-danger" onclick="ModelSettings.remove(\'' + provider.id + '\')">删除</button>' +
          '<button type="button" class="btn btn-sm" onclick="ModelSettings.test(\'' + provider.id + '\')">测试连接</button>' +
          '<span class="model-status" id="modelStatus-' + esc(provider.id) + '"></span>' +
          '<span class="model-foot-spacer"></span>' +
          '<button type="button" class="btn btn-sm" onclick="ModelSettings.close()">取消</button>' +
          '<button type="button" class="btn btn-primary" id="modelSave-' + esc(provider.id) + '"' +
            ' onclick="ModelSettings.save(\'' + provider.id + '\')">' + (provider.active ? '保存' : '保存并使用') + '</button>' +
        '</div>' +
      '</div>';
  }

  function keyStatusHtml(configured, hint) {
    return '<span class="model-key-status ' + (configured ? 'ok' : 'warn') + '">' +
      (configured ? 'API 密钥已配置' + (hint ? '（' + esc(hint) + '）' : '') : 'API 密钥缺失') +
      '</span>';
  }

  function fieldHtml(label, body, hint) {
    return '<div class="model-field"><label>' + label + '</label>' + body +
      (hint ? '<span class="model-hint">' + hint + '</span>' : '') + '</div>';
  }

  /* 目录项的信息条：默认地址 + 密钥环境变量名（都来自 dsh 的 provider 目录） */
  function entryHint(entry) {
    var parts = [];
    if (entry.base_url) {
      parts.push('默认地址 ' + entry.base_url);
    } else {
      parts.push('该提供商没有固定地址，需要自己填（网关或自建服务）');
    }
    if (entry.env && entry.env.length) {
      parts.push('密钥环境变量 ' + entry.env.join(' / '));
    }
    return '<span class="model-hint">' + esc(parts.join('；')) + '</span>';
  }

  function catalogHtml(target, draft) {
    var rows = draft.models.map(function (model, index) {
      return modelRowHtml(target, model, index);
    }).join('');
    var options = draft.models.map(function (model) {
      var label = model.name || model.id || '(空)';
      var selected = draft.selectedModel === model.id ? ' selected' : '';
      return '<option value="' + esc(model.id) + '"' + selected + '>' + esc(label) + '</option>';
    }).join('');
    return '' +
      '<div class="model-catalog">' +
        '<div class="model-catalog-head">' +
          '<span>模型目录</span>' +
          '<button type="button" class="model-link" onclick="ModelSettings.fetchModels(\'' + target + '\')">' +
            icon('refresh-cw') + '获取可用模型</button>' +
        '</div>' +
        (draft.models.length
          ? '<div class="model-entries">' + rows + '</div>'
          : '<div class="model-empty">还没有模型。点「获取可用模型」问提供商要，或手动添加一个。</div>') +
        '<div class="model-catalog-foot">' +
          '<button type="button" class="model-add-model" onclick="ModelSettings.addModel(\'' + target + '\')">' +
            icon('plus') + '添加模型</button>' +
          (draft.models.length
            ? '<label class="model-current">当前模型' +
                '<select class="model-input" onchange="ModelSettings.selected(\'' + target + '\',this.value)">' + options + '</select>' +
              '</label>'
            : '') +
        '</div>' +
      '</div>';
  }

  function modelRowHtml(target, model, index) {
    return '' +
      '<div class="model-entry">' +
        '<div class="model-entry-row">' +
          '<input type="text" class="mono" placeholder="模型 ID" value="' + esc(model.id) + '"' +
            ' oninput="ModelSettings.model(\'' + target + '\',' + index + ',\'id\',this.value)">' +
          '<input type="text" class="model-input" placeholder="显示名称（可选）" value="' + esc(model.name || '') + '"' +
            ' oninput="ModelSettings.model(\'' + target + '\',' + index + ',\'name\',this.value)">' +
          '<button type="button" class="model-icon-btn" title="删除模型"' +
            ' onclick="ModelSettings.removeModel(\'' + target + '\',' + index + ')">' + icon('trash-2') + '</button>' +
        '</div>' +
        '<details class="model-entry-more">' +
          '<summary>模型选项</summary>' +
          '<div class="model-entry-grid">' +
            '<label>上下文窗口<input type="text" class="model-input" placeholder="使用提供商默认值" value="' + esc(model.context_window || '') + '"' +
              ' oninput="ModelSettings.model(\'' + target + '\',' + index + ',\'context_window\',this.value)"></label>' +
            '<label>最大输出 token 数<input type="text" class="model-input" placeholder="使用提供商默认值" value="' + esc(model.max_tokens || '') + '"' +
              ' oninput="ModelSettings.model(\'' + target + '\',' + index + ',\'max_tokens\',this.value)"></label>' +
          '</div>' +
          '<span class="model-hint">可填 131072、256K 或 1M，留空由提供商决定。</span>' +
        '</details>' +
      '</div>';
  }

  /* ── 新增提供商卡片 ── */

  function draftHtml() {
    var draft = state.draft;
    var taken = state.providers.map(function (p) { return p.id; });
    var available = state.catalog.filter(function (entry) { return taken.indexOf(entry.id) < 0; });
    // dsh 的目录选择框只列 route id（moonshotai / zai 这样），不给产品名或别名，这里照抄
    var catalogOptions = available.map(function (entry) {
      return '<option value="' + esc(entry.id) + '"' + (draft.id === entry.id ? ' selected' : '') + '>' +
        esc(entry.id) + '</option>';
    }).join('');
    var picked = state.catalog.filter(function (entry) { return entry.id === draft.id; })[0];
    var modeHint = draft.mode === 'catalog'
      ? (available.length
        ? '从 dsh 的提供商目录挑一家（选项就是它的 route id），默认地址和密钥环境变量一并带出。'
        : '目录中的提供商都已添加，改用「自定义模型 API」。')
      : '中转站、自部署服务或任何 OpenAI 兼容地址：填地址和一个以上模型即可，协议按 OpenAI Chat Completions 处理。';

    var idField = draft.mode === 'catalog'
      ? fieldHtml('提供商', '<select class="model-input" onchange="ModelSettings.pickCatalog(this.value)">' +
          '<option value="">' + (available.length ? '选择内置提供商' : '目录已空') + '</option>' + catalogOptions + '</select>' +
          (picked ? entryHint(picked) : ''),
          picked ? '' : '共 ' + available.length + ' 个可选；地址来自 dsh 的提供商目录。')
      : fieldHtml('Provider ID', '<input type="text" class="model-input mono" placeholder="relay" value="' + esc(draft.id) + '"' +
          ' oninput="ModelSettings.draftField(\'id\',this.value)">',
          '以小写字母开头，之后可用小写字母、数字和短横线。');

    return '' +
      '<div class="model-card draft" id="modelDraft">' +
        '<div class="model-row-head static">' +
          '<span class="model-row-name">添加模型提供商</span>' +
          '<span class="model-row-meta">' + esc(draft.name || '未命名') + '</span>' +
        '</div>' +
        '<div class="model-editor">' +
          '<div class="model-modes">' +
            '<div class="model-mode-switch">' +
              '<button type="button" class="model-mode' + (draft.mode === 'catalog' ? ' active' : '') + '"' +
                ' onclick="ModelSettings.setAddMode(\'catalog\')">第三方模型提供商</button>' +
              '<button type="button" class="model-mode' + (draft.mode === 'custom' ? ' active' : '') + '"' +
                ' onclick="ModelSettings.setAddMode(\'custom\')">自定义模型 API</button>' +
            '</div>' +
            '<span class="model-hint">' + esc(modeHint) + '</span>' +
          '</div>' +
          idField +
          (draft.mode === 'custom'
            ? fieldHtml('显示名称', '<input type="text" class="model-input" placeholder="例如：公司中转站" value="' + esc(draft.name) + '"' +
                ' oninput="ModelSettings.draftField(\'name\',this.value)">')
            : '') +
          '<div class="model-field">' +
            '<div class="model-field-head"><label>API 密钥</label>' +
              '<span class="model-key-status">' + (draft.api_key ? '待保存' : '可留空（无鉴权的本地服务）') + '</span>' +
            '</div>' +
            '<div class="model-key">' +
              '<input type="password" class="model-input" autocomplete="new-password" id="modelKeyDraft" placeholder="输入 API 密钥"' +
                ' value="' + esc(draft.api_key) + '" oninput="ModelSettings.draftField(\'api_key\',this.value)">' +
              '<button type="button" class="model-key-toggle" title="显示 / 隐藏密钥"' +
                ' onclick="ModelSettings.toggleKey(\'' + DRAFT + '\')">' + icon('eye') + '</button>' +
            '</div>' +
          '</div>' +
          fieldHtml('API 地址', '<input type="text" class="mono" list="modelBaseUrlHints" placeholder="https://gateway.example/v1"' +
            ' value="' + esc(draft.base_url) + '" oninput="ModelSettings.draftField(\'base_url\',this.value)">') +
          catalogHtml(DRAFT, draft) +
          '<div class="model-editor-foot">' +
            '<button type="button" class="btn btn-sm" onclick="ModelSettings.test(\'' + DRAFT + '\')">测试连接</button>' +
            '<span class="model-status" id="modelStatus-' + DRAFT + '"></span>' +
            '<span class="model-foot-spacer"></span>' +
            '<button type="button" class="btn btn-sm" onclick="ModelSettings.closeAdd()">取消</button>' +
            '<button type="button" class="btn btn-primary" id="modelSave-' + DRAFT + '"' +
              ' onclick="ModelSettings.save(\'' + DRAFT + '\')">添加提供商</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ── 交互 ── */

  function toggle(target) {
    if (state.open === target) {
      state.open = '';
      render();
      return;
    }
    var provider = providerOf(target);
    if (!provider) return;
    state.open = target;
    state.drafts[target] = draftFromProvider(provider);
    render();
  }

  function headKey(event, target) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggle(target);
  }

  function close() {
    state.open = '';
    render();
  }

  function openAdd() {
    if (state.draft) return;
    state.open = '';
    state.draft = newDraft();
    render();
    var card = document.getElementById('modelDraft');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
  }

  function closeAdd() {
    state.draft = null;
    render();
  }

  function setAddMode(mode) {
    if (!state.draft || state.draft.mode === mode) return;
    state.draft.mode = mode;
    render();
  }

  function pickCatalog(id) {
    if (!state.draft) return;
    var entry = state.catalog.filter(function (item) { return item.id === id; })[0];
    if (!entry) {
      state.draft.id = '';
      state.draft.name = '';
      state.draft.base_url = '';
      state.draft.builtin = true;
      state.draft.models = [];
      state.draft.selectedModel = '';
      render();
      return;
    }
    var draft = state.draft;
    draft.id = entry.id;
    draft.name = entry.id;  // 目录里没有产品名，行标题就用 route id，和 dsh 一致
    draft.base_url = entry.base_url || '';
    draft.builtin = true;
    draft.models = cloneModels(entry.models);
    draft.selectedModel = (draft.models[0] && draft.models[0].id) || '';
    render();
  }

  function field(target, key, value) {
    var draft = draftOf(target);
    if (!draft) return;
    draft[key] = value;
  }

  function draftField(key, value) {
    if (!state.draft) return;
    // 输入过程中不重绘：草稿始终是最新的，重绘会丢焦点
    state.draft[key] = value;
  }

  function model(target, index, key, value) {
    var draft = draftOf(target);
    if (!draft || !draft.models[index]) return;
    draft.models[index][key] = value;
  }

  function selected(target, value) {
    var draft = draftOf(target);
    if (!draft) return;
    draft.selectedModel = value;
    status(target, '保存后切换到 ' + value, 'info');
  }

  function customToggle(target, open) {
    var draft = draftOf(target);
    if (draft) draft.openCustom = !!open;
  }

  function addModel(target) {
    var draft = draftOf(target);
    if (!draft) return;
    draft.models.push({ id: '', name: '' });
    render();
  }

  function removeModel(target, index) {
    var draft = draftOf(target);
    if (!draft) return;
    var removed = draft.models.splice(index, 1)[0];
    if (removed && draft.selectedModel === removed.id) {
      draft.selectedModel = (draft.models[0] && draft.models[0].id) || '';
    }
    render();
  }

  function toggleKey(target) {
    var inputId = target === DRAFT ? 'modelKeyDraft' : 'modelKey-' + target;
    var input = document.getElementById(inputId);
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    var button = input.parentNode.querySelector('.model-key-toggle');
    if (button && global.Icons) global.Icons.set(button, input.type === 'password' ? 'eye' : 'eye-off');
    input.focus();
  }

  function status(target, message, tone) {
    var el = document.getElementById('modelStatus-' + target);
    if (!el) return;
    el.textContent = message || '';
    el.className = 'model-status' + (tone ? ' ' + tone : '');
  }

  function buttonBusy(target, busy, label) {
    var button = document.getElementById('modelSave-' + target);
    if (!button) return;
    if (busy) {
      button.dataset.label = button.textContent;
      button.textContent = label || '保存中…';
      button.disabled = true;
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.disabled = false;
    }
  }

  /* ── 校验与保存 ── */

  function validate(draft, isNew) {
    var base = String(draft.base_url || '').trim();
    if (!base) return '请填写 API 地址，例如 https://api.deepseek.com';
    if (!/^https?:\/\/[^\s\/]+/i.test(base)) return '请输入有效的 HTTP 或 HTTPS 地址';
    if (isNew) {
      var id = String(draft.id || '').trim().toLowerCase();
      if (!id) return '请填写 Provider ID';
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) return 'Provider ID 需以小写字母开头，之后可用小写字母、数字和短横线';
      if (providerOf(id)) return '已有提供商使用了这个 ID';
    }
    var seen = {};
    var models = [];
    for (var i = 0; i < draft.models.length; i += 1) {
      var item = draft.models[i];
      var modelId = String(item.id || '').trim();
      if (!modelId) return '模型 ID 不能为空';
      if (seen[modelId]) return '模型 ID 不能重复：' + modelId;
      seen[modelId] = true;
      var entry = { id: modelId };
      if (item.name && String(item.name).trim()) entry.name = String(item.name).trim();
      if (item.context_window !== undefined && item.context_window !== '') entry.context_window = item.context_window;
      if (item.max_tokens !== undefined && item.max_tokens !== '') entry.max_tokens = item.max_tokens;
      models.push(entry);
    }
    if (!models.length && !draft.builtin) return '自定义模型 API 至少需要一个模型';
    return { models: models };
  }

  function save(target) {
    var draft = draftOf(target);
    if (!draft) return;
    var isNew = target === DRAFT;
    var checked = validate(draft, isNew);
    if (typeof checked === 'string') {
      status(target, checked, 'warn');
      return;
    }
    var providerId = isNew ? String(draft.id).trim().toLowerCase() : target;
    var body = {
      name: String(draft.name || '').trim(),
      base_url: String(draft.base_url || '').trim(),
      builtin: !!draft.builtin,
      models: checked.models
    };
    if (draft.api_key) body.api_key = draft.api_key;

    buttonBusy(target, true, isNew ? '添加中…' : '保存中…');
    status(target, '', 'info');
    fetch(API_PROVIDERS + '/' + encodeURIComponent(providerId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          throw new Error(data.detail || ('HTTP ' + resp.status));
        });
      }
      return resp.json();
    }).then(function (view) {
      // 保存成功后应用当前模型：新加的提供商「保存并使用」，已激活的跟着选中项走。
      // 目录里的提供商允许先不填模型（点「获取可用模型」再补），这时只保存、不切换。
      var applyModel = draft.selectedModel ||
        (checked.models[0] && checked.models[0].id) || '';
      var canActivate = Boolean(applyModel);
      var needsActivate = canActivate &&
        (providerId !== state.active.provider || applyModel !== state.active.model);
      if (!needsActivate) return view;
      return fetch(API_ACTIVE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId, model: applyModel })
      }).then(function (resp) { return resp.ok ? resp.json() : view; });
    }).then(function (view) {
      state.providers = view.providers || state.providers;
      state.catalog = view.catalog || state.catalog;
      state.active = view.active || state.active;
      state.open = '';
      state.drafts = {};
      state.draft = null;
      render();
      var saved = providerOf(providerId);
      var name = saved ? saved.name : providerId;
      var message = saved && !saved.model_count
        ? '已保存 ' + name + '，点「获取可用模型」补上模型后即可使用。'
        : '已保存 ' + name + '。';
      var section = document.getElementById('modelRows');
      if (section) {
        var notice = document.createElement('div');
        notice.className = 'models-saved';
        notice.textContent = message;
        section.insertBefore(notice, section.firstChild);
        setTimeout(function () { if (notice.parentNode) notice.parentNode.removeChild(notice); }, 4000);
      }
    }).catch(function (err) {
      buttonBusy(target, false);
      status(target, err.message || '保存失败', 'warn');
    });
  }

  function remove(target) {
    var provider = providerOf(target);
    if (!provider) return;
    var question = '删除 ' + provider.name + '？\n\n它的配置和已存储的 API 密钥会一起移除。';
    if (!global.confirm(question)) return;
    fetch(API_PROVIDERS + '/' + encodeURIComponent(target), { method: 'DELETE' })
      .then(function (resp) {
        if (!resp.ok) {
          return resp.json().catch(function () { return {}; }).then(function (data) {
            throw new Error(data.detail || ('HTTP ' + resp.status));
          });
        }
        return resp.json();
      })
      .then(function (view) {
        state.providers = view.providers || [];
        state.catalog = view.catalog || state.catalog;
        state.active = view.active || state.active;
        state.open = '';
        delete state.drafts[target];
        render();
      })
      .catch(function (err) { status(target, err.message || '删除失败', 'warn'); });
  }

  function test(target) {
    var draft = draftOf(target);
    if (!draft) return;
    var body = {
      provider: target === DRAFT ? '' : target,
      base_url: String(draft.base_url || '').trim(),
      api_key: draft.api_key || ''
    };
    status(target, '正在测试连接…', 'info');
    fetch(API_TEST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (resp) { return resp.json(); })
      .then(function (data) {
        status(target, data.message || (data.ok ? '连接正常' : '连接失败'), data.ok ? 'ok' : 'warn');
      })
      .catch(function (err) { status(target, '测试失败：' + err.message, 'warn'); });
  }

  /* ── 获取可用模型 ── */

  function fetchModels(target) {
    var draft = draftOf(target);
    if (!draft) return;
    var baseUrl = String(draft.base_url || '').trim();
    if (!baseUrl) {
      status(target, '请先填写 API 地址，再获取模型', 'warn');
      return;
    }
    var overlay = document.createElement('div');
    overlay.className = 'analyze-modal-overlay model-fetch-overlay';
    overlay.innerHTML = '' +
      '<div class="modal-box model-fetch-box">' +
        '<div class="model-fetch-head">' +
          '<h3>选择要添加的模型</h3>' +
          '<button type="button" class="btn btn-ghost btn-sm" title="关闭">' + icon('circle-x') + '</button>' +
        '</div>' +
        '<p class="model-hint">以下是 ' + esc(shortUrl(baseUrl)) + ' 公布的模型，勾选要加进目录的项。</p>' +
        '<div class="model-fetch-toolbar">' +
          '<input type="text" class="model-fetch-search" placeholder="搜索模型">' +
          '<button type="button" class="btn btn-sm model-fetch-all">全选</button>' +
        '</div>' +
        '<div class="model-fetch-list"><div class="model-fetch-empty">正在询问提供商…</div></div>' +
        '<div class="model-fetch-foot">' +
          '<span class="model-status"></span>' +
          '<span class="model-foot-spacer"></span>' +
          '<button type="button" class="btn btn-sm model-fetch-cancel">取消</button>' +
          '<button type="button" class="btn btn-primary model-fetch-add" disabled>添加所选</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    icons(overlay);

    var listEl = overlay.querySelector('.model-fetch-list');
    var searchEl = overlay.querySelector('.model-fetch-search');
    var addBtn = overlay.querySelector('.model-fetch-add');
    var allBtn = overlay.querySelector('.model-fetch-all');
    var statusEl = overlay.querySelector('.model-status');
    var candidates = [];
    var picked = {};

    function closeDialog() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }

    function existingIds() {
      return draft.models.map(function (m) { return String(m.id || '').trim(); });
    }

    function syncAddButton() {
      var count = Object.keys(picked).filter(function (id) { return picked[id]; }).length;
      addBtn.textContent = count ? '添加所选（' + count + '）' : '添加所选';
      addBtn.disabled = count === 0;
    }

    function renderCandidates() {
      var query = String(searchEl.value || '').trim().toLowerCase();
      var owned = existingIds();
      var rows = candidates.filter(function (item) {
        if (!query) return true;
        return (item.id + ' ' + (item.name || '')).toLowerCase().indexOf(query) >= 0;
      });
      if (!rows.length) {
        listEl.innerHTML = '<div class="model-fetch-empty">' + (candidates.length ? '没有匹配的模型。' : '该提供商没有列出任何模型，请手动添加。') + '</div>';
        return;
      }
      listEl.innerHTML = rows.map(function (item) {
        var ownedModel = owned.indexOf(item.id) >= 0;
        var checked = picked[item.id] || ownedModel;
        return '<label class="model-fetch-item' + (ownedModel ? ' owned' : '') + '">' +
          '<input type="checkbox" value="' + esc(item.id) + '"' + (checked ? ' checked' : '') + (ownedModel ? ' disabled' : '') + '>' +
          '<span class="model-fetch-id">' + esc(item.id) + '</span>' +
          '<span class="model-fetch-name">' + esc(item.name || '') + '</span>' +
          (ownedModel ? '<span class="model-fetch-owned">已在目录</span>' : '') +
        '</label>';
      }).join('');
      listEl.querySelectorAll('input[type="checkbox"]').forEach(function (box) {
        box.addEventListener('change', function () {
          picked[box.value] = box.checked;
          syncAddButton();
        });
      });
    }

    overlay.querySelector('.model-fetch-head .btn').addEventListener('click', closeDialog);
    overlay.querySelector('.model-fetch-cancel').addEventListener('click', closeDialog);
    overlay.addEventListener('click', function (event) { if (event.target === overlay) closeDialog(); });
    searchEl.addEventListener('input', renderCandidates);
    allBtn.addEventListener('click', function () {
      var query = String(searchEl.value || '').trim().toLowerCase();
      var owned = existingIds();
      var visible = candidates.filter(function (item) {
        if (owned.indexOf(item.id) >= 0) return false;
        if (!query) return true;
        return (item.id + ' ' + (item.name || '')).toLowerCase().indexOf(query) >= 0;
      });
      var allPicked = visible.length > 0 && visible.every(function (item) { return picked[item.id]; });
      visible.forEach(function (item) { picked[item.id] = !allPicked; });
      allBtn.textContent = allPicked ? '全选' : '取消全选';
      renderCandidates();
      syncAddButton();
    });
    addBtn.addEventListener('click', function () {
      var owned = existingIds();
      var added = 0;
      candidates.forEach(function (item) {
        if (!picked[item.id] || owned.indexOf(item.id) >= 0) return;
        var entry = { id: item.id };
        if (item.name) entry.name = item.name;
        if (item.context_window) entry.context_window = item.context_window;
        if (item.max_tokens) entry.max_tokens = item.max_tokens;
        draft.models.push(entry);
        added += 1;
      });
      if (!draft.selectedModel && draft.models.length) draft.selectedModel = draft.models[0].id;
      closeDialog();
      render();
      status(target, added ? '已加入 ' + added + ' 个模型，记得保存' : '没有新增模型', added ? 'ok' : 'info');
    });

    fetch(API_DISCOVER, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: target === DRAFT ? '' : target,
        base_url: baseUrl,
        api_key: draft.api_key || ''
      })
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          throw new Error(data.detail || ('HTTP ' + resp.status));
        });
      }
      return resp.json();
    }).then(function (data) {
      candidates = data.models || [];
      statusEl.textContent = candidates.length ? '' : '该提供商没有列出任何模型，请手动添加。';
      allBtn.disabled = !candidates.length;
      renderCandidates();
      syncAddButton();
    }).catch(function (err) {
      listEl.innerHTML = '<div class="model-fetch-empty">' + esc(err.message || '获取失败') + '</div>';
      statusEl.textContent = '';
    });
  }

  global.ModelSettings = {
    load: load,
    toggle: toggle,
    headKey: headKey,
    close: close,
    openAdd: openAdd,
    closeAdd: closeAdd,
    setAddMode: setAddMode,
    pickCatalog: pickCatalog,
    field: field,
    draftField: draftField,
    model: model,
    selected: selected,
    customToggle: customToggle,
    addModel: addModel,
    removeModel: removeModel,
    toggleKey: toggleKey,
    save: save,
    remove: remove,
    test: test,
    fetchModels: fetchModels
  };
})(window);
