const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const scriptSource = fs.readFileSync(path.join(root, "js/adblock/dongqiudi.js"), "utf8");
const moduleText = fs.readFileSync(path.join(root, "Script/Dongqiudi.sgmodule"), "utf8");

function runDqd(url, body, status = 200) {
  const results = [];
  vm.runInNewContext(scriptSource, {
    $request: { url, method: "GET" },
    $response: { status, body: typeof body === "string" ? body : JSON.stringify(body) },
    $done: (value) => results.push(value),
    console: { log() {} },
  }, { timeout: 1000 });
  assert.equal(results.length, 1, "script must call $done exactly once");
  return results[0];
}

function unchanged(result) {
  assert.equal(Object.keys(result).length, 0);
}

test("Dongqiudi module patterns cover target endpoints with optional ports and avoid unrelated paths", () => {
  const scriptLine = moduleText.split("\n").find((line) => line.startsWith("懂球帝去广告 = "));
  assert.ok(scriptLine);
  const rawPattern = scriptLine.split("pattern=")[1].split(/,\s*script-path=/)[0];
  const re = new RegExp(rawPattern.replace(/^\(\?i\)/, ""), "i");

  for (const url of [
    "https://voc.dongdianqiu.com/app/adconfig",
    "https://voc.dongdianqiu.com:443/app/adconfig?v=1",
    "https://article.dongdianqiu.com/common/sidebar?version=867",
    "https://detail.dongdianqiu.com/v2/article/detail/6801618",
    "https://api.dongdianqiu.com/app/config/getteenagerinfo?version=867",
    "https://api.dongdianqiu.com/v3/user/config/get?version=867",
    "https://api.dongdianqiu.com/v3/startup/app/Global/entrance?version=867",
    "https://api.dongdianqiu.com/v3/startup/app/config/mainMenu?version=867",
    "https://api.dongdianqiu.com/v3/startup/app/miniprogram/list?tab_id=1",
    "https://api.dongdianqiu.com/v3/device/app/device/info?version=867",
    "https://api.dongdianqiu.com/v3/archive/app/tabs/getlists?id=1",
    "https://api.dongdianqiu.com/v3/archive/app/tabs/getMetaLists?version=867",
    "https://api.dongdianqiu.com/v2/zctab/tabs?version=867",
    "https://api.dongdianqiu.com/v2/user/is_login?version=867",
    "https://api.dongdianqiu.com/v2/config/match_menu?version=867",
    "https://api.dongdianqiu.com/data/detail/match/54533720",
    "https://api.dongdianqiu.com/data/match/pre_analysis_v1/54533720",
    "https://api.dongdianqiu.com/data/index?app=dqd",
    "https://api.dongdianqiu.com/data/tab/new/soccer?init=1",
    "https://api.dongdianqiu.com/data/tab/league/new/4",
    "https://api.dongdianqiu.com/data/tab/fav_new",
  ]) {
    assert.ok(re.test(url), `expected script pattern to match ${url}`);
  }

  for (const url of [
    "https://api.dongdianqiu.com/v2/article/6801202/comment",
    "https://api.dongdianqiu.com/v2/config/data_menu",
    "https://api.dongdianqiu.com/data/overview/match/54533720",
    "https://cc.xiaohongdan.com/?from=tab",
  ]) {
    assert.equal(re.test(url), false, `expected script pattern not to match ${url}`);
  }

  assert.match(moduleText, /^DOMAIN,footy\.dongdianqiu\.com,REJECT/m);
  assert.match(moduleText, /^DOMAIN,sdkquic\.e\.qq\.com,REJECT/m);
  assert.doesNotMatch(moduleText, /^DOMAIN(?:-SUFFIX)?,cc\.xiaohongdan\.com,REJECT/m);
});

