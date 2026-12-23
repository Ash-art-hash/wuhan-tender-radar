// 武汉市公共资源交易电子服务系统 · 公开栏目抓取（无需密钥/验证码）
// 站点：https://ggzyfw.wuhan.gov.cn/whggzy/  服务端渲染 HTML，稳定可解析
const BASE = 'https://ggzyfw.wuhan.gov.cn/whggzy/';
const TIMEOUT = 12000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

// 栏目 → [阶段, 大类]
const WH_CHANNELS = [
  ['gczb', '招标公告', '建设工程'],       // 工程建设（综合）
  ['jygbggg', '招标公告', '建设工程'],    // 交易公告-工程建设
  ['jygkzbjh', '招标公告', '建设工程'],   // 工程建设-招标计划
  ['jygksl', '中标信息', '建设工程'],     // 工程建设-中标结果
  ['jygkjt', '中标信息', '建设工程'],     // 工程建设-交易结果
  ['jygkzfcg', '招标公告', '政府采购'],   // 政府采购
  ['jygktd', '招标公告', '建设工程'],     // 土地交易
  ['cqjy', '招标公告', '建设工程'],       // 产权交易
  ['jygknczhcq', '招标公告', '政府采购'], // 农村综合产权
  ['hyjy', '招标公告', '建设工程'],       // 航运交易
];

// 武汉区县 → 标准城市名
const WH_DISTRICTS = [
  '江岸区', '江汉区', '硚口区', '汉阳区', '武昌区', '青山区', '洪山区',
  '东西湖区', '汉南区', '蔡甸区', '江夏区', '黄陂区', '新洲区', '东湖高新区', '经开区', '长江新区',
];

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}
function detectCategory(text) {
  if (/智能化|弱电|信息化|智慧|安防|监控|系统集成|机房|网络工程/.test(text)) return '智能化';
  if (/电力|变电|输电|配电|光伏|新能源|供电|电缆/.test(text)) return '电力';
  if (/市政|道路|管网|排水|供水|污水|桥梁|隧道|绿化|环卫|管网改造/.test(text)) return '市政';
  if (/房屋|建筑|房建|住宅|安置房|教学楼|医院|综合楼|装饰|装修|幕墙|工程总承包|EPC/.test(text)) return '房屋建筑';
  return '其他';
}
function detectWuhanDistrict(text) {
  for (const d of WH_DISTRICTS) if (text.indexOf(d) >= 0) return d;
  return '武汉市';
}
function parseDate(s) {
  const m = String(s || '').match(/(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  const today = new Date();
  return today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
}

// 解析单个栏目页的 <li> 条目
function parseListPage(html, channel, stage, sector) {
  const items = [];
  const liRe = /<li\b[^>]*onclick="window\.location='([^']+\.jhtml)'"[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = liRe.exec(html))) {
    const url = m[1].replace('http://ggzyfw.wuhan.gov.cn:80', 'https://ggzyfw.wuhan.gov.cn');
    const body = m[2];
    const nameMatch = body.match(/<p class="name"[^>]*>([\s\S]*?)<\/p>/);
    const title = stripTags(nameMatch ? nameMatch[1] : '');
    if (!title || title.length < 8) continue;
    if (/招租|出租|租赁|产权转让|拍卖|挂牌转让|更正公告|变更公告|澄清|答疑|流标|废标|终止/.test(title)) continue;
    const dateMatch = body.match(/<span>(\d{4}-\d{2}-\d{2})<\/span>/);
    const publishDate = parseDate(dateMatch ? dateMatch[1] : '');
    const srcMatch = body.match(/<span>([^<]*交易中心[^<]*|[^<]*交易平台[^<]*|[^<]*区[^<]*)<\/span>/);
    const infoSource = srcMatch ? srcMatch[1].trim() : '';
    const text = title + ' ' + infoSource;
    const id = (url.match(/\/(\d+)\.jhtml/) || [])[1] || title;
    const district = detectWuhanDistrict(text);
    items.push({
      id: 'wh_' + id,
      title,
      companyName: '详见原文公告',
      agency: '—',
      stage,
      category: detectCategory(text),
      sector,
      region: '湖北省武汉市',
      city: district,
      budget: '—',
      publishDate,
      publishTime: '',
      deadline: '详见原文',
      sourceId: 'whggzy',
      sourceName: '武汉市公共资源交易电子服务系统',
      originalUrl: url,
      tags: ['官方栏目', stage],
      intro: `本条数据来自武汉市公共资源交易电子服务系统公开栏目。${title}。详细内容请以公告原文为准。`,
      pros: ['官方公开栏目，来源权威', '实时更新，信息及时'],
      cons: ['请以公告原文为最终依据', '栏目数据可能存在短暂同步延迟'],
    });
  }
  return items;
}

async function fetchPage(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

// 抓取武汉各栏目（每栏目前 2 页，覆盖最新与近期）
async function fetchWuhanWeb() {
  const collected = [];
  const seen = new Set();
  for (const [channel, stage, sector] of WH_CHANNELS) {
    for (let p = 0; p < 3; p++) {
      const url = BASE + channel + '/' + (p === 0 ? 'index.jhtml' : 'index_' + p + '.jhtml');
      try {
        const html = await fetchPage(url);
        for (const it of parseListPage(html, channel, stage, sector)) {
          if (seen.has(it.id)) continue;
          seen.add(it.id);
          collected.push(it);
        }
      } catch (e) {
        // 单页失败不影响整体
      }
    }
  }
  return { ok: collected.length > 0, items: collected };
}

module.exports = { fetchWuhanWeb, WH_CHANNELS, WH_DISTRICTS, detectWuhanDistrict };
