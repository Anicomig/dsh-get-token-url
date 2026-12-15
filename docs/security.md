# 安全模型

这条路由会**交出凭据**，所以它自己负责保护自己——因为它在 DSH 的凭据通道之外
（见 [how-it-works.md](how-it-works.md)）。

## 宿主那层：来源检查仍然生效

插件把路由注册成 `auth: "anonymous"`，意思是「这条路由不走宿主的凭据通道」，
**不是**「这条路由不受任何检查」。

DSH 的 Connection 插件对**每一条**匹配到的路由（无论 `anonymous` 还是 `required`）
都会先跑一遍来源检查，位置在插件 handler 之前：

- `Host` 必须是回环字面量、或监听器绑定的 IP、或配置里的 `trustedHosts`；
- 带了 HTTP(S) `Origin` 时，它必须与 Host 同源；
- `sec-fetch-site: cross-site` 一律拒绝。

任一条不满足，宿主直接回 403，**插件的 handler 根本不会被调用**。所以本插件虽然
声明了 `anonymous`，仍然吃到了宿主的反 DNS-rebinding 与反跨站保护。

宿主的这套检查不建立身份（它只回答「这个请求是不是从本机同源来的」），身份由
插件自己那道共享密钥负责。

## 三层防护

| 防护 | 做法 | 效果 |
|---|---|---|
| **仅 loopback** | `Host` 头必须解析为 loopback 字面量：`localhost` / `127.0.0.1` / `[::1]` / `::1` | 隧道、反代或 DNS rebinding 进来的请求**在铸造 token 之前**就被 403 拒绝 |
| **每次启动的共享密钥** | 启动时 `randomBytes(32)` 生成，base64url 写入 `$DSH_HOME/local-bridge.secret`（0600），调用方必须回传（header 或 query） | 没跟 DSH 一起启动的本机进程猜不到；密钥每次重启轮换 |
| **URL 不落盘** | 带 token 的 URL 只出现在响应体里一次 | 不写文件、不进日志；旧密钥对应的 URL 在重启后自然失效 |

`Host` 头的判定实现：

```js
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isLoopback(req) {
    const raw = String(req.headers?.host ?? "");
    const bare = raw.startsWith("[")
        ? raw.slice(0, raw.indexOf("]") + 1)   // IPv6 带方括号
        : raw.split(":")[0];                    // 去掉端口
    return LOOPBACK.has(bare);
}
```

注意它取的是 **Host 头**而不是 socket 地址：从同一个 socket 也可能被请求伪造 Host，
所以用 Host 才能挡住经隧道进来的请求。`127.0.0.1.evil.com`、`10.0.0.5`、`0.0.0.0`、
空 Host 全部被拒（单元测试逐条覆盖）。

## token 只发给同一个 origin

铸造出来的 URL 是宿主为**调用方所达的那个 origin**（`Host` 头里的协议+主机+端口）
生成的。插件只接受贡献条目里 **origin 与 pathname 都与之一致**、且**恰好带一个
`token` 参数**的那一条：

- 别人 origin 的 token 不会被发出去；
- 没有 token 的条目（裸入口地址）会被当成错误（500），不会发出去；
- 带多个 `token` 参数的条目同样拒绝。

这样即使宿主将来贡献了别的种类的入口 URL，也不会被误当成带 token 的地址发出去。

## 不防御什么

**以同一用户身份运行、且能读取密钥文件的进程。**

这样的进程本来就能附着到 DSH 进程上、读它的内存，加多少层都挡不住。威胁模型是
「走失的本机工具与意外泄露」，不是「已在你账号下运行的恶意软件」。

同理，密钥文件是 0600 但**不是加密的**——它就是一个共享口令。如果本机多用户共享
同一个 `$DSH_HOME`，那么这些用户之间没有隔离。

## 与 cookie 的关系

本插件不签发 cookie，也不碰 cookie。它只把带 token 的 URL 交出去；调用方（浏览器、
托盘）拿这个 URL 访问 `http://127.0.0.1:<port>/?token=...` 时，由 DSH 服务端
兑换成 HttpOnly 的会话 cookie。

`HttpOnly` 意味着 token URL 进入浏览器后，页面脚本读不到 cookie，但 URL 本身会
出现在浏览器历史里。这是 DSH 自身的设计，本插件未改变它。

## 测试覆盖

`test/index.test.js` 里与安全相关的用例（Windows 上 35 通过 / 2 项 POSIX 权限断言
跳过）：

- 路由声明 `auth: "anonymous"`（否则宿主会在 handler 之前 401）
- 非 loopback Host 逐个拒绝：`example.com`、`10.0.0.5:3080`、`127.0.0.1.evil.com:3080`、`0.0.0.0:3080`、空值
- loopback Host 接受：`localhost:3080`、`127.0.0.1:3080`、`[::1]:3080`
- **在铸造任何 URL 之前**就拒绝
- 错误密钥 / 缺失密钥拒绝
- 每次启动密钥都变；旧启动的密钥立即失效
- 响应标记 `no-store`
- 密钥文件只包含密钥本身
- 只发**同 origin** 且**恰好带一个 token 参数**的入口 URL；别的 origin 或没有
  token 的条目一律 500

两个 POSIX 用例（`0600` 权限、把宽松文件收紧到 `0600`）在 Windows 上跳过：Windows
没有 group/world-readable 权限位，`mode & 0o777` 恒为 `0o666`，断言无意义。插件仍然
在创建时传 `mode: 0o600`，在 POSIX 主机上生效。
