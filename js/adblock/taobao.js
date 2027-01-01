(() => {
  try {
    if (Number($response.status || $response.statusCode) !== 200 || typeof $response.body !== "string" || !$response.body) return $done({});
    const route = /^https:\/\/(guide-acs\.m\.taobao\.com|trade-acs\.m\.taobao\.com|poplayer\.template\.alibaba\.com)(?::443)?(\/[^?#]*)(?:[?#]|$)/i.exec($request.url || "");
    if (!route) return $done({});
    const host = route[1].toLowerCase();
    const path = route[2].toLowerCase();
    const video = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.cloudvideo\.video\.query(?:\/|$)/.test(path);
    const splash = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.wireless\.home\.splash\.awesome\.get(?:\/|$)/.test(path);
    const home = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.wireless\.home\.newface\.awesome\.(?:get|newget)(?:\/|$)/.test(path);
    const ucp = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.mp\.ucp\.forward\.gateway(?:\/|$)/.test(path);
    const upp = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.upp\.service\.gateway(?:\/|$)/.test(path);
    const rec = host === "guide-acs.m.taobao.com" && /^\/gw\/mtop\.relationrecommend\.newfacerecommend\.recommend(?:\/|$)/.test(path);
    const mclaren = host === "trade-acs.m.taobao.com" && /^\/gw\/mtop\.taobao\.reborn\.mclaren\.(?:pageback\.)?stream(?:\/|$)/.test(path);
    const activity = host === "poplayer.template.alibaba.com" && /^\/[\w-]+\.json$/.test(path);
    if (!video && !splash && !home && !ucp && !upp && !rec && !mclaren && !activity) return $done({});

    const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    function set(object, name, value, create = false) {
      if (!isObject(object)) return false;
      if (!Object.prototype.hasOwnProperty.call(object, name) || object[name] === null) {
        if (!create) return false;
        object[name] = String(value);
        return true;
      }
      const type = typeof object[name];
      const next = type === "string" ? String(value) : type === "number" ? Number(value) : type === "boolean" ? Boolean(value) : object[name];
      if (object[name] === next) return false;
      object[name] = next;
      return true;
    }
    function clear(object, name) {
      if (!Array.isArray(object?.[name]) || !object[name].length) return false;
      object[name] = [];
      return true;
    }

    function cleanSearchBar(section) {
      const searchText = section?.content?.searchText;
      if (!isObject(searchText)) return false;
      let changed = false;
      const keys = Object.keys(searchText);
      const firstKey = keys.includes("0") ? "0" : keys[0];
      for (const key of keys) {
        if (key !== firstKey) {
          delete searchText[key];
          changed = true;
        }
      }
      const first = firstKey ? searchText[firstKey] : null;
      if (isObject(first)) {
        changed = set(first, "displayText", "") || changed;
        if (typeof first.searchBoxUrl === "string" && first.searchBoxUrl && first.searchButtonUrl !== first.searchBoxUrl) {
          first.searchButtonUrl = first.searchBoxUrl;
          changed = true;
        }
        if (typeof first.searchTextConfig === "string" && first.searchTextConfig) {
          try {
            const cfg = JSON.parse(first.searchTextConfig);
            if (isObject(cfg)) {
              let cfgChanged = false;
              cfgChanged = set(cfg, "displayText", "") || cfgChanged;
              cfgChanged = set(cfg, "searchText", "") || cfgChanged;
              if (cfgChanged) {
                first.searchTextConfig = JSON.stringify(cfg);
                changed = true;
              }
            }
          } catch (_) {}
        }
      }
      return changed;
    }

    function isHomePromoSection(section) {
      if (!isObject(section)) return false;
      const biz = String(section.sectionBizCode || "");
      const tpl = String(section.template?.name || "");
      if (biz.startsWith("recommend_zhengshi_zhuhuichang")) return true;
      if (section.ext?.sectionCardType === "activity_algo") return true;
      if (tpl.includes("insert_auto_scroll")) return true;
      return false;
    }

    function cleanHomeContainer(part) {
      if (!isObject(part)) return false;
      let changed = false;
      changed = clear(part, "homePagePopDatas") || changed;
      if (isObject(part.topViewSplashSection)) {
        changed = clear(part.topViewSplashSection, "sections") || changed;
        const ext = part.topViewSplashSection.ext;
        if (isObject(ext)) {
          for (const key of ["enableGeneralSplash", "updateCommercialSplash", "updateMarketingSplash", "updateHomeSplash", "updateLauncherSplash"]) {
            changed = set(ext, key, "false") || changed;
          }
          for (const key of ["globalLimitInSingleDay", "advLimitInSingleDay"]) {
            changed = set(ext, key, "0") || changed;
          }
        }
      }
      if (Array.isArray(part.sections)) {
        const kept = part.sections.filter((section) => !isHomePromoSection(section));
        if (kept.length !== part.sections.length) {
          part.sections = kept;
          changed = true;
        }
        for (const section of part.sections) {
          if (section?.sectionBizCode === "DXSearchBar") {
            changed = cleanSearchBar(section) || changed;
          }
        }
      }
      return changed;
    }

    const hiddenMineModules = new Set(["couponCardModule", "basementTip"]);
    function cleanMclarenObj(obj) {
      const data = obj?.data;
      if (!isObject(data)) return false;
      let changed = false;
      if (Array.isArray(data.hierarchy)) {
        const nextHierarchy = [];
        for (const row of data.hierarchy) {
          if (!Array.isArray(row)) {
            nextHierarchy.push(row);
            continue;
          }
          const kept = row.filter((mod) => !hiddenMineModules.has(mod?.moduleName));
          if (kept.length !== row.length) changed = true;
          if (kept.length) nextHierarchy.push(kept);
        }
        if (changed) data.hierarchy = nextHierarchy;
      }
      if (isObject(data.hierarchyLayer) && Object.keys(data.hierarchyLayer).length) {
        data.hierarchyLayer = {};
        changed = true;
      }
      if (isObject(data.hierarchyData)) {
        for (const modName of hiddenMineModules) {
          if (Object.prototype.hasOwnProperty.call(data.hierarchyData, modName)) {
            delete data.hierarchyData[modName];
            changed = true;
          }
        }
        const benefit = data.hierarchyData.benefitModule2024V2?.fields?.benefit;
        if (isObject(benefit)) {
          changed = clear(benefit, "guideBars") || changed;
        }
      }
      return changed;
    }

    if (mclaren) {
      const body = $response.body;
      if (body.trimStart().startsWith("{")) {
        const obj = JSON.parse(body);
        if (!isObject(obj) || !cleanMclarenObj(obj)) return $done({});
        return $done({ body: JSON.stringify(obj) });
      }
      let anyChanged = false;
      const lines = body.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const cr = line.endsWith("\r");
        const cleanLine = cr ? line.slice(0, -1) : line;
        if (!cleanLine.startsWith("data:")) continue;
        const prefixLen = cleanLine.startsWith("data: ") ? 6 : 5;
        const payloadText = cleanLine.slice(prefixLen);
        if (!payloadText.startsWith("{")) continue;
        try {
          const obj = JSON.parse(payloadText);
          if (isObject(obj) && cleanMclarenObj(obj)) {
            lines[i] = cleanLine.slice(0, prefixLen) + JSON.stringify(obj) + (cr ? "\r" : "");
            anyChanged = true;
          }
        } catch (_) {}
      }
      return $done(anyChanged ? { body: lines.join("\n") } : {});
    }

    const obj = JSON.parse($response.body);
    if (!isObject(obj)) return $done({});
    const before = JSON.stringify(obj);

    if (video) {
      set(obj.data, "duration", 0); clear(obj.data, "resources"); clear(obj.data, "caches");
      set(obj.data, "respTimeInMs", 3818332800000);
    } else if (splash) {
      const sections = obj.data?.containers?.splash_home_base?.base?.sections;
      if (Array.isArray(sections)) for (const section of sections) {
        const ads = section?.bizData?.["taobao-splash"]?.data;
        if (!Array.isArray(ads)) continue;
        for (const ad of ads) {
          if (!isObject(ad)) continue;
          for (const name of ["waitTime", "times"]) set(ad, name, 0, true);
          for (const name of ["hotStart", "haveVoice", "hideTBLogo", "enable4G", "coldStart"]) set(ad, name, false, true);
          for (const name of ["imgUrl", "videoUrl"]) set(ad, name, "");
          for (const name of ["startTime", "gmtStartMs"]) set(ad, name, 3818332800000, true);
          for (const name of ["endTime", "gmtEndMs"]) set(ad, name, 3818419199000, true);
          set(ad, "gmtStart", "2090-12-31 00:00:00", true); set(ad, "gmtEnd", "2090-12-31 23:59:59", true);
        }
      }
    } else if (home) {
      const containers = obj.data?.containers;
      if (isObject(containers)) {
        for (const container of Object.values(containers)) {
          if (!isObject(container)) continue;
          cleanHomeContainer(container.base);
          cleanHomeContainer(container.delta);
        }
      }
    } else if (ucp) {
      if (isObject(obj.data)) {
        if (isObject(obj.data.schemeMapCache) && Object.keys(obj.data.schemeMapCache).length) obj.data.schemeMapCache = {};
        clear(obj.data, "globalPriority");
      }
    } else if (upp) {
      if (isObject(obj.data)) {
        clear(obj.data, "policies");
        clear(obj.data, "globalPriority");
      }
    } else if (rec) {
      const containers = obj.data?.containers;
      if (isObject(containers)) {
        for (const [key, container] of Object.entries(containers)) {
          if (!/^recommend_(?:my_taobao|cart|shoppingcart)/i.test(key) || !isObject(container)) continue;
          clear(container.base, "sections");
          clear(container.delta, "sections");
        }
      }
    } else if (activity) {
      clear(obj.res, "images"); clear(obj.res, "videos"); clear(obj.mainRes, "images"); set(obj, "enable", false);
      if (isObject(obj.configData)) {
        set(obj.configData, "neverShow", true);
        set(obj.configData, "autoShow", false);
        clear(obj.configData, "component");
      }
    }

    const body = JSON.stringify(obj);
    $done(body === before ? {} : { body });
  } catch (_) { $done({}); }
})();
