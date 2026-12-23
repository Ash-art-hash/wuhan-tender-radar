// 官方数据接口适配器
// 泰州市公共数据开放平台采用 Token + 签名认证：
//   X-Client-Id / X-Timestamp(ms) / X-Nonce / X-Signature(HmacSHA256)
//   X-Signature = Base64(HmacSHA256(ClientId+Timestamp+Nonce, Secret))
// 拿到接口文档与凭据后填入 config.js 即可，主抓取流程无需改动。
const crypto = require('crypto');
const config = require('./config');
const seed = require('./seed');

const UA = 'Mozilla/5.0 (compatible; BidlyBot/1.0; +tender-radar)';
const TIMEOUT = 12000;

function sign(clientId, timestamp, nonce, secret) {
  const msg = String(clientId) + String(timestamp) + String(nonce);
  return crypto.createHmac('sha256', String(secret)).update(msg).digest('base64');
}

async function requestJson(url, options) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, Object.assign({ headers: { 'User-Agent': UA }, signal: ctl.signal }, options || {}));
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

// 获取 Token（若接口采用两级认证）
async function getToken(cfg) {
  if (!cfg.endpoints.token) return null;
  const url = cfg.baseUrl + cfg.endpoints.token;
  const ts = Date.now();
  const nonce = crypto.randomBytes(8).toString('hex');
  const headers = {
    'X-Client-Id': cfg.clientId,
    'X-Timestamp': String(ts),
    'X-Nonce': nonce,
    'X-Signature': sign(cfg.clientId, ts, nonce, cfg.appSecret),
    'X-API-KEY': cfg.appKey,
    'User-Agent': UA,
  };
  const data = await requestJson(url, { method: 'POST', headers });
  return data && (data.token || data.accessToken || (data.data && data.data.token)) || null;
}

// 将官方接口返回的一条记录映射为招标条目
function mapRecord(rec, stage) {
  const pick = (...keys) => {
    for (const k of keys) if (rec[k] !== undefined && rec[k] !== null && rec[k] !== '') return rec[k];
    return '';
  };
  const title = String(pick('标题', '公告标题', '招标项目名称', '项目名称', 'name', 'title', 'projectName'));
  if (!title) return null;
  const text = title + ' ' + Object.values(rec).slice(0, 8).join(' ');
  return {
    title,
    companyName: String(pick('招标人', '采购人', '招标单位', '出让人', 'tenderee', 'buyer') || '详见原文公告'),
    agency: String(pick('代理机构', '采购代理', 'agent') || '—'),
    stage,
    category: detectCat(text),
    region: '江苏省泰州市',
    city: '泰州市',
    budget: String(pick('预算金额', '招标控制价', '中标金额', 'budget', 'amount') || '—'),
    publishDate: String(pick('发布时间', '发布日期', '公告时间', 'publishDate', 'date') || new Date().toISOString().slice(0, 10)).slice(0, 10),
    deadline: String(pick('投标截止时间', '递交截止', 'deadline') || '详见原文'),
    sourceId: 'tz-official',
    sourceName: '泰州市公共数据开放平台',
    originalUrl: String(pick('原文链接', '公告链接', 'url', 'link') || 'https://opendata.taizhou.gov.cn/'),
    tags: ['官方接口', stage],
    intro: `本条数据来自泰州市公共数据开放平台官方接口。${title}。详细内容请以公告原文为准。`,
    pros: ['官方数据接口，来源权威', '字段结构化，信息准确度高'],
    cons: ['请以公告原文为最终依据', '接口数据可能存在同步延迟'],
  };
}

