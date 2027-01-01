const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const jdSource = fs.readFileSync(path.join(root, "js/adblock/jd.js"), "utf8");
function runJD(body, url = "https://api.m.jd.com/client.action") {
  const results = [];
  vm.runInNewContext(jdSource, {
    $request: { url, method: "POST" },
    $response: { status: 200, body },
    $done: (value) => results.push(value),
    console: { log() {} },
  }, { timeout: 1000 });
  assert.equal(results.length, 1);
  return results[0];
}

test("JD removes old splash images while preserving a successful response", () => {
  const input = { code: "0", images: [{ image: "ad.jpg" }], showTimesDaily: 3, unrelated: "keep" };
  const result = JSON.parse(runJD(JSON.stringify(input), "https://api.m.jd.com/client.action?functionId=start").body);
  assert.deepEqual(result.images, []);
  assert.equal(result.showTimesDaily, 0);
  assert.equal(result.code, "0");
  assert.equal(result.unrelated, "keep");
});

test("JD handles body-routed base64 JSON and keeps Chinese/emoji intact", () => {
  const input = { code: "0", message: "成功🛒", data: { images: [{ image: "ad.jpg" }], showTimesDaily: "2", normal: "商品" } };
  const body = Buffer.from(JSON.stringify(input)).toString("base64");
  const result = JSON.parse(Buffer.from(runJD(body).body, "base64").toString());
  assert.equal(result.message, "成功🛒");
  assert.equal(result.data.normal, "商品");
  assert.deepEqual(result.data.images, []);
  assert.equal(result.data.showTimesDaily, "0");
});

test("JD preserves nested response encodings", () => {
  const data = Buffer.from(JSON.stringify({ images: ["ad"], showTimesDaily: 1 })).toString("base64");
  const result = JSON.parse(runJD(JSON.stringify({ code: 200, data })).body);
  assert.equal(result.code, 200);
  assert.equal(typeof result.data, "string");
  assert.deepEqual(JSON.parse(Buffer.from(result.data, "base64").toString()).images, []);
});

test("JD keeps shopping images and captured diagnostic response shapes untouched", () => {
  for (const input of [
    { code: 200, message: "成功", data: null },
    { code: 200, data: { startupConfig: { enable: 1, frequency: 300 }, crashConfig: { iOSCrash: { enable: 1 } } } },
    { code: "0", data: { images: ["product.jpg"], price: 199, orderId: "example" } },
  ]) {
    const body = JSON.stringify(input);
    assert.equal(Object.keys(runJD(body)).length, 0);
  }
});

test("JD malformed data and invalid URL escaping pass through once", () => {
  for (const body of ["", "<html>error</html>", "not base64?", "e30=invalid", "null", "[]"]) {
    assert.equal(Object.keys(runJD(body)).length, 0);
  }
  assert.equal(Object.keys(runJD("{}", "https://api.m.jd.com/client.action?functionId=%ZZ")).length, 0);
});

test("JD removes identified promotion floors and keeps order/cart/tool floors", () => {
  const input = { data: { floors: [
    { mId: "bannerFloor" }, { mId: "orderIdFloor", data: { orderId: "example" } },
    { mId: "cartFloor" }, { mId: "iconToolFloor" }, { mId: "new-server-floor" },
  ] } };
  const result = JSON.parse(runJD(JSON.stringify(input)).body);
  assert.deepEqual(result.data.floors.map((item) => item.mId), ["orderIdFloor", "cartFloor", "iconToolFloor", "new-server-floor"]);
});

