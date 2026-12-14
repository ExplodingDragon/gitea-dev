# RPC 接口

本文定义跨进程职责、安全边界和重试语义。Gitea 与 Manager 的公共接口以 `codespace-proto-go` 为准；Manager、Agent、Gateway、Cache 与 Runtime 命令之间的接口由 `codespace/internal/rpc` 维护。两类接口分别归属跨仓库业务边界和 Codespace 内部运行边界，因此可以独立演进。

## 服务边界

| 服务                     | 调用方向                | 协议归属             | 职责                                                   |
| ------------------------ | ----------------------- | -------------------- | ------------------------------------------------------ |
| `ManagerService`         | Manager → Gitea         | `codespace-proto-go` | Manager 身份、生命周期、运行材料、日志、状态和访问判定 |
| `ComponentService`       | Gateway/Cache → Manager | Codespace 内部       | 组件配置、访问授权、Agent 票据和 Cache 维护许可        |
| `AgentControlService`    | Agent ↔ Manager        | Codespace 内部       | Runtime 命令、结果、心跳和日志                         |
| `AgentAccessService`     | Gateway ↔ Agent        | Codespace 内部       | Shell、命令、SFTP、HTTP 和回环端口转发                 |
| `RuntimeEndpointService` | Dev Container → Agent   | Codespace 内部       | 通过本地 Unix socket 管理 HTTP Endpoint                |
| `RuntimeUSBIPService`    | Dev Container → Agent   | Codespace 内部       | 通过本地 Unix socket 执行受限 USB/IP 客户端操作        |
| `RuntimeEventService`    | Dev Container → Agent   | Codespace 内部       | 通过本地 Unix socket 上报实例事件，由 Manager 限流并写入日志 |

Gitea 接口只表达 Codespace 业务语义；Kubernetes、Pod 和缓存后端留在 Manager 与内部协议。平台使用同一个二进制交付各组件，但 Manager、Agent、Gateway、Cache 和 Runtime 命令运行在不同进程或 Pod 中，仍需要明确的进程间通信。生成代码和调用端统一使用 Connect v2，通过 HTTP 传输适配器承载 Connect/gRPC，复用双向流、取消、背压、消息限制和 mTLS，避免维护额外的自定义传输格式。身份从请求元数据传入认证上下文，业务方法直接接收和返回 Proto 消息。

服务包名中的 `v1` 表达 RPC 大版本。兼容的字段增量沿用当前服务，改变必需业务语义的发布使用新的服务大版本，使调用地址本身确定协议边界。Gitea 与 Codespace 同步采用已发布的公共协议模块。

### 实现验收点

- 每个请求都能从认证上下文和消息确定调用者与目标。
- 服务路径对应明确的 RPC 大版本，请求字段按该服务的业务语义校验。
- Gitea 协议不包含 Kubernetes 调度或容器网络配置。
- Gitea 与 Codespace 使用同一已发布协议版本。
- 公共协议模块只生成 `codespace/v1`，内部协议只能由 Codespace 导入。

## Gitea 控制面

`RegisterManager` 使用范围注册令牌换取 Manager ID 和独立运行密钥。该方法不携带 Manager 身份请求头，因为身份正是在这次交换中建立；令牌和名称在服务端校验。注册令牌可重复用于同一范围的多台 Manager，运行密钥只属于一次注册结果。这样管理面可以直接完成接入，而后续所有 RPC 仍具有稳定、可撤销的实例身份。

注册完成后，Manager 声明自身、领取和完成操作，上报日志、Runtime 信息与资源清单，并按需请求运行材料。所有实例请求使用数字 Codespace ID，Gitea 同时校验认证 Manager 的归属。领取、续期、日志和完成请求携带当前操作版本；running 状态的 Runtime 报告携带建立当前实例的 create/resume 版本。

Manager 的 Gitea HTTP 客户端默认使用 15 秒请求超时，Gitea 为单次 Manager RPC 设置 30 秒的服务端处理上限，及时释放异常请求占用的资源。心跳和周期元数据刷新间隔均为 30 秒，超过 120 秒没有声明时判定 Manager 离线；元数据与资源观测保留 240 秒有效窗口，使短暂漏报不立即丢失展示信息。这些时序各自按通信和数据用途确定，管理员配置的操作总时限单独控制业务执行预算。