function detectCat(text) {
  // 智能化优先
  if (/智能化|弱电|智慧|信息化|安防|监控|楼宇自控|综合布线|机房|数据中心|物联网|人脸识别|门禁|广播系统/.test(text)) return '智能化';
  if (/电力|变电|配电|电网|电气|充电|台区|供电|用电|输电|电缆|燃气管道/.test(text)) return '电力';
  if (/房屋建筑|房建|厂房|住宅|安置房|土建|钢结构|医院|学校|中学|小学|幼儿园|大楼|综合楼|装修|幕墙|殡仪馆|康养|居住区|小区|地块|房地产开发|办公用房|业务用房|提升改造|改扩建/.test(text)) return '房屋建筑';
  if (/市政|道路|管网|桥梁|污水|供水|公路|水利|绿化|燃气|管道|排水|路灯|公园|广场|河道/.test(text)) return '市政';
  return '其他';
}
function detectSector(text) {
  if (/政府采购|采购公告|采购中心|成交公告|采购人|竞争性磋商|询价|采购代理|中标成交/.test(text)) return '政府采购';
  return '建设工程';
}

function toArray(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && data.data && Array.isArray(data.data.list)) return data.data.list;
  if (data && Array.isArray(data.list)) return data.list;
  if (data && Array.isArray(data.records)) return data.records;
  return [];
}

// 从泰州官方接口抓取三类信息
async function fetchTaizhou() {
  const cfg = config.official.taizhou;
  if (!cfg.enabled || !cfg.appKey) return { ok: false, skipped: true, items: [] };

  try {
    const token = await getToken(cfg);
    const headers = { 'X-API-KEY': cfg.appKey, 'User-Agent': UA };
    if (token) headers['X-API-SIGNATURE'] = token;

    const items = [];
    const mapping = [
      [cfg.endpoints.tenderNotice, '招标公告'],
      [cfg.endpoints.tenderPlan, '预公示'],
      [cfg.endpoints.awardNotice, '中标信息'],
    ];
    for (const [endpoint, stage] of mapping) {
      if (!endpoint) continue;
      const url = cfg.baseUrl + endpoint;
      try {
        const data = await requestJson(url, { headers });
        for (const rec of toArray(data)) {
          const t = mapRecord(rec, stage);
          if (t) items.push(t);
        }
      } catch (e) {
        console.warn('[official] 泰州接口调用失败 ' + stage + ': ' + e.message);
      }
    }
    return { ok: true, items };
  } catch (e) {
    return { ok: false, error: e.message, items: [] };
  }
}

// 江苏省公共资源交易网 · 官方全文检索接口
// 该站页面为 JS 动态渲染，HTML 抓取被拦截，但其前端调用的检索接口可直接访问（无需密钥）。
// 接口：POST /inteligentsearch/rest/esinteligentsearch/getFullTextDataNew
// 实测可用，能返回当天真实公告（含精确时间戳、标题、链接）。
const JS_API = 'https://jsggzy.jszwfw.gov.cn/inteligentsearch/rest/esinteligentsearch/getFullTextDataNew';
const JS_REFERER = 'https://jsggzy.jszwfw.gov.cn/jyxx/tradeInfonew.html';

function jsBaseParam() {
  // 注意：接口限制 rn 最大为 10，通过 pn 分页抓取多页
  return {
    token: '', pn: 0, rn: 10,
    sdt: '', edt: '', wd: '', inc_wd: '', exc_wd: '',
    fields: 'title;zhuanzainew;categorynum;zhuanzai;webdate;infodatepx',
    cnum: '001',
    sort: '{"infodatepx":"0"}',
    ssort: 'title', cl: 200, terminal: '',
    condition: null, time: null, highlights: 'title', statistics: null,
    unionCondition: null, opCondition: null, opType: 0,
    accuracy: '', noParticiple: '1', searchRange: null, isBusiness: '1',
  };
}

function stripEm(s) {
  return String(s || '').replace(/<\/?em[^>]*>/gi, '').replace(/<[^>]+>/g, '').trim();
}