test("JD 16.x cleans home promos, Mine TN floors, bottom AI bar, corner ads, xview2, Tejia, and feed non-ware cards", () => {
  const home = JSON.parse(runJD(JSON.stringify({
    promotionTabs: { content: { data: [{ tabName: "超级秒杀日" }] } },
    floorList: [
      { type: "topTab", floorId: 11995 },
      { type: "hybrid", content: { subFloors: [{ floorId: 13857, isInsertFloor: 1 }] } },
      { type: "hybrid", content: { subFloors: [{ floorId: 12423 }] } },
      { type: "float" },
    ],
    webViewFloorList: [{ id: "ad" }],
  }), "https://api.m.jd.com/client.action?functionId=welcomeHome").body);
  assert.equal(home.promotionTabs, undefined);
  assert.deepEqual(home.webViewFloorList, []);
  assert.deepEqual(home.floorList.map((f) => f.floorId || f.content.subFloors[0].floorId), [11995, 12423]);

  const mine = JSON.parse(runJD(JSON.stringify({
    floors: [
      { mId: "marketTNFloorNew", refId: "orderFloor_v26", data: { tnData: { keep: 1 } } },
      { mId: "marketTNFloorNew", refId: "threeInOneFloor_v26", data: { tnData: { nodes: [] } } },
      {
        mId: "marketTNFloorNew",
        refId: "equityFloor_v26",
        data: {
          tnData: {
            equityList: [{ functionId: "coupon" }],
            equityWhiteCard: { title: "keep-header" },
            concisePlusInfo: { title: "keep-plus" },
            bigSaleFloor: { styleType: 5 },
            cardList: [{ id: 1 }],
            cardListStatic: [{ id: 2 }],
          },
        },
      },
    ],
  }), "https://api.m.jd.com/client.action?functionId=personinfoBusiness").body);
  assert.deepEqual(mine.floors.map((f) => f.refId), ["orderFloor_v26", "equityFloor_v26"]);
  const eqData = mine.floors[1].data.tnData;
  assert.equal(eqData.bigSaleFloor, undefined);
  assert.equal(eqData.cardList, undefined);
  assert.equal(eqData.cardListStatic, undefined);
  assert.equal(eqData.equityWhiteCard.title, "keep-header");
  assert.equal(eqData.concisePlusInfo.title, "keep-plus");
  assert.equal(eqData.equityList.length, 1);

  const surface = JSON.parse(runJD(JSON.stringify({
    result: {
      isOpen: true,
      navType: 1,
      nextNavType: 1,
      navigationVersionType: 1,
      aiJoy: { name: "东东" },
      tnConfig: { templateId: "taroNative:appHome@jdhome_TNDongDong@15.9.0" },
      modeMap: { normal: { navigationAll: [{ functionId: "find", angleSwitch: 1 }] } },
    },
  }), "https://api.m.jd.com/client.action?functionId=readCustomSurfaceList").body);
  assert.equal(surface.result.isOpen, false);
  assert.equal(surface.result.navType, 0);
  assert.equal(surface.result.nextNavType, 0);
  assert.equal(surface.result.navigationVersionType, 0);
  assert.equal(surface.result.aiJoy, undefined);
  assert.equal(surface.result.tnConfig, undefined);
  assert.equal(surface.result.modeMap.normal.navigationAll[0].angleSwitch, 0);

  const corner = JSON.parse(runJD(JSON.stringify({ data: { cornerInfoList: [{ skuMsg: "博世" }] } }), "https://api.m.jd.com/client.action?functionId=cornerCarousel").body);
  assert.deepEqual(corner.data.cornerInfoList, []);

  const xview = JSON.parse(runJD(JSON.stringify({ data: { targets: [{ targetId: 34, layers: [{ name: "红包" }] }], splitLayers: ["1"] } }), "https://api.m.jd.com/client.action?functionId=xview2Config").body);
  assert.deepEqual(xview.data.targets[0].layers, []);
  assert.deepEqual(xview.data.splitLayers, []);

  const feed = JSON.parse(runJD(JSON.stringify({
    wareInfoList: [
      { wareId: "1", itemType: 0, wname: "MacBook" },
      { wareId: "2", itemType: 66, nonWareType: "NON_WARE_TEMPLATE" },
    ],
  }), "https://api.m.jd.com/client.action?functionId=uniformRecommend9c").body);
  assert.deepEqual(feed.wareInfoList.map((w) => w.wareId), ["1"]);

  const tejia = JSON.parse(runJD(JSON.stringify({
    floatLayerList: [{ id: 1 }],
    floorList: [
      { template: "ipaas_community_template_tn", styleId: "00042259" },
      { template: "ipaas_community_template", styleId: "00041260" },
      { template: "ipaas_community_template_tn", tNConfigInfo: { fullGroupVersionCode: "taroNative:tejia_inRecommendFeed@babel_ur_interact@15.4.0" } },
      { template: "ipaas_community_template", bizData: { boardParams: { eventTag: "GoodPriceTipsXViewEventTag" } } },
      { template: "feeds" },
    ],
  }), "https://api.m.jd.com/client.action?functionId=qryAppBabelFloors").body);
  assert.deepEqual(tejia.floatLayerList, []);
  assert.deepEqual(tejia.floorList.map((f) => f.styleId || f.template), ["00042259", "feeds"]);

  const multiTab = JSON.parse(runJD(JSON.stringify({
    upgradeMultiTab: { topTabList: [{ headInfo: { searchInfo: { searchWords: [{ showWord: "新年焕新9.9元" }] } } }] },
  }), "https://api.m.jd.com/client.action?functionId=queryUpgradeMultiTab").body);
  assert.deepEqual(multiTab.upgradeMultiTab.topTabList[0].headInfo.searchInfo.searchWords, []);

  const videoHb = JSON.parse(runJD(JSON.stringify({
    data: { isShow: 1, popHb: "1", desktopWidgetFlag: true, popAlertInfo: {}, popTipInfo: {}, keep: 1 },
  }), "https://api.m.jd.com/client.action?functionId=videoHb_newCustomerHbLayer").body);
  assert.equal(videoHb.data.isShow, 0);
  assert.equal(videoHb.data.popHb, "0");
  assert.equal(videoHb.data.desktopWidgetFlag, false);
  assert.equal(videoHb.data.popAlertInfo, undefined);
  assert.equal(videoHb.data.keep, 1);

  const basic = JSON.parse(runJD(JSON.stringify({
    data: {
      JDFoundationConfig: { brUpdateConfig: { dcbEnable: "1", appDcbEnable: "1", dcbWhiteList: ["search"], coldStartWhitelist: ["welcomeHome"] } },
      JDTabBar: { immersiveNaviWithB: { value: "1" }, StartSwitch2026: { value: "1" }, startSwitch2026Downgrade: { value: "0" } },
    },
  }), "https://api.m.jd.com/client.action?functionId=basicConfig").body);
  assert.equal(basic.data.JDFoundationConfig.brUpdateConfig.dcbEnable, "0");
  assert.equal(basic.data.JDFoundationConfig.brUpdateConfig.appDcbEnable, "0");
  assert.deepEqual(basic.data.JDFoundationConfig.brUpdateConfig.dcbWhiteList, []);
  assert.deepEqual(basic.data.JDFoundationConfig.brUpdateConfig.coldStartWhitelist, []);
  assert.equal(basic.data.JDTabBar.immersiveNaviWithB.value, "0");
  assert.equal(basic.data.JDTabBar.StartSwitch2026.value, "0");
  assert.equal(basic.data.JDTabBar.startSwitch2026Downgrade.value, "1");
});

test("Xiaohongshu jq rules produce arrays and objects with their native types", (t) => {
  if (spawnSync("jq", ["--version"]).status !== 0) return t.skip("jq is unavailable");
  const module = fs.readFileSync(path.join(root, "Script/Xiaohongshu.sgmodule"), "utf8");
  const expressions = module.split("\n").filter((line) => line.startsWith("http-response-jq ")).map((line) => line.match(/ '(.*)'$/)[1]);
  const banner = spawnSync("jq", [expressions[0]], {
    input: JSON.stringify({ data: { banner: "ad" } }), encoding: "utf8",
  });
  assert.equal(banner.status, 0, banner.stderr);
  assert.deepEqual(JSON.parse(banner.stdout).data, {});
  let body = JSON.stringify({ data: { items: [1], hint_words: [1], queries: [1], hint_word: { text: "ad" } } });
  for (const expression of expressions.slice(1)) {
    const result = spawnSync("jq", [expression], { input: body, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    body = result.stdout;
  }
  const result = JSON.parse(body);
  assert.deepEqual(result.data.items, []);
  assert.deepEqual(result.data.hint_words, []);
  assert.deepEqual(result.data.queries, []);
  assert.deepEqual(result.data.hint_word, {});
});
