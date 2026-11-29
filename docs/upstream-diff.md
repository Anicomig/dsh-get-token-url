# 与上游的差异

本仓库是 [jijiwu3526/dsh-local-bridge](https://github.com/jijiwu3526/dsh-local-bridge)
的**独立副本**（MIT），包名改为 `dsh-get-token-url`，作为独立插件仓库发布。

上游原始说明保留在 [`../README.upstream.md`](../README.upstream.md)。

## 插件逻辑未改

`lib/index.js` 的**运行时行为**与上游一致。所有改动都在打包层与命名层。

## 改动清单

| 改动 | 原因 |
|---|---|
| **包名 `dsh-local-bridge` → `dsh-get-token-url`** | 拆成独立仓库后需要一个自己的、与上游不冲突的包名。插件在 DSH 里的模块名（`export const name`）与 `cordis.patch.yml` 的 `id`/`name` 同步改名 |
| **独立成仓库** | 见下文「为什么拆成独立仓库」 |
| `exports` 增加 `"./locale/*.json"`、`"./icon"`、`"./package.json"` | **关键修复。** 上游 `exports` 只声明了 `"."`，Node 封死其余子路径，DSH 读到 `ERR_PACKAGE_PATH_NOT_EXPORTED` 后静默回退成包名 + 无图标 |
| 新增 `icon.svg`（包根） | 上游没有图标，插件列表是空白方块 |
| 新增 `locale/en.json`、`locale/zh.json`、`locale/zh-CN.json` | 让列表显示 **Get Token URL** 与一句说明，而不是裸包名 |
| `files` 增加 `locale`、`icon.svg`、`docs` | 让上述文件进发布包 |
| `package.json` 的 `description` 改写为英文 | 与 locale 里的英文说明保持一致；上游是中文长句 |
| `repository` / `homepage` / `bugs` 指向本仓库 | 独立发布需要正确的来源信息 |
| `test/index.test.js` 两个 POSIX 断言加 Windows 跳过 | Windows 没有 group/world-readable 权限位，`mode & 0o777` 恒为 `0o666`，断言无意义。插件仍传 `mode: 0o600`，POSIX 主机上生效 |
| 版本 0.1.2 → 0.2.0 | 改名属于破坏性变更，从 0.1.x 升到 0.2.0 |
| 新增 `docs/` | 把技术细节从 README 拆出来，README 留给使用者 |

## 为什么拆成独立仓库

插件原先放在 DshLauncher 仓库的 `plugins/dsh-local-bridge/` 子目录，安装要写：

```
github:Anicomig/dsh-web-win-launcher-daemon#path:/plugins/dsh-local-bridge
```

**这个形式会静默坏掉。** 实测（pnpm 10.30.3）：

```
pnpm add "github:Anicomig/dsh-web-win-launcher-daemon#path:/plugins/dsh-local-bridge"

# package.json 里记录的是：
"dsh-local-bridge": "git+https://github.com/Anicomig/dsh-web-win-launcher-daemon.git"   ← #path: 丢了
```

pnpm 在写 `package.json` 时**丢掉了 `#path:` 后缀**，但 `pnpm-lock.yaml` 里是保留的
（`#<commit>&path:/plugins/dsh-local-bridge`）。于是：

- 首次安装正常
- 之后任何一次插件装/卸/更新触发依赖重解析，都会按 `package.json` 里那条**无路径**
  的记录重新解析 → 装成**整个仓库根目录**
- 仓库根没有 `package.json` → DSH 报「包不可用」：
  `dsh: cannot resolve profile bundle "dsh-local-bridge"`

实测复现路径：17:29 卸载另一个插件触发重解析，17:29 之后插件即失效。

拆成独立仓库后，仓库根**就是**插件包：

```
github:Anicomig/dsh-get-token-url
```

没有路径后缀可丢，pnpm 记录成 `git+https://github.com/Anicomig/dsh-get-token-url.git`，
指向仓库根，永远正确。

## 没有改的部分

- 路由路径 `/local-bridge/auth`
- 密钥文件名 `$DSH_HOME/local-bridge.secret`
- 三层防护（loopback、共享密钥、URL 不落盘）
- 密钥文件位置与生命周期
- `ctx.effect` 的用法与 disposer 契约
- 测试断言本身（除上述 2 条平台跳过）

> 路由与密钥文件名**故意不改**：DshLauncher 托盘的 `BridgeClient.cs` 把
> `/local-bridge/auth` 和 `local-bridge.secret` 写死了，改名会破坏已部署的托盘。
> 它们是托盘与插件之间的协议，不是包名。

## 同步上游时的注意事项

如果上游发了新版要合并回来，**逐项确认上面每一条是否仍然需要**：

1. `exports` 三行最容易在覆盖时丢失——丢了不会报错，只会让显示名退回包名
2. `locale/` 与 `icon.svg` 是否还在
3. 两个 Windows 跳过标记是否被覆盖掉（覆盖后 Windows 上测试会失败，但功能正常）
4. **`export const name` 与 `cordis.patch.yml` 的 `id`/`name` 必须同步改回
   `dsh-get-token-url`**——上游覆盖过来会是 `dsh-local-bridge`
5. 版本号要继续往上加，不要退回上游的号

合并后按 [packaging.md](packaging.md) 的「验证方法」调一次 `readPluginMeta` 确认。
