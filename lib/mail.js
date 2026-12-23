// 邮件订阅推送模块（免授权码通道）
// 通过 FormSubmit 的表单转发服务发信，无需 SMTP / 授权码。
// 订阅者从云数据库同步到本地 data/subscribers.json，按各自关键词匹配新公告后发邮件。
const fs = require('fs');
const path = require('path');

const SITE_URL = process.env.BIDLY_SITE_URL || 'https://tender-radar-15748.app.workbuddy.host/?sharecode=VSGXFN46MR';
const FORMSUBMIT_API = 'https://api.formsubmit.cc/submit';
const DOMAIN = 'tender-radar-15748.app.workbuddy.host';
const SEEN_FILE = path.join(__dirname, '..', 'data', '.push-seen.json');

// 已推送公告记录（按原文链接去重）：实时模式下每次只推从未推过的新公告
function getSeen() {
  try {
    if (fs.existsSync(SEEN_FILE)) {
      const arr = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'));
      if (Array.isArray(arr)) return arr;
    }
  } catch (e) {}
  return [];
}
function saveSeen(urls) {
  try { fs.writeFileSync(SEEN_FILE, JSON.stringify(urls), 'utf8'); } catch (e) {}
}

// 官方招标来源校验：原文链接必须是政府/公共资源交易官方域名
// 允许 .gov.cn 政府域名，以及已知官方公共服务平台（如 cebpubservice.com / ggzy.gov.cn 等）
const OFFICIAL_EXTRA_HOSTS = ['cebpubservice.com', 'ggzy.gov.cn', 'shggzy.com', 'zjpubservice.com'];
function isOfficialSource(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('.gov.cn') || host === 'gov.cn') return true;
    return OFFICIAL_EXTRA_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  } catch (e) { return false; }
}

// 从云数据库实时同步订阅者到本地文件（服务端用 SDK + 密钥 RPC）
// 这一步不依赖平台定时任务，彻底避免新订阅者因本地文件 stale 而漏发
async function syncSubscribersFromCloud() {
  try {
    const { createWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk');
    const cloud = createWorkBuddyCloud({
      endpoint: 'https://tender-radar-15748.app.workbuddy.host',
      publishableKey: 'wbpk_4f4lpqNIkGL26xjr439ikN_UzqzG14rc7fN1VDRWnL0tzA4o9VbU9l2',
    });
    const { data, error } = await cloud.database.rpc('list_subscribers_server', { p_key: 'bidly_srv_2026x9' });
    if (error) { console.warn('[mail] 云端订阅者同步失败: ' + error.message); return false; }
    if (!Array.isArray(data)) return false;
    const f = path.join(__dirname, '..', 'data', 'subscribers.json');
    fs.writeFileSync(f, JSON.stringify(data, null, 2), 'utf8');
    console.log('[mail] 订阅者已从云端同步 ' + data.length + ' 位');
    return true;
  } catch (e) {
    console.warn('[mail] 云端订阅者同步异常: ' + e.message);
    return false;
  }
}

// 从本地同步文件读取订阅者（automation 每次抓取前从云数据库导出到该文件）
async function readSubscribers() {
  const f = path.join(__dirname, '..', 'data', 'subscribers.json');
  try {
    if (fs.existsSync(f)) {
      const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(arr)) return arr.filter((s) => s.active !== false && s.email && s.keywords);
    }
  } catch (e) {}
  return [];
}