// 江苏省站栏目号 → [大类, 信息阶段]（全类目抓取，不再只按关键词过滤）
const JS_CHANNELS = [
  ['003001001', '建设工程', '招标公告'],   // 工程建设-招标公告/资审公告
  ['003001005', '建设工程', '招标公告'],   // 工程建设-最高限价公示
  ['003001007', '建设工程', '中标信息'],   // 工程建设-中标候选人公示
  ['003001008', '建设工程', '中标信息'],   // 工程建设-中标结果公告
  ['003002005', '建设工程', '预公示'],     // 其他交易-招标计划
  ['003002010', '建设工程', '预公示'],     // 其他交易-招标文件提前公示
  ['003003001', '建设工程', '招标公告'],   // -招标公告
  ['003004002', '政府采购', '招标公告'],   // 政府采购-采购公告
  ['003004003', '政府采购', '中标信息'],   // 政府采购-更正公告
  ['003004006', '政府采购', '中标信息'],   // 政府采购-成交公告
];

// 抓取江苏省站：按栏目全量检索，聚合去重
const JS_UA = 'BidlyTenderBot/1.0 (public tender info aggregator; low-frequency; contact: local-admin)';

async function fetchJiangsu(keywords) {
  const collected = [];
  const seen = new Set();
  for (const [channel, channelSector, stage] of JS_CHANNELS) {
    // 每个栏目抓取前 2 页（rn=10，共 20 条最新）
    for (let pn = 0; pn < 20; pn += 10) {
      // 江苏站有频率限制，请求间稍作间隔，避免 429
      await new Promise((resolve) => setTimeout(resolve, 300));
      try {
        const param = jsBaseParam();
        // 用 categorynum 精确限定栏目，全量纳入该栏目公告
        param.condition = [{ fieldName: 'categorynum', equal: channel, notEqual: null, equalList: null, notEqualList: null, isLike: true, likeType: 2 }];
        param.pn = pn;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT);
        const res = await fetch(JS_API, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json;charset=utf-8',
            'User-Agent': JS_UA,
            'Referer': JS_REFERER,
          },
          body: JSON.stringify(param),
          signal: ctl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data || !data.result) continue; // 接口返回错误结构时跳过
        const records = data.result.records || [];
        for (const rec of records) {
          const title = stripEm(rec.title || rec.zhuanzainew);
          if (!title || title.length < 8) continue;
          // 详情链接：接口字段 linkurl（相对路径），转绝对地址
          let url = rec.linkurl || rec.url || rec.link || rec.weburl || '';
          if (url && /^\//.test(url)) url = 'https://jsggzy.jszwfw.gov.cn' + url;
          if (!url) url = JS_REFERER;
          // 用 infoid/id 作为唯一标识，避免同一条被重复添加
          const key = rec.infoid || rec.id || (url !== JS_REFERER ? url : title);
          if (seen.has(key)) continue;
          seen.add(key);
          const text = title + ' ' + (rec.categoryname || '');
          const rawTime = String(rec.infodatepx || rec.webdate || rec.infodate || '').trim();
          let date = rawTime.slice(0, 10);
          const todayStr = new Date().toISOString().slice(0, 10);
          // 发布日期不得晚于今天；异常时回退为抓取当天
          if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || date > todayStr) date = todayStr;
          // 保留招标网站上的精确发布时间（带时分秒），用于区间判断
          const publishTime = /^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}/.test(rawTime) ? rawTime : '';
          collected.push({
            publishTime,
            title,
            companyName: stripEm(rec.author || rec.tenderee) || '详见原文公告',
            agency: '—',
            stage: seed.detectStage ? seed.detectStage(title) : '招标公告',
            category: detectCat(text),
            sector: channelSector,
            region: '江苏省',
            city: detectJiangsuCity(title),
            budget: String(rec.budget || '—'),
            publishDate: date,
            deadline: '详见原文',
            sourceId: 'jsggzy',
            sourceName: '江苏省公共资源交易网',
            originalUrl: url,
            tags: ['官方接口', channelSector, stage],
            intro: `本条数据来自江苏省公共资源交易网官方检索接口。${title}。详细内容请以公告原文为准。`,
            pros: ['官方数据接口，来源权威', '实时检索，信息更新及时'],
            cons: ['请以公告原文为最终依据', '接口数据可能存在短暂同步延迟'],
          });
        }
      } catch (e) {
        console.warn('[official] 江苏省站接口抓取失败 (' + channel + ' pn=' + pn + '): ' + e.message);
      }
    }
  }
  return { ok: collected.length > 0, items: collected };
}