test("Dongqiudi cleans adconfig, user shake config, global entrance, teenager mode, and zctab", () => {
  const adcfg = JSON.parse(runDqd("https://voc.dongdianqiu.com/app/adconfig", {
    pgid_switch: 1,
    splash_time_out: 5000,
    ad_start_pos: 6,
    ad_interval: 8,
    sdk_native_shake_disabled: false,
    back_hosts: ["hcz-static.pingan.com.cn"],
    app_loading_price_map: { cold: { "100": { value: "18" } } },
    click_area: { daily_num: 1, extend_top: 10, extend_bottom: 10 },
    custom_app_loading: { open: 1, show_skip_button: 0, show_time: 2000 },
    polling_settings: { polling_enabled: true, pgid_list: ["1.2.1"], group_id: "ios" },
  }).body);
  assert.equal(adcfg.pgid_switch, 0);
  assert.equal(adcfg.splash_time_out, 0);
  assert.equal(adcfg.ad_start_pos, 9999);
  assert.equal(adcfg.ad_interval, 9999);
  assert.equal(adcfg.sdk_native_shake_disabled, true);
  assert.deepEqual(adcfg.back_hosts, []);
  assert.deepEqual(adcfg.app_loading_price_map, {});
  assert.deepEqual(adcfg.click_area, { daily_num: 0, extend_top: 0, extend_bottom: 0 });
  assert.deepEqual(adcfg.custom_app_loading, { open: 0, show_skip_button: 1, show_time: 0 });
  assert.equal(adcfg.polling_settings.polling_enabled, false);
  assert.deepEqual(adcfg.polling_settings.pgid_list, []);

  const userCfg = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/user/config/get", {
    code: 0, data: { ad_support_shake: 1 },
  }).body);
  assert.equal(userCfg.data.ad_support_shake, 0);

  const entrance = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/startup/app/Global/entrance", {
    config: {
      start_image_duration: 90,
      ad_page_turning_tab: [1, 114],
      ad_emoji: ["[年度最佳]"],
      client_ads_report: true,
      is_h_cooperation: true,
      match_refresh_interval: 10,
    },
  }).body);
  assert.equal(entrance.config.start_image_duration, 0);
  assert.deepEqual(entrance.config.ad_page_turning_tab, []);
  assert.deepEqual(entrance.config.ad_emoji, []);
  assert.equal(entrance.config.client_ads_report, false);
  assert.equal(entrance.config.is_h_cooperation, false);
  assert.equal(entrance.config.match_refresh_interval, 10);

  const teen = JSON.parse(runDqd("https://api.dongdianqiu.com/app/config/getteenagerinfo", {
    code: "200", data: { status: 0, is_show_popup: "1", teenagerinfo: { desc: [] } },
  }).body);
  assert.equal(teen.data.status, 1);
  assert.equal(teen.data.is_show_popup, "0");

  const zctab = JSON.parse(runDqd("https://api.dongdianqiu.com/v2/zctab/tabs", {
    code: "0", data: { top: [{ id: "1", label: "预测" }], pay: { vip_center_scheme: "x" } },
  }).body);
  assert.deepEqual(zctab.data.top, []);
  assert.deepEqual(zctab.data.pay, {});
});

test("Dongqiudi disables login/device lottery flags while preserving user profile and overwrites sidebar cache", () => {
  const login = JSON.parse(runDqd("https://api.dongdianqiu.com/v2/user/is_login", {
    logined: true,
    user: {
      id: 123,
      username: "Tester",
      is_old_h_paid: true,
      user_pay_type: 57344,
      ext: JSON.stringify({
        vipType: -1,
        lott_tag: 1,
        comment_ip_show_type: 2,
        user_glb_type: 1,
        user_glb_p_type: 1,
        user_glb_type_new: "1",
      }),
      hometeam: { name: "巴塞罗那" },
    },
  }).body);
  assert.equal(login.user.username, "Tester");
  assert.equal(login.user.hometeam.name, "巴塞罗那");
  assert.equal(login.user.is_old_h_paid, false);
  assert.equal(login.user.user_pay_type, 0);
  const ext = JSON.parse(login.user.ext);
  assert.equal(ext.lott_tag, 0);
  assert.equal(ext.user_glb_type, 0);
  assert.equal(ext.user_glb_p_type, 0);
  assert.equal(ext.user_glb_type_new, "0");
  assert.equal(ext.comment_ip_show_type, 2);

  const device = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/device/app/device/info", {
    code: 0,
    data: {
      device: { is_old_h_paid: true, device_glb_type: 1, is_d_plus_white: true, cold_launch_page_scheme: "dongqiudi://promo" },
      d_plus_info: { product_price: 12 },
    },
  }).body);
  assert.equal(device.data.device.device_glb_type, 0);
  assert.equal(device.data.device.is_old_h_paid, false);
  assert.equal(device.data.device.is_d_plus_white, false);
  assert.equal(device.data.device.cold_launch_page_scheme, "");
  assert.equal(device.data.d_plus_info, undefined);

  const sidebar = JSON.parse(runDqd("https://article.dongdianqiu.com/common/sidebar", {
    code: 0,
    data: [
      { id: 1, name: "红钻充值", type: "invisible", module_type: "red_diamond_recharge" },
      { id: 2, name: "球衣编辑器", type: "link", scheme: "dongqiudi:///url/x" },
    ],
  }).body);
  assert.equal(sidebar.data.length, 1);
  assert.equal(sidebar.data[0].type, "invisible");
  assert.equal(sidebar.data[0].module_type, "");
  unchanged(runDqd("https://article.dongdianqiu.com/common/sidebar", sidebar));
});

