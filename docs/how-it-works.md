# 内部工作方式

面向维护者。用户向说明见 [README](../README.md)。

## 数据流

```
调用方（托盘 / CLI）
   │
   ├─ 读 $DSH_HOME/local-bridge.secret         ← 每次 DSH 启动重新生成，0600
   │
   └─ GET http://127.0.0.1:<port>/local-bridge/auth
         X-DSH-Bridge-Secret: <secret>
      ↓
      {
        "ok": true,
        "url": "http://127.0.0.1:3080/?token=...",
        "origin": "http://127.0.0.1:3080",
        "secretPath": "C:\\Users\\<user>\\.dsh\\local-bridge.secret"
      }
```

密钥也可以放进 query string：`?secret=<secret>`（文档化的回退形式，插件两处都读）。

## 关键实现点

| 位置 | 做法 | 为什么 |
|---|---|---|
| 路由注册 | `ctx.effect(() => ctx.webServer.register({...}))` | `register()` 返回一个 disposer；丢掉它会让旧路由在卸载后残留，下次 `apply()` 撞上 `duplicate exact route`，插件静默死掉 |
| 路由准入策略 | `auth: "anonymous"` | DSH 0.3.0 给每条路由加了准入策略，**不声明就是 `"required"`**，会在 handler 之前返回 401，让这条桥接对它要服务的未认证调用方彻底不可达。声明 `"anonymous"` 只是不走凭据通道——宿主仍会先做来源检查（非回环 `Host`、跨站 `Origin`、`sec-fetch-site: cross-site` 一律 403） |
| 密钥路径 | 每次调用时解析，不用模块级常量 | 模块级常量会冻结首次 import 时的 `DSH_HOME`，之后换 home 就写到客户端找不到的地方 |
| 密钥写入 | 先 `unlinkSync` 再 `writeFileSync(..., {mode:0o600})` | `mode` 只在创建时生效；不先删就可能在极短窗口内保持旧的可读权限 |
| 清理 | `ctx.effect(() => () => unlinkSync(secretPath()))` | `ctx.effect` 接收的是「返回 disposer 的函数」；写成 `() => unlinkSync(...)` 会在启动时立刻执行并注册空清理 |
| token 铸造 | 重新 emit `webserver/entry-url`，从 entries 里挑出带 token 的那条 | DSH 0.3.0 删掉了 `ctx.connection.authenticatedUrl()`。启动 token 归 `@deepseek-ai/dsh-host-authentication-token` 所有，它通过给 `webserver/entry-url` 事件贡献一个条目来公布它 |

## 为什么路由不在 `/api` 下

DSH 在分发前会先鉴权**整个 `/api` 通道**：

```js
const rejection = connection.requestRejection(req);
if (rejection !== void 0) { res.writeHead(rejection); res.end(...); return; }
await bridge(req, res, fetchHandler, ...);
```

所以挂在 `/api/...` 的桥接，恰恰会被它要服务的那个**未认证调用方**挡住——鸡生蛋。

第一版就是这么写的，结果自己的路由返回 401。

现在经 `ctx.webServer.register` 挂在 `/local-bridge/auth`，脱离鉴权通道。保护该路由的
责任随之落到插件自己身上，见 [security.md](security.md)。

## 为什么必须声明 `auth: "anonymous"`

DSH 0.3.0 让 `dsh-host-webserver` 的每条路由都带一个准入策略：

```js
// dsh-host-webserver/src/index.ts
authPolicy(auth, request) {
    return typeof auth === 'function' ? auth(request) : auth ?? 'required'
}
```

**不声明就是 `"required"`**，宿主会先要一份会话凭据，拿不到就 401。桥接服务的正是
那种**没有凭据**的调用方，于是请求根本进不了 handler，插件自己的回环与密钥校验
一次都没跑过——外部看到的只是一个没有说明的 401。

声明 `"anonymous"` 之后：

- 宿主**仍然**在 handler 之前做来源检查（Connection 的 `webserver/authorize` 钩子
  对 `anonymous` 策略同样先跑 `isTrustedRequest`）：非回环 `Host`、与 Host 不同源的
  `Origin`、`sec-fetch-site: cross-site` 一律 403；
- 只是**不再要求凭据**，让这条路由能对它的目标调用方开口。

这是宿主自己也在用的写法：`@deepseek-ai/dsh-host-authentication-token` 把 `/connect`
注册成 `auth: "anonymous"`，`@deepseek-ai/dsh-client-remote-connection` 把
`/pairing/client.js` 注册成 `auth: "anonymous"`。

因为 `auth` 字段只在 DSH 0.2.3 之后才生效，插件的 `engines.dsh` 已收窄到
`>=0.3.0-rc.1`，不再允许 0.2.2 宿主装上它。

## token 的来源与生命周期

DSH 在 `@deepseek-ai/dsh-host-authentication-token` 里：

```js
function processLaunchToken(owner) {
    const existing = PROCESS_LAUNCH_TOKENS.get(owner);
    if (existing !== void 0) return existing;
    const created = encodeBase64Url(randomBytes(SECRET_BYTES));
    PROCESS_LAUNCH_TOKENS.set(owner, created);
    return created;
}
```

- 进程级常量，**不是一次性 nonce**：同一 token 可反复换取 cookie（实测连测两次都是 303）
- 只存在于内存，不落盘、不进环境变量
- 进程重启即失效
- `authenticatedUrl(baseUrl)` 只是把它拼到 query 上：

```js
authenticatedUrl(baseUrl) {
    const url = new URL(baseUrl);
    url.searchParams.set(TOKEN_QUERY, this.launchToken);
    return url.href;
}
```

0.3.0 之前，这个方法是 `ctx.connection.authenticatedUrl()`；0.3.0 把它移进了
`dsh-host-authentication-token`，公开出口变成 `webserver/entry-url` 事件：宿主在
该事件上贡献一条 `{ label, url, open }`，url 里带着 token。

于是插件改成**按需重新 emit 一次这个事件**，把贡献者给出的条目捡出来：

```js
const entries = []
ctx.emit(ctx.webServer, 'webserver/entry-url', base, entries)
const entry = entries.find(c => {
    const url = new URL(c.url)
    return url.origin === root.origin && url.pathname === root.pathname
        && url.searchParams.getAll('token').length === 1 && Boolean(url.searchParams.get('token'))
})
```

这与宿主自己的 `dsh-client-remote-connection` 插件取 token 的方式完全一致
（`dsh-client-remote-connection/src/index.ts`）。

这样就解释了为什么本插件不需要任何「校验 token 是否过期」的逻辑：它每次都是从
**活着的进程**里现取，而且只认**与调用方所达 origin 相同**、且**恰好带一个
token 参数**的那一条。

## 与托盘的关系

托盘的 `BridgeClient` 先试桥接，失败才回退到读捕获日志
（`ResolveTokenUrl`）。所以：

- 装了插件 → 永远拿到当前有效地址
- 没装插件 → 回退路径仍可用，但可能拿到过期值（详见 DshLauncher 主 README）
