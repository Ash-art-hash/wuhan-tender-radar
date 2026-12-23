// 数据存储层：使用应用内 JSON 文件（发布沙箱只有一个 HTTP 端口，无外部数据库）
const fs = require('fs');
const path = require('path');
const { buildSeed } = require('./seed');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const LOG_FILE = path.join(DATA_DIR, 'crawl-log.json');

let cache = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  if (cache) return cache;
  ensureDir();
  if (fs.existsSync(STORE_FILE)) {
    try {
      cache = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
      return cache;
    } catch (e) {
      console.error('[store] store.json 解析失败，重建种子数据', e.message);
    }
  }
  cache = buildSeed();
  cache.lastCrawlAt = null;
  cache.crawlLog = [];
  persist();
  return cache;
}

function persist() {
  ensureDir();
  const tmp = STORE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_FILE);
}

function saveLog(entries) {
  ensureDir();
  fs.writeFileSync(LOG_FILE, JSON.stringify(entries, null, 2), 'utf8');
}

function upsertTender(t) {
  const s = load();
  // 按原文链接去重
  const idx = s.tenders.findIndex((x) => x.originalUrl === t.originalUrl);
  if (idx >= 0) {
    s.tenders[idx] = Object.assign({}, s.tenders[idx], t, { isDemo: false, updatedAt: new Date().toISOString() });
  } else {
    s.tenders.push(Object.assign({ id: 'live_' + Date.now() + '_' + Math.floor(Math.random() * 1000) }, t, {
      isDemo: false,
      createdAt: new Date().toISOString(),
    }));
  }
}

function upsertCompany(c) {
  const s = load();
  const idx = s.companies.findIndex((x) => x.name === c.name);
  if (idx >= 0) {
    s.companies[idx] = Object.assign({}, s.companies[idx], c);
  } else {
    s.companies.push(Object.assign({ id: 'co_' + Date.now() + '_' + Math.floor(Math.random() * 1000) }, c));
  }
}

// 判断招标条目所属类别（二级：房屋建筑/市政/电力/智能化）
function detectCategory(text) {
  // 智能化优先：弱电/智慧/信息化/监控/楼宇自控等
  if (/智能化|弱电|智慧|信息化|安防|监控|楼宇自控|综合布线|机房|数据中心|物联网|人脸识别|门禁|广播系统|智能化系统/.test(text)) return '智能化';
  if (/电力|变电|配电|电网|输电|电缆|电气|充电|台区|10kV|110kV|光伏|储能|供电|用电|购电|售电/.test(text)) return '电力';
  if (/房屋建筑|房建|厂房|住宅|安置房|楼房|土建|装饰|幕墙|钢结构|医院|学校|中学|小学|幼儿园|场馆|综合体|大楼|综合楼|改扩建|装修|居住区|小区|康养|殡仪馆/.test(text)) return '房屋建筑';
  if (/市政|道路|管网|桥梁|污水|供水|管廊|公路|隧道|绿化|水利|人行道|排水|燃气|路灯|河道|管道/.test(text)) return '市政';
  return '其他';
}

// 判断大类：建设工程 / 政府采购（依据文本线索，默认建设工程）
function detectSector(text) {
  if (/政府采购|采购公告|采购中心|成交公告|采购人|竞争性磋商|询价|采购代理|中标成交/.test(text)) return '政府采购';
  return '建设工程';
}

