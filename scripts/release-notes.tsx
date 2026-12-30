import { strict as assert } from "node:assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleaseNotes } from "../client/src/ReleaseNotes";

const render = (body: unknown) => renderToStaticMarkup(<ReleaseNotes body={body} />);
for (const empty of [null, undefined, "  ", {}, 3]) assert.equal(render(empty), "");
const html = render("第一行\n第二行\n<img src=x onerror=alert(1)> [详情](https://example.invalid)");
assert.ok(html.includes("第一行\n第二行"));
assert.ok(html.includes("whitespace-pre-wrap"));
assert.ok(html.includes("&lt;img"));
assert.doesNotMatch(html, /<(img|a|script)\b/);
console.log("plain-text Release notes rendering passed");
