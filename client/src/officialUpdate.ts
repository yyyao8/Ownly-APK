import type { Release } from "./packageChannels";

const stable = /^v(\d+)\.(\d+)\.(\d+)$/;
function numbers(tag: string) {
  const match = stable.exec(tag);
  if (!match) throw new Error("Invalid stable version");
  const parts = match.slice(1).map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error("Invalid version range");
  return parts;
}

export function officialUpdate(release: Release, installed: string) {
  if (release.draft !== false || release.prerelease !== false) throw new Error("Not stable");
  const tag = release.tag_name ?? "";
  const next = numbers(tag), current = numbers("v" + installed);
  const index = next.findIndex((n,i) => n !== current[i]);
  if (index < 0 || next[index]! < current[index]!) return null;
  const name = `Ownly-${tag}.apk`;
  const url = `https://github.com/yyyao8/Ownly-APK/releases/download/${tag}/${name}`;
  if (!release.assets?.some(a => a.name === name && a.browser_download_url === url &&
      a.state === "uploaded" && (a.size ?? 0) > 0)) throw new Error("Missing official APK");
  return { version: tag.slice(1), url };
}
