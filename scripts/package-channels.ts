import { strict as assert } from "node:assert";
import { bundledPair, normalTest, refreshPair } from "../client/src/packageChannels";
const tag = "switch-v1.2.0-prev1.1.0-r2-c15";
const assets = ["cloud", "local"].map(kind => {
  const name = kind === "cloud" ? "Ownly-cloud-v1.2.0-cloud.2-test.apk" : "Ownly-local-v1.1.0-test.apk";
  return { name, size: 1234, state: "uploaded", browser_download_url:
    "https://github.com/yyyao8/Ownly-APK/releases/download/" + tag + "/" + name };
});
const pair = { tag_name: tag, assets, prerelease: true };
const normal = { tag_name: "v1.1.0-test", prerelease: true };
assert.equal(normalTest([pair, normal]), normal);
assert.equal([pair, normal].find(r => r.prerelease && /-test/i.test(r.tag_name)),normal);
const future = { tag_name:"v1.2.0-test", prerelease:true };
const next = refreshPair([normal, pair, future])!;
assert.equal(next.code,15);
assert.deepEqual(next.packages.map(p=>p.url), assets.map(a=>a.browser_download_url));
for (const invalid of [
  { ...pair, draft:true }, { ...pair, prerelease:false }, { ...pair, assets:assets.slice(1) },
  { ...pair, assets:assets.map(a=>({...a,browser_download_url:"https://example.invalid/x.apk"})) },
  { ...pair, assets:assets.map(a=>({...a,state:"new"})) },
  { ...pair, tag_name:"switch-v1.2.0-prev1.1.0-r2-c13" },
]) assert.equal(refreshPair([invalid, normal, future]),undefined);
assert.equal(refreshPair([]),undefined);
assert.equal(refreshPair([pair, future]),undefined);
assert.equal(refreshPair([pair, future, normal, {tag_name:"v1.1.1-test",prerelease:true}]),undefined);
assert.equal(bundledPair.code,14);
console.log("channel separation, paired refresh, invalid assets and legacy selection passed");
