# 运行平台

运行平台由 Manager、Runtime Agent、Gateway、Image Mirror 和 Build Cache 组成。Manager 管理一个逻辑 Kubernetes 集群，Gitea 继续负责用户、权限和业务状态。

## 控制面与资源

Manager 提供管理 API 和 Kubernetes 控制器。多个 Gitea 站点可以接入同一 Manager；每个 `GiteaSite` 对应一个 `codespace-<site-name>` 命名空间，站点的 Codespace CR、PVC、Runtime Pod、配额和网络策略位于其中。

管理 Service 默认只在集群内提供，管理员可以通过端口转发、反向代理或 Ingress 访问。页面使用当前来源访问 API，因此入口地址变化不会改变认证身份；管理 Token、服务端会话和 CSRF 负责保护写操作。浏览器经 HTTPS 访问时会话 Cookie 使用 `Secure`，经本机 HTTP 端口转发时仍能完成首次配置。

`EnvironmentTemplate` 定义隔离方式、计算和存储资源、Git SSH 密钥类型和 Dev Container 附加配置；Kata 与 Sysbox 模式还引用对应的 RuntimeClass。它的 Kubernetes `metadata.name` 同时作为 Gitea 环境标签，使用 1 至 63 个小写字母、数字和中划线。一个对象只保留这一份稳定标识，可以避免资源名、站点引用和调度标签分别修改后指向不同环境；Kubernetes 保证名称在创建后不变，管理员需要调整的说明和运行配置仍可继续编辑。模板是集群级资源，因此多个 Gitea 站点可以通过名称和 UID 共同引用同一个模板。

Kata 与 Sysbox RuntimeClass 使用 `codespace.gitea.dev/isolation=kata|sysbox` 标签声明运行语义，管理页面据此列出可选项，保存模板时再次核对标签和资源是否仍然存在。Native 模式使用集群默认 CRI，因此模板不保存 RuntimeClass；这样设备插件、CDI 和节点默认运行时保持在同一条 Kubernetes 原生分配路径，也避免再维护一份等价的 Native RuntimeClass。模板控制器持续检查 RuntimeClass 与 StorageClass；Native 模板还会确认至少一个节点能够同时提供模板声明的全部扩展资源。这个检查用于在发布前发现节点配置缺口，当前占用和最终放置仍由创建 Runtime Pod 时的 Kubernetes 调度器判断。依赖可用时自动写入 `Ready=True`，依赖变化时更新为明确的不可用状态。

管理页面同时发现 StorageClass、Node 可分配的扩展资源、IngressClass、TLS Secret 和 cert-manager Issuer，并始终用下拉框表达这些 Kubernetes 引用。设备资源显示声明该资源的节点数和单节点最大容量，这些值用于识别集群能力，不表示扣除现有工作负载后的实时余量。编辑对象引用的资源已经不存在时，页面保留原值并标记为不可用，管理员需要选择当前有效资源后才能保存；这个行为使配置失效可见，也避免静默改用另一个运行环境。资源数量和时长使用数值与单位分开的输入方式，Manager 保存并校验转换后的原生 quantity 和 duration。

站点配额用于限制一个 Gitea 站点能够占用的 Runtime 总量，管理员可以按集群的容量管理方式选择是否启用。启用时，Manager 维护站点命名空间中的 `ResourceQuota`，约束 Pod、PVC、CPU、内存、存储以及所选模板使用的 Device Plugin 扩展资源请求；关闭时不创建配额，让 Kubernetes 调度器和集群已有的容量策略决定是否接纳工作负载。管理页面从站点选择的模板推导设备配额项，管理员填写的是该站点允许同时占用的设备总量。编辑站点时，已有设备配额会继续保留，即使当前选择的模板已经不再提供该设备；页面会明确标记这类旧配额，只有管理员显式删除时才会移除。这样修改站点名称或模板不会意外改变已经生效的容量边界。环境模板始终声明 CPU 和内存请求，使调度器能够规划容量；资源上限可选，适合由平台统一限制或允许开发工作负载临时使用空闲资源的集群。Manager 在领取创建操作前用 ResourceQuota 的已用量检查单次设备需求，Kubernetes 准入仍是并发情况下的最终权威。

Image Mirror 和 Build Cache 使用文件系统存储时，管理员在创建 PVC 前选择 StorageClass，留空则使用集群默认类。创建后管理页面显示并锁定实际分配的 StorageClass。需要更换时，新建同类组件并更新站点引用；缓存可以按需重新生成，这样可以省去跨卷数据迁移。

`volumeSize` 表示为组件申请的卷容量，`maxSize` 控制清理时保留的缓存量。已有 PVC 只能扩容，因此管理接口拒绝缩小卷容量的请求；控制器保留运维人员在集群中单独扩大的容量。需要减少缓存占用时，调低 `maxSize`。