// 从标题识别江苏省内地市
function detectJiangsuCity(text) {
  const cities = ['南京', '无锡', '徐州', '常州', '苏州', '南通', '连云港', '淮安', '盐城', '扬州', '镇江', '泰州', '宿迁',
    '靖江', '泰兴', '兴化', '姜堰', '张家港', '昆山', '常熟', '江阴', '宜兴'];
  for (const c of cities) if (text.indexOf(c) >= 0) return c;
  return '全省';
}

// 泰州市公共资源交易网 · 官方公开检索接口
// 该站为 EpointWebBuilder 平台，列表页 JS 渲染，但其前端公开检索接口可直接调用（无需账号/验证码）。
// 接口：POST http://ggzy.taizhou.gov.cn/inteligentsearch/rest/esinteligentsearch/getFullTextDataNew
// 实测可用：一次返回数千条真实公告（含泰兴/靖江/姜堰等区县）。
const TZ_API = 'http://ggzy.taizhou.gov.cn/inteligentsearch/rest/esinteligentsearch/getFullTextDataNew';
const TZ_REFERER = 'http://ggzy.taizhou.gov.cn/';

// 泰州栏目号 → 信息阶段
// 覆盖建设工程 / 政府采购 / 能源工程等主要栏目，全量抓取（不再只按关键词过滤）
// [栏目号, 信息阶段, 大类]
const TZ_CHANNELS = [
  ['001001001', '招标公告', '建设工程'], // 建设工程-招标公告
  ['001001012', '预公示', '建设工程'],   // 建设工程-招标文件提前公示
  ['001001004', '中标信息', '建设工程'], // 建设工程-中标公示
  ['001001005', '中标信息', '建设工程'], // 建设工程-中标公告
  ['001001008', '招标公告', '建设工程'], // 建设工程-最高限价
  ['001004002', '招标公告', '政府采购'], // 政府采购-采购公告
  ['001004004', '中标信息', '政府采购'], // 政府采购-成交公告
  ['001013001', '招标公告', '建设工程'], // 能源工程-招标公告
  ['001013007', '预公示', '建设工程'],   // 能源工程-招标文件提前公示
  ['001013004', '中标信息', '建设工程'], // 能源工程-中标公示
];

function tzParam(channel, keyword, pn) {
  const cond = [{ fieldName: 'categorynum', equal: channel, notEqual: null, equalList: null, notEqualList: null, isLike: true, likeType: 2 }];
  if (keyword) {
    cond.push({ fieldName: 'title2', equal: keyword, notEqual: null, equalList: null, notEqualList: null, isLike: true, likeType: 0 });
  }
  return {
    esdsid: '1', token: '', pn: pn || 0, rn: 10,
    sdt: '', edt: '', wd: ' ', inc_wd: '', exc_wd: '',
    fields: 'title', cnum: '001', sort: '{"webdate":"0"}', ssort: 'title', cl: 1000,
    cutIngore: 'title;linkurl', terminal: '', condition: cond, time: null,
    highlights: 'title', statistics: null, unionCondition: null, accuracy: '',
    noParticiple: '1', searchRange: null, isBusiness: '1',
  };
}

// 从泰州标题/区县名识别城市
function detectTaizhouCity(text) {
  if (/泰兴/.test(text)) return '泰兴';
  if (/靖江/.test(text)) return '靖江';
  if (/兴化/.test(text)) return '兴化';
  if (/姜堰/.test(text)) return '姜堰';
  if (/海陵|高港|医药高新区/.test(text)) return '泰州';
  return '泰州';
}

