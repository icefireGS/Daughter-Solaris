# 人格：起点与漂移

## 两样东西

```
character.md    她的起点：从剧本里学来的性格、经历、怕什么、想要什么（静态，不自动改）
personality.json 她走到了哪：OCEAN 五个数（动态，每周周记后微调）
```

**人设里两段都在：先 character.md（她是谁的故事），再「我现在的性格刻度」（她变成了谁）。**

## 漂移路径

```
每周一次（7 天标记落盘）：
  日记 + 账本 → 周记（memory/weekly/<日期>.md）
  → 同一次输出里给 OCEAN 微调（每维 ≤ ±0.03，范围 0.05~0.95）
  → personality.json 更新
  → 派生系数（sensitivity / expression / attachment）自动跟着变
  → 她收到一条事实："我写了这周的周记…据此微调了人格…"
```

## 边界

```
· 证据不足 → 不调整（允许空对象）
· character.md 永远不自动改写：那是她的来处
· 周记只动人格，不动记忆、关系、情绪
· 人设每 3 秒刷新一次缓存，变化下个回合生效
```

## 预览

```
cd packages/adapter
pnpm exec tsx scripts/persona-preview.mts   # 打印她此刻的完整人格段
```
