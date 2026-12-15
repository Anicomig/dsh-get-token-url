# dsh-get-token-url

让**本机工具**直接取得当前 DSH Web 的**带 token 地址**，不必人工从终端复制。

插件页显示为 **Get Token URL**。它是 DshLauncher 托盘菜单「复制 localhost/token」与
「打开网页」的主要数据来源。

---

## 它是干什么的

`dsh web` 启动时会在终端打印一行：

```
dsh web: http://127.0.0.1:3080/?token=<一串随机码>
```

只有带这串码的地址才能直接进去——裸地址 `http://127.0.0.1:3080/` 会返回 **401**。
而这串码每次启动都换，且只存在于内存里，不会写进任何文件。

于是任何**进程外的工具**（比如 DshLauncher 的托盘）都面临同一个问题：现在这串码是
什么？在插件出现之前，只能靠人从终端复制，于是码会留在 shell 历史和聊天记录里。

本插件跑在 DSH **进程内部**，能现场生成一个新鲜的带码地址，通过本机回环接口交出去。
装好之后：

- 托盘右键 →「复制 localhost/token」拿到的一定是**当前有效**的地址
- 托盘右键 →「打开网页」自动带上有效 token，不会 401
- 换机器、清过 cookie、或者码过期，点一下就能重新登录

地址的来源是 DSH 的 `webserver/entry-url` 事件——宿主每次贡献一条带 token 的入口
URL，本插件按需向它要一条，并只接受**与调用方所达 origin 相同**的那条。

---

## 它需要什么版本的 DSH

**DSH 0.3.0 或更高**（`engines.dsh: ">=0.3.0-rc.1"`）。

0.3.0 给 WebServer 的每条路由加了准入策略，不声明就默认 `"required"`，会在插件
handler 之前返回 401。而这条桥接服务的正是**没有凭据**的本机调用方，于是它彻底
不可达。0.3.0 同时删掉了 `ctx.connection.authenticatedUrl()`，token 改由
`webserver/entry-url` 事件发布。

0.2.x 装不了这个版本——请升级 DSH。

---

## 安装

### 方式一：npm（推荐）

包已发布在 npm registry，**优先用这个**——它拿到的是经过发布的版本，装起来
不依赖 Git 仓库可达。

命令行：

```bash
dsh plugin --profile web add dsh-get-token-url
```

图形界面：**插件 → 添加插件**，输入：

```
dsh-get-token-url
```

> 直接写包名即可，**不要**带 `npm:` 前缀——`dsh plugin` 转发给 pnpm，包名是
> 默认写法。想明确指定 registry 时用
> `dsh plugin --profile web add dsh-get-token-url --registry=https://registry.npmjs.org/`。

### 方式二：GitHub

想装**未发布的开发版**，或 npm 不可达时：

```bash
dsh plugin --profile web add github:Anicomig/dsh-get-token-url
```

图形界面里则填：

```
github:Anicomig/dsh-get-token-url
```

> 这个插件是独立仓库，仓库根就是插件包本身，所以安装地址**不需要** `#path:` 之类的
> 后缀。之前它作为子目录放在 DshLauncher 仓库里时需要，但那样 pnpm 会在记录依赖时
> 丢掉路径后缀，导致下次解析依赖时装错目录（详见
> [`docs/upstream-diff.md`](docs/upstream-diff.md)）。

### 装完

**完整重启 DSH 进程**（不是重载配置）。重启后插件列表里应该出现一行
**Get Token URL**（带图标），就是它。

---

## 从源码本地安装与构建

想自己改、或者离线安装时：

```bash
# 1. 克隆
git clone https://github.com/Anicomig/dsh-get-token-url.git
cd dsh-get-token-url

# 2. 装依赖（插件本身零运行时依赖，这一步只为跑测试）
pnpm install

# 3. 跑测试（Windows 上 36 通过 / 2 项 POSIX 权限断言跳过）
pnpm test

# 4. 从本地目录装进 DSH
dsh plugin --profile web add "D:/path/to/dsh-get-token-url"
```

第 4 步也可以走 GUI：**插件 → 添加插件 → 选择本地目录**。

**装完同样要完整重启 DSH 进程。**

