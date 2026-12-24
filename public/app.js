/* Bidly 前端逻辑：hash 路由 + 本地数据 */
const app = document.getElementById('app');

// 全局筛选状态
const state = {
  keyword: '',
  sector: '全部',   // 大类：全部 / 建设工程 / 政府采购
  category: '全部',
  stage: '全部',
  region: '全部',
  source: '全部',
  dateFrom: '',   // 发布日期起（YYYY-MM-DD），空=不限
  dateTo: '',     // 发布日期止（YYYY-MM-DD），空=不限
  datePreset: '', // 快捷区间标识，用于高亮
  view: 'wuhan', // 首页视角：wuhan=仅武汉（默认，只追踪武汉），all=全地区
  sort: 'date',
  page: 1,
};

const SECTORS = ['全部', '建设工程', '政府采购'];
// 每个大类下的细分类别（二级）
const CATEGORY_BY_SECTOR = {
  '建设工程': ['全部', '房屋建筑', '市政', '电力', '智能化', '其他'],
  '政府采购': ['全部', '房屋建筑', '市政', '电力', '智能化', '其他'],
};
const CATEGORIES = ['全部', '电力', '市政', '房屋建筑', '智能化', '其他'];
const STAGES = ['全部', '预公示', '招标公告', '中标信息'];
const REGION_TREE = [
  { v: '全部', label: '全部地区', children: null },
  { v: '湖北省', label: '湖北省', children: [
    { v: '湖北省', label: '全省' },
    { v: '武汉市', label: '武汉市 ★' },
    { v: '宜昌市', label: '宜昌市' },
    { v: '襄阳市', label: '襄阳市' },
  ] },
  { v: '江苏省', label: '江苏省', children: [ { v: '江苏省', label: '全省' } ] },
  { v: '上海市', label: '上海市', children: [ { v: '上海市', label: '全市' } ] },
  { v: '浙江省', label: '浙江省', children: [ { v: '浙江省', label: '全省' } ] },
  { v: '广东省', label: '广东省', children: [ { v: '广东省', label: '全省' } ] },
  { v: '北京市', label: '北京市', children: [ { v: '北京市', label: '全市' } ] },
  { v: '省外', label: '其他地区', children: null },
];
const SOURCE_GROUPS = [
  { label: '国家级平台', match: (s) => s.region === '全国' },
  { label: '湖北省级', match: (s) => ['湖北省', '宜昌市', '襄阳市'].includes(s.region) },
  { label: '武汉市级', match: (s) => s.region === '武汉市' },
  { label: '其他地区', match: (s) => !['全国', '湖北省', '武汉市', '宜昌市', '襄阳市'].includes(s.region) },
];
const SORT = [
  { v: 'date', label: '最新发布' },
  { v: 'budget', label: '预算最高' },
  { v: 'company', label: '按企业' },
];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function catClass(cat) {
  return { '电力': 'cat-power', '市政': 'cat-municipal', '房屋建筑': 'cat-building' }[cat] || '';
}
function stageClass(stage) {
  return { '预公示': 'stage-pre', '招标公告': 'stage-tender', '中标信息': 'stage-award' }[stage] || 'stage-tender';
}
// 今日发布：发布日期等于本地今天
function isTodayPublished(dateStr) {
  if (!dateStr) return false;
  const n = new Date();
  const today = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
  return dateStr === today;
}

/* ===== 本地数据适配层：纯静态站点直接用 window.SEED_DATA，无需后端 ===== */
const DB = window.SEED_DATA || { tenders: [], companies: [], sources: [], keywords: [] };

function matchTender(t, q) {
  if (q.keyword) {
    const kw = q.keyword.toLowerCase();
    const hay = [t.title, t.companyName, t.intro, (t.tags || []).join(' ')].join(' ').toLowerCase();
    if (!hay.includes(kw)) return false;
  }
  if (q.sector && q.sector !== '全部' && (t.sector || '建设工程') !== q.sector) return false;
  if (q.category && q.category !== '全部' && t.category !== q.category) return false;
  if (q.stage && q.stage !== '全部' && t.stage !== q.stage) return false;
  if (q.region && q.region !== '全部') {
    if (Object.prototype.hasOwnProperty.call(AREA_PROVINCES, q.region)) {
      if (t.area && t.area !== q.region) return false;
      if (!t.area && inferArea(t.region) !== q.region) return false;
    } else if (!regionHit((t.region || '') + ' ' + (t.city || '') + ' ' + (t.title || ''), q.region)) {
      return false;
    }
  }
  if (q.source && q.source !== '全部' && t.sourceId !== q.source) return false;
  if (q.dateFrom && (!t.publishDate || t.publishDate < q.dateFrom)) return false;
  if (q.dateTo && (!t.publishDate || t.publishDate > q.dateTo)) return false;
  return true;
}
function regionHit(region, val) {
  region = region || '';
  if (val === '江苏省') return region.indexOf('江苏') >= 0;
  if (val === '武汉市' || val === '武汉地区') return /武汉|江岸区|江汉区|硚口区|汉阳区|武昌区|青山区|洪山区|东西湖|汉南|蔡甸|江夏|黄陂|新洲|东湖高新|长江新区/.test(region);
  if (val === '省外') return !/湖北|武汉|江苏|浙江|安徽|上海|山东|福建|江西|广东|北京/.test(region) && region !== '其他';
  return region.indexOf(val) >= 0;
}
// 七大区 → 省级地区映射（用于补齐缺失 area 字段的数据）
const AREA_PROVINCES = {
  '华东': ['上海市', '江苏省', '浙江省', '安徽省', '福建省', '江西省', '山东省'],
  '华北': ['北京市', '天津市', '河北省', '山西省', '内蒙古自治区'],
  '东北': ['辽宁省', '吉林省', '黑龙江省'],
  '华中': ['河南省', '湖北省', '湖南省'],
  '华南': ['广东省', '广西壮族自治区', '海南省'],
  '西南': ['重庆市', '四川省', '贵州省', '云南省', '西藏自治区'],
  '西北': ['陕西省', '甘肃省', '青海省', '宁夏回族自治区', '新疆维吾尔自治区'],
};
function inferArea(region) {
  const r = String(region || '');
  for (const [area, provs] of Object.entries(AREA_PROVINCES)) {
    if (provs.some((p) => r.includes(p.replace(/(省|市|自治区|壮族|回族|维吾尔)/g, '')))) return area;
  }
  return '其他';
}

// 信息库四级树：大区 → 省份 → 城市 → 条目（浏览器版，与后端 buildLibraryTree 一致）
function buildLibraryTree(tenders) {
  const order = ['华东', '华北', '东北', '华中', '华南', '西南', '西北'];
  const areaMap = {};
  (tenders || []).forEach((t) => {
    const area = t.area || inferArea(t.region);
    const prov = t.region || '其他';
    const city = t.city || prov;
    if (!areaMap[area]) areaMap[area] = { area, total: 0, provinces: {}, byStage: {}, byCategory: {} };
    const a = areaMap[area];
    a.total++;
    a.byStage[t.stage] = (a.byStage[t.stage] || 0) + 1;
    a.byCategory[t.category] = (a.byCategory[t.category] || 0) + 1;
    if (!a.provinces[prov]) a.provinces[prov] = { name: prov, total: 0, cities: {} };
    const p = a.provinces[prov];
    p.total++;
    if (!p.cities[city]) p.cities[city] = { name: city, total: 0, items: [] };
    p.cities[city].total++;
    p.cities[city].items.push({
      id: t.id, title: t.title, category: t.category, sector: t.sector || '建设工程', stage: t.stage,
      budget: t.budget, publishDate: t.publishDate, companyName: t.companyName, isDemo: !!t.isDemo,
    });
  });
  const areas = order.filter((a) => areaMap[a]).map((a) => areaMap[a]);
  Object.keys(areaMap).forEach((a) => { if (!order.includes(a)) areas.push(areaMap[a]); });
  areas.forEach((a) => {
    a.provinces = Object.values(a.provinces).sort((x, y) => y.total - x.total);
    a.provinces.forEach((p) => { p.cities = Object.values(p.cities).sort((x, y) => y.total - x.total); });
  });
  return { areas, total: (tenders || []).length };
}
function sortTenders(list, sort) {
  const arr = list.slice();
  if (sort === 'budget') {
    const val = (b) => { const m = String(b || '').match(/([0-9.]+)\s*(亿元|万元)/); return m ? parseFloat(m[1]) * (m[2] === '亿元' ? 10000 : 1) : 0; };
    arr.sort((a, b) => val(b.budget) - val(a.budget));
  } else if (sort === 'company') {
    arr.sort((a, b) => (a.companyName || '').localeCompare(b.companyName || '', 'zh'));
  } else {
    // 按日期降序；同一天内按省份轮转交错，避免单一地区占满首屏（武汉组置后穿插）
    const byDate = new Map();
    arr.forEach((t) => {
      const k = String(t.publishDate || '');
      if (!byDate.has(k)) byDate.set(k, []);
      byDate.get(k).push(t);
    });
    const keys = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
    const out = [];
    for (const k of keys) {
      const groups = new Map();
      byDate.get(k).forEach((t) => {
        const rk = String(t.region || '其他');
        if (!groups.has(rk)) groups.set(rk, []);
        groups.get(rk).push(t);
      });
      const lists = Array.from(groups.entries());
      lists.sort((a, b) => (/武汉/.test(a[0]) ? 1 : 0) - (/武汉/.test(b[0]) ? 1 : 0));
      const queues = lists.map((x) => x[1]);
      let added = true;
      while (added) {
        added = false;
        for (const q of queues) {
          if (q.length) { out.push(q.shift()); added = true; }
        }
      }
    }
    return out;
  }
  return arr;
}

