# RPC 接口

## 边界与版本

Gitea 与 Manager 交换业务操作、访问授权和运行信息。公共协议源文件位于 `codespace-proto-go/proto/codespace/v1`，生成的 Go 包位于 `codespace/v1`。服务名中的 `v1` 标识这份契约，增加字段沿用同一服务，需要改变既有调用含义时再区分服务版本。

Manager、Gateway、Agent 和两类缓存组件使用 `codespace/internal/rpc` 中的内部协议。Pod 身份、连接转发和缓存存储由平台解释，因此这些实现细节可以随运行平台独立更新。

### 实现验收点

- Gitea 提供 `codespace.v1.ManagerService`，Manager 使用公开模块生成的客户端调用它。
- 平台组件通过 `component.v1` 和 `agent.v1` 协作，Gitea 可以在不了解集群资源类型的情况下完成业务授权。

## ManagerService

Manager 主动连接 Gitea。注册时使用站点或个人注册令牌，之后使用独立的 Manager ID 和运行密钥。涉及具体实例的调用还要验证其归属，首次领取时由 Gitea 确定绑定关系。

| 方法 | 用途 |
| --- | --- |
| `RegisterManager` | 注册并返回 Manager 身份和运行密钥。 |
| `CheckManager`、`DeclareManager` | 前者检查身份；后者报告入口、环境标签和在线状态，并更新心跳。 |
| `FetchOperations`、`FinalizeOperation` | 领取操作、确认已接收的任务并续租，提交执行结果。 |
| `UpdateLog` | 按实例日志偏移提交当前版本的输出。 |
| `ReportRuntimeMetadata`、`ReportInstances` | 分别报告单个实例的运行信息和 Manager 管理的实例清单。 |
| `RequestRuntimeAccess` | 校验实例和 Git SSH 公钥，返回运行期 Token、实例 Secret 快照和 Git SSH 主机信任信息。 |
| `RequestIdleStop` | 根据观察到的空闲时长设置和交互版本申请自动停止。 |
| `ValidateOpenToken`、`ValidatePublicEndpoint` | 分别兑换一次性打开码和校验公开端口。 |
| `VerifySSHPublicKey`、`RevalidateGatewaySession` | 校验 SSH 公钥登录，以及复核已有浏览器或 SSH 会话。 |

`FetchOperations` 分别报告启动和清理容量，可接受的环境标签只限制新建任务。恢复中的 Manager 可以确认已持有的操作，完成资源核对并上线后再领取排队任务。Manager 保存操作后，用 `ObservedOperation` 回报实例 ID 和操作版本；只有匹配的确认才能续租，未确认的操作可在剩余租期内重发。禁用 Codespace 后，Gitea 可对已观察的启动任务返回对应的中止命令，沿用原操作版本，平台据命令类型执行清理。

运行信息有自己的更新序号。启动期间按当前启动操作校验，运行期间按建立该实例的启动版本校验。相同序号的入口和启动信息应一致，资源采样可按采样时间独立更新。Manager 上报完整端点 URL、`ssh` URI 和 `workspace_folder`；Gitea 校验地址并生成界面所需的命令和编辑器链接。

### 实现验收点

- 首次领取之后，只有绑定的 Manager 可以为该实例申请凭据、更新运行信息或提交结果。
- 启动容量耗尽时仍可领取清理任务；同一操作重复下发只使用原租约剩余时间。
- 停止排队时仍按原启动版本识别运行信息；同一更新序号可以接收更新的资源样本，但不能改写访问地址。
- 同一私有打开码只能兑换一次；公开端口改为私有后，新的公开授权检查会拒绝访问。

## ComponentService

Gateway 用 `GatewayControl` 报告活动连接和工作区会话，接收当前配置和路由。`AuthorizeGateway` 通过 Manager 请求 Gitea 作出访问决定；`IssueAgentAccess` 为当前运行目标签发短期票据。`LookupWorkspaceSession` 用于跨副本确认工作区会话能否续期。

Image Mirror 和 Build Cache 使用同一套 `CacheControl` 消息，但各有独立的身份、配置和写入许可。缓存组件上报使用量和清理结果；回收数据前申请维护许可，完成后按许可标识确认。这样一类缓存维护时，另一类仍可继续工作。

