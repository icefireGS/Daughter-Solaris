import { parseDuckDuckGo } from "../src/web.js";
const html = `<div class="result">
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=1">Example A</a>
<a class="result__snippet">Snippet A</a>
</div>
<div class="result">
<a rel="nofollow" class="result__a" href="https://example.com/b">Example B</a>
<a class="result__snippet">Snippet B</a>
</div>`;
console.log(JSON.stringify(parseDuckDuckGo(html, 5), null, 1));
