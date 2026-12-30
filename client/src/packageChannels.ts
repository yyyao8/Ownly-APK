import { switchTag } from "./switchBuild";
export type Release = {
  tag_name?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: { name?: string; browser_download_url?: string; state?: string; size?: number }[];
};
const base = "https://github.com/yyyao8/Ownly-APK/releases/download/";
const marker = /^lab-v(\d+\.\d+\.\d+)-prev(\d+\.\d+\.\d+)-r([1-9]\d*)-c([1-9]\d*)$/;

export function normalTest(releases: Release[]) {
  return releases.find(r => r?.prerelease && !r.draft && /^v\d+\.\d+\.\d+-test$/.test(r.tag_name ?? ""));
}

function pair(tag: string) {
  const match = marker.exec(tag);
  if (!match || !Number.isSafeInteger(Number(match[4])) || !Number.isSafeInteger(Number(match[3]))) return;
  const packages = (["cloud", "local"] as const).map(kind => {
    const version = kind === "cloud" ? `${match[1]}-cloud.${match[3]}-test` : `${match[2]}-test`;
    const file = `Ownly-${kind}-v${version}.apk`;
    return { name: kind === "cloud" ? "云端实验包" : "本地回退包", version, file, url: base + tag + "/" + file };
  });
  return { tag, normal: match[1]!, previous: match[2]!, code: Number(match[4]), revision: Number(match[3]), packages };
}

// The release job verifies both APKs before publishing this initial pair.
// A single metadata read must confirm both assets before replacing either.
export const bundledPair = pair(switchTag)!;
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
    .sort((a,b) => b.localeCompare(a, "en", { numeric: true }));
  if (ordinary[0] !== candidate.previous || candidate.normal.localeCompare(candidate.previous, "en", { numeric: true }) <= 0) return;
  if (!Array.isArray(release.assets)) return;
  if (!candidate.packages.every(pkg => release.assets!.some(a => a?.state === "uploaded" &&
    Number(a.size) > 0 && a.name === pkg.file && a.browser_download_url === pkg.url))) return;
  return candidate;
}
