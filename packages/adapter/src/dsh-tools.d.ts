/**
 * DSH 的工具定义器（宿主提供，运行时解析）。
 *
 * 这里只声明我们用到的那一小块形状，避免 adapter 依赖宿主的类型包。
 * 真正的实现由 `@deepseek-ai/dsh-tools` 在运行时给出。
 */
declare module "@deepseek-ai/dsh-tools" {
  export function defineTool(options: {
    name: string;
    description: string;
    parameters?: Record<string, unknown>;
    output?: {
      schema?: Record<string, unknown>;
      render?: (args: unknown, value: unknown) => unknown;
    };
    execute?: (args: Record<string, unknown>, exec: unknown) => unknown;
    timeoutMs?: number;
    isConcurrencySafe?: (args: Record<string, unknown>) => boolean;
  }): unknown;
}
