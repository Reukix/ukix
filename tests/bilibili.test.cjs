const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const scriptPath = path.join(root, "js/Bilibili.js");
const modulePath = path.join(root, "Script/Bilibili.sgmodule");
const compiled = new vm.Script(fs.readFileSync(scriptPath, "utf8"));
const moduleText = fs.readFileSync(modulePath, "utf8");

function run({
  url = "https://api.bilibili.com/x/player/wbi/playurl?bvid=BV1fixture&cid=123",
  body = "{}",
  requestBody = undefined,
  requestId = "req-1",
  phase = "response",
  status = 200,
  headers = {},
  store = new Map(),
  httpClient = null,
  argument = 'CDN="upos-sz-mirrorali.bilivideo.com"&BackupCDN="upos-sz-mirrorcos.bilivideo.com"&RewriteBcache="false"&LiveFilter="true"',
  withUngzip = true,
} = {}) {
  const results = [];
  const context = {
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    $request: { id: requestId, url, method: phase === "request" ? "POST" : "GET", headers, ...(requestBody !== undefined ? { body: requestBody } : {}) },
    ...(phase === "response" ? { $response: { status, body, headers: {} } } : {}),
    $argument: argument,
    $persistentStore: {
      read: k => (store.has(k) ? store.get(k) : null),
      write: (v, k) => {
        if (v === null || v === undefined) store.delete(k);
        else store.set(k, String(v));
        return true;
      },
    },
    ...(httpClient ? { $httpClient: httpClient } : {}),
    $utils: withUngzip ? { ungzip: buf => new Uint8Array(zlib.gunzipSync(Buffer.from(buf))) } : {},
    console: { log() {} },
    $done: res => results.push(res),
  };
  compiled.runInNewContext(context, { timeout: 1000 });
  assert.equal(results.length, 1, "script must call $done exactly once");
  return results[0];
}
const unchanged = result => assert.equal(Object.keys(result).length, 0);

function encodeVarint(n) {
  const out = [];
  do {
    const b = n % 128;
    n = Math.floor(n / 128);
    out.push(b | (n ? 128 : 0));
  } while (n);
  return Buffer.from(out);
}
const scalar = (num, val) => Buffer.concat([encodeVarint(num * 8), encodeVarint(val)]);
function blob(num, val) {
  const buf = Buffer.isBuffer(val) ? val : Buffer.from(val);
  return Buffer.concat([encodeVarint(num * 8 + 2), encodeVarint(buf.length), buf]);
}
function grpcFrame(payload, compress = false) {
  const data = compress ? zlib.gzipSync(payload) : payload;
  const header = Buffer.alloc(5);
  header[0] = compress ? 1 : 0;
  header.writeUInt32BE(data.length, 1);
  return Buffer.concat([header, data]);
}
function parseGrpcSingle(buf) {
  const flag = buf[0];
  const len = buf.readUInt32BE(1);
  assert.equal(5 + len, buf.length);
  return { flag, payload: buf.subarray(5) };
}

const TRID = "0000cdc69b510de44c18a0c912283fb3263u";
const Q_DIRECT = `e=abc%2B123=&trid=${TRID}&oi=123&platform=pc&gen=playurlv3&uipk=5&nbs=1&mid=0&deadline=1798834803&os=mcdn&og=hw&upsig=deadbeef&uparams=e,trid,oi,platform,gen,uipk,nbs,mid,deadline,os,og&mcdnid=50066821&buvid=&orderid=0,3`;
const Q_BCACHE = `e=abc%2B123=&trid=${TRID}&oi=123&platform=pc&gen=playurlv3&uipk=5&nbs=1&mid=0&deadline=1798834803&os=bcache&og=ali&upsig=cafebabe&uparams=e,trid,oi,platform,gen,uipk,nbs,mid,deadline,os,og&cdnid=6476`;
const Q_V1_NO_TRID = `e=abc123%3D&mcdnid=50066826&mid=0&nbs=1&og=cos&oi=123&orderid=0%2C3&os=mcdn&platform=pc&sign=d3e543&traceid=tr123&uipk=5&uparams=e%2Cuipk%2Ctrid%2Cdeadline%2Cgen%2Cos%2Cog%2Coi%2Cnbs%2Cplatform%2Cmid&upsig=f436924b&deadline=1798834803&gen=playurlv3`;

test("VOD JSON rewrites edge.mountaintoys.cn, xy*.mcdn.bilivideo.cn and preserves bcache fallback", () => {
  const mountain = `https://xwh4690d.edge.mountaintoys.cn:4483/upgcxcode/10/53/123/123-1-30032.m4s?${Q_DIRECT}`;
  const mountain2 = `https://b-baaa94a6.edge.mountaintoys.cn:4483/upgcxcode/10/53/123/123-1-30032.m4s?${Q_DIRECT}`;
  const bcache = `https://cn-fjqz-cm-01-01.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?${Q_BCACHE}`;
  const mcdnAudio = `https://xy36x139x113x235xy.mcdn.bilivideo.cn:8082/v1/resource/upgcxcode/10/53/123/123-1-30216.m4s?${Q_V1_NO_TRID}`;
  const fixture = {
    code: 0,
    data: {
      dash: {
        video: [{ id: 32, baseUrl: mountain, base_url: mountain, backupUrl: [mountain2, bcache], backup_url: [mountain2, bcache] }],
        audio: [{ id: 30216, baseUrl: mcdnAudio, base_url: mcdnAudio, backupUrl: [], backup_url: [] }],
      },
    },
  };

  const out = JSON.parse(run({ body: JSON.stringify(fixture) }).body);
  const v = out.data.dash.video[0];
  assert.ok(v.baseUrl.startsWith("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?"));
  assert.equal(v.base_url, v.baseUrl);
  assert.equal(v.backupUrl.length, 2);
  assert.ok(v.backupUrl[0].startsWith("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/"));
  assert.equal(v.backupUrl[1], bcache);
  assert.deepEqual(v.backup_url, v.backupUrl);
  assert.ok(!JSON.stringify(v).includes("mountaintoys.cn"));

  // Audio had only /v1/resource/upgcxcode without trid -> recovers trid from sibling video stream!
  const a = out.data.dash.audio[0];
  assert.ok(a.baseUrl.startsWith("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30216.m4s?"));
  assert.ok(a.baseUrl.includes(`trid=${TRID}`));
  assert.ok(a.baseUrl.includes("uparams=e,uipk,trid,"));
  assert.ok(a.baseUrl.includes("e=abc123="));
  assert.ok(!a.baseUrl.includes("sign="));
  assert.ok(!a.baseUrl.includes("traceid="));
  assert.equal(a.backupUrl.length, 1);
  assert.ok(a.backupUrl[0].startsWith("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/"));

  // Running again on rewritten output is a no-op (idempotent).
  unchanged(run({ body: JSON.stringify(out) }));
});

