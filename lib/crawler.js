// 招标信息抓取器：尽力抓取主流公开网站，失败或无结果时降级到种子数据
// 说明：政府网站普遍存在反爬/JS 渲染，抓取成功率不保证；界面会区分「实时抓取」与「演示数据」
const store = require('./store');
const { SOURCES, KEYWORDS, detectStage } = require('./seed');
const official = require('./official');
const config = require('./config');

// 合规抓取：使用透明的爬虫标识（不伪装普通浏览器），仅访问公开页面/公开接口，低频抓取。
const UA = 'BidlyTenderBot/1.0 (public tender info aggregator; low-frequency; contact: local-admin)';

const FETCH_TIMEOUT = 7000;
const MAX_PER_SOURCE = 12;

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, ''));
}

function toAbsolute(base, href) {
  try {
    return new URL(href, base).toString();
  } catch (e) {
    return href;
  }
}

function extractBudget(text) {
  const m = String(text).match(/(?:预算金额|预算|最高限价|控制价)[^0-9]{0,10}([0-9.]+)\s*(亿元|万元)/);
  if (m) return m[1] + m[2];
  const m2 = String(text).match(/([0-9.]+)\s*(亿元|万元)/);
  return m2 ? m2[1] + m2[2] : '—';
}

function extractDate(text) {
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  // 提取所有日期，取「不晚于今天」中最近的一个作为发布日期。
  // 避免把标题里的「2027年度」服务期或未来截止时间误当成发布日期。
  const re = /(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/g;
  let m;
  const valid = [];
  while ((m = re.exec(String(text))) !== null) {
    const d = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    // 基本合法性校验（月1-12、日1-31）且不晚于今天
    const mm = +m[2], dd = +m[3];
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) continue;
    if (d <= todayStr) valid.push(d);
  }
  if (!valid.length) return todayStr; // 无合法历史日期 → 回退为抓取当天
  valid.sort();
  return valid[valid.length - 1]; // 取最近的一个历史日期
}

function hitKeyword(text) {
  const base = ['招标', '采购', '公告', '中标', '施工'];
  const hasBiz = KEYWORDS.some((k) => text.includes(k));
  const hasTender = base.some((k) => text.includes(k));
  if (!hasBiz || !hasTender) return false;
  // 仅排除明确的非招标信息：招租/产权/更正/终止流标；保留招标公告、招标意向、中标信息
  if (/招租|出租|租赁|转让|拍卖|挂牌|更正公告|变更公告|澄清|答疑|流标|废标|终止/.test(text)) {
    return false;
  }
  return true;
}

// 解析 HTML 中的公告链接（通用启发式，适配大多数列表页结构）
function parseList(html, baseUrl) {
  const items = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  const seen = new Set();
  while ((m = re.exec(html)) !== null && items.length < MAX_PER_SOURCE) {
    const href = m[1];
    let title = stripTags(m[2]);
    // 去掉标题尾部混入的日期（如 "…招标公告 12-03" / "… 2026-12-16"）
    title = title.replace(/\s*(?:20\d{2}[-/年.])?\d{1,2}[-/月.]\d{1,2}日?\s*$/, '').trim();
    // 去掉解析残留的属性片段（如 "…公告">…公告"）
    title = title.replace(/["'][>].*$/, '').trim();
    if (!title || title.length < 8 || title.length > 120) continue;
    if (!hitKeyword(title)) continue;
    const url = toAbsolute(baseUrl, href);
    if (seen.has(url)) continue;
    seen.add(url);
    // 抓取周围的上下文片段，尝试提取日期与预算
    const ctx = stripTags(html.slice(Math.max(0, m.index - 120), m.index + 400));
    items.push({
      title,
      originalUrl: url,
      publishDate: extractDate(ctx),
      budget: extractBudget(ctx),
      sourceText: ctx,
    });
  }
  return items;
}

async function fetchSource(src, keyword) {
  const url = src.searchUrl.includes('{kw}')
    ? src.searchUrl.replace('{kw}', encodeURIComponent(keyword))
    : src.searchUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-CN,zh;q=0.9' },
      signal: controller.signal,
      redirect: 'follow',
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const html = await res.text();
    const items = parseList(html, url);
    return { ok: true, items, url };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, error: e.message, url };
  }
}

