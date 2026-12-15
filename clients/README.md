# clients —— 现成的桥接客户端

这些是**进程外**的工具用来取「当前 DSH Web 地址」或「会话 cookie」的小程序。

它们都走同一个协议，跟 [插件 README](../README.md) 描述的一致。

---

## 协议（三行讲完）

```
1. 读 $DSH_HOME/local-bridge.secret            ← 每次 DSH 启动重新生成，0600
2. GET http://127.0.0.1:<port>/local-bridge/auth
       Header: X-DSH-Bridge-Secret: <secret>
   → {"ok":true,"url":"http://127.0.0.1:<port>/?token=...","origin":"...","secretPath":"..."}
3. （要 cookie 才做）GET <那个 url>
   → 303 + Set-Cookie: dsh-auth-...; HttpOnly; SameSite=Strict; Max-Age=2592000
```

**插件只发 URL，不发 cookie。** cookie 是 DSH 在你访问那个 URL 时才签发的。

---

## 挑一个

| 文件 | 语言 | 大小 | 依赖 | 适合 |
|---|---|---|---|---|
| `dsh-bridge.sh` | POSIX sh | ~1.1 KB | `curl` + `sed` | Linux / macOS / Git Bash |
| `dsh_bridge.py` | Python 3 | ~2.0 KB | 仅标准库 | 跨平台、要好读 |
| `dsh-bridge.mjs` | Node ≥ 18 | ~1.5 KB | 仅内置模块 | 已经在用 Node 的项目 |
| `dsh-bridge.ps1` | PowerShell 5.1 | ~1.9 KB | 仅 PS | Windows 脚本 |
| `dsh-bridge.cs` | C# 5 / .NET 4.0 | 源码 | 无 | 要编成独立 exe |

想要**最小的**（不落文件）：

```sh
curl -fsS -H "X-DSH-Bridge-Secret: $(cat ~/.dsh/local-bridge.secret)" \
     http://127.0.0.1:3080/local-bridge/auth |
  sed -n 's/.*"url":"\([^"]*\)".*/\1/p'
```

想要**独立的 exe**（约 5 KB，无依赖）：

```cmd
csc /nologo /optimize+ /out:dsh-bridge.exe dsh-bridge.cs
```

---

## 用法

每个实现都接受 `url`（默认）或 `cookie`：

```bash
./dsh-bridge.sh                 # http://127.0.0.1:3080/?token=...
./dsh-bridge.sh cookie          # dsh-auth-...（只有值，没有属性）
```

```powershell
.\dsh-bridge.ps1
.\dsh-bridge.ps1 -Mode cookie
```

```bash
python dsh_bridge.py url
node dsh-bridge.mjs cookie
```

环境变量（都有默认值）：

| 变量 | 默认 | 含义 |
|---|---|---|
| `DSH_HOME` | `~/.dsh` | DSH 主目录，密钥文件在这里 |
| `DSH_PORT` | `3080` | dsh web 监听的端口 |

---

## 拿到之后怎么用

**URL**：直接打开，或当作 `?token=` 传给别的工具。

**cookie**：后续调 `/api` 时带上：

```bash
curl -H "Cookie: $COOKIE" http://127.0.0.1:3080/api/...
```

cookie **不绑定 User-Agent**（实测：浏览器 UA / 自定义 UA / 无 UA 都能通过认证），
所以进程外工具不必伪装成浏览器。

> cookie 是一次**兑换**出来的会话凭据，有效期 30 天。只要不主动吊销，
> DSH 重启前一直可用。token URL 则在进程生命周期内稳定——**长期驻留的工具
> 直接用 URL 就行**，不用每次换 cookie。

---

## 三个坑

### 1. 兑换 cookie 时**不能跟随重定向**

token URL 的响应是 **303 + `Set-Cookie`**，然后重定向到应用根 `./`。
而重定向后的请求**不带刚签发的 cookie**，所以跟随后必然 **401**。

各语言的默认行为不一样：

| 语言 | 默认 | 怎么办 |
|---|---|---|
| `curl` | 不跟随（没有 `-L`） | 不用管 |
| PowerShell | 会跟随 | `Invoke-WebRequest -MaximumRedirection 0` |
| Python `urllib` | 会跟随 | 自定义 `HTTPRedirectHandler` 禁掉 |
| Node `fetch` | 会跟随 | `fetch(url, { redirect: "manual" })` |
| C# `HttpWebRequest` | 会跟随 | `AllowAutoRedirect = false` |

本目录的五个实现**都处理了这一点**。

### 2. 401 与 404 的区别 = 认证过没过

探测一个**不存在**的 API 路径：

- 带 cookie → **404**（认证过了，只是路由不存在）
- 不带 cookie → **401**（没认证）

判断「我的 cookie 还有效吗」时，用这个比找一个真实端点可靠。

### 3. 403 有两种，body 形态不同

| body | 谁拦的 |
|---|---|
| `{"ok":false,"error":"bad-secret"}` | 插件自己的**共享密钥**校验 |
| `{"ok":false,"error":"loopback-only"}` | 插件自己的**回环**校验 |
| `forbidden`（纯文本） | **宿主**的来源检查（非回环 `Host`、跨站 `Origin`、`sec-fetch-site: cross-site`） |

纯文本 `forbidden` 说明请求**没进插件**，是 DSH 在更外层拦的。

### 4. 密钥文件是全局唯一的

`$DSH_HOME/local-bridge.secret` 每个 DSH 实例启动都会覆盖，所以同时跑多个实例时
只有**最后启动的那个**桥接可用，另一个返回 403 `bad-secret`。

这不是缺陷，是「一个 home 一个密钥」的设计。解法：每个实例用不同的 `DSH_HOME`，
或者只跑单实例。
