# Gitea Codespace 总体设计

## 产品边界

Gitea Codespace 为仓库、提交和合并请求提供可停止、恢复和删除的远程开发环境。用户选择运行环境与 Dev Container 配置，Gitea 完成权限确认并建立操作，Manager 再把操作收敛为 Kubernetes 资源和可访问的开发容器。

Gitea 是用户、仓库权限和业务状态的权威来源；Manager 是运行资源的控制面；Dev Container 描述仓库需要的开发环境。明确这三个边界，可以让 Gitea 在不了解 Kubernetes 的情况下完成授权，也让运行平台在不了解 Gitea 内部模型的情况下恢复资源。

### 实现验收点

- 分支、标签、提交和合并请求使用同一创建流程。
- 仓库没有 Dev Container 配置时，用户可以选择可见的命名模板。
- Gitea 页面、模型和 RPC 不包含 Kubernetes、RuntimeClass 或容器网络字段。

## 系统边界

| 组件               | 权威职责                                                      |
| ------------------ | ------------------------------------------------------------- |
| Gitea              | 用户授权、业务状态、操作、运行凭据、日志和访问判定            |
| Manager            | 站点接入、资源控制器、操作协调和状态报告                      |
| Kubernetes         | 调度、命名空间、配额、持久卷、工作负载和 Leader Lease         |
| Codespace Agent    | Runtime Pod 的 PID 1，管理专属 Docker、Dev Container 和访问流 |
| Gateway            | HTTP/WebSocket、SSH、SFTP 和 SSH 端口转发入口                  |
| Image Mirror       | 按允许列表提供可共享的 OCI 镜像和 Feature 拉取缓存             |
| Build Cache        | 按站点和用户隔离的构建结果与 Feature 成品缓存                  |
| codespace-proto-go | Gitea 与 Manager 共享的公共业务协议                           |

```mermaid
flowchart LR
    U[用户] --> G[Gitea]
    U --> I[集群入口]
    I --> W[Gateway]
    W -->|访问授权| M[Manager Leader]
    M <-->|业务操作| G
    M --> K[Kubernetes API]
    K --> P[Runtime Pod]
    P --> A[Agent]
    A --> R[Runtime 内的 Docker 与 BuildKit]
    R --> D[Dev Container]
    A --> V[PVC]
    W -->|短期票据| A
    A -->|OCI Feature| IM[Image Mirror]
    R -->|拉取镜像| IM
    R -->|构建结果| BC[Build Cache]
```

用户流量由 Gateway 直接连接当前 Agent，Manager 只处理控制与授权。Gitea 保存用户意图和结果，Kubernetes 保存运行资源，PVC 保存可恢复的环境数据；进程内状态均可从这些权威来源重建。

### 实现验收点

- 同一操作版本贯穿 Gitea、Codespace 自定义资源和 Agent 任务。
- Gateway 数据流不经过 Manager 转发。
- Manager 签发绑定当前运行目标的短期票据，Gateway 根据 Manager 返回的目标建立连接并转交请求，Agent 最终校验票据签名、身份、路由目标和目标版本。
- Manager 重启后能从 Gitea 与 Kubernetes 恢复协调状态。

## 运行原则

每个 Gitea 站点使用独立命名空间。每个 Runtime Pod 运行专属 Docker，负责构建和启动 Dev Container。环境模板决定隔离方式：Kata 与 Sysbox 选择带相应隔离标签的 RuntimeClass，Native 使用集群默认 CRI。Native 还可以把 Device Plugin 分配的设备通过 CDI 或手动映射传给主 Dev Container，额外的节点路径由管理员单独授权，见[Native 设备设计](runtime-platform.md#native-设备与-cdi)。

恢复时沿用创建时的配置和实例专属 PVC，保持隔离方式、设备配置及工作区、Docker 和 IDE 数据一致。短期凭据和套接字保存在易失目录。Image Mirror 和 Build Cache 只存放可以重新生成的加速数据，因此恢复不依赖远程缓存。

### 实现验收点

- 不同站点的资源、凭据和网络策略位于各自命名空间。
- stop 保留 PVC，resume 使用同一工作区和内部 Docker 数据。
- Runtime Pod 不获得节点容器运行时套接字或 Kubernetes API 凭据。
- Native 的扩展资源由 Kubernetes 分配；设备传递和额外节点路径挂载分别遵循模板中的配置与管理员授权。
- 清空 Image Mirror 或 Build Cache 不影响已有 Codespace 从 PVC 恢复。