async function localApi(path) {
  const u = new URL(path, 'http://localhost');
  const p = u.pathname;
  const q = {};
  u.searchParams.forEach((v, k) => { q[k] = v; });

  if (p === '/api/health') return { ok: true, time: new Date().toISOString() };

  if (p === '/api/stats') {
    const byCategory = {}, byRegion = {};
    DB.tenders.forEach((t) => { byCategory[t.category] = (byCategory[t.category] || 0) + 1; byRegion[t.region] = (byRegion[t.region] || 0) + 1; });
    return {
      total: DB.tenders.length,
      liveCount: DB.tenders.filter((t) => !t.isDemo).length,
      demoCount: DB.tenders.filter((t) => t.isDemo).length,
      byCategory, byRegion,
      companyCount: DB.companies.length,
      sourceCount: DB.sources.length,
      lastCrawlAt: null,
      mode: 'static',
    };
  }

  if (p === '/api/sources') return { sources: DB.sources, lastCrawlAt: null, keywords: DB.keywords };

  if (p === '/api/library') {
    const tree = buildLibraryTree(DB.tenders);
    return {
      total: tree.total, areas: tree.areas, lastCrawlAt: null,
      liveCount: DB.tenders.filter((t) => !t.isDemo).length,
    };
  }

  if (p === '/api/tenders') {
    let list = DB.tenders.filter((t) => matchTender(t, q));
    list = sortTenders(list, q.sort || 'date');
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(q.pageSize || '12', 10) || 12));
    const total = list.length;
    const items = list.slice((page - 1) * pageSize, page * pageSize).map((t) => ({
      id: t.id, title: t.title, companyName: t.companyName, companyId: t.companyId || null,
      category: t.category, sector: t.sector || '建设工程', stage: t.stage || '招标公告', region: t.region, budget: t.budget, publishDate: t.publishDate,
      sourceName: t.sourceName, sourceId: t.sourceId, tags: t.tags, isDemo: !!t.isDemo,
    }));
    return { total, page, pageSize, pages: Math.ceil(total / pageSize), items };
  }

  if (p.startsWith('/api/tenders/')) {
    const id = decodeURIComponent(p.slice('/api/tenders/'.length));
    const t = DB.tenders.find((x) => x.id === id);
    if (!t) throw new Error('未找到该招标信息');
    const company = t.companyId ? DB.companies.find((c) => c.id === t.companyId) : null;
    const related = DB.tenders.filter((x) => x.id !== t.id && (x.category === t.category || x.companyName === t.companyName)).slice(0, 4)
      .map((x) => ({ id: x.id, title: x.title, category: x.category, publishDate: x.publishDate, isDemo: !!x.isDemo }));
    return { tender: t, company, related };
  }

  if (p === '/api/companies') {
    let list = DB.companies.slice();
    if (q.keyword) {
      const kw = q.keyword.toLowerCase();
      list = list.filter((c) => [c.name, c.short, c.industry, c.region].join(' ').toLowerCase().includes(kw));
    }
    return {
      total: list.length,
      items: list.map((c) => ({ id: c.id, name: c.name, short: c.short, type: c.type, region: c.region, industry: c.industry, projectCount: DB.tenders.filter((t) => t.companyName === c.name).length })),
    };
  }

  if (p.startsWith('/api/companies/')) {
    const id = decodeURIComponent(p.slice('/api/companies/'.length));
    const c = DB.companies.find((x) => x.id === id);
    if (!c) throw new Error('未找到该公司');
    const projects = DB.tenders.filter((t) => t.companyName === c.name)
      .map((t) => ({ id: t.id, title: t.title, category: t.category, budget: t.budget, publishDate: t.publishDate, region: t.region, isDemo: !!t.isDemo }));
    return { company: c, projects };
  }

  if (p === '/api/crawl') {
    return { ok: false, message: '静态站点不支持在线抓取，请运行 Node 服务后使用。' };
  }

  throw new Error('接口不存在: ' + p);
}

// ===== 实时 API：有后端走真实接口，静态托管降级到本地数据 =====
let API_LIVE = false;
const API_TIMEOUT = 2500;
async function detectApi() {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), API_TIMEOUT);
    const res = await fetch('/api/health', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const j = await res.json();
      API_LIVE = !!(j && j.ok);
    }
  } catch (e) { API_LIVE = false; }
  return API_LIVE;
}
async function api(path, opts) {
  if (API_LIVE) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), API_TIMEOUT);
      const res = await fetch(path, Object.assign({ signal: ctl.signal, cache: 'no-store' }, opts || {}));
      clearTimeout(timer);
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) return await res.json();
    } catch (e) { /* 降级 */ }
  }
  return localApi(path, opts);
}

function setNav(active) {
  document.querySelectorAll('.main-nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === active);
  });
}

function buildQuery(extra) {
  const q = new URLSearchParams();
  if (state.keyword) q.set('keyword', state.keyword);
  if (state.sector !== '全部') q.set('sector', state.sector);
  if (state.category !== '全部') q.set('category', state.category);
  if (state.stage !== '全部') q.set('stage', state.stage);
  if (state.region !== '全部') q.set('region', state.region);
  else if (state.view === 'wuhan') q.set('region', '武汉市'); // 默认视角：仅武汉
  if (state.source !== '全部') q.set('source', state.source);
  if (state.dateFrom) q.set('dateFrom', state.dateFrom);
  if (state.dateTo) q.set('dateTo', state.dateTo);
  q.set('sort', state.sort);
  q.set('page', state.page);
  q.set('pageSize', '12');
  if (extra) Object.entries(extra).forEach(([k, v]) => q.set(k, v));
  return q.toString();
}

// ========== 筛选下拉组件 ==========
function dropdownHtml(id, label, currentLabel, bodyHtml) {
  return `
    <div class="dropdown" id="dd-${id}">
      <button class="dd-trigger" onclick="toggleDropdown('${id}')" type="button">
        <span class="dd-label">${label}</span><span class="dd-current">${esc(currentLabel)}</span><span class="dd-caret">▾</span>
      </button>
      <div class="dd-menu" id="ddmenu-${id}">${bodyHtml}</div>
    </div>`;
}
// 类别下拉：一级=建设工程/政府采购，二级=房屋建筑/市政/电力/智能化
function categoryLabel() {
  if (state.sector === '全部') return state.category === '全部' ? '全部类别' : state.category;
  if (state.category === '全部') return state.sector;
  return state.sector + ' · ' + state.category;
}
function renderCategoryDropdown() {
  let html = `<div class="dd-opts">
    <button class="dd-opt ${state.sector === '全部' && state.category === '全部' ? 'sel' : ''}" onclick="pickCategory('全部','全部')" type="button">全部类别</button>`;
  SECTORS.filter((s) => s !== '全部').forEach((sec) => {
    const subs = (CATEGORY_BY_SECTOR[sec] || []).filter((c) => c !== '全部');
    const secSel = state.sector === sec && state.category === '全部';
    html += `<div class="dd-province">
      <button class="dd-province-btn ${secSel ? 'sel' : ''}" onclick="pickCategory('${sec}','全部')" type="button">${sec}<span class="dd-arrow">›</span></button>
      <div class="dd-cities">`;
    subs.forEach((c) => {
      const sel = state.sector === sec && state.category === c;
      html += `<button class="dd-opt ${sel ? 'sel' : ''}" onclick="pickCategory('${sec}','${c}')" type="button">${c}</button>`;
    });
    html += `</div></div>`;
  });
  html += '</div>';
  return dropdownHtml('category', '类别', categoryLabel(), html);
}
// 选类别（大类 + 子类）
function pickCategory(sec, cat) {
  state.sector = sec;
  state.category = cat;
  state.page = 1;
  closeDropdowns();
  renderHome();
}
function renderStageDropdown() {
  const opts = STAGES.map((s) => `<button class="dd-opt ${state.stage === s ? 'sel' : ''}" onclick="pickFilter('stage','${s}')" type="button">${s}</button>`).join('');
  return dropdownHtml('stage', '信息类型', state.stage, `<div class="dd-opts">${opts}</div>`);
}
// 由数据动态构建地区树：全部 → 各大区 → 各省(展开市)
function getRegionTree() {
  const pc = DB.provinceCities || {};
  const order = ['华东', '华北', '东北', '华中', '华南', '西南', '西北'];
  const areaOfProv = {};
  Object.entries(DB.areas || {}).forEach(([a, list]) => {
    (list || []).forEach((p) => { areaOfProv[p] = a; });
  });
  const tree = [{ v: '全部', label: '全部地区', children: null }];
  order.forEach((area) => {
    const provs = Object.keys(pc).filter((p) => areaOfProv[p] === area);
    if (!provs.length) return;
    tree.push({ v: area, label: area, area: true, children: null }); // 大区标题（分组用）
    provs.forEach((p) => {
      const short = p.replace(/(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区)$/g, '');
      const cities = (pc[p] || []).map((c) => ({ v: c === '全省' || c === '全市' || c === '全区' ? p : c, label: c }));
      tree.push({ v: p, label: short, children: cities });
    });
  });
  return tree;
}
function renderRegionDropdown() {
  const cur = state.region;
  const tree = getRegionTree();
  let html = `<div class="dd-opts"><button class="dd-opt ${cur === '全部' ? 'sel' : ''}" onclick="pickFilter('region','全部')" type="button">全部地区</button>`;
  tree.filter((r) => r.v !== '全部').forEach((r) => {
    if (r.area) { html += `<div class="dd-group-label" style="padding:8px 12px 4px;color:var(--brand);font-weight:700">${r.label}</div>`; return; }
    let row = `<div class="dd-province"><button class="dd-province-btn ${cur === r.v ? 'sel' : ''}" onclick="pickFilter('region','${r.v}')" type="button">${r.label}<span class="dd-arrow">›</span></button>`;
    const cities = r.children.map((c) => `<button class="dd-opt ${cur === c.v ? 'sel' : ''}" onclick="pickFilter('region','${c.v}')" type="button">${c.label}</button>`).join('');
    row += `<div class="dd-cities">${cities}</div></div>`;
    html += row;
  });
  html += '</div>';
  return dropdownHtml('region', '地区', regionLabel(cur), html);
}
function renderSourceDropdown(sources) {
  const cur = state.source;
  let body = `<div class="dd-opts"><button class="dd-opt ${cur === '全部' ? 'sel' : ''}" onclick="pickFilter('source','全部')" type="button">全部来源</button>`;
  SOURCE_GROUPS.forEach((g) => {
    const items = sources.filter(g.match);
    if (!items.length) return;
    body += `<div class="dd-group"><div class="dd-group-label">${g.label}</div>`;
    items.forEach((s) => { body += `<button class="dd-opt ${cur === s.id ? 'sel' : ''}" onclick="pickFilter('source','${s.id}')" type="button">${esc(s.name)}</button>`; });
    body += '</div>';
  });
  body += '</div>';
  const curSrc = sources.find((s) => s.id === cur);
  return dropdownHtml('source', '来源', curSrc ? curSrc.name : '全部来源', body);
}
// ===== 日期（日历）筛选组件 =====
let calView = null; // 日历当前显示的 {y, m}，m 从 0 开始
function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function parseYmd(s) { const p = String(s || '').split('-'); return { y: +p[0], m: +p[1] - 1, d: +p[2] }; }

