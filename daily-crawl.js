// 每日抓取脚本：供定时任务调用。
// 抓取 → 写入 data/store.json → 重新生成静态 data.js（线上站点读取的内嵌数据）
// 用法：node daily-crawl.js
const fs = require('fs');
const path = require('path');
const crawler = require('./lib/crawler');
const store = require('./lib/store');
const { AREA_PROVINCES, PROVINCE_CITIES } = require('./lib/seed');
const push = require('./lib/push');
const mail = require('./lib/mail');
const config = require('./lib/config');

function exportDataJs() {
  const s = store.load();
  const payload = {
    generatedAt: new Date().toISOString(),
    mode: s.mode,
    sources: s.sources,
    keywords: s.keywords,
    tenders: s.tenders,
    companies: s.companies,
    // 地区树数据：前端地区筛选下拉依赖这两个字段，抓取导出时必须带上
    areas: AREA_PROVINCES,
    provinceCities: PROVINCE_CITIES,
  };
  const code = 'window.SEED_DATA = ' + JSON.stringify(payload) + ';\n';
  const targets = [
    path.join(__dirname, 'data.js'),
    path.join(__dirname, 'public', 'data.js'),
  ];
  targets.forEach((p) => fs.writeFileSync(p, code, 'utf8'));
  console.log('[daily-crawl] data.js 已更新，共 ' + s.tenders.length + ' 条（实时 ' +
    s.tenders.filter((t) => !t.isDemo).length + ' 条）');
}

(async () => {
  console.log('[daily-crawl] 开始 ' + new Date().toLocaleString('zh-CN'));
  // 先从云数据库实时同步订阅者（不依赖平台任务，避免新订阅者漏发）
  await mail.syncSubscribersFromCloud();
  const result = await crawler.runCrawl();
  console.log('[daily-crawl] 抓取完成：成功源 ' + result.successCount +
    '，新增/更新 ' + result.addedCount + ' 条，实时数据 ' + result.liveCount + ' 条');
  exportDataJs();

  // 邮件订阅推送：抓取完成后，读取订阅者（data/subscribers.json，由定时任务从云数据库同步），
  // 按各自关键词匹配新公告，发邮件到订阅者自己的邮箱。
  try {
    const latest = store.load().tenders.filter((t) => !t.isDemo); // 仅实时条目参与推送
    const mr = await mail.pushEmails(latest);
    if (mr.ok) console.log('[mail] 邮件推送完成：' + mr.sent + ' 封成功，' + mr.failed + ' 封失败（本轮新增 ' + mr.fresh + ' 条，订阅者 ' + mr.subscribers + ' 人）');
    else if (mr.skipped) console.log('[mail] 邮件推送跳过：' + mr.error);
    else console.warn('[mail] 邮件推送失败：' + mr.error);
  } catch (e) {
    console.warn('[mail] 邮件推送异常：' + e.message);
  }
  process.exit(0);
})().catch((e) => {
  console.error('[daily-crawl] 失败：' + e.message);
  process.exit(1);
});