// 判断地区（重点：湖北省 / 武汉市；覆盖全国，返回具体省份）
function detectRegion(text) {
  if (/武汉|江岸区|江汉区|硚口区|汉阳区|武昌区|青山区|洪山区|东西湖|汉南|蔡甸|江夏|黄陂|新洲|东湖高新|长江新区|涨渡湖/.test(text)) return '湖北省武汉市';
  if (/泰州|靖江|泰兴|兴化|姜堰|海陵|高港|医药高新区/.test(text)) return '江苏省泰州市';
  // 苏州各区（抓取的苏州站点条目标题常以区名开头）
  if (/姑苏|相城|吴中|常熟|张家港|昆山|太仓|苏州/.test(text)) return '江苏省';
  if (/南京|无锡|常州|镇江|南通|扬州|盐城|徐州|淮安|连云港|宿迁|江苏省|江苏/.test(text)) return '江苏省';
  // 华东其他省市
  if (/上海/.test(text)) return '上海市';
  if (/浙江|杭州|宁波|温州|嘉兴|湖州|绍兴|金华|台州|丽水|衢州|舟山/.test(text)) return '浙江省';
  if (/安徽|合肥|芜湖|蚌埠|马鞍山|安庆|黄山|阜阳|宿州/.test(text)) return '安徽省';
  if (/山东|济南|青岛|烟台|潍坊|临沂|济宁|淄博|泰安/.test(text)) return '山东省';
  if (/福建|福州|厦门|泉州|漳州|莆田|宁德|龙岩|三明|南平/.test(text)) return '福建省';
  if (/江西|南昌|赣州|九江|上饶|宜春|吉安|抚州|萍乡|景德镇/.test(text)) return '江西省';
  // 其他省市：逐个识别，返回具体省级名称（不再笼统写「省外」）
  if (/广东|广州|深圳|佛山|东莞|珠海|中山|惠州|汕头|江门|湛江|肇庆/.test(text)) return '广东省';
  if (/北京|海淀|朝阳|顺义|通州|大兴|丰台|西城|东城|昌平|房山|亦庄|经济技术开发区/.test(text)) return '北京市';
  if (/天津|滨海新区|西青|南开|河北区|和平区|武清|八里台/.test(text)) return '天津市';
  if (/河北|石家庄|唐山|保定|廊坊|邯郸|秦皇岛|张家口|承德|沧州|衡水|邢台/.test(text)) return '河北省';
  if (/河南|郑州|洛阳|开封|南阳|新乡|许昌|焦作|平顶山|安阳/.test(text)) return '河南省';
  if (/湖北|武汉|宜昌|襄阳|荆州|黄石|十堰|孝感|荆门/.test(text)) return '湖北省';
  if (/湖南|长沙|株洲|湘潭|衡阳|岳阳|常德|郴州|邵阳/.test(text)) return '湖南省';
  if (/四川|成都|绵阳|德阳|宜宾|泸州|南充|达州|乐山/.test(text)) return '四川省';
  if (/重庆|渝北|江北|沙坪坝|九龙坡|南岸|巴南/.test(text)) return '重庆市';
  if (/辽宁|沈阳|大连|鞍山|抚顺|锦州|营口|葫芦岛/.test(text)) return '辽宁省';
  if (/吉林|长春|吉林市|四平|通化|延边/.test(text)) return '吉林省';
  if (/黑龙江|哈尔滨|齐齐哈尔|大庆|牡丹江|佳木斯|孙吴/.test(text)) return '黑龙江省';
  if (/陕西|西安|咸阳|宝鸡|渭南|榆林|延安/.test(text)) return '陕西省';
  if (/云南|昆明|曲靖|大理|玉溪|德宏|丽江|红河/.test(text)) return '云南省';
  if (/贵州|贵阳|遵义|六盘水|毕节|黔东南/.test(text)) return '贵州省';
  if (/广西|南宁|桂林|柳州|玉林|北海|钦州|百色/.test(text)) return '广西壮族自治区';
  if (/海南|海口|三亚|儋州|琼海/.test(text)) return '海南省';
  if (/山西|太原|大同|临汾|运城|长治|晋中/.test(text)) return '山西省';
  if (/甘肃|兰州|天水|庆阳|张掖|酒泉/.test(text)) return '甘肃省';
  if (/青海|西宁|海东|格尔木/.test(text)) return '青海省';
  if (/宁夏|银川|吴忠|石嘴山/.test(text)) return '宁夏回族自治区';
  if (/新疆|乌鲁木齐|克拉玛依|喀什|伊犁|昌吉/.test(text)) return '新疆维吾尔自治区';
  if (/内蒙古|呼和浩特|包头|鄂尔多斯|乌兰察布|达拉特旗/.test(text)) return '内蒙古自治区';
  if (/西藏|拉萨|日喀则|林芝/.test(text)) return '西藏自治区';
  return '其他';
}

// 根据来源站点推断省份（当标题无法识别时的兜底）
function regionFromSource(sourceName) {
  const s = String(sourceName || '');
  if (/北京/.test(s)) return '北京市';
  if (/天津/.test(s)) return '天津市';
  if (/上海/.test(s)) return '上海市';
  if (/苏州|南京|无锡|常州|江苏/.test(s)) return '江苏省';
  if (/浙江|杭州/.test(s)) return '浙江省';
  if (/安徽|合肥/.test(s)) return '安徽省';
  if (/山东|济南|青岛/.test(s)) return '山东省';
  if (/四川|成都/.test(s)) return '四川省';
  if (/广东|广州|深圳/.test(s)) return '广东省';
  return '';
}

// 基于文本的简单利弊分析（真实抓取条目使用）
function analyze(text, budget) {
  const pros = ['公开渠道发布，信息来源可追溯'];
  const cons = ['招标公告内容可能更新，请以原文为准'];
  if (/国有|政府|财政|专项资金|央企|国网/.test(text)) pros.push('资金来源相对稳定，回款有保障');
  if (/EPC|总承包|设计施工/.test(text)) pros.push('总承包模式，利润与管理空间较大');
  if (/产业园|园区|厂房/.test(text)) pros.push('产业集聚区域，后续项目延续机会较多');
  if (/资质|许可证|入网|特级|一级/.test(text)) cons.push('存在资质或入网门槛，需提前核验资格条件');
  if (/垫资|保函|保证金/.test(text)) cons.push('资金占用较大，需评估现金流与保函额度');
  if (/跨省|省外|外地/.test(text)) cons.push('跨区域项目需办理备案与属地资源对接');
  if (budget && budget !== '—') pros.push(`预算约 ${budget}，规模适中`);
  return { pros, cons, intro: `本条目由系统自动抓取，摘要：${text.slice(0, 160)}${text.length > 160 ? '…' : ''}。详细技术参数、资格条件与投标要求请点击下方「查看原文」核对公告原文。` };
}

module.exports = {
  load,
  persist,
  saveLog,
  upsertTender,
  upsertCompany,
  detectCategory,
  detectSector,
  detectRegion,
  regionFromSource,
  analyze,
  STORE_FILE,
  LOG_FILE,
};