控制连接与运行许可的有效期分开处理。短暂断线时，已取得的许可在剩余期限内有效，重连后按当前身份取得完整配置。组件根据对应报告的确认更新期限，单独推送配置不会续期。这让短暂的 Leader 切换不必打断所有服务，同时限制了失联组件继续工作的时间。

### 实现验收点

- Gateway 收到的路由能定位站点、工作区、Pod 和访问目标，签票时再次核对目标身份。
- 单个组件的确认只更新自己的许可；许可到期后，该组件停止提供依赖该许可的服务。
- 控制流重连恢复完整配置；相同配置下，Gateway 可以在原许可内保留现有连接。

## AgentControlService 与访问服务

Agent 向 Manager 建立绑定 Pod 身份的双向认证连接。`PrepareVolume` 协调首次格式化和挂载确认；`Control` 双向传递执行进度、运行凭据、许可和访问票据验证密钥。`UploadLogs` 和 `ReportEvent` 分别提交执行输出与运行期事件。

`AgentAccessService.Access` 由 Runtime Pod 提供。Gateway 直连 Agent，先提交票据和请求类型，校验通过后再传输数据。Shell、命令、SFTP、HTTP 端点、回环 TCP 和反向 TCP 使用独立授权。反向 TCP 的监听与接收连接分别授权，监听成功时返回实际端口。TCP 两个方向分别结束发送，使客户端发完请求后仍能读完响应。

开发容器内的命令通过私有 Unix 套接字调用 `RuntimeEndpointService` 和 `RuntimeEventService`。前者查询、设置和删除端口，后者提交事件。Agent 负责与 Manager 通信，命令只需描述当前工作区的操作。

### 实现验收点

- Agent 收到零时长许可时停止对应操作；建立新连接前校验票据签名、有效期、站点、实例、Pod、目标版本和访问能力。
- 非交互命令可以从标准输入接收内容；TCP 单向结束后另一个方向仍可传输数据。
- 端口变更由当前 Agent 发布，事件经 Manager 进入相应实例的日志队列。

## 日志与运行期事件

Manager 汇总基础设施进度和 Agent 输出，通过 `UpdateLog` 按字节偏移追加。成功响应返回下一偏移；响应丢失时可以按原偏移重发相同内容。日志按实例累计，写入时核对当前操作版本。成功启动后仍可使用该版本上报运行期事件，直至操作版本改变。

事件类型和正文由 Agent 与 Manager 校验。Manager 按实例限制每秒接收量，所有调用方共享额度。多行消息计为一次事件，整条消息入队才返回成功。限流或队列已满时返回资源耗尽。用法与限制见[工作区事件](https://github.com/ExplodingDragon/gitea-codespace/blob/main/docs/events.md)，部署参数见 [Helm 配置](https://github.com/ExplodingDragon/gitea-codespace/blob/main/charts/gitea-codespace/README.md#configure-event-limits)。

日志用于诊断，入队成功不代表 Gitea 已持久保存。进程重启或环境停止时可能丢失尚未发送的内容。平台对已知凭据做脱敏，调用方仍应避免把应用自行管理的密钥写入事件。

### 实现验收点

- 同一批内容重试只追加一次，偏移不连续或同一偏移内容冲突时返回错误。
- 服务运行期间可接收事件，事件既不改变生命周期状态，也不延长空闲计时。
- 队列或传输故障不阻止操作结果提交和资源清理。

## 错误、重试与关闭

调用方按 RPC 状态区分无效参数、访问拒绝、状态冲突、容量不足和暂时不可用。连接暂时中断时，根据操作版本、运行信息序号或日志偏移重试可重复的请求。状态已经改变时先读取当前状态，避免把旧结果用于新实例。已建立的终端与 TCP 连接有自己的输入输出进度，重新建连需要重新授权。

### 实现验收点

- 旧操作的最终结果不会覆盖新操作，过期票据无法建立新连接。
- 授权被明确拒绝时终止对应访问；暂时失联时按剩余许可和会话复核规则处理。
- 客户端错误提供可判断的原因，诊断信息对已知凭据脱敏。