function buildTender(item, src, keyword) {
  const text = item.title + ' ' + item.sourceText;
  const category = store.detectCategory(text);
  let region = store.detectRegion(text);
  // 标题无法识别具体省份时，用来源站名兜底，避免出现笼统的「省外/其他」
  if (region === '省外' || region === '其他') {
    region = store.regionFromSource(src.name) || region;
  }
  const analysis = store.analyze(item.title + ' ' + text.slice(0, 200), item.budget);
  return {
    title: item.title,
    companyName: '详见原文公告',
    agency: '—',
    stage: detectStage(text),
    category,
    sector: store.detectSector(text + ' ' + (src.name || '')),
    region,
    city: region === '湖北省武汉市' ? '武汉市' : region,
    budget: item.budget,
    publishDate: item.publishDate,
    deadline: '详见原文',
    sourceId: src.id,
    sourceName: src.name,
    originalUrl: item.originalUrl,
    tags: [keyword, src.short],
    intro: analysis.intro,
    pros: analysis.pros,
    cons: analysis.cons,
    keyword,
  };
}

async function runCrawl() {
  const s = store.load();
  // 清理上一轮实时抓取的条目，避免过期/噪音数据累积；演示数据保留作为降级底座
  const before = s.tenders.length;
  s.tenders = s.tenders.filter((t) => t.isDemo);
  const cleared = before - s.tenders.length;
  const log = [];
  let successCount = 0;
  let addedCount = 0;
  const keywords = ['电力', '市政', '房屋建筑'];
  console.log('[crawler] 清理旧实时条目 ' + cleared + ' 条');

  console.log('[crawler] 开始抓取，时间：' + new Date().toISOString());

  // ===== 第一优先级：武汉官方公开栏目 =====
  const wuhan = require('./wuhan');
  const officialResults = await Promise.all([
    wuhan.fetchWuhanWeb(),                // 武汉市公共资源交易电子服务系统（重点）
    official.fetchThirdParty(),           // 第三方聚合（需凭据）
  ]);
  for (const r of officialResults) {
    if (r.skipped) continue;
    if (r.ok && r.items.length) {
      r.items.forEach((t) => { store.upsertTender(t); addedCount++; });
      successCount++;
      log.push({ source: r.items[0].sourceName, status: 'ok', count: r.items.length, at: new Date().toISOString() });
    } else if (!r.ok) {
      log.push({ source: '官方数据接口', status: 'degraded', error: r.error || '调用失败', at: new Date().toISOString() });
    }
  }
  // 分层抓取：湖北/武汉本地源用全部关键词重点抓；其他外省站只用 1 个宽泛关键词作补充
  const isFocus = (src) => /湖北|武汉|宜昌|襄阳/.test(src.region || '')
    || ['ccgp', 'ccgp-js'].indexOf(src.id) >= 0;
  const tasks = [];
  for (const src of SOURCES) {
    const kws = isFocus(src) ? keywords : ['招标']; // 外省站只抓 1 个词，降低权重
    for (const kw of kws) {
      tasks.push(fetchSource(src, kw).then((r) => ({ src, kw, r })));
    }
  }
  const results = await Promise.all(tasks);

  // 按来源聚合
  for (const src of SOURCES) {
    let sourceItems = [];
    let lastError = '';
    for (const { src: s2, kw, r } of results) {
      if (s2.id !== src.id) continue;
      if (r.ok && r.items.length) {
        sourceItems.push(...r.items.map((it) => buildTender(it, src, kw)));
      } else if (!r.ok) {
        lastError = r.error;
      }
    }
    // 按链接去重
    const uniq = [];
    const seen = new Set();
    for (const t of sourceItems) {
      if (seen.has(t.originalUrl)) continue;
      seen.add(t.originalUrl);
      uniq.push(t);
    }
    if (uniq.length) {
      // 武汉版：武汉官方栏目为主，其余补充源每源最多 3 条
      const cap = 3;
      uniq.slice(0, cap).forEach((t) => {
        store.upsertTender(t);
        addedCount++;
      });
      successCount++;
      log.push({ source: src.name, status: 'ok', count: uniq.length, at: new Date().toISOString() });
    } else {
      log.push({
        source: src.name,
        status: lastError ? 'degraded' : 'empty',
        error: lastError || '未匹配到关键词条目',
        at: new Date().toISOString(),
      });
    }
  }

  // 更新来源状态
  s.sources = SOURCES.map((src) => {
    const entry = log.find((l) => l.source === src.name);
    return Object.assign({}, src, {
      status: entry ? entry.status : 'degraded',
      lastCount: entry && entry.count ? entry.count : 0,
      lastError: entry && entry.error ? entry.error : null,
    });
  });
  s.lastCrawlAt = new Date().toISOString();
  s.liveCount = s.tenders.filter((t) => !t.isDemo).length;
  s.demoCount = s.tenders.filter((t) => t.isDemo).length;
  s.mode = s.liveCount > 0 ? 'mixed' : 'demo';
  store.persist();
  store.saveLog(log);
  console.log(`[crawler] 完成：成功来源 ${successCount}/${SOURCES.length}，新增/更新 ${addedCount} 条，实时条目 ${s.liveCount}`);
  return { successCount, addedCount, liveCount: s.liveCount, log };
}