test("RewriteBcache=true also replaces bcache while leaving overseas/Akamai CDNs alone", () => {
  const bcache = `https://cn-fjqz-cm-01-01.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?${Q_BCACHE}`;
  const akamai = `https://upos-hz-mirrorakam.akamaized.net/upgcxcode/10/53/123/123-1-30032.m4s?${Q_BCACHE}`;
  const hk = `https://cn-hk-eq-01-01.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?${Q_BCACHE}`;
  const fixture = {
    data: {
      dash: {
        video: [
          { baseUrl: bcache, backupUrl: [] },
          { baseUrl: akamai, backupUrl: [hk] },
        ],
      },
    },
  };
  unchanged(run({ body: JSON.stringify(fixture) }));
  const out = JSON.parse(run({
    body: JSON.stringify(fixture),
    argument: 'CDN="upos-sz-mirrorali.bilivideo.com"&BackupCDN=""&RewriteBcache="true"',
  }).body);
  assert.ok(out.data.dash.video[0].baseUrl.startsWith("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/"));
  assert.deepEqual(out.data.dash.video[0].backupUrl, []);
  assert.equal(out.data.dash.video[1].baseUrl, akamai);
  assert.deepEqual(out.data.dash.video[1].backupUrl, [hk]);
});

test("PGC durl, raw IP:4480 PCDN, and embedded JSON in feed/index are rewritten", () => {
  const ipPcdn = `http://114.114.114.114:4480/upgcxcode/10/53/999/999.flv?${Q_DIRECT}`;
  const szbdyd = `https://v1d.szbdyd.com/upgcxcode/10/53/999/999.flv?${Q_DIRECT}`;
  const pgc = { code: 0, result: { video_info: { durl: [{ order: 1, url: ipPcdn, backup_url: [szbdyd] }] } } };
  const pgcOut = JSON.parse(run({
    url: "https://api.bilibili.com/pgc/player/web/v2/playurl?ep_id=1",
    body: JSON.stringify(pgc),
  }).body);
  assert.ok(pgcOut.result.video_info.durl[0].url.startsWith("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/"));
  assert.ok(!JSON.stringify(pgcOut).includes("szbdyd.com"));
  assert.ok(!JSON.stringify(pgcOut).includes("114.114.114.114"));

  const inner = JSON.stringify({ dash: { video: [{ baseUrl: szbdyd, backupUrl: [] }] } });
  const feed = { data: { items: [{ title: "如何屏蔽pcdn", player_args: inner }] } };
  const feedOut = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/feed/index?idx=1",
    body: JSON.stringify(feed),
  }).body);
  assert.equal(feedOut.data.items[0].title, "如何屏蔽pcdn");
  const innerOut = JSON.parse(feedOut.data.items[0].player_args);
  assert.ok(innerOut.dash.video[0].baseUrl.startsWith("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/"));
});

test("Web HTML __playinfo__ and Live HTML __NEPTUNE_IS_MY_WAIFU__ rewrite safely", () => {
  const mountain = `https://xwh4690d.edge.mountaintoys.cn:4483/upgcxcode/10/53/123/123.m4s?${Q_DIRECT}`;
  const html = `<!doctype html><html><head><script>window.__playinfo__=${JSON.stringify({
    code: 0,
    data: { dash: { video: [{ baseUrl: mountain, backupUrl: [] }] } },
  })}</script><script>var keep="</script><div>ok</div>";</script></head></html>`;
  const res = run({ url: "https://www.bilibili.com/video/BV1fixture/", body: html });
  assert.ok(res.body.includes("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123.m4s?"));
  assert.ok(!res.body.includes("mountaintoys.cn"));
  assert.ok(res.body.includes('var keep="</script><div>ok</div>";'));
  unchanged(run({ url: "https://www.bilibili.com/video/BV1fixture/", body: res.body }));
});