function dateLabel() {
  if (!state.dateFrom && !state.dateTo) return '全部日期';
  if (state.dateFrom && state.dateFrom === state.dateTo) return state.dateFrom.slice(5);
  return (state.dateFrom ? state.dateFrom.slice(5) : '最早') + ' ~ ' + (state.dateTo ? state.dateTo.slice(5) : '至今');
}

// 快捷区间：all / today / 7d / 30d / month
function pickDatePreset(preset) {
  const now = new Date();
  let from = '', to = '';
  if (preset === 'today') { from = to = ymd(now); }
  else if (preset === '7d') { const d = new Date(now); d.setDate(d.getDate() - 6); from = ymd(d); to = ymd(now); }
  else if (preset === '30d') { const d = new Date(now); d.setDate(d.getDate() - 29); from = ymd(d); to = ymd(now); }
  else if (preset === 'month') { from = ymd(new Date(now.getFullYear(), now.getMonth(), 1)); to = ymd(now); }
  state.dateFrom = from; state.dateTo = to; state.datePreset = preset; state.page = 1;
  closeDropdowns();
  renderHome();
}

// 点日历某一天：第一次点设为起=止，第二次点形成区间（若早于起点则交换）
function pickCalendarDay(ds) {
  if (!state.dateFrom || state.datePreset) {
    state.dateFrom = ds; state.dateTo = ds; state.datePreset = '';
  } else if (state.dateFrom && state.dateTo && state.dateFrom === state.dateTo) {
    if (ds < state.dateFrom) { state.dateTo = state.dateFrom; state.dateFrom = ds; }
    else state.dateTo = ds;
  } else {
    state.dateFrom = ds; state.dateTo = ds;
  }
  state.page = 1;
  renderHome(); // 保持日历展开以显示选择
}

function calShift(delta) {
  if (!calView) { const n = new Date(); calView = { y: n.getFullYear(), m: n.getMonth() }; }
  const d = new Date(calView.y, calView.m + delta, 1);
  calView = { y: d.getFullYear(), m: d.getMonth() };
  const menu = document.getElementById('ddmenu-date');
  if (menu) menu.innerHTML = calendarPanelHtml();
}

function calendarPanelHtml() {
  if (!calView) {
    // 默认定位到数据中最新日期所在月（更贴近实际内容），若无则用当前月
    const dates = (DB.tenders || []).map((t) => t.publishDate).filter(Boolean).sort();
    const anchor = dates.length ? parseYmd(dates[dates.length - 1]) : parseYmd(ymd(new Date()));
    calView = { y: anchor.y || new Date().getFullYear(), m: (anchor.m || anchor.m === 0) ? anchor.m : new Date().getMonth() };
  }
  const { y, m } = calView;
  const firstDow = new Date(y, m, 1).getDay(); // 0=周日
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const todayStr = ymd(new Date());
  const presets = [
    ['all', '全部'], ['today', '今天'], ['7d', '近7天'], ['30d', '近30天'], ['month', '本月'],
  ];
  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<span class="cal-cell cal-empty"></span>';
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = y + '-' + pad2(m + 1) + '-' + pad2(d);
    const inRange = state.dateFrom && state.dateTo && ds >= state.dateFrom && ds <= state.dateTo;
    const isEdge = ds === state.dateFrom || ds === state.dateTo;
    const cls = ['cal-cell', inRange ? 'in-range' : '', isEdge ? 'edge' : '', ds === todayStr ? 'today' : ''].join(' ');
    cells += `<button class="${cls}" onclick="pickCalendarDay('${ds}')" type="button">${d}</button>`;
  }
  return `
    <div class="calendar-panel">
      <div class="cal-presets">
        ${presets.map(([v, l]) => `<button class="cal-preset ${state.datePreset === v ? 'sel' : ''}" onclick="pickDatePreset('${v}')" type="button">${l}</button>`).join('')}
      </div>
      <div class="cal-nav">
        <button onclick="calShift(-1)" type="button" aria-label="上个月">‹</button>
        <span>${y}年${m + 1}月</span>
        <button onclick="calShift(1)" type="button" aria-label="下个月">›</button>
      </div>
      <div class="cal-week"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
      <div class="cal-grid">${cells}</div>
      <div class="cal-hint">点选单日筛选，再点另一天选区间</div>
    </div>`;
}

function renderDateDropdown() {
  return dropdownHtml('date', '日期', dateLabel(), calendarPanelHtml());
}

function closeDropdowns() {
  document.querySelectorAll('.dd-menu.open').forEach((m) => m.classList.remove('open'));
  document.querySelectorAll('.dropdown.open').forEach((d) => d.classList.remove('open'));
}

function regionLabel(v) {
  if (v === '全部') return '全部地区';
  const tree = getRegionTree();
  for (const r of tree) {
    if (r.v === v) return r.label;
    if (r.children) { const c = r.children.find((x) => x.v === v); if (c) return r.label + ' · ' + c.label; }
  }
  return v;
}
function toggleDropdown(id) {
  const menu = document.getElementById('ddmenu-' + id);
  if (!menu) return;
  const open = menu.classList.toggle('open');
  document.querySelectorAll('.dd-menu.open').forEach((m) => { if (m !== menu) m.classList.remove('open'); });
  document.getElementById('dd-' + id).classList.toggle('open', open);
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.dropdown')) {
    document.querySelectorAll('.dd-menu.open').forEach((m) => m.classList.remove('open'));
    document.querySelectorAll('.dropdown.open').forEach((d) => d.classList.remove('open'));
  }
});
function pickFilter(key, value) {
  state[key] = value; state.page = 1;
  // 用户主动选了具体地区 → 切到「全部」视角，避免被默认的武汉过滤覆盖
  if (key === 'region' && value !== '全部') state.view = 'all';
  document.querySelectorAll('.dd-menu.open').forEach((m) => m.classList.remove('open'));
  document.querySelectorAll('.dropdown.open').forEach((d) => d.classList.remove('open'));
  renderHome();
}
// 切换「仅看武汉 / 全部地区」视角
function toggleScope() {
  if (state.view === 'wuhan') {
    state.view = 'all';
    state.region = '全部'; // 切到全部时清除具体地区筛选
    state.sort = 'date';   // 全部地区默认按最新发布，直接显示今日全地区更新
  } else {
    state.view = 'wuhan';
    state.region = '全部';
  }
  state.page = 1;
  renderHome();
}
function resetFilters() {
  state.keyword = ''; state.sector = '全部'; state.category = '全部'; state.stage = '全部'; state.region = '全部'; state.source = '全部';
  state.dateFrom = ''; state.dateTo = ''; state.datePreset = '';
  state.view = 'wuhan';
  state.sort = 'date'; state.page = 1;
  renderHome();
}