Runtime Metadata 携带完整 Endpoint URL、`ssh://user@host:port` 连接 URI 和解析后的 `workspace_folder`。Manager 使用当前 Gateway 配置、CR UID 和 Agent 上报的容器路径生成连接信息，因为实际地址映射和工作目录属于运行平台。Gitea 校验 HTTP 与 SSH 地址属于该 Manager 声明的 Gateway，并在展示层根据 SSH URI 和工作目录生成 SSH 命令、VS Code 与 Zed 链接。编辑器链接属于页面展示，集中生成可以使编辑器格式变化独立于运行平台发布。

打开浏览器端点时，Gitea 只复核所选端点的 Gateway 归属；公开端点直接使用上报 URL，私有端点使用同源固定路径 `/.gitea-codespace/open` 并携带本次授权码。这使认证入口始终与实际目标同源，也使 SSH 配置变化与网页访问各自独立。Workspace 通过端点 ID 识别，显示名称由 Gitea 本地化，普通转发端口的 label 则保留用户定义。

同一次启动操作按阶段顺序前进，页面使用本地化名称展示。阶段与资源采样都在当前操作版本内比较，分别保留已到达的阶段和较新的采样；这样迟到报告不会覆盖当前进度，恢复后的新操作也可以从初始阶段重新开始。

Gateway 配置更新进入既有 Metadata 代数和通知流程，Manager 重启可以从 CR 恢复相同地址。启动阶段可以尚未取得路径，发布 ready 时同时提供有效的绝对容器路径。

`FetchOperations` 使用至少一次交付。`ObservedOperation` 表示 Manager 已经把该 Codespace ID 和操作版本持久化到 Kubernetes，并持有当前版本的本地执行许可，而不是仅在内存中收到消息。Gitea 对精确匹配当前版本的观察记录续租；未观察或低版本观察会在现有租约内重新返回当前 payload，返回的有效期是数据库租约的剩余时间。Manager Leader 重启后通过一次重新下发恢复本地许可；确定拒绝撤销许可，失败提交暂时不可达时仍会再次收到同一 payload。这个定义使请求和响应丢失可以安全重试，也确保尚未接受或已经拒绝的操作不会因轮询自动延长。

`FetchOperations` 根据剩余启动容量和可接受的环境标签领取启动任务：正的启动容量允许恢复，创建还需要匹配环境标签；停止和删除使用独立清理容量。运行材料中的 `clone_urls` 按 Gitea 的 Git 传输偏好排列可用地址，Agent 按顺序尝试，使优先级和失败回退使用同一份输入。

`FinalizeOperation` 使用 Codespace ID、操作版本和认证 Manager 定位业务操作，验证当前记录后由 Gitea 确定操作类型。创建资源前的确定性失败也使用同一接口，因为业务记录已经具有稳定 ID。过期、重复或已经被新操作替代的最终报告按幂等成功处理，但不能修改当前状态。失败后的资源清理由完整清单确认，使业务失败报告不依赖 Kubernetes 删除速度。

有效空闲停止设置以 `idle_timeout_seconds` 表达：零表示关闭，正数表示允许的空闲时长。`interaction_generation` 标识当前活动观察；空闲停止请求通过 pending、observation_changed 和 not_applicable 区分已排队、需要重新观察和当前不适用，Manager 据此决定后续处理。

没有任务的轮询返回正常空结果。高频成功轮询可以省略普通 HTTP 请求日志，错误仍保留诊断信息。

