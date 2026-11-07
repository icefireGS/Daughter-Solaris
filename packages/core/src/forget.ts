/**
 * 她想不起某件事的时候，得知道自己想不起来。
 *
 * 这是"我没做过的事不说做过"的另一半：
 * 不记得的事，也不能说记得——更不能因为想不起来就当它没发生过。
 *
 * 判据很窄：**只有在被问到过去、而且确实搜不到的时候**才提醒。
 * 平时不提，免得她动不动就说"我不记得了"。
 */

/** 话里在问过去的事。 */
const ASKING_ABOUT_PAST = /(上次|上回|之前|以前|那天|那时|当时|记得|说过|你答应)/;

export interface ForgetHint {
  /** 要不要提醒她。 */
  remind: boolean;
  /** 提醒的话（只有 remind 为 true 时才有）。 */
  text?: string;
}

/**
 * @param userText 对方刚说的话
 * @param recalledCount 检索到的相关记忆条数
 */
export function forgetHint(userText: string, recalledCount: number): ForgetHint {
  if (recalledCount > 0) return { remind: false };
  if (!ASKING_ABOUT_PAST.test(userText)) return { remind: false };

  return {
    remind: true,
    text: "他问的是过去的事，可我这里什么都没搜到。我不知道就说不记得——别编。",
  };
}