test("Live getRoomPlayInfo filters PCDN/MCDN hosts while preserving official gotcha/bcache hosts and never emptying url_info", () => {
  const livePayload = {
    code: 0,
    data: {
      playurl_info: {
        playurl: {
          stream: [{
            protocol_name: "http_stream",
            format: [{
              format_name: "flv",
              codec: [
                {
                  codec_name: "avc",
                  url_info: [
                    { host: "https://d1--cn-gotcha208.bilivideo.com", extra: "cdn=cn-gotcha208&os=mcdn" },
                    { host: "https://xy1x2x3x4xy.mcdn.bilivideo.cn:4483", extra: "mcdnid=123" },
                    { host: "https://cn-jxnc-cm-01-01.bilivideo.com", extra: "cdn=cn-gotcha01" },
                    { host: "https://d1--cn-gotcha04b.bilivideo.com", extra: "cdn=cn-gotcha04b" },
                  ],
                },
                {
                  // Edge case: if all hosts are PCDN, keep them so stream does not break completely.
                  codec_name: "hevc",
                  url_info: [
                    { host: "https://d1--cn-gotcha208.bilivideo.com", extra: "cdn=cn-gotcha208" },
                  ],
                },
              ],
            }],
          }],
        },
      },
    },
  };
  const out = JSON.parse(run({
    url: "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?room_id=21452505",
    body: JSON.stringify(livePayload),
  }).body);
  const codecs = out.data.playurl_info.playurl.stream[0].format[0].codec;
  assert.deepEqual(codecs[0].url_info.map(u => u.host), [
    "https://cn-jxnc-cm-01-01.bilivideo.com",
    "https://d1--cn-gotcha04b.bilivideo.com",
  ]);
  assert.equal(codecs[1].url_info.length, 1);

  // LiveFilter=false leaves Live response untouched.
  unchanged(run({
    url: "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?room_id=21452505",
    body: JSON.stringify(livePayload),
    argument: 'LiveFilter="false"',
  }));
});

test("gRPC PlayViewUnite handles uncompressed & gzip frames, DashVideo (1/2), DashItem (2/3), ResponseUrl (4/5), Any wrapper, and preserves non-URL titles", () => {
  const mountain = `https://xwh4690d.edge.mountaintoys.cn:4483/upgcxcode/10/53/123/123-1-30032.m4s?${Q_DIRECT}`;
  const mcdnAudio = `https://xy36x139x113x235xy.mcdn.bilivideo.cn:8082/v1/resource/upgcxcode/10/53/123/123-1-30216.m4s?${Q_V1_NO_TRID}`;
  const szbdyd = `https://v1d.szbdyd.com/upgcxcode/10/53/123/123.flv?${Q_DIRECT}`;

  const dashVideo = Buffer.concat([blob(1, mountain), blob(2, mountain), scalar(3, 500000), scalar(4, 7)]);
  const dashAudio = Buffer.concat([scalar(1, 30216), blob(2, mcdnAudio), scalar(4, 128000)]);
  const responseUrl = Buffer.concat([scalar(1, 1), scalar(2, 60000), scalar(3, 1024), blob(4, szbdyd), blob(5, szbdyd)]);
  const stream = Buffer.concat([blob(1, scalar(1, 80)), blob(2, dashVideo), blob(3, blob(1, responseUrl))]);
  const vodInfo = Buffer.concat([blob(4, stream), blob(5, dashAudio)]);
  const anyWrapper = Buffer.concat([blob(1, "type.googleapis.com/bilibili.app.playerunite.v1.PlayViewUniteReply"), blob(2, blob(1, vodInfo))]);
  const viewReply = Buffer.concat([blob(1, "如何屏蔽B站pcdn和mcdn.bilivideo.cn"), blob(9, anyWrapper), blob(99, Buffer.from([0xde, 0xad, 0xbe, 0xef]))]);

  for (const compress of [false, true]) {
    const rawGrpc = grpcFrame(viewReply, compress);
    const res = run({
      url: "https://grpc.biliapi.net/bilibili.app.playerunite.v1.Player/PlayViewUnite",
      body: new Uint8Array(rawGrpc),
    });
    assert.ok(res.body instanceof Uint8Array);
    const parsed = parseGrpcSingle(Buffer.from(res.body));
    assert.equal(parsed.flag, 0);
    const text = parsed.payload.toString("utf8");
    assert.ok(text.includes("如何屏蔽B站pcdn和mcdn.bilivideo.cn"), "title must stay untouched");
    assert.ok(text.includes("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?"));
    assert.ok(text.includes("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/10/53/123/123-1-30032.m4s?"));
    assert.ok(text.includes("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30216.m4s?"));
    assert.ok(text.includes(`trid=${TRID}`));
    assert.ok(text.includes("https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123.flv?"));
    assert.ok(!text.includes("edge.mountaintoys.cn"));
    assert.ok(!text.includes("v1d.szbdyd.com"));
    assert.ok(!text.includes("xy36x139x113x235xy.mcdn.bilivideo.cn"));
    assert.ok(parsed.payload.includes(Buffer.from([0xde, 0xad, 0xbe, 0xef])), "opaque binary field preserved");

    // Re-running on rewritten gRPC frame is a no-op!
    unchanged(run({
      url: "https://grpc.biliapi.net/bilibili.app.playerunite.v1.Player/PlayViewUnite",
      body: res.body,
    }));
  }
});