`RuntimeResourceUsage` 表达完整的 CPU、内存和磁盘观察，`observed_unix` 是参与计算的最早采样时间。Manager 组合完整快照并保持发布时间递增，使 Gitea 可以按同一时间判断整组统计是否仍有效。来源选择、换算和过期规则由[运行资源统计](runtime-platform.md#运行资源统计)定义，Gitea 只消费最终展示结果。

ManagerService 的请求和响应统一限制为 32 MiB，两端直接使用公共协议包中的常量。传输限制与 Kubernetes 单个持久化对象的大小限制分别生效：前者容纳资源清单等批量消息，后者控制资源保存成本。

### 实现验收点

- `RegisterManager` 只接受有效范围注册令牌并返回新的 Manager ID、运行密钥、规范名称和 Gitea Web 地址。
- 除 `RegisterManager` 外，ManagerService 方法都要求有效的 Manager ID 与运行密钥。
- 注册令牌重置不改变已经签发的运行身份。
- Manager 凭据只能操作对应的 Manager 记录。
- 正常声明返回 30 秒的心跳及周期元数据刷新间隔；离线判断依据最近声明时间，展示数据过期只影响可用信息。
- 领取、续期、日志、Runtime 报告和完成都校验当前绑定与版本。
- 未观察或低版本观察返回当前 operation 且不延长租约，精确观察当前版本才返回续租结果。
- 启动容量与环境标签共同决定可领取的启动任务，清理容量独立生效；克隆按照地址顺序尝试并保持固定提交检出。
- `FinalizeOperation` 按 Codespace ID、认证 Manager 和当前操作版本处理结果；资源创建前的失败也能进入终态。
- 空闲时长为零时关闭自动停止，活动观察变化后重新判断，已经排队的停止等待既有生命周期完成。
- 同一数字 ID 在不同 Gitea 站点中由各自 Site UID 隔离。
- 运行材料按请求时的用户和仓库权限生成。
- create/resume 完成不依赖展示缓存命中，后续 Runtime 报告必须匹配持久化的运行实例版本。
- ready Runtime Metadata 包含解析后工作目录与完整访问地址；地址改变后使用新代数上报，Manager 重启仍能从 Codespace 状态恢复。
- 上报的 HTTP/SSH 地址通过所属 Gateway 校验，主机沿用 Gateway 的域名配置规则；Gitea 使用同一 SSH URI 与目录生成命令和编辑器入口，端口和目录转义保持一致。
- 同一操作版本的阶段保持前进，资源采样按观察时间更新；新操作的阶段从其自身初始进度开始。
- 浏览器打开复核所选端点与当前 Gateway 的关系；私有端点进入同源固定认证路径，公开端点保留原 URL，SSH 地址变化不阻断网页打开。
- 资源上报使用现有完整消息；同一次快照的时间反映最早参与观察，缺少必要指标时沿用有效快照或等待后续采集。
- 两端接受相同大小范围的 RPC 消息，资源保存仍执行自己的对象大小校验。

## 组件与 Agent

Gateway 和 Cache 分别使用自己的组件证书连接 Manager。控制流持续复用通过认证的连接；组件证书或信任根更新、连接中的证书到期或 Manager 切换时，组件通过新的 HTTP/2 连接重新认证。Gateway 到 Agent 的业务连接独立于这条控制连接。

Gateway 在首次连接和重连时上报完整活动状态，Manager 返回配置与 Runtime 路由的完整快照。后续活动确认只携带请求序号和许可时长。Gateway 只接受与当前待确认报告匹配的正时长许可，从报告发出时计算到期时间。这样即使下行配置仍在更新，也能发现上行停报。Gateway 建立用户流前还要取得业务授权和短期 Agent 票据。

Cache 在重连后沿用写入者身份，按发送顺序递增请求序号。心跳与维护请求分别等待确认，只有 Manager 获取或续约写入租约成功后返回的匹配确认才能延长许可。Gateway 和 Cache 的独立配置推送都使用零时长，表示仅更新配置；Agent 的执行响应则用零时长明确撤销操作许可。

Manager 在发放 Registry 凭据前登记最晚到期时间。维护许可中的 `ReadyAt` 为已有凭据保留完整推送时间，控制流重连或 Leader 切换后仍使用原值。清理时序见[Cache](runtime-platform.md#cache)。

Agent 以当前 Codespace CR 和 Pod 身份建立控制流。生命周期命令绑定操作版本，日志使用独立的批量 RPC，避免大量输出阻塞控制命令。Agent 先把执行阶段和结果原子写入 PVC，再向 Manager 上报，重连时复用已经完成的结果。报告中的阶段和结果统一归属 `AgentReport` 的操作版本，Manager 保存结果时保留这一版本。Agent 执行许可从请求发送时间计算，收到零许可立即清除现有许可并取消执行，使撤销不会被先前较长的许可覆盖。诊断日志使用下述内存发送流程，与执行事实的持久化分别处理。

Manager 尚未取得当前操作的本地执行许可时返回 `Unavailable`，同时可以接收该操作的已完成事实；已完成、明确取消或恢复清理中的操作返回零许可。这样暂时无法授权与明确撤销具有不同语义。控制流重连重新建立会话和请求序号，同一操作的已有许可保留原到期时间；操作版本变化立即清除旧许可。续期响应必须匹配当前会话、请求序号和操作版本，因此旧连接或旧操作的响应不能延长当前执行时间。

Agent 资源报告只包含当次采集成功的指标，缺失项由 Manager 保留仍有效的既有观察。Manager 按来源和指标缓存这些临时数据，组合后才对 Gitea 上报完整统计，因此单项采集失败不会被误解为零使用量。

块卷挂载前使用 `PrepareVolume` 请求确认。Manager 根据 mTLS 身份读取当前 CR、Pod 和 PVC，并校验操作许可；首次请求持久记录格式化已开始后返回成功，挂载后确认请求把状态更新为就绪。这个独立请求发生在工作区可写之前，使卷初始化也能获得持久化保护，Agent 仍只访问 Manager 服务。

Gateway 使用按能力签发的短期票据访问 Shell、命令、SFTP、HTTP Endpoint 或回环端口。票据中的 `format_version` 标识签名内容格式，与 RPC 服务版本分别管理；签名覆盖期限、实例、Pod、目标版本和访问能力，Agent 按这些事实验证访问。Shell 与命令是两种独立能力，因为 SSH Shell 请求可以在没有 PTY 时通过标准输入接收脚本，而命令请求携带需要由登录 Shell 求值的明确内容。PTY 是这两种请求都可以附带的终端属性。Manager 按请求的能力签发票据，Agent 校验票据后执行相应操作。VS Code Remote-SSH 等客户端因此可以通过无 PTY Shell 执行初始化脚本。Dev Container 通过挂载的 Unix socket 管理 Endpoint，不需要访问 Manager 网络端口。

远程转发复用同一票据模型，监听和接受连接使用两种独立能力。`ReverseTCPListen` 的目标是容器 TCP 绑定或 USB/IP 来源二选一；Agent 创建监听后返回 `reverse_tcp_ready.port`。普通绑定使用主容器网络命名空间，USB/IP 使用 Agent 回环随机端口。后续监听流报告连接 ID，Gateway 为每个连接建立独立 Access 流。监听 ID 和连接 ID 仅在当前 Runtime 内存中有效；全部待接受和已建立连接共享现有上限，未在 30 秒内领取的待接受连接释放。

`Access` 的 `accepted` 表示 Shell、命令或 SFTP 的 Docker exec 已成功附着，或者 TCP 目标已实际连接。HTTP Endpoint 与 SSH 回环转发共用 TCP 消息语义：`stdin` 与 `stdout` 传输数据，`stdin_eof` 只结束向目标发送，`stdout_eof` 只表示目标停止发送，`exit_status` 表示执行结束。两个方向分别结束，因此 HTTP Transport 能及时发现上游空闲连接关闭，SSH 客户端也能在收到 EOF 后继续发送剩余输入。stderr 保持为容器进程的独立诊断通道，SFTP 适配器最多保留 4 KiB 诊断用于失败说明；TCP 拨号和传输错误直接通过 RPC 返回。

Agent 直接在授权目标容器的网络命名空间中创建 TCP socket，再通过 Access 流转发数据。SSH 本地转发选择主容器，HTTP Endpoint 使用当前访问目标中保存的容器 ID，因此 Compose 辅助服务也能使用同一实现。普通反向监听复用同一套命名空间查询。每次创建 socket 都读取 Docker 的当前运行 PID，并打开对应的网络命名空间句柄；进入命名空间完成创建后即释放句柄，数据传输由 socket 保持原网络归属。

正向拨号在锁定的系统线程上依次尝试字面量 `127.0.0.1` 和 `::1`，共用 15 秒期限。显式指定地址族是为了让 socket 创建始终发生在目标命名空间，避免域名解析和并行拨号创建的新 goroutine 使用 Agent 网络。正反向 TCP 共用流转发逻辑，单条 RPC 消息上限为 256 KiB，输出最多按 32 KiB 分块。请求取消、Runtime 停止或执行目标替换时，取消正在进行的拨号并关闭已建立连接；普通 Endpoint 列表更新保留其他有效数据流。

`RuntimeUSBIPService` 与 Endpoint 服务共用挂载到主 Dev Container 的 Agent Unix socket。创建和恢复时根据 Kata/VHCI 能力安装平台 CLI，插件据此显示功能。客户端提供 `sources`、`list [--source name]`、`attach <bus-id> [--source name]`、`status`、`detach <port>`。Agent 根据来源注册记录调用标准 `usbip --tcp-port <分配端口>`，容器内调用者只需选择来源。仅有一个来源时 attach 可以自动选择，多个来源时必须指定。list 对来源并行查询，最多四个命令同时执行，共用 30 秒总期限，单个来源失败保留其他结果。插件子进程期限为 35 秒；来源关闭会取消仍在执行的对应命令，已建立设备流的生命周期独立于短命令期限。

内部响应携带来源名、监听 ID、实际端口及命令输出。CLI 的 sources/list/status JSON 为 `version: 1`、`sources` 和 `devices`，来源项包含 `name` 和可选 `error`，注册仅表示 SSH 入口存在。设备通过 `(source, busId)` 区分，包含 `description` 及可取得的 `vendorId`、`productId`。status 保留标准 usbip 输出中的远端地址和端口来匹配来源，并提供数值 VHCI `port` 和 `state`；零是有效端口，来源或远端记录缺失时对应字符串为空，仍可按 VHCI 端口解绑。无法识别的单来源列表输出记录为来源错误，status 格式错误明确失败，避免把解析失败显示为空列表。

`stop_listening` 停止新连接并关闭尚未领取的连接，Agent 完成后发送 `exit_status=0`；Gateway 等待已经发起的 SSH channel 打开完成后确认取消。普通 TCP 已建立连接保留到各自数据流结束，USB/IP 来源则同时关闭设备连接，使内核感知设备移除。SSH 连接断开会取消其所有数据流；Runtime 停止或主容器更换会统一回收监听和连接。监听控制流意外失败结束所属 SSH 连接，以便客户端明确发现转发失效。本地 Unix socket 与回环来源入口属于当前工作区信任接口，跨组件授权来自 SSH、Manager 票据和 Agent mTLS。

内部 Proto 生成到 `codespace/internal/rpc`，从 Go 包边界上阻止其他仓库依赖运行实现。需要跨越 Gitea 与 Manager 的业务类型由公共协议定义，内部协议直接引用这些类型，避免维护重复消息。

### 实现验收点

- Gateway 和 Cache 控制流重连使用新的 mTLS 连接，Manager 核对组件角色与 UID。
- 只有当前请求的有效确认才能续期，独立配置推送及迟到或重复的确认保持原许可期限。
- Gateway 重连能恢复完整路由，配置存在且 Runtime 列表为空时清空路由，普通心跳保持现有配置。
- Agent 报告的阶段与结果使用同一操作版本；已经完成的操作返回零许可，Agent 收到零许可后清除旧期限并取消尚在执行的任务。
- 控制流暂时中断时按剩余许可重连；明确撤销授权后停止相应服务，取消请求会释放连接。
- Manager 许可暂不可用时接收当前版本的事实并返回 `Unavailable`；重连保留同一操作的原许可期限，操作版本变化清除旧许可，续期只接受匹配当前会话、请求序号和操作版本的响应。
- Agent 票据只适用于一个 Runtime、Pod、目标版本和访问能力。
- 无 PTY Shell 能持续读取标准输入直到 EOF；命令请求必须携带非空命令，二者不能共用同一能力票据。
- TCP 目标连接成功前不会发送 `accepted`，Shell、命令与 SFTP 在 exec 附着后发送确认。
- TCP 数据先于对应方向的 EOF 到达，单向 EOF 保留反向传输，stderr 不进入 HTTP、WebSocket 或 SFTP 数据。
- 请求取消能够取消尚未完成的 Dial，并释放已建立的 TCP 连接；Runtime 停止和执行目标替换执行相同清理。
- TCP 连接与传输错误通过 RPC 返回，Shell、命令和 SFTP 保留 exec 退出状态；正常 TCP 结束保留独立的半关闭语义。
- IPv4-only 和 IPv6-only 服务都在目标容器中连接；Agent 同端口的回环服务不会被选中，Compose Endpoint 连接其实际所属容器。
- 日志队列满或上传失败时，控制命令和执行结果继续按生命周期事实推进。
- 单项资源采集成功即可更新对应缓存；发往 Gitea 的统计仍是完整快照。
- Dev Container 可以通过本地 socket 增删和查询 Endpoint。
- 普通 TCP 与 USB/IP 共享监听管理和半关闭传输；监听与接受使用独立票据，普通监听取消保留已建立连接，USB/IP 来源取消关闭对应设备流。
- 多个转发在同一 SSH 连接共存，取消确认后不再打开该绑定的新 channel；来源重连使用新监听 ID，旧清理不影响新来源。
- 本地 USB/IP API 提供 sources/list/attach/status/detach，选择来源和 VHCI 端口；来源名重复明确失败，多个来源的同名设备通过来源加 bus ID 区分。
- 创建和恢复都按当前能力安装或清除平台 USB 命令，插件据此展示功能；短命令超时会结束该次执行，已建立的数据连接使用会话生命周期。
- JSON 查询区分无来源、来源查询失败和空设备列表；已导入设备保留 VHCI 端口零，来源断开后仍可查询和断开设备。
- 来源查询共用总期限，单个来源失败不隐藏其他设备；来源关闭会取消对应的短命令并清理设备流，其他来源保持在线。
- 公共业务类型在公共协议中只有一份定义。
- `PrepareVolume` 只接受当前身份和操作许可；格式化请求重复调用明确失败，挂载成功确认可重复提交。
- Cache 许可来自一次成功获取或续约租约的对应确认；发送、等待和服务运行均受许可到期控制。
- Cache 凭据的到期时间登记成功后才能发放；维护许可的 `ReadyAt` 在控制流重连和 Manager 重启后保持不变。

## 操作日志

Manager 是向 Gitea 提交日志的唯一主体。基础设施进度在 Manager 内产生，Agent 的阶段与命令输出通过 `UploadLogs` 提交；实例内脚本和 Provider 通过公共事件命令提交运行期诊断。这些来源进入实例当前操作的同一个内存队列，按 Manager 接收顺序发送；操作输出保留原始时间戳，公共事件由 Manager 生成时间戳。这让 Pod 创建之前就有进度，运行期间也能留下应用诊断，同时把偏移和网络重试集中在发送层。

Agent 在入队前完成凭据脱敏、UTF-8 整理和拆行，单行最多 32 KiB。Agent 输出与 Manager 诊断共用脱敏实现，同时识别已知凭据的原文、URL 编码、Base64 和 JSON 转义形式；多行凭据按整体及各行处理，因为日志既可能来自命令输出，也可能来自序列化的状态消息。队列达到 64 行或约 128 KiB 时发送；低流量通过 1 秒定时器形成批次，持续产生新日志不会重置等待时间。每批 RPC 携带操作版本和日志行，Manager 校验当前 Pod 身份、操作版本和批次大小后入队。回复表示已处理接收请求；实际到达 Gitea 的时间由独立发送流程决定。Agent 请求出错或回复丢失时放弃该批次，因为 Manager 可能已接收，后续批次继续提交。

Agent 每操作的队列预算为 1 MiB；Manager 每操作为 1 MiB、全部操作合计为 64 MiB。预算包含正在上传的数据和行记录开销。达到预算时丢弃新日志，在随后有空间时追加汇总的丢失行数。日志是诊断信息，接受进程重启、网络异常或内存满时的少量缺失，换取生命周期执行和资源使用的可预测性。队列、发送偏移和进度去重信息都由进程内存管理；执行报告继续按生命周期要求持久化。

每个操作只有一个 Manager 发送流程。初始化时使用 `UpdateLog` 的空 `Lines`、`Offset = 0` 查询远端末尾，然后发送不可变批次；成功后采用 Gitea 返回的 `NextOffset`。发送位置由日志接口确认，使 Manager 重启后的发送从已保存的末尾接续，操作领取只传递执行所需的输入与租约。

暂时错误由发送层按 1、2、4、5 秒的间隔重试，每次 RPC 最多 5 秒，同一批次保持内容、时间戳和偏移不变，使响应丢失后的重试能够复用 Gitea 的重放确认。偏移冲突或空缺时放弃冲突批次，重新查询末尾后继续。操作过期、实例消失或达到日志上限时结束发送；其他永久请求错误记录本地诊断并结束。网络等待在队列锁之外进行，各实例独立发送。

Agent 命令结束后提交剩余半行并通知执行结果，输出上传独立保留最多 5 秒。Manager 写入一次操作完成摘要；创建或恢复成功的运行实例保留发送器，以接收之后的事件，停止、删除和失败操作则保留最多 5 秒尾部发送时间。结果提交和资源清理不等待日志排空。站点停用、领导权结束、操作替换及实例删除都会结束对应发送流程。Manager 重启后，当前有效运行实例的事件可以从 Gitea 已保存的末尾恢复发送，不重复历史操作摘要。

公共事件使用 `RuntimeEventService.Emit` 进入 Agent 的现有 Unix Socket，再通过已有 mTLS 客户端调用 `AgentControlService.ReportEvent`。请求只携带类型和正文，Manager 根据当前 Agent 身份确定实例和操作版本。类型为 1 至 48 个 ASCII 字母、数字、点、下划线或连字符；正文为非空 UTF-8，最多 16384 字节，支持多行。Agent 在用户代码执行前准备凭据脱敏信息，Manager 为每个物理行添加 `[EVENT] [type]` 前缀；事件是用户代码的自述，不修改状态或活动计时。命令用法见 [公共事件指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/docs/events.md)。

Manager 通过 `--event-max-per-second` 接收正整数限额，默认每实例最近一秒最多接收五条，Helm 对应 `events.maxPerSecond`。同一实例的调用者和事件类型共用计数，多行消息只算一条；操作版本变化保留计数，实例清理释放计数，领导权变更后允许重新计数。事件按完整格式化后的内存大小一起接收或拒绝，超限直接返回 `ResourceExhausted`，不会排队等待额度。成功只确认接收入队，Gitea 最终保存由原有发送流程处理；事件不单独持久化，少量丢失符合诊断日志的用途。

### 实现验收点

- Pod 创建前产生接收进度，PVC、调度、容器等待、停止和删除进度能够与 Agent 输出进入同一操作日志。
- 日志批次保留原始时间戳并按接收顺序发送；Manager 响应丢失后重发相同批次只追加一次。
- 发送流程初始化时查询远端末尾，每次成功后采用返回的偏移继续提交。
- Agent 上传回复丢失后仍能提交后续日志，并在后续输出中汇总丢失情况。
- 阻塞上传时，正在发送的批次仍计入每操作和全局内存预算。
- 偏移冲突后重新取得远端末尾，重启后也从远端当前末尾接续。
- 低速持续输出触发定时上传；日志排空到期后执行结果仍能完成提交。
- 日志终止或站点关闭会释放队列与发送流程，其他实例继续正常发送。
- 创建、恢复成功后可以继续接收事件，Manager 重启后接续远端末尾且不重复历史摘要。
- 公共事件通过当前 Agent 身份归属实例，已知凭据在转发前脱敏，正文按 UTF-8 字节数校验。
- 并发事件共用实例速率额度，操作切换保留最近一秒计数，多行事件整体入队或整体拒绝。
- 停止、删除及失败收尾不等待事件送达；已有永久日志错误不会被后续事件反复重开。

## 错误、重试与关闭

接口使用标准 RPC 状态区分参数、认证、权限、对象、状态冲突和暂时不可用。写操作通过操作版本、资源 UID、Metadata 代数或稳定资源键实现幂等。

请求校验错误明确标记为参数错误，已知业务冲突映射到对应状态。数据库、缓存和其他未分类内部故障返回脱敏的 Internal，服务端记录诊断原因；取消和超时保留各自的状态。FailureDetail 只携带调用端实际使用的分类，代数和日志偏移的一致性由服务端校验以及成功响应共同保证。

跨组件连接通过应用层身份校验。控制流按请求等待确认，已确认的许可期限决定断连后还可服务多久。长时间运行的会话可以持续传输，单次建连和授权请求各有超时；关闭组件时停止接收新请求并释放已有连接。

### 实现验收点

- 同类失败在不同服务中使用一致的 RPC 状态。
- 客户端错误不暴露内部查询和目标地址，错误与诊断日志均不输出 Token、Secret 或私钥。
- 网络重试不会创建第二个操作、Runtime 或命令执行。
- 慢客户端和关闭中的连接不会无限占用资源。
