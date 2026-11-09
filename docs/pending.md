# 待办（2026-11-09 夜）

下次开工按这个顺序。

## 必须先修

1. **`packages/home/test/teaching.test.ts` 语法坏了**
   替换"说话的样子"那条测试时留下半截断言 + 字面换行。
   现在 `pnpm check` 红，568 通过、1 个文件解析失败。
   修法：重写那个 describe 块，断言
   - `style-learned.md` 的内容进人设
   - 原始 `style.md` 不再出现

2. **重启她**，让新的 `style-learned.md` 生效（现在跑的是旧进程）

## 设计好了、没动代码

3. **Ontology**（[ontology-design.md](ontology-design.md)）
   schema + 确定性派生 → 检索走图 → 受约束 LLM 抽取

4. **学习机制**（[learning.md](learning.md)）
   reflections（每晚归纳）→ skills（同类 ≥3 次成功才提炼）→ 按需读全文

## 形态还不对的

5. **记忆召回**：现在是"自动翻最近三天 + 她自己 `<回忆>`"。用户已叫停多轮检索，
   方向是 ontology + 分层，不是加轮次。

6. **观测**：`doing.current` 上限 80 字，超了整次观察写不进（已修截断），
   但根因是"一天大部分时间她看不到爸在做什么"——间隔太长。

## 其他

7. 百度网盘 `/apps/daughter-backup/daughter-20261108-1920.enc` 还留着（接口不让删，要手动）
8. 旧的加密备份里有明文 Qdrant key 文件（新的备份已干净）
9. 群聊白名单仍是空的
10. ACP 权限策略没映射到能力档
