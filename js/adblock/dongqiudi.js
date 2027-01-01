/*
 * Dongqiudi adblock and lottery cleanup for Surge, 2027.01.02.1.
 * Cleans ad configs, feed/article ads, bottom prediction tab, sidebar promos,
 * lottery menus, and match plan/odds/intelligence tabs.
 */
(function () {
  const request = $request;
  const response = $response;
  if (!request || typeof request.url !== "string"
    || !response || typeof response.body !== "string"
    || (response.status && Number(response.status) !== 200)) {
    return $done({});
  }

  const urlMatch = /^https?:\/\/([^/:]+)(?::\d+)?(\/[^?#]*)?/i.exec(request.url);
  if (!urlMatch) return $done({});
  const host = urlMatch[1].toLowerCase();
  const path = urlMatch[2] || "/";

  const LOTTERY_MENU_LABEL_RE = /彩经|晒单|足彩|竞彩|体彩|预测|方案|红单|专家|足坛股市/;
  const LOTTERY_MENU_URL_RE = /xiaohongdan\.com\/h5\/(?:caijing|ec\/stock)|zcsd\.(?:xiaohongdan|aisportsapp)\.com|dong-lot\.html|footy\.dongdianqiu\.com|zc\.dongdianqiu\.com|\/(?:lotzc|lottery)\b/i;
  const LOTTERY_MATCH_TAB_LABEL_RE = /竞北|足彩|竞彩|北单|彩票|预测|方案/;
  const LOTTERY_MATCH_TAB_URL_RE = /\/(?:lotzc|lottery|lottery_realtime)\b/i;
  const MINIPROGRAM_REMOVE_NAME_RE = /晒单|足坛股市|红单|预测|方案|足彩|竞彩|超迷足球/;
  const MINIPROGRAM_REMOVE_SCHEME_RE = /zcsd\.|xiaohongdan\.com\/h5\/(?:caijing|ec\/stock)|dqd_type=game/i;
  const FEED_LOTTERY_TAG_RE = /足彩|彩票|竞彩|红单|预测|方案/;
  const FEED_LOTTERY_URL_RE = /zcsd\.(?:xiaohongdan|aisportsapp)\.com|xiaohongdan\.com\/h5\/(?:caijing|ec\/stock)|dong-lot\.html|footy\.dongdianqiu\.com/i;
  const MATCH_DETAIL_REMOVE_TABS = new Set(["expert", "bonus", "intelligence"]);
  const MATCH_DETAIL_REMOVE_TITLE_RE = /专家|方案|指数|情报|预测|红单|竞彩|足彩/;
  const MATCH_DETAIL_REMOVE_URL_RE = /(?:plan|lot_intelligence|lotteryOdds|dong-lot|moreAsiaPlan)\.html/i;
  const MATCH_ODDS_KEYS = [
    "zc_tag", "zc_issue_num",
    "home", "draw", "draw_num", "away", "over", "hdp", "hdp_num", "under",
  ];

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function setValue(object, key, nextValue) {
    if (!isObject(object)) return false;
    if (Object.prototype.hasOwnProperty.call(object, key) && object[key] === nextValue) {
      return false;
    }
    object[key] = nextValue;
    return true;
  }

  function setExisting(object, key, nextValue) {
    if (!isObject(object) || !Object.prototype.hasOwnProperty.call(object, key)) return false;
    if (object[key] === nextValue) return false;
    object[key] = nextValue;
    return true;
  }

  function clearArray(object, key) {
    if (!isObject(object) || !Array.isArray(object[key]) || !object[key].length) return false;
    object[key] = [];
    return true;
  }

  function removeKey(object, key) {
    if (!isObject(object) || !Object.prototype.hasOwnProperty.call(object, key)) return false;
    delete object[key];
    return true;
  }

  function isLotteryMenuTab(item) {
    if (!isObject(item)) return false;
    const label = String(item.label || item.name || "");
    const api = String(item.api || item.url || item.scheme || "");
    return LOTTERY_MENU_LABEL_RE.test(label) || LOTTERY_MENU_URL_RE.test(api);
  }

  function isLotteryMatchTab(item) {
    if (!isObject(item)) return false;
    if (String(item.type || "").toLowerCase() === "lotzc") return true;
    const label = String(item.label || item.name || "");
    const api = String(item.api || "");
    return LOTTERY_MATCH_TAB_LABEL_RE.test(label) || LOTTERY_MATCH_TAB_URL_RE.test(api);
  }

  function isUnwantedFeedItem(item) {
    if (!isObject(item)) return false;
    if (Number(item.is_ad) === 1 || item.is_ad === true) return true;
    if (Number(item.is_business_ad) === 1 || Number(item.is_brand) === 1) return true;
    if (item.ad || item.ad_type) return true;
    if (/^(?:广告|推广)$/.test(String(item.label || ""))) return true;
    const link = `${item.scheme || ""} ${item.url || ""}`;
    if (/^dongqiudi:\/\/ad\//i.test(String(item.scheme || ""))) return true;
    if (FEED_LOTTERY_URL_RE.test(link)) return true;
    if (item.stat_data && item.stat_data.mode === "lottery") return true;
    if (Number(item.teenager_filter) === 1) return true;
    if (Array.isArray(item.feedback_list) && item.feedback_list.some(
      (f) => isObject(f) && f.type === "customtag" && FEED_LOTTERY_TAG_RE.test(String(f.content || ""))
    )) {
      return true;
    }
    return false;
  }

  function cleanAdConfig(payload) {
    let changed = false;
    changed = setExisting(payload, "pgid_switch", 0) || changed;
    changed = setExisting(payload, "splash_time_out", 0) || changed;
    changed = setExisting(payload, "ad_start_pos", 9999) || changed;
    changed = setExisting(payload, "ad_interval", 9999) || changed;
    changed = setExisting(payload, "sdk_native_shake_disabled", true) || changed;
    changed = clearArray(payload, "back_hosts") || changed;
    if (isObject(payload.app_loading_price_map) && Object.keys(payload.app_loading_price_map).length) {
      payload.app_loading_price_map = {};
      changed = true;
    }
    if (isObject(payload.click_area)) {
      changed = setExisting(payload.click_area, "daily_num", 0) || changed;
      changed = setExisting(payload.click_area, "extend_top", 0) || changed;
      changed = setExisting(payload.click_area, "extend_bottom", 0) || changed;
    }
    if (isObject(payload.custom_app_loading)) {
      changed = setExisting(payload.custom_app_loading, "open", 0) || changed;
      changed = setExisting(payload.custom_app_loading, "show_skip_button", 1) || changed;
      changed = setExisting(payload.custom_app_loading, "show_time", 0) || changed;
    }
    if (isObject(payload.polling_settings)) {
      changed = setExisting(payload.polling_settings, "polling_enabled", false) || changed;
      changed = clearArray(payload.polling_settings, "pgid_list") || changed;
    }
    return changed;
  }

  function cleanUserConfig(payload) {
    return setExisting(payload.data, "ad_support_shake", 0);
  }

  function cleanGlobalEntrance(payload) {
    const cfg = payload.config;
    if (!isObject(cfg)) return false;
    let changed = false;
    changed = setExisting(cfg, "start_image_duration", 0) || changed;
    changed = clearArray(cfg, "ad_page_turning_tab") || changed;
    changed = clearArray(cfg, "ad_emoji") || changed;
    changed = setExisting(cfg, "client_ads_report", false) || changed;
    changed = setExisting(cfg, "is_h_cooperation", false) || changed;
    return changed;
  }

  function cleanTeenagerInfo(payload) {
    if (!isObject(payload.data)) return false;
    let changed = false;
    changed = setExisting(payload.data, "status", 1) || changed;
    changed = setExisting(payload.data, "is_show_popup", "0") || changed;
    return changed;
  }

  function cleanZcTab(payload) {
    if (!isObject(payload.data)) return false;
    let changed = false;
    changed = clearArray(payload.data, "top") || changed;
    if (isObject(payload.data.pay) && Object.keys(payload.data.pay).length) {
      payload.data.pay = {};
      changed = true;
    }
    return changed;
  }

  function cleanIsLogin(payload) {
    const user = payload.user;
    if (!isObject(user)) return false;
    let changed = false;
    changed = setExisting(user, "is_old_h_paid", false) || changed;
    changed = setExisting(user, "user_pay_type", 0) || changed;
    if (typeof user.ext === "string" && user.ext.trim().startsWith("{")) {
      try {
        const extObj = JSON.parse(user.ext);
        if (isObject(extObj)) {
          let extChanged = false;
          extChanged = setExisting(extObj, "lott_tag", 0) || extChanged;
          extChanged = setExisting(extObj, "user_glb_type", 0) || extChanged;
          extChanged = setExisting(extObj, "user_glb_p_type", 0) || extChanged;
          extChanged = setExisting(extObj, "user_glb_type_new", "0") || extChanged;
          if (extChanged) {
            user.ext = JSON.stringify(extObj);
            changed = true;
          }
        }
      } catch (_) { /* Ignore non-JSON ext string. */ }
    } else if (isObject(user.ext)) {
      changed = setExisting(user.ext, "lott_tag", 0) || changed;
      changed = setExisting(user.ext, "user_glb_type", 0) || changed;
      changed = setExisting(user.ext, "user_glb_p_type", 0) || changed;
      changed = setExisting(user.ext, "user_glb_type_new", "0") || changed;
    }
    return changed;
  }

  function cleanDeviceInfo(payload) {
    if (!isObject(payload.data)) return false;
    let changed = false;
    if (isObject(payload.data.device)) {
      changed = setExisting(payload.data.device, "device_glb_type", 0) || changed;
      changed = setExisting(payload.data.device, "is_old_h_paid", false) || changed;
      changed = setExisting(payload.data.device, "is_d_plus_white", false) || changed;
      changed = setExisting(payload.data.device, "cold_launch_page_scheme", "") || changed;
    }
    changed = removeKey(payload.data, "d_plus_info") || changed;
    return changed;
  }

  function cleanMainMenu(payload) {
    const list = payload.data?.menu_list;
    if (!Array.isArray(list)) return false;
    let changed = false;
    const origDefaultIdx = Number(payload.data.default_index);
    const origDefaultId = Number.isInteger(origDefaultIdx) && list[origDefaultIdx]
      ? list[origDefaultIdx].id
      : undefined;
    const keptTop = list.filter((item) => !isLotteryMenuTab(item));
    if (keptTop.length !== list.length) {
      payload.data.menu_list = keptTop;
      if (origDefaultId !== undefined) {
        const nextIdx = keptTop.findIndex((item) => item && item.id === origDefaultId);
        if (nextIdx >= 0) payload.data.default_index = nextIdx;
      }
      changed = true;
    }
    for (const menu of payload.data.menu_list) {
      if (!isObject(menu) || !Array.isArray(menu.tab_list)) continue;
      const keptSub = menu.tab_list.filter((sub) => !isLotteryMenuTab(sub));
      if (keptSub.length !== menu.tab_list.length) {
        menu.tab_list = keptSub;
        changed = true;
      }
    }
    return changed;
  }

  function cleanMatchMenu(payload) {
    const list = payload.data?.list;
    if (!Array.isArray(list)) return false;
    let changed = false;
    const keptTop = list.filter((item) => !isLotteryMatchTab(item));
    if (keptTop.length !== list.length) {
      payload.data.list = keptTop;
      changed = true;
    }
    for (const menu of payload.data.list) {
      if (!isObject(menu) || !Array.isArray(menu.tabs)) continue;
      const keptSub = menu.tabs.filter((sub) => !isLotteryMatchTab(sub));
      if (keptSub.length !== menu.tabs.length) {
        menu.tabs = keptSub;
        changed = true;
      }
    }
    return changed;
  }

  function cleanSidebar(payload) {
    if (!Array.isArray(payload.data)) return false;
    // Returning an empty array makes the iOS client fall back to cached sidebar links;
    // a single invisible placeholder overwrites the cache with zero visible link rows.
    const placeholder = {
      id: 0,
      name: "",
      image: "",
      scheme: "",
      firstTip: "0",
      icon: "",
      iconLittle: "",
      text: "",
      type: "invisible",
      module_type: "",
    };
    if (payload.data.length === 1
      && isObject(payload.data[0])
      && payload.data[0].type === "invisible"
      && payload.data[0].id === 0
      && payload.data[0].module_type === "") {
      return false;
    }
    payload.data = [placeholder];
    return true;
  }

  function cleanMiniprogram(payload) {
    const channels = payload.data?.channels;
    if (!Array.isArray(channels)) return false;
    let changed = false;
    for (const ch of channels) {
      if (!isObject(ch) || !Array.isArray(ch.list)) continue;
      const kept = ch.list.filter((item) => {
        if (!isObject(item)) return true;
        if (MINIPROGRAM_REMOVE_NAME_RE.test(String(item.name || ""))) return false;
        if (MINIPROGRAM_REMOVE_SCHEME_RE.test(String(item.scheme || ""))) return false;
        return true;
      });
      if (kept.length !== ch.list.length) {
        ch.list = kept;
        changed = true;
      }
    }
    return changed;
  }

  function cleanFeedLists(payload) {
    let changed = false;
    for (const key of ["articles", "recommend", "feed_components"]) {
      if (!Array.isArray(payload[key])) continue;
      const kept = payload[key].filter((item) => !isUnwantedFeedItem(item));
      if (kept.length !== payload[key].length) {
        payload[key] = kept;
        changed = true;
      }
    }
    return changed;
  }

  function cleanArticleDetail(payload) {
    const target = isObject(payload.data) ? payload.data : payload;
    let changed = false;
    changed = setExisting(target, "dqd_ads", "") || changed;
    changed = setValue(target, "not_show_m_ad", 1) || changed;
    changed = setExisting(target, "is_pay_show", 0) || changed;
    if (isObject(target.infos?.column)) {
      changed = setExisting(target.infos.column, "show_ad", 0) || changed;
    }
    return changed;
  }

  function cleanMatchDetail(payload) {
    let changed = false;
    if (isObject(payload.tabs) && Array.isArray(payload.tabs.list)) {
      const kept = payload.tabs.list.filter((item) => {
        if (!isObject(item)) return true;
        if (MATCH_DETAIL_REMOVE_TABS.has(String(item.tab || ""))) return false;
        if (MATCH_DETAIL_REMOVE_TITLE_RE.test(String(item.title || ""))) return false;
        if (MATCH_DETAIL_REMOVE_URL_RE.test(String(item.url || ""))) return false;
        return true;
      });
      if (kept.length !== payload.tabs.list.length) {
        payload.tabs.list = kept;
        changed = true;
        if (typeof payload.tabs.tabs_default === "string"
          && !kept.some((item) => item && item.tab === payload.tabs.tabs_default)) {
          payload.tabs.tabs_default = kept[0]?.tab || "matchinfo";
        }
      }
    }
    if (isObject(payload.matchSample)) {
      changed = setExisting(payload.matchSample, "match_plan_num", 0) || changed;
    }
    changed = clearArray(payload, "live_expert_infos") || changed;
    changed = setExisting(payload, "enable_live_bid", false) || changed;
    return changed;
  }

  function cleanPreAnalysis(payload) {
    let changed = false;
    changed = removeKey(payload, "ad_pages") || changed;
    changed = clearArray(payload, "plans") || changed;
    changed = setExisting(payload, "plan_scheme", "") || changed;
    if (isObject(payload.asian_plans)) {
      changed = clearArray(payload.asian_plans, "plans") || changed;
      changed = clearArray(payload.asian_plans, "expert_plans") || changed;
      changed = clearArray(payload.asian_plans, "recommend_asia_plan") || changed;
      if (Object.prototype.hasOwnProperty.call(payload.asian_plans, "total_expert_plans")
        && String(payload.asian_plans.total_expert_plans) !== "0") {
        payload.asian_plans.total_expert_plans =
          typeof payload.asian_plans.total_expert_plans === "number" ? 0 : "0";
        changed = true;
      }
    }
    return changed;
  }

  function cleanMatchListItems(items) {
    if (!Array.isArray(items)) return false;
    let changed = false;
    for (const item of items) {
      if (!isObject(item)) continue;
      changed = setExisting(item, "match_plan_num", 0) || changed;
      changed = setExisting(item, "tips_num", 0) || changed;
      for (const key of MATCH_ODDS_KEYS) {
        if (Object.prototype.hasOwnProperty.call(item, key) && item[key] !== "") {
          item[key] = "";
          changed = true;
        }
      }
    }
    return changed;
  }

  function cleanMatchList(payload) {
    let changed = false;
    changed = cleanMatchListItems(payload.list) || changed;
    changed = cleanMatchListItems(payload.match) || changed;
    return changed;
  }

  function dispatch(payload) {
    if (host === "voc.dongdianqiu.com" && path === "/app/adconfig") {
      return cleanAdConfig(payload);
    }
    if (host === "article.dongdianqiu.com" && path === "/common/sidebar") {
      return cleanSidebar(payload);
    }
    if (host === "detail.dongdianqiu.com" && path.startsWith("/v2/article/detail/")) {
      return cleanArticleDetail(payload);
    }
    if (host !== "api.dongdianqiu.com") return false;

    if (path === "/app/config/getteenagerinfo") return cleanTeenagerInfo(payload);
    if (path === "/v3/user/config/get") return cleanUserConfig(payload);
    if (path === "/v3/startup/app/Global/entrance") return cleanGlobalEntrance(payload);
    if (path === "/v2/zctab/tabs") return cleanZcTab(payload);
    if (path === "/v2/user/is_login") return cleanIsLogin(payload);
    if (path === "/v3/device/app/device/info") return cleanDeviceInfo(payload);
    if (path === "/v3/startup/app/config/mainMenu") return cleanMainMenu(payload);
    if (path === "/v2/config/match_menu") return cleanMatchMenu(payload);
    if (path === "/v3/startup/app/miniprogram/list") return cleanMiniprogram(payload);
    if (path === "/v3/archive/app/tabs/getlists" || path === "/v3/archive/app/tabs/getMetaLists") {
      return cleanFeedLists(payload);
    }
    if (path.startsWith("/data/detail/match/")) return cleanMatchDetail(payload);
    if (path.startsWith("/data/match/pre_analysis_v1/")) return cleanPreAnalysis(payload);
    if (path === "/data/index" || /^\/data\/tab\/(?:new|league\/new|fav_new)\b/.test(path)) {
      return cleanMatchList(payload);
    }
    return false;
  }

  try {
    const payload = JSON.parse(response.body);
    if (!isObject(payload) || !dispatch(payload)) return $done({});
    console.log(`Dongqiudi adblock 2027.01.02.1: ${host}${path} updated`);
    return $done({ body: JSON.stringify(payload) });
  } catch (_) {
    return $done({});
  }
})();
