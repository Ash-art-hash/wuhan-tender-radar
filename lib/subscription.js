// 关键词订阅存储：独立于招标数据，抓取重置不会丢失订阅。
// 结构上支持多订阅者（每条含 id、关键词列表、备注、创建时间），便于将来扩展多用户。
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'subscriptions.json');

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  ensure();
  if (fs.existsSync(FILE)) {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { console.error('[subscription] 解析失败', e.message); }
  }
  const initial = { subscriptions: [], updatedAt: null };
  fs.writeFileSync(FILE, JSON.stringify(initial, null, 2), 'utf8');
  return initial;
}

function save(data) {
  ensure();
  data.updatedAt = new Date().toISOString();
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
  return data;
}

// 默认订阅者（单机内部使用）
const DEFAULT_ID = 'me';

function getMine() {
  const d = load();
  let sub = d.subscriptions.find((s) => s.id === DEFAULT_ID);
  if (!sub) {
    sub = { id: DEFAULT_ID, keywords: [], createdAt: new Date().toISOString() };
    d.subscriptions.push(sub);
    save(d);
  }
  return sub;
}

function addKeyword(kw) {
  kw = String(kw || '').trim().slice(0, 30);
  if (!kw) return { ok: false, error: '关键词不能为空' };
  const d = load();
  let sub = d.subscriptions.find((s) => s.id === DEFAULT_ID);
  if (!sub) {
    sub = { id: DEFAULT_ID, keywords: [], createdAt: new Date().toISOString() };
    d.subscriptions.push(sub);
  }
  if (sub.keywords.some((k) => k.toLowerCase() === kw.toLowerCase())) {
    return { ok: false, error: '该关键词已订阅' };
  }
  if (sub.keywords.length >= 20) return { ok: false, error: '最多订阅 20 个关键词' };
  sub.keywords.push(kw);
  save(d);
  return { ok: true, keywords: sub.keywords };
}

function removeKeyword(kw) {
  const d = load();
  const sub = d.subscriptions.find((s) => s.id === DEFAULT_ID);
  if (!sub) return { ok: true, keywords: [] };
  sub.keywords = sub.keywords.filter((k) => k !== kw);
  save(d);
  return { ok: true, keywords: sub.keywords };
}

function listKeywords() {
  return getMine().keywords;
}

module.exports = { load, save, getMine, addKeyword, removeKeyword, listKeywords, DEFAULT_ID, FILE };
