# Gitea Codespace 总体设计

Gitea Codespace 让用户从仓库的分支、标签、提交或合并请求创建远程开发环境。用户在 Gitea 确认代码来源和权限，通过 Web IDE 或 SSH 工作，停止后可以从原工作区恢复。

## 产品边界

[Gitea 服务端](gitea-server.md)决定谁可以创建、管理和访问环境。[运行平台](runtime-platform.md)负责选择运行资源、准备 Dev Container 和接入用户连接。仓库或命名模板中的 Dev Container 配置描述开发环境，管理员提供的环境模板决定它在哪里、以什么方式运行。两种模板解决不同问题：同一份项目配置可以使用不同的计算资源，Gitea 也无需管理 Kubernetes 对象。

[生命周期](lifecycle.md)说明操作如何完成和重试，[数据模型](data-model.md)说明各方保存什么以及重启后如何恢复，[RPC 接口](rpc-spec.md)说明进程间如何交换这些信息。部署前先核对[部署要求](deployment-requirements.md)，开发和验证从[实施与测试](implementation.md)进入。

### 实现验收点

- 不同代码入口使用同一确认流程，创建时锁定用户确认的提交。
- 没有仓库配置时可选择可见的命名模板；运行环境由用户单独确认。
- Gitea 根据 Manager 声明的环境标签提供选项，集群资源由平台管理。

## 系统边界

```mermaid
flowchart LR
    U[用户] -->|创建和管理| G[Gitea]
    U -->|浏览器或 SSH| W[Gateway]
    M[Manager] -->|领取操作、上报结果、校验权限| G
    M -->|管理运行资源| K[Kubernetes API]
    K --> P[Runtime Pod]
    P --> A[Agent]
    A -->|控制流| M
    W -->|申请授权和访问票据| M
    W -->|转发用户连接| A
    A --> R[专属 Docker 与 BuildKit]
    R --> D[Dev Container]
    A --> V[工作区 PVC]
    A -->|拉取 Feature| IM[Image Mirror]
    R -->|拉取镜像| IM
    R -->|复用构建结果| BC[Build Cache]
```

Manager 主动向 Gitea 领取操作并报告进度。Agent 在 Runtime Pod 内管理专属 Docker 和开发容器。Gateway 向 Manager 取得与当前目标绑定的短期票据，再直接连接 Agent。这样 Manager 可以参与授权，而终端、文件传输和 WebSocket 数据无需经过 Manager 或 Gitea 中转。

### 实现验收点

- Gitea、Manager 和 Agent 能按实例与操作版本对应同一次启动。
- Agent 核对票据对应的运行实例、Pod、访问目标及能力后才建立连接。
- Manager 切换后能依据 Gitea 的操作记录和 Kubernetes 资源继续处理任务。

## 运行原则

每个接入站点使用独立的工作区命名空间。Gateway 和两类缓存组件在管理命名空间运行，站点按需引用。Kata 和 Sysbox 使用对应的 RuntimeClass；Native 使用集群默认容器运行时，适合需要直接使用设备的可信工作负载。设备与节点路径的授权范围见 [Native 设备与 CDI](runtime-platform.md#native-设备与-cdi)。

工作区 PVC 保存恢复所需的用户数据。Image Mirror 按配置缓存上游镜像和 Feature，Build Cache 按站点与用户隔离构建结果。两者各自可选，既不代替工作区存储，也不保证断网时能取得所有依赖。

### 实现验收点

- 两个站点即使使用相同的 Gitea 数字 ID，也能分别定位各自的工作区和访问入口。
- 停止后保留工作区卷，恢复时重新使用原卷和实例配置。
- 关闭构建缓存仍可使用拉取缓存；缓存未命中时能在上游可达且有权访问的条件下拉取或构建。