test("module patterns, Map Local tracker mock, and malformed inputs behave safely", () => {
  const scriptLines = moduleText.split("\n").filter(l => l.includes("type=http-response"));
  const reqScriptLines = moduleText.split("\n").filter(l => l.includes("type=http-request"));
  assert.equal(scriptLines.length, 8);
  assert.equal(reqScriptLines.length, 1);
  const patterns = scriptLines.map(l => new RegExp(l.split("pattern=")[1].split(",requires-body=")[0]));
  const reqPatterns = reqScriptLines.map(l => new RegExp(l.split("pattern=")[1].split(",requires-body=")[0]));

  const shouldMatch = [
    "https://api.bilibili.com/x/player/wbi/playurl?bvid=BV1xx&cid=1",
    "https://api.bilibili.com:443/x/player/playurl?bvid=BV1xx&cid=1",
    "https://app.bilibili.com/x/playurl?avid=1&cid=1",
    "https://api.bilibili.com/pgc/player/web/v2/playurl?ep_id=1",
    "https://app.biliapi.net/x/v2/feed/index?idx=1",
    "https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12",
    "https://api.bilibili.com/x/web-show/res/locs?bvid=BV1sVxv6rEEq&pc_wx_install=1&pf=17&ids=5834",
    "https://api.bilibili.com/x/web-show/wbi/res/locs?pf=0&ids=2837,2836",
    "https://api.bilibili.com/x/web-interface/wbi/view/detail?bvid=BV1sVxv6rEEq&need_operation_card=1",
    "https://api.bilibili.com/x/web-interface/nav",
    "https://api.bilibili.com/x/space/wbi/acc/info?mid=1123911963",
    "https://app.bilibili.com/x/v2/account/mine?platform=ios",
    "https://app.biliapi.net/x/v2/account/mine/ipad?platform=ios",
    "https://app.bilibili.com/x/v2/account/myinfo?mobi_app=iphone_i",
    "https://app.bilibili.com/x/v2/space?vmid=1123911963",
    "https://www.bilibili.com/video/BV1xx411c7mD/",
    "https://live.bilibili.com/21452505?from=search",
    "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?room_id=6",
    "https://api.live.biliapi.net:443/xlive/app-room/v2/index/getRoomPlayInfo?room_id=6",
    "https://grpc.biliapi.net/bilibili.app.playerunite.v1.Player/PlayViewUnite",
    "https://app.bilibili.com:443/bilibili.app.playurl.v1.PlayURL/PlayView",
    "https://grpc.bilibili.com/bilibili.pgc.gateway.player.v2.PlayURL/PlayView",
    "https://grpc.biliapi.com/bilibili.pgc.gateway.player.v1.PlayURL/PlayView",
    "https://grpc.biliapi.net/bilibili.app.viewunite.v1.View/ViewProgress",
    "https://grpc.biliapi.net/bilibili.community.service.dm.v1.DM/DmSegMobile",
    "https://api.bilibili.com/x/player/wbi/v2?aid=117799829772574&cid=44520112630",
    "https://api.bilibili.com/x/v2/dm/wbi/web/seg.so?type=1&oid=44520112630&segment_index=1",
  ];
  for (const url of shouldMatch) {
    assert.ok(patterns.some(re => re.test(url)), `expected pattern match for ${url}`);
  }
  for (const url of [
    "https://grpc.biliapi.net/bilibili.app.viewunite.v1.View/ViewProgress",
    "https://grpc.biliapi.net/bilibili.app.view.v1.View/ViewProgress",
    "https://grpc.biliapi.net/bilibili.community.service.dm.v1.DM/DmSegMobile",
  ]) {
    assert.ok(reqPatterns.some(re => re.test(url)), `expected http-request pattern match for ${url}`);
  }

  const mapLocalLine = moduleText.split("\n").find(l => l.includes("pd-proxy") && l.includes("data-type="));
  assert.ok(mapLocalLine);
  const trackerRe = new RegExp(mapLocalLine.split(" data-type=")[0]);
  assert.ok(trackerRe.test("https://api.bilibili.com/x/pd-proxy/tracker?channel=release"));
  assert.ok(trackerRe.test("https://app.biliapi.net:443/x/pd-proxy/tracker"));

  for (const bad of [
    { status: 403, body: '{"data":{}}' },
    { body: "" },
    { body: "not json" },
    { body: "null" },
    { body: new Uint8Array([0, 0, 0, 99, 1, 2]) },
    { body: new Uint8Array([2, 0, 0, 0, 1, 0]) },
  ]) {
    unchanged(run(bad));
  }
});

test("Web/Desktop rcmd, res/locs, and App feed ad cards (including 去小游戏 ads) are removed while keeping real videos and editorial banners", () => {
  const rcmd = {
    code: 0,
    data: {
      item: [
        { id: 117529, goto: "av", title: "正常视频", business_info: null },
        { id: 0, goto: "ad", title: "《梦幻西游网页版》火爆来袭！", business_info: { ad_cb: "abc", wx_program_info: { appid: "wx123" }, creative_id: 999 } },
        { id: 0, goto: "av", title: "小游戏推广", is_ad: true },
      ],
    },
  };
  const rcmdOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12",
    body: JSON.stringify(rcmd),
  }).body);
  assert.deepEqual(rcmdOut.data.item.map(i => i.id), [117529]);
  unchanged(run({
    url: "https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12",
    body: JSON.stringify(rcmd),
    argument: 'RemoveAd="false"',
  }));

  const locs = {
    code: 0,
    data: {
      "5834": [
        { id: 1, name: "《梦幻西游网页版》", is_ad_loc: true, ad_cb: "cb123", wx_program_info: { appid: "wx1" }, cm_mark: 1 },
      ],
      "4694": [
        { id: 1806364, name: "一口气看完2027跨晚乐子！", is_ad_loc: false, ad_cb: "", cm_mark: 0, ad_desc: "", adver_name: "", contract_id: "", business_mark: null, wx_program_info: null },
        { id: 1806999, name: "广告轮播", is_ad_loc: true, ad_cb: "cb999", cm_mark: 1 },
      ],
    },
  };
  const locsOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/web-show/res/locs?bvid=BV1sVxv6rEEq&pc_wx_install=1&pf=17&ids=5834",
    body: JSON.stringify(locs),
  }).body);
  assert.deepEqual(locsOut.data["5834"], []);
  assert.deepEqual(locsOut.data["4694"].map(i => i.id), [1806364]);

  const mountain = `https://xwh4690d.edge.mountaintoys.cn:4483/upgcxcode/10/53/123/123.m4s?${Q_DIRECT}`;
  const appFeed = {
    code: 0,
    data: {
      items: [
        { card_type: "cm_v2", card_goto: "ad_av", title: "App广告" },
        { card_type: "small_cover_v2", card_goto: "av", title: "正常推荐", player_args: JSON.stringify({ dash: { video: [{ baseUrl: mountain, backupUrl: [] }] } }) },
      ],
    },
  };
  const appFeedOut = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/feed/index?idx=1",
    body: JSON.stringify(appFeed),
  }).body);
  assert.equal(appFeedOut.data.items.length, 1);
  assert.equal(appFeedOut.data.items[0].title, "正常推荐");
  assert.ok(appFeedOut.data.items[0].player_args.includes("upos-sz-mirrorali.bilivideo.com"));
});

