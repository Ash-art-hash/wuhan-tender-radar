// 微信推送模块（Server酱 Turbo）
// SendKey 从环境变量 SERVERCHAN_SENDKEY 读取，禁止硬编码/打印到日志。
// 接口：POST https://sctapi.ftqq.com/{SendKey}.send  参数 title(≤32字) + desp(Markdown)
// 若 SendKey 以 sctp 开头，改用 https://{uid}.push.ft07.com/send/{SendKey}.send
const fs = require('fs');
const path = require('path');
const config = require('./config');
const subscription = require('./subscription');

const KEY_FILE = path.join(__dirname, '..', 'data', '.push-key');

// 优先级：环境变量 > 本地密钥文件 > config。密钥绝不写入源码/前端/日志。
function getSendKey() {
  const envKey = process.env.SERVERCHAN_SENDKEY;
  if (envKey && String(envKey).trim()) return String(envKey).trim();
  try {
    if (fs.existsSync(KEY_FILE)) {
      const k = fs.readFileSync(KEY_FILE, 'utf8').trim();
      if (k) return k;
    }
  } catch (e) {}
  return String((config.push && config.push.sendKey) || '').trim();
}

function endpoint(key) {
  if (key.indexOf('sctp') === 0) {
    const m = key.match(/^sctp(\d+)t/);
    if (m) return 'https://' + m[1] + '.push.ft07.com/send/' + key + '.send';
  }
  return 'https://sctapi.ftqq.com/' + key + '.send';
}

// 发送一条推送（返回 { ok, error }）
async function send(title, desp) {
  const key = getSendKey();
  if (!key) return { ok: false, skipped: true, error: '未配置 SERVERCHAN_SENDKEY' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const body = new URLSearchParams();
    body.set('title', String(title || '招标提醒').slice(0, 32));
    body.set('desp', String(desp || ''));
    const res = await fetch(endpoint(key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    const text = await res.text();
    let j = {};
    try { j = JSON.parse(text); } catch (e) {}
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    // Server酱成功返回 code=0
    if (j && (j.code === 0 || j.code === '0')) return { ok: true, data: j };
    return { ok: false, error: (j && (j.message || j.msg)) || ('返回: ' + text.slice(0, 80)) };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, error: e.message };
  }
}

// 从一批招标中找出匹配订阅关键词的条目
function matchKeywords(tenders, keywords) {
  const kws = (keywords || []).filter(Boolean);
  if (!kws.length) return [];
  return (tenders || []).filter((t) => {
    const hay = [t.title, t.companyName, t.category, t.region].join(' ').toLowerCase();
    return kws.some((k) => hay.indexOf(String(k).toLowerCase()) >= 0);
  });
}

// 生成推送正文（Markdown，聚合当天匹配项，限制条数避免超长）
function buildDigest(items, keywords, siteUrl) {
  const kws = (keywords || []).join('、') || '（未设置）';
  const today = new Date().toLocaleString('zh-CN', { hour12: false });
  const shown = items.slice(0, 20);
  const lines = [
    '### Bidly 招标关键词提醒',
    '',
    '- 订阅关键词：' + kws,
    '- 匹配数量：**' + items.length + '** 条',
    '- 抓取时间：' + today,
    '',
  ];
  if (shown.length) {
    lines.push('---', '');
    shown.forEach((t, i) => {
      lines.push('**' + (i + 1) + '. ' + (t.title || '').replace(/[\[\]*]/g, '') + '**');
      lines.push('　' + [t.category, t.sector, t.region, t.publishDate].filter(Boolean).join(' · '));
      if (t.originalUrl) lines.push('　[查看原文](' + t.originalUrl + ')');
      lines.push('');
    });
    if (items.length > shown.length) lines.push('_还有 ' + (items.length - shown.length) + ' 条未展示_', '');
  }
  if (siteUrl) lines.push('---', '', '[打开 Bidly 查看全部](' + siteUrl + ')');
  return lines.join('\n');
}

// 抓取完成后调用：匹配订阅关键词 → 聚合推送一条
async function pushDigest(tenders, opts) {
  const keywords = subscription.listKeywords();
  if (!keywords.length) return { ok: false, skipped: true, error: '无订阅关键词' };
  const matched = matchKeywords(tenders, keywords);
  if (!matched.length) return { ok: false, skipped: true, error: '本次无匹配公告' };
  const title = 'Bidly 招标提醒 · ' + matched.length + '条新公告';
  const desp = buildDigest(matched, keywords, opts && opts.siteUrl);
  return send(title, desp);
}

module.exports = { send, matchKeywords, buildDigest, pushDigest, getSendKey, endpoint };
