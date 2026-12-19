# 实施与测试

## 仓库与代码边界

Codespace 的 Gitea 集成、运行平台和公共协议分别发布。先确定行为属于哪一方，可以避免在多个仓库重复实现权限判断，或为了平台内部调整而修改 Gitea 的公共接口。

| 仓库 | 修改入口 | 设计依据 |
| --- | --- | --- |
| `gitea` 的 `feat-remote-dev` | `models/codespace` 保存业务关系，`services/codespace` 处理授权和状态，Web 与 API 路由负责请求和响应 | [Gitea 服务端](gitea-server.md)、[生命周期](lifecycle.md) |
| `codespace-proto-go` | `proto/codespace/v1` 定义 Gitea 与 Manager 的公共消息和服务 | [ManagerService](rpc-spec.md#managerservice) |
| `codespace` | `internal/cluster` 管理站点和工作负载，`web` 提供管理界面 | [平台数据](data-model.md#平台数据)、[控制面与资源](runtime-platform.md#控制面与资源) |
| `codespace` | `internal/agent`、`devcontainer` 和 `internal/devcontainerruntime` 负责运行环境与容器生命周期 | [Runtime 与持久数据](runtime-platform.md#runtime-与持久数据) |
| `codespace` | `internal/gateway` 和 `internal/cache` 分别处理访问连接和缓存服务，`internal/rpc` 定义组件间通信 | [Gateway 与访问](runtime-platform.md#gateway-与访问)、[缓存](runtime-platform.md#镜像缓存与构建缓存)、[内部协议](rpc-spec.md#componentservice) |
| `codespace` | `internal/webide` 定义通用能力，`providers` 维护各提供方适配 | [Web IDE 交付与启动](runtime-platform.md#web-ide-交付与启动) |

公共协议变更先在协议仓库生成、验证和发布，再由两端引用同一已发布版本。组件内部协议随平台代码一起更新。Gitea 的 PR 分支用于评审上游改动，部署分支的合并历史和迁移顺序由[独立维护说明](../maintenance/self/)记录。

### 实现验收点

- 从公共协议源文件可以生成随模块发布的 Go 代码，Gitea 和 Manager 均能使用该模块构建。
- 集群资源、Agent 任务和 Gateway 连接细节由运行平台处理，Gitea 只依赖公共业务接口。
- 新 Provider 的专有选项由提供方解释，平台使用同一份交付和启动约定。

## 镜像构建与发布

平台、Helm Chart 和 Provider 有不同的更新周期。核心工作流验证平台代码、生成文件、管理界面和最终镜像，并在测试集群运行生命周期场景。发布的 Chart 记录相应平台镜像的摘要，使部署方能选中经过验证的内容。

Provider 按各自工作流验证和发布。核心端到端测试使用行为可控的测试 Provider，便于重复验证平台如何处理启动、访问和恢复；真实编辑器及桌面程序的适配由各提供方验证。构建输入与触发范围以[工作流](https://github.com/ExplodingDragon/gitea-codespace/tree/main/.github/workflows)为准，提供方接入方式见 [Provider 开发指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/providers/DEVELOPMENT.md)。

### 实现验收点

- 从发布的 Chart 能定位本次验证的平台镜像，安装与升级行为符合[部署要求](deployment-requirements.md#镜像缓存与网络)。
- 只修改某个 Provider 时，可以单独验证和发布它；修改共享构建输入时，受影响的工作流均参与验证。
- 平台可用测试 Provider 验证通用行为，实际 Provider 的测试覆盖其特有的配置和启动流程。

## 测试层次

选择能观察到问题的最小测试范围。比如校验授权范围可以用服务测试，验证 Git HTTP 与 Wiki 使用不同权限需要覆盖实际请求，而卷恢复必须经过真实的运行时和存储。这样既能定位失败，也能避免用静态文本断言代替行为验证。

| 要核对的行为 | 验证入口 |
| --- | --- |
| Gitea 权限、数据库事务、页面和 API | 按 Gitea 的 `docs/testing.md` 选择 Make 目标，涉及持久化时验证相应的数据库场景。 |
| 公共消息和生成代码 | 在 `codespace-proto-go` 使用 `make build` 验证协议和生成文件。 |
| 平台后端、管理界面、内部协议和部署清单 | 按[平台开发指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/DEVELOPMENT.md#validate)运行对应检查及测试。 |
| 实际运行时、网络与持久存储 | 在专用集群按 [E2E 指南](https://github.com/ExplodingDragon/gitea-codespace/blob/main/tests/e2e/README.md)选择环境，验证创建、访问、停止、恢复和删除。 |

### 实现验收点

- 权限变更覆盖允许与拒绝的真实请求，生命周期变更覆盖操作重试、过期结果和恢复后的可见状态。
- 验证记录区分已执行的检查和仍需依赖真实环境的场景，失败时能从诊断信息定位对应阶段。

## 真实环境验证

真实环境验证要结合部署方式：Kata 覆盖首次初始化和原块卷重新挂载，Sysbox 覆盖用户映射与文件系统卷，Native 覆盖设备分配与普通用户访问。跨组件改动应覆盖 Manager 切换、访问重新授权或缓存独立运行等受影响场景。目标集群的上线核对见[上线验收](deployment-requirements.md#上线验收)。

平台端到端测试使用可控制的 Gitea 协议服务，验证实际 Manager、Gateway、Agent 和 Kubernetes 资源的协作。它与 Gitea 自身的集成测试互补，真实站点的登录、域名和证书仍需在部署环境中核对。

### 实现验收点

- 受测运行方式能完成创建、访问、停止、恢复和删除；恢复后原数据可读，访问指向新的运行目标。
- 涉及组件切换的场景核对操作执行次数、连接授权和各组件许可，避免只检查 Pod 是否启动。
- 测试结束时仅清理本轮创建的资源，失败时保留必要的诊断信息。
