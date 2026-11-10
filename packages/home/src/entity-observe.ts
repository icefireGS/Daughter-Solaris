/**
 * 从一句话里看能确定什么关于"这个人"的事实。
 *
 * **关系不在这里判断。** "我是你爸"可能是玩笑，得她自己判断
 * （她写 `<关系>爸</关系>` 才算）。
 *
 * 这里只记一种东西：**他说自己叫什么**（声明，附原话）。
 *   "我是老王"    → 说过自己叫"老王"
 *   "叫我老王"    → 同上
 *   "我是你爸"    → 不算（那是关系描述，不是名字）
 */

export interface ObservedFacts {
  /** 他说过自己叫什么（声明）。 */
  saidNames?: string[];
}

/** 这些词出现就不是"自我介绍"，是关系描述或代词。 */
const NOT_A_NAME = /[你他她我的吗呢吧啊]|爸爸|妈妈|父亲|母亲|哥哥|姐姐|朋友|同事|学生|老师/;

function plausibleName(candidate: string): boolean {
  const clean = candidate.trim();
  if (clean.length < 1 || clean.length > 8) return false;
  return !NOT_A_NAME.test(clean);
}

export function observePersonFacts(text: string): ObservedFacts {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "") return {};

  const names: string[] = [];

  // "叫我老王" / "管我叫老王" / "喊我老王"
  const called = /(?:叫我|管我叫|喊我)([\u4e00-\u9fa5A-Za-z0-9]{1,8})/.exec(clean);
  if (called !== null && called[1] !== undefined && plausibleName(called[1])) {
    names.push(called[1]);
  }

  // "我是老王"（"我是你爸"这类会被 NOT_A_NAME 挡掉）
  const selfIntro = /我是([\u4e00-\u9fa5A-Za-z0-9]{1,8})/.exec(clean);
  if (selfIntro !== null && selfIntro[1] !== undefined && plausibleName(selfIntro[1])) {
    names.push(selfIntro[1]);
  }

  return names.length === 0 ? {} : { saidNames: [...new Set(names)] };
}
