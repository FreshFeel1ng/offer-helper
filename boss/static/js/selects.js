/* ===== 下拉框组件（Tom Select · static/vendor/tom-select） =====
   城市 = 可搜索单选：默认只列「热门城市 / 省会·直辖市」，输入时搜 BOSS 全量城市；
   区/商圈、公司规模 = 多选标签。
   原 <select> 保留（值照常同步），组件库缺失时自动跳过，退化成原生下拉。 */
(function () {
  'use strict';

  var DISTRICTS_API = '/api/geo/districts';
  var CITIES_API = '/api/geo/cities';

  /* 原生多选与 Tom Select 都能取值：装了组件库就以组件状态为准（动态加载的
     选项只在组件里），否则退回原生 select。单选返回 [value]。 */
  function getMultiSelectValues(id) {
    var el = document.getElementById(id);
    if (!el) return [];
    var ts = el.tomselect;
    if (ts && typeof ts.getValue === 'function') {
      var v = ts.getValue();
      v = Array.isArray(v) ? v : [v];
      return v.filter(function (x) { return x !== ''; });
    }
    if (el.multiple) {
      return Array.prototype.map.call(el.selectedOptions || [], function (o) {
        return o.value;
      }).filter(function (v2) {
        return v2 !== '';
      });
    }
    return el.value ? [el.value] : [];
  }
  window.getMultiSelectValues = getMultiSelectValues;

  var _city = null;
  var _district = null;
  var _districtCity = ''; // 区列表当前对应的城市，避免重复请求

  /* ---------- 区/商圈 ---------- */

  /* 选项写回原生 <select>，再让组件重新解析一遍：这样有没有组件库都是同一份数据 */
  function renderDistricts(list) {
    var el = document.getElementById('searchDistrict');
    if (!el || !_district) return;
    var frag = document.createDocumentFragment();
    list.forEach(function (x) {
      var o = document.createElement('option');
      o.value = x.code;
      o.textContent = x.name;
      frag.appendChild(o);
    });
    el.innerHTML = ''; // 换城市时旧区一并作废
    el.appendChild(frag);
    _district.sync(); // 同步选项与已选值（silent，不触发 change）
    _district.refreshOptions(false);
  }

  /* 城市变化时重拉区/商圈：接口按城市返回 {name, code}，用 code 作 value
     （/api/companies/preview 的 districts 参数要的就是 code）。 */
  function loadDistricts(city) {
    if (!_district) return;
    city = (city || '').trim();
    if (!city || city === '全国') {
      _districtCity = '';
      renderDistricts([]);
      return;
    }
    if (city === _districtCity) return;
    _districtCity = city;
    renderDistricts([]);
    fetch(DISTRICTS_API + '?city=' + encodeURIComponent(city))
      .then(function (r) { return r.ok ? r.json() : { districts: [] }; })
      .then(function (d) {
        if (_districtCity !== city) return; // 城市又变了，丢弃过期响应
        renderDistricts(d.districts || []);
      })
      .catch(function () {});
  }

  /* ---------- 城市 ---------- */

  function citySettings() {
    return {
      dropdownParent: 'body', // .search-shell 有 overflow:hidden，挂到 body 才不被裁
      maxOptions: 500,
      searchField: ['text'],
      placeholder: '输入可搜索全部城市…',
      onChange: function (val) { loadDistricts(val); },
      render: {
        no_results: function () { return '<div class="no-results">没有匹配的城市</div>'; }
      }
    };
  }

  /* 默认收起「其余城市」：只把热门城市和省会放进结果里，
     一旦开始输入就放全量——搜索本来就只走 search()，不必隐藏 DOM。 */
  function restrictToFeatured(ts) {
    var raw = ts.search.bind(ts);
    ts.search = function (query) {
      var result = raw(query);
      if ((query || '').trim()) return result;
      var featured = result.items.filter(function (it) {
        var opt = ts.options[it.id];
        return opt && !opt.extra;
      });
      return Object.assign({}, result, { items: featured });
    };
  }

  function cityOption(name, extra) {
    var o = document.createElement('option');
    o.value = name;
    o.textContent = name;
    if (extra) o.setAttribute('data-extra', '1'); // 组件读 data-* 当选项字段
    return o;
  }

  function cityGroup(label, cities, extra) {
    if (!cities || !cities.length) return null;
    var g = document.createElement('optgroup');
    g.label = label;
    cities.forEach(function (c) { g.appendChild(cityOption(c.name, extra)); });
    return g;
  }

  /* 城市选项写回原生 <select>，再重建组件：接口通了就以接口为准，
     没通就保留 HTML 里的静态兜底（全国 + 热门 + 省会）。 */
  function renderCities(data) {
    var el = document.getElementById('searchCity');
    if (!el || typeof window.TomSelect === 'undefined') return;
    var keep = (_city && _city.getValue()) || el.value || '全国';
    var frag = document.createDocumentFragment();

    var nationwide = cityOption('全国', false);
    nationwide.textContent = '全国（不限城市）';
    frag.appendChild(nationwide);
    [cityGroup('热门城市', data.hot, false), cityGroup('省会 / 直辖市', data.capitals, false)].forEach(function (g) {
      if (g) frag.appendChild(g);
    });
    (data.groups || []).forEach(function (g) {
      var group = cityGroup(g.name, g.cities, true);
      if (group) frag.appendChild(group);
    });

    if (_city) {
      _city.destroy(); // destroy 会把原 select 恢复成初始 HTML，所以先销毁再换内容
      _city = null;
    }
    el.innerHTML = '';
    el.appendChild(frag);

    _city = new TomSelect(el, citySettings());
    restrictToFeatured(_city);
    _city.setValue(_city.options[keep] ? keep : '全国', true);
  }

  /* 智能投递弹窗的城市输入框用 <datalist>：既能挑热门/省会，也能打字搜全量 */
  function renderCityDatalist(data) {
    var dl = document.getElementById('ssCityOptions');
    if (!dl) return;
    var frag = document.createDocumentFragment();
    (data.cities || []).forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.name;
      frag.appendChild(o);
    });
    dl.innerHTML = '';
    dl.appendChild(frag);
  }

  function loadCityOptions() {
    fetch(CITIES_API)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.cities || !d.cities.length) return; // 接口不通：保留静态兜底
        renderCities(d);
        renderCityDatalist(d);
      })
      .catch(function () {});
  }

  function init() {
    if (typeof window.TomSelect === 'undefined') return; // 组件库缺失，保持原生

    var cityEl = document.getElementById('searchCity');
    if (cityEl) {
      _city = new TomSelect(cityEl, citySettings());
      restrictToFeatured(_city);
    }

    var districtEl = document.getElementById('searchDistrict');
    if (districtEl) {
      _district = new TomSelect(districtEl, {
        plugins: ['remove_button'],
        dropdownParent: 'body',
        maxOptions: 500,
        hideSelected: false,
        placeholder: '不限（可多选）'
      });
    }

    var scaleEl = document.getElementById('searchScale');
    if (scaleEl) {
      new TomSelect(scaleEl, {
        plugins: ['remove_button'],
        dropdownParent: 'body',
        hideSelected: false,
        placeholder: '不限（可多选）'
      });
    }

    // 首屏默认「全国」，没有区数据，不必请求
    if (_city) loadDistricts(_city.getValue());
    loadCityOptions();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
