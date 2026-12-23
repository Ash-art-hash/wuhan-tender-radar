// 官方数据接口配置
// 拿到官方接口文档后，只需在此填入凭据与地址，无需改动抓取主逻辑。
// 可通过环境变量覆盖（线上部署时用环境变量注入，避免把密钥写进源码）。

function env(key, fallback) {
  return process.env[key] !== undefined && process.env[key] !== '' ? process.env[key] : fallback;
}

module.exports = {
  // 每天定时抓取时间（北京时间 24 小时制）。留空则走间隔模式（见下）。
  // 实时模式：留空 + crawlIntervalMinutes=30，每 30 分钟抓取一次并增量推送。
  crawlTime: env('CRAWL_TIME', ''),
  // 间隔抓取周期（分钟），crawlTime 为空时生效。默认每 30 分钟。
  crawlIntervalMinutes: parseInt(env('CRAWL_INTERVAL', '30'), 10),
  // 是否启用后台定时抓取：线上设为 1；本地预览为避免探测超时可设为 0
  autoCrawl: env('AUTO_CRAWL', '0') === '1', // 武汉版默认关闭服务内定时，由 GitHub Actions 抓取

  // 官方数据接口（数据开放平台）——申请通过后在环境变量或此处填入
  official: {
    // 泰州市公共数据开放平台 https://opendata.taizhou.gov.cn
    taizhou: {
      enabled: env('TZ_API_ENABLED', '0') === '1',
      baseUrl: env('TZ_API_BASE', 'http://opendata.taizhou.gov.cn/gateway/api/1'),
      appKey: env('TZ_APP_KEY', ''),
      appSecret: env('TZ_APP_SECRET', ''),
      clientId: env('TZ_CLIENT_ID', ''),
      // 招标相关接口路径（拿到接口文档后按实际路径填写）
      endpoints: {
        token: env('TZ_EP_TOKEN', '/apifw/getTokenosp'),
        tenderNotice: env('TZ_EP_TENDER', ''), // 招标公告接口
        tenderPlan: env('TZ_EP_PLAN', ''), // 招标计划/意向
        awardNotice: env('TZ_EP_AWARD', ''), // 中标信息接口
      },
    },
    // 江苏省级 / 其他地市可继续在此扩展
  },

  // 第三方结构化 API（备选，需 AppKey）
  thirdParty: {
    enabled: env('GUGU_ENABLED', '0') === '1',
    baseUrl: 'https://api.gugudata.com/metadata/procurement-notices',
    appKey: env('GUGU_APPKEY', ''),
    provinces: ['江苏省'],
  },

  // 微信推送（Server酱 Turbo）—— SendKey 优先从环境变量读取，切勿硬编码进源码
  push: {
    sendKey: env('SERVERCHAN_SENDKEY', ''),
    siteUrl: env('BIDLY_SITE_URL', 'https://tender-radar-15748.app.workbuddy.host/?sharecode=VSGXFN46MR'),
  },
};
