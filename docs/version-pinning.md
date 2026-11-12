# 版本锁定与 Windows 自动更新

**目标：她开机就能活，不被系统更新和她自己的 QQ 更新打断。**

## 一、她的客户端已经独立

```
D:\QQ        爸自己的 QQ（不动）
D:\QQ-her    她的 QQ（NapCat 只用这个）
```

`D:\NapCat\start-her.ps1` 已指向 `D:\QQ-her\QQ.exe`。

**这样：**
- 爸登录自己的号，不会把她的客户端顶掉
- QQ 更新只影响一份，另一份不受牵连

## 二、锁定版本（管理员一次）

```powershell
# 以管理员身份运行
powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\windows\lock-autoupdate.ps1
```

它做三件事：

```
1. Windows 更新改"通知模式"
   NoAutoUpdate=1, AUOptions=2
   NoAutoRebootWithLoggedOnUsers=1
   活动时间 8:00-23:00

2. D:\QQ-her\versions 拒绝当前用户写入
   → QQ 无法自我升级，版本钉死

3. 写 D:\NapCat\PINNED.txt
   记录当前 QQ / NapCat 版本
```

**之后系统更新只会通知，不会自己重启。**

## 三、NapCat 也要钉住

NapCat 的注入补丁和 QQ 版本是绑定的：

```
QQ 更新 → NapCat 注入失效 → 起不来
```

所以：

```
· NapCat 目录整体备份（D:\NapCat\shell-<版本>）
· 不做自动更新
· 升级前先确认新 NapCat 支持当前 QQ 版本
```

## 四、升级流程（确认要升级时）

```
1. 备份 D:\QQ-her 和 D:\NapCat\shell
2. 下载与目标 QQ 版本匹配的 NapCat
3. 安装/替换 shell
4. 跑一次登录（扫码一次）
5. 重新运行 lock-autoupdate.ps1 锁定
```

## 五、当前版本

```
QQ     9.9.37-54395（D:\QQ-her）
NapCat 二〇二六-一〇-三〇 版（与 9.9.37 不匹配，待更新）
```

**NapCat 需要升级到支持 9.9.37 的版本才能重新上线。**
