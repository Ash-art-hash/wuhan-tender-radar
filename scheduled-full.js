// 服务内定时任务的完整流程：抓取 → 同步订阅者 → 发邮件 → 导出 data.js
// 供 lib/crawler.js 的 scheduledCrawl 调用（平台定时任务之外的一层保险）
// 注意：发布网站由平台 automation 负责；本脚本只保证本地数据 + 邮件不漏。
const fs = require('fs');
const path = require('path');
const crawler = require('./lib/crawler');
const store = require('./lib/store');
const mail = require('./lib/mail');
const { AREA_PROVINCES, PROVINCE_CITIES } = require('./lib/seed');

function exportDataJs() {
  const s = store.load();
  const payload = {
    generatedAt: new Date().toISOString(), mode: s.mode,
    sources: s.sources, keywords: s.keywords, tenders: s.tenders, companies: s.companies,
    areas: AREA_PROVINCES, provinceCities: PROVINCE_CITIES,
  };
  const code = 'window.SEED_DATA = ' + JSON.stringify(payload) + ';\n';
  [path.join(__dirname, 'data.js'), path.join(__dirname, 'public', 'data.js')]
    .forEach((p) => fs.writeFileSync(p, code, 'utf8'));
}

// 从云数据库同步订阅者到本地（本脚本运行于 WorkBuddy 环境内时通过环境变量注入的订阅者JSON）
// 若无注入，沿用现有 data/subscribers.json
function syncSubscribersFromEnv() {
  try {
    if (process.env.SUBSCRIBERS_JSON) {
      const arr = JSON.parse(process.env.SUBSCRIBERS_JSON);
      if (Array.isArray(arr)) {
        fs.writeFileSync(path.join(__dirname, 'data', 'subscribers.json'), JSON.stringify(arr), 'utf8');
        console.log('[sched-full] 订阅者已从环境变量同步 ' + arr.length + ' 位');
      }
    }
  } catch (e) {}
}

module.exports = async function runScheduledFull() {
  console.log('[sched-full] 完整定时任务开始 ' + new Date().toLocaleString('zh-CN'));
  const result = await crawler.runCrawl();
  console.log('[sched-full] 抓取完成：成功源 ' + result.successCount + '，实时 ' + result.liveCount);
  syncSubscribersFromEnv();
  exportDataJs();
  try {
    const latest = store.load().tenders;
    const mr = await mail.pushEmails(latest);
    if (mr.ok) console.log('[sched-full] 邮件推送 ' + mr.sent + ' 封成功（' + mr.window + '）');
    else if (mr.skipped) console.log('[sched-full] 邮件跳过：' + mr.error);
    else console.warn('[sched-full] 邮件失败：' + mr.error);
  } catch (e) {
    console.warn('[sched-full] 邮件异常：' + e.message);
  }
  console.log('[sched-full] 完成');
  return result;
};
