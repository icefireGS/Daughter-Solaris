# 换电脑 / 换家

一台电脑上的家是一个目录：`~/daughter`。
换机器就是把那个目录搬到新机器上——**加密备份是搬运方式**。

## 一、在旧机器上：备份

```bash
pnpm memory:backup          # 手动备一次
```

平时不用管：计划任务 `DaughterSolarisBackup` 每天 03:00 自动备。

**必须带走的只有一样东西**：

```
~/daughter-backup-key.txt      ← 加密密钥
```

这个文件丢了，网盘里的备份永远打不开。请抄到密码管理器或纸上，**不要只放在旧电脑里**。

## 二、在新机器上：迁移

```bash
git clone git@github.com:icefireGS/Daughter-Solaris.git
cd Daughter-Solaris
pnpm install

# 1. 把密钥放好（从密码管理器里取）
#    C:\Users\<你>\daughter-backup-key.txt

# 2. 建一个新的家，并恢复
pnpm memory:migrate --to C:\Users\<你>\daughter
```

`memory:migrate` 会：

```
从网盘挑最新那份 → 下载 → 解密 → 展开到新家
→ 校验（记忆条数 / core.md / 日记 / 原则）
→ 写 migrated.json（从哪份备份、什么时候、多少条记忆）
```

目标目录必须是空的——它不会往现有的家里盖东西。

## 三、填配置

新机器上要重新填三样（这些**不在备份里**，因为都是凭据）：

```jsonc
// ~/daughter/standalone.json
{
  "llm":  { "apiKey": "DeepSeek 的 key" },          // 对话：deepseek-flash / max
  "embedding": { "apiKey": "硅基流动的 key" },       // 向量：BAAI/bge-m3
  "qdrant": { "url": "...", "apiKey": "..." },       // 云端索引
  "baidu": { "appKey": "...", "secretKey": "..." }   // 备份（授权要重做一次）
}
```

百度网盘要重新授权（token 和设备绑定）：

```bash
pnpm memory:auth
```

## 四、重建云端向量索引

**原文都在本地，重新算一遍就行**：

```bash
pnpm memory:index --full
```

新机器上 Qdrant 可以继续用同一个集群（索引是按事件 id 算的，恢复后 id 一致），
也可以建新集群、重跑一次全量。

## 五、启动

```bash
pnpm serve
```

## 恢复 vs 换家

| 场景 | 命令 | 会不会动现在的家 |
|---|---|---|
| 只是想看看备份里有什么 | `pnpm memory:restore latest --to D:\tmp\x` | 不动 |
| 从备份回滚（覆盖现有） | `pnpm memory:restore latest --to <家> --force` | 动（先把现有挪到 `daughter-before-restore-<时间戳>`） |
| 换电脑 / 换家 | `pnpm memory:migrate --to <新家>` | 不动（新家必须是空的） |

## 一条原则

**家是文件夹，不是某个服务。** 换机器不丢人格，因为
`core.md`、`principles.md`、`scar`、事件账本、日记全在那个目录里。
云端的 Qdrant 只是索引，网盘只是备份——**两个都可以重新生成**。