// 抓取泰州市交易网公开接口（无需密钥）
async function fetchTaizhouWeb(keywords) {
  const collected = [];
  const seen = new Set();
  // 每个栏目抓取前 2 页（rn=10），全量纳入建设工程 / 政府采购 / 能源工程各类公告
  for (const [channel, stage, sector] of TZ_CHANNELS) {
    for (let pn = 0; pn < 20; pn += 10) {
      try {
        const param = tzParam(channel, '', pn); // 不按关键词过滤，栏目即类型
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT);
        const res = await fetch(TZ_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json;charset=utf-8', 'User-Agent': JS_UA, 'Referer': TZ_REFERER },
          body: JSON.stringify(param),
          signal: ctl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data || !data.result) continue;
        const records = data.result.records || [];
        for (const rec of records) {
          const title = stripEm(rec.title || rec.title2);
          if (!title || title.length < 8) continue;
          // 排除明显非招标噪音
          if (/招租|出租|租赁|产权转让|拍卖|挂牌转让|更正公告|变更公告|澄清|答疑|流标|废标|终止/.test(title)) continue;
          const key = rec.infoid || rec.id || title;
          if (seen.has(key)) continue;
          seen.add(key);
          let url = rec.linkurl || '';
          if (url && /^\//.test(url)) url = 'http://ggzy.taizhou.gov.cn' + url;
          if (!url) url = TZ_REFERER;
          const rawTime = String(rec.webdate || rec.infodate || '').trim();
          let date = rawTime.slice(0, 10);
          const todayStr = new Date().toISOString().slice(0, 10);
          if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || date > todayStr) date = todayStr;
          const publishTime = /^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}/.test(rawTime) ? rawTime : '';
          const text = title + ' ' + (rec.xiaquname || '');
          collected.push({
            publishTime,
            title,
            companyName: '详见原文公告',
            agency: '—',
            stage,
            category: detectCat(text),
            sector,
            region: '江苏省',
            city: detectTaizhouCity(text),
            budget: String(rec.budget || '—'),
            publishDate: date,
            deadline: '详见原文',
            sourceId: 'tzggzy',
            sourceName: '泰州市公共资源交易网',
            originalUrl: url,
            tags: ['公开接口', stage],
            intro: `本条数据来自泰州市公共资源交易网公开检索接口。${title}。详细内容请以公告原文为准。`,
            pros: ['官方公开接口，来源权威', '实时检索，信息更新及时'],
            cons: ['请以公告原文为最终依据', '接口数据可能存在短暂同步延迟'],
          });
        }
      } catch (e) {
        console.warn('[official] 泰州交易网接口失败 (' + channel + ' pn=' + pn + '): ' + e.message);
      }
    }
  }
  return { ok: collected.length > 0, items: collected };
}

// 第三方结构化 API（备选）
async function fetchThirdParty() {
  const cfg = config.thirdParty;
  if (!cfg.enabled || !cfg.appKey) return { ok: false, skipped: true, items: [] };
  const items = [];
  for (const province of cfg.provinces) {
    const url = `${cfg.baseUrl}?province=${encodeURIComponent(province)}&pageIndex=1&pageSize=50&appkey=${encodeURIComponent(cfg.appKey)}`;
    try {
      const data = await requestJson(url);
      const rows = toArray(data);
      for (const rec of rows) {
        const t = mapRecord(rec, seed.detectStage(String(rec['公告类型'] || rec.title || '')));
        if (t) { t.region = '江苏省'; t.sourceName = '政府采购结构化数据'; items.push(t); }
      }
    } catch (e) {
      console.warn('[official] 第三方接口失败: ' + e.message);
    }
  }
  return { ok: true, items };
}

module.exports = { fetchTaizhou, fetchTaizhouWeb, fetchThirdParty, fetchJiangsu, sign, mapRecord };
