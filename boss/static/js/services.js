/* ===== 向量化 / 文档解析设置 =====
   和「模型」页同一套交互：一家提供商一行，点开才展开编辑卡片，一次只开一张。
   两类服务各自存一份提供商表，互不影响：
     embedding  任意 OpenAI 兼容 /embeddings 服务，要模型目录（能「获取可用模型」）
     parser     本地 / MinerU / LlamaParse / Unstructured / 自定义，没有模型，只有解析模式
   密钥只写不读（回传只有 key_configured / key_hint），留空 = 保持已存储的那把。

   后端：GET/PUT/DELETE /api/ai/{embedding|parser}/providers[/{id}]、
         POST /api/ai/{kind}/active、/api/ai/embedding/discover、/api/ai/{kind}/test
   本文件挂在 window.ServiceSettings，HTML 里用 onclick 直接调。 */
(function (global) {
  'use strict';

  var DRAFT = '__draft__';

  var KINDS = {
    embedding: {
      host: 'embeddingRows',
      base: '/api/ai/embedding',
      hasModels: true,
      addTitle: '添加向量化提供商',
      catalogMode: '内置提供商',
      customMode: '自定义 Embedding API',
      catalogHint: '从内置目录挑一家（默认地址、密钥环境变量一并带出），也可以用「自定义」填任意 OpenAI 兼容地址。',
      customHint: '中转站、自建服务或任何 OpenAI 兼容 /embeddings 地址：填地址和至少一个模型即可。',
      empty: '还没有配置向量化提供商。添加一家并填入 API 密钥后，历史 JD 相似度和简历语义检索就会启用；不配则跳过向量检索，主流程照常。',
      keyIdPrefix: 'embedKey-',
      keyDraftId: 'embedKeyDraft'
    },
    parser: {
      host: 'parserRows',
      base: '/api/ai/parser',
      hasModels: false,
      addTitle: '添加解析服务',
      catalogMode: '内置服务',
      customMode: '自定义 HTTP 解析',
      catalogHint: '从内置目录挑一家；本地解析不需要地址和密钥，云端解析失败会自动回退本地。',
      customHint: '任何「POST 一个文件进来、返回文本」的地址都行：表单字段 file，返回纯文本 / Markdown / JSON 里的 text。',
      empty: '还没有配置解析服务。上传简历默认走本地解析（不需要密钥）；想用 MinerU 这类云端解析，就在下面加一家。',
      keyIdPrefix: 'parseKey-',
      keyDraftId: 'parseKeyDraft'
    }
  };

  var state = {};

  function ensure(kind) {
    if (!state[kind]) {
      state[kind] = {
        providers: [],
        catalog: [],
        active: { provider: '', model: '' },
        open: '',
        drafts: {},
        draft: null
      };
    }
    return state[kind];
  }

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

  function shortUrl(url) {
    return String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }

  function readJson(resp) {
    return resp.json().catch(function () { return {}; }).then(function (data) {
      if (!resp.ok) throw new Error(data.detail || ('HTTP ' + resp.status));
      return data;
    });
  }

  function cloneModels(models) {
    return (models || []).map(function (m) {
      var copy = { id: m.id || '' };
      if (m.name) copy.name = m.name;
      return copy;
    });
  }

  function providerOf(kind, target) {
    return ensure(kind).providers.filter(function (p) { return p.id === target; })[0] || null;
  }

  function draftOf(kind, target) {
    var s = ensure(kind);
    if (target === DRAFT) return s.draft;
    return s.drafts[target] || null;
  }

  function catalogEntry(kind, id) {
    return ensure(kind).catalog.filter(function (item) { return item.id === id; })[0] || null;
  }

  function isLocal(providerId) {
    return String(providerId || '') === 'local';
  }

  /* ── 加载 ── */

  function load(kind) {
    var spec = KINDS[kind];
    var s = ensure(kind);
    var host = document.getElementById(spec.host);
    if (host && !s.providers.length && !s.draft) {
      host.innerHTML = '<div class="models-loading">正在读取…</div>';
    }
    return fetch(spec.base + '/providers')
      .then(readJson)
      .then(function (data) {
        s.providers = data.providers || [];
        s.catalog = data.catalog || [];
        s.active = data.active || { provider: '', model: '' };
        if (s.open && !providerOf(kind, s.open)) s.open = '';
        render(kind);
      })
      .catch(function (err) {
        if (host) host.innerHTML = '<div class="models-error">读取失败：' + esc(err.message) + '</div>';
      });
  }

  function loadAll() {
    return Promise.all([load('embedding'), load('parser')]);
  }

  /* ── 渲染 ── */

  function render(kind) {
    var spec = KINDS[kind];
    var s = ensure(kind);
    var host = document.getElementById(spec.host);
    if (!host) return;
    var html = s.providers.map(function (provider) { return rowHtml(kind, provider); }).join('');
    if (s.draft) html += draftHtml(kind);
    if (!s.providers.length && !s.draft) {
      html = '<div class="models-empty">' + esc(spec.empty) + '</div>';
    }
    host.innerHTML = html;
    icons(host);
  }

  function rowHtml(kind, provider) {
    var s = ensure(kind);
    var open = s.open === provider.id;
    var keyReady = provider.key_configured === 'true' || isLocal(provider.id);
    var badge = provider.active
      ? '<span class="model-badge">使用中' + (s.active.model ? ' · ' + esc(s.active.model) : '') + '</span>'
      : '';
    return '' +
      '<div class="model-card' + (open ? ' open' : '') + '" data-id="' + esc(provider.id) + '">' +
        '<div class="model-row-head" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '"' +
          ' onclick="ServiceSettings.toggle(\'' + kind + '\',\'' + provider.id + '\')"' +
          ' onkeydown="ServiceSettings.headKey(event,\'' + kind + '\',\'' + provider.id + '\')">' +
          '<span class="model-dot ' + (keyReady ? 'ok' : 'missing') + '" title="' +
            (isLocal(provider.id) ? '本地服务，不需要密钥' : (keyReady ? 'API 密钥已配置' : 'API 密钥缺失')) + '"></span>' +
          '<span class="model-row-name">' + esc(provider.name) + '</span>' +
          badge +
          '<span class="model-row-route">' + esc(isLocal(provider.id) ? '本机' : shortUrl(provider.base_url)) + '</span>' +
          '<span class="model-row-meta">' + esc(rowMeta(kind, provider)) + '</span>' +
          '<span class="model-row-chevron">' + icon('chevron-down') + '</span>' +
        '</div>' +
        (open ? editorHtml(kind, provider) : '') +
      '</div>';
  }

  function rowMeta(kind, provider) {
    if (KINDS[kind].hasModels) {
      return provider.model_count ? provider.model_count + ' 个模型' : '未配置模型';
    }
    if (isLocal(provider.id)) return '无需密钥';
    var parts = [];
    if (provider.mode) parts.push('模式 ' + provider.mode);
    parts.push(provider.builtin ? '云端解析' : '自定义接口');
    return parts.join(' · ');
  }

  function editorHtml(kind, provider) {
    var spec = KINDS[kind];
    var draft = ensure(kind).drafts[provider.id];
    if (!draft) return '';
    var local = isLocal(provider.id);
    var keySaved = provider.key_configured === 'true';
    var keyPlaceholder = keySaved
      ? '留空使用已保存的密钥（' + (provider.key_hint || '已配置') + '）'
      : '输入 API 密钥';
    var entry = catalogEntry(kind, provider.id);

    return '' +
      '<div class="model-editor">' +
        (local
          ? '<span class="model-hint">本地解析在本机完成，不需要地址和密钥；云端解析失败时也会回退到它。</span>'
          : keyFieldHtml(kind, provider.id, 'modelKey-' + kind + '-' + provider.id, draft, keySaved, keyPlaceholder)) +
        (local ? '' : baseFieldHtml(kind, provider.id, draft)) +
        (local || spec.hasModels ? '' : modeFieldHtml(kind, provider.id, draft, provider.id)) +
        '<details class="model-custom"' + (draft.openCustom ? ' open' : '') +
          ' ontoggle="ServiceSettings.customToggle(\'' + kind + '\',\'' + provider.id + '\',this.open)">' +
          '<summary>自定义设置</summary>' +
          '<div class="model-custom-body">' +
            fieldHtml('显示名称', '<input type="text" class="model-input" placeholder="显示在提供商行上的名字" value="' + esc(draft.name) + '"' +
              ' oninput="ServiceSettings.field(\'' + kind + '\',\'' + provider.id + '\',\'name\',this.value)">') +
            fieldHtml('Provider ID', '<input type="text" class="mono" value="' + esc(provider.id) + '" readonly>' +
              '<span class="model-hint">设置项与凭据都以它为键，创建后不可修改。</span>') +
          '</div>' +
        '</details>' +
        (spec.hasModels ? modelsHtml(kind, provider.id, draft) : '') +
        (entry && entry.summary ? '<span class="model-hint">' + esc(entry.summary) + '</span>' : '') +
        '<div class="model-editor-foot">' +
          '<button type="button" class="model-text-danger" onclick="ServiceSettings.remove(\'' + kind + '\',\'' + provider.id + '\')">删除</button>' +
          '<button type="button" class="btn btn-sm" onclick="ServiceSettings.test(\'' + kind + '\',\'' + provider.id + '\')">测试连接</button>' +
          '<span class="model-status" id="' + statusId(kind, provider.id) + '"></span>' +
          '<span class="model-foot-spacer"></span>' +
          '<button type="button" class="btn btn-sm" onclick="ServiceSettings.close(\'' + kind + '\')">取消</button>' +
          '<button type="button" class="btn btn-primary" id="' + saveId(kind, provider.id) + '"' +
            ' onclick="ServiceSettings.save(\'' + kind + '\',\'' + provider.id + '\')">' +
            (provider.active ? '保存' : '保存并使用') + '</button>' +
        '</div>' +
      '</div>';
  }

  /* ── 字段片段 ── */

  function fieldHtml(label, body, hint) {
    return '<div class="model-field"><label>' + label + '</label>' + body +
      (hint ? '<span class="model-hint">' + hint + '</span>' : '') + '</div>';
  }

  function keyFieldHtml(kind, target, inputId, draft, keySaved, placeholder) {
    return '' +
      '<div class="model-field">' +
        '<div class="model-field-head">' +
          '<label>API 密钥</label>' +
          '<span class="model-key-status ' + (keySaved ? 'ok' : 'warn') + '">' +
            (keySaved ? 'API 密钥已配置' : 'API 密钥缺失') + '</span>' +
        '</div>' +
        '<div class="model-key">' +
          '<input type="password" class="model-input" autocomplete="new-password" id="' + inputId + '"' +
            ' placeholder="' + esc(placeholder) + '" value="' + esc(draft.api_key) + '"' +
            ' oninput="ServiceSettings.field(\'' + kind + '\',\'' + target + '\',\'api_key\',this.value)">' +
          '<button type="button" class="model-key-toggle" title="显示 / 隐藏密钥"' +
            ' onclick="ServiceSettings.toggleKey(\'' + kind + '\',\'' + target + '\')">' + icon('eye') + '</button>' +
        '</div>' +
      '</div>';
  }

  function baseFieldHtml(kind, target, draft) {
    var placeholder = KINDS[kind].hasModels
      ? 'https://api.siliconflow.cn/v1'
      : 'https://mineru.net/api/v4';
    return fieldHtml('服务地址',
      '<input type="text" class="mono" placeholder="' + placeholder + '" value="' + esc(draft.base_url) + '"' +
        ' oninput="ServiceSettings.field(\'' + kind + '\',\'' + target + '\',\'base_url\',this.value)">',
      KINDS[kind].hasModels
        ? 'OpenAI 兼容地址：模型列表读 <code>/models</code>，向量请求发往 <code>/embeddings</code>。'
        : '解析服务的地址。怎么传文件、怎么取结果都在服务端适配器里，见各家说明。');
  }

  function modeFieldHtml(kind, target, draft, providerId) {
    var entry = catalogEntry(kind, providerId);
    var modes = (entry && entry.modes) || [];
    var current = draft.mode_value || '';
    if (modes.length) {
      var options = modes.map(function (mode) {
        var selected = current === mode.id ? ' selected' : '';
        return '<option value="' + esc(mode.id) + '"' + selected + '>' + esc(mode.name || mode.id) + '</option>';
      }).join('');
      return fieldHtml('解析模式',
        '<select class="model-input" onchange="ServiceSettings.field(\'' + kind + '\',\'' + target + '\',\'mode\',this.value)">' +
          options + '</select>');
    }
    return fieldHtml('解析模式',
      '<input type="text" class="mono" placeholder="可选，随请求一起发给服务" value="' + esc(current) + '"' +
        ' oninput="ServiceSettings.field(\'' + kind + '\',\'' + target + '\',\'mode\',this.value)">',
      '自定义接口会把它作为表单字段 <code>mode</code> 一起发过去；留空就不发。');
  }

  /* ── 模型目录（仅向量化） ── */

  function modelsHtml(kind, target, draft) {
    var rows = draft.models.map(function (model, index) {
      return modelRowHtml(kind, target, model, index);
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
          '<button type="button" class="model-link" onclick="ServiceSettings.fetchModels(\'' + kind + '\',\'' + target + '\')">' +
            icon('refresh-cw') + '获取可用模型</button>' +
        '</div>' +
        (draft.models.length
          ? '<div class="model-entries">' + rows + '</div>'
          : '<div class="model-empty">还没有模型。点「获取可用模型」问提供商要，或手动添加一个。</div>') +
        '<div class="model-catalog-foot">' +
          '<button type="button" class="model-add-model" onclick="ServiceSettings.addModel(\'' + kind + '\',\'' + target + '\')">' +
            icon('plus') + '添加模型</button>' +
          (draft.models.length
            ? '<label class="model-current">当前模型' +
                '<select class="model-input" onchange="ServiceSettings.selected(\'' + kind + '\',\'' + target + '\',this.value)">' + options + '</select>' +
              '</label>'
            : '') +
        '</div>' +
      '</div>';
  }

  function modelRowHtml(kind, target, model, index) {
    return '' +
      '<div class="model-entry">' +
        '<div class="model-entry-row">' +
          '<input type="text" class="mono" placeholder="模型 ID" value="' + esc(model.id) + '"' +
            ' oninput="ServiceSettings.model(\'' + kind + '\',\'' + target + '\',' + index + ',\'id\',this.value)">' +
          '<input type="text" class="model-input" placeholder="显示名称（可选）" value="' + esc(model.name || '') + '"' +
            ' oninput="ServiceSettings.model(\'' + kind + '\',\'' + target + '\',' + index + ',\'name\',this.value)">' +
          '<button type="button" class="model-icon-btn" title="删除模型"' +
            ' onclick="ServiceSettings.removeModel(\'' + kind + '\',\'' + target + '\',' + index + ')">' + icon('trash-2') + '</button>' +
        '</div>' +
      '</div>';
  }

  /* ── 新增卡片 ── */

  function newDraft(kind) {
    return {
      mode: 'catalog',
      id: '',
      name: '',
      base_url: '',
      api_key: '',
      builtin: true,
      mode_value: '',
      models: [],
      selectedModel: '',
      openCustom: true
    };
  }

  function draftHtml(kind) {
    var spec = KINDS[kind];
    var s = ensure(kind);
    var draft = s.draft;
    var taken = s.providers.map(function (p) { return p.id; });
    var available = s.catalog.filter(function (entry) { return taken.indexOf(entry.id) < 0; });
    var catalogOptions = available.map(function (entry) {
      return '<option value="' + esc(entry.id) + '"' + (draft.id === entry.id ? ' selected' : '') + '>' +
        esc(entry.name || entry.id) + '</option>';
    }).join('');
    var picked = catalogEntry(kind, draft.id);
    var local = isLocal(draft.id);
    var modeHint = draft.mode === 'catalog'
      ? (available.length ? spec.catalogHint : '目录里的服务都已添加，改用「' + spec.customMode + '」。')
      : spec.customHint;

    var idField = draft.mode === 'catalog'
      ? fieldHtml('服务商',
          '<select class="model-input" onchange="ServiceSettings.pickCatalog(\'' + kind + '\',this.value)">' +
            '<option value="">' + (available.length ? '选择内置服务' : '目录已空') + '</option>' + catalogOptions +
          '</select>' + (picked ? entryHint(picked) : ''),
          picked ? '' : '共 ' + available.length + ' 个可选')
      : fieldHtml('Provider ID', '<input type="text" class="model-input mono" placeholder="relay" value="' + esc(draft.id) + '"' +
          ' oninput="ServiceSettings.draftField(\'' + kind + '\',\'id\',this.value)">',
          '以小写字母开头，之后可用小写字母、数字和短横线。');

    return '' +
      '<div class="model-card draft">' +
        '<div class="model-row-head static">' +
          '<span class="model-row-name">' + esc(spec.addTitle) + '</span>' +
          '<span class="model-row-meta">' + esc(draft.name || '未命名') + '</span>' +
        '</div>' +
        '<div class="model-editor">' +
          '<div class="model-modes">' +
            '<div class="model-mode-switch">' +
              '<button type="button" class="model-mode' + (draft.mode === 'catalog' ? ' active' : '') + '"' +
                ' onclick="ServiceSettings.setAddMode(\'' + kind + '\',\'catalog\')">' + esc(spec.catalogMode) + '</button>' +
              '<button type="button" class="model-mode' + (draft.mode === 'custom' ? ' active' : '') + '"' +
                ' onclick="ServiceSettings.setAddMode(\'' + kind + '\',\'custom\')">' + esc(spec.customMode) + '</button>' +
            '</div>' +
            '<span class="model-hint">' + esc(modeHint) + '</span>' +
          '</div>' +
          idField +
          (draft.mode === 'custom'
            ? fieldHtml('显示名称', '<input type="text" class="model-input" placeholder="例如：公司网关" value="' + esc(draft.name) + '"' +
                ' oninput="ServiceSettings.draftField(\'' + kind + '\',\'name\',this.value)">')
            : '') +
          (local
            ? '<span class="model-hint">本地解析在本机完成，不需要地址和密钥。</span>'
            : keyFieldHtml(kind, DRAFT, spec.keyDraftId, draft, false, '输入 API 密钥')) +
          (local ? '' : baseFieldHtml(kind, DRAFT, draft)) +
          (local || spec.hasModels ? '' : modeFieldHtml(kind, DRAFT, draft, draft.id)) +
          (spec.hasModels ? modelsHtml(kind, DRAFT, draft) : '') +
          '<div class="model-editor-foot">' +
            '<button type="button" class="btn btn-sm" onclick="ServiceSettings.test(\'' + kind + '\',\'' + DRAFT + '\')">测试连接</button>' +
            '<span class="model-status" id="' + statusId(kind, DRAFT) + '"></span>' +
            '<span class="model-foot-spacer"></span>' +
            '<button type="button" class="btn btn-sm" onclick="ServiceSettings.closeAdd(\'' + kind + '\')">取消</button>' +
            '<button type="button" class="btn btn-primary" id="' + saveId(kind, DRAFT) + '"' +
              ' onclick="ServiceSettings.save(\'' + kind + '\',\'' + DRAFT + '\')">添加</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function entryHint(entry) {
    var parts = [];
    if (entry.base_url) parts.push('默认地址 ' + entry.base_url);
    else if (entry.id === 'local') parts.push('本机解析，不需要地址和密钥');
    else parts.push('该服务没有固定地址，需要自己填');
    if (entry.env && entry.env.length) parts.push('密钥环境变量 ' + entry.env.join(' / '));
    if (entry.summary) parts.push(entry.summary);
    return '<span class="model-hint">' + esc(parts.join('；')) + '</span>';
  }

  /* ── 交互 ── */

  function toggle(kind, target) {
    var s = ensure(kind);
    if (s.open === target) {
      s.open = '';
      render(kind);
      return;
    }
    var provider = providerOf(kind, target);
    if (!provider) return;
    s.open = target;
    s.drafts[target] = draftFromProvider(kind, provider);
    render(kind);
  }

  function headKey(event, kind, target) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggle(kind, target);
  }

  function close(kind) {
    ensure(kind).open = '';
    render(kind);
  }

  function openAdd(kind) {
    var s = ensure(kind);
    if (s.draft) return;
    s.open = '';
    s.draft = newDraft(kind);
    render(kind);
  }

  function closeAdd(kind) {
    ensure(kind).draft = null;
    render(kind);
  }

  function setAddMode(kind, mode) {
    var s = ensure(kind);
    if (!s.draft || s.draft.mode === mode) return;
    s.draft.mode = mode;
    // 两种模式填的东西不通用，切过去就把选择清掉，免得存出一家半内半外的提供商
    s.draft.id = '';
    s.draft.name = '';
    s.draft.base_url = '';
    s.draft.mode_value = '';
    s.draft.models = [];
    s.draft.selectedModel = '';
    s.draft.builtin = mode === 'catalog';
    render(kind);
  }

  function pickCatalog(kind, id) {
    var s = ensure(kind);
    var draft = s.draft;
    if (!draft) return;
    var entry = catalogEntry(kind, id);
    if (!entry) {
      draft.id = '';
      draft.name = '';
      draft.base_url = '';
      draft.mode_value = '';
      draft.builtin = true;
      draft.models = [];
      draft.selectedModel = '';
      render(kind);
      return;
    }
    draft.id = entry.id;
    draft.name = entry.name || entry.id;
    draft.base_url = entry.base_url || '';
    draft.builtin = true;
    draft.mode_value = entry.mode || '';
    draft.models = cloneModels(entry.models);
    draft.selectedModel = (draft.models[0] && draft.models[0].id) || '';
    render(kind);
  }

  function draftFromProvider(kind, provider) {
    var models = cloneModels(provider.models);
    return {
      name: provider.name,
      base_url: provider.base_url,
      api_key: '',
      builtin: !!provider.builtin,
      mode_value: provider.mode || '',
      models: models,
      selectedModel: provider.active
        ? (ensure(kind).active.model || (models[0] && models[0].id) || '')
        : ((models[0] && models[0].id) || ''),
      openCustom: false
    };
  }

  function field(kind, target, key, value) {
    var draft = draftOf(kind, target);
    if (!draft) return;
    if (key === 'mode') draft.mode_value = value;
    else draft[key] = value;
  }

  function draftField(kind, key, value) {
    var draft = ensure(kind).draft;
    if (!draft) return;
    if (key === 'mode') draft.mode_value = value;
    else draft[key] = value;
  }

  function model(kind, target, index, key, value) {
    var draft = draftOf(kind, target);
    if (!draft || !draft.models[index]) return;
    draft.models[index][key] = value;
  }

  function selected(kind, target, value) {
    var draft = draftOf(kind, target);
    if (!draft) return;
    draft.selectedModel = value;
    status(kind, target, '保存后切换到 ' + value, 'info');
  }

  function customToggle(kind, target, open) {
    var draft = draftOf(kind, target);
    if (draft) draft.openCustom = !!open;
  }

  function addModel(kind, target) {
    var draft = draftOf(kind, target);
    if (!draft) return;
    draft.models.push({ id: '', name: '' });
    render(kind);
  }

  function removeModel(kind, target, index) {
    var draft = draftOf(kind, target);
    if (!draft) return;
    var removed = draft.models.splice(index, 1)[0];
    if (removed && draft.selectedModel === removed.id) {
      draft.selectedModel = (draft.models[0] && draft.models[0].id) || '';
    }
    render(kind);
  }

  function toggleKey(kind, target) {
    var spec = KINDS[kind];
    var inputId = target === DRAFT ? spec.keyDraftId : 'modelKey-' + kind + '-' + target;
    var input = document.getElementById(inputId);
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    var button = input.parentNode.querySelector('.model-key-toggle');
    if (button && global.Icons) global.Icons.set(button, input.type === 'password' ? 'eye' : 'eye-off');
    input.focus();
  }

  function statusId(kind, target) {
    return 'svcStatus-' + kind + '-' + String(target).replace(/[^\w-]/g, '');
  }

  function saveId(kind, target) {
    return 'svcSave-' + kind + '-' + String(target).replace(/[^\w-]/g, '');
  }

  function status(kind, target, message, tone) {
    var el = document.getElementById(statusId(kind, target));
    if (!el) return;
    el.textContent = message || '';
    el.className = 'model-status' + (tone ? ' ' + tone : '');
  }

  function buttonBusy(kind, target, busy, label) {
    var button = document.getElementById(saveId(kind, target));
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

  function validate(kind, draft, isNew) {
    var spec = KINDS[kind];
    var local = isLocal(draft.id);
    if (!local) {
      var base = String(draft.base_url || '').trim();
      if (!base) return spec.hasModels ? '请填写 API 地址，例如 https://api.siliconflow.cn/v1' : '请填写解析服务地址，例如 https://mineru.net/api/v4';
      if (!/^https?:\/\/[^\s\/]+/i.test(base)) return '请输入有效的 HTTP 或 HTTPS 地址';
    }
    if (isNew) {
      var id = String(draft.id || '').trim().toLowerCase();
      if (!id) return '请填写 Provider ID';
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) return 'Provider ID 需以小写字母开头，之后可用小写字母、数字和短横线';
      if (providerOf(kind, id)) return '已有提供商使用了这个 ID';
    }
    if (!spec.hasModels) return { models: [] };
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
      models.push(entry);
    }
    if (!models.length) return '向量化提供商至少需要一个模型';
    return { models: models };
  }

  function save(kind, target) {
    var spec = KINDS[kind];
    var s = ensure(kind);
    var draft = draftOf(kind, target);
    if (!draft) return;
    var isNew = target === DRAFT;
    var checked = validate(kind, draft, isNew);
    if (typeof checked === 'string') {
      status(kind, target, checked, 'warn');
      return;
    }
    var providerId = isNew ? String(draft.id).trim().toLowerCase() : target;
    var body = {
      name: String(draft.name || '').trim(),
      base_url: isLocal(providerId) ? '' : String(draft.base_url || '').trim(),
      builtin: !!draft.builtin,
      models: checked.models
    };
    if (!spec.hasModels) body.mode = String(draft.mode_value || '').trim();
    if (draft.api_key) body.api_key = draft.api_key;

    buttonBusy(kind, target, true, isNew ? '添加中…' : '保存中…');
    status(kind, target, '', 'info');
    fetch(spec.base + '/providers/' + encodeURIComponent(providerId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(readJson).then(function (view) {
      return applyActiveIfNeeded(kind, providerId, draft, checked).then(function () { return view; });
    }).then(function () {
      var name = String(draft.name || '').trim() || providerId;
      var message = isLocal(providerId)
        ? '已保存本地解析，并设为当前。'
        : '已保存 ' + name + '。';
      reduceAndNotify(kind, message);
    }).catch(function (err) {
      buttonBusy(kind, target, false);
      status(kind, target, err.message || '保存失败', 'warn');
    });
  }

  function applyActiveIfNeeded(kind, providerId, draft, checked) {
    var spec = KINDS[kind];
    var s = ensure(kind);
    if (isLocal(providerId)) {
      if (s.active.provider === providerId) return Promise.resolve();
      return postActive(kind, providerId, '');
    }
    if (spec.hasModels) {
      var chosen = draft.selectedModel || (checked.models[0] && checked.models[0].id) || '';
      if (!chosen) return Promise.resolve();
      if (providerId === s.active.provider && chosen === s.active.model) return Promise.resolve();
      return postActive(kind, providerId, chosen);
    }
    if (providerId === s.active.provider) return Promise.resolve();
    return postActive(kind, providerId, '');
  }

  function postActive(kind, provider, model) {
    return fetch(KINDS[kind].base + '/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: provider, model: model || '' })
    }).then(function (resp) { return resp.ok ? resp.json() : null; });
  }

  function reduceAndNotify(kind, message) {
    var s = ensure(kind);
    s.open = '';
    s.drafts = {};
    s.draft = null;
    return load(kind).then(function () {
      var host = document.getElementById(KINDS[kind].host);
      if (!host || !message) return;
      var notice = document.createElement('div');
      notice.className = 'models-saved';
      notice.textContent = message;
      host.insertBefore(notice, host.firstChild);
      setTimeout(function () { if (notice.parentNode) notice.parentNode.removeChild(notice); }, 4000);
    });
  }

  function remove(kind, target) {
    var spec = KINDS[kind];
    var provider = providerOf(kind, target);
    if (!provider) return;
    var question = '删除 ' + provider.name + '？\n\n它的配置和已存储的 API 密钥会一起移除。';
    if (!global.confirm(question)) return;
    fetch(spec.base + '/providers/' + encodeURIComponent(target), { method: 'DELETE' })
      .then(readJson)
      .then(function () {
        ensure(kind).open = '';
        delete ensure(kind).drafts[target];
        return load(kind);
      })
      .catch(function (err) { status(kind, target, err.message || '删除失败', 'warn'); });
  }

  function test(kind, target) {
    var draft = draftOf(kind, target);
    if (!draft) return;
    var body = {
      provider: target === DRAFT ? String(draft.id || '').trim().toLowerCase() : target,
      base_url: String(draft.base_url || '').trim(),
      api_key: draft.api_key || ''
    };
    status(kind, target, '正在测试连接…', 'info');
    fetch(KINDS[kind].base + '/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (resp) { return resp.json(); })
      .then(function (data) {
        status(kind, target, data.message || (data.ok ? '连接正常' : '连接失败'), data.ok ? 'ok' : 'warn');
      })
      .catch(function (err) { status(kind, target, '测试失败：' + err.message, 'warn'); });
  }

  /* ── 获取可用模型（仅向量化） ── */

  function fetchModels(kind, target) {
    if (!KINDS[kind].hasModels) return;
    var draft = draftOf(kind, target);
    if (!draft) return;
    var baseUrl = String(draft.base_url || '').trim();
    if (!baseUrl) {
      status(kind, target, '请先填写 API 地址，再获取模型', 'warn');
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
        '<p class="model-hint">以下是 ' + esc(shortUrl(baseUrl)) + ' 公布的模型，勾选要加进目录的项（向量化只认带 embed / bge / voyage 这类名字的，别把对话模型加进来）。</p>' +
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
        listEl.innerHTML = '<div class="model-fetch-empty">' +
          (candidates.length ? '没有匹配的模型。' : '该提供商没有列出任何模型，请手动添加。') + '</div>';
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
        draft.models.push(entry);
        added += 1;
      });
      if (!draft.selectedModel && draft.models.length) draft.selectedModel = draft.models[0].id;
      closeDialog();
      render(kind);
      status(kind, target, added ? '已加入 ' + added + ' 个模型，记得保存' : '没有新增模型', added ? 'ok' : 'info');
    });

    fetch(KINDS[kind].base + '/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: target === DRAFT ? String(draft.id || '').trim().toLowerCase() : target,
        base_url: baseUrl,
        api_key: draft.api_key || ''
      })
    }).then(readJson).then(function (data) {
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

  global.ServiceSettings = {
    load: loadAll,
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