> 插件**没有 build 步骤**：它是纯 JavaScript，`lib/index.js` 直接就是运行入口。
> `pnpm install` 存在的意义只是装测试框架并跑 `node --test`。所以装本地目录时
> pnpm 不会触发任何构建脚本。

---

## 确认它在工作

```bash
# 1. 看插件在不在
dsh plugin --profile web list | grep dsh-get-token-url

# 2. 直接问它要地址（应返回 {"ok":true,"url":"..."}）
curl -s -H "X-DSH-Bridge-Secret: $(cat ~/.dsh/local-bridge.secret)" \
     http://127.0.0.1:3080/local-bridge/auth
```

两条都通过，说明桥接正常。托盘的「复制 localhost/token」此时一定可用。

---

## 别的程序怎么拿 token / cookie

协议只有三步，`clients/` 里有**五份现成实现**（sh / Python / Node / PowerShell / C#），
拷贝即用：

```bash
./clients/dsh-bridge.sh              # http://127.0.0.1:3080/?token=...
./clients/dsh-bridge.sh cookie       # dsh-auth-...
```

```powershell
.\clients\dsh-bridge.ps1
.\clients\dsh-bridge.ps1 -Mode cookie
```

完整说明、协议细节、以及「兑换 cookie 时不能跟随重定向」这个坑，见
[`clients/README.md`](clients/README.md)。

> **插件只发 URL，不发 cookie。** cookie 是 DSH 在你访问那个 URL 时才签发的
> （303 + `Set-Cookie`），所以要 cookie 就得多走一步。

---

## 不用它会怎样

**不影响 DshLauncher 的其它功能。** 没装插件时，托盘会退回去读 `dsh web` 捕获的
启动日志来猜 token——在正常重启的情况下也能用，但有两种情况会拿到过期值：

- 托盘自己启动的 dsh web（没有日志可读）
- 日志属于已经退出的旧实例

所以**建议装**，但装了才有完整能力。

---

## 已知限制

**密钥文件是全局唯一的。** 每个 DSH 实例启动都会覆盖
`$DSH_HOME/local-bridge.secret`，所以同时跑多个实例（例如 3080 + 3081）时，只有
**最后启动的那个**桥接可用；另一个会返回 403，托盘随之回退到读日志。

这不是缺陷，是「一个 home 一个密钥」的设计使然。单实例日常使用不会遇到。

---

## 出问题了

| 现象 | 怎么办 |
|---|---|
| 插件列表里没有它 | 没装成功。用上面的 `dsh plugin add` 装，别只复制目录 |
| 装了但列表里还是裸名 `dsh-get-token-url` | 重启 DSH 进程（不是重载） |
| 桥接返回 **401**（纯文本 `unauthorized`） | 装的是 0.2.0 或更早版本。宿主在插件 handler 之前就拦下来了。升级插件到 0.3.0+ |
| 「复制 localhost/token」是灰的/消失 | DSH 没起来，或插件没加载。先用上面「确认它在工作」的两条命令排查 |
| 托盘能开网页但 PWA 窗口空白 | cookie 过期了。托盘右键 →「打开网页」，走浏览器重新登录一次 |

更细的排障（403、404、401 各自含义）见 [`docs/troubleshooting.md`](docs/troubleshooting.md)。

---

## 更多

| 想了解 | 看这里 |
|---|---|
| **别的程序怎么拿 token / cookie** | [`clients/README.md`](clients/README.md)（含 sh / Python / Node / PowerShell / C# 五份现成实现） |
| 它内部怎么工作、为什么路由不在 `/api` 下 | [`docs/how-it-works.md`](docs/how-it-works.md) |
| 安全模型（三层防护、不防御什么） | [`docs/security.md`](docs/security.md) |
| 显示名/图标怎么配、`exports` 的坑 | [`docs/packaging.md`](docs/packaging.md) |
| 出错的详细对照表 | [`docs/troubleshooting.md`](docs/troubleshooting.md) |
| 与上游项目的差异 | [`docs/upstream-diff.md`](docs/upstream-diff.md) |
| 上游原始说明 | [`README.upstream.md`](README.upstream.md) |

---

## 许可

MIT。上游是 [jijiwu3526/dsh-local-bridge](https://github.com/jijiwu3526/dsh-local-bridge)
（MIT），本仓库是其内置副本并做了打包层改造。见 [`LICENSE`](LICENSE)。
