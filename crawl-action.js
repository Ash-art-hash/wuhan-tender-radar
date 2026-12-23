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

(async () => {
  console.log('[wuhan-action] 开始抓取 ' + new Date().toISOString());
  const result = await crawler.runCrawl();
  const out = exportDataJs();
  console.log('[wuhan-action] 抓取完成：成功源 ' + result.successCount + '，新增/更新 ' + result.addedCount + '，在库 ' + out.total);
})().catch((e) => {
  console.error('[wuhan-action] 抓取失败', e);
  process.exit(1);
});
