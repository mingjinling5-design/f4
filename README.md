# 易校园电费看板

基于截图还原的易校园宿舍电费看板，接入 [FoskyTech/E-Campus-Electricity](https://github.com/FoskyTech/E-Campus-Electricity) 中公开的电费查询接口：

- 登录后自动读取学校信息与校区列表；
- 校区 → 楼栋 → 楼层 → 房间级联选择；
- 读取房间实时电费余额；
- 提供截图对应的余额、分析建议、对比、趋势图、日内用电、估算、记录、热力图等完整页面结构；
- 没有内置账号、示例用户或初始化电费数据，`data/` 目录只保留 `.gitkeep`；
- 会话只保存在当前 Node 进程内，服务重启后不会保留任何登录凭据。

## 一键启动

Windows 双击根目录的 `启动.bat`。脚本会检查 Node.js 版本、启动服务并打开浏览器。

要求：Node.js 18 或更高版本。项目不依赖 `npm install`，直接使用 Node.js 内置模块即可运行。

手动启动：

```powershell
node server.js
```

打开 <http://localhost:3100>。

## 手机号登录说明

`FoskyTech/E-Campus-Electricity` 仓库只公开了以下电费查询链路：

```text
shiroJID + ymId
  → getCoutomConfig
  → queryArea
  → queryBuilding
  → queryFloor
  → queryRoom
  → queryRoomSurplus
```

该仓库没有公开易校园手机号验证码发送/登录接口，因此项目把手机号登录做成了独立的 `PhoneAuthGateway` 适配层，不猜测或伪造官方登录协议。

如果你有合法可用的易校园登录网关或自己抓取并确认过的接口，将地址写入 `.env`：

```powershell
Copy-Item .env.example .env
```

然后配置：

```dotenv
ECAMPUS_AUTH_SEND_CODE_URL=https://你的登录网关/发送验证码
ECAMPUS_AUTH_LOGIN_URL=https://你的登录网关/手机号登录
```

两个地址都使用 `POST application/json`，请求字段为：

```json
{ "phone": "手机号", "code": "验证码" }
```

登录接口响应中需要包含 `shiroJID`、`ymId` 字段，或者在 `Set-Cookie` / `cookie` 中返回 `shiroJID`，例如：

```json
{
  "data": {
    "shiroJID": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "ymId": "123456"
  }
}
```

如果暂时没有登录网关，可在页面展开“已有易校园会话参数”，直接填入易校园请求中你自己获得的 `shiroJID` 和 `ymId`。项目不会把这两个值写入文件或日志。

`shiroJID`、`ymId` 与手机号验证码都属于敏感凭据，请只在自己的本地实例中使用，不要提交 `.env`、复制到公共日志或分享给他人。

## 测试

项目零依赖，测试用 Node 内置的 `node:test`，不需要 `npm install`：

```powershell
node --test "tests/*.test.js"
```

或 `npm test`。覆盖手机号归一化、登录网关适配、HTTP 路由与安全边界（未登录 401、路径穿越、非法 JSON、cookie 清理等），会真实启动 `server.js` 子进程并通过 HTTP 请求验证。



| 配置 | 默认值 | 作用 |
| --- | --- | --- |
| `PORT` | `3100` | 本地服务端口 |
| `ECAMPUS_API_BASE_URL` | `https://application.xiaofubao.com/app/electric` | 易校园电费接口地址 |
| `ECAMPUS_AUTH_SEND_CODE_URL` | 空 | 手机号验证码网关 |
| `ECAMPUS_AUTH_LOGIN_URL` | 空 | 手机号登录网关 |
| `SESSION_TTL_MS` | `43200000` | 内存会话有效期 |

## 清理数据

项目没有初始化数据。若后续你自行扩展了 `data/*.json`，可以删除这些文件后重新启动；不会影响源代码和 `.gitkeep`。

## 目录

```text
api/ecampus.js   易校园电费接口适配器
api/auth.js      手机号登录网关适配器
public/          看板页面、样式与交互
server.js        Node.js 内置 HTTP 服务与 API 路由
data/            空数据目录，不放初始化数据
启动.bat         Windows 一键启动
```
