import {strict as assert} from "node:assert";
import {ipa} from "../client/src/ios";
import {officialUpdate} from "../client/src/officialUpdate";
import {normalTest} from "../client/src/packageChannels";
const make=(v:string,kind="core")=>{
  const tag_name="ios-v"+v,name="Ownly-v"+v+"-"+kind+".ipa";
  return {tag_name,prerelease:true,draft:false,assets:[{state:"uploaded",size:99,name,browser_download_url:"https://github.com/yyyao8/Ownly-APK/releases/download/"+tag_name+"/"+name}]};
};
const r=make("1.2.0"),f=make("2.0.0");
const feed=[make("1.1.10"),make("1.1.1"),r,make("1.1.2","widget"),
 {...f,draft:true},{...f,prerelease:false},{...f,tag_name:"v3.0.0-test"},{...f,tag_name:"v3.0.0"},
 {...f,assets:[{...f.assets[0]!,browser_download_url:"https://example.invalid/Ownly.ipa"}]}];
assert.equal(ipa(feed,"1.1.1",false).next?.version,"1.2.0");
assert.equal(ipa(feed,"1.1.1",true).next?.version,"1.1.2");
assert.equal(ipa(feed,"1.2.0",false).next,null);
assert.throws(()=>ipa([r],"1.1.1",true));
assert.throws(()=>officialUpdate(r,"1.0.0"));
assert.equal(normalTest([r]),undefined);
console.log("iOS package isolation, asset validation and version ordering passed");

const coreOnly = [make("1.1.2"), make("1.1.1","widget"), make("1.1.1")];
assert.equal(ipa(coreOnly,"1.1.1",false).next?.version,"1.1.2");
assert.equal(ipa(coreOnly,"1.1.1",true).next,null);
assert.equal(ipa(coreOnly,"1.1.2",false).next,null);
