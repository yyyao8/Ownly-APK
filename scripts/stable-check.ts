import assert from "node:assert/strict";
import {officialUpdate} from "../client/src/officialUpdate";
const name="Ownly-v1.10.0.apk",url="https://github.com/yyyao8/Ownly-APK/releases/download/v1.10.0/"+name;
const apk={name,browser_download_url:url,state:"uploaded",size:1};
const valid={draft:false,prerelease:false,tag_name:"v1.10.0",assets:[apk]};
assert.equal(officialUpdate(valid,"1.2.0")?.url,url);
assert.equal(officialUpdate(valid,"1.10.0"),null);
assert.equal(officialUpdate(valid,"2.0.0"),null);
for(const change of [{draft:true},{prerelease:true},{assets:[]},{assets:[{...apk,browser_download_url:"https://example.invalid/"+name}]},
 {assets:[{...apk,name:"Ownly-v1.10.0.ipa"}]},
 ...["v1.1.0.10-test","v1.1.0.11","v1.1.2-ios","v1.2.0-test","v1.2.0-cloud.1-test","rollback-v1.2.0-prev1.1.0-r1-c23"].map(tag_name=>({tag_name}))]) {
 assert.throws(()=>officialUpdate({...valid,...change},"1.1.0"));
}
console.log("Stable update channel filtering passed");
