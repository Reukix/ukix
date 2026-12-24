const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../js/Spotify-proto.js"), "utf8");
const script = new vm.Script(source);
const host = "https://gae2-spclient.spotify.com:443";

function execute(url, method, body, { status = 200, quantumult = false } = {}) {
  const results = [];
  const context = vm.createContext({
    Uint8Array,
    ArrayBuffer,
    console: { log() {} },
    $request: { url, method },
    $response: { status, body, bodyBytes: body },
    $done: (result) => results.push(result),
    ...(quantumult ? { $task: {} } : {}),
  });
  script.runInContext(context, { timeout: 3000 });
  assert.equal(results.length, 1, "each response completes exactly once");
  return { context, result: results[0] };
}

const { context: schemaContext } = execute("", "", undefined, { status: 304 });
const root = vm.runInContext("protobuf.Root.fromJSON(spotifyJson)", schemaContext);
const encode = (name, value) => root.lookupType(name).encode(value).finish();
const decode = (name, value) => root.lookupType(name).decode(Array.from(value));

function accountResponse() {
  return {
    accountAttributes: {
      ads: { boolValue: true },
      catalogue: { stringValue: "free" },
      type: { stringValue: "free" },
      "pick-and-shuffle": { boolValue: true },
      "server-only-attribute": { stringValue: "keep-me" },
    },
  };
}

test("Nebula GET patches account attributes and keeps unrelated attributes", () => {
  const { result } = execute(
    `${host}/nebula/v1/configuration/attributes?revision=2`,
    "GET",
    encode("AccountAttributesResponse", accountResponse()),
  );
  const attributes = decode("AccountAttributesResponse", result.body).accountAttributes;
  assert.equal(attributes.ads.boolValue, false);
  assert.equal(attributes.catalogue.stringValue, "premium");
  assert.equal(attributes.type.stringValue, "premium");
  assert.equal(attributes["pick-and-shuffle"].boolValue, false);
  assert.equal(attributes["server-only-attribute"].stringValue, "keep-me");
});

test("Resolver POST keeps configuration identity and new server flags", () => {
  const input = {
    configuration: {
      configurationAssignmentId: "keep-assignment-id",
      fetchTimeMillis: 12345,
      assignedValues: [{
        propertyId: { scope: "ios-future-feature", name: "server_only_flag" },
        metadata: { policyId: 7, externalRealm: "server", externalRealmId: "8" },
        boolValue: { value: true },
      }],
    },
  };
  const { result } = execute(
    `${host}/remote-config-resolver/v3/configuration`,
    "POST",
    encode("ResolveResponse", input),
  );
  const config = decode("ResolveResponse", result.body).configuration;
  assert.equal(config.configurationAssignmentId, "keep-assignment-id");
  const preserved = config.assignedValues.filter(
    (value) => value.propertyId.scope === "ios-future-feature",
  );
  assert.equal(preserved.length, 1);
  assert.equal(preserved[0].boolValue.value, true);
  assert.equal(preserved[0].metadata.externalRealm, "server");
  assert.ok(config.assignedValues.length > 1, "configured overrides were applied");
});

test("Legacy bootstrap and customize responses remain supported", () => {
  const customization = {
    accountAttributesSuccess: accountResponse(),
    resolveSuccess: { configuration: { assignedValues: [] } },
  };
  for (const [endpoint, type, message] of [
    ["user-customization-service/v1/customize", "UcsResponseWrapper", { success: customization }],
    ["bootstrap/v1/bootstrap", "BootstrapResponse", {
      ucsResponseV0: { success: { customization: { success: customization } } },
      trialsFacadeResponseV1: { success: { field1: 1 } },
    }],
  ]) {
    const { result } = execute(`${host}/${endpoint}`, "POST", encode(type, message));
    const output = decode(type, result.body);
    const attributes = type === "UcsResponseWrapper"
      ? output.success.accountAttributesSuccess.accountAttributes
      : output.ucsResponseV0.success.customization.success.accountAttributesSuccess.accountAttributes;
    assert.equal(attributes.ads.boolValue, false);
    assert.equal(attributes.catalogue.stringValue, "premium");
    assert.equal(attributes["pick-and-shuffle"].boolValue, false);
    if (type === "BootstrapResponse") assert.equal(output.trialsFacadeResponseV1, null);
  }
});

test("Resolver drops the free-tier queue path while keeping unrelated server features", () => {
  const feature = (scope, name) => ({
    propertyId: { scope, name },
    metadata: { policyId: 999, externalRealm: "server", externalRealmId: "123" },
    boolValue: { value: true },
  });
  const input = {
    configuration: {
      configurationAssignmentId: "current-cohort",
      assignedValues: [
        feature("ios-feature-queue", "is_queue_entry_point_enabled_for_mft_plus"),
        feature("ios-feature-queue", "is_track_row_element_enabled"),
        feature("core-player", "enable_mft_plus_queue"),
        feature("core-player", "enable_mft_plus_extended_queue"),
        feature("ios-future-queue", "is_remove_from_queue_enabled_for_mft_plus"),
        feature("ios-future-queue", "is_reordering_for_mft_plus_allowed"),
        feature("ios-feature-nowplayingbar", "queue_badge"),
        feature("core-player", "server_only_flag"),
      ],
    },
  };
  const { result } = execute(
    `${host}/remote-config-resolver/v3/configuration`, "POST",
    encode("ResolveResponse", input),
  );
  const config = decode("ResolveResponse", result.body).configuration;
  assert.equal(config.configurationAssignmentId, "current-cohort");
  assert.equal(config.assignedValues.some(value =>
    value.propertyId.scope === "ios-feature-queue" || /mft_plus/.test(value.propertyId.name)
  ), false, "free-tier queue assignments must not survive the merge");
  const other = config.assignedValues.find(value => value.propertyId.name === "server_only_flag");
  assert.equal(other.boolValue.value, true);
  assert.equal(other.metadata.externalRealmId, 123);
  assert.ok(config.assignedValues.some(value => value.propertyId.name === "queue_badge"));
});