// 地区限定词：关键词含这些时，只在该地区范围内匹配其余关键词
// 例："武汉,电力" → 只推武汉地区的电力公告，而非全国电力公告
const REGION_KEYWORDS = {
  '武汉': /武汉|江岸区|江汉区|硚口区|汉阳区|武昌区|青山区|洪山区|东西湖|汉南|蔡甸|江夏|黄陂|新洲|东湖高新|长江新区/,
  '泰州': /泰州|泰兴|靖江|兴化|姜堰|海陵|高港|医药高新区/,
  '泰兴': /泰兴/, '靖江': /靖江/, '兴化': /兴化/, '姜堰': /姜堰/,
  '南京': /南京/, '苏州': /苏州|张家港|昆山|常熟|太仓/, '无锡': /无锡/,
  '常州': /常州/, '镇江': /镇江/, '南通': /南通/, '扬州': /扬州/,
  '盐城': /盐城/, '徐州': /徐州/, '淮安': /淮安/, '连云港': /连云港/, '宿迁': /宿迁/,
  '江苏': /江苏|南京|泰州|苏州|无锡|常州|镇江|南通|扬州|盐城|徐州|淮安|连云港|宿迁/,
  '湖北': /湖北|武汉|宜昌|襄阳|荆州|黄石|十堰|孝感|荆门/,
};
function matchForSubscriber(tenders, keywords) {
  const kws = String(keywords || '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
  if (!kws.length) return [];
  // 拆出地区限定词（可能多个，取并集）与普通关键词
  const regionKws = kws.filter((k) => REGION_KEYWORDS[k]);
  const plainKws = kws.filter((k) => !REGION_KEYWORDS[k]);
  return tenders.filter((t) => {
    const regionText = [t.region, t.city, t.title].join(' ');
    const contentText = [t.title, t.companyName, t.category, t.sector, t.region, t.city].join(' ').toLowerCase();
    // 若有地区限定：公告必须属于任一指定地区
    if (regionKws.length) {
      const inRegion = regionKws.some((k) => REGION_KEYWORDS[k].test(regionText));
      if (!inRegion) return false;
    }
    // 普通关键词：任意一个命中即可；若只有地区词无普通词，则地区内全部命中
    if (!plainKws.length) return true;
    return plainKws.some((k) => contentText.indexOf(k.toLowerCase()) >= 0);
  });
}

// 构造纯文本邮件正文（表单通道以文本呈现，兼容各邮箱；底部附 Bidly 网站链接）
function buildEmailText(items, keywords, win) {
  const kws = String(keywords || '').trim();
  const shown = items.slice(0, 20);
  const lines = [];
  lines.push('您好！您订阅的 Bidly 招标信息提醒有新匹配。');
  if (win) lines.push('推送区间（按招标网站发布时间）：' + win.label + '　' + win.start + ' ~ ' + win.end);
  lines.push('');
  lines.push('订阅关键词：' + kws);
  lines.push('本次匹配：' + items.length + ' 条');
  lines.push('更新时间：' + new Date().toLocaleString('zh-CN', { hour12: false }));
  lines.push('');
  lines.push('————————————————————');
  shown.forEach((t, i) => {
    lines.push((i + 1) + '. ' + (t.title || ''));
    lines.push('   地区：' + [t.region, t.city].filter(Boolean).join(' ') + '　类别：' + [t.sector, t.category].filter(Boolean).join('/'));
    lines.push('   发布：' + (t.publishDate || ''));
    if (t.originalUrl) lines.push('   原文：' + t.originalUrl);
    lines.push('');
  });
  if (items.length > shown.length) lines.push('（另有 ' + (items.length - shown.length) + ' 条未展示，请打开网站查看）', '');
  lines.push('————————————————————');
  lines.push('打开 Bidly 查看全部招标信息：');
  lines.push(SITE_URL);
  lines.push('');
  lines.push('你收到这封邮件是因为订阅了 Bidly 招标提醒。如需取消订阅，请联系站点管理员。');
  return lines.join('\n');
}

// 发送测试邮件（给指定邮箱）
async function sendTest(to, tenders) {
  let body;
  if (tenders && tenders.length) {
    const sample = tenders.slice(0, 3);
    body = '您好！这是 Bidly 招标提醒的测试邮件。\n\n本次演示匹配 ' + sample.length + ' 条公告：\n\n';
    sample.forEach((t, i) => {
      body += (i + 1) + '. ' + t.title + '\n   地区：' + t.region + ' | 类别：' + t.category + ' | 发布：' + t.publishDate + '\n' + (t.originalUrl ? '   原文：' + t.originalUrl : '') + '\n\n';
    });
  } else {
    body = '您好！这是 Bidly 招标提醒的测试邮件。\n\n如果你收到这封邮件，说明订阅提醒通道正常。\n';
  }
  body += '————————————————————\n打开 Bidly 查看全部招标信息：\n' + SITE_URL + '\n';
  return sendOne(to, 'Bidly 招标提醒 · 测试邮件', body);
}

// 通过 FormSubmit 发一封邮件（表单字段方式）
async function sendOne(to, subject, text) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const params = new URLSearchParams();
    params.set('_domain', DOMAIN);
    params.set('_to', to);
    params.set('_subject', subject);
    params.set('_template', 'table');
    params.set('message', text);
    const res = await fetch(FORMSUBMIT_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    return { ok: true };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, error: e.message };
  }
}

