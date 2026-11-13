import { webFetch } from "../src/web.js";
for (const url of ["https://www.hltv.org/player/3741/niko", "https://liquipedia.net/counterstrike/NiKo"]) {
  const r = await webFetch(url);
  console.log(url, "ok:", r.ok, "error:", r.error ?? "", "len:", r.text.length);
  console.log(r.text.slice(0, 240));
}