// ========== 首页：招标信息列表 ==========
async function renderHome() {
  setNav('tenders');
  app.innerHTML = '<div class="loading"><span></span> 正在加载招标信息…</div>';
  const [stats, sources] = await Promise.all([api('/api/stats'), api('/api/sources')]);

  app.innerHTML = `
    <section class="hero">
      <img class="hero-art" src="assets/wuhan-hero.webp" alt="武汉城市基建主题插画" />
      <div class="hero-badge"><span class="dot"></span>武汉重点项目实时追踪</div>
      <h1>招标信息追踪</h1>
      <div class="hero-stats">
        <div class="stat"><b>${stats.total}</b><span>条在库信息</span></div>
        <div class="stat"><b>${(stats.byCategory['电力'] || 0) + (stats.byCategory['市政'] || 0) + (stats.byCategory['房屋建筑'] || 0)}</b><span>条核心领域</span></div>
        <a class="stat stat-link" href="#/companies"><b>${stats.companyCount}</b><span>家相关企业 →</span></a>
      </div>
    </section>

    <div class="searchbar">
      <input id="kwInput" type="text" placeholder="实时搜索项目名称、企业、关键词…" value="${esc(state.keyword)}" />
      <button onclick="doSearch()">搜索</button>
    </div>

    <div class="filters filters-dropdown">
      ${renderCategoryDropdown()}
      ${renderStageDropdown()}
      ${renderRegionDropdown()}
      ${renderSourceDropdown(sources.sources)}
      ${renderDateDropdown()}
      <button class="reset-filter" onclick="resetFilters()">重置筛选</button>
    </div>

    <div class="list-head">
      <span class="count" id="resultCount">加载中…</span>
      <button class="scope-toggle ${state.view === 'wuhan' ? 'focus' : ''}" id="scopeToggle" onclick="toggleScope()" type="button" title="切换查看范围">
        ${state.view === 'wuhan' ? '📍 仅看武汉' : '🌐 全部地区'}
      </button>
      <select class="sort-select" onchange="setSort(this.value)">
        ${SORT.map((s) => `<option value="${s.v}" ${state.sort === s.v ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select>
    </div>
    ${state.view === 'all' ? `
      <div class="scope-areas">
        <span class="scope-areas-tip">覆盖全国 ${Object.keys(DB.provinceCities || {}).length} 个省级地区 · 按大区快速查看：</span>
        ${['全部', '华东', '华北', '东北', '华中', '华南', '西南', '西北'].map((a) =>
          `<button class="scope-chip ${(state.region === a || (a === '全部' && state.region === '全部')) ? 'on' : ''}" onclick="pickFilter('region','${a}')" type="button">${a === '全部' ? '全国' : a}</button>`
        ).join('')}
      </div>
    ` : ''}
    <div id="tenderList" class="tender-list"></div>
    <div id="pagination" class="pagination"></div>
  `;

  const kwEl = document.getElementById('kwInput');
  kwEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  let debounce;
  kwEl.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      state.keyword = kwEl.value.trim();
      state.page = 1;
      loadTenders();
    }, 400);
  });
  await loadTenders();
}

async function loadTenders() {
  const box = document.getElementById('tenderList');
  if (!box) return;
  box.innerHTML = '<div class="loading"><span></span> 加载中…</div>';
  const data = await api('/api/tenders?' + buildQuery());
  document.getElementById('resultCount').textContent = `共 ${data.total} 条结果 · 第 ${data.page}/${data.pages || 1} 页`;

  if (!data.items.length) {
    box.innerHTML = `<div class="empty"><div class="big">🔍</div><div>没有匹配的招标信息，试试调整筛选条件或关键词。</div></div>`;
    document.getElementById('pagination').innerHTML = '';
    return;
  }

  box.innerHTML = data.items.map((t) => `
    <article class="tender-card">
      <div class="tender-card-top">
        <div class="tender-card-main">
          <div class="tags" style="margin:0 0 8px">
            <span class="tag stage ${stageClass(t.stage)}">${esc(t.stage || '招标公告')}</span>
            <span class="tag sector-tag">${esc(t.sector || '建设工程')}</span>
            <span class="tag cat ${catClass(t.category)}">${esc(t.category)}</span>
            ${t.sourceName ? `<span class="tag src">${esc(t.sourceName)}</span>` : ''}
            ${isTodayPublished(t.publishDate) ? '<span class="tag today-mark">● 今日发布</span>' : ''}
            ${t.isDemo ? '<span class="tag demo">演示</span>' : '<span class="tag live">入库</span>'}
          </div>
          <h3 class="tender-title"><a href="#/tender/${encodeURIComponent(t.id)}">${esc(t.title)}</a></h3>
          <div class="tender-company"><span class="ico">◈</span> ${esc(t.companyName)}</div>
          <div class="tender-meta">
            <span class="tender-budget">预算 ${esc(t.budget)}</span>
            <span>📍 ${esc(t.region)}</span>
            <span>🗓 ${esc(t.publishDate)}</span>
          </div>
          <div class="tags">
            ${(t.tags || []).slice(0, 3).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}
          </div>
        </div>
        <div class="tender-actions">
          <a class="btn btn-primary" href="#/tender/${encodeURIComponent(t.id)}">查看详情 →</a>
        </div>
      </div>
    </article>
  `).join('');

  // 分页
  const pg = document.getElementById('pagination');
  if (data.pages > 1) {
    pg.innerHTML = `
      <button ${data.page <= 1 ? 'disabled' : ''} onclick="gotoPage(${data.page - 1})">上一页</button>
      <span class="page-info">${data.page} / ${data.pages}</span>
      <button ${data.page >= data.pages ? 'disabled' : ''} onclick="gotoPage(${data.page + 1})">下一页</button>
    `;
  } else {
    pg.innerHTML = '';
  }
}

function doSearch() {
  state.keyword = document.getElementById('kwInput').value.trim();
  state.page = 1;
  loadTenders();
}
function setFilter(key, value) {
  state[key] = value;
  state.page = 1;
  renderHome();
}
function setSort(v) {
  state.sort = v;
  state.page = 1;
  loadTenders();
}
function gotoPage(p) {
  state.page = p;
  loadTenders();
  window.scrollTo({ top: 200, behavior: 'smooth' });
}

// ========== 项目详情页 ==========
async function renderDetail(id) {
  setNav('tenders');
  app.innerHTML = '<div class="loading"><span></span> 正在加载项目详情…</div>';
  let data;
  try {
    data = await api('/api/tenders/' + encodeURIComponent(id));
  } catch (e) {
    app.innerHTML = `<div class="empty"><div class="big">⚠️</div><div>${esc(e.message)}</div><a class="btn btn-ghost" href="./" style="margin-top:16px">返回列表</a></div>`;
    return;
  }
  const t = data.tender;
  const c = data.company;
  const pros = t.pros || [];
  const cons = t.cons || [];
  const related = data.related || [];

  app.innerHTML = `
    <div class="crumb"><a href="./">招标信息</a> / ${esc(t.category)} / 详情</div>
    <div class="detail-grid">
      <div class="detail-main">
        <div class="panel">
          <h1 class="detail-title">${esc(t.title)}</h1>
          <div class="badges">
            <span class="tag stage ${stageClass(t.stage)}">${esc(t.stage || '招标公告')}</span>
            <span class="tag sector-tag">${esc(t.sector || '建设工程')}</span>
            <span class="tag cat ${catClass(t.category)}">${esc(t.category)}</span>
            ${t.sourceName ? `<span class="tag src">${esc(t.sourceName)}</span>` : ''}
            ${isTodayPublished(t.publishDate) ? '<span class="tag today-mark">● 今日发布</span>' : ''}
            <span class="tag ${t.isDemo ? 'demo' : 'live'}">${t.isDemo ? '演示数据' : '已入库'}</span>
            <span class="tag">📍 ${esc(t.region)}</span>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <a class="btn btn-primary" href="${esc(t.originalUrl)}" target="_blank" rel="noopener">${t.isDemoLink ? '访问来源官网 ↗' : '查看原文 ↗'}</a>
            <button class="btn btn-ghost" onclick="copyLink('${esc(t.originalUrl)}')">复制原文链接</button>
          </div>
        </div>

        <div class="panel">
          <h2><span class="bar"></span>项目介绍</h2>
          <p class="intro-text">${esc(t.intro)}</p>
        </div>

        <div class="panel">
          <h2><span class="bar"></span>关键信息</h2>
          <div class="info-grid">
            <div class="info-item"><div class="k">预算金额</div><div class="v" style="color:var(--accent)">${esc(t.budget)}</div></div>
            <div class="info-item"><div class="k">招标 / 采购单位</div><div class="v">${esc(t.companyName)}</div></div>
            <div class="info-item"><div class="k">信息类型</div><div class="v">${esc(t.stage || '招标公告')}</div></div>
            <div class="info-item"><div class="k">所属类别</div><div class="v">${esc(t.category)}</div></div>
            <div class="info-item"><div class="k">所在地区</div><div class="v">${esc(t.region)}</div></div>
            <div class="info-item"><div class="k">发布日期</div><div class="v">${esc(t.publishDate)}</div></div>
            <div class="info-item"><div class="k">投标截止</div><div class="v">${esc(t.deadline)}</div></div>
            <div class="info-item"><div class="k">招标代理</div><div class="v">${esc(t.agency || '—')}</div></div>
            <div class="info-item"><div class="k">信息来源</div><div class="v">${esc(t.sourceName)}</div></div>
          </div>
        </div>

        <div class="panel">
          <h2><span class="bar"></span>投标利弊分析 <span style="font-size:12px;color:var(--ink-3);font-weight:400;margin-left:auto">仅供参考</span></h2>
          <div class="pros-cons">
            <div class="pc-box pros">
              <h3>✓ 有利因素</h3>
              <ul>${pros.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂无</li>'}</ul>
            </div>
            <div class="pc-box cons">
              <h3>! 风险提示</h3>
              <ul>${cons.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂无</li>'}</ul>
            </div>
          </div>
        </div>
      </div>

      <aside class="detail-side">
        <div class="panel">
          <h2><span class="bar"></span>招标单位</h2>
          ${c ? `
            <div class="company-card">
              <div class="company-avatar">${esc((c.short || c.name).slice(0, 1))}</div>
              <div class="info">
                <strong>${esc(c.short || c.name)}</strong>
                <span>${esc(c.type)} · ${esc(c.region)}</span>
              </div>
            </div>
            <p style="font-size:13px;color:var(--ink-2);margin:12px 0">${esc((c.intro || '').slice(0, 80))}${(c.intro || '').length > 80 ? '…' : ''}</p>
            <a class="btn btn-ghost btn-sm" href="#/company/${encodeURIComponent(c.id)}" style="width:100%">查看企业简介 →</a>
          ` : `<p style="color:var(--ink-3);font-size:13px;margin:0">该单位暂无详细档案，企业信息以公告原文为准。</p>`}
        </div>

        <div class="panel">
          <h2><span class="bar"></span>原文链接</h2>
          ${t.isDemoLink ? `<div class="notice" style="margin-top:0">此条为演示数据，下方链接指向来源官网首页，请在官网检索对应公告。</div>` : ''}
          <div class="original-link">
            <div>
              <div class="lbl">${t.isDemoLink ? '来源官网' : '发布于 ' + esc(t.sourceName)}</div>
              <div class="url">${esc(t.originalUrl)}</div>
            </div>
          </div>
          <a class="btn btn-primary btn-sm" href="${esc(t.originalUrl)}" target="_blank" rel="noopener" style="width:100%;margin-top:12px">${t.isDemoLink ? '访问来源官网 ↗' : '打开公告原文 ↗'}</a>
        </div>

        ${related.length ? `
        <div class="panel">
          <h2><span class="bar"></span>相关招标</h2>
          <div class="related-list">
            ${related.map((r) => `<div class="related-item"><a href="#/tender/${encodeURIComponent(r.id)}">${esc(r.title)}</a><div class="m">${esc(r.category)} · ${esc(r.publishDate)}</div></div>`).join('')}
          </div>
        </div>` : ''}
      </aside>
    </div>
  `;
  window.scrollTo(0, 0);
}

async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    alert('原文链接已复制');
  } catch (e) {
    prompt('请手动复制：', url);
  }
}

// ========== 企业列表 ==========
async function renderCompanies() {
  setNav('companies');
  app.innerHTML = '<div class="loading"><span></span> 正在加载企业库…</div>';
  const data = await api('/api/companies');
  app.innerHTML = `
    <section class="hero">
      <h1>企业库</h1>
      <p>招标 / 采购单位信息档案，涵盖企业背景、资质、信用与相关项目。</p>
    </section>
    <div class="searchbar">
      <input id="compKw" type="text" placeholder="搜索企业名称、行业、地区…" />
      <button onclick="searchCompanies()">搜索</button>
    </div>
    <div id="compList" class="source-grid"></div>
  `;
  document.getElementById('compKw').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchCompanies(); });
  renderCompCards(data.items);
}
function renderCompCards(items) {
  const box = document.getElementById('compList');
  if (!box) return;
  if (!items.length) { box.innerHTML = '<div class="empty">没有匹配的企业</div>'; return; }
  box.innerHTML = items.map((c) => `
    <div class="source-card">
      <div class="row1">
        <h3>${esc(c.short || c.name)}</h3>
        <span class="src-status ok">${esc(c.type)}</span>
      </div>
      <div class="focus">${esc(c.name)}</div>
      <div class="focus">${esc(c.industry)} · ${esc(c.region)}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px">
        <span class="src-priority">相关招标 ${c.projectCount} 条</span>
        <a class="btn btn-primary btn-sm" href="#/company/${encodeURIComponent(c.id)}">查看简介 →</a>
      </div>
    </div>
  `).join('');
}
async function searchCompanies() {
  const kw = document.getElementById('compKw').value.trim();
  const data = await api('/api/companies' + (kw ? '?keyword=' + encodeURIComponent(kw) : ''));
  renderCompCards(data.items);
}

// ========== 企业详情 ==========
async function renderCompany(id) {
  setNav('companies');
  app.innerHTML = '<div class="loading"><span></span> 正在加载企业简介…</div>';
  let data;
  try {
    data = await api('/api/companies/' + encodeURIComponent(id));
  } catch (e) {
    app.innerHTML = `<div class="empty"><div class="big">⚠️</div><div>${esc(e.message)}</div><a class="btn btn-ghost" href="#/companies" style="margin-top:16px">返回企业库</a></div>`;
    return;
  }
  const c = data.company;
  const projects = data.projects || [];
  app.innerHTML = `
    <div class="crumb"><a href="#/companies">企业库</a> / ${esc(c.short || c.name)}</div>
    <div class="comp-head">
      <div class="company-avatar">${esc((c.short || c.name).slice(0, 1))}</div>
      <div>
        <h1>${esc(c.name)}</h1>
        <div class="sub">${esc(c.type)} · ${esc(c.industry)} · ${esc(c.region)}</div>
      </div>
    </div>
    <div class="detail-grid" style="margin-top:18px">
      <div class="detail-main">
        <div class="panel">
          <h2><span class="bar"></span>企业简介</h2>
          <p class="intro-text">${esc(c.intro)}</p>
        </div>
        <div class="panel">
          <h2><span class="bar"></span>相关招标项目（${projects.length}）</h2>
          ${projects.length ? projects.map((p) => `
            <div class="project-row">
              <div>
                <a class="t" href="#/tender/${encodeURIComponent(p.id)}">${esc(p.title)}</a>
                <div class="meta">${esc(p.category)} · ${esc(p.region)} · ${esc(p.publishDate)} · 预算 ${esc(p.budget)} ${p.isDemo ? '· 演示' : ''}</div>
              </div>
              <a class="btn btn-ghost btn-sm" href="#/tender/${encodeURIComponent(p.id)}">详情</a>
            </div>
          `).join('') : '<p style="color:var(--ink-3);font-size:13px">暂无关联招标项目</p>'}
        </div>
      </div>
      <aside class="detail-side">
        <div class="panel">
          <h2><span class="bar"></span>基本信息</h2>
          <div class="info-grid" style="grid-template-columns:1fr">
            <div class="info-item"><div class="k">企业类型</div><div class="v">${esc(c.type)}</div></div>
            <div class="info-item"><div class="k">所在地区</div><div class="v">${esc(c.region)}</div></div>
            <div class="info-item"><div class="k">成立时间</div><div class="v">${esc(c.founded)}</div></div>
            <div class="info-item"><div class="k">注册资本</div><div class="v">${esc(c.capital)}</div></div>
            <div class="info-item"><div class="k">企业规模</div><div class="v">${esc(c.scale)}</div></div>
            <div class="info-item"><div class="k">联系方式</div><div class="v" style="font-size:12px">${esc(c.contact)}</div></div>
            <div class="info-item"><div class="k">地址</div><div class="v" style="font-size:12px">${esc(c.address)}</div></div>
          </div>
        </div>
        <div class="panel">
          <h2><span class="bar"></span>资质与信用</h2>
          <div class="qual-list">${(c.qualifications || []).map((q) => `<span class="qual">${esc(q)}</span>`).join('')}</div>
          <p style="font-size:13px;margin:14px 0 0"><span class="credit-ok">✓ ${esc(c.credit)}</span></p>
          <div class="risk-note" style="margin-top:12px">注意：${esc(c.riskNote)}</div>
        </div>
      </aside>
    </div>
  `;
  window.scrollTo(0, 0);
}

// ========== 数据源页 ==========
// ========== 信息库：按大区→省份组织的招标数据沉淀 ==========
async function renderLibrary() {
  setNav('library');
  app.innerHTML = '<div class="loading"><span></span> 正在加载信息库…</div>';
  const data = await api('/api/library');
  app.innerHTML = `
    <div class="crumb"><a href="./">首页</a> / 信息库</div>
    <section class="hero">
      <h1>招标信息库</h1>
      <p>全国招标信息沉淀，按大区与省份归档，点击地区即可筛选查看。</p>
      <div class="hero-links">
        <a href="map.html">🗺 中国地图视图 →</a>
      </div>
      <div class="hero-stats">
        <div class="stat"><b>${data.total}</b><span>条入库信息</span></div>
        <div class="stat"><b>${data.areas.length}</b><span>个大区</span></div>
        <div class="stat"><b>${data.areas.reduce((n, a) => n + a.provinces.length, 0)}</b><span>个省级地区</span></div>
      </div>
    </section>

    <div class="lib-toolbar lib-toolbar-view">
      <div class="tabs">
        <button id="libTabBoard" class="on" onclick="switchLibView('board')">🗺 板块视图</button>
        <button id="libTabList" onclick="switchLibView('list')">📋 列表视图</button>
      </div>
    </div>
    <div class="lib-toolbar">
      <input id="libSearch" type="text" placeholder="在信息库中搜索项目名称 / 关键词…" />
      <select id="libStage" onchange="filterLibrary()">
        <option value="全部">全部阶段</option>
        <option value="预公示">预公示</option>
        <option value="招标公告">招标公告</option>
        <option value="中标信息">中标信息</option>
      </select>
      <select id="libCategory" onchange="filterLibrary()">
        <option value="全部">全部类别</option>
        <option value="电力">电力</option>
        <option value="市政">市政</option>
        <option value="房屋建筑">房屋建筑</option>
      </select>
    </div>

    <div id="libBoard" class="lib-board"></div>
    <div id="libAreas" class="lib-areas" style="display:none"></div>
  `;
  const kwEl = document.getElementById('libSearch');
  let deb;
  kwEl.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(filterLibrary, 350); });
  _libAllAreas = data.areas;
  renderLibraryBoard(data.areas);
  renderLibraryAreas(data.areas);
  window.scrollTo(0, 0);
}

// 七大区板块（按地理方位排布，抽象示意，不涉及国界/省界绘制）
// 中国地图七大区示意色块（按地理方位拼接；台湾为中国一部分，南海诸岛以插图体现）
const AREA_SHAPES = {
  '西北': { d: 'M58,118 L132,72 L214,62 L250,98 L234,164 L194,204 L140,214 L80,184 Z', lx: 150, ly: 140, color: '#7c5cbf' },
  '华北': { d: 'M250,98 L340,64 L430,78 L452,128 L410,174 L340,180 L280,164 L234,164 Z', lx: 340, ly: 125, color: '#1f5fd6' },
  '东北': { d: 'M430,78 L512,58 L562,94 L556,154 L500,174 L452,128 Z', lx: 505, ly: 112, color: '#0e8f9e' },
  '华中': { d: 'M280,164 L340,180 L410,174 L426,234 L380,276 L330,340 L315,270 L285,220 Z', lx: 352, ly: 222, color: '#2e9e6b' },
  '华东': { d: 'M410,174 L452,128 L500,174 L516,234 L496,300 L440,314 L426,234 Z', lx: 466, ly: 225, color: '#e08a1e' },
  '西南': { d: 'M80,184 L140,214 L234,164 L280,164 L285,220 L315,270 L330,340 L275,400 L185,405 L120,350 L70,270 Z', lx: 205, ly: 290, color: '#c2417a' },
  '华南': { d: 'M330,340 L380,276 L426,234 L440,314 L496,300 L480,360 L425,395 L370,405 L275,400 Z', lx: 402, ly: 350, color: '#d9542b' },
};
let _libAllAreas = [];
let _libView = 'board';

function switchLibView(v) {
  _libView = v;
  const board = document.getElementById('libBoard');
  const areas = document.getElementById('libAreas');
  if (board) board.style.display = v === 'board' ? '' : 'none';
  if (areas) areas.style.display = v === 'list' ? '' : 'none';
  const tb = document.getElementById('libTabBoard'), tl = document.getElementById('libTabList');
  if (tb) tb.classList.toggle('on', v === 'board');
  if (tl) tl.classList.toggle('on', v === 'list');
}

function renderLibraryBoard(areas) {
  const box = document.getElementById('libBoard');
  if (!box) return;
  const map = {};
  areas.forEach((a) => { map[a.area] = a; });
  const order = ['西北', '华北', '东北', '华中', '华东', '西南', '华南'];
  // 七大区色块始终全部渲染，无数据的大区以浅灰显示，保证地图完整
  const paths = order.map((name) => {
    const a = map[name];
    const s = AREA_SHAPES[name];
    const total = a ? a.total : 0;
    const fill = total > 0 ? s.color : '#dfe5ee';
    return `<path class="map-area" id="maparea-${name}" d="${s.d}" fill="${fill}"
      onclick="openAreaBoard('${esc(name)}')">
      <title>${esc(name)} · ${total} 条</title></path>`;
  }).join('');
  // 区域文字标签
  const labels = order.map((name) => {
    const a = map[name];
    const s = AREA_SHAPES[name];
    const total = a ? a.total : 0;
    return `<g class="map-label" onclick="openAreaBoard('${esc(name)}')">
      <text x="${s.lx}" y="${s.ly}" class="ml-name">${esc(name)}</text>
      <text x="${s.lx}" y="${s.ly + 16}" class="ml-count">${total}条</text>
    </g>`;
  }).join('');
  box.innerHTML = `
    <div class="board-wrap">
      <div class="map-figure">
        <svg viewBox="0 0 620 470" class="china-map" preserveAspectRatio="xMidYMid meet" role="img" aria-label="中国七大区分布示意图">
          <g class="map-regions">${paths}</g>
          <g class="map-labels">${labels}</g>
          <!-- 台湾（中国的一部分，与华东同色系示意） -->
          <path class="map-island" d="M520,318 Q534,310 540,330 Q538,352 526,356 Q516,340 520,318 Z" fill="#e08a1e" onclick="openAreaBoard('华东')">
            <title>中国台湾</title></path>
          <text x="548" y="340" class="ml-island">台湾</text>
          <!-- 海南（属华南） -->
          <path class="map-island" d="M405,418 Q420,412 424,430 Q414,442 404,434 Z" fill="#d9542b" onclick="openAreaBoard('华南')">
            <title>海南</title></path>
          <!-- 南海诸岛插图 -->
          <g class="map-southsea">
            <rect x="520" y="392" width="86" height="62" rx="6" fill="#f7f9fc" stroke="#d5e3fb"/>
            <text x="563" y="408" class="ss-title">南海诸岛</text>
            <circle cx="540" cy="425" r="2" fill="#1f5fd6"/><circle cx="556" cy="432" r="2" fill="#1f5fd6"/>
            <circle cx="572" cy="424" r="2" fill="#1f5fd6"/><circle cx="588" cy="436" r="2" fill="#1f5fd6"/>
            <path d="M536,442 Q563,448 592,440" fill="none" stroke="#1f5fd6" stroke-width="1" stroke-dasharray="3 3"/>
          </g>
        </svg>
        <div class="map-caption">中国七大区分布示意 · 点击色块查看该地区招标信息</div>
      </div>
      <div class="board-detail" id="boardDetail">
        <div class="bd-empty">点击上方地图色块，查看该地区招标信息 ↓</div>
      </div>
    </div>
  `;
}

function openAreaBoard(name) {
  const a = (_libAllAreas || []).find((x) => x.area === name);
  const box = document.getElementById('boardDetail');
  if (!box) return;
  if (!a) { box.innerHTML = '<div class="bd-empty">该地区暂无数据</div>'; return; }
  // 高亮当前大区色块
  document.querySelectorAll('.map-area').forEach((p) => p.classList.remove('sel'));
  const active = document.getElementById('maparea-' + name);
  if (active) active.classList.add('sel');
  box.innerHTML = `
    <div class="bd-head"><b>${esc(name)}</b><span>共 ${a.total} 条 · ${a.provinces.length} 个地区</span></div>
    <div class="bd-provs">
      ${a.provinces.map((p) => `
        <div class="bd-prov">
          <div class="bd-prov-head" onclick="this.nextElementSibling.classList.toggle('open')">
            <span>${esc(p.name)}</span><span class="bd-prov-n">${p.total} 条 ▾</span>
          </div>
          <div class="bd-prov-body">
            ${(p.cities || []).map((c) => `
              <div class="lib-city">
                <div class="lib-city-head" onclick="this.nextElementSibling.classList.toggle('open')">
                  <span class="lib-city-name">◎ ${esc(c.name)}</span>
                  <span class="lib-city-count">${c.total} 条 ▾</span>
                </div>
                <div class="lib-city-body">
                  ${c.items.map((it) => `
                    <div class="lib-item">
                      <a href="#/tender/${encodeURIComponent(it.id)}">${esc(it.title)}</a>
                      <div class="lib-item-meta">
                        <span class="tag stage ${stageClass(it.stage)}">${esc(it.stage || '招标公告')}</span>
                        <span class="tag cat ${catClass(it.category)}">${esc(it.category)}</span>
                        ${isTodayPublished(it.publishDate) ? '<span class="tag today-mark">● 今日发布</span>' : ''}
                        <span>预算 ${esc(it.budget)}</span><span>${esc(it.publishDate)}</span>
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

let _libAreasCache = [];
function renderLibraryAreas(areas) {
  _libAreasCache = areas;
  const box = document.getElementById('libAreas');
  if (!box) return;
  if (!areas.length) { box.innerHTML = '<div class="empty">暂无数据</div>'; return; }
  const controls = `<div class="lib-controls">
    <button onclick="toggleAllLib(true)">全部展开</button>
    <button onclick="toggleAllLib(false)">全部收起</button>
  </div>`;
  box.innerHTML = controls + areas.map((a, ai) => {
    const stageBadges = Object.entries(a.byStage || {}).map(([k, v]) => `<span class="lib-mini">${esc(k)} ${v}</span>`).join('');
    const provs = a.provinces.map((p) => `
      <div class="lib-prov">
        <div class="lib-prov-head" onclick="toggleProv(this)">
          <span class="lib-prov-name">${esc(p.name)}</span>
          <span class="lib-prov-count">${p.total} 条 · ${(p.cities || []).length} 市</span>
          <span class="lib-prov-arrow">▾</span>
        </div>
        <div class="lib-prov-body" id="libprov-${CSS.escape(p.name)}">
          ${(p.cities || []).map((c) => `
            <div class="lib-city">
              <div class="lib-city-head" onclick="toggleCity(this)">
                <span class="lib-city-name">◎ ${esc(c.name)}</span>
                <span class="lib-city-count">${c.total} 条 ▾</span>
              </div>
              <div class="lib-city-body" id="libcity-${CSS.escape(p.name)}-${CSS.escape(c.name)}">
                ${c.items.map((it) => `
                  <div class="lib-item">
                    <a href="#/tender/${encodeURIComponent(it.id)}">${esc(it.title)}</a>
                    <div class="lib-item-meta">
                      <span class="tag stage ${stageClass(it.stage)}">${esc(it.stage || '招标公告')}</span>
                      <span class="tag cat ${catClass(it.category)}">${esc(it.category)}</span>
                      ${isTodayPublished(it.publishDate) ? '<span class="tag today-mark">● 今日发布</span>' : ''}
                      <span>预算 ${esc(it.budget)}</span><span>${esc(it.publishDate)}</span>
                      ${it.isDemo ? '<span class="tag demo">演示</span>' : ''}
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');
    return `
      <section class="lib-area ${ai === 0 ? 'open' : ''}">
        <div class="lib-area-head" onclick="toggleLibArea(this)">
          <h2><span class="area-badge">${esc(a.area)}</span><span class="lib-area-count">${a.total} 条</span></h2>
          <div class="lib-area-right">
            <div class="lib-stage-badges">${stageBadges}</div>
            <span class="lib-area-arrow">▾</span>
          </div>
        </div>
        <div class="lib-provs">${provs}</div>
      </section>
    `;
  }).join('');
}
function toggleLibArea(head) {
  head.parentElement.classList.toggle('open');
}
function toggleProv(head) {
  if (head && head.parentElement) head.parentElement.classList.toggle('open');
}
function toggleCity(head) {
  if (head && head.parentElement) head.parentElement.classList.toggle('open');
}
function toggleAllLib(open) {
  document.querySelectorAll('#libAreas .lib-area').forEach((a) => a.classList.toggle('open', open));
  document.querySelectorAll('#libAreas .lib-prov').forEach((p) => p.classList.toggle('open', open));
  document.querySelectorAll('#libAreas .lib-city').forEach((c) => c.classList.toggle('open', open));
}
function filterLibrary() {
  const kw = (document.getElementById('libSearch').value || '').trim().toLowerCase();
  const stage = document.getElementById('libStage').value;
  const category = document.getElementById('libCategory').value;
  // 从缓存的完整数据重新过滤
  api('/api/library').then((data) => {
    const areas = data.areas.map((a) => {
      const provinces = a.provinces.map((p) => {
        const cities = (p.cities || []).map((c) => {
          const items = (c.items || []).filter((it) => {
            if (stage !== '全部' && (it.stage || '招标公告') !== stage) return false;
            if (category !== '全部' && it.category !== category) return false;
            if (kw && !((it.title || '') + ' ' + (it.category || '') + ' ' + (it.companyName || '')).toLowerCase().includes(kw)) return false;
            return true;
          });
          return Object.assign({}, c, { items, total: items.length });
        }).filter((c) => c.items.length);
        return Object.assign({}, p, { cities, total: cities.reduce((n, c) => n + c.total, 0) });
      }).filter((p) => p.total > 0);
      return Object.assign({}, a, { provinces, total: provinces.reduce((n, p) => n + p.total, 0) });
    }).filter((a) => a.provinces.length);
    _libAllAreas = areas;
    renderLibraryBoard(areas);
    renderLibraryAreas(areas);
  });
}

async function renderSources() {
  setNav('sources');
  app.innerHTML = '<div class="loading"><span></span> 正在加载数据源…</div>';
  const data = await api('/api/sources');
  const stats = await api('/api/stats');
  const groups = SOURCE_GROUPS.map((g) => ({ label: g.label, items: data.sources.filter(g.match) })).filter((g) => g.items.length);
  const sourceCards = groups.map((g) => `
    <div class="src-group">
      <div class="src-group-title">${g.label}</div>
      <div class="source-grid">
        ${g.items.map((s) => `
          <div class="source-card">
            <div class="row1">
              <h3>${esc(s.name)}</h3>
              ${s.priority === 1 ? '<span class="src-status ok">重点</span>' : ''}
            </div>
            <div class="focus">${esc(s.focus)}</div>
            <div class="focus" style="font-size:12px;color:var(--ink-3)">覆盖 ${esc(s.region)}</div>
            <a class="src-url" href="${esc(s.url)}" target="_blank" rel="noopener">访问官网 ↗</a>
          </div>
        `).join('')}
      </div>
    </div>
  `).join('');
  app.innerHTML = `
    <section class="hero">
      <h1>追踪的数据源</h1>
      <p>重点锁定武汉市公共资源交易电子服务系统，覆盖湖北省及全国主流招采平台。</p>
      <div class="hero-stats">
        <div class="stat"><b>${data.sources.length}</b><span>个数据源</span></div>
        <div class="stat"><b>${data.sources.filter((s) => s.priority === 1).length}</b><span>个重点数据源</span></div>
      </div>
    </section>
    ${sourceCards}
    <div class="panel" style="margin-top:18px">
      <h2><span class="bar"></span>关注关键词</h2>
      <div class="keyword-tags">${(data.keywords || []).map((k) => `<span class="tag cat">${esc(k)}</span>`).join('')}</div>
    </div>
  `;
  window.scrollTo(0, 0);
}

// ========== Bidly 悬浮吉祥物：随机对话（含联系作者）==========
// 联系作者是其中随机一条（带可点击邮箱），其余为闲聊/引导语录
const BUDDY_CHATTER = [
  { text: '点在搜索框输入关键词，我帮你盯着最新公告～' },
  { text: '我每 30 分钟自动刷新一次招标信息哦！' },
  { text: '想收邮件提醒？点右上角「订阅提醒」就行 ✉️' },
  { text: '武汉、电力、市政、房建、智能化……我都盯着呢 👀' },
  { text: '别错过好项目，把关键词订阅起来吧！' },
  { text: '点「信息库」可以按地区慢慢逛～' },
  { text: '今天也要中标呀！💪' },
  { text: '拖拽我可以换位置，别嫌我挡路哈～' },
  { text: '搜索支持项目名、企业名、关键词，随便搜～' },
  { text: '想看今天新发布的？点一下「今日发布」标记就行。' },
  { text: '建设工程、政府采购两大分类，点「类别」能展开细类。' },
  { text: '邮件提醒每月免费，订阅了就等着收好消息吧 📬' },
  { text: '我可是会眨眼的哦，你发现了吗？😉' },
  { text: '公告详情有原文链接，点进去看权威信息～' },
  { text: '数据来自公共资源交易网，公开可追溯，放心看。' },
  { text: '慢慢逛，不着急，好项目跑不了 😊' },
  { text: '有问题或合作？联系作者：', mail: '3047512054@qq.com', tip: '点击邮箱可直接发邮件 ✉️' },
];
// 吉祥物表情库：每次点击随机换一张脸（眼睛+嘴巴+腮红）
const BUDDY_FACES = [
  // 开心（默认）
  '<circle class="buddy-eye" cx="41" cy="49" r="3.2" fill="#1f5fd6"/><circle class="buddy-eye" cx="59" cy="49" r="3.2" fill="#1f5fd6"/><path d="M42 57q8 7 16 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><circle cx="36" cy="55" r="2.4" fill="#ff9aa2"/><circle cx="64" cy="55" r="2.4" fill="#ff9aa2"/>',
  // 眨眼卖萌
  '<path d="M38 49q3 3 6 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><circle cx="59" cy="49" r="3.2" fill="#1f5fd6"/><path d="M43 57q7 6 14 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><circle cx="36" cy="55" r="2.6" fill="#ff9aa2"/><circle cx="64" cy="55" r="2.6" fill="#ff9aa2"/>',
  // 惊喜
  '<circle cx="41" cy="48" r="4.2" fill="#1f5fd6"/><circle cx="59" cy="48" r="4.2" fill="#1f5fd6"/><circle cx="50" cy="58" r="4" fill="#1f5fd6"/>',
  // 眯眼微笑
  '<path d="M38 48q3 -3 6 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><path d="M56 48q3 -3 6 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><path d="M43 56q7 7 14 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><circle cx="36" cy="55" r="2.4" fill="#ff9aa2"/><circle cx="64" cy="55" r="2.4" fill="#ff9aa2"/>',
  // 酷（墨镜）
  '<rect x="35" y="45" width="12" height="8" rx="3" fill="#1f5fd6"/><rect x="53" y="45" width="12" height="8" rx="3" fill="#1f5fd6"/><path d="M47 48h6" stroke="#1f5fd6" stroke-width="2.6"/><path d="M44 59q6 4 12 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/>',
  // 困/打盹
  '<path d="M38 49q3 3 6 0" fill="none" stroke="#1f5fd6" stroke-width="2.4" stroke-linecap="round"/><path d="M56 49q3 3 6 0" fill="none" stroke="#1f5fd6" stroke-width="2.4" stroke-linecap="round"/><ellipse cx="50" cy="58" rx="2.6" ry="3" fill="#1f5fd6"/>',
  // 吐舌调皮
  '<circle cx="41" cy="49" r="3.2" fill="#1f5fd6"/><circle cx="59" cy="49" r="3.2" fill="#1f5fd6"/><path d="M43 56q7 6 14 0" fill="none" stroke="#1f5fd6" stroke-width="2.6" stroke-linecap="round"/><ellipse cx="50" cy="61" rx="2.4" ry="3.4" fill="#ff6b81"/>',
];
let buddyFaceIndex = -1;
function switchBuddyFace() {
  const face = document.getElementById('buddyFace');
  if (!face) return;
  let i = Math.floor(Math.random() * BUDDY_FACES.length);
  if (i === buddyFaceIndex) i = (i + 1) % BUDDY_FACES.length;
  buddyFaceIndex = i;
  face.innerHTML = BUDDY_FACES[i];
}
let buddyIndex = -1;
function pokeBuddy() {
  if (buddyDragged) return; // 刚才是拖拽，不当作点击
  const panel = document.getElementById('buddyPanel');
  const body = document.getElementById('buddyPanelBody');
  const fab = document.getElementById('buddyFab');
  if (!panel || !body) return;
  // 随机不重复的一条
  let i = Math.floor(Math.random() * BUDDY_CHATTER.length);
  if (i === buddyIndex) i = (i + 1) % BUDDY_CHATTER.length;
  buddyIndex = i;
  const msg = BUDDY_CHATTER[i];
  body.innerHTML = '<div class="buddy-panel-text">' + esc(msg.text) + '</div>'
    + (msg.mail
      ? '<a class="buddy-panel-mail" href="mailto:' + esc(msg.mail) + '">' + esc(msg.mail) + '</a>'
        + '<div class="buddy-panel-tip">' + esc(msg.tip || '') + '</div>'
      : '');
  panel.classList.remove('show');
  void panel.offsetWidth;
  panel.classList.add('show');
  switchBuddyFace(); // 每次点击随机换表情
  if (fab) {
    fab.classList.remove('poke');
    void fab.offsetWidth;
    fab.classList.add('poke');
    clearTimeout(fab._t);
    fab._t = setTimeout(() => fab.classList.remove('poke'), 500);
  }
}
// 关闭按钮彻底隐藏整个挂件（本次会话内不再出现）
function closeBuddyPanel(e) {
  if (e) { e.stopPropagation(); }
  const panel = document.getElementById('buddyPanel');
  if (panel) panel.classList.remove('show'); // 只关对话框，保留吉祥物
}
// 点页面别处收起面板（但不关闭挂件）
document.addEventListener('click', (e) => {
  const box = document.getElementById('buddyFloat');
  const panel = document.getElementById('buddyPanel');
  if (box && panel && !box.contains(e.target)) panel.classList.remove('show');
});
// ========== 吉祥物拖拽移动 ==========
let buddyDragged = false;   // 本次是否发生了拖拽（用于抑制点击）
function initBuddyDrag() {
  const box = document.getElementById('buddyFloat');
  const fab = document.getElementById('buddyFab');
  if (!box || !fab) return;
  // 恢复上次保存的位置（translate 偏移）
  try {
    const saved = JSON.parse(localStorage.getItem('bidly_buddy_pos') || 'null');
    if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
      box.style.transform = 'translate(' + saved.x + 'px,' + saved.y + 'px)';
    }
  } catch (e) {}

  let startX = 0, startY = 0, baseX = 0, baseY = 0, moved = false, active = false;
  const getOffset = () => {
    const t = box.style.transform || '';
    const m = t.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : { x: 0, y: 0 };
  };
  const onDown = (e) => {
    active = true; moved = false;
    const p = e.touches ? e.touches[0] : e;
    startX = p.clientX; startY = p.clientY;
    const off = getOffset(); baseX = off.x; baseY = off.y;
    fab.classList.add('dragging');
  };
  const onMove = (e) => {
    if (!active) return;
    const p = e.touches ? e.touches[0] : e;
    let dx = baseX + (p.clientX - startX);
    let dy = baseY + (p.clientY - startY);
    // 限制在视口内：估算挂件尺寸，避免拖出界
    const rect = box.getBoundingClientRect();
    const curOff = getOffset();
    const hintX = rect.left - curOff.x; // 未偏移时的左边界基准
    const hintY = rect.top - curOff.y;
    const maxX = Math.max(0, window.innerWidth - (rect.width + hintX) - 8);
    const minX = -hintX + 8;
    const maxY = Math.max(0, window.innerHeight - (rect.height + hintY) - 8);
    const minY = -hintY + 8;
    dx = Math.min(maxX, Math.max(minX, dx));
    dy = Math.min(maxY, Math.max(minY, dy));
    if (Math.abs(p.clientX - startX) > 6 || Math.abs(p.clientY - startY) > 6) moved = true;
    box.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    if (e.cancelable) e.preventDefault();
  };
  const onUp = () => {
    if (!active) return;
    active = false;
    fab.classList.remove('dragging');
    if (moved) {
      buddyDragged = true; // 抑制随后的 click
      try { localStorage.setItem('bidly_buddy_pos', JSON.stringify(getOffset())); } catch (e) {}
    }
    setTimeout(() => { buddyDragged = false; }, 80);
  };
  fab.addEventListener('mousedown', onDown);
  fab.addEventListener('touchstart', onDown, { passive: true });
  window.addEventListener('mousemove', onMove);
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('mouseup', onUp);
  window.addEventListener('touchend', onUp);
}
// 页面就绪后初始化拖拽
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initBuddyDrag);
} else { initBuddyDrag(); }

// ========== 邮件订阅（云数据库 + 定时邮件）==========
let WB_CLOUD = null;
function getCloud() {
  if (WB_CLOUD) return WB_CLOUD;
  const cfg = window.WB_CLOUD_CONFIG;
  if (!cfg || !window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) return null;
  WB_CLOUD = window.WorkBuddyCloud.createWorkBuddyCloud({
    endpoint: cfg.endpoint,
    publishableKey: cfg.publishableKey,
  });
  return WB_CLOUD;
}

async function renderSubscriptions() {
  const statusEl = document.getElementById('subStatus');
  if (statusEl) statusEl.textContent = '订阅信息保存在云端，只有你能看到。我们不会发送任何营销邮件。';
}

async function addSubscription() {
  const emailInput = document.getElementById('subEmailInput');
  const kwInput = document.getElementById('subKwInput');
  const email = (emailInput && emailInput.value || '').trim();
  const keywords = (kwInput && kwInput.value || '').trim();
  const statusEl = document.getElementById('subStatus');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert('请输入有效的邮箱地址'); return; }
  if (!keywords) { alert('请至少输入一个关键词'); return; }

  const cloud = getCloud();
  if (!cloud) {
    if (statusEl) statusEl.textContent = '云服务加载中或不可用，请稍后重试或刷新页面。';
    return;
  }
  if (statusEl) statusEl.textContent = '正在订阅…';
  try {
    const { data, error } = await cloud.database.rpc('subscribe_email', { p_email: email, p_keywords: keywords });
    if (error) throw error;
    if (statusEl) statusEl.textContent = '✓ 订阅成功！网站每 30 分钟更新一次，匹配「' + esc(keywords) + '」的新公告会实时发邮件到 ' + esc(email);
    if (emailInput) emailInput.value = '';
    if (kwInput) kwInput.value = '';
  } catch (e) {
    if (statusEl) statusEl.textContent = '订阅失败：' + (e && e.message ? e.message : '请稍后重试');
  }
}

function openSubscribe() {
  const o = document.getElementById('subOverlay');
  if (o) { o.classList.add('open'); renderSubscriptions(); }
}
function closeSubscribe() {
  const o = document.getElementById('subOverlay');
  if (o) o.classList.remove('open');
}

// ========== 手动抓取（实时更新）==========
async function refreshCrawl() {
  const btn = document.getElementById('refreshBtn');
  if (!btn || btn.disabled) return;
  if (!API_LIVE) {
    return;
    return;
  }
  btn.disabled = true; btn.classList.add('loading');
  const orig = btn.innerHTML; btn.innerHTML = '<span class="refresh-icon">↻</span> 抓取中…';
  try {
    const r = await api('/api/crawl', { method: 'POST' });
    alert(`抓取完成：成功 ${r.successCount} 个来源，新增/更新 ${r.addedCount} 条，当前实时数据 ${r.liveCount} 条。`);
    state.page = 1;
    await renderHome();
  } catch (e) {
    alert('抓取失败：' + e.message);
  } finally {
    btn.disabled = false; btn.classList.remove('loading'); btn.innerHTML = orig;
  }
}

// ========== 路由 ==========
function updateBackBtn(hash) {
  const btn = document.getElementById('backBtn');
  if (!btn) return;
  const isHome = hash === '/' || hash === '';
  btn.style.display = isHome ? 'none' : '';
}
function goBack() {
  // 有历史记录则回退，否则回首页
  if (window.history.length > 1) window.history.back();
  else location.hash = '#/';
}
function router() {
  const hash = location.hash.replace(/^#/, '') || '/';
  updateBackBtn(hash);
  if (hash.startsWith('/tender/')) {
    renderDetail(decodeURIComponent(hash.slice('/tender/'.length)));
  } else if (hash.startsWith('/company/')) {
    renderCompany(decodeURIComponent(hash.slice('/company/'.length)));
  } else if (hash === '/companies') {
    renderCompanies();
  } else if (hash === '/library') {
    renderLibrary();
  } else if (hash === '/sources') {
    renderSources();
  } else {
    renderHome();
  }
}

window.addEventListener('hashchange', router);
document.addEventListener('DOMContentLoaded', async () => {
  await detectApi();
  const subInput = document.getElementById('subKwInput');
  if (subInput) subInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addSubscription(); });
  router();
  api('/api/stats').then((s) => {
    const meta = document.getElementById('footerMeta');
    if (meta) meta.textContent = `数据来源：公共资源交易网 / 政府采购网等 · 共 ${s.total} 条信息`;
  }).catch(() => {});
});