test("FakeVip patches cosmetic VIP badge on nav and account/mine only when enabled and logged in without active real VIP", () => {
  const navNonVip = {
    code: 0,
    data: {
      isLogin: true,
      mid: 1123911963,
      uname: "测试用户",
      vipStatus: 0,
      vipType: 0,
      vipDueDate: 0,
      vip_label: { text: "", label_theme: "", img_label_uri_hans_static: "https://i0.hdslb.com/bfs/vip/d7b702ef65a976b20ed854cbd04cb9e27341bb79.png" },
      vip: { type: 0, status: 0, due_date: 0, label: { text: "", img_label_uri_hans_static: "https://i0.hdslb.com/bfs/vip/d7b702ef65a976b20ed854cbd04cb9e27341bb79.png" } },
    },
  };

  // Disabled by default if argument omitted or false
  unchanged(run({ url: "https://api.bilibili.com/x/web-interface/nav", body: JSON.stringify(navNonVip), argument: 'FakeVip="false"' }));

  const navOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/web-interface/nav",
    body: JSON.stringify(navNonVip),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(navOut.data.vipStatus, 1);
  assert.equal(navOut.data.vipType, 2);
  assert.equal(navOut.data.vip_label.text, "年度超大会员");
  assert.equal(navOut.data.vip_label.bg_color, "#FB7299");
  assert.equal(navOut.data.vip_label.use_img_label, true);
  assert.equal(navOut.data.vip_label.img_label_uri_hans_static, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");
  assert.equal(navOut.data.vip.status, 1);
  assert.equal(navOut.data.vip.tv_vip_status, 1);
  assert.equal(navOut.data.vip.super_vip.is_super_vip, true);
  assert.equal(navOut.data.vip.label.img_label_uri_hans_static, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");

  // Logged-out nav and already-active real VIP remain untouched
  unchanged(run({
    url: "https://api.bilibili.com/x/web-interface/nav",
    body: JSON.stringify({ code: 0, data: { isLogin: false, vipStatus: 0 } }),
    argument: 'FakeVip="true"',
  }));
  unchanged(run({
    url: "https://api.bilibili.com/x/web-interface/nav",
    body: JSON.stringify({ code: 0, data: { isLogin: true, vipStatus: 1, vipDueDate: Date.now() + 86400000 } }),
    argument: 'FakeVip="true"',
  }));

  // iOS App account/mine (including international modular_vip_section & vip.label.image)
  const sharedStore = new Map();
  const mineOut = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/account/mine?platform=ios&mobi_app=iphone_i",
    body: JSON.stringify({
      code: 0,
      data: {
        mid: 1123911963,
        vip_type: 0,
        vip: {
          type: 0,
          status: 0,
          due_date: 0,
          label: {
            text: "",
            image: "https://i0.hdslb.com/bfs/vip/d7b702ef65a976b20ed854cbd04cb9e27341bb79.png",
            label_goto: "bilibili://overseas/vip-cashier?from_spmid=vipicon",
          },
        },
        modular_vip_section: {
          title: { text: "开通会员", url: "bilibili://overseas/vip-cashier" },
          subtitle: { text: "更多独家内容" },
          button: { text: "会员中心", url: "bilibili://overseas/vip-cashier" },
        },
      },
    }),
    store: sharedStore,
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(mineOut.data.vip_type, 2);
  assert.equal(mineOut.data.vip.status, 1);
  assert.equal(mineOut.data.vip.super_vip.is_super_vip, true);
  assert.equal(mineOut.data.vip.label.text, "年度超大会员");
  assert.equal(mineOut.data.vip.label.image, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");
  assert.equal(mineOut.data.vip.label.img_label_uri_hans, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");
  assert.equal(mineOut.data.vip.label.label_goto, "");
  assert.equal(mineOut.data.modular_vip_section.title.text, "年度超大会员");
  assert.equal(mineOut.data.modular_vip_section.title.url, "");
  assert.equal(mineOut.data.modular_vip_section.subtitle.text, "2099-01-01到期");
  assert.equal(mineOut.data.modular_vip_section.button.text, "已开通");
  assert.equal(mineOut.data.modular_vip_section.button.url, "");
  assert.equal(sharedStore.get("bilibili_self_mid"), "1123911963");

  // iOS App /x/v2/account/myinfo
  const appMyInfoOut = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/account/myinfo?mobi_app=iphone_i",
    body: JSON.stringify({ code: 0, data: { mid: 1123911963, vip_type: 0, vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } }),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(appMyInfoOut.data.vip.status, 1);
  assert.equal(appMyInfoOut.data.vip.label.image, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");

  // Space /x/space/wbi/acc/info patches self (via DedeUserID cookie) and leaves other users untouched
  const spaceSelf = {
    code: 0,
    data: {
      mid: 1123911963,
      name: "测试用户",
      vip: { type: 0, status: 0, due_date: 0, avatar_subscript: 0, label: { text: "", img_label_uri_hans_static: "https://i0.hdslb.com/bfs/vip/d7b702ef65a976b20ed854cbd04cb9e27341bb79.png" } },
    },
  };
  const spaceOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/space/wbi/acc/info?mid=1123911963&web_location=bilibili-electron",
    headers: { cookie: "SESSDATA=abc; DedeUserID=1123911963; bili_jct=xyz" },
    body: JSON.stringify(spaceSelf),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(spaceOut.data.vip.status, 1);
  assert.equal(spaceOut.data.vip.avatar_subscript, 1);
  assert.equal(spaceOut.data.vip.label.text, "年度超大会员");
  assert.equal(spaceOut.data.vip.label.img_label_uri_hans_static, "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png");
  unchanged(run({
    url: "https://api.bilibili.com/x/space/wbi/acc/info?mid=1123911963",
    headers: { cookie: "DedeUserID=1123911963" },
    body: JSON.stringify(spaceOut),
    argument: 'FakeVip="true"',
  }));
  // Visiting someone else's Space is untouched
  unchanged(run({
    url: "https://api.bilibili.com/x/space/wbi/acc/info?mid=999999",
    headers: { cookie: "DedeUserID=1123911963" },
    body: JSON.stringify({ code: 0, data: { mid: 999999, name: "其他UP主", vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } }),
    argument: 'FakeVip="true"',
  }));

  // iOS App /x/v2/space uses x-bili-mid header or cached self mid when no cookie is present
  const appSpaceByHeader = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/space?vmid=1123911963",
    headers: { "x-bili-mid": "1123911963" },
    body: JSON.stringify({ code: 0, data: { card: { mid: "1123911963", vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } } }),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(appSpaceByHeader.data.card.vip.status, 1);
  const appSpaceOut = JSON.parse(run({
    url: "https://app.bilibili.com/x/v2/space?vmid=1123911963",
    store: sharedStore,
    body: JSON.stringify({ code: 0, data: { card: { mid: "1123911963", vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } } }),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(appSpaceOut.data.card.vip.status, 1);
  assert.equal(appSpaceOut.data.card.vip.label.text, "年度超大会员");
  unchanged(run({
    url: "https://app.bilibili.com/x/v2/space?vmid=888888",
    store: sharedStore,
    body: JSON.stringify({ code: 0, data: { card: { mid: "888888", vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } } }),
    argument: 'FakeVip="true"',
  }));

  // Web /x/web-interface/card and /x/space/myinfo
  const cardOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/web-interface/card?mid=1123911963",
    headers: { Cookie: "DedeUserID=1123911963" },
    body: JSON.stringify({ code: 0, data: { card: { mid: "1123911963", vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } } }),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(cardOut.data.card.vip.status, 1);
  const myInfoOut = JSON.parse(run({
    url: "https://api.bilibili.com/x/space/myinfo",
    body: JSON.stringify({ code: 0, data: { mid: 1123911963, vip: { type: 0, status: 0, due_date: 0, label: { text: "" } } } }),
    argument: 'FakeVip="true"',
  }).body);
  assert.equal(myInfoOut.data.vip.status, 1);
});

test("HideVipQuality strips unplayable VIP-only quality options while keeping playable qualities and real VIP streams", () => {
  const official80 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30080.m4s?${Q_BCACHE}`;
  const official64 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30064.m4s?${Q_BCACHE}`;
  const official116 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30116.m4s?${Q_BCACHE}`;
  const makePlayurl = videos => ({
    code: 0,
    data: {
      quality: 116,
      accept_quality: [120, 116, 80, 64],
      accept_description: ["超清 4K", "高清 1080P60", "高清 1080P", "高清 720P"],
      accept_format: "hdflv2_4k,hdflv2,flv,flv720",
      high_format: { quality: 120, format: "hdflv2_4k" },
      support_formats: [
        { quality: 120, format: "hdflv2_4k", new_description: "4K 超清", need_vip: true },
        { quality: 116, format: "hdflv2", new_description: "1080P 60帧", need_vip: true },
        { quality: 80, format: "flv", new_description: "1080P 高清" },
        { quality: 64, format: "flv720", new_description: "720P 准高清" },
      ],
      format_panel: {
        items: [
          { type: "format", format: { quality: 116, title: "1080P 60帧" } },
          { type: "format_group", format_group: { formats: [{ quality: 120 }, { quality: 80 }] } },
        ],
      },
      dash: { video: videos },
    },
  });

  // Non-VIP: dash.video only has 80 & 64 -> 120 & 116 are stripped, quality clamped to 80
  const nonVip = makePlayurl([{ id: 80, baseUrl: official80, backupUrl: [] }, { id: 64, baseUrl: official64, backupUrl: [] }]);
  const out = JSON.parse(run({ body: JSON.stringify(nonVip) }).body);
  assert.deepEqual(out.data.accept_quality, [80, 64]);
  assert.deepEqual(out.data.accept_description, ["高清 1080P", "高清 720P"]);
  assert.equal(out.data.accept_format, "flv,flv720");
  assert.deepEqual(out.data.support_formats.map(f => f.quality), [80, 64]);
  assert.equal(out.data.format_panel.items.length, 1);
  assert.deepEqual(out.data.format_panel.items[0].format_group.formats.map(f => f.quality), [80]);
  assert.equal(out.data.high_format, null);
  assert.equal(out.data.quality, 80);
  unchanged(run({ body: JSON.stringify(out) }));

  // HideVipQuality="false" leaves locked options untouched
  unchanged(run({ body: JSON.stringify(nonVip), argument: 'HideVipQuality="false"' }));

  // Real VIP: dash.video includes 116 -> 116 stays playable, only missing 120 is stripped
  const realVip = makePlayurl([{ id: 116, baseUrl: official116, backupUrl: [] }, { id: 80, baseUrl: official80, backupUrl: [] }]);
  const vipOut = JSON.parse(run({ body: JSON.stringify(realVip) }).body);
  assert.deepEqual(vipOut.data.accept_quality, [116, 80, 64]);
  assert.equal(vipOut.data.quality, 116);
});

test("HideVipQuality strips locked VIP streams in iOS gRPC PlayViewUnite and PlayView while keeping playable and real VIP streams", () => {
  const official80 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30080.m4s?${Q_BCACHE}`;
  const official64 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30064.m4s?${Q_BCACHE}`;
  const official116 = `https://upos-sz-mirrorali.bilivideo.com/upgcxcode/10/53/123/123-1-30116.m4s?${Q_BCACHE}`;

  const makeStream = (qn, desc, { needVip = false, url = "" } = {}) => {
    const infoParts = [scalar(1, qn), blob(3, desc)];
    if (needVip) infoParts.push(scalar(6, 1));
    const streamParts = [blob(1, Buffer.concat(infoParts))];
    if (url) streamParts.push(blob(2, blob(1, url)));
    return blob(5, Buffer.concat(streamParts));
  };

  const nonVipVod = Buffer.concat([
    scalar(1, 116),
    blob(2, "hdflv2"),
    makeStream(120, "4K 超清", { needVip: true }),
    makeStream(116, "1080P 60帧", { needVip: true }),
    makeStream(80, "1080P 高清", { url: official80 }),
    makeStream(64, "720P 准高清", { url: official64 }),
  ]);
  const nonVipReply = blob(1, nonVipVod);
  const frame = grpcFrame(nonVipReply, false);
  const grpcUrl = "https://grpc.biliapi.net/bilibili.app.playerunite.v1.Player/PlayViewUnite";

  const res = run({ url: grpcUrl, body: frame });
  assert.ok(res.body instanceof Uint8Array);
  const outText = Buffer.from(res.body).toString("utf8");
  assert.ok(!outText.includes("4K 超清"), "locked 4K stream must be removed");
  assert.ok(!outText.includes("1080P 60帧"), "locked 1080P 60fps stream must be removed");
  assert.ok(outText.includes("1080P 高清"), "playable 1080P stream must stay");
  assert.ok(outText.includes("720P 准高清"), "playable 720P stream must stay");
  // VodInfo.quality (field 1) clamped from 116 to 80
  const parsedFrame = parseGrpcSingle(Buffer.from(res.body));
  const vodStart = parsedFrame.payload.indexOf(Buffer.from([0x08, 80]));
  assert.notEqual(vodStart, -1, "VodInfo.quality must be clamped to 80");
  // Idempotent on second pass
  unchanged(run({ url: grpcUrl, body: res.body }));

  // HideVipQuality="false" leaves gRPC untouched when no PCDN URLs exist
  unchanged(run({ url: grpcUrl, body: frame, argument: 'HideVipQuality="false"' }));

  // Real VIP: 116 has playable DashVideo -> 116 stays, only unplayable 120 is removed
  const realVipVod = Buffer.concat([
    scalar(1, 116),
    makeStream(120, "4K 超清", { needVip: true }),
    makeStream(116, "1080P 60帧", { needVip: true, url: official116 }),
    makeStream(80, "1080P 高清", { url: official80 }),
  ]);
  const vipRes = run({ url: grpcUrl, body: grpcFrame(blob(1, realVipVod), true) });
  const vipText = Buffer.from(vipRes.body).toString("utf8");
  assert.ok(!vipText.includes("4K 超清"));
  assert.ok(vipText.includes("1080P 60帧"));
  assert.ok(vipText.includes("1080P 高清"));
});

test("SponsorBlock (空降助手) injects progress bar chapters and airborne danmaku on both iOS gRPC and Web/Desktop", () => {
  function encodeVarintBig(n) {
    const out = [];
    let v = BigInt(n);
    do {
      const b = Number(v & 127n);
      v >>= 7n;
      out.push(b | (v ? 128 : 0));
    } while (v);
    return Buffer.from(out);
  }
  const scalarBig = (num, val) => Buffer.concat([encodeVarintBig(BigInt(num) * 8n), encodeVarintBig(val)]);

  const store = new Map();
  const fetchedUrls = [];
  const mockSponsorItems = [
    { category: "sponsor", actionType: "skip", segment: [60.2, 85.4], videoDuration: 600 },
    { category: "sponsor", actionType: "skip", segment: [88.0, 120.1], videoDuration: 600 }, // merged with 60..85 (gap < 5s) -> [60, 120]
    { category: "sponsor", actionType: "skip", segment: [400, 403], videoDuration: 600 }, // < 5s -> ignored
    { category: "sponsor", actionType: "skip", segment: [420, 460], videoDuration: 600 }, // segment_index=2
  ];
  const httpClient = {
    get(req, cb) {
      fetchedUrls.push(req.url);
      cb(null, { status: 200 }, JSON.stringify(mockSponsorItems));
    },
  };

  // 1. iOS gRPC ViewProgress request prefetches SponsorBlock segments using 47-bit aid -> BV1chmRztE7L
  const vpUrl = "https://grpc.biliapi.net/bilibili.app.viewunite.v1.View/ViewProgress";
  const vpReqBody = grpcFrame(Buffer.concat([scalarBig(1, 117799829772574n), scalarBig(2, 44520112630n)]), false);
  unchanged(run({
    phase: "request",
    url: vpUrl,
    requestId: "vp-1",
    requestBody: vpReqBody,
    store,
    httpClient,
    argument: 'SponsorBlock="true"&SponsorServer="bsbsb.top"',
  }));
  assert.equal(fetchedUrls.length, 1);
  assert.ok(fetchedUrls[0].startsWith("https://bsbsb.top/api/skipSegments?videoID=BV1chmRztE7L&cid=44520112630&"));

  // 2. iOS gRPC ViewProgress response injects merged progress bar chapters ("正片" / "广告")
  const vpResp = run({
    url: vpUrl,
    requestId: "vp-1",
    body: grpcFrame(Buffer.alloc(0), false),
    store,
    argument: 'SponsorBlock="true"',
  });
  assert.ok(vpResp.body instanceof Uint8Array);
  const vpText = Buffer.from(vpResp.body).toString("utf8");
  assert.ok(vpText.includes("广告"));
  assert.ok(vpText.includes("正片"));
  // Idempotent on second pass
  unchanged(run({ url: vpUrl, requestId: "vp-1", body: vpResp.body, store, argument: 'SponsorBlock="true"' }));

  // 3. iOS gRPC DmSegMobile request + response injects native airborne jump danmaku for segment 1 only
  const dmUrl = "https://grpc.biliapi.net/bilibili.community.service.dm.v1.DM/DmSegMobile";
  const dmReqBody = grpcFrame(Buffer.concat([
    scalarBig(1, 117799829772574n),
    scalarBig(2, 44520112630n),
    scalar(3, 1),
    scalar(4, 1),
  ]), false);
  unchanged(run({
    phase: "request",
    url: dmUrl,
    requestId: "dm-1",
    requestBody: dmReqBody,
    store,
    httpClient,
    argument: 'SponsorBlock="true"',
  }));
  // Already cached -> no duplicate HTTP fetch
  assert.equal(fetchedUrls.length, 1);

  const dmResp = run({
    url: dmUrl,
    requestId: "dm-1",
    body: grpcFrame(Buffer.alloc(0), false),
    store,
    argument: 'SponsorBlock="true"',
  });
  const dmText = Buffer.from(dmResp.body).toString("utf8");
  assert.ok(dmText.includes("空指部已就位"));
  assert.ok(dmText.includes("airborne:120000"), "must jump to merged end 120s");
  assert.ok(!dmText.includes("airborne:460000"), "segment 2 airborne must not appear in segment 1");
  unchanged(run({ url: dmUrl, requestId: "dm-1", body: dmResp.body, store, argument: 'SponsorBlock="true"' }));

  // 4. Web & macOS Desktop /x/player/wbi/v2 injects view_points and /x/v2/dm/wbi/web/seg.so injects danmaku
  const webStore = new Map();
  const webV2Out = JSON.parse(run({
    url: "https://api.bilibili.com/x/player/wbi/v2?aid=117799829772574&cid=44520112630",
    body: JSON.stringify({ code: 0, data: { view_points: [] } }),
    store: webStore,
    httpClient,
    argument: 'SponsorBlock="true"',
  }).body);
  assert.deepEqual(
    webV2Out.data.view_points.map(p => [p.from, p.to, p.content]),
    [[0, 60, "正片"], [60, 120, "广告"], [120, 420, "正片"], [420, 460, "广告"], [460, 600, "正片"]],
  );
  // Idempotent on second pass
  unchanged(run({
    url: "https://api.bilibili.com/x/player/wbi/v2?aid=117799829772574&cid=44520112630",
    body: JSON.stringify(webV2Out),
    store: webStore,
    httpClient,
    argument: 'SponsorBlock="true"',
  }));

  // Web seg.so respects ps/pe sub-range (0..120000 includes from=60s; 120000..360000 has none)
  const seg1HalfA = run({
    url: "https://api.bilibili.com/x/v2/dm/wbi/web/seg.so?type=1&oid=44520112630&pid=117799829772574&segment_index=1&ps=0&pe=120000",
    body: new Uint8Array(0),
    store: webStore,
    argument: 'SponsorBlock="true"',
  });
  const seg1Text = Buffer.from(seg1HalfA.body).toString("utf8");
  assert.ok(seg1Text.includes("空降助手：广告结束于 02:00"));
  assert.ok(seg1Text.includes("airborne:120000"));
  unchanged(run({
    url: "https://api.bilibili.com/x/v2/dm/wbi/web/seg.so?type=1&oid=44520112630&pid=117799829772574&segment_index=1&ps=0&pe=120000",
    body: seg1HalfA.body,
    store: webStore,
    argument: 'SponsorBlock="true"',
  }));
  unchanged(run({
    url: "https://api.bilibili.com/x/v2/dm/wbi/web/seg.so?type=1&oid=44520112630&pid=117799829772574&segment_index=1&ps=120000&pe=360000",
    body: new Uint8Array(0),
    store: webStore,
    argument: 'SponsorBlock="true"',
  }));

  // SponsorBlock="false" disables prefetch and injection
  const beforeFetches = fetchedUrls.length;
  unchanged(run({
    phase: "request",
    url: vpUrl,
    requestId: "vp-off",
    requestBody: vpReqBody,
    store: new Map(),
    httpClient,
    argument: 'SponsorBlock="false"',
  }));
  assert.equal(fetchedUrls.length, beforeFetches);
});