保存文件系统缓存组件时，已有同名 PVC 必须属于当前组件，所有权冲突直接返回错误；如果管理员直接修改 CR，使声明的 StorageClass 与已有 PVC 不一致，控制器报告配置漂移。Deployment、Service、Ingress、PVC 和 PDB 使用补丁提交期望规格，使 Kubernetes 内置控制器并行更新 Status 时仍能收敛；CR Status 的身份与并发更新规则见[数据模型](data-model.md#标识并发与清理)。

运行方式同时决定 PVC 的接入形式：Kata 使用原始块设备，由来宾内 Agent 挂载 Docker 数据；Sysbox 和 Native 使用 Kubernetes 文件系统挂载。卷模式属于运行实现的一部分，因此由 Manager 统一推导，模板只保存运行方式这个权威事实。创建时，Manager 把模板内容和当前平台镜像引用写入 Codespace CR，使后续恢复继续采用创建时选择的运行配置。平台镜像可以是显式标签或摘要：标签用于持续更新的开发环境，摘要用于内容固定的部署。管理 API 使用 Kubernetes UID 与 `resourceVersion` 处理对象身份和并发修改；S3 密钥等独立业务 Secret 使用只写接口，出站代理作为完整运行配置由声明资源读取和编辑。

管理页面提供英文、简体中文、日文和韩文，浏览器语言用于首次选择，管理员的手动选择保存在本地浏览器。四种语言使用同一组 JSON 词典，Vue 页面直接读取这些词典，Go 管理 API 也从同一目录读取词条并按 `Accept-Language` 返回本地化摘要。管理 API 同时返回稳定错误码和诊断详情：摘要面向管理员展示，诊断详情保留 Kubernetes 返回的具体原因。资源状态按 Condition 的 reason 显示本地化摘要，原始消息可在技术详情中查看；没有对应译文时直接显示原始消息。共用词典的原因是前后端面对的是同一位管理员，分别维护两套文字会产生词条遗漏和含义不一致。

`CodespaceComponent` 定义一个 Gateway、Image Mirror 或 Build Cache。组件是集群级资源，因为多个站点可以引用同一个平台入口或缓存；它生成的 Pod、Service、NetworkPolicy、身份 Secret 和缓存卷集中在管理命名空间。站点保存组件名称和 UID，Manager 在建立控制流和投影路由时再次核对角色与 UID，因此删除后创建的同名组件不会接管旧站点关系。

Gateway 提供 HTTP、WebSocket 和 SSH 入口，活动连接由接收它的副本持有，可以配置 1 到 64 个主动副本，默认运行两个。Service 把新连接分发到任意就绪副本，软反亲和性优先把副本分散到不同节点。多副本时，滚动更新允许增加一个副本且保持零不可用，PodDisruptionBudget 允许最多一个副本因计划内维护不可用；至少一个副本就绪时入口可用，少于期望副本数时管理状态显示降级。副本退出会结束其持有的连接，客户端通过可用副本重新连接。Image Mirror 和 Build Cache 各自持有单写租约并可能挂载 ReadWriteOnce 卷，因此启用时各运行一个副本，并用 Recreate 更新策略先停止旧进程再启动新进程；管理状态分别核对 Deployment 就绪与对应租约。三类组件采用不同副本策略，是为了让入口获得故障切换能力，同时保持每类缓存的写入边界简单明确。

### 实现验收点

- Manager 只连接一个 Kubernetes API。
- 管理页面可经端口转发、HTTP 代理或 HTTPS Ingress 登录和保存，入口地址变化不需要修改 Manager 配置。
- 不同站点的资源、凭据、配额和网络策略相互隔离。
- 环境模板的资源名与 Gitea 环境标签完全一致，创建后名称不可编辑，说明和运行配置仍可更新。
- 多个站点可以按同一名称和 UID 引用一个集群级环境模板。
- Manager、Gateway、Image Mirror、Build Cache 和 Runtime 使用同一份显式标签或摘要镜像引用。
- 模板更新只影响之后创建的 Codespace；已有 Codespace 的停止、恢复和 Pod 重建继续使用创建时的运行快照。
- 管理 API 对 S3 密钥等独立凭据提供只写接口；完整代理 URL 作为管理员可见的运行配置读取和编辑。
- 管理页面为 Kata 与 Sysbox 只列出带有效隔离标签的 RuntimeClass；Native 显示集群默认运行时；环境模板和尚未创建 PVC 的 Image Mirror 或 Build Cache 选择当前仍存在的 StorageClass，已有受管 PVC 显示实际使用的 StorageClass。
- 保存 Kata 或 Sysbox 模板时 RuntimeClass 标签需要与隔离方式一致；保存 Native 模板时 RuntimeClass 为空；环境模板和尚未创建 PVC 的缓存组件必须引用仍存在的 StorageClass，已有受管 PVC 即使集群默认类发生变化也继续保持原存储。
- 模板保存后由控制器根据当前依赖自动进入就绪状态；依赖失效和恢复会分别更新状态。
- 环境模板和尚未创建 PVC 的缓存组件的失效资源引用保持可见并阻止保存；已有受管 PVC 的 StorageClass 以实际卷为准，不因默认类消失阻止普通编辑。
- 资源请求、可选上限、可选站点配额、缓存容量和时长以明确单位编辑；站点配额包含所选 Native 模板需要的扩展资源请求。
- 关闭站点配额后不保留 Manager 管理的 `ResourceQuota`，关闭环境资源上限后 Runtime Pod 只带请求值。
- 站点普通编辑保留已有设备配额；只有显式删除设备配额或关闭站点配额时才移除对应的 `ResourceQuota` 项。
- 文件系统缓存组件校验 PVC 归属，控制器保留已有卷的存储类和已扩大的容量；调整缓存上限只改变清理策略。
- Kata 模板生成块模式 PVC，Sysbox 模板生成文件系统模式 PVC，模板中没有第二个卷模式配置来源。
- Native 模板生成文件系统模式 PVC 并使用默认 CRI；模板就绪状态会核对单一节点能够同时满足 Device Plugin 扩展资源，而实际放置仍由 Kubernetes 调度器决定。
- 管理页面语言切换同时作用于导航、表单、确认框、资源状态和组件语言，并在刷新后保持。
- 四种 JSON 词典具有相同键集合；前端请求携带当前语言，管理 API 的错误摘要来自同一组词典。
- 管理 API 错误包含稳定代码和诊断详情，页面不依赖英文错误文字判断会话状态；动态集群诊断仍可在技术详情中查看。
- 一个组件声明只选择 Gateway、Image Mirror 或 Build Cache 角色，控制器能从声明恢复对应工作负载。
- 管理页面按组件配置显示期望副本数，按工作负载状态显示就绪副本数。Gateway 在多副本时创建 PDB；Image Mirror 和 Build Cache 启用时各以单副本 Recreate 方式更新，停用时各自缩容到零并保留存储和密钥。
- 站点引用、组件证书和凭据均绑定组件 UID。

## 管理交互与站点接入

资源列表区分正在等待控制器处理的新配置、暂时无法确认的状态和已确认的故障，便于管理员判断应当等待还是修改配置。窄屏下表单改为单列，较宽的表格在列表内横向滚动，避免长地址挤压状态和操作列。

初次加载与保存使用独立的异步状态。保存时从当前草稿创建请求快照，成功后用服务端返回的完整资源更新列表；失败时保留编辑器、输入和未保存标记。这样版本冲突或短暂网络错误不会丢失输入，也不会因为成功写入后的额外列表请求失败而误报保存失败。

新建站点时，管理员填写显示名称、Gitea 连接地址和注册令牌。Manager 先校验配额及模板、Gateway、Image Mirror、Build Cache 的名称和 UID，再向 Gitea 注册；成功后生成站点资源名，把 Manager ID 写入 GiteaSite，把运行密钥写入受管 Secret。注册令牌只用于本次调用。站点和组件的 Kubernetes 名称由服务端生成，环境模板则使用管理员填写的不可改名 Tag，原因见[控制面与资源](#控制面与资源)。

Gitea 注册与 Kubernetes 写入分属两个系统。远程注册成功而本地保存失败时，Gitea 会保留尚未连接的 Manager，管理员可在 Gitea 删除该记录；本次管理请求返回保存错误，不自动重新注册，以免产生多个身份。

站点连接地址用于 Manager 控制面请求，可以填写集群可达的内部地址；Gitea 返回的规范 Web 地址经身份检查后写入 Status，供用户入口使用。站点 CA 留空时使用系统信任库，填写时追加 PEM 证书。编辑站点保留 Manager 身份和凭据引用，并先使用原凭据、新地址和新 CA 检查身份，成功后才更新资源，因此连接配置失效不会覆盖仍可用的旧配置。

Manager 按站点复用 Gitea 客户端和 HTTP Transport。构造时核对凭据 Secret 的 UID、所有权、删除状态和密钥内容；缓存身份包含站点 UID、连接地址、规范地址、Manager 身份、凭据引用和 CA。客户端缓存采用一分钟绝对有效期，并合并并发首次读取，降低 Secret 读取与 TLS 建连开销，同时使凭据和 CA 更新在有限时间内生效。注册与管理连通性检查使用独立连接，因为它们需要验证尚未保存的输入。

### 实现验收点

- 资源状态对应当前配置版本；等待处理和暂时无法确认分别显示，原始诊断可查。
- 窄屏下可查看完整地址并使用行操作；多行直连目标支持连续输入和粘贴，保存后按条目展示。
- 保存失败后保留表单输入与未保存状态；成功后直接使用写接口返回的资源更新列表。
- 注册前完成本地依赖校验，注册令牌只用于远程调用，运行密钥写入站点拥有的 Secret。
- 站点与组件资源名由服务端生成；模板 Tag 在创建时确定，普通编辑保留现有身份。
- 注册成功而本地保存失败时返回明确错误，Gitea 中的未连接 Manager 可由管理员删除。
- 站点内部连接地址与规范 Web 地址可不同；身份检查失败时旧地址、CA 和凭据引用保持不变。
- 同一有效缓存期内复用站点客户端；身份或连接配置改变时使用新客户端，到期后重新读取 Secret。

## Runtime 与持久数据

### 进程与隔离

Runtime Pod 使用平台镜像，Agent 作为 PID 1 启动专属 Docker、准备工作区、创建 Dev Container、执行生命周期命令并提供访问 RPC。Manager 与 Agent 使用同一镜像统一发布和审计，但分别运行于独立 Pod；用户镜像运行在 Runtime 内的 Docker 中。Agent 通过内部 RPC 取得操作与授权，Kubernetes 资源由 Manager 管理。

环境模板显式选择 Kata、Sysbox 或 Native 隔离方式。Kata 与 Sysbox 绑定已标记的 RuntimeClass，Native 使用集群默认 CRI。运行依赖失效时保留原选择并报告错误，因为自动切换会改变隔离语义和设备可见范围。

Kata 与 Native 在 dockerd 启动前准备 Runtime 私有 cgroup v2 层级：把根组进程移入 `init` 子组，再启用已委托的控制器，使内部容器能够建立有效的 domain 子组并继续受 Runtime 上限约束。Native 先将已有私有挂载设为可写；Sysbox 使用自身提供的进程分组。准备与 Docker 就绪共用有限启动时间，权限或层级错误进入操作失败清理。该流程同时适用于 systemd 与普通 Dev Container 镜像。

PID 1 监督 Agent 工作进程，工作进程同时监控专属 Docker 的存活状态。Docker 意外退出时撤销访问目标并结束工作进程，使空闲实例也能及时暴露引擎故障；主动关停则按正常退出处理。受控关停先关闭访问并停止 Docker，再释放 Journal 锁及来宾卷，使持久数据的写入先于卷卸载结束。Docker 自身使用 30 秒关闭容器，Agent 最多等待 Docker 35 秒，超时后终止其进程组；PID 1 给工作进程 50 秒关停时间，Pod 保留 60 秒终止宽限期，逐层留出收尾时间。

#### 实现验收点

- Runtime 使用专属 Docker，并通过内部 RPC 接收操作和发布运行事实；节点容器引擎与 Kubernetes API 的凭据留在各自管理边界。
- Kata、Sysbox 与 Native 分别通过对应 RuntimeClass 或默认 CRI 的真实启动验证，依赖失效时保留已选择的隔离方式。
- Kata 与 Native 在 dockerd 启动前完成 cgroup 嵌套准备，内部 systemd 能创建 domain 子组；Sysbox 使用运行时提供的分组。
- Docker 意外退出后撤销访问并结束工作进程；主动关闭可重复调用，保留退出结果。
- 受控关停在 Docker 停止后释放 Journal 锁和来宾卷；操作取消时结束容器清理请求并交由 Agent 停止专属 Docker。

### Web IDE 交付与启动

Web IDE 由环境模板中的镜像决定，空镜像表示关闭。管理页面提供官方镜像建议，也允许填写遵循同一协议的第三方镜像。Manager 校验 OCI 元数据、默认选项和管理员输入，创建和恢复使用该 Codespace 已确认的镜像引用与选项快照；保存语义见[平台数据](data-model.md#平台数据)，官方镜像与更新规则见 [Provider 概览](https://github.com/ExplodingDragon/gitea-codespace/blob/main/providers/README.md)。

Provider 镜像交付程序文件，Kubernetes 通过 `image` volume 将镜像中的 `/provider` 只读挂载到 Runtime，Agent 再把同一程序目录只读映射到主 Dev Container。官方镜像以 `scratch` 为基础并按支持的架构打包程序，编辑器实际使用 Dev Container 的运行环境。这样程序文件可以复用节点镜像存储，交付方式与用户镜像构建缓存分离。Bundle 格式、运行库与远程用户读取和执行权限由 [Provider 开发指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/providers/DEVELOPMENT.md)定义。

程序文件随 Pod 挂载，Pod 替换时按保存的镜像引用重新取得；设置、扩展、插件和会话保存在 Codespace PVC。标签引用可取得新发布的内容，显式摘要保持内容固定；运行中的 Pod 保留已挂载的镜像。

Agent 校验程序清单后，把模板 `options` 与标准 Dev Container 的 `customizations.<provider>` 交给适配器，由它负责合并配置、初始化和管理编辑器进程。镜像拉取或挂载失败会阻止 Runtime 主容器启动；此后的清单校验、`prepare` 或启动提交失败只影响 Web IDE，并记录操作日志。清单和 `prepare` 成功且 Docker 接受后台 `serve` 执行后发布 Workspace Endpoint。编辑器尚未监听或正在重启时，当前请求返回暂时不可用，随后可以自然恢复。

官方 Provider 在首次创建时应用用户设置和扩展、插件的初始配置。恢复时保留用户修改，同时按提供方约定刷新运行配置和随镜像交付的资源，使持久化配置与当前程序保持匹配。具体行为见 [VS Code 指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/providers/vscode/README.md)和 [DSH 指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/providers/dsh/README.md)。

#### 实现验收点

- 模板解析展示提供方、版本、平台与镜像引用，默认选项和保存的选项均通过镜像 Schema 校验；已有 Codespace 沿用自己的镜像引用和配置。
- 启用 Web IDE 时，Kubernetes 在主容器启动前挂载程序镜像；主 Dev Container 的远程用户可以读取和执行只读程序，Pod 替换保留 PVC 中的用户数据。
- 清单校验或适配器启动失败只影响本次 Web IDE，SSH 等基础访问按自身启动结果提供服务。
- `prepare` 成功且 Docker 接受后台 `serve` 后发布 Endpoint；请求在编辑器开始监听后成功，Codespace 状态保持独立。
- 恢复保留用户修改；VS Code 刷新扩展市场配置、补充缺失的默认设置并落实遥测设置，随镜像交付的扩展和语言包在内容变化时更新。
- 编辑器退出后由 Provider 重启，终止信号结束其进程循环。
- 浏览器访问通过 Gateway 完成身份与来源校验；程序布局、输入与启动行为符合 Provider 开发指南。

### Native 设备与 CDI

Native 用于需要 Kubernetes Device Plugin 资源的开发环境。模板按扩展资源名和正整数数量声明设备，Manager 将相同数量写入 Runtime Pod 的 requests 与 limits，由 kubelet 分配设备。模板还可以标记某项资源满足标准 Dev Container 的 `hostRequirements.gpu`。运维人员需要验证节点默认 CRI 能在非特权 Runtime Pod 中启动 rootful dockerd 和子容器，因为 Native 的运行能力直接来自节点配置。

模板分别声明资源申请与设备传递方式。使用节点 CDI 定义时，可以通过 Runtime 分配环境变量中的设备 ID 或完整 CDI 名称选择，也可以通过 Runtime 已获得的设备节点匹配。节点匹配要求每个用于识别的节点只对应一个 CDI 设备；匹配有歧义时明确失败，由管理员改用分配环境变量或手动映射。共享设备插件可能把多个资源份额分配到同一物理设备，因此申请数量与 CDI 设备数量分别表达资源份额和物理设备，不要求相等。

手动映射可以独立于节点 CDI 使用：设备来源是 Runtime 中已有的设备节点或设备目录；挂载来源可选择 Runtime 路径，或管理员显式授权的节点路径。节点路径先挂载到 Runtime 的独立目录，再传给主 Dev Container，使驱动文件等补充内容不会覆盖 Runtime 自身的系统目录。节点路径授权属于管理员对模板的信任范围，与 kubelet 的设备分配分别管理。字段和预填建议见 [Helm 指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/charts/gitea-codespace/README.md#choose-a-workspace-runtime)。

Agent 在创建和恢复时整理当前设备分配，将选中的 CDI 配置及手动映射合并为内部 Docker 使用的一个稳定 CDI 入口。来自节点 CDI 的设备和绑定挂载按 Runtime 中实际可见的路径转换；所需 hook 及其运行依赖也必须在 Runtime 中可用。稳定入口让已有 Dev Container 在恢复后使用新分配，设备准备错误通过当前操作上报；停止和删除使用已有运行状态清理资源。

CDI 环境修改作用于容器初始进程。Agent 另将已选 CDI 规格和模板声明的设备环境加入远程环境，使标准生命周期、模板脚本、SSH 与 Web IDE 的 Docker Exec 取得相同分配。恢复时先重新探测基础环境，再应用当前设备环境，清除旧分配不再提供的变量。平台设备只注入主 Dev Container，Compose 辅助服务按仓库配置运行。

CDI 和模板中的数字附加组同时作用于容器初始进程与远程用户的命令，恢复时刷新平台管理的组成员关系，使普通用户仍能访问重新分配的设备。管理员按实际设备权限填写 GID，并使用容器内已有的用户名或 UID 作为 `remoteUser`；显式的 `user:group` 会使 Docker exec 忽略附加组，因此需要附加组时返回配置错误。

标记为 GPU 的设备资源成为平台设备申请来源：`runArgs`、Compose `gpus` 和设备预留中语义为“全部 GPU”的写法统一指向已分配设备；另选数量或 ID 的请求明确失败。设备配置保护平台通信路径与环境变量，使设备访问和平台凭据各自保持明确范围。

Native Runtime Pod 以 root 运行，使用 dockerd 所需的固定 capability、`seccomp=Unconfined` 和 `AppArmor=Unconfined`，再追加模板能力。管理页面展示固定能力并锁定为必需项，模板仅保存附加项。主 Dev Container 的 Docker 基础 capability、仓库 `capAdd` 和模板附加项按声明顺序合并去重，具体运行支持由节点内核及容器运行时决定。

#### 实现验收点

- 模板就绪检查确认至少一个节点同时满足全部扩展资源；Runtime Pod 的设备 requests 与 limits 一致，实际分配由 Kubernetes 调度器和 kubelet 完成。
- Native Runtime Pod 使用固定与附加能力并保持非 privileged；设备配额同时参与站点 ResourceQuota 和 Manager 创建容量检查。
- CDI 环境变量选择与设备节点选择均对应 Runtime 当前分配，节点匹配有歧义时明确失败；手动映射可在节点未提供 CDI 定义时使用。
- 设备、挂载、环境和附加组合并到稳定 CDI 入口；恢复后物理分配可以变化，已有 Dev Container 使用当前分配。
- Runtime 来源使用已有路径，节点来源仅挂载管理员明确授权的路径；节点挂载保留 Runtime 系统目录，平台通信路径与凭据保持有效。
- 当前设备环境同时进入容器初始进程和平台 Docker Exec，恢复后已撤销的分配变量消失。
- 普通用户在主进程、SSH、Web IDE 与生命周期命令中取得设备附加组，恢复后平台管理的组成员关系与当前分配一致。
- Dockerfile 与 Compose 主服务获得相同平台设备配置，辅助服务保留仓库声明。
- GPU 标记满足标准要求并统一“全部 GPU”写法；其他数量或 ID 选择明确失败，未标记时沿用标准 Docker 能力检查。

### Kata USB 设备

Agent 在 Kata Runtime 中发现活动的 `vhci_hcd` 控制器时启用 USB/IP，并使用平台镜像中的标准客户端。用户通过已有 SSH 身份建立 `-R usbip.<来源名>:3240:<服务端>:<端口>`，SSH 客户端访问实际服务端。Agent 将每个逻辑来源绑定到独立回环随机端口，使 USB/IP 与 Dev Container 的普通端口分离。来源命名、CLI 和转发协议见 [组件与 Agent](rpc-spec.md#组件与-agent)，用户操作见 [USB 连接指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/docs/usbip.md)。

创建和恢复按当前能力准备平台 USB CLI。VS Code 与 DSH 的集成按能力显示各自的 USB 管理入口，通过 CLI JSON 查询和修改设备。能力查询失败只影响 USB 界面；转发断开后仍可查询和解绑已导入设备。操作错误保留已有列表，超时后查询实际状态，由用户决定是否重试，避免重复执行结果未知的设备操作。

Agent 显式挂载来宾 devtmpfs，再将其非递归映射到主 Dev Container 的标准 `/dev`，让设备节点随内核热插拔直接出现。外层 Pod 的 `/dev` 通常是独立 tmpfs，不能替代来宾设备树。主容器分别保留 `/dev/pts`、`/dev/shm` 和 `/dev/mqueue`，共享 IPC 与共享内存设置继续采用 Docker 语义。最终创建请求追加原始 USB、USB 串口、CDC ACM、I²C、SPI、USB miscellaneous（含 USBTMC）的字符设备规则，以及处理 eudev netlink 事件所需的 `NET_ADMIN`。HIDRAW 和 GPIO 的主设备号由来宾内核动态分配，因此创建容器时从已注册的字符设备中发现并追加规则；驱动需在创建前加载，已有容器保留创建时的规则。块设备访问与文件系统挂载采用开发配置显式声明的权限，具体准备步骤见 [Helm USB/IP 指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/charts/gitea-codespace/README.md#enable-kata-usbip)。`/dev` 或 `/dev/pts` 存在冲突挂载时明确失败，因为两个来源无法同时定义设备树。

`/dev/mqueue` 在容器 PID 1 启动后、生命周期脚本之前完成挂载。设备准备失败时停止本次已恢复的容器；设备树挂载随 Agent 进程存在，单次操作取消后仍可供后续操作使用。Dev Container 自己启动 udev/eudev 并维护规则、组和非 root 权限，来宾内核提供设备类驱动，平台负责标准设备路径和事件可达性。

同一 Codespace 的进程共享附加设备。每个来源有独立监听身份，取消来源只关闭其待接受连接和设备流；SSH 会话结束回收该会话的全部转发，Runtime 停止或主容器更换回收全部连接。重新连接后按当前来源和 bus ID 再次附加，逐设备解绑使用 VHCI 端口。

Kata 虚拟机是宿主机与工作区之间的隔离边界；Agent、主 Dev Container 和嵌套 Docker 共享来宾设备视图。所选 handler 的 `privileged_without_host_devices=true` 将来宾能力与 Kubernetes 节点设备分开。默认设备规则只限定默认访问，仓库显式扩大的权限按来宾内同一信任范围处理。SSH、Manager 票据和 Agent mTLS 承担跨组件授权，本地 Agent socket 属于工作区信任接口。设备服务端和来宾驱动仍需独立的安全审查，因为 SSH 认证不能消除恶意设备或驱动漏洞。

#### 实现验收点

- 活动 VHCI 自动启用 USB/IP；创建、恢复和插件初始化均按当前能力准备命令与界面，USB 查询失败时端口管理仍可用。
- USB 命令和插件共用真实状态；隧道断开后仍可查询和解绑，操作超时后的刷新只查询状态。
- 主 Dev Container 使用来宾 devtmpfs，附加、移除事件可被 udev/eudev 处理，非 root 设备权限符合开发镜像规则。
- 创建容器时追加受支持的固定字符设备规则及已注册的 HIDRAW、GPIO 主设备号；设备访问同时满足内核驱动和开发配置声明的权限。
- Dockerfile 与 Compose 主服务得到相同挂载和设备规则；PTY、共享内存、消息队列和仓库其他运行设置正常，辅助服务保留原配置。
- 操作取消保留 Agent 设备挂载，恢复准备失败停止刚启动的容器，Agent 退出释放挂载。
- 多来源、同名 bus ID、取消与重连都有明确归属；关闭一个来源保留其他来源，主容器更换回收全部监听。
- 实际 Kata handler 采用来宾隔离并启用 `privileged_without_host_devices=true`，工作区得到来宾设备而非隐式注入的节点设备。

### 授权环境与平台命令

启用 Gitea CLI 时，Agent 把平台镜像中与 Runtime 架构一致、已校验的程序只读挂载到主 Dev Container，在创建和恢复的运行时准备阶段安装命令入口和 Bash、Zsh、Fish 补全。入口读取当前授权文件后执行 CLI。站点地址和更新提示设置在容器创建时注入，Token 与用户 Secret 由本次授权文件和命令环境提供，使授权变化、CLI 更新与项目镜像构建缓存分离。

Agent 在首次创建和每次恢复的容器启动前，从同一份授权变量生成 `/var/lib/gitea-codespace/environment/env.sh` 和 `systemd.env`，分别供 shell/CLI 与 systemd `EnvironmentFile` 读取。环境目录只读挂载，文件原子替换后新进程读取本次授权。shell 文件最终由实际远程用户持有，systemd 文件由 root 持有，权限均为 `0600`；只包含文件引用的公共服务配置以 `0644` 单文件挂载到 `/etc/systemd/system/service.d/60-gitea-codespace-environment.conf`，保留镜像其他配置。

systemd 文件使用其原生引号与转义规则，保留多行、末尾换行、空白、特殊字符及空值。非法 UTF-8、NUL、Unicode 非字符和 BOM 在写入前返回只含变量名及原因的错误。系统管理器在切换服务身份前读取文件，因此所有系统级服务，包括设置 `User=` 的服务，都处于工作区授权范围内；服务自身配置的覆盖关系继续遵循 systemd 语义。该文件服务于系统级服务进程，PID 1 自身及独立用户管理器的环境具有不同语义。

SSH、Web IDE 和生命周期命令由 Agent 显式传入授权变量，登录 shell 通过 profile 读取文件。Kata、Sysbox、Native 共用此挂载，Compose 只应用于主服务。每次恢复在容器启动前使用实例 Secret 快照和新签发的运行期 Token 生成环境文件，使系统服务首次启动即可取得与 SSH、Web IDE 相同的值。凭据来源与生命周期见 [Gitea 服务端](gitea-server.md#凭据配置与后台任务)。

#### 实现验收点

- CLI 入口、授权文件和补全在模板 `start` 前可用，平台程序更新保持项目镜像与 Feature 构建输入稳定。
- 首次创建和恢复均在容器启动前准备环境文件及 systemd 公共配置，系统服务首次启动可取得本次授权。
- shell 与 systemd 两种格式保留合法多行值及特殊字符，格式错误只报告变量名和原因；原子刷新后文件完整对应本次授权变量。
- systemd 文件保持 root 所有且为 `0600`，shell 文件可由实际远程用户读取；系统级服务的授权范围明确，Compose 辅助服务采用仓库环境。
- 独立 CLI、SSH、Web IDE 和生命周期命令使用当前授权，普通镜像保留自己的启动方式。

### Dev Container 配置与生命周期

仓库配置与环境模板使用同一 Dev Container 解析和执行路径，模板可追加标准 Features。Feature 输入、依赖关系及安装提示按规范解析，以内容摘要和最终选项区分安装节点。仓库声明的 Feature 继续由仓库锁文件管理；模板独有的注入由模板快照确定。两者声明同一引用时锁定合并后的有效选项，使管理员扩展和仓库复现各有明确来源。

镜像元数据、依赖排序后的 Features 和仓库配置分别贡献生命周期命令组。组之间按来源顺序执行，同组对象语法中的命令并行执行；恢复状态保存这一组执行顺序。模板生命周期脚本则在最终镜像定制阶段以 root 执行 `build` 并恢复容器用户，基础镜像或脚本内容变化会影响对应构建缓存。单容器与 Compose 主服务共用该流程，辅助服务保留仓库镜像行为。模板 `start`、`stop` 时序和失败清理见 [停止、恢复与自动停止](lifecycle.md#停止恢复与自动停止)。

`onCreateCommand`、`updateContentCommand` 和 `postCreateCommand` 属于首次创建，`initializeCommand` 与 `postStartCommand` 在创建和恢复执行。`postAttachCommand` 用于通过身份、请求和目标检查的有效连接；启用 Web IDE 后，每次创建或恢复启动提供方也计为一次平台连接。Web IDE 和其 `postAttachCommand` 的失败记录日志，基础访问能力独立决定环境是否 ready。Agent 持久化当前操作的开始及结果，使 Manager 重连只重复上报而不重放同一次命令；执行结果未知时报告错误并进入生命周期清理。

`${localEnv:VAR}` 和 `${env:VAR}` 与 `initializeCommand` 共用 Agent 明确提供的宿主环境：`HOME`、`USER`、`LOGNAME`，以及已设置的 `PATH`、`SHELL`、`SSL_CERT_FILE`、`NODE_EXTRA_CA_CERTS` 和模板标准代理变量。Git 的进程级配置同时提供当前 Gitea 的 HTTP helper、SSH 命令和 CA 路径，使宿主初始化命令中的 Git 操作取得与初始克隆相同的授权；这些配置引用外层凭据文件，Token 正文仍保存在内存卷。CA 合并方式见[出站网络与证书](#出站网络与证书)；显式选择环境变量避免把 Pod 中的控制面身份带入仓库命令。`${devcontainerId}` 从 Codespace 稳定身份生成，重建后保持不变。

Compose 未声明 `workspaceFolder` 时使用 `/`。服务与容器保持一对一映射，使 `db:5432` 指向对应服务，而普通端口和 localhost 指向主容器。映射缺失或目标不唯一时在用户生命周期命令前报错，因为端口转发需要确定目标；该映射属于 Runtime 内部状态。

生命周期输出使用 [操作日志协议](rpc-spec.md#操作日志)规定的脱敏及队列预算。需要返回正文的元数据查询分别限制 stdout、stderr 为 1 MiB。取消生命周期操作会关闭 Docker 连接、停止专属 Docker 并结束当前执行循环，由 Manager 确认旧 Pod 停止后推进后续操作；普通访问断连只结束相应会话。

#### 实现验收点

- 标准配置、Feature 输入、依赖排序和锁定结果保持一致，无法满足的依赖在构建前明确失败。
- 仓库锁文件包含其声明的有效 Feature 依赖，模板独有的注入保持在模板配置范围。
- 生命周期命令按来源分组执行并支持对象内并行，恢复使用同一执行顺序，Manager 重连保留已执行结果。
- 单容器与 Compose 主服务共用最终镜像定制和平台准备；模板脚本的启动、停止及失败行为符合生命周期设计。
- 宿主替换与初始化命令使用同一环境集合，包括已设置的 CA 与代理变量；`${devcontainerId}` 在重建后稳定。
- Compose 默认目录为 `/`，跨服务端口定位正确，缺失或歧义目标在生命周期执行前失败并清理。
- 有效连接执行一次 `postAttachCommand`；Web IDE 关闭时创建和恢复只执行对应容器生命周期，启用后的编辑器或连接钩子失败保留基础访问。
- 日志与元数据输出受预算限制；生命周期取消后旧执行环境停止，用户访问断连只关闭自身连接。

### 工作区与持久存储

每个 Codespace 使用独立 PVC 保存工作区、内部 Docker、Git SSH 私钥和 IDE 数据。Token、用户 Secret、Unix socket 与进程状态位于易失目录。外层 Git 使用自己的工作凭据；内层凭据由同一次授权生成在 `/run/codespace/export/git`，按目录只读挂载到主 Dev Container 的 `/var/lib/gitea-codespace/git`，包含 `token`、`id`、`id.pub` 和 `known_hosts`。目录挂载使原子替换后的文件能被重新读取，也避免依赖镜像初始化时可能重新挂载的 `/run`。外层与内层文件分别按使用者设置所有权，使 `remoteUser` 保留镜像 UID 时仍可读取凭据，同时不影响外层工作用户；后续凭据刷新保留已确定的所有权。Token 与私钥为 `0600`，Git 目录为 `0700`。

Agent 的 clone、fetch 等 Git 操作以及宿主 `initializeCommand` 使用进程级配置，内层 Git 使用其用户配置，各自引用本层可见的凭据路径。HTTP credential helper 限定为已验证的 Gitea 地址，仅在 Git 请求凭据时读取 Token；认证结果的保存和删除操作正常结束，因为 Token 的签发与刷新由平台负责。SSH 命令绑定相应私钥和 `known_hosts`。创建与恢复都在模板 `start` 和用户生命周期命令之前准备内层 Git 访问，用户姓名、邮箱只在创建时初始化。

首次创建时校验 Gitea 的 `owner/repository`，以其中的仓库名称生成 `/var/lib/codespace/workspaces/<repository>`，在临时目录完成克隆后发布工作区。创建重试复用已有目录前校验锁定提交，保证中断后仍使用本次创建输入；正常恢复沿用已有工作区和保存的容器状态，保留用户修改与后续提交。准备时精确清理平台曾写入仓库的外层凭据配置，用户自定义配置继续保留，使共享仓库与运行时凭据路径各自独立。

Manager 将解析后的绝对 `workspaceFolder` 与访问目标一起保存在 Kubernetes 状态中，随就绪实例的 SSH URI 上报。Gitea 据此生成 VS Code 和 Zed 的 SSH 打开链接。即使 Web IDE 未启用，或 Manager 切换后重新上报地址，桌面编辑器仍可打开同一目录。

恢复状态读取时校验身份、路径、容器及 Compose 映射。状态无效时明确报错并保留持久数据；需要重建状态的版本应在升级说明中提供备份和重建步骤。删除 Codespace 会回收整个 PVC，这与修复容器状态是不同操作。

Kata 原始块卷在挂载前通过 mTLS 核对 CR、Pod、PVC 和操作许可。首次格式化许可先以 `started` 写入 CR Status，再交给 Agent；文件系统检查和挂载成功后记录 `ready`。已有 ext4 经检查后直接挂载，格式化已开始但文件系统无法识别时保留数据并报错。这使进程崩溃或响应丢失后仍能区分首次初始化与已有数据。

#### 实现验收点

- 正常停止、恢复和 Pod 替换保留工作区、Docker 及 IDE 数据，短期凭据随当前授权更新。
- 首次创建以仓库名称生成稳定路径；克隆中断可重试，创建重试仅在锁定提交匹配时复用已有目录；正常恢复保留用户修改与后续提交。
- Agent 使用自身工作凭据，容器内 Git 使用只读挂载的凭据目录，HTTP Token 范围和 SSH 主机校验保持有效。
- 外层克隆、后续获取和宿主初始化命令使用进程级 Git 配置；内层目录挂载可读取原子替换后的凭据，实际远程用户与外层用户 UID 不同也可访问。
- 创建与恢复在模板 `start` 前完成 Git 权限及配置准备；恢复保留用户身份设置，helper 保存和删除操作不读取 Token。
- ready Metadata 包含解析后的工作目录，Endpoint 更新及 Manager 接管保持该值，Web IDE 关闭时仍能通过 SSH 编辑器打开项目。
- 无效恢复状态保留数据并报告明确错误；块卷格式化先取得持久化许可，已有 ext4 可恢复，未知文件系统保留数据等待处理。

### 出站网络与证书

站点 NetworkPolicy 分别控制 Runtime 的入站与出站，覆盖内层 Dev Container 的流量。默认保留 Gateway 到 Agent 的入站，以及 Runtime 到 Manager、Image Mirror、Build Cache 和集群 DNS 的必要出站。公网访问与同站点互通使用独立开关，默认均关闭；同站点互通开启后，允许该站点不同用户的 Runtime Pod 之间双向 TCP/UDP 通信。将两种方向分别处理，可以开放开发所需的外部服务，同时保持外部用户访问经过 Gateway 的认证入口。

公网开关放行公共地址的 TCP/UDP 出站，排除内网及特殊用途地址；管理员补充内部 CIDR，以涵盖使用公共地址的组织网络。显式出站规则按 CIDR、TCP/UDP 协议、单个端口、端口范围或全部端口授予访问，即使公网开关关闭也生效，适合 Gitea、内网服务和代理。标准 NetworkPolicy 按目标 IP 而非域名执行，因此域名服务需要按实际解析范围配置。网络配置变更作用于已有与新建 Pod，具体操作和网络插件要求见 [Helm 网络指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/charts/gitea-codespace/README.md#configure-network-access)。访问失败日志给出协议和目标主机，并通过脱敏保护凭据。

环境模板支持 HTTP、HTTPS、SOCKS5 代理及直连目标。代理使用标准 URL，管理页面回显实际配置；大小写标准环境变量覆盖 Agent、Docker 拉取、构建和容器运行。SOCKS5 为未单独配置的 HTTP/HTTPS 提供后备。直连列表合并回环、Kubernetes Service、用户配置及 Compose 服务名和网络别名，使集群与服务间流量保持直连。代理构建使用 Docker 预定义参数，运行配置从 Codespace 快照取得，Dev Container 持久状态只保存非代理执行信息。

Agent 在启动 dockerd 和构建客户端前把 Runtime 系统 CA、公开内部根证书、站点 CA 和代理 CA 合并为 `/run/codespace/ca/bundle.pem`，去重后原子写入。Docker、Buildx 和 Compose Bake 通过 `SSL_CERT_FILE` 使用该文件，进程内构建认证客户端显式配置相同信任，已配置 Registry 取得 `certs.d` 投影。令牌请求可能在构建客户端发出，因此客户端和 daemon 都需要取得 CA。Git 配置 `sslCAInfo`，HTTPS 和 OCI Feature 下载共用在系统根证书上追加平台 CA 的客户端，`initializeCommand` 同时取得 Runtime 路径的 CA 环境变量。

同一平台文件只读映射为 `/var/lib/gitea-codespace/ca/bundle.pem`。Dev Container 基础镜像提供发行版的 `ca-certificates` 证书包。Agent 在主容器启动前通过 Docker 文件 API 读取其系统证书包，保留镜像和用户的原有证书，并追加带明确起止标记的平台证书区段；恢复时替换该区段，使已撤下的平台证书不会成为下一次的原始输入。缺少系统证书包时明确提示基础镜像预装证书包，避免通过尚未建立信任的网络安装工具。

每次受控启动和恢复时，站点 CA 取自当前站点配置，代理 CA 沿用实例创建时确认的运行快照，再与 Runtime 系统 CA 和当前内部根证书合并。因此更新站点 CA 可在下次启动时生效，修改模板代理 CA 则只影响新建实例；这一差异保持站点连接信任与实例代理配置各自的更新边界。

`/var/lib/gitea-codespace/trust/bundle.pem` 链接到本容器合并后的系统证书包，`SSL_CERT_FILE` 和 Git 使用此路径；`NODE_EXTRA_CA_CERTS` 追加只读平台文件。systemd 的已有 service drop-in 同时配置这两个变量。统一的 Docker 启动入口覆盖单镜像、Dockerfile、runArgs、Compose 主服务和恢复，使 PID 1、模板 `start` 和 IDE 启动时信任已经就绪，同时保持镜像构建缓存不变。Compose 附属服务继续使用自身的证书配置。Feature 安装发生在构建阶段，使用构建镜像自身证书。

Manager、Gateway、Image Mirror、Build Cache 和 Agent 的 mTLS 始终从各自身份目录加载证书、私钥与根池。Dev Container 取得的是公开出站信任包，这两类信任材料服务于不同边界，站点或代理 CA 不因此取得内部组件身份授权。

#### 实现验收点

- 公网出站与同站点互通分别按开关生效；开启公网出站后，直接入站仍只遵循平台连接与同站点互通规则。
- 显式出站规则按 CIDR、协议及端口范围生效，覆盖已有与新建 Runtime；平台必要连接保持可用。
- 放行实际 Gitea 克隆目标后 HTTP/SSH 克隆可完成，失败日志给出目标而不泄露凭据。
- 代理作用于下载、镜像拉取、构建及相关容器；恢复使用实例快照，直连列表包含用户目标、集群服务和有效 Compose 别名。
- 字面 IP 代理保存时核对公网出站或显式 TCP 规则是否覆盖目标；域名代理按实际解析范围放行。代理凭据保留在授权配置中，Dev Container 状态和普通日志采用各自脱敏规则。
- 首次网络请求前生成 Runtime CA Bundle，Docker daemon、Buildx、进程内构建认证、Git、两种 Feature 下载及 initializeCommand 使用该信任。
- 恢复时重新合并当前站点 CA、Runtime 系统 CA 和内部根证书，代理 CA 沿用实例快照；模板代理 CA 更新只影响新建实例。
- 主容器启动前已保留镜像的公共和企业证书并追加平台证书；systemd 服务、IDE 和模板 start 使用本容器完整信任。
- 平台 CA 更新只替换自有区段，原有系统和用户证书保持有效；Compose 附属服务使用自身证书配置，Feature 构建使用构建镜像自身信任。
- 组件身份验证继续使用独立证书、私钥和根池，公开出站 CA 仅服务于相应 TLS 访问。

## 运行资源统计

运行资源统计用于展示当前 Runtime 的使用情况，采集失败只影响统计刷新。Manager 在内存中组合 Kubernetes 与 Agent 的观察结果，仍通过现有 `RuntimeResourceUsage` 上报 CPU、内存、磁盘和一个采样时间。来源选择属于运行平台职责，Gitea 继续消费完整统计结果并按原有规则使过期数据失效。

CPU 和内存使用量优先采用 Metrics API 中当前 Pod 的 `runtime` 容器统计，包括 Agent、内部 Docker 和 Dev Container 的运行开销；初始化容器不参与这一口径。CPU 使用量以 millicores 表示，内存使用量采用 working set。上限优先读取该 Pod 实际的 `resources.limits`，成功读取且未设置上限时报告零，表示未限制。资源请求是调度依据，Node 容量是共享能力，两者都不能代表实例上限。

Agent 为 Kubernetes 指标缺失提供回退。它在启动时根据 cgroup v2 路径和私有挂载信息确定 Runtime 层级根目录；采样与失败诊断复用该范围，使进程迁入 `init` 或 Sysbox 的 `init.scope` 后仍包含内部 Docker 和 Dev Container。CPU 使用量来自相邻两次 `usage_usec` 的差值，首个样本仅建立基线；内存使用量为 `max(memory.current - inactive_file, 0)`，使口径接近 Kubernetes working set。CPU、内存和磁盘分别采样，单项失败保留其他有效结果。上限读取失败表示该项缺失，只有明确的 `max` 才表示未限制。失败与恢复按状态变化记录日志，便于诊断而不重复输出相同错误。

Dev Container 的 `hostRequirements` 接收同一个 Runtime 资源范围，仓库配置检查与 Feature 合并后的检查保持一致。声明 CPU 要求时，同时检查进程可用 CPU 数与 cgroup 配额；声明内存要求时，比较 cgroup 上限和可见系统内存中的较小值，明确未限制时使用可见系统内存。声明了要求但无法读取对应能力时给出明确错误，避免把无法确认的能力当成满足条件。

磁盘统计面向工作区所在的数据文件系统。Agent 用 `statfs` 读取容量 `Blocks * Bsize` 与可用空间 `Bavail * Bsize`；Manager 从 kubelet Summary 读取匹配当前 Pod UID、`data` 卷和当前 PVC 身份的文件系统容量与可用空间。Kata 的原始块卷由来宾内 Agent 挂载，因此该模式使用 Agent 的文件系统观察。

最终磁盘容量优先采用 Agent 的有效容量，Agent 缺失时采用 kubelet 容量；可用空间取两者有效观察的最小值，仅一方有效时采用该方。现有协议继续上报 `disk.limit_bytes = 容量`、`disk.used_bytes = 容量 - 可用空间`，所以显示的是不可供普通用户分配的空间，包含文件系统预留空间，而不是逐文件累加的大小。可用空间为零是有效的磁盘已满结果，缺失值则不参与比较。PVC 申请容量不代表剩余空间；共享文件系统的剩余空间也不代表该实例独享的配额。保留这些区别，才能避免显示比实际可写空间更多的余量。

Manager 每 30 秒批量请求一次 PodMetrics，每 60 秒按相关节点去重请求一次 Summary。请求超时为 10 秒，同时最多执行四个采集请求；上报路径只读取进程内缓存。Metrics API 或 kubelet 卷统计不可用时，仍可用 Agent 数据完成上报，依赖恢复后自然重新采用 Kubernetes 结果。

缓存按来源和指标保留真实采样时间，并绑定 Codespace、站点、Pod、PVC 和操作版本。同一来源只接收时间更新的观察；单项样本、上限和已发布快照都在采样时间达到 120 秒时过期，避免同一数据在组合与发布阶段得到不同的有效性判断。组合时 CPU、内存、磁盘及必要的上限都必须有有效来源，最终 `observed_unix` 取所有参与计算的最早时间。来源切换或不同采集周期使这个时间尚未前进时，继续返回上一份仍有效的完整快照，直到新的完整观察可以发布。因此页面按最慢的有效来源刷新；各站点清理自己的样本，运行身份改变后重新建立统计。

### 实现验收点

- Kubernetes 可用时使用当前 `runtime` 容器的 CPU 和内存统计；缺失时分别回退到有效 Agent 样本。
- 上限来自成功读取的当前 Pod 配置或有效 Agent cgroup 观察；明确未限制与读取失败具有不同结果。
- Agent 首次 CPU 采样只建立基线，内存剔除 inactive file cache，单项读取失败不阻断其他指标。
- Agent 迁入子组后仍统计整个 Runtime；仓库与 Feature 的 `hostRequirements` 按同一范围核对能力，必要观察缺失时返回明确错误。
- 两方磁盘可用空间取最小值，零余量保持为已满；Kata 块卷使用来宾内文件系统观察。
- 多个 Runtime 位于同一节点时，每轮只请求一次该节点 Summary；上报不发起指标采集请求。
- 乱序观察保留较新的同源样本；采样满 120 秒时统一过期，Pod 或 PVC 替换后重新建立统计，不同站点的缓存清理互不影响。
- 发往 Gitea 的统计始终是现有字段组成的完整快照，时间由真实来源决定，采集失败不会改变生命周期状态。

## Gateway 与访问

Gateway 提供 HTTP/WebSocket、SSH 和 SFTP 入口。Manager 使用 Codespace CR UID 生成域名与 SSH 用户名中的外部别名，并向 Gitea 上报 HTTP URL、SSH URI 和工作目录；Gitea 根据这些信息生成认证入口与编辑器链接，职责见[控制面协议](rpc-spec.md#gitea-控制面)。Gateway 从路由快照将别名解析为 Site UID 与数字 Codespace ID，按请求校验访问权限，新建到 Agent 的数据流时取得短期票据并通过 mTLS 直连。这样地址映射与实际资源由同一平台维护，Manager 不转发用户数据。

HTTP 与 SSH 服务启动前初始化同一份路由存储。Open Token 兑换、浏览器会话、公开 Endpoint 和 SSH 连接均核对当前路由的站点 UID。HTTP 成功授权缓存 30 秒，并合并同一授权的并发查询。共享查询具有独立的 10 秒预算，每个请求可以取消自己的等待；因此浏览器取消一个资源请求时，其他正在等待同一次授权的请求仍能取得结果。明确拒绝会清除同一目标和身份的已缓存授权。查询暂时失败时，等待者收到错误，已有授权仍按原期限到期。允许结果、并发查询、用户身份与连接限制都包含站点 UID，因为不同 Gitea 实例可能分配相同数字用户或仓库 ID。

运行中的 HTTP 与 SSH 连接通过定期授权复核收敛权限变化。明确拒绝会结束对应访问；查询暂时失败则记录诊断并在下一周期重试，避免控制面短暂故障中断 Shell、WebSocket 或 USB/IP 连接。新的访问仍需成功授权；需要实时授权或签票而服务暂时不可用时，HTTP 返回 `503`，SSH 本次认证失败但不计为错误密钥。站点或 Pod 身份失效、运行许可到期和用户主动关闭分别按各自生命周期结束连接，因此保留已有连接不等于延长 Gateway 的运行许可。

Gateway 按端点子域名选择 HTTP 路由。`/.gitea-codespace/open` 用于登录兑换，`/.gitea-codespace/ports/` 前缀和 `/.gitea-codespace/port-session` 用于打开转发端口。其余路径交给当前应用，保留原始编码、重复斜杠和末尾斜杠，因为这些字符可能参与路由匹配。找不到当前端点时返回 `404`，登录兑换成功后回到同源应用路径或根路径。

浏览器打开入口后取得由 Gateway 组件独立的 32 字节会话密钥认证加密的 Cookie。所有副本挂载同一组件密钥，因此任意副本都能校验会话的站点、用户、Codespace 和端点，并在本进程建立连接计数。Workspace 请求通过授权与路由校验后续期 Cookie；活动的 WebSocket、SSE 等请求保持会话，最后一个请求结束后开始计算空闲时间。旧 Cookie 超过签发期限时，Gateway 根据本地状态或 Manager 汇总的活动确认 Workspace 会话仍然有效，再接受请求并续期，使持续使用工作区的用户能够继续发起新请求。

应用端口会话保持固定有效期，并按自身请求记录空闲状态；应用端口流量不延长 Workspace 会话，因为访问转发服务与使用编辑器是不同的活动。并发与连接上限继续按副本计算，用于保护单个进程资源，而不作为站点配额。

CLI、VS Code 和 DSH 的端口结果同时提供直接地址 `url` 与打开地址 `open_url`。Manager 将当前工作区公开地址作为 `CODESPACE_WEB_URL` 注入 Runtime，并经现有环境文件提供给 Dev Container 及 systemd 服务；Agent 查询时派生应用地址，端口声明只保存身份与转发属性。端口 ID 保留 Compose 服务归属，因此相同数字端口对应多个服务时，编辑和删除使用 ID 精确定位，避免操作另一个容器的服务。

打开地址位于 Workspace 的 `/.gitea-codespace/ports/<endpoint_id>`，由 Gateway 直接处理。公开端口直接跳转应用地址；私有端口先验证 Workspace Cookie、工作区授权和目标端口授权，再把既有格式的短期加密会话票据放入受 CSP 限制的表单，通过 POST 送到目标域名的 `/.gitea-codespace/port-session`。目标 Gateway 核对 Workspace 来源、实例及端口绑定、当前授权，然后设置独立的 Host-only Cookie 并跳转应用根路径。这使应用与 IDE 继续使用不同来源，同时允许同一浏览器沿用已认证身份。票据使用现有待连接会话的 30 秒期限，可由同一 Gateway 的其他副本验证；它是短期凭据而非一次性授权码。表单页面禁止缓存，地址及 CLI、IDE 查询结果均只包含普通 URL。

没有有效 Workspace Cookie 的浏览器直接前往目标端口，再沿用该端口原有的 Gitea 认证流程。路由发布是异步的，地址可以在路由到达 Gateway 前查询到；此时打开入口明确返回端口尚不可用，用户可以重试。IDE 点击时立即打开新标签页，复制使用相同打开地址；公开端口额外提供直接地址，便于分享。查询地址本身不创建会话，应用端口的访问仍遵循自身活动语义。

每个 Gateway 副本使用稳定的实例标识，每 10 秒报告一次完整活动状态。同时只等待一份报告的确认，期间发生的变化合并到下一份报告中。5 秒未获确认即重连，30 秒运行许可从对应报告发出时计算。重连后仍使用递增序号，Manager 以新报告替换同一副本的旧报告，防止旧连接延迟退出时清除新状态。

控制流短暂中断时，Gateway 在剩余许可期内保持就绪，Manager 暂停根据失联副本的活动判断空闲。配置相同的重连复用监听器和用户连接，只有目标发生变化的路由需要更新。许可到期或组件身份被撤销时，Gateway 退出就绪状态并关闭监听器和现有连接。

Manager 按当前路由筛选活动，完整校验后一次更新实例连接数和工作区浏览器会话。两者来自同一份报告，但用途不同：自动停止依据实例是否有活动连接，浏览器续期则核对具体会话的身份与最后活动时间。这样，报告中某一项无效时，两种判断仍使用上一份有效数据。

Manager 按组件 UID、站点的 Gateway UID 和实例的站点 UID 查找路由候选，只向已验证的站点发布归属、Pod 和访问目标均有效的实例。签发票据前实时核对站点、实例、Pod UID 和目标版本，避免旧快照向已停止或已替换的目标授权。

Gitea 的 `CheckManager` 短暂超时、不可用或限流时，已验证且配置未变的站点进入 `Unknown`。Manager 在临时失败后等待 5 秒再检查，路由保留期从首次转入 `Unknown` 起最多 60 秒，重试和 Leader 切换沿用原期限。只有当前控制流先前已发布、现在仍完全相同的路由可以保留，避免一次超时切断整站连接。新调度和实时授权等待验证恢复。站点禁用、删除、身份冲突或实例停止、Pod 更换时，Manager 立即撤回受影响的路由。

Gateway SSH 主机密钥由 Manager 生成，私钥保存在 Kubernetes Secret 中。轮换时 Manager 更新当前组件拥有的 Secret，凭据资源版本随 Pod 模板变化并触发 Gateway 滚动更新，再发布新的公钥指纹。会话密钥保持稳定，使已有浏览器会话在主机密钥轮换后仍可验证。使用固定 Secret 名称可以让 Deployment 始终引用当前组件的密钥，组件 UID 与所有者关系则防止同名重建后继承旧密钥。Agent 提供 Shell、命令、SFTP、HTTP Endpoint 和回环端口转发；Dev Container 通过本地 Unix socket 管理 Endpoint。

SSH Shell 请求启动远程用户在容器账户数据库中配置的登录 Shell。PTY 由客户端单独申请：普通终端带 PTY，`ssh -T` 和 VS Code Remote-SSH 的初始化阶段则可以不带 PTY，并把脚本从标准输入发送给登录 Shell。SSH 命令请求继续使用同一个登录 Shell 的 `-c` 语义执行明确命令。保留两种请求的区别，可以让非交互初始化、交互终端和直接命令都使用相同用户环境，同时避免把空命令解释为另一种操作。

SSH 命令正常退出时先有界排空输出再发送退出状态；断连时同时关闭 RPC 与本地管道，释放被慢客户端阻塞的读取和写入，重复关闭保持幂等。TCP 两个方向分别关闭：客户端 EOF 只关闭目标的写入方向，目标 EOF 只关闭 SSH channel 的发送方向。两个方向均结束后释放连接；错误或取消则结束当前 channel。一个 channel 的结束不影响同一 SSH 连接上的其他 channel，因此端口转发与 Shell 可以独立使用。

Agent 使用 CNI `pkg/ns` 在授权容器的实际网络命名空间创建 TCP socket：SSH 本地转发连接主 Dev Container，HTTP Endpoint 连接端点所属容器，普通 SSH 远程转发在主容器内监听。每次查询当前 Docker PID 并打开命名空间句柄，避免容器重建后继续使用旧进程。拨号和监听完成后立即离开命名空间，后续数据读写共用同一 TCP 转发实现。这样每条 TCP 连接只需要 socket 和 Access 流，连接复用继续由 Gateway 的标准 HTTP Transport 负责。

网络命名空间只改变 socket 的网络归属。socket 由 Agent 的进程凭据与 cgroup 创建，并不以 Dev Container 的 `remoteUser` 运行；这是平台代理行为，Runtime Pod 仍是整体资源计量与限制边界。Shell、命令和 SFTP 则通过 Docker exec 使用容器的用户、工作目录和远程环境，因为这些操作依赖容器文件系统与账户权限。IPv4 与 IPv6 回环拨号在同一个命名空间锁定线程中依次尝试字面量地址，防止并行拨号的 goroutine 离开目标网络。

SSH 远程转发使用 OpenSSH 标准请求与 channel。普通 `-R` 默认 localhost，支持 IPv4、IPv6、通配地址和端口零；绑定失败直接返回错误，容器共享网络时按其实际网络命名空间执行。`usbip.<来源名>:3240` 则创建 Agent 回环随机端口上的 USB/IP 来源。这一区分让普通转发具有用户预期的容器内行为，同时把内核 USB/IP 客户端的入口留在 Agent。

HTTP 继续由 Go `httputil.ReverseProxy` 转发，每个有效 Endpoint 复用长期存在的 `http.Transport`，由标准库管理 HTTP keep-alive 和符合条件的重试。Gateway 到同一 Agent 的 HTTP、WebSocket 与 SSH 数据流共享 mTLS HTTP/2 客户端，每个目标连接占用独立 Access 流。上游 TCP 的 EOF 通过内部协议及时传回，让 HTTP Transport 淘汰失效连接；下一次请求可以创建新的目标连接，而其他正在传输的流保持不变。

建立预算覆盖票据、RPC 和对应能力的建立操作，包括网络命名空间查询与 TCP Dial，或 Shell/SFTP 的 exec，最多等待 15 秒。连接成功后移除建立计时器，HTTP 响应头和响应体按应用的处理时长等待，由请求取消、连接关闭或运行身份失效结束相应访问；这样长轮询、SSE、WebSocket 和 SSH 都能保留自身的通信周期。Runtime 停止或执行目标替换时，同时取消尚未完成的拨号和现有 TCP 数据流。Provider 尚未监听时，本次实际连接失败并由 Gateway 返回临时错误，之后的访问独立尝试连接。这使 Provider 的启动速度与 Codespace 的运行状态保持明确分工。

每个 Gateway 组件都有同名 ClusterIP Service：`80/http` 转发到 Gateway 的 HTTP 进程，`22/ssh` 转发到 SSH 进程。这个 Service 是应用访问与 Kubernetes 网络的稳定边界，多个 Gitea 站点可以共享一个 Gateway，而站点身份、授权和连接限制仍在 Gateway 内分别处理。

HTTP 可以由集群运维自行转发同名 Service，也可以由 Manager 为通配端点域名创建 Ingress。HTTPS 使用现有 TLS Secret，或通过 cert-manager Issuer 维护 Manager 自动命名的 Secret；Gateway Pod 只接收 Service 内的 HTTP，不持有外部 HTTPS 私钥。SSH 可以由集群运维转发，也可以通过独立的 `<component>-ssh` LoadBalancer Service 发布端口 22。SSH 主机密钥继续由 Manager 管理，与 HTTPS 证书分别轮换。

Gateway 默认只把 TCP 对端作为客户端地址。只有直接对端属于管理员配置的可信代理 CIDR 时，Gateway 才按从右到左的顺序校验 `X-Forwarded-For`，并选择第一个不可信地址作为客户端。这样 Ingress 后的连接可以保留真实来源，同时外部请求不能用伪造请求头改变日志、限流和授权上下文中的客户端地址。

### 实现验收点

- 每个数据流都需要当前有效的用户授权和 Agent 票据。
- HTTP 与 SSH 别名只定位当前快照中的实例；两个站点的相同数字 ID 不会共享路由、授权或活动记录。
- 授权缓存、并发查询与连接限制使用站点 UID 区分身份；成功授权在 30 秒内复用，拒绝和错误由后续请求重新核对。
- 共享授权查询在独立的 10 秒预算内完成并释放容量；取消任一等待请求后，其他请求仍可取得查询结果。
- HTTP 与 SSH 已有连接在授权查询暂时失败后继续运行，明确拒绝时结束访问；运行许可和运行身份变化仍正常关闭连接。
- 登录兑换、端口打开与会话接收由 Gateway 处理；应用请求的路径编码、重复斜杠和末尾斜杠保持原样。
- SSH 主机私钥只存在于对应 Secret。
- 单个实例不可用不影响其他实例的路由，Pod 被替换或目标失效后不能获得访问票据。
- Gateway 快照只读取绑定到自身的站点和实例，站点数量增长不会扩大为全量 Runtime 扫描。
- SSH 正常退出保留输出和退出码；任一方向半关闭后反向仍可传输，关闭一个转发 channel 不影响其他 channel。
- 连续 HTTP 请求复用目标 TCP 连接；上游关闭空闲连接后，后续请求可以重新建立连接。
- 建立失败在预算内释放连接资源；请求取消和 Pod 移除会解除被阻塞的本地管道与 RPC。
- SSH Shell 在有无 PTY 时都使用远程用户的登录 Shell；无 PTY Shell 能从标准输入执行脚本，命令请求只执行明确的非空命令。
- 每张票据只绑定一种访问能力。
- 本地端口转发只访问当前主 Dev Container 的回环地址；HTTP Endpoint 使用各自容器的网络命名空间，支持 IPv4-only 和 IPv6-only 服务。
- Agent 与目标容器的同名回环端口相互独立，拨号只命中授权目标；Runtime 停止或执行目标替换会取消拨号并结束 TCP 连接。
- 普通远程转发在主 Dev Container 内监听，端口零返回实际端口；`forwarded-tcpip` 使用原请求的绑定地址和实际端口，OpenSSH 能匹配对应转发。USB/IP 特殊绑定在 Agent 回环随机端口监听，并保留来源名及逻辑端口 3240 作为 SSH channel 的地址。
- 每个反向 TCP 连接使用独立 Access 流和 SSH channel，复用 Gateway 到 Agent 的 mTLS HTTP/2 连接。取消普通监听后已建立的 channel 继续传输；取消 USB/IP 来源会结束其设备流。取消成功回复前完成新连接接受和 channel 打开的交接；监听控制流失败结束所属 SSH 连接，单个数据 channel 的失败不关闭其他转发。
- Pod、Agent 身份或地址变化后释放旧客户端和活动流；端点移除或可见性变化结束对应 HTTP 访问。展示信息与端点列表更新保留未改变目标的连接，新的票据仍绑定当前目标版本。
- 同名 Service 始终只提供 `80/http` 与 `22/ssh`，切换发布方式不会重建 Gateway Deployment。
- 一个副本签发的浏览器会话可以由同组件的其他副本验证，并继续校验站点、用户、实例与端点身份。
- Workspace 成功请求续期 Cookie，活动 WebSocket/SSE 保持会话，最后一个请求结束后计算空闲时间；跨副本请求能通过 Manager 确认仍有效的活动会话。
- 应用端口会话遵循自己的固定有效期与空闲期限，应用端口流量不延长 Workspace 会话。
- CLI 与两个 Provider 查询得到一致的直接地址和打开地址；Compose 同端口服务可按 ID 分别修改，数字端口歧义返回明确错误。
- 私有端口可从已有 Workspace 会话打开，目标端口获得独立 Cookie；跨副本交接可用，错误来源、失效授权及实例或端口不匹配的票据被拒绝。
- 公开端口打开入口直接跳转；无 Workspace Cookie 时使用目标端口现有认证流程，路由未发布时返回明确提示。
- SSH 主机密钥轮换保留会话密钥；活动状态在连接数跨越零时立即上报，固定心跳同步完整状态，Manager 只接收当前路由中的实例活动，并同时更新连接数和浏览器会话。
- Manager 切换后，Gateway 在剩余许可内恢复完整活动报告并复用原监听器；失联期间暂停空闲判断，许可到期关闭该副本的连接。
- 站点身份检查短暂失败仅保留已发布且未变化的目标；反复失败沿用首次截止时间，到期撤回路由，其他站点继续服务。
- Ingress 只使用选定的 IngressClass 和通配端点域名；HTTPS 只引用选定的 TLS Secret 或 Issuer。
- SSH LoadBalancer 只发布端口 22 并保留客户端来源地址；改为外部管理后控制器清理自己拥有的发布资源，同名 Service 保持可用。
- 不可信直接对端的 `X-Forwarded-For` 不会改变客户端地址，可信代理链中的无效地址使整条请求头失效。

## 镜像缓存与构建缓存

### 选择与复用

镜像缓存（Image Mirror）按管理员允许的上游和仓库规则共享公开镜像与 OCI Feature。构建缓存（Build Cache）保存 BuildKit 构建层和 Feature 成品镜像，其中可能包含仓库私有内容。两者需要不同的访问权限和维护周期，因此分别部署，站点可以只使用其中一种。

创建工作区时，Manager 分别按站点的 `imageMirrors` 和 `buildCaches` 顺序选择首个可用组件。组件必须就绪，且 UID、配置版本和写入租约与当前资源一致。维护中或无法登记凭据时继续检查同类候选。某一类无可用组件时，Runtime 直接访问原仓库或本地构建。恢复工作区时使用 Runtime PVC 中的 Docker 数据。

环境模板的 `runtime.devContainer.buildCache` 默认关闭，创建实例时保存该设置。开启后，同一站点 UID 和用户 ID 下的仓库可以读取彼此的构建结果，因此只适合运行可信代码。仓库可用 `customizations.gitea.buildCache: false` 关闭平台自动添加的缓存导入、导出和远程 Feature 成品复用与发布。模板决定访问权限，仓库开关决定是否自动使用；显式构建参数和镜像缓存仍各自生效。

BuildKit 在个人目录中按仓库 ID、配置来源、构建阶段和目标平台区分引用。它根据实际输入判断哪些层能复用，导出时用 `mode=max` 保存中间层。Dockerfile 的 `FROM`、`COPY --from` 和 `syntax` 由 BuildKit 按原引用解析。镜像缓存只处理 Runtime 直接拉取的镜像和 OCI Feature。

Feature 成品按基础镜像 ID、目标平台、安装顺序、Feature 摘要及选项、实际用户和写入镜像的环境变量匹配。本地 Feature 的摘要覆盖相对路径、类型、权限、内容和符号链接目标。相同输入优先复用本地完整镜像，再尝试远端，最后在本地构建。按摘要指定的基础镜像也可复用目标平台的完整本地内容；标签可能被重新发布，需要查询远端。命中后仍按本次配置执行用户调整和实例初始化。

直接拉取镜像、下载 OCI Feature 和传输 Feature 成品时，连续两分钟没有进展才按超时处理。镜像缓存失败则按原仓库的网络、认证和证书要求重试；构建缓存发布失败仍可使用本地结果。BuildKit 自行管理构建层的传输。

#### 实现验收点

- 两份候选列表均可为空。停用或维护一类组件时，另一类仍可独立选择、授权和使用。
- 同一用户可跨仓库复用相同的 Feature 成品，各仓库的 BuildKit 引用互相独立。换站点或换用户后使用独立目录。
- 仓库关闭自动构建缓存后，镜像缓存仍可拉取允许的镜像和 OCI Feature。远端缓存全部不可用时，原仓库可访问的工作区仍可创建，已有工作区可从 PVC 恢复。
- 本地多平台镜像只有目标平台的配置和镜像层完整时才算命中。修改本地 Feature 安装脚本会触发重新构建。

### 访问与凭据

每个组件有独立的 Service 和证书。组件使用 `<component>-identity` 中的身份与 Manager 建立双向 TLS 控制连接；`<component>-registry-tls` 中的服务端证书只用于验证 Service DNS 名称。新连接使用内存中的证书快照，组件定期检查投影文件并在续期后整体替换快照。

网络策略允许站点 Runtime Pod 访问管理命名空间中两类缓存的 HTTPS 端口。具体能访问哪个组件和目录，由 Manager 分别签发的短期凭据决定。Registry 通过 HTTPS Basic 认证在本地校验签名、组件身份、权限和有效期。

镜像缓存至少配置一个上游，每个上游至少有一条仓库允许规则。`/mirror/<upstream-id>/<repository>` 中的标识是上游主机名及可选端口的 SHA-256 摘要，使带端口的地址也能组成合法的 OCI 路径。镜像缓存只允许拉取，向上游请求时移除 Runtime 的认证头。构建缓存允许在获授权的个人目录内拉取、推送和跨仓库引用已有镜像层，同时校验引用源与目标的权限。

Agent 在启动 Docker 前将完整信任包写入所选主机对应的 `certs.d`。构建时通过 `DOCKER_CONFIG` 让 Docker CLI、Compose 和单独启动的 Buildx 进程读取同一份短期凭据。配置位于内存卷，构建结束后立即删除，实例恢复时使用工作区自身的持久数据。

管理命名空间和站点可能使用不同网络出口。两个组件分别配置访问 S3 的代理，镜像缓存还通过自己的代理访问 OCI 上游。组件直连 Manager 和集群内服务，自定义 CA 在系统信任根上追加。

#### 实现验收点

- 两个组件使用各自的控制身份、服务证书和短期凭据；Docker 与 BuildKit 能验证所选服务的证书和主机名。
- 镜像缓存按真实主机、端口和仓库名检查允许规则。同一主机不同端口的内容相互独立，回源请求不携带平台缓存令牌。
- 构建缓存只允许在授权目录内读写及复用镜像层。构建成功或失败后，内存卷中的认证文件均被删除。

### 存储与清理

每个组件使用独立的存储、写入租约、维护租约和容量统计。启用时使用单副本 Deployment 和 `Recreate` 更新策略。控制连接断开时旧进程仍可能在服务，因此同一组件的新写入者须等旧租约失效后才能接管。停用时停止发放新凭据并缩容到零，保留 Secret 和存储以便再次启用。删除前需解除站点引用、停用并等待写入租约失效。

镜像缓存汇总自身各上游的用量，构建缓存统计自己的构建结果。`maxSize` 是已提交内容的软上限；文件系统的 `minFreeSpace` 还考虑临时上传所占的空间。低于预留空间时，构建缓存保留读取能力，镜像缓存只读取本地已有的摘要内容；标签和未命中的请求由 Runtime 回源，避免使用过时标签。

后台扫描与续租分开运行，心跳只上报最近一次完整统计。需要回收且达到最短清理间隔时，组件申请[维护许可](rpc-spec.md#组件与-agent)，等待已有凭据到期和活动请求结束后再次检查存储。这样一次跨多个 HTTP 请求的推送也有机会完成。

`maxAge` 从仓库最后一次写入或更新开始计算。先清理过期仓库，若仍超出上限或剩余空间不足，再按更新时间从旧到新分批清理至少一小时前更新的仓库，并重新测量空间。构建缓存清理旧的无标签清单，保留索引引用的子清单；镜像缓存保留按摘要拉取的合法清单。两类组件各自回收无引用的镜像层和超过一天的未完成上传。

#### 实现验收点

- 每个组件在同一时刻只有一个有效写入者。停用后副本归零，重新启用并取得租约后可继续使用原有数据。
- 同一镜像缓存的用量包含其全部上游，构建缓存独立计量。扫描失败保留最近一次完整统计，慢速扫描期间可以正常续租。
- 清理保留仍被引用的共享层、索引子清单及合法的摘要镜像。磁盘空间紧张时仍可读取已缓存的摘要，标签请求转回上游。

## 高可用与恢复

Manager 多副本通过 Kubernetes Lease 选举。只有 Leader 连接 Gitea、领取操作、协调 Runtime 和签发访问票据；备用副本保持可接替状态。新 Leader 先核对 Gitea 当前操作与 CR、PVC、Pod 和 Agent，再领取新任务。

Manager、Gateway、Image Mirror 和 Build Cache 在 Pod 的 `8081` 端口提供独立 HTTP 健康检查。Kubelet 用 `/healthz` 判断进程存活，用 `/readyz` 判断能否承接流量，避免把控制面短暂失联当成进程故障。Gateway 需持有有效运行许可并启动 HTTP 与 SSH 监听；每个缓存组件需持有自己的有效写入许可、完成自身存储初始化并启动 HTTPS Registry。停用组件的期望副本数为零，不会因未申请租约而持续报告故障。业务 Service 与 Ingress 只发布业务端口。

恢复不依赖节点本地文件。正常停止时，Runtime Pod 的 writer finalizer 会一直保留到 kubelet 报告容器已经终止；Manager 先把对应 Pod UID 记录为已停止，再释放 finalizer。这样控制器主动发起的停止具有明确的先后顺序。Pod 对象已经不存在时，Manager 立即撤销旧执行权和路由，把未完成的 create 或 resume 记为失败，并将环境自动收敛到 stopped。缺失 Pod 被视为集群管理员或节点控制面已经完成的删除事实，这一选择避免环境永久等待人工确认；集群存储仍需为 Runtime 卷提供与声明访问模式一致的挂载隔离。

Manager 管理页面提供单个 Runtime 的维护停止操作。请求绑定当前 Runtime UID 和 Pod UID：稳定运行的环境记录本地停止意图，正在 create 或 resume 的环境先记录该操作失败，再复用相同的 Pod 停止流程。停止完成后，现有资源清单会把 stopped 状态同步给 Gitea，因此维护操作不需要增加第二套公共生命周期协议。

Gitea 删除 Manager 身份与运行平台清理分别由各自管理员操作。Manager 管理面在站点停用后允许显式删除运行环境数据，请求携带当前 CR UID、资源版本和 Pod UID。控制器复用普通 delete 的终止顺序和资源删除流程，避免失效凭据触发不可撤销的数据删除。

### 实现验收点

- 同一时刻只有 Leader 推进生命周期操作。
- 新 Leader 完成资源核对前不领取新 create。
- Manager、Gateway、Image Mirror 和 Build Cache 的健康检查使用独立 `8081` 端口及 `/healthz`、`/readyz`，组件 Service 与 Ingress 保持业务端口不变。
- Gateway 在控制流短暂中断且许可有效时仍就绪；每个缓存组件在自身租约有效且 Registry 已启动时就绪，停用状态缩容为零并显示为已停用。
- 部分清单、未知归属或失联节点不会触发误删或双写。
- 正常停止先持久化已停止的 Pod UID，再释放 writer finalizer；finalizer 意外缺失时会在发起删除前补回。
- Pod 对象缺失时自动撤销旧访问并收敛到 stopped，未完成的 create 或 resume 会得到明确失败结果。
- 管理页面的维护停止只对当前 CR 和 Pod 身份生效，重复请求保持幂等，并通过现有资源清单同步到 Gitea。
- 站点停用后的数据删除仍先确认旧写入者停止，再回收 PVC；同名替换或过期页面不能删除新资源。