let lastRunPromise = null;
function scheduledCrawl() {
  // 避免上一轮未结束时重复执行
  if (lastRunPromise && !lastRunPromise.__done) return lastRunPromise;
  // 完整流程：同步订阅者 → 抓取 → 导出 data.js → 发邮件
  // （发布网站仍由平台 automation 负责；这里保证数据与邮件即使平台任务未跑也不漏）
  lastRunPromise = (async () => {
    const fs = require('fs');
    const path = require('path');
    const { AREA_PROVINCES, PROVINCE_CITIES } = require('./seed');
    // 武汉版不发邮件、不读取泰州站订阅者；定时抓取由 GitHub Actions 负责
    const result = await runCrawl();
    // 导出 data.js
    const s = store.load();
    const payload = {
      generatedAt: new Date().toISOString(), mode: s.mode,
      sources: s.sources, keywords: s.keywords, tenders: s.tenders, companies: s.companies,
      areas: AREA_PROVINCES, provinceCities: PROVINCE_CITIES,
    };
    const code = 'window.SEED_DATA = ' + JSON.stringify(payload) + ';\n';
    [path.join(__dirname, '..', 'data.js'), path.join(__dirname, '..', 'public', 'data.js')]
      .forEach((p) => fs.writeFileSync(p, code, 'utf8'));
    console.log('[crawler] 定时流程 data.js 已更新（武汉版不发送邮件）');
    return result;
  })().catch((e) => console.error('[crawler] 定时流程失败', e.message));
  lastRunPromise.__done = false;
  lastRunPromise.finally(() => { lastRunPromise.__done = true; });
  return lastRunPromise;
}

function msUntilNextDaily(hour, minute) {
  // hour/minute 是北京时间；统一按 UTC+8 计算，避免沙箱 UTC 时区导致触发错位
  const now = new Date();
  const nowBJ = new Date(now.getTime() + 8 * 3600 * 1000);
  const nextBJ = new Date(nowBJ.getTime());
  nextBJ.setUTCHours(hour, minute, 0, 0);
  if (nextBJ.getTime() <= nowBJ.getTime()) nextBJ.setUTCDate(nextBJ.getUTCDate() + 1);
  // 转换回真实时间戳：北京时间 - 8h
  return nextBJ.getTime() - 8 * 3600 * 1000 - now.getTime();
}

function startScheduler(intervalMinutes, crawlTime) {
  // 每天固定时间模式，支持多个时间点（如 "12:00,20:00"）
  const times = String(crawlTime || '').split(',').map((s) => s.trim()).filter((s) => /^\d{1,2}:\d{2}$/.test(s));
  if (times.length) {
    times.forEach((t) => {
      const [h, m] = t.split(':').map((n) => parseInt(n, 10));
      const first = msUntilNextDaily(h, m);
      setTimeout(function dayLoop() {
        scheduledCrawl();
        setTimeout(dayLoop, 24 * 60 * 60 * 1000); // 每 24 小时重复该时间点
      }, first);
    });
    console.log('[crawler] 每日定时抓取已启用，时间 ' + times.join(' / '));
    return;
  }
  // 间隔模式（兼容旧配置）
  setTimeout(() => scheduledCrawl(), 5000);
  const ms = (intervalMinutes || 30) * 60 * 1000;
  setInterval(() => scheduledCrawl(), ms);
  console.log('[crawler] 定时抓取已启用，间隔 ' + (intervalMinutes || 30) + ' 分钟');
}

module.exports = { runCrawl, scheduledCrawl, startScheduler, parseList, extractBudget, extractDate };