test("Dongqiudi cleans menus, miniprogram, feed lottery/ads, article ads, match detail, pre-analysis, and match lists", () => {
  const mainMenu = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/startup/app/config/mainMenu", {
    data: {
      default_index: 2,
      menu_list: [
        { id: 999, label: "预测", api: "https://n.dongdianqiu.com/webapp/dong-lot.html", tab_list: [] },
        { id: 356, label: "评分", api: "https://cc.xiaohongdan.com?from=tab", tab_list: [] },
        {
          id: 1,
          label: "头条",
          api: "https://api.dongdianqiu.com/v3/archive/app/tabs/getlists?id=1",
          tab_list: [
            { id: 1, label: "头条", api: "https://api.dongdianqiu.com/v3/archive/app/tabs/getlists?id=1" },
            { id: 58, label: "彩经", api: "https://cc.xiaohongdan.com/h5/caijing?from=tab" },
            { id: 355, label: "晒单", api: "https://zcsd.xiaohongdan.com/?from=toutiao" },
            { id: 3, label: "英超", api: "https://api.dongdianqiu.com/v3/archive/app/tabs/getlists?id=3" },
          ],
        },
      ],
    },
  }).body);
  assert.deepEqual(mainMenu.data.menu_list.map((m) => m.label), ["评分", "头条"]);
  assert.equal(mainMenu.data.default_index, 1);
  assert.deepEqual(mainMenu.data.menu_list[1].tab_list.map((t) => t.label), ["头条", "英超"]);

  const matchMenu = JSON.parse(runDqd("https://api.dongdianqiu.com/v2/config/match_menu", {
    data: {
      list: [
        {
          id: 2000,
          label: "重要",
          tabs: [
            { id: 10, label: "综合", type: "hot", api: "https://api.dongdianqiu.com/data/tab/new/important" },
            { id: 125, label: "竞北", type: "important", api: "https://api.dongdianqiu.com/data/tab/lotzc/new/4" },
          ],
        },
        {
          id: 12,
          label: "全部",
          tabs: [
            { id: 1000, label: "全球", type: "whole", api: "https://api.dongdianqiu.com/data/tab/new/whole" },
            { id: 1005, label: "专业版", type: "realtime", api: "https://sport-data-magicball.dongdianqiu.com/v1/list/lottery_realtime" },
            { id: 1004, label: "即时", type: "realtime", api: "https://api.dongdianqiu.com/data/tab/lottery/new/realtime" },
            { id: 1001, label: "001", type: "lotzc", api: "https://api.dongdianqiu.com/data/tab/lotzc/new/1" },
          ],
        },
      ],
    },
  }).body);
  assert.deepEqual(matchMenu.data.list[0].tabs.map((t) => t.label), ["综合"]);
  assert.deepEqual(matchMenu.data.list[1].tabs.map((t) => t.label), ["全球"]);

  const mini = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/startup/app/miniprogram/list", {
    data: {
      channels: [{
        name: "热门频道",
        list: [
          { id: 2, name: "梗视频", scheme: "dongqiudi://v1/videoFullscreen/geng" },
          { id: 6, name: "晒单", scheme: "https://zcsd.xiaohongdan.com/" },
          { id: 25, name: "足坛股市", scheme: "https://cc.xiaohongdan.com/h5/ec/stock" },
          { id: 24, name: "超迷足球", scheme: "https://redirect.dongdianqiu.com/to?dqd_type=game" },
        ],
      }],
    },
  }).body);
  assert.deepEqual(mini.data.channels[0].list.map((x) => x.name), ["梗视频"]);

  const feed = JSON.parse(runDqd("https://api.dongdianqiu.com/v3/archive/app/tabs/getlists?id=1", {
    articles: [
      { id: 1, title: "正常新闻", stat_data: { mode: "hot" }, teenager_filter: 0, is_business_ad: 0 },
      { id: 2, title: "竞彩拆解", stat_data: { mode: "lottery" }, teenager_filter: 1 },
      { id: 3, title: "晒单推广", scheme: "https://zcsd.aisportsapp.com/?from=1" },
      { id: 4, title: "商业推广", is_business_ad: 1 },
      { id: 5, title: "足彩标签", feedback_list: [{ type: "customtag", content: "足彩" }] },
    ],
    recommend: [
      { id: 10, title: "正常推荐" },
      { id: 11, title: "广告推荐", label: "广告" },
    ],
  }).body);
  assert.deepEqual(feed.articles.map((a) => a.id), [1]);
  assert.deepEqual(feed.recommend.map((r) => r.id), [10]);

  const article = JSON.parse(runDqd("https://detail.dongdianqiu.com/v2/article/detail/6801618", {
    code: 0,
    data: { article_id: "6801618", dqd_ads: "ad_html", not_show_m_ad: 0, is_pay_show: 1, infos: { column: { show_ad: 1 } } },
  }).body);
  assert.equal(article.data.dqd_ads, "");
  assert.equal(article.data.not_show_m_ad, 1);
  assert.equal(article.data.is_pay_show, 0);
  assert.equal(article.data.infos.column.show_ad, 0);

  const matchDetail = JSON.parse(runDqd("https://api.dongdianqiu.com/data/detail/match/54533720", {
    matchSample: { match_id: "54533720", match_plan_num: 3 },
    live_expert_infos: [{ id: 1 }],
    enable_live_bid: true,
    tabs: {
      tabs_default: "expert",
      list: [
        { title: "评分", tab: "score", url: "https://n.dongdianqiu.com/webapp/matchPlayerScore.html" },
        { title: "赛况", tab: "matchinfo", url: "https://topic.dongdianqiu.com/webapp/overview/overview.html" },
        { title: "情报", tab: "intelligence", url: "https://n.dongdianqiu.com/webapp/lot_intelligence.html" },
        { title: "分析", tab: "analysis", url: "https://n.dongdianqiu.com/webapp/preAnalysis.html" },
        { title: "专家", tab: "expert", url: "https://n.dongdianqiu.com/webapp/plan.html" },
        { title: "指数", tab: "bonus", url: "https://n.dongdianqiu.com/webapp/lotteryOdds.html" },
      ],
    },
  }).body);
  assert.deepEqual(matchDetail.tabs.list.map((t) => t.tab), ["score", "matchinfo", "analysis"]);
  assert.equal(matchDetail.tabs.tabs_default, "score");
  assert.equal(matchDetail.matchSample.match_plan_num, 0);
  assert.deepEqual(matchDetail.live_expert_infos, []);
  assert.equal(matchDetail.enable_live_bid, false);

  const pre = JSON.parse(runDqd("https://api.dongdianqiu.com/data/match/pre_analysis_v1/54533720", {
    battle_history: { list: [{ id: 1 }] },
    ad_pages: { title: "大数据锦囊" },
    plans: [{ id: 1 }],
    plan_scheme: "dongqiudi://plan",
    asian_plans: { plans: [1], expert_plans: [2], recommend_asia_plan: [3], total_expert_plans: "46" },
  }).body);
  assert.equal(pre.ad_pages, undefined);
  assert.deepEqual(pre.plans, []);
  assert.equal(pre.plan_scheme, "");
  assert.deepEqual(pre.asian_plans, { plans: [], expert_plans: [], recommend_asia_plan: [], total_expert_plans: "0" });
  assert.equal(pre.battle_history.list.length, 1);

  const soccer = JSON.parse(runDqd("https://api.dongdianqiu.com/data/tab/new/soccer", {
    list: [{
      match_id: "1", team_A_name: "巴萨", match_plan_num: 5, tips_num: 11,
      zc_tag: "竞彩", zc_issue_num: "001", home: "1.80", draw: "3.50", away: "4.20", hdp: "-0.5",
    }],
  }).body);
  assert.equal(soccer.list[0].team_A_name, "巴萨");
  assert.equal(soccer.list[0].match_plan_num, 0);
  assert.equal(soccer.list[0].tips_num, 0);
  assert.equal(soccer.list[0].zc_tag, "");
  assert.equal(soccer.list[0].home, "");
  assert.equal(soccer.list[0].hdp, "");
});

test("Dongqiudi passes through malformed bodies, non-200 status, unknown routes, and clean payloads", () => {
  for (const body of ["", "<html>err</html>", "null", "[]"]) {
    unchanged(runDqd("https://api.dongdianqiu.com/v3/user/config/get", body));
  }
  unchanged(runDqd("https://api.dongdianqiu.com/v3/user/config/get", { data: { ad_support_shake: 1 } }, 500));
  unchanged(runDqd("https://api.dongdianqiu.com/v2/article/1/comment", { data: { ad_support_shake: 1 } }));
  unchanged(runDqd("https://api.dongdianqiu.com/v3/user/config/get", { data: { ad_support_shake: 0 } }));
});
