const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const scriptSource = fs.readFileSync(path.join(root, "js/telegram302.js"), "utf8");
const moduleText = fs.readFileSync(path.join(root, "Script/Telegram302.sgmodule"), "utf8");

function runTg(url, { app = "tg", method = "GET" } = {}) {
  const results = [];
  vm.runInNewContext(scriptSource, {
    $argument: app,
    $request: { url, method },
    $done: (value) => results.push(value),
    console: { log() {} },
  }, { timeout: 1000 });
  assert.equal(results.length, 1, "script must call $done exactly once");
  return results[0];
}

function redirectLocation(url, opts) {
  const res = runTg(url, opts);
  assert.ok(res.response, `expected 302 redirect for ${url}`);
  assert.equal(res.response.status, 302);
  assert.equal(res.response.headers["Cache-Control"], "no-store");
  return res.response.headers.Location;
}

function unchanged(url, opts) {
  const res = runTg(url, opts);
  assert.equal(Object.keys(res).length, 0, `expected pass-through for ${url}`);
}

test("Telegram302 module pattern matches official hosts case-insensitively with optional ports", () => {
  const line = moduleText.split("\n").find((l) => l.startsWith("tg-redirect = "));
  assert.ok(line);
  const raw = line.split("pattern=")[1].split(/,\s*script-path=/)[0];
  const re = new RegExp(raw.replace(/^\(\?i\)/, ""), "i");
  for (const url of [
    "https://t.me/telegram",
    "HTTPS://T.ME:443/telegram",
    "http://telegram.me:80/joinchat/abc",
    "https://telegram.dog/addstickers/Animals",
  ]) {
    assert.ok(re.test(url), url);
  }
  for (const url of [
    "https://not-t.me/telegram",
    "https://t.me.evil.com/telegram",
    "https://t.me:8443/telegram",
  ]) {
    assert.equal(re.test(url), false, url);
  }
});

test("Telegram302 converts public/private posts, topics, stories, invites, phone, boost, and mini apps", () => {
  assert.equal(redirectLocation("https://t.me/telegram"), "tg://resolve?domain=telegram");
  assert.equal(redirectLocation("https://t.me/news", { app: "rg" }), "rg://resolve?domain=news");
  assert.equal(redirectLocation("https://t.me/telegram/123?single&comment=9", { app: "sg" }), "sg://resolve?domain=telegram&post=123&single&comment=9");
  assert.equal(redirectLocation("https://t.me/telegram/45/123"), "tg://resolve?domain=telegram&post=123&thread=45");
  assert.equal(redirectLocation("https://t.me/s/telegram/123"), "tg://resolve?domain=telegram&post=123");
  assert.equal(redirectLocation("https://t.me/telegram/s/987"), "tg://resolve?domain=telegram&story=987");
  assert.equal(redirectLocation("https://t.me/telegram/s/live"), "tg://resolve?domain=telegram&story=live");
  assert.equal(redirectLocation("https://t.me/mybot/myapp?startapp=xyz"), "tg://resolve?domain=mybot&appname=myapp&startapp=xyz");
  assert.equal(redirectLocation("https://t.me/+8613800138000?text=hi"), "tg://resolve?phone=8613800138000&text=hi");
  assert.equal(redirectLocation("https://t.me/+AbCdEf123"), "tg://join?invite=AbCdEf123");
  assert.equal(redirectLocation("https://t.me/joinchat/AbCdEf123"), "tg://join?invite=AbCdEf123");
  assert.equal(redirectLocation("https://t.me/c/1234567/89"), "tg://privatepost?channel=1234567&post=89");
  assert.equal(redirectLocation("https://t.me/c/1234567/12/89"), "tg://privatepost?channel=1234567&post=89&thread=12");
  assert.equal(redirectLocation("https://t.me/c/1234567?boost"), "tg://boost?channel=1234567");
  assert.equal(redirectLocation("https://t.me/boost/telegram"), "tg://boost?domain=telegram");
  assert.equal(redirectLocation("https://t.me/boost?c=1234567"), "tg://boost?channel=1234567");
  assert.equal(redirectLocation("https://t.me/telegram?boost"), "tg://boost?domain=telegram");
});

test("Telegram302 converts stickers, emoji, folders, language, themes, giftcodes, proxies, and share links", () => {
  assert.equal(redirectLocation("https://t.me/addstickers/Animals", { app: "rg" }), "rg://addstickers?set=Animals");
  assert.equal(redirectLocation("https://t.me/addemoji/EmojiPack", { app: "app=rg" }), "rg://addemoji?set=EmojiPack");
  assert.equal(redirectLocation("https://t.me/addlist/AbCd_12-3", { app: "rg://" }), "rg://addlist?slug=AbCd_12-3");
  assert.equal(redirectLocation("https://t.me/setlanguage/zh-hans-beta"), "tg://setlanguage?lang=zh-hans-beta");
  assert.equal(redirectLocation("https://t.me/addtheme/night_blue"), "tg://addtheme?slug=night_blue");
  assert.equal(redirectLocation("https://t.me/giftcode/abc123-XYZ"), "tg://giftcode?slug=abc123-XYZ");
  assert.equal(
    redirectLocation("https://t.me/proxy?server=1.2.3.4&port=443&secret=ee1234", { app: "rg" }),
    "rg://proxy?server=1.2.3.4&port=443&secret=ee1234"
  );
  assert.equal(
    redirectLocation("https://t.me/socks?server=1.2.3.4&port=1080&user=u&pass=p"),
    "tg://socks?server=1.2.3.4&port=1080&user=u&pass=p"
  );
  assert.equal(
    redirectLocation("https://t.me/share/url?url=https%3A%2F%2Fexample.com&text=hello%20world"),
    "tg://msg_url?url=https%3A%2F%2Fexample.com&text=hello%20world"
  );
  assert.equal(
    redirectLocation("https://t.me/share?url=https%3A%2F%2Fexample.com"),
    "tg://msg_url?url=https%3A%2F%2Fexample.com"
  );
});

test("Telegram302 ignores short/invalid usernames, non-GET methods, invalid proxies, and malformed inputs", () => {
  for (const url of [
    "https://t.me/",
    "https://t.me/dl/ios",
    "https://t.me/js/widget",
    "https://t.me/img/logo",
    "https://t.me/faq",
    "https://t.me/12345",
    "https://t.me/_invalid",
    "https://t.me/invalid_",
    "https://t.me/bad__name",
    "https://t.me/favicon.ico",
    "https://t.me/proxy?server=1.2.3.4&port=abc&secret=ee1234",
    "https://t.me/proxy?server=1.2.3.4&port=443",
    "https://t.me/socks?server=1.2.3.4",
    "https://t.me/share/url?text=missing_url",
    "https://t.me/addstickers/bad-slug",
    "https://t.me/iv?url=https://example.com&rhash=123",
    "https://t.me/%ZZ",
  ]) {
    unchanged(url);
  }
  unchanged("https://t.me/telegram", { method: "POST" });
  // Query parameters must not override path-derived targets.
  assert.equal(
    redirectLocation("https://t.me/telegram?domain=evil&post=999&story=1"),
    "tg://resolve?domain=telegram"
  );
  // Unknown app scheme falls back to tg.
  assert.equal(redirectLocation("https://t.me/telegram", { app: "unknown" }), "tg://resolve?domain=telegram");
});
