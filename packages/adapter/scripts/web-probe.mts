import { webFetch, webSearch } from "../src/web.js";

const search = await webSearch("DeepSeek Harness", 3);
console.log("search:", JSON.stringify(search).slice(0, 600));
const first = search.hits[0];
if (first !== undefined) {
  const page = await webFetch(first.url);
  console.log("fetch:", page.ok, page.title, page.text.slice(0, 140));
}
