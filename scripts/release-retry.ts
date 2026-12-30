import { strict as assert } from "node:assert";
import { requestRelease } from "../client/src/releaseRequest";

async function check(sequence: (number | Error | string)[], attempts: number, ok: boolean) {
  const signals = new Set<AbortSignal>();
  const delays: number[] = [];
  let calls = 0;
  const result = requestRelease("https://api.github.com/releases", async (_, init) => {
    signals.add(init.signal!);
    const value = sequence[calls++];
    if (value instanceof Error) throw value;
    return new Response(typeof value === "string" ? value : "[]", {
      status: typeof value === "number" ? value : 200,
    });
  }, async ms => { delays.push(ms); });
  if (ok) assert.deepEqual(await result, []);
  else await assert.rejects(result);
  assert.equal(calls, attempts);
  assert.equal(signals.size, calls);
  assert.deepEqual(delays, [500, 1000, 2000].slice(0, calls - 1));
}
await check([200], 1, true);
await check([new TypeError("Failed to fetch"), 200], 2, true);
await check([new DOMException("timeout", "TimeoutError"), 502, 503, 200], 4, true);
await check([503, 408, 504, 500], 4, false);
await check([404], 1, false);
await check(["invalid JSON"], 1, false);
await assert.rejects(requestRelease("invalid", async () => assert.fail("unexpected fetch")), TypeError);
console.log("release retry tests passed");
