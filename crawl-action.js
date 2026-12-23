// GitHub Actions 定时抓取入口：抓武汉公开栏目 → 导出静态 data.js
// 不读取泰州站订阅者，不发邮件（避免跨站误发）
const fs = require('fs');
const path = require('path');
const crawler = require('./lib/crawler');
const store = require('./lib/store');
const { AREA_PROVINCES, PROVINCE_CITIES } = require('./lib/seed');

function exportDataJs() {
  const s = store.load();
  const payload = {
    generatedAt: new Date().toISOString(),
    mode: s.mode,
    sources: s.sources,
    keywords: s.keywords,
    tenders: s.tenders,
    companies: s.companies,
    areas: AREA_PROVINCES,
    provinceCities: PROVINCE_CITIES,
  };
  const code = 'window.SEED_DATA = ' + JSON.stringify(payload) + ';\n';
  [path.join(__dirname, 'data.js'), path.join(__dirname, 'public', 'data.js')]
    .forEach((p) => fs.writeFileSync(p, code, 'utf8'));
  return { total: s.tenders.length, size: code.length };
}

function readSnapshot() {
  try {
    const code = fs.readFileSync(path.join(__dirname, 'data.js'), 'utf8');
    const m = code.match(/window\.SEED_DATA\s*=\s*(\{[\s\S]*\});/);
    return m ? JSON.parse(m[1]) : null;
  } catch (e) {
    return null;
  }
}

function restoreSnapshot(snapshot) {
  const code = 'window.SEED_DATA = ' + JSON.stringify(snapshot) + ';\n';
  [path.join(__dirname, 'data.js'), path.join(__dirname, 'public', 'data.js')]
    .forEach((p) => fs.writeFileSync(p, code, 'utf8'));
  const storePath = path.join(__dirname, 'data', 'store.json');
  if (fs.existsSync(storePath)) {
    try {
      const st = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      st.tenders = snapshot.tenders;
      if (snapshot.companies) st.companies = snapshot.companies;
      fs.writeFileSync(storePath, JSON.stringify(st, null, 2), 'utf8');
    } catch (e) {
      console.error('[wuhan-action] 恢复 store.json 失败', e.message);
    }
  }
}

(async () => {
  console.log('[wuhan-action] 开始抓取 ' + new Date().toISOString());
  const snapshot = readSnapshot();
  const prevCount = snapshot && Array.isArray(snapshot.tenders) ? snapshot.tenders.length : 0;
  const result = await crawler.runCrawl();
  const s = store.load();
  const minKeep = Math.max(20, Math.floor(prevCount * 0.6));
  // 海外 runner 访问武汉政务站点可能全部失败；此时禁止用空数据覆盖已有数据快照
  if (prevCount > 0 && (result.successCount === 0 || s.tenders.length < minKeep)) {
    restoreSnapshot(snapshot);
    console.log('[wuhan-action] 抓取无有效结果（成功源 ' + result.successCount + '，在库 ' + s.tenders.length + '），保留既有数据快照 ' + prevCount + ' 条');
    return;
  }
  const out = exportDataJs();
  console.log('[wuhan-action] 抓取完成：成功源 ' + result.successCount + '，新增/更新 ' + result.addedCount + '，在库 ' + out.total);
})().catch((e) => {
  console.error('[wuhan-action] 抓取失败', e);
  process.exit(1);
});
