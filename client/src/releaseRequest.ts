const backoff = [500, 1000, 2000];
const temporary = new Set([408, 429, 500, 502, 503, 504]);

export async function requestRelease(
  endpoint: string,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
): Promise<unknown> {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid release URL");
  for (let attempt = 0; ; attempt++) {
    const delay = backoff[attempt];
    const signal = AbortSignal.timeout(15000);
    let body: string;
    try {
      const response = await request(url.href, {
        headers: { Accept: "application/vnd.github+json" }, signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (delay === undefined || !temporary.has(response.status)) throw new Error("release request failed");
      } else {
        body = await response.text();
        // Invalid metadata is permanent, even if it contains no usable APK.
        return JSON.parse(body);
      }
    } catch (error) {
      const timeout = signal.aborted || (error instanceof Error && error.name === "TimeoutError");
      if (delay === undefined || !(timeout || error instanceof TypeError)) throw error;
    }
    await wait(delay);
  }
}
