// Bilibili CDN optimizer & SponsorBlock (空降助手): rewrites PCDN/MCDN media URLs to official UPOS mirrors
// across Web/Desktop JSON, HTML SSR, Live getRoomPlayInfo, and iOS/iPadOS gRPC Protobuf.
(() => {
  try {
    if (!$request) return $done({});
    const isResponse = typeof $response !== "undefined";
    const reqUrl = String($request.url || "");
    let rawBody = null;
    if (isResponse) {
      const rawStatus = $response.status !== undefined ? $response.status : $response.statusCode;
      const status = rawStatus === undefined ? 200 : Number(rawStatus);
      if (status !== 200) return $done({});
      rawBody = $response.body;
      if (rawBody === undefined || rawBody === null) return $done({});
    }

    const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
    const args = {};
    for (const part of String(typeof $argument === "string" ? $argument : "").split("&")) {
      const at = part.indexOf("=");
      if (at < 1) continue;
      const key = part.slice(0, at).trim();
      if (!key) continue;
      try {
        args[key] = decodeURIComponent(part.slice(at + 1)).trim().replace(/^"|"$/g, "");
      } catch (_) {
        args[key] = part.slice(at + 1).trim().replace(/^"|"$/g, "");
      }
    }

    const primaryHost = HOST_RE.test(args.CDN || "") ? args.CDN.toLowerCase() : "upos-sz-mirrorali.bilivideo.com";
    const backupHostRaw = (args.BackupCDN ?? "upos-sz-mirrorcos.bilivideo.com").trim();
    const backupHost = backupHostRaw && HOST_RE.test(backupHostRaw) && backupHostRaw.toLowerCase() !== primaryHost
      ? backupHostRaw.toLowerCase()
      : "";
    const rewriteBcache = args.RewriteBcache === "true" || args.RewriteBcache === "1";
    const liveFilter = args.LiveFilter !== "false" && args.LiveFilter !== "0";
    const removeAd = args.RemoveAd !== "false" && args.RemoveAd !== "0";
    const fakeVip = args.FakeVip !== "false" && args.FakeVip !== "0";
    const hideVipQuality = args.HideVipQuality !== "false" && args.HideVipQuality !== "0";
    const sponsorBlock = args.SponsorBlock !== "false" && args.SponsorBlock !== "0";
    const sponsorServerRaw = (args.SponsorServer || "bsb.prts.cc").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    const sponsorServer = HOST_RE.test(sponsorServerRaw) ? sponsorServerRaw.toLowerCase() : "bsb.prts.cc";

    const URL_RE = /^(https?):\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;
    const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
    const XY_MCDN_RE = /^xy\d+x\d+x\d+x\d+xy\./i;
    const BCACHE_HOST_RE = /^(?:cn|ec)-[a-z0-9-]+\.bilivideo\.com$/i;
    const OVERSEA_HOST_RE = /^(?:cn-hk-eq-[a-z0-9-]+\.bilivideo\.com|upos-[a-z0-9-]*ov\.bilivideo\.com|upos-[a-z0-9-]*bstar1\.bilivideo\.com|upos-[a-z0-9-]*akam\.akamaized\.net)$/i;
    const OFFICIAL_UPOS_HOST_RE = /^upos-[a-z0-9-]+\.bilivideo\.com$/i;
    const PCDN_HOST_RE = /(?:^|\.)(?:mcdn\.bilivideo\.(?:cn|com)|mountaintoys\.cn|szbdyd\.com|solseedr?\.cn|ppgslb\.com|ppiocdn\.com|ppio\.cloud|zhenx(?:yun|cloud)\.cn|zxycdn\.cn|ppio\.bilivideo\.com|kodo\.bilivideo\.com)$|pcdn/i;
    const LIVE_PCDN_HOST_RE = /(?:^|\.)(?:mcdn\.bilivideo\.(?:cn|com)|mountaintoys\.cn|szbdyd\.com|solseedr?\.cn|ppgslb\.com|ppiocdn\.com|ppio\.cloud|zhenx(?:yun|cloud)\.cn|zxycdn\.cn)$|pcdn|cn-gotcha2(?:08|09|11)\b/i;
    const LIVE_PCDN_EXTRA_RE = /(?:^|&)(?:os=(?:mcdn|pcdn)|cdn=cn-gotcha2(?:08|09|11)|mcdnid=|pcdn=)(?:&|$)/i;
    const VOD_QUERY_PCDN_RE = /(?:^|[?&])(?:os=(?:mcdn|pcdn)|mcdnid=)(?:&|$)/i;
    const VOD_QUERY_BCACHE_RE = /(?:^|[?&])os=bcache(?:&|$)/i;
    const TRID_RE = /[?&]trid=([^&#"'\\]+)/;
    const TEXT_MARKER_RE = /upgcxcode|mcdn\.bilivideo|mountaintoys|szbdyd|solseed|os=(?:mcdn|pcdn)|mcdnid=|pcdn/i;

    function parseUrl(raw) {
      if (typeof raw !== "string" || raw.length < 12) return null;
      const m = URL_RE.exec(raw);
      if (!m) return null;
      return {
        raw,
        scheme: m[1].toLowerCase(),
        host: m[2].toLowerCase(),
        port: m[3] || "",
        pathname: m[4] || "/",
        search: m[5] || "",
        hash: m[6] || "",
      };
    }

    function isIpHost(host) {
      return (host.startsWith("[") && host.endsWith("]")) || IPV4_RE.test(host);
    }

    function isNonStandardPort(port) {
      return Boolean(port && port !== "80" && port !== "443");
    }

    function isVodMediaUrl(raw) {
      const u = parseUrl(raw);
      if (!u) return false;
      if (u.pathname.includes("/upgcxcode/") || u.pathname.startsWith("/v1/resource/")) return true;
      if (PCDN_HOST_RE.test(u.host) && (/\.(?:m4s|mp4|flv)(?:$|\?)/i.test(u.pathname) || VOD_QUERY_PCDN_RE.test(u.search))) {
        return true;
      }
      return false;
    }

    function classifyVodUrl(raw) {
      const u = parseUrl(raw);
      if (!u) return "other";
      if (!isNonStandardPort(u.port) && !u.pathname.startsWith("/v1/resource/")) {
        if (
          OVERSEA_HOST_RE.test(u.host)
          || OFFICIAL_UPOS_HOST_RE.test(u.host)
          || u.host === primaryHost
          || (backupHost && u.host === backupHost)
        ) {
          return "official";
        }
      }
      if (
        PCDN_HOST_RE.test(u.host)
        || XY_MCDN_RE.test(u.host)
        || isIpHost(u.host)
        || isNonStandardPort(u.port)
        || VOD_QUERY_PCDN_RE.test(u.search)
        || u.pathname.startsWith("/v1/resource/")
      ) {
        return "pcdn";
      }
      if (u.pathname.includes("/upgcxcode/") && !u.host.endsWith(".bilivideo.com") && !u.host.endsWith(".akamaized.net")) {
        return "pcdn";
      }
      if (BCACHE_HOST_RE.test(u.host) || VOD_QUERY_BCACHE_RE.test(u.search)) {
        return rewriteBcache ? "bcache-replace" : "bcache";
      }
      return "official";
    }

    function safeDecode(value) {
      try {
        return decodeURIComponent(value);
      } catch (_) {
        return value;
      }
    }

    function normalizeVodQuery(search, fallbackTrid, forceNormalize) {
      if (!search || !search.startsWith("?")) return search;
      const rawQuery = search.slice(1);
      const needsDecode = forceNormalize || /uparams=[^&]*%2[cC]|e=[^&]*%3[dD]/.test(rawQuery);
      const hasTrid = /(?:^|&)trid=[^&]+/.test(rawQuery);
      const uparamsMatch = /(?:^|&)uparams=([^&]+)/.exec(rawQuery);
      const uparamsList = uparamsMatch ? safeDecode(uparamsMatch[1]).split(",") : [];
      const requiresTrid = uparamsList.includes("trid");

      if (!needsDecode && (!requiresTrid || hasTrid)) return search;

      const pairs = [];
      let foundTrid = false;
      for (const segment of rawQuery.split("&")) {
        if (!segment) continue;
        const eq = segment.indexOf("=");
        const hasEq = eq !== -1;
        const k = hasEq ? segment.slice(0, eq) : segment;
        const v = hasEq ? segment.slice(eq + 1) : "";
        if (forceNormalize && (k === "sign" || k === "traceid")) continue;
        const decodedVal = needsDecode ? safeDecode(v) : v;
        if (k === "trid" && decodedVal) foundTrid = true;
        pairs.push([k, decodedVal, hasEq]);
      }

      if (requiresTrid && !foundTrid) {
        if (!fallbackTrid) return null;
        pairs.push(["trid", fallbackTrid, true]);
      }

      return "?" + pairs.map(([k, v, hasEq]) => (hasEq ? k + "=" + v : k)).join("&");
    }

    function rewriteVodUrl(raw, targetHost, fallbackTrid) {
      const u = parseUrl(raw);
      if (!u) return null;
      let pathname = u.pathname;
      let fromV1Resource = false;

      if (pathname.startsWith("/v1/resource/upgcxcode/")) {
        pathname = pathname.slice("/v1/resource".length);
        fromV1Resource = true;
      } else if (!pathname.includes("/upgcxcode/")) {
        // Legacy /v1/resource/<id> cannot be served on upos-sz-mirror* (returns 403).
        return null;
      }

      const search = normalizeVodQuery(u.search, fallbackTrid, fromV1Resource);
      if (search === null) return null;
      return "https://" + targetHost + pathname + search + u.hash;
    }

    function templateScore(raw) {
      const u = parseUrl(raw);
      if (!u) return -1;
      const cls = classifyVodUrl(raw);
      const isDirectUpgcx = u.pathname.startsWith("/upgcxcode/");
      const isWrappedUpgcx = u.pathname.startsWith("/v1/resource/upgcxcode/");
      const hasTrid = /(?:^|[?&])trid=[^&]+/.test(u.search);
      if (!isDirectUpgcx && !isWrappedUpgcx) return -1;
      let score = 0;
      if (isDirectUpgcx) score += 100;
      else if (isWrappedUpgcx) score += 10;
      if (hasTrid) score += 50;
      if (cls === "official") score += 30;
      else if (cls === "bcache" || cls === "bcache-replace") score += 20;
      return score;
    }

    function optimizeVodUrls(urls, fallbackTrid) {
      const valid = urls.filter(item => typeof item === "string" && item.length > 0);
      if (!valid.length) return null;

      let needsWork = false;
      for (const item of valid) {
        if (!isVodMediaUrl(item)) continue;
        const cls = classifyVodUrl(item);
        if (cls === "pcdn" || cls === "bcache-replace") {
          needsWork = true;
          break;
        }
      }
      if (!needsWork) return null;

      const cleanExisting = [];
      const templates = [];
      for (const item of valid) {
        if (!isVodMediaUrl(item)) {
          cleanExisting.push(item);
          continue;
        }
        const cls = classifyVodUrl(item);
        if (cls === "official" || cls === "bcache") cleanExisting.push(item);
        const score = templateScore(item);
        if (score >= 0) templates.push({ url: item, score });
      }
      templates.sort((a, b) => b.score - a.score);

      const primaryBaseClass = isVodMediaUrl(valid[0]) ? classifyVodUrl(valid[0]) : "other";
      const keepOriginalBase = primaryBaseClass === "official" || primaryBaseClass === "bcache" || primaryBaseClass === "other";

      const result = [];
      const seen = new Set();
      const pushUnique = value => {
        if (!value || seen.has(value)) return;
        seen.add(value);
        result.push(value);
      };

      if (keepOriginalBase) pushUnique(valid[0]);

      if (templates.length) {
        const primaryRewritten = rewriteVodUrl(templates[0].url, primaryHost, fallbackTrid);
        pushUnique(primaryRewritten);
        if (backupHost) {
          const secondTemplate = templates.length > 1 ? templates[1].url : templates[0].url;
          const backupRewritten = rewriteVodUrl(secondTemplate, backupHost, fallbackTrid)
            || rewriteVodUrl(templates[0].url, backupHost, fallbackTrid);
          pushUnique(backupRewritten);
        }
      }

      for (const item of cleanExisting) pushUnique(item);
      if (!result.length) return null;

      const nextBase = result[0];
      const nextBackups = result.slice(1);
      const origBase = valid[0];
      const origBackups = valid.slice(1);
      if (nextBase === origBase && nextBackups.length === origBackups.length && nextBackups.every((u, i) => u === origBackups[i])) {
        return null;
      }
      return { base: nextBase, backups: nextBackups };
    }

    function isLivePcdnEntry(entry) {
      if (!entry || typeof entry !== "object") return false;
      const hostStr = typeof entry.host === "string" ? entry.host : "";
      const extraStr = typeof entry.extra === "string" ? entry.extra : "";
      if (extraStr && LIVE_PCDN_EXTRA_RE.test(extraStr)) return true;
      if (!hostStr) return false;
      const parsed = parseUrl(hostStr.includes("://") ? hostStr : "https://" + hostStr);
      if (!parsed) return LIVE_PCDN_HOST_RE.test(hostStr);
      return (
        LIVE_PCDN_HOST_RE.test(parsed.host)
        || XY_MCDN_RE.test(parsed.host)
        || isIpHost(parsed.host)
        || isNonStandardPort(parsed.port)
      );
    }

    function extractTridFromText(str) {
      const m = TRID_RE.exec(str);
      return m ? safeDecode(m[1]) : "";
    }

    let stats = { vod: 0, live: 0, proto: 0, ad: 0, vip: 0, qn: 0, sb: 0 };
    const FAKE_VIP_DUE = 4070880000000; // 2099-01-01 00:00:00 +08:00 (ms)
    const FAKE_VIP_DUE_SEC = 4070880000; // 2099-01-01 00:00:00 +08:00 (s)
    const SUPER_VIP_IMG_HANS = "https://i0.hdslb.com/bfs/vip/981312c989d8e7b5a0405275c4c021cd1575ab62.png";
    const SUPER_VIP_AVATAR_ICON = "https://i0.hdslb.com/bfs/vip/6d057726b133ed9529dae5b0c304d1de2828d78a.png@80w_80h_1c.webp";

    function patchVipLabel(existing) {
      return Object.assign({}, existing && typeof existing === "object" ? existing : {}, {
        path: SUPER_VIP_IMG_HANS,
        image: SUPER_VIP_IMG_HANS,
        text: "年度超大会员",
        label_theme: "annual_vip",
        text_color: "#FFFFFF",
        bg_style: 1,
        bg_color: "#FB7299",
        border_color: "",
        label_goto: "",
        use_img_label: true,
        img_label_uri_hans: SUPER_VIP_IMG_HANS,
        img_label_uri_hant: SUPER_VIP_IMG_HANS,
        img_label_uri_hans_static: SUPER_VIP_IMG_HANS,
        img_label_uri_hant_static: SUPER_VIP_IMG_HANS,
        label_id: 72,
        label_type: 2,
      });
    }

    function patchVipObject(existing) {
      return Object.assign({}, existing && typeof existing === "object" ? existing : {}, {
        type: 2,
        status: 1,
        vipType: 2,
        vipStatus: 1,
        due_date: FAKE_VIP_DUE,
        vip_pay_type: 1,
        theme_type: 0,
        role: 3,
        avatar_subscript: 1,
        avatar_subscript_url: SUPER_VIP_AVATAR_ICON,
        nickname_color: "#FB7299",
        tv_vip_status: 1,
        tv_vip_pay_type: 1,
        tv_due_date: FAKE_VIP_DUE_SEC,
        avatar_icon: {
          icon_type: 3,
          icon_resource: {
            type: 1,
            url: SUPER_VIP_AVATAR_ICON,
          },
        },
        ott_info: {
          vip_type: 1,
          pay_type: 1,
          pay_channel_id: "",
          status: 1,
          overdue_time: FAKE_VIP_DUE_SEC,
        },
        super_vip: {
          is_super_vip: true,
        },
        label: patchVipLabel(existing && existing.label),
      });
    }

    function getHeaderSelfMid() {
      const headers = $request && $request.headers;
      if (!headers || typeof headers !== "object") return "";
      let cookieMid = "";
      for (const key of Object.keys(headers)) {
        const lower = key.toLowerCase();
        if (lower === "x-bili-mid") {
          const val = String(headers[key] || "").trim();
          if (/^\d+$/.test(val) && val !== "0") return val;
        } else if (lower === "cookie") {
          const m = /(?:^|;\s*)DedeUserID=(\d+)/.exec(String(headers[key] || ""));
          if (m) cookieMid = m[1];
        }
      }
      return cookieMid;
    }

    function saveSelfMid(mid) {
      if (!mid) return;
      try {
        if (typeof $persistentStore !== "undefined" && $persistentStore && typeof $persistentStore.write === "function") {
          $persistentStore.write(String(mid), "bilibili_self_mid");
        }
      } catch (_) {}
    }

    function getSelfMid() {
      const fromHeader = getHeaderSelfMid();
      if (fromHeader) return fromHeader;
      try {
        if (typeof $persistentStore !== "undefined" && $persistentStore && typeof $persistentStore.read === "function") {
          const cached = $persistentStore.read("bilibili_self_mid");
          if (cached) return String(cached).trim();
        }
      } catch (_) {}
      return "";
    }

    function patchMineVipSections(data) {
      if (data.modular_vip_section && typeof data.modular_vip_section === "object") {
        const mvs = data.modular_vip_section;
        if (mvs.title && typeof mvs.title === "object") {
          mvs.title.text = "年度超大会员";
          if ("url" in mvs.title) mvs.title.url = "";
        }
        if (mvs.subtitle && typeof mvs.subtitle === "object") {
          mvs.subtitle.text = "2099-01-01到期";
        }
        if (mvs.button && typeof mvs.button === "object") {
          mvs.button.text = "已开通";
          if ("url" in mvs.button) mvs.button.url = "";
        }
      }
      if (data.vip_section_v2 && typeof data.vip_section_v2 === "object") {
        data.vip_section_v2.title = "年度超大会员";
        data.vip_section_v2.desc = "2099-01-01到期";
        if ("subtitle" in data.vip_section_v2) data.vip_section_v2.subtitle = "2099-01-01到期";
        if ("url" in data.vip_section_v2) data.vip_section_v2.url = "";
      }
      if (data.vip_section && typeof data.vip_section === "object") {
        data.vip_section.title = "年度超大会员";
        if ("url" in data.vip_section) data.vip_section.url = "";
      }
    }

    function applyFakeVip(parsed, url) {
      if (!fakeVip || !parsed || typeof parsed !== "object" || !parsed.data || typeof parsed.data !== "object") {
        return false;
      }
      const data = parsed.data;
      const now = Date.now();

      // Web & macOS Desktop nav (/x/web-interface/nav)
      if (/\/x\/web-interface\/nav(?:\?|$)/i.test(url)) {
        if (data.isLogin !== true) return false;
        if (data.mid) saveSelfMid(data.mid);
        if (data.vipStatus === 1 && Number(data.vipDueDate) > now) return false;
        data.vipStatus = 1;
        data.vipType = 2;
        data.vipDueDate = FAKE_VIP_DUE;
        data.vip_pay_type = 1;
        data.vip_theme_type = 0;
        data.vip_avatar_subscript = 1;
        data.vip_nickname_color = "#FB7299";
        data.vip_label = patchVipLabel(data.vip_label);
        if (data.vip && typeof data.vip === "object") {
          data.vip = patchVipObject(data.vip);
        }
        stats.vip++;
        return true;
      }

      // iOS / iPadOS App mine & myinfo (/x/v2/account/mine(/ipad|/i)? & /x/v2/account/myinfo)
      if (/\/x\/v2\/account\/(?:mine(?:\/(?:ipad|i))?|myinfo)(?:\?|$)/i.test(url)) {
        if (!data.mid) return false;
        saveSelfMid(data.mid);
        if (data.vip && data.vip.status === 1 && Number(data.vip.due_date) > now) return false;
        data.vip_type = 2;
        if ("vip_status" in data) data.vip_status = 1;
        data.vip = patchVipObject(data.vip);
        patchMineVipSections(data);
        stats.vip++;
        return true;
      }

      // Web personal myinfo (/x/space/myinfo)
      if (/\/x\/space\/myinfo(?:\?|$)/i.test(url)) {
        if (!data.mid) return false;
        saveSelfMid(data.mid);
        if (data.vip && data.vip.status === 1 && Number(data.vip.due_date) > now) return false;
        data.vip = patchVipObject(data.vip);
        stats.vip++;
        return true;
      }

      // Web & macOS Desktop Space (/x/space/(wbi/)?acc/info & /x/v2/space/acc/info) — self only
      if (/\/x\/(?:space\/(?:wbi\/)?acc\/info|v2\/space\/acc\/info)(?:\?|$)/i.test(url)) {
        const selfMid = getSelfMid();
        if (!selfMid || !data.mid || String(data.mid) !== selfMid) return false;
        if (data.vip && data.vip.status === 1 && Number(data.vip.due_date) > now) return false;
        data.vip = patchVipObject(data.vip);
        stats.vip++;
        return true;
      }

      // Web/Desktop hover card (/x/web-interface/card) & iOS App Space (/x/v2/space) — self only
      if (/\/x\/(?:web-interface\/card|v2\/space)(?:\?|$)/i.test(url)) {
        const card = data.card;
        const selfMid = getSelfMid();
        if (!selfMid || !card || typeof card !== "object" || !card.mid || String(card.mid) !== selfMid) return false;
        if (card.vip && card.vip.status === 1 && Number(card.vip.due_date) > now) return false;
        card.vip = patchVipObject(card.vip);
        stats.vip++;
        return true;
      }

      return false;
    }

    function isTruthyFlag(v) {
      return v === true || v === 1 || v === "1";
    }

    function isNonEmptyObj(v) {
      return Boolean(v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0);
    }

    function isResLocAd(item) {
      if (!item || typeof item !== "object") return false;
      return (
        isTruthyFlag(item.is_ad)
        || isTruthyFlag(item.is_ad_loc)
        || Boolean(item.ad_cb)
        || Boolean(item.ad_desc)
        || Boolean(item.adver_name)
        || Boolean(item.contract_id)
        || Number(item.cm_mark) > 0
        || Number(item.creative_id) > 0
        || Boolean(item.wx_program_info)
        || Boolean(item.business_mark)
        || (typeof item.card_type === "string" && item.card_type.startsWith("cm"))
      );
    }

    function isWebRcmdAd(item) {
      if (!item || typeof item !== "object") return false;
      if (isTruthyFlag(item.is_ad) || isTruthyFlag(item.is_ad_loc)) return true;
      if (typeof item.goto === "string") {
        const g = item.goto.toLowerCase();
        if (g === "ad" || g.startsWith("ad_") || g === "game" || g === "op_game") return true;
      }
      if (isNonEmptyObj(item.ad_info)) return true;
      if (isNonEmptyObj(item.business_info)) {
        const b = item.business_info;
        if (
          Number(item.id) === 0
          || isTruthyFlag(b.is_ad)
          || isTruthyFlag(b.is_ad_loc)
          || Boolean(b.ad_cb)
          || Boolean(b.ad_desc)
          || Boolean(b.wx_program_info)
          || Number(b.creative_id) > 0
          || Number(b.cm_mark) > 0
        ) {
          return true;
        }
      }
      return false;
    }

    function isAppFeedAd(item) {
      if (!item || typeof item !== "object") return false;
      if (isTruthyFlag(item.is_ad) || isTruthyFlag(item.is_ad_loc)) return true;
      if (typeof item.card_type === "string" && item.card_type.startsWith("cm_")) return true;
      if (typeof item.card_goto === "string") {
        const g = item.card_goto;
        if (g.startsWith("ad_") || g === "vertical_ad_av" || g === "vertical_ad_picture" || g === "vertical_ad_live") {
          return true;
        }
      }
      if (item.goto === "ad") return true;
      if (isNonEmptyObj(item.ad_info)) return true;
      return false;
    }

    function filterBilibiliAds(parsed, url) {
      if (!removeAd || !parsed || typeof parsed !== "object" || !parsed.data) return false;
      let changed = false;

      // Web & Desktop resource slots (/x/web-show/(wbi/)?res/locs & /x/web-show/(wbi/)?res/loc)
      if (/\/x\/web-show\/(?:wbi\/)?res\/locs?(?:\?|$)/i.test(url)) {
        if (Array.isArray(parsed.data)) {
          const kept = parsed.data.filter(item => !isResLocAd(item));
          if (kept.length !== parsed.data.length) {
            stats.ad += parsed.data.length - kept.length;
            parsed.data = kept;
            changed = true;
          }
        } else if (typeof parsed.data === "object") {
          for (const key of Object.keys(parsed.data)) {
            const list = parsed.data[key];
            if (!Array.isArray(list)) continue;
            const kept = list.filter(item => !isResLocAd(item));
            if (kept.length !== list.length) {
              stats.ad += list.length - kept.length;
              parsed.data[key] = kept;
              changed = true;
            }
          }
        }
        return changed;
      }

      // Web & Desktop home recommendation feed (/x/web-interface/(wbi/)?index/top/(feed/)?rcmd)
      if (/\/x\/web-interface\/(?:wbi\/)?index\/top\/(?:feed\/)?rcmd(?:\?|$)/i.test(url)) {
        if (Array.isArray(parsed.data.item)) {
          const kept = parsed.data.item.filter(item => !isWebRcmdAd(item));
          if (kept.length !== parsed.data.item.length) {
            stats.ad += parsed.data.item.length - kept.length;
            parsed.data.item = kept;
            changed = true;
          }
        }
        return changed;
      }

      // Web & Desktop video detail related list (/x/web-interface/(wbi/)?view/detail)
      if (/\/x\/web-interface\/(?:wbi\/)?view\/detail(?:\?|$)/i.test(url)) {
        if (Array.isArray(parsed.data.Related)) {
          const kept = parsed.data.Related.filter(item => !isWebRcmdAd(item));
          if (kept.length !== parsed.data.Related.length) {
            stats.ad += parsed.data.Related.length - kept.length;
            parsed.data.Related = kept;
            changed = true;
          }
        }
        return changed;
      }

      // iOS / Android App home feed (/x/v2/feed/index(/story)?)
      if (/\/x\/v2\/feed\/index(?:\/story)?(?:\?|$)/i.test(url)) {
        if (Array.isArray(parsed.data.items)) {
          const kept = parsed.data.items.filter(item => !isAppFeedAd(item));
          if (kept.length !== parsed.data.items.length) {
            stats.ad += parsed.data.items.length - kept.length;
            parsed.data.items = kept;
            changed = true;
          }
        }
        return changed;
      }

      return false;
    }

    function stripLockedVipQualities(container) {
      if (!hideVipQuality || !container || typeof container !== "object") return false;
      const videos = container.dash && Array.isArray(container.dash.video) ? container.dash.video : null;
      const hasDurl = Array.isArray(container.durl) && container.durl.length > 0 && Number(container.quality) > 0;
      if ((!videos || !videos.length) && !hasDurl) return false;

      const playable = new Set();
      let maxPlayable = 0;
      if (videos && videos.length) {
        for (const v of videos) {
          const id = Number(v && v.id);
          if (id > 0) {
            playable.add(id);
            if (id > maxPlayable) maxPlayable = id;
          }
        }
      } else if (hasDurl) {
        const q = Number(container.quality);
        playable.add(q);
        maxPlayable = q;
      }
      if (!playable.size) return false;

      const vipFlaggedQns = new Set();
      if (Array.isArray(container.support_formats)) {
        for (const f of container.support_formats) {
          if (f && isTruthyFlag(f.need_vip) && Number(f.quality) > 0) vipFlaggedQns.add(Number(f.quality));
        }
      }

      const isLockedVipQn = (qn, item) => {
        const n = Number(qn);
        if (!n || playable.has(n)) return false;
        if ((item && isTruthyFlag(item.need_vip)) || vipFlaggedQns.has(n)) return true;
        return n === 74 || n > 80;
      };

      let changed = false;

      if (Array.isArray(container.accept_quality) && container.accept_quality.length) {
        const keepIndices = [];
        for (let i = 0; i < container.accept_quality.length; i++) {
          if (!isLockedVipQn(container.accept_quality[i], null)) keepIndices.push(i);
        }
        if (keepIndices.length > 0 && keepIndices.length < container.accept_quality.length) {
          const maxIdx = keepIndices[keepIndices.length - 1];
          container.accept_quality = keepIndices.map(i => container.accept_quality[i]);
          if (Array.isArray(container.accept_description) && container.accept_description.length > maxIdx) {
            container.accept_description = keepIndices.map(i => container.accept_description[i]);
          }
          if (typeof container.accept_format === "string" && container.accept_format) {
            const fmts = container.accept_format.split(",");
            if (fmts.length > maxIdx) {
              container.accept_format = keepIndices.map(i => fmts[i]).join(",");
            }
          }
          changed = true;
        }
      }

      if (Array.isArray(container.support_formats) && container.support_formats.length) {
        const kept = container.support_formats.filter(f => !f || !isLockedVipQn(f.quality, f));
        if (kept.length > 0 && kept.length < container.support_formats.length) {
          container.support_formats = kept;
          changed = true;
        }
      }

      if (container.format_panel && Array.isArray(container.format_panel.items)) {
        const nextItems = [];
        let panelChanged = false;
        for (const item of container.format_panel.items) {
          if (item && item.type === "format" && item.format && isLockedVipQn(item.format.quality, item.format)) {
            panelChanged = true;
            continue;
          }
          if (item && item.type === "format_group" && item.format_group && Array.isArray(item.format_group.formats)) {
            const keptFmts = item.format_group.formats.filter(f => !f || !isLockedVipQn(f.quality, f));
            if (keptFmts.length !== item.format_group.formats.length) {
              panelChanged = true;
              if (!keptFmts.length) continue;
              item.format_group.formats = keptFmts;
            }
          }
          nextItems.push(item);
        }
        if (panelChanged) {
          container.format_panel.items = nextItems;
          changed = true;
        }
      }

      if (container.high_format && typeof container.high_format === "object" && isLockedVipQn(container.high_format.quality, container.high_format)) {
        container.high_format = null;
        changed = true;
      }
      if (isLockedVipQn(container.quality, null)) {
        container.quality = maxPlayable;
        changed = true;
      }

      if (changed) stats.qn++;
      return changed;
    }

    function optimizeJsonValue(root, fallbackTrid, depth = 0) {
      if (!root || typeof root !== "object" || depth > 24) return false;
      let changed = false;

      if (!Array.isArray(root) && (root.dash || Array.isArray(root.durl)) && (root.support_formats || root.accept_quality || root.format_panel)) {
        if (stripLockedVipQualities(root)) changed = true;
      }

      if (Array.isArray(root)) {
        for (let i = 0; i < root.length; i++) {
          const item = root[i];
          if (typeof item === "string" && item.startsWith("{") && item.endsWith("}") && TEXT_MARKER_RE.test(item)) {
            const patched = tryOptimizeEmbeddedJson(item, fallbackTrid, depth + 1);
            if (patched !== null) {
              root[i] = patched;
              changed = true;
            }
          } else if (item && typeof item === "object") {
            if (optimizeJsonValue(item, fallbackTrid, depth + 1)) changed = true;
          }
        }
        return changed;
      }

      // Live url_info filtering (keeps at least 1 entry to prevent breaking playback).
      if (liveFilter && Array.isArray(root.url_info) && root.url_info.length > 1) {
        const filtered = root.url_info.filter(entry => !isLivePcdnEntry(entry));
        if (filtered.length > 0 && filtered.length < root.url_info.length) {
          root.url_info = filtered;
          stats.live++;
          changed = true;
        }
      }

      // VOD DASH object: baseUrl / base_url + backupUrl / backup_url
      const hasCamelBase = typeof root.baseUrl === "string";
      const hasSnakeBase = typeof root.base_url === "string";
      const hasCamelBackup = Array.isArray(root.backupUrl);
      const hasSnakeBackup = Array.isArray(root.backup_url);
      if (hasCamelBase || hasSnakeBase) {
        const primary = hasCamelBase ? root.baseUrl : root.base_url;
        const backups = hasCamelBackup ? root.backupUrl : (hasSnakeBackup ? root.backup_url : []);
        if (isVodMediaUrl(primary) || backups.some(isVodMediaUrl)) {
          const optimized = optimizeVodUrls([primary, ...backups], fallbackTrid);
          if (optimized) {
            if (hasCamelBase) root.baseUrl = optimized.base;
            if (hasSnakeBase) root.base_url = optimized.base;
            if (hasCamelBackup) root.backupUrl = optimized.backups.slice();
            if (hasSnakeBackup) root.backup_url = optimized.backups.slice();
            stats.vod++;
            changed = true;
          }
        }
      }

      // VOD durl object: url + backup_url / backupUrl
      if (typeof root.url === "string" && !hasCamelBase && !hasSnakeBase) {
        const backups = hasSnakeBackup ? root.backup_url : (hasCamelBackup ? root.backupUrl : []);
        if (isVodMediaUrl(root.url) || backups.some(isVodMediaUrl)) {
          const optimized = optimizeVodUrls([root.url, ...backups], fallbackTrid);
          if (optimized) {
            root.url = optimized.base;
            if (hasSnakeBackup) root.backup_url = optimized.backups.slice();
            if (hasCamelBackup) root.backupUrl = optimized.backups.slice();
            stats.vod++;
            changed = true;
          }
        }
      }

      for (const key of Object.keys(root)) {
        if (key === "baseUrl" || key === "base_url" || key === "backupUrl" || key === "backup_url" || key === "url" || key === "url_info") {
          continue;
        }
        const value = root[key];
        if (typeof value === "string") {
          if (value.startsWith("{") && value.endsWith("}") && TEXT_MARKER_RE.test(value)) {
            const patched = tryOptimizeEmbeddedJson(value, fallbackTrid, depth + 1);
            if (patched !== null) {
              root[key] = patched;
              changed = true;
            }
          } else if (isVodMediaUrl(value)) {
            const cls = classifyVodUrl(value);
            if (cls === "pcdn" || cls === "bcache-replace") {
              const rewritten = rewriteVodUrl(value, primaryHost, fallbackTrid);
              if (rewritten && rewritten !== value) {
                root[key] = rewritten;
                stats.vod++;
                changed = true;
              }
            }
          }
        } else if (value && typeof value === "object") {
          if (optimizeJsonValue(value, fallbackTrid, depth + 1)) changed = true;
        }
      }

      return changed;
    }

    function tryOptimizeEmbeddedJson(str, fallbackTrid, depth) {
      try {
        const parsed = JSON.parse(str);
        if (!parsed || typeof parsed !== "object") return null;
        const innerTrid = fallbackTrid || extractTridFromText(str);
        if (!optimizeJsonValue(parsed, innerTrid, depth)) return null;
        return JSON.stringify(parsed);
      } catch (_) {
        return null;
      }
    }

    function patchWindowAssignment(html, varName) {
      const marker = "window." + varName;
      let cursor = 0;
      let out = html;
      let changed = false;

      while (true) {
        const idx = out.indexOf(marker, cursor);
        if (idx === -1) break;
        let pos = idx + marker.length;
        while (pos < out.length && (out[pos] === " " || out[pos] === "\t" || out[pos] === "\r" || out[pos] === "\n")) pos++;
        if (out[pos] !== "=") {
          cursor = idx + marker.length;
          continue;
        }
        pos++;
        while (pos < out.length && (out[pos] === " " || out[pos] === "\t" || out[pos] === "\r" || out[pos] === "\n")) pos++;
        if (out[pos] !== "{") {
          cursor = pos;
          continue;
        }

        // Balance braces while respecting JSON string literals.
        const start = pos;
        let depth = 0;
        let inString = false;
        let escaped = false;
        let end = -1;
        for (let i = start; i < out.length; i++) {
          const ch = out[i];
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
          } else {
            if (ch === '"') inString = true;
            else if (ch === "{") depth++;
            else if (ch === "}") {
              depth--;
              if (depth === 0) {
                end = i + 1;
                break;
              }
            }
          }
        }
        if (end === -1) break;

        const slice = out.slice(start, end);
        const fallbackTrid = extractTridFromText(slice);
        try {
          const parsed = JSON.parse(slice);
          if (optimizeJsonValue(parsed, fallbackTrid)) {
            const replacement = JSON.stringify(parsed);
            out = out.slice(0, start) + replacement + out.slice(end);
            changed = true;
            cursor = start + replacement.length;
            continue;
          }
        } catch (_) {
          // Ignore non-JSON script assignments.
        }
        cursor = end;
      }

      return changed ? out : null;
    }

    // --- Binary gRPC / Protobuf helpers ---
    const encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
    const decoder = typeof TextDecoder === "function" ? new TextDecoder("utf-8", { fatal: true }) : null;

    function encodeUtf8(str) {
      if (encoder) return encoder.encode(str);
      const out = [];
      for (const ch of String(str)) {
        let c = ch.codePointAt(0);
        if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
        if (c < 128) out.push(c);
        else if (c < 2048) out.push(192 | (c >> 6), 128 | (c & 63));
        else if (c < 65536) out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
        else out.push(240 | (c >> 18), 128 | ((c >> 12) & 63), 128 | ((c >> 6) & 63), 128 | (c & 63));
      }
      return new Uint8Array(out);
    }

    function decodeUtf8(bytes) {
      if (bytes.length > 524288) return null;
      if (decoder) {
        try {
          return decoder.decode(bytes);
        } catch (_) {
          return null;
        }
      }
      try {
        let pct = "";
        for (let i = 0; i < bytes.length; i++) pct += "%" + bytes[i].toString(16).padStart(2, "0");
        return decodeURIComponent(pct);
      } catch (_) {
        return null;
      }
    }

    function bytesContainsAscii(data, needle) {
      const n = needle.length;
      if (data.length < n) return false;
      const first = needle.charCodeAt(0);
      outer: for (let i = 0; i <= data.length - n; i++) {
        if (data[i] !== first) continue;
        for (let j = 1; j < n; j++) {
          if (data[i + j] !== needle.charCodeAt(j)) continue outer;
        }
        return true;
      }
      return false;
    }

    function hasProtoCandidateBytes(data) {
      if (!bytesContainsAscii(data, "://")) return false;
      return (
        bytesContainsAscii(data, "upgcxcode")
        || bytesContainsAscii(data, "mcdn.bilivideo")
        || bytesContainsAscii(data, "mountaintoys")
        || bytesContainsAscii(data, "szbdyd")
        || bytesContainsAscii(data, "solseed")
        || bytesContainsAscii(data, "os=mcdn")
        || bytesContainsAscii(data, "os=pcdn")
        || bytesContainsAscii(data, "mcdnid=")
        || bytesContainsAscii(data, "pcdn")
      );
    }

    function extractTridFromBytes(data) {
      const needle = "trid=";
      for (let i = 0; i <= data.length - needle.length; i++) {
        if (
          data[i] === 0x74 && data[i + 1] === 0x72 && data[i + 2] === 0x69
          && data[i + 3] === 0x64 && data[i + 4] === 0x3d
        ) {
          if (i > 0 && data[i - 1] !== 0x3f && data[i - 1] !== 0x26) continue;
          let end = i + 5;
          while (end < data.length && end - (i + 5) < 128) {
            const b = data[end];
            if (b <= 0x20 || b >= 0x7f || b === 0x26 || b === 0x23 || b === 0x22 || b === 0x27 || b === 0x5c) break;
            end++;
          }
          if (end > i + 5) {
            let value = "";
            for (let k = i + 5; k < end; k++) value += String.fromCharCode(data[k]);
            return safeDecode(value);
          }
        }
      }
      return "";
    }

    function encodeVarint(value) {
      const out = [];
      let n = value;
      do {
        const b = n % 128;
        n = Math.floor(n / 128);
        out.push(b | (n ? 128 : 0));
      } while (n);
      return new Uint8Array(out);
    }

    function joinBytes(parts) {
      let total = 0;
      for (const p of parts) total += p.length;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const p of parts) {
        out.set(p, offset);
        offset += p.length;
      }
      return out;
    }

    function encodeBlob(fieldNumber, payload) {
      return joinBytes([encodeVarint(fieldNumber * 8 + 2), encodeVarint(payload.length), payload]);
    }

    function encodeVarintField(fieldNumber, value) {
      return joinBytes([encodeVarint(fieldNumber * 8), encodeVarint(value)]);
    }

    function tryParseProtoFields(data) {
      let offset = 0;
      const fields = [];
      function readUint32() {
        let value = 0;
        for (let i = 0; i < 5; i++) {
          if (offset >= data.length) return -1;
          const b = data[offset++];
          value += (b & 127) * 2 ** (i * 7);
          if (!(b & 128)) return value <= 0xffffffff ? value : -1;
        }
        return -1;
      }
      while (offset < data.length) {
        const start = offset;
        const tag = readUint32();
        if (tag < 0) return null;
        const number = Math.floor(tag / 8);
        const wire = tag % 8;
        if (!number || fields.length >= 100000) return null;
        let payload = null;
        let varint = null;
        if (wire === 0) {
          let count = 0;
          let b = 0;
          let val = 0;
          let overflow = false;
          do {
            if (offset >= data.length || count === 10) return null;
            b = data[offset++];
            if (count < 7) val += (b & 127) * 2 ** (count * 7);
            else overflow = true;
            count++;
            if (count === 10 && b > 1) return null;
          } while (b & 128);
          varint = overflow ? -1 : val;
        } else if (wire === 1) {
          offset += 8;
        } else if (wire === 5) {
          offset += 4;
        } else if (wire === 2) {
          const len = readUint32();
          if (len < 0 || len > data.length - offset) return null;
          payload = data.subarray(offset, offset + len);
          offset += len;
        } else {
          return null;
        }
        if (offset > data.length) return null;
        fields.push({ number, wire, payload, varint, raw: data.subarray(start, offset) });
      }
      return offset === data.length ? fields : null;
    }

    function decodeHttpString(payload) {
      if (!payload || payload.length < 12 || payload.length > 8192) return null;
      // Fast ASCII prefix check for "http://" or "https://"
      if (
        payload[0] !== 0x68 || payload[1] !== 0x74 || payload[2] !== 0x74 || payload[3] !== 0x70
      ) return null;
      const str = decodeUtf8(payload);
      if (!str || !/^https?:\/\//i.test(str)) return null;
      return str;
    }

    const PROTO_STREAM_PAIRS = [
      [1, 2], // DashVideo: base_url=1, backup_url=2
      [2, 3], // DashItem: base_url=2, backup_url=3
      [4, 5], // ResponseUrl: url=4, backup_url=5
    ];

    function rewriteProtoMessage(data, fallbackTrid, depth = 0) {
      if (depth > 20 || !data.length || !hasProtoCandidateBytes(data)) return null;
      const fields = tryParseProtoFields(data);
      if (!fields || !fields.length) return null;

      // 1. Check if this message is a DashVideo / DashItem / ResponseUrl stream group.
      for (const [primaryNum, backupNum] of PROTO_STREAM_PAIRS) {
        let primaryIdx = -1;
        let primaryUrl = null;
        let multiplePrimary = false;
        const backupIndices = [];
        const backupUrls = [];
        let validBackups = true;

        for (let i = 0; i < fields.length; i++) {
          const f = fields[i];
          if (f.wire !== 2) continue;
          if (f.number === primaryNum) {
            if (primaryIdx !== -1) {
              multiplePrimary = true;
              break;
            }
            const s = decodeHttpString(f.payload);
            if (!s || !isVodMediaUrl(s)) break;
            primaryIdx = i;
            primaryUrl = s;
          } else if (f.number === backupNum) {
            const s = decodeHttpString(f.payload);
            if (!s) {
              validBackups = false;
              break;
            }
            backupIndices.push(i);
            backupUrls.push(s);
          }
        }

        if (!multiplePrimary && primaryIdx !== -1 && validBackups) {
          const optimized = optimizeVodUrls([primaryUrl, ...backupUrls], fallbackTrid);
          if (!optimized) break;

          const backupSet = new Set(backupIndices);
          const parts = [];
          let backupsEmitted = false;
          for (let i = 0; i < fields.length; i++) {
            if (i === primaryIdx) {
              parts.push(encodeBlob(primaryNum, encodeUtf8(optimized.base)));
              if (!backupIndices.length && optimized.backups.length) {
                for (const bUrl of optimized.backups) parts.push(encodeBlob(backupNum, encodeUtf8(bUrl)));
                backupsEmitted = true;
              }
            } else if (backupSet.has(i)) {
              if (!backupsEmitted) {
                for (const bUrl of optimized.backups) parts.push(encodeBlob(backupNum, encodeUtf8(bUrl)));
                backupsEmitted = true;
              }
            } else {
              parts.push(fields[i].raw);
            }
          }
          stats.proto++;
          return joinBytes(parts);
        }
      }

      // 2. Otherwise walk wire-type-2 children recursively.
      let changed = false;
      const parts = new Array(fields.length);
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        if (f.wire !== 2 || !f.payload.length || !hasProtoCandidateBytes(f.payload)) {
          parts[i] = f.raw;
          continue;
        }

        // 2a. Standalone VOD URL string field
        const asUrl = decodeHttpString(f.payload);
        if (asUrl && isVodMediaUrl(asUrl)) {
          const cls = classifyVodUrl(asUrl);
          if (cls === "pcdn" || cls === "bcache-replace") {
            const rewritten = rewriteVodUrl(asUrl, primaryHost, fallbackTrid);
            if (rewritten && rewritten !== asUrl) {
              parts[i] = encodeBlob(f.number, encodeUtf8(rewritten));
              stats.proto++;
              changed = true;
              continue;
            }
          }
          parts[i] = f.raw;
          continue;
        }

        // 2b. Embedded JSON object string field (e.g., feed/view preload player_args)
        if (f.payload[0] === 0x7b && f.payload[f.payload.length - 1] === 0x7d) {
          const asText = decodeUtf8(f.payload);
          if (asText) {
            const patchedJson = tryOptimizeEmbeddedJson(asText, fallbackTrid, 0);
            if (patchedJson !== null) {
              parts[i] = encodeBlob(f.number, encodeUtf8(patchedJson));
              stats.proto++;
              changed = true;
              continue;
            }
          }
        }

        // 2c. Nested protobuf message (including google.protobuf.Any value bytes)
        const nested = rewriteProtoMessage(f.payload, fallbackTrid, depth + 1);
        if (nested) {
          parts[i] = encodeBlob(f.number, nested);
          changed = true;
        } else {
          parts[i] = f.raw;
        }
      }

      return changed ? joinBytes(parts) : null;
    }

    const isGrpcPlayUrl = /^https:\/\/(?:grpc|app)\.bili(?:bili\.com|api\.(?:net|com))(?::443)?\/bilibili\.(?:app\.(?:playerunite\.v1\.Player\/PlayViewUnite|playurl\.v1\.PlayURL\/PlayView)|pgc\.gateway\.player\.v[12]\.PlayURL\/PlayView)$/i.test(reqUrl);

    function inspectProtoStream(streamBytes) {
      const fields = tryParseProtoFields(streamBytes);
      if (!fields) return null;
      let quality = 0;
      let needVip = false;
      let hasPlayableMedia = false;

      for (const f of fields) {
        if (f.number === 1 && f.wire === 2 && f.payload.length) {
          const infoFields = tryParseProtoFields(f.payload);
          if (infoFields) {
            for (const sf of infoFields) {
              if (sf.number === 1 && sf.wire === 0 && sf.varint > 0) quality = sf.varint;
              else if (sf.number === 6 && sf.wire === 0 && sf.varint === 1) needVip = true;
            }
          }
        } else if ((f.number === 2 || f.number === 3 || f.number === 4) && f.wire === 2 && f.payload.length) {
          // DashVideo (2): field 1 is base_url; SegmentVideo (3): field 1 is ResponseUrl; MultiDashVideo (4): field 1 is DashVideo
          const mediaFields = tryParseProtoFields(f.payload);
          if (mediaFields && mediaFields.some(mf => mf.number === 1 && mf.wire === 2 && mf.payload.length > 0)) {
            hasPlayableMedia = true;
          }
        }
      }
      return { quality, needVip, hasPlayableMedia };
    }

    function filterProtoStreamList(fields, streamFieldNum, clampQualityFieldNum) {
      const entries = [];
      const playableQns = new Set();
      const vipFlaggedQns = new Set();
      let maxPlayable = 0;

      for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        if (f.number !== streamFieldNum || f.wire !== 2) continue;
        const info = inspectProtoStream(f.payload);
        entries.push({ idx: i, info });
        if (!info) continue;
        if (info.hasPlayableMedia && info.quality > 0) {
          playableQns.add(info.quality);
          if (info.quality > maxPlayable) maxPlayable = info.quality;
        }
        if (info.needVip && info.quality > 0) vipFlaggedQns.add(info.quality);
      }
      if (!playableQns.size || !entries.length) return null;

      const isLockedQn = (qn, needVip) => {
        if (!qn || playableQns.has(qn)) return false;
        if (needVip || vipFlaggedQns.has(qn)) return true;
        return qn === 74 || qn > 80;
      };

      const dropIndices = new Set();
      for (const entry of entries) {
        const info = entry.info;
        if (!info || info.hasPlayableMedia) continue;
        if (isLockedQn(info.quality, info.needVip)) dropIndices.add(entry.idx);
      }
      if (dropIndices.size === entries.length) dropIndices.clear();

      let changed = dropIndices.size > 0;
      const parts = [];
      for (let i = 0; i < fields.length; i++) {
        if (dropIndices.has(i)) continue;
        const f = fields[i];
        if (clampQualityFieldNum && f.number === clampQualityFieldNum && f.wire === 0 && isLockedQn(f.varint, false)) {
          parts.push(encodeVarintField(clampQualityFieldNum, maxPlayable));
          changed = true;
        } else {
          parts.push(f.raw);
        }
      }
      return changed ? joinBytes(parts) : null;
    }

    function stripLockedVipQualitiesVod(vodBytes) {
      let currentBytes = vodBytes;
      let fields = tryParseProtoFields(currentBytes);
      if (!fields || !fields.length) return null;
      let changed = false;

      const filteredMain = filterProtoStreamList(fields, 5, 1);
      if (filteredMain) {
        currentBytes = filteredMain;
        fields = tryParseProtoFields(currentBytes);
        changed = true;
      }

      if (fields) {
        let mapChanged = false;
        const parts = fields.map(f => {
          if (f.number !== 14 || f.wire !== 2 || !f.payload.length) return f.raw;
          const entryFields = tryParseProtoFields(f.payload);
          if (!entryFields) return f.raw;
          let entryChanged = false;
          const entryParts = entryFields.map(ef => {
            if (ef.number !== 2 || ef.wire !== 2 || !ef.payload.length) return ef.raw;
            const solFields = tryParseProtoFields(ef.payload);
            if (!solFields) return ef.raw;
            const solFiltered = filterProtoStreamList(solFields, 1, 0);
            if (!solFiltered) return ef.raw;
            entryChanged = true;
            return encodeBlob(ef.number, solFiltered);
          });
          if (!entryChanged) return f.raw;
          mapChanged = true;
          return encodeBlob(f.number, joinBytes(entryParts));
        });
        if (mapChanged) {
          currentBytes = joinBytes(parts);
          changed = true;
        }
      }

      return changed ? currentBytes : null;
    }

    function stripLockedVipQualitiesProto(messageBytes) {
      if (!hideVipQuality || !isGrpcPlayUrl || !messageBytes.length) return null;
      const fields = tryParseProtoFields(messageBytes);
      if (!fields || !fields.length) return null;
      let changed = false;
      const parts = fields.map(f => {
        if (f.number === 1 && f.wire === 2 && f.payload.length) {
          const nextVod = stripLockedVipQualitiesVod(f.payload);
          if (nextVod) {
            changed = true;
            return encodeBlob(1, nextVod);
          }
        }
        return f.raw;
      });
      if (!changed) return null;
      stats.qn++;
      return joinBytes(parts);
    }

    // --- SponsorBlock (空降助手) helpers ---
    const SPONSOR_CACHE_KEY = "bilibili_sponsor_cache";
    const SPONSOR_TTL_MS = 1800000; // 30 min
    const SPONSOR_CATEGORIES = { sponsor: "广告" };
    const SPONSOR_PRIORITY = { sponsor: 0, selfpromo: 1, intro: 2, outro: 3 };
    const isGrpcViewUniteProgress = /^https:\/\/(?:grpc|app)\.bili(?:bili\.com|api\.(?:net|com))(?::443)?\/bilibili\.app\.viewunite\.v1\.View\/ViewProgress$/i.test(reqUrl);
    const isGrpcViewLegacyProgress = /^https:\/\/(?:grpc|app)\.bili(?:bili\.com|api\.(?:net|com))(?::443)?\/bilibili\.app\.view\.v1\.View\/ViewProgress$/i.test(reqUrl);
    const isGrpcViewProgress = isGrpcViewUniteProgress || isGrpcViewLegacyProgress;
    const isGrpcDmSeg = /^https:\/\/(?:grpc|app)\.bili(?:bili\.com|api\.(?:net|com))(?::443)?\/bilibili\.community\.service\.dm\.v1\.DM\/DmSegMobile$/i.test(reqUrl);
    const isWebPlayerV2 = /^https?:\/\/api\.bili(?:bili\.com|api\.(?:net|com))(?::(?:80|443))?\/x\/player\/(?:wbi\/)?v2(?:\?|$)/i.test(reqUrl);
    const isWebDmSeg = /^https?:\/\/api\.bili(?:bili\.com|api\.(?:net|com))(?::(?:80|443))?\/x\/v2\/dm\/(?:wbi\/)?web\/seg\.so(?:\?|$)/i.test(reqUrl);

    function storeRead(key) {
      try {
        if (typeof $persistentStore !== "undefined" && $persistentStore && typeof $persistentStore.read === "function") {
          return $persistentStore.read(key);
        }
      } catch (_) {}
      return null;
    }

    function storeWrite(val, key) {
      try {
        if (typeof $persistentStore !== "undefined" && $persistentStore && typeof $persistentStore.write === "function") {
          $persistentStore.write(val, key);
        }
      } catch (_) {}
    }

    function aidToBvid(aid) {
      const table = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";
      const bytes = ["B", "V", "1", "0", "0", "0", "0", "0", "0", "0", "0", "0"];
      let tmp = ((1n << 51n) | BigInt(aid)) ^ 23442827791579n;
      for (let i = bytes.length - 1; tmp > 0n && i >= 3; i--) {
        bytes[i] = table[Number(tmp % 58n)];
        tmp /= 58n;
      }
      [bytes[3], bytes[9]] = [bytes[9], bytes[3]];
      [bytes[4], bytes[7]] = [bytes[7], bytes[4]];
      return bytes.join("");
    }

    function readGrpcTopVarints(body) {
      if (!body) return null;
      const input = ArrayBuffer.isView(body)
        ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
        : (body instanceof ArrayBuffer ? new Uint8Array(body) : null);
      if (!input || input.length < 5) return null;
      const flag = input[0];
      if (flag !== 0 && flag !== 1) return null;
      const len = ((input[1] << 24) | (input[2] << 16) | (input[3] << 8) | input[4]) >>> 0;
      if (5 + len > input.length) return null;
      let bytes = input.subarray(5, 5 + len);
      if (flag === 1) {
        bytes = ungzipBytes(bytes);
        if (!bytes) return null;
      }
      const out = {};
      let pos = 0;
      while (pos < bytes.length) {
        let tag = 0n;
        let shift = 0n;
        let steps = 0;
        for (;;) {
          if (pos >= bytes.length || steps++ >= 10) return null;
          const b = bytes[pos++];
          tag |= BigInt(b & 0x7f) << shift;
          if (!(b & 0x80)) break;
          shift += 7n;
        }
        const no = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (!no) return null;
        if (wt === 0) {
          let val = 0n;
          shift = 0n;
          steps = 0;
          for (;;) {
            if (pos >= bytes.length || steps++ >= 10) return null;
            const b = bytes[pos++];
            val |= BigInt(b & 0x7f) << shift;
            if (!(b & 0x80)) break;
            shift += 7n;
          }
          out[no] = val;
        } else if (wt === 2) {
          let mlen = 0;
          let mshift = 0;
          steps = 0;
          for (;;) {
            if (pos >= bytes.length || steps++ >= 5) return null;
            const b = bytes[pos++];
            mlen += (b & 0x7f) * 2 ** mshift;
            if (!(b & 0x80)) break;
            mshift += 7;
          }
          pos += mlen;
        } else if (wt === 1) {
          pos += 8;
        } else if (wt === 5) {
          pos += 4;
        } else {
          return null;
        }
        if (pos > bytes.length) return null;
      }
      return out;
    }

    function processSponsorSegments(items) {
      if (!Array.isArray(items) || !items.length) return [];
      const raw = items
        .filter(item => item && item.actionType === "skip" && SPONSOR_CATEGORIES[item.category] && Array.isArray(item.segment) && item.segment.length >= 2)
        .map(item => ({ from: Math.round(Number(item.segment[0])), to: Math.round(Number(item.segment[1])), category: item.category }))
        .filter(item => Number.isFinite(item.from) && Number.isFinite(item.to) && item.to > item.from);
      if (!raw.length) return [];

      const bounds = Array.from(new Set(raw.flatMap(item => [item.from, item.to]))).sort((a, b) => a - b);
      const pieces = [];
      for (let i = 0; i + 1 < bounds.length; i++) {
        const from = bounds[i];
        const to = bounds[i + 1];
        let best = null;
        for (const item of raw) {
          if (item.from <= from && item.to >= to && (!best || SPONSOR_PRIORITY[item.category] < SPONSOR_PRIORITY[best])) {
            best = item.category;
          }
        }
        if (!best) continue;
        const last = pieces[pieces.length - 1];
        if (last && last.category === best && last.to === from) last.to = to;
        else pieces.push({ from, to, category: best });
      }
      const merged = [];
      for (const piece of pieces) {
        const last = merged[merged.length - 1];
        if (last && piece.from - last.to < 5) {
          if (SPONSOR_PRIORITY[piece.category] < SPONSOR_PRIORITY[last.category]) last.category = piece.category;
          last.to = Math.max(last.to, piece.to);
        } else {
          merged.push({ from: piece.from, to: piece.to, category: piece.category });
        }
      }
      return merged
        .filter(item => item.to - item.from >= 5)
        .map(item => [item.from, item.to, SPONSOR_CATEGORIES[item.category]]);
    }

    function readSponsorCache() {
      const raw = storeRead(SPONSOR_CACHE_KEY);
      if (!raw) return { order: [], items: {} };
      try {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.order) && parsed.items && typeof parsed.items === "object") {
          return parsed;
        }
      } catch (_) {}
      return { order: [], items: {} };
    }

    function getSponsorEntry(cid) {
      const cache = readSponsorCache();
      const key = cid ? String(cid) : (cache.order.length ? cache.order[cache.order.length - 1] : "");
      if (!key) return null;
      const entry = cache.items[key];
      if (!entry || Date.now() - (entry.time || 0) > SPONSOR_TTL_MS) return null;
      return entry;
    }

    function saveSponsorEntry(cid, duration, segments) {
      const key = String(cid || "");
      if (!key) return;
      const cache = readSponsorCache();
      const now = Date.now();
      cache.items[key] = { cid: key, duration: Number(duration) || 0, segments: Array.isArray(segments) ? segments : [], time: now };
      cache.order = cache.order.filter(k => k !== key);
      cache.order.push(key);
      while (cache.order.length > 12) {
        const evicted = cache.order.shift();
        delete cache.items[evicted];
      }
      storeWrite(JSON.stringify(cache), SPONSOR_CACHE_KEY);
    }

    function fetchSponsorSegments(bvid, cid, done) {
      if (typeof $httpClient === "undefined" || !$httpClient || typeof $httpClient.get !== "function" || !bvid) {
        return done(null);
      }
      const categories = encodeURIComponent(JSON.stringify(Object.keys(SPONSOR_CATEGORIES)));
      const cidParam = cid && String(cid) !== "0" ? "&cid=" + encodeURIComponent(String(cid)) : "";
      const apiUrl = "https://" + sponsorServer + "/api/skipSegments?videoID=" + encodeURIComponent(bvid) + cidParam + "&categories=" + categories;
      $httpClient.get({ url: apiUrl, timeout: 3, headers: { "x-ext-version": "1.0.0" } }, (err, resp, data) => {
        let segments = [];
        let duration = 0;
        const st = resp ? (resp.status !== undefined ? resp.status : resp.statusCode) : 0;
        if (!err && Number(st) === 200 && data) {
          try {
            const items = JSON.parse(data);
            if (Array.isArray(items) && items.length) {
              segments = processSponsorSegments(items);
              duration = Math.round(Number(items[0].videoDuration)) || 0;
            }
          } catch (_) {}
        }
        if (!err && (Number(st) === 200 || Number(st) === 404)) {
          saveSponsorEntry(cid || bvid, duration, segments);
        }
        done({ cid: String(cid || bvid), duration, segments });
      });
    }

    function buildProgressChapters(segments, rawDuration, officialPoints) {
      if (!Array.isArray(segments) || !segments.length) return null;
      const official = Array.isArray(officialPoints) ? officialPoints.filter(p => p && p.to > p.from) : [];
      let duration = Number(rawDuration) || 0;
      for (const p of official) if (p.to > duration) duration = p.to;
      for (const s of segments) if (s[1] > duration) duration = s[1];
      if (!(duration > 0)) return null;

      const marks = segments
        .map(([from, to, label]) => ({ from: Math.max(0, from), to: Math.min(duration, to), label: label || "广告" }))
        .filter(m => m.to > m.from)
        .sort((a, b) => a.from - b.from);
      if (!marks.length) return null;

      const bounds = new Set([0, duration]);
      for (const m of marks) {
        bounds.add(m.from);
        bounds.add(m.to);
      }
      for (const p of official) {
        if (p.from > 0 && p.from < duration) bounds.add(p.from);
        if (p.to > 0 && p.to < duration) bounds.add(p.to);
      }
      const sorted = Array.from(bounds).sort((a, b) => a - b);
      const pieces = [];
      for (let i = 0; i + 1 < sorted.length; i++) {
        const from = sorted[i];
        const to = sorted[i + 1];
        const mark = marks.find(m => m.from <= from && m.to >= to);
        const off = official.find(p => p.from <= from && p.to >= to);
        const label = mark ? mark.label : (off ? off.label : "正片");
        const last = pieces[pieces.length - 1];
        if (last && last.label === label && last.to === from) last.to = to;
        else pieces.push({ from, to, label });
      }
      if (
        official.length === pieces.length
        && pieces.every((p, i) => p.from === official[i].from && p.to === official[i].to && p.label === official[i].label)
      ) {
        return null;
      }
      return pieces;
    }

    function readProtoOfficialPoints(fields, fieldNum) {
      const out = [];
      for (const f of fields) {
        if (f.number !== fieldNum || f.wire !== 2 || !f.payload.length) continue;
        const sub = tryParseProtoFields(f.payload);
        if (!sub) continue;
        let from = 0;
        let to = 0;
        let label = "正片";
        for (const sf of sub) {
          if (sf.number === 2 && sf.wire === 0 && sf.varint >= 0) from = sf.varint;
          else if (sf.number === 3 && sf.wire === 0 && sf.varint >= 0) to = sf.varint;
          else if (sf.number === 4 && sf.wire === 2 && sf.payload.length) {
            const decoded = decodeUtf8(sf.payload);
            if (decoded) label = decoded;
          }
        }
        if (to > from) out.push({ from, to, label });
      }
      return out;
    }

    function encodeProtoVideoPoint(piece) {
      return joinBytes([
        encodeVarintField(1, 2),
        encodeVarintField(2, piece.from),
        encodeVarintField(3, piece.to),
        encodeBlob(4, encodeUtf8(piece.label)),
        encodeBlob(5, new Uint8Array(0)),
      ]);
    }

    function formatClockTime(sec) {
      const s = Math.max(0, Math.round(sec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      const pad = n => String(n).padStart(2, "0");
      return h > 0 ? h + ":" + pad(m) + ":" + pad(r) : pad(m) + ":" + pad(r);
    }

    function encodeAirborneDanmakuField(index, fromSec, toSec, text) {
      const id = index + 1;
      const elem = joinBytes([
        encodeVarintField(1, id),
        encodeVarintField(2, fromSec * 1000),
        encodeVarintField(3, 5),
        encodeVarintField(4, 50),
        encodeVarintField(5, 16777215),
        encodeBlob(6, encodeUtf8("1948dd5d")),
        encodeBlob(7, encodeUtf8(text)),
        encodeVarintField(8, 1735660800),
        encodeVarintField(9, 11),
        encodeBlob(10, encodeUtf8("airborne:" + toSec * 1000)),
        encodeBlob(12, encodeUtf8(String(id))),
        encodeVarintField(13, 1310724),
        encodeBlob(22, new Uint8Array(0)),
        encodeBlob(23, new Uint8Array(0)),
        encodeVarintField(25, 1),
        encodeVarintField(26, 212364987),
        encodeVarintField(27, 1),
      ]);
      return encodeBlob(1, elem);
    }

    function injectSponsorGrpcResponse(messageBytes) {
      if (!sponsorBlock) return null;

      if (isGrpcViewProgress) {
        const reqId = $request && $request.id ? String($request.id) : "";
        let cid = "";
        if (reqId) {
          const vpKey = "bilibili_sb_vp_" + reqId;
          cid = storeRead(vpKey) || "";
          if (cid) storeWrite(null, vpKey);
        }
        const entry = getSponsorEntry(cid);
        if (!entry || !entry.segments || !entry.segments.length) return null;
        const fields = messageBytes.length ? tryParseProtoFields(messageBytes) : [];
        if (!fields) return null;

        if (isGrpcViewUniteProgress) {
          const guideField = fields.find(f => f.number === 1 && f.wire === 2);
          const guideFields = guideField && guideField.payload.length ? (tryParseProtoFields(guideField.payload) || []) : [];
          const vpField = guideFields.find(f => f.number === 2 && f.wire === 2);
          const vpFields = vpField && vpField.payload.length ? (tryParseProtoFields(vpField.payload) || []) : [];
          const official = readProtoOfficialPoints(vpFields, 1);
          const chapters = buildProgressChapters(entry.segments, entry.duration, official);
          if (!chapters) return null;

          const newViewPoint = joinBytes([
            ...chapters.map(p => encodeBlob(1, encodeProtoVideoPoint(p))),
            encodeVarintField(3, 1),
          ]);
          const nextGuide = joinBytes([
            ...guideFields.filter(f => f.number !== 2).map(f => f.raw),
            encodeBlob(2, newViewPoint),
          ]);
          const nextReply = joinBytes([
            ...fields.filter(f => f.number !== 1).map(f => f.raw),
            encodeBlob(1, nextGuide),
          ]);
          stats.sb += chapters.length;
          return nextReply;
        }

        // Legacy bilibili.app.view.v1.View/ViewProgress
        const official = readProtoOfficialPoints(fields, 4);
        const chapters = buildProgressChapters(entry.segments, entry.duration, official);
        if (!chapters) return null;
        const nextReply = joinBytes([
          ...fields.filter(f => f.number !== 4 && f.number !== 6).map(f => f.raw),
          ...chapters.map(p => encodeBlob(4, encodeProtoVideoPoint(p))),
          encodeVarintField(6, 1),
        ]);
        stats.sb += chapters.length;
        return nextReply;
      }

      if (isGrpcDmSeg) {
        if (bytesContainsAscii(messageBytes, "airborne:")) return null;
        const reqId = $request && $request.id ? String($request.id) : "";
        if (!reqId) return null;
        const dmKey = "bilibili_sb_dm_" + reqId;
        const rawDm = storeRead(dmKey);
        if (!rawDm) return null;
        storeWrite(null, dmKey);
        let dmMeta = null;
        try {
          dmMeta = JSON.parse(rawDm);
        } catch (_) {
          return null;
        }
        if (!dmMeta || !dmMeta.cid) return null;
        const entry = getSponsorEntry(dmMeta.cid);
        if (!entry || !entry.segments || !entry.segments.length) return null;

        const segIdx = Number(dmMeta.segmentIndex) || 0;
        const segFromMs = segIdx > 0 ? (segIdx - 1) * 360000 : 0;
        const segToMs = segIdx > 0 ? segIdx * 360000 : Infinity;
        const extra = [];
        entry.segments.forEach(([from, to], idx) => {
          const progressMs = from * 1000;
          if (progressMs < segFromMs || progressMs >= segToMs) return;
          extra.push(encodeAirborneDanmakuField(idx, from, to, "空指部已就位"));
        });
        if (!extra.length) return null;
        stats.sb += extra.length;
        return joinBytes([messageBytes, ...extra]);
      }

      return null;
    }

    function handleSponsorGrpcRequest() {
      if (!sponsorBlock || (!isGrpcViewProgress && !isGrpcDmSeg)) return $done({});
      const ids = readGrpcTopVarints($request.body);
      if (!ids) return $done({});

      if (isGrpcViewProgress) {
        const aid = ids[1];
        const cid = ids[2] || 0n;
        if (!aid) return $done({});
        const cidStr = String(cid);
        if ($request.id) storeWrite(cidStr, "bilibili_sb_vp_" + $request.id);
        if (getSponsorEntry(cidStr)) return $done({});
        return fetchSponsorSegments(aidToBvid(aid), cidStr, () => $done({}));
      }

      if (isGrpcDmSeg) {
        const pid = ids[1] || 0n;
        const oid = ids[2];
        const dmType = ids[3];
        const segIdx = Number(ids[4] || 0n);
        if (!oid || (dmType !== undefined && dmType !== 1n)) return $done({});
        const cidStr = String(oid);
        if ($request.id) {
          storeWrite(JSON.stringify({ cid: cidStr, segmentIndex: segIdx }), "bilibili_sb_dm_" + $request.id);
        }
        if (getSponsorEntry(cidStr) || !pid) return $done({});
        return fetchSponsorSegments(aidToBvid(pid), cidStr, () => $done({}));
      }

      return $done({});
    }

    function getQueryParam(url, name) {
      const m = new RegExp("[?&]" + name + "=([^&#]+)", "i").exec(url);
      return m ? safeDecode(m[1]) : "";
    }

    function injectWebDmSegAirborne(inputBytes) {
      if (!sponsorBlock || bytesContainsAscii(inputBytes, "airborne:")) return null;
      const dmType = getQueryParam(reqUrl, "type");
      if (dmType && dmType !== "1") return null;
      const cid = getQueryParam(reqUrl, "oid");
      if (!cid) return null;
      const entry = getSponsorEntry(cid);
      if (!entry || !entry.segments || !entry.segments.length) return null;

      const ps = Number(getQueryParam(reqUrl, "ps"));
      const pe = Number(getQueryParam(reqUrl, "pe"));
      const segIdx = Number(getQueryParam(reqUrl, "segment_index")) || 0;
      let rangeStartMs = 0;
      let rangeEndMs = Infinity;
      if (Number.isFinite(pe) && pe > 0) {
        rangeStartMs = Number.isFinite(ps) && ps >= 0 ? ps : 0;
        rangeEndMs = pe;
      } else if (segIdx > 0) {
        rangeStartMs = (segIdx - 1) * 360000;
        rangeEndMs = segIdx * 360000;
      }

      const extra = [];
      entry.segments.forEach(([from, to], idx) => {
        const progressMs = from * 1000;
        if (progressMs < rangeStartMs || progressMs >= rangeEndMs) return;
        extra.push(encodeAirborneDanmakuField(idx, from, to, "空降助手：广告结束于 " + formatClockTime(to)));
      });
      if (!extra.length) return null;
      stats.sb += extra.length;
      return joinBytes([inputBytes, ...extra]);
    }

    function applyWebPlayerV2Points(parsed, entry) {
      if (!parsed || typeof parsed !== "object" || !parsed.data || typeof parsed.data !== "object") return false;
      if (!entry || !entry.segments || !entry.segments.length) return false;
      const existing = Array.isArray(parsed.data.view_points)
        ? parsed.data.view_points
          .filter(p => p && Number(p.type) === 2 && Number(p.to) > Number(p.from))
          .map(p => ({ from: Number(p.from), to: Number(p.to), label: String(p.content || "正片") }))
        : [];
      const chapters = buildProgressChapters(entry.segments, entry.duration, existing);
      if (!chapters) return false;
      const others = Array.isArray(parsed.data.view_points)
        ? parsed.data.view_points.filter(p => p && Number(p.type) !== 2)
        : [];
      parsed.data.view_points = [
        ...others,
        ...chapters.map(c => ({ type: 2, from: c.from, to: c.to, content: c.label, imgUrl: "", logoUrl: "" })),
      ];
      stats.sb += chapters.length;
      return true;
    }

    function handleWebPlayerV2Response(bodyText) {
      const parsed = JSON.parse(bodyText);
      if (!parsed || typeof parsed !== "object" || !parsed.data) return $done({});
      const cid = getQueryParam(reqUrl, "cid") || (parsed.data.cid ? String(parsed.data.cid) : "");
      let bvid = getQueryParam(reqUrl, "bvid") || (parsed.data.bvid ? String(parsed.data.bvid) : "");
      const aid = getQueryParam(reqUrl, "aid") || (parsed.data.aid ? String(parsed.data.aid) : "");
      if (!bvid && /^\d+$/.test(aid)) bvid = aidToBvid(aid);
      if (!cid && !bvid) return $done({});

      const finish = entry => {
        if (entry && applyWebPlayerV2Points(parsed, entry)) {
          console.log("Bilibili CDN: Web SponsorBlock points=" + stats.sb + " (" + bvid + ")");
          return $done({ body: JSON.stringify(parsed) });
        }
        return $done({});
      };

      const cached = getSponsorEntry(cid || bvid);
      if (cached) return finish(cached);
      if (!bvid) return $done({});
      return fetchSponsorSegments(bvid, cid, finish);
    }

    function ungzipBytes(bytes) {
      if (typeof $utils !== "undefined" && $utils && typeof $utils.ungzip === "function") {
        const res = $utils.ungzip(bytes);
        if (ArrayBuffer.isView(res)) return new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
        if (res instanceof ArrayBuffer) return new Uint8Array(res);
      }
      return null;
    }

    function rewriteGrpcBody(input) {
      if (input.length < 5) return null;
      let offset = 0;
      const frames = [];
      while (offset < input.length) {
        if (offset + 5 > input.length) return null;
        const flag = input[offset];
        if (flag !== 0 && flag !== 1) return null;
        const len = ((input[offset + 1] << 24) | (input[offset + 2] << 16) | (input[offset + 3] << 8) | input[offset + 4]) >>> 0;
        if (offset + 5 + len > input.length) return null;
        frames.push({
          flag,
          rawFrame: input.subarray(offset, offset + 5 + len),
          payload: input.subarray(offset + 5, offset + 5 + len),
        });
        offset += 5 + len;
      }
      if (!frames.length) return null;

      let anyChanged = false;
      const outParts = [];
      for (const frame of frames) {
        let message = frame.payload;
        if (frame.flag === 1) {
          message = ungzipBytes(frame.payload);
          if (!message) {
            outParts.push(frame.rawFrame);
            continue;
          }
        }
        let current = message;
        let frameChanged = false;
        const fallbackTrid = extractTridFromBytes(current);
        const rewritten = rewriteProtoMessage(current, fallbackTrid, 0);
        if (rewritten) {
          current = rewritten;
          frameChanged = true;
        }
        const stripped = stripLockedVipQualitiesProto(current);
        if (stripped) {
          current = stripped;
          frameChanged = true;
        }
        const sponsored = injectSponsorGrpcResponse(current);
        if (sponsored) {
          current = sponsored;
          frameChanged = true;
        }
        if (!frameChanged) {
          outParts.push(frame.rawFrame);
          continue;
        }
        const header = new Uint8Array(5);
        header[0] = 0; // Uncompressed gRPC frame (valid even when grpc-encoding is gzip)
        header[1] = (current.length >>> 24) & 0xff;
        header[2] = (current.length >>> 16) & 0xff;
        header[3] = (current.length >>> 8) & 0xff;
        header[4] = current.length & 0xff;
        outParts.push(header, current);
        anyChanged = true;
      }
      return anyChanged ? joinBytes(outParts) : null;
    }

    // --- Dispatch: http-request phase (SponsorBlock gRPC prefetch) ---
    if (!isResponse) {
      return handleSponsorGrpcRequest();
    }

    // --- Dispatch: http-response phase ---
    if (ArrayBuffer.isView(rawBody) || rawBody instanceof ArrayBuffer) {
      const input = ArrayBuffer.isView(rawBody)
        ? new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength)
        : new Uint8Array(rawBody);
      if (input.length > 2097152) return $done({});
      if (isWebDmSeg) {
        const dmOut = injectWebDmSegAirborne(input);
        if (!dmOut) return $done({});
        console.log("Bilibili CDN: Web DM SponsorBlock injected=" + stats.sb);
        return $done({ body: dmOut });
      }
      if (!input.length) return $done({});
      const output = rewriteGrpcBody(input);
      if (!output) return $done({});
      console.log("Bilibili CDN: gRPC rewritten=" + stats.proto + ", qn=" + stats.qn + ", sb=" + stats.sb + " -> " + primaryHost);
      return $done({ body: output });
    }

    if (typeof rawBody !== "string" || !rawBody.length) return $done({});

    // HTML SSR pages (www.bilibili.com & live.bilibili.com)
    if (/^https?:\/\/(?:www|live)\.bilibili\.com(?::(?:80|443))?\//i.test(reqUrl)) {
      let patched = rawBody;
      let htmlChanged = false;
      if (patched.includes("__playinfo__")) {
        const next = patchWindowAssignment(patched, "__playinfo__");
        if (next !== null) {
          patched = next;
          htmlChanged = true;
        }
      }
      if (liveFilter && patched.includes("__NEPTUNE_IS_MY_WAIFU__")) {
        const next = patchWindowAssignment(patched, "__NEPTUNE_IS_MY_WAIFU__");
        if (next !== null) {
          patched = next;
          htmlChanged = true;
        }
      }
      if (!htmlChanged) return $done({});
      console.log("Bilibili CDN: HTML vod=" + stats.vod + ", live=" + stats.live + " -> " + primaryHost);
      return $done({ body: patched });
    }

    // Web & macOS Desktop /x/player/(wbi/)?v2 SponsorBlock progress bar chapters
    if (sponsorBlock && isWebPlayerV2) {
      return handleWebPlayerV2Response(rawBody);
    }

    // JSON API responses (VOD playurl / PGC / PUGV / feed preload / Live getRoomPlayInfo / Ad filtering / FakeVip display)
    const isAdEndpoint = removeAd && /\/x\/(?:web-interface\/(?:wbi\/)?(?:index\/top\/(?:feed\/)?rcmd|view\/detail)|web-show\/(?:wbi\/)?res\/locs?|v2\/feed\/index(?:\/story)?)(?:\?|$)/i.test(reqUrl);
    const isVipEndpoint = fakeVip && /\/x\/(?:web-interface\/(?:nav|card)|space\/(?:(?:wbi\/)?acc\/info|myinfo)|v2\/(?:account\/(?:mine(?:\/(?:ipad|i))?|myinfo)|space(?:\/acc\/info)?))(?:\?|$)/i.test(reqUrl);
    if (!isAdEndpoint && !isVipEndpoint && !TEXT_MARKER_RE.test(rawBody) && !(liveFilter && rawBody.includes("url_info")) && !(hideVipQuality && rawBody.includes("support_formats"))) {
      return $done({});
    }
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object") return $done({});
    let jsonChanged = false;
    if (isVipEndpoint && applyFakeVip(parsed, reqUrl)) jsonChanged = true;
    if (isAdEndpoint && filterBilibiliAds(parsed, reqUrl)) jsonChanged = true;
    if (TEXT_MARKER_RE.test(rawBody) || (liveFilter && rawBody.includes("url_info")) || (hideVipQuality && rawBody.includes("support_formats"))) {
      const fallbackTrid = extractTridFromText(rawBody);
      if (optimizeJsonValue(parsed, fallbackTrid)) jsonChanged = true;
    }
    if (!jsonChanged) return $done({});
    console.log("Bilibili CDN: JSON vod=" + stats.vod + ", live=" + stats.live + ", ad=" + stats.ad + ", vip=" + stats.vip + ", qn=" + stats.qn + " -> " + primaryHost);
    return $done({ body: JSON.stringify(parsed) });
  } catch (_) {
    return $done({});
  }
})();
