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
    const dataPath = path.join(__dirname, 'data.js');
    const pubPath = path.join(__dirname, 'public', 'data.js');
    const storePath = path.join(__dirname, 'data', 'store.json');
    const dataCode = fs.readFileSync(dataPath, 'utf8');
    const pubCode = fs.readFileSync(pubPath, 'utf8');
    const storeCode = fs.readFileSync(storePath, 'utf8');
    const m = dataCode.match(/window\.SEED_DATA\s*=\s*(\{[\s\S]*\});/);
    if (!m) return null;
    return { payload: JSON.parse(m[1]), dataPath, dataCode, pubPath, pubCode, storePath, storeCode };
  } catch (e) {
    return null;
  }
}

function restoreSnapshot(snap) {
  fs.writeFileSync(snap.dataPath, snap.dataCode, 'utf8');
  fs.writeFileSync(snap.pubPath, snap.pubCode, 'utf8');
  fs.writeFileSync(snap.storePath, snap.storeCode, 'utf8');
}

(async () => {
  console.log('[wuhan-action] 开始抓取 ' + new Date().toISOString());
  const snap = readSnapshot();
  const prev = snap && Array.isArray(snap.payload.tenders) ? snap.payload.tenders : [];
  const prevLive = prev.filter((t) => !t.isDemo).length;
  const result = await crawler.runCrawl();
  const s = store.load();
  const curLive = s.tenders.filter((t) => !t.isDemo).length;
  const minTotal = Math.max(20, Math.floor(prev.length * 0.6));
  const minLive = prevLive > 0 ? Math.max(1, Math.floor(prevLive * 0.6)) : 0;
  // 海外 runner 访问武汉政务站点常失败；实时条目或总量大幅下降时完整还原快照，避免清空站点
  if (prev.length > 0 && (result.successCount === 0 || s.tenders.length < minTotal || curLive < minLive)) {
    restoreSnapshot(snap);
    console.log('[wuhan-action] 抓取无有效结果（成功源 ' + result.successCount + '，在库 ' + s.tenders.length + '，实时 ' + curLive + '），完整保留既有快照 ' + prev.length + ' 条');
    return;
  }
  const out = exportDataJs();
  console.log('[wuhan-action] 抓取完成：成功源 ' + result.successCount + '，新增/更新 ' + result.addedCount + '，在库 ' + out.total);
})().catch((e) => {
  console.error('[wuhan-action] 抓取失败', e);
  process.exit(1);
});
