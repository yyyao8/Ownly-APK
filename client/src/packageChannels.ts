import { switchTag } from "./switchBuild";
export type Release = {
  tag_name?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: { name?: string; browser_download_url?: string; state?: string; size?: number }[];
};
const base = "https://github.com/yyyao8/Ownly-APK/releases/download/";
const marker = /^rollback-v(\d+\.\d+\.\d+(?:\.\d+)?)-prev(\d+\.\d+\.\d+(?:\.\d+)?)-r([1-9]\d*)-c([1-9]\d*)$/;

const beta=/^v?(\d+\.\d+\.\d+(?:\.\d+)?)-test$/;
export function isBeta(s:string){
  return beta.test(s)&&s.replace(/^v/,"").slice(0,-5).split(".").every(n=>Number.isSafeInteger(Number(n)));
}
// Four-part test releases follow all legacy releases, even 1.1.9.
export function compareBeta(a:string,b:string){
  if(!isBeta(a)||!isBeta(b))throw Error("无效测试版本");
  const parts=(v:string)=>v.replace(/^v/,"").slice(0,-5).split(".").map(Number);
  const x=parts(a),y=parts(b);
  if(x.length!==y.length)return x.length-y.length;
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]!-y[i]!;
  return 0;
}
export function normalTest(releases:Release[]){
  return releases.filter(r=>r?.prerelease&&!r.draft&&r.tag_name?.startsWith("v")&&isBeta(r.tag_name))
    .sort((a,b)=>compareBeta(b.tag_name!,a.tag_name!))[0];
}

function pair(tag: string) {
  const match = marker.exec(tag);
  if (!match || !Number.isSafeInteger(Number(match[4])) || !Number.isSafeInteger(Number(match[3]))) return;
  const packages = (["local"] as const).map(kind => {
    const version = `${match[2]}-test`;
    const file = `Ownly-${kind}-v${version}.apk`;
    return { name: "本地回退包", version, file, url: base + tag + "/" + file };
  });
  return { tag, normal: match[1]!, previous: match[2]!, code: Number(match[4]), revision: Number(match[3]), packages };
}

// The release job verifies the rollback APK before publishing this initial pair.
// A single metadata read must confirm the rollback asset.
export const bundledPair = /* @__PURE__ */ pair(switchTag)!;
export function refreshPair(releases: Release[], current = bundledPair) {
  const pairs = releases.flatMap(release => {
    if (!release?.prerelease || release.draft || typeof release.tag_name !== "string") return [];
    const candidate = pair(release.tag_name);
    return candidate && candidate.code >= current.code ? [{ candidate, release }] : [];
  }).sort((a,b) => b.candidate.code - a.candidate.code || b.candidate.revision - a.candidate.revision);
  const item = pairs[0];
  if (!item) return;
  const { candidate, release } = item;
  if (candidate.code === current.code && candidate.revision < current.revision) return;
  // Only ordinary test releases can identify the preceding stable base.
  const ordinary = releases.filter(r => normalTest([r])).map(r => r.tag_name!.slice(1, -5))
    .sort((a,b) => compareBeta(b+"-test",a+"-test"));
  const index = ordinary.indexOf(candidate.normal);
  if (index !== 0 || ordinary[index + 1] !== candidate.previous) return;
  if (!Array.isArray(release.assets)) return;
  if (!candidate.packages.every(pkg => release.assets!.some(a => a?.state === "uploaded" &&
    Number(a.size) > 0 && a.name === pkg.file && a.browser_download_url === pkg.url))) return;
  return candidate;
}