test("304, malformed bodies and unsupported methods pass through", () => {
  for (const args of [
    [`${host}/nebula/v1/configuration/attributes`, "GET", undefined, { status: 304 }],
    [`${host}/nebula/v1/configuration/attributes`, "GET", new Uint8Array([10, 255])],
    [`${host}/nebula/v1/configuration/attributes`, "POST", encode("AccountAttributesResponse", accountResponse())],
    [`${host}/remote-config-resolver/v3/configuration`, "POST", new Uint8Array()],
  ]) {
    const { result } = execute(...args);
    assert.equal(Object.keys(result).length, 0);
  }
});

test("Quantumult X receives a correctly sized binary response", () => {
  const { result } = execute(
    `${host}/nebula/v1/configuration/attributes`, "GET",
    encode("AccountAttributesResponse", accountResponse()), { quantumult: true },
  );
  const attributes = decode("AccountAttributesResponse", new Uint8Array(result.bodyBytes)).accountAttributes;
  assert.equal(attributes.ads.boolValue, false);
});

test("Resolver disables preroll ad fetch, playback blocking and ad tracking flags", () => {
  const input = {
    configuration: {
      configurationAssignmentId: "ad-flags-check",
      assignedValues: [{
        propertyId: { scope: "core-ads", name: "always_keep_preroll_slot_filled" },
        metadata: { policyId: 1, externalRealm: "server", externalRealmId: "1" },
        boolValue: { value: true },
      }],
    },
  };
  const { result } = execute(
    `${host}/remote-config-resolver/v3/configuration`,
    "POST",
    encode("ResolveResponse", input),
  );
  const byKey = new Map(
    decode("ResolveResponse", result.body).configuration.assignedValues.map(
      (v) => [`${v.propertyId.scope}::${v.propertyId.name}`, v],
    ),
  );
  for (const key of [
    "core-ads::always_keep_preroll_slot_filled",
    "core-ads::mark_last_ad_break_time_for_preroll",
    "core-ads::enable_ad_request_metrics",
    "core-ads::music_adt_enabled",
    "core-podcast-ads::video_support",
    "core-podcast-ads::send_ad_opportunity_event",
    "core-podcast-ads::fetch_cold_start_preroll_ad",
    "core-podcast-ads-feature::enable_podcast_inter_episode_cold_start_preroll",
    "ios-feature-ads::comscore_enabled",
  ]) {
    assert.equal(byKey.get(key)?.boolValue?.value, false, `${key} should be false`);
  }
  assert.equal(
    byKey.get("core-podcast-ads-feature::podcast_preroll_ad_playback_blocking_duration")?.intValue?.value,
    0,
  );
});

test("Module matches new endpoints, query strings, ports and regional hosts", () => {
  const moduleText = fs.readFileSync(path.join(__dirname, "../Script/Spotify.sgmodule"), "utf8");
  const pattern = new RegExp(moduleText.match(/^spotify-proto = .*?pattern=([^,]+)/m)[1]);
  const headerPattern = new RegExp(moduleText.match(/^http-request (\S+) header-del if-none-match$/m)[1]);
  const adsMapLine = moduleText.split("\n").find((line) => line.includes("/ads\\/") && line.includes("data-type=text"));
  assert.ok(adsMapLine, "Map Local rule for /ads/v*/ads must exist");
  const adsPattern = new RegExp(adsMapLine.split(" data-type=")[0]);
  for (const hostname of ["gae2-spclient.spotify.com:443", "spclient.wg.spotify.com:443", "gae2-spclient.wg.spotify.com"]) {
    for (const endpoint of ["nebula/v1/configuration/attributes", "remote-config-resolver/v3/configuration"]) {
      const url = `https://${hostname}/${endpoint}?revision=2`;
      assert.ok(pattern.test(url));
      assert.ok(headerPattern.test(url));
    }
    for (const adsPath of ["ads/v3/ads?slots=preroll", "ads/v3/ads?slots=marquee", "ads/v3/ads"]) {
      assert.ok(adsPattern.test(`https://${hostname}/${adsPath}`), `${hostname}/${adsPath}`);
    }
  }
  assert.equal(pattern.test(`${host}/remote-config-resolver/v3/unauth/configuration`), false);
  assert.equal(pattern.test("https://example.com/nebula/v1/configuration/attributes"), false);
  assert.equal(adsPattern.test("https://gae2-spclient.spotify.com.evil.example/ads/v3/ads?slots=preroll"), false);
  assert.equal(adsPattern.test(`${host}/ads/v3/ads/other`), false);
});
