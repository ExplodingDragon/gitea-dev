# 工程入口与验证

Gitea 保存仓库选择的内容和配置，独立运行的 Pages 进程负责把内容提供给访客。两端通过[内部接口](communication.md)交换站点信息、TAR.GZ 和部署结果。这样，即使 Gitea 暂时不可用，Pages 仍能从本机读取已经部署的网站。

## 仓库与启动方式

| 位置 | 用途 |
| --- | --- |
| `gitea/` | Pages 的 Gitea 改动在 `feat-pages` 分支维护。外层仓库记录的 `gitea` 提交对应实际部署的 `self`，开发 PR 时要单独选择分支。 |
| `gitea-page/` | 独立 Go 模块 `gitea.dev/page`，程序入口为 `cmd/main.go`。 |
| `src/pages/` | Pages 设计与验收标准，由外层仓库的 `main` 维护。 |

先在 Gitea 管理页面创建实例，把一次性令牌填入 [Pages YAML](data-and-validation.md#gitea-配置pages-yaml-与数据根目录) 的 `gitea.token`。在 `gitea-page/` 执行：

```sh
make build
./bin/gitea-pages --config /etc/gitea-pages/config.yaml
```

共用公开地址时，每个进程分别登记，使用相同的 `pages.root_url` 和各自的令牌、数据目录。若由前置代理提供 HTTPS，选择 `proxy` 并转发原始 Host。代理可以在实例完成部署后再引入流量，因为每个进程都能通过自己的监听地址确认发布结果。

### 实现验收点

- 按上述命令生成可执行文件，实例启动后管理页显示公开地址和最近通信时间。
- 同一公开地址下的两个进程各有实例 ID，单独重启一个进程时另一个仍能提供已部署的网站。

## Gitea 的职责

| 代码位置 | 职责与原因 |
| --- | --- |
| `models/pages` | 管理[五张表](data-and-validation.md#gitea-数据表)及分页、关联查询。以已登记地址的实例为起点关联当前报告，尚未上报的实例也能计入部署进度。 |
| `modules/setting`、`modules/pages` | 读取实例共用的配置，检查归档并通过 Gitea 存储接口访问成品，统一不同发布来源的格式与限额。 |
| `services/pages` | 处理站点、版本、域名与实例。网页、API、Actions 和计划任务共用[版本写入规则](publishing.md)，避免并发操作覆盖新的仓库选择。 |
| `routers`、`templates`、`web_src` | 检查请求权限，解析输入，按[地址和实例](communication.md#仓库与全局管理页面状态)展示结果。单仓库详情按权限补充当前版本，批量仓库查询沿用通用转换逻辑。 |

同步查询先按更新时间与仓库 ID 取一页，再批量读取这一页的仓库、所有者、版本与域名。这样关联表的行数不会改变分页边界，查询次数也不会随一页中的站点数逐项增加。

### 实现验收点

- 分支打包或 Actions 处理期间切换来源、关闭站点或删除仓库，较早任务不能替换当前版本。
- 修改注释或保留策略只影响版本管理；切换当前内容才触发对应的发布更新。
- 两个实例共用地址时，详情中的成功数、Actions 的默认地址结果和旧域名的释放条件都按实例分别核对。

## Pages 的职责

`internal/config` 读取并校验 YAML，`internal/gitea` 负责带凭据的通信。`internal/pages` 将同步和部署分开：同步进度说明哪些变更已经保存到本机，部署结果说明哪些地址可以访问。下载或签发证书较慢时，其他仓库仍能继续同步。

`internal/storage` 管理数据目录、内嵌 etcd 和已安装的内容。部署任务按仓库 ID 读取最新目标，由 `internal/artifact` [检查并展开归档](publishing.md#targz-目录与安全检查)。`internal/certificate` 在 Pages 自管 HTTPS 时负责[证书与 ACME](certificates.md)。HTTP 服务根据本机路由选择内容，入口检查与访客请求使用同一套路由。

### 实现验收点

- 全量分页和补查都完成后才替换本机记录；增量查询中断时保留上次完整处理的游标。
- 同一仓库串行部署，排队期间的多次更新合并处理；重启后能继续尚未完成的任务。
- 下载、展开或监听器检查失败时，原有路由保持有效；默认地址和自定义地址分别确认可用性。

## 验证入口

在工作区根目录执行下列命令。Gitea 的 Make 目标统一处理构建参数和测试环境，Pages 在独立模块内运行自己的检查。

```sh
make -C gitea fmt lint build
make -C gitea test-backend test-frontend
make -C gitea 'test-integration#Pages'
make -C gitea-page format check
GOFLAGS=-race make -C gitea-page test
mdbook build
```

### 实现验收点

- Gitea 完成格式化、静态检查、构建、前后端测试和 Pages 集成测试。
- Pages 完成格式检查、静态检查、全部包的测试和构建，竞态检测通过。
- mdBook 构建成功，目录和章节链接能定位到对应的设计与验收点。
