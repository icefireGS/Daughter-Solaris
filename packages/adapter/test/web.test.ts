import { describe, expect, it } from "vitest";
import { decodeEntities, parseBing, parseDuckDuckGo, stripTags, unwrapDdgUrl } from "../src/web.js";

const BING_HTML = `
<ol id="b_results">
<li class="b_algo"><h2><a href="https://www.deepseek.com/harness/">DeepSeek Harness</a></h2>
<div class="b_caption"><p>DeepSeek Harness is in preview.</p></div></li>
<li class="b_algo"><h2><a href="https://github.com/deepseek-ai/deepseek-harness">GitHub</a></h2>
<div class="b_caption"><p>DeepSeek Harness repo.</p></div></li>
</ol>`;

const DDG_HTML = `
<div class="result">
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=1">Example A</a>
<a class="result__snippet">Snippet A</a>
</div>
<div class="result">
<a rel="nofollow" class="result__a" href="https://example.com/b">Example B</a>
<a class="result__snippet">Snippet B</a>
</div>`;

describe("web 工具解析", () => {
  it("解析 Bing 结果", () => {
    const hits = parseBing(BING_HTML, 5);
    expect(hits).toHaveLength(2);
    expect(hits[0]?.title).toBe("DeepSeek Harness");
    expect(hits[0]?.url).toBe("https://www.deepseek.com/harness/");
    expect(hits[0]?.snippet).toContain("preview");
  });

  it("解析 DuckDuckGo 并还原跳转链接", () => {
    const hits = parseDuckDuckGo(DDG_HTML, 5);
    expect(hits).toHaveLength(2);
    expect(hits[0]?.url).toBe("https://example.com/a");
    expect(hits[1]?.url).toBe("https://example.com/b");
  });

  it("去标签、解实体", () => {
    expect(stripTags("<p>a &amp; b</p><script>x()</script>")).toBe("a & b");
    expect(decodeEntities("&#65;&#x42;")).toBe("AB");
  });

  it("不把非 http 链接当成结果", () => {
    const hits = parseDuckDuckGo('<a class="result__a" href="javascript:void(0)">x</a>', 3);
    expect(hits).toHaveLength(0);
  });
});
