// 招标信息雷达 - 后端服务
// 原生 Node HTTP，无第三方依赖；单端口同时提供静态页面与 REST API
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const crawler = require('./lib/crawler');
const config = require('./lib/config');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

// 读取 JSON 请求体
function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => { buf += c; if (buf.length > 100000) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => {
      if (!buf) return resolve({});
      try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  // 前端使用 history 路由时，未知路径回退到 index.html
  let filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function parseQuery(url) {
  const out = {};
  url.searchParams.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

function matchTender(t, q) {
  if (q.keyword) {
    const kw = q.keyword.toLowerCase();
    const hay = [t.title, t.companyName, t.intro, (t.tags || []).join(' ')].join(' ').toLowerCase();
    if (!hay.includes(kw)) return false;
  }
  if (q.sector && q.sector !== '全部' && (t.sector || '建设工程') !== q.sector) return false;
  if (q.category && q.category !== '全部' && t.category !== q.category) return false;
  if (q.stage && q.stage !== '全部' && t.stage !== q.stage) return false;
  if (q.region && q.region !== '全部' && !regionHit((t.region || '') + ' ' + (t.city || '') + ' ' + (t.title || ''), q.region)) return false;
  if (q.source && q.source !== '全部' && t.sourceId !== q.source) return false;
  if (q.dateFrom && (!t.publishDate || t.publishDate < q.dateFrom)) return false;
  if (q.dateTo && (!t.publishDate || t.publishDate > q.dateTo)) return false;
  return true;
}

// 地区匹配：省份（含下辖城市）或城市关键词
function regionHit(region, val) {
  region = region || '';
  if (val === '湖北省') return region.indexOf('湖北') >= 0;
  if (val === '武汉市' || val === '武汉地区') return /武汉|江岸区|江汉区|硚口区|汉阳区|武昌区|青山区|洪山区|东西湖|汉南|蔡甸|江夏|黄陂|新洲|东湖高新|长江新区/.test(region);
  if (val === '省外') return !/湖北|武汉|江苏|浙江|安徽|上海|山东|福建|江西|广东|北京/.test(region) && region !== '其他';
  return region.indexOf(val) >= 0;
}

function sortTenders(list, sort) {
  const arr = list.slice();
  if (sort === 'budget') {
    const val = (b) => {
      const m = String(b || '').match(/([0-9.]+)\s*(亿元|万元)/);
      if (!m) return 0;
      return parseFloat(m[1]) * (m[2] === '亿元' ? 10000 : 1);
    };
    arr.sort((a, b) => val(b.budget) - val(a.budget));
  } else if (sort === 'company') {
    arr.sort((a, b) => (a.companyName || '').localeCompare(b.companyName || '', 'zh'));
  } else {
    arr.sort((a, b) => String(b.publishDate).localeCompare(String(a.publishDate)));
  }
  return arr;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    // ===== API =====
    if (p.startsWith('/api/')) {
      const s = store.load();

      if (p === '/api/tenders' && req.method === 'GET') {
        const q = parseQuery(url);
        let list = s.tenders.filter((t) => matchTender(t, q));
        list = sortTenders(list, q.sort || 'date');
        const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(q.pageSize || '12', 10) || 12));
        const total = list.length;
        const items = list.slice((page - 1) * pageSize, page * pageSize);
        return json(res, 200, {
          total,
          page,
          pageSize,
          pages: Math.ceil(total / pageSize),
          items: items.map((t) => ({
            id: t.id,
            title: t.title,
            companyName: t.companyName,
            companyId: t.companyId || null,
            category: t.category,
            region: t.region,
            budget: t.budget,
            publishDate: t.publishDate,
            sourceName: t.sourceName,
            sourceId: t.sourceId,
            tags: t.tags,
            isDemo: !!t.isDemo,
          })),
        });
      }

      if (p.startsWith('/api/tenders/') && req.method === 'GET') {
        const id = decodeURIComponent(p.slice('/api/tenders/'.length));
        const t = s.tenders.find((x) => x.id === id);
        if (!t) return json(res, 404, { error: '未找到该招标信息' });
        const company = t.companyId ? s.companies.find((c) => c.id === t.companyId) : null;
        const related = s.tenders
          .filter((x) => x.id !== t.id && (x.category === t.category || x.companyName === t.companyName))
          .slice(0, 4)
          .map((x) => ({ id: x.id, title: x.title, category: x.category, publishDate: x.publishDate, isDemo: !!x.isDemo }));
        return json(res, 200, { tender: t, company, related });
      }

      if (p === '/api/companies' && req.method === 'GET') {
        const q = parseQuery(url);
        let list = s.companies.slice();
        if (q.keyword) {
          const kw = q.keyword.toLowerCase();
          list = list.filter((c) => [c.name, c.short, c.industry, c.region].join(' ').toLowerCase().includes(kw));
        }
        return json(res, 200, {
          total: list.length,
          items: list.map((c) => ({
            id: c.id,
            name: c.name,
            short: c.short,
            type: c.type,
            region: c.region,
            industry: c.industry,
            projectCount: s.tenders.filter((t) => t.companyName === c.name).length,
          })),
        });
      }

      if (p.startsWith('/api/companies/') && req.method === 'GET') {
        const id = decodeURIComponent(p.slice('/api/companies/'.length));
        const c = s.companies.find((x) => x.id === id);
        if (!c) return json(res, 404, { error: '未找到该公司' });
        const projects = s.tenders
          .filter((t) => t.companyName === c.name)
          .map((t) => ({
            id: t.id,
            title: t.title,
            category: t.category,
            budget: t.budget,
            publishDate: t.publishDate,
            region: t.region,
            isDemo: !!t.isDemo,
          }));
        return json(res, 200, { company: c, projects });
      }

      if (p === '/api/sources' && req.method === 'GET') {
        return json(res, 200, { sources: s.sources || [], lastCrawlAt: s.lastCrawlAt, keywords: s.keywords });
      }

      // 关键词订阅（微信提醒）
      const subscription = require('./lib/subscription');
      if (p === '/api/subscribe' && req.method === 'GET') {
        return json(res, 200, { ok: true, keywords: subscription.listKeywords() });
      }
      if (p === '/api/subscribe' && req.method === 'POST') {
        const body = await readBody(req);
        const r = subscription.addKeyword(body.keyword || body.kw || '');
        return json(res, r.ok ? 200 : 400, r);
      }
      if (p === '/api/subscribe' && req.method === 'DELETE') {
        const body = await readBody(req);
        const r = subscription.removeKeyword(body.keyword || body.kw || '');
        return json(res, 200, r);
      }
      // 推送配置状态（不返回 key 本身，仅是否已配置）
      if (p === '/api/push/status' && req.method === 'GET') {
        const key = require('./lib/push').getSendKey();
        return json(res, 200, { configured: !!key });
      }

      // 发送测试邮件到指定邮箱（免授权码通道，带真实招标数据）
      if (p === '/api/test-smtp' && req.method === 'POST') {
        const body = await readBody(req);
        const to = String(body.to || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json(res, 400, { ok: false, error: '请填写有效的收件邮箱' });
        const sample = (s.tenders || []).filter((t) => !t.isDemo).slice(0, 3);
        const r = await require('./lib/mail').sendTest(to, sample);
        return json(res, r.ok ? 200 : 400, r);
      }

      // 信息库：按大区 → 省份聚合的招标数据概览
      if (p === '/api/library' && req.method === 'GET') {
        const tree = require('./lib/seed').buildLibraryTree(s.tenders);
        return json(res, 200, {
          total: tree.total,
          areas: tree.areas,
          lastCrawlAt: s.lastCrawlAt,
          liveCount: s.tenders.filter((t) => !t.isDemo).length,
        });
      }

      if (p === '/api/stats' && req.method === 'GET') {
        const byCategory = {};
        const byRegion = {};
        s.tenders.forEach((t) => {
          byCategory[t.category] = (byCategory[t.category] || 0) + 1;
          byRegion[t.region] = (byRegion[t.region] || 0) + 1;
        });
        return json(res, 200, {
          total: s.tenders.length,
          liveCount: s.tenders.filter((t) => !t.isDemo).length,
          demoCount: s.tenders.filter((t) => t.isDemo).length,
          byCategory,
          byRegion,
          companyCount: s.companies.length,
          sourceCount: (s.sources || []).length,
          lastCrawlAt: s.lastCrawlAt,
          mode: s.mode || 'demo',
        });
      }

      if (p === '/api/crawl' && req.method === 'POST') {
        // 走完整流程：同步订阅者 → 抓取 → 导出 data.js → 发邮件（与 12:00/20:00 定时器一致）
        const result = await crawler.scheduledCrawl();
        return json(res, 200, { ok: true, ...result });
      }

      if (p === '/api/crawl/status' && req.method === 'GET') {
        return json(res, 200, {
          autoCrawl: config.autoCrawl,
          crawlTime: config.crawlTime,
          intervalMinutes: config.crawlIntervalMinutes,
          lastCrawlAt: s.lastCrawlAt,
          official: {
            taizhou: { enabled: config.official.taizhou.enabled, configured: !!config.official.taizhou.appKey },
          },
          thirdParty: { enabled: config.thirdParty.enabled, configured: !!config.thirdParty.appKey },
        });
      }

      if (p === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, time: new Date().toISOString() });
      }

      return json(res, 404, { error: '接口不存在' });
    }

    // ===== 静态页面 =====
    serveStatic(req, res, p);
  } catch (e) {
    console.error('[server] 请求处理异常', p, e);
    if (p.startsWith('/api/')) return json(res, 500, { error: '服务器内部错误', detail: e.message });
    res.writeHead(500);
    res.end('Internal error');
  }
});

server.listen(PORT, '::', () => {
  // 绑定 IPv6 通配地址：同时接受 IPv4(127.0.0.1) 与 IPv6(::1)，
  // 避免面板用 localhost 走 ::1 探测时连不上导致超时
  console.log(`[server] Bidly 启动: http://[::]:${PORT}`);
  // 自动抓取由配置控制：线上默认开启（config.autoCrawl=true），
  // 且延迟到服务就绪后触发，不影响启动探测。
  if (config.autoCrawl) {
    console.log(`[server] 定时抓取已启用，每天 ${config.crawlTime}`);
    crawler.startScheduler(config.crawlIntervalMinutes, config.crawlTime);
  } else {
    console.log('[server] 自动抓取未启用（按需手动触发，AUTO_CRAWL=1 开启）');
  }
});
