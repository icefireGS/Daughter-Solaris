/**
 * 她只有一张嘴。
 *
 * QQ 消息和 DSH 消息都往这里排，**一次只答一条**。
 * 不做并发：一个五岁的孩子不能同时跟两个人说话。
 */

export interface Job<T> {
  label: string;
  run: () => Promise<T>;
}

export interface QueueOptions {
  /** 队列超过这么长就开始丢后面的——她跟不上，就别假装跟得上。 */
  maxPending?: number;
  onDrop?: (reason: string) => void;
  /** 任务失败时的回调——以前是静默丢弃，出问题只能猜。 */
  onError?: (error: unknown) => void;
}

export class MouthQueue {
  #tail: Promise<unknown> = Promise.resolve();
  #pending = 0;
  readonly #maxPending: number;
  readonly #onError?: (error: unknown) => void;
  readonly #onDrop?: (reason: string) => void;

  constructor(options: QueueOptions = {}) {
    this.#maxPending = options.maxPending ?? 8;
    this.#onError = options.onError;
    this.#onDrop = options.onDrop;
  }

  get pending(): number {
    return this.#pending;
  }

  /** 排队跑。**永不 reject**——一个任务失败不该堵住整张嘴。 */
  enqueue<T>(job: Job<T>): Promise<T | undefined> {
    if (this.#pending >= this.#maxPending) {
      this.#onDrop?.("队列满了，这条没排上");
      return Promise.resolve(undefined);
    }

    this.#pending += 1;

    const next = this.#tail
      .then(() => job.run())
      .catch((error: unknown) => {
        this.#onError?.(error);
        return undefined;
      })
      .finally(() => {
        this.#pending -= 1;
      });

    this.#tail = next;
    return next;
  }

  /** 等她把手头的话说完。测试与退出时用。 */
  async drain(): Promise<void> {
    await this.#tail;
  }
}