// 计算本批次推送窗口（按招标网站发布时间）：
//   12:00 批次 → 昨天 20:00 ~ 今天 12:00
//   20:00 批次 → 今天 12:00 ~ 今天 20:00（当前时刻）
// 返回 { start, end, label }，格式 'YYYY-MM-DD HH:MM:SS' 便于字符串比较
function pushWindow(now) {
  // 统一按北京时间(UTC+8)计算，避免云端沙箱 UTC 时区导致窗口错位
  const real = now || new Date();
  const bj = new Date(real.getTime() + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, '0');
  const ymd = (d) => d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  const h = bj.getUTCHours();       // 北京时间小时
  const mi = bj.getUTCMinutes();
  const se = bj.getUTCSeconds();
  const isMorning = h < 16;         // 12:00 那次（<16 视为午间）
  const end = isMorning
    ? ymd(bj) + ' 12:00:00'
    : ymd(bj) + ' ' + p(h) + ':' + p(mi) + ':' + p(se);
  const start = isMorning
    ? ymd(new Date(bj.getTime() - 24 * 3600 * 1000)) + ' 20:00:00'  // 昨天 20:00
    : ymd(bj) + ' 12:00:00';
  return { start, end, label: isMorning ? '昨日20:00-今日12:00' : '今日12:00-20:00' };
}

// 抓取完成后调用：实时增量推送——每次只推「从未推送过」的官方新公告
// 去重策略：按原文链接（URL）记录已推送集合，避免同一条重复发。
// 实时模式下不存在窗口概念，抓取后立即推送并标记，不会有窗口场景下"提前标记"的问题。
async function pushEmails(tenders) {
  const subs = await readSubscribers();
  if (!subs.length) return { ok: false, skipped: true, error: '无订阅者' };
  const seen = new Set(getSeen());
  const allLive = (tenders || []).filter((t) => !t.isDemo);
  // 新公告 = 官方来源 + 有精确发布时间 + 原文链接未推送过
  const fresh = allLive.filter((t) => {
    const pt = t.publishTime || '';
    return !!pt && t.originalUrl && !seen.has(t.originalUrl) && isOfficialSource(t.originalUrl);
  });
  if (!fresh.length) return { ok: false, skipped: true, error: '无新增公告' };

  const nowLabel = new Date().toLocaleString('zh-CN', { hour12: false });
  const win = { start: '上次抓取', end: nowLabel, label: '实时新增' };
  let sent = 0, failed = 0;
  for (const sub of subs) {
    const matched = matchForSubscriber(fresh, sub.keywords);
    if (!matched.length) continue; // 无匹配不发，避免打扰
    const subject = 'Bidly 招标提醒 · ' + matched.length + '条新公告';
    const text = buildEmailText(matched, sub.keywords, win);
    const r = await sendOne(sub.email, subject, text);
    if (r.ok) sent++;
    else { console.warn('[mail] 发送失败 ' + sub.email + ': ' + (r.error || 'unknown')); failed++; }
    // FormSubmit 有频率限制，订阅者之间稍作间隔
    if (subs.length > 1) await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  // 标记本轮公告已推送（仅当至少成功发出一封，避免发送失败导致漏推）
  if (sent > 0) {
    fresh.forEach((t) => seen.add(t.originalUrl));
    saveSeen(Array.from(seen));
  }
  return { ok: true, sent, failed, subscribers: subs.length, fresh: fresh.length, window: win.label };
}

module.exports = { pushEmails, sendTest, sendOne, readSubscribers, syncSubscribersFromCloud, matchForSubscriber, buildEmailText, SITE_URL };
