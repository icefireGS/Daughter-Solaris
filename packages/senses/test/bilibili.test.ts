import { describe, expect, it } from "vitest";
import { clearBiliCache, describeVideo, fetchRanking, fetchVideo } from "@daughter/senses";

const RANKING = {
  code: 0,
  data: {
    list: [
      {
        bvid: "BV1xx411c7mD",
        title: "<em class=\"keyword\">测试</em>视频",
        desc: "  一段  简介  ",
        duration: 305,
        tname: "单机游戏",
        stat: { view: 123456 },
      },
      { bvid: "", title: "没有号的" },
    ],
  },
};

function stubFetch(body: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

describe("她的眼睛能看 B站", () => {
  it("热榜读得回来，标题里的高亮标签会去掉", async () => {
    clearBiliCache();
    const look = await fetchRanking({ fetchImpl: stubFetch(RANKING) });

    expect(look.ok).toBe(true);
    expect(look.videos).toHaveLength(1);
    expect(look.videos[0]?.title).toBe("测试视频");
    expect(look.videos[0]?.views).toBe(123456);
    expect(look.videos[0]?.url).toContain("BV1xx411c7mD");
  });

  it("一次说完一句实话，不带评价", async () => {
    clearBiliCache();
    const look = await fetchRanking({ fetchImpl: stubFetch(RANKING) });
    const line = describeVideo(look.videos[0]!);

    expect(line).toContain("测试视频");
    expect(line).toContain("5 分钟");
    expect(line).toContain("12.3 万");
    expect(line).not.toMatch(/好看|精彩|值得/);
  });

  it("接口挂了就什么都不给——不许编", async () => {
    clearBiliCache();
    const look = await fetchRanking({ fetchImpl: stubFetch({ code: -412 }, 412) });
    expect(look.ok).toBe(false);
    expect(look.videos).toEqual([]);
  });

  it("网络炸了也不抛", async () => {
    clearBiliCache();
    const boom = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const look = await fetchRanking({ fetchImpl: boom });
    expect(look.ok).toBe(false);
  });

  it("缓存：十分钟内不再打接口", async () => {
    clearBiliCache();
    let calls = 0;
    const counting = (async (...args: Parameters<typeof fetch>) => {
      calls += 1;
      return (stubFetch(RANKING) as unknown as typeof fetch)(...args);
    }) as unknown as typeof fetch;

    await fetchRanking({ fetchImpl: counting });
    await fetchRanking({ fetchImpl: counting });
    expect(calls).toBe(1);
  });

  it("BV 号不对就不去问", async () => {
    expect(await fetchVideo("not-a-bv")).toBeNull();
  });
});
