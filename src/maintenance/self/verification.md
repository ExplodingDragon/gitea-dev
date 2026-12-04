# 验证记录

## 固定来源与环境

本页记录 2026-12-04 的更新，最终 self 为 `0fa60fbb0f29b94981df4863342130e2eed20497`，数据库 382。更新前 self 为 `098facfe36`；Codespace 为 `6f12ea39b9`，Pages 为 `073411683e`，二者共同包含主线 `03eb1f8221`。完整哈希见 [维护总览](README.md)。

环境为 Linux `6.18.63-3-lts`、Go `go1.27.4-X:nodwarf5`、Git `2.56.1`、Node.js `v24.22.3`，仓库使用 pnpm `12.23.0`。所有 Gitea 测试通过 Make 目标运行。数据库使用临时 SQLite 和隔离容器，没有操作部署数据库或 Kubernetes。

**实现验收点**

- 验证结果对应固定输入和最终数据库提交。
- 临时测试库与真实实例分离，外部库只监听本机回环地址。
- 代码交付与真实部署状态分别记录。

## 格式、检查与构建

| Make 目标 | 结果 | 说明 |
| --- | --- | --- |
| `make fmt` | 通过 | 修改的迁移注册与测试格式正确 |
| `make tidy generate-swagger swagger-validate` | 通过 | 依赖及生成文件无新增业务差异 |
| `make checks` | 通过 | 安全扫描输出 No vulnerabilities found |
| `make lint` | 修正测试环境后通过 | Go 0 issues；627 个模板无错误，其余检查通过 |
| `make build`、`make -W main.go build` | 通过 | 最终显式重建，版本为 29.0.0+dev-633-g0fa60fbb0f |

第一次 lint-shell 因本机 Podman 默认 pasta 网络依赖的 TUN 设备不可用而无法启动。通过临时容器启动适配脚本仅为 ShellCheck 添加 `--network=none`，随后完整重跑 `make lint CONTAINER_RUNTIME=/tmp/gitea-self382-audit.MqsvKh/container-no-network`，退出 0。该适配只在临时目录，仓库脚本与业务代码不变。

**实现验收点**

- 准备、完整 lint 和最终构建日志分别为 `/tmp/gitea-self382-prepare.log`、`/tmp/gitea-self382-lint-final.log`、`/tmp/gitea-self382-build-final.log`。
- 格式化、依赖整理和生成操作没有改变非迁移业务基准。
- 本轮安全扫描结果按实际输出记录，不沿用上一轮依赖警告。

## 功能与迁移测试

| Make 目标 | 结果 | 覆盖 |
| --- | --- | --- |
| `make test-backend` | 通过 | 完整后端单元测试 |
| `make test-frontend` | 通过 | 121 个文件、408 项测试 |
| `make test-migration` | 通过 | 历史集成迁移、全部逐项迁移及 self 完整升级 |
| `make test-integration` | 完整执行，1 个顶层测试失败 | 仅下述既有归档长度断言及其 GitHubStyle 子测试 |
| `make test-e2e` | 通过 | Chromium、Firefox、WebKit 共 240 项通过、6 项跳过 |

self 直接验证 375 → 382、374 → 382、372 → 382，以及 382 重复启动。375 测试在旧库中写入 Codespace 实例、各类凭据、个人密钥、Manager、权限、SSH 公钥、日志和全部 Pages 表记录，核对升级与重启后的行值、列名和索引。另验证新增字段默认值、既有 Actions 并发表达式保留、Runner 令牌作用域、新表建立和旧归档表删除。历史 patch4 清理、失败重试测试仍执行；官方原测试覆盖长字符串和包签名修复。

集成套件中 `TestAPIDownloadArchive` 及其 `GitHubStyle` 子测试仍有既有长度差异：期望 tar.gz 266 字节，本机生成 264。直接运行原始夹具仓库的 `git archive --format=tar.gz --prefix=repo1/ master` 同样为 264 字节，归档可正常列出 `repo1/README.md`。这个复现不经过 Gitea 和两个 PR；本轮保留官方实现与断言，记录环境差异。

浏览器测试通过仓库 Make 目标和已有临时 `/tmp/gitea-playwright-runtime` 适配运行：使用本机已有 Ubuntu Playwright 1.64.1 镜像提供系统依赖，挂载缓存中的新版浏览器，容器运行的 Playwright 服务版本仍为仓库要求的 1.65.1。仓库 Playwright 版本和测试未改动。

完整主命令最终退出 2：首轮 Shell 检查的网络问题已重跑解决，集成测试保留上述归档断言失败；主命令末尾默认浏览器方式还在拉取镜像时，独立浏览器完整套件已经通过，因此停止了重复的镜像拉取。浏览器结论以独立 Make 命令的 240 通过、6 跳过为准。

**实现验收点**

- 完整主命令为 `make -k checks lint build test-backend test-frontend test-migration test-integration test-e2e`，日志为 `/tmp/gitea-self382-validation.log`。
- 集成结果如实区分失败与通过，不把既有环境断言标为通过。
- 独立浏览器命令为 `make test-e2e CONTAINER_RUNTIME=/tmp/gitea-playwright-runtime`，日志为 `/tmp/gitea-self382-e2e.log`，退出 0。
- 本轮未执行真实 Codespace 集群生命周期验证。

## 四种数据库迁移验证

各数据库均执行：

```bash
make migrations.individual.test \
  MIGRATE_TEST_PACKAGES='gitea.dev/modelmigration gitea.dev/modelmigration/v29' \
  GOTEST_FLAGS='-timeout 40m -count=1'
```

外部库分别指定 `GITEA_TEST_DATABASE` 与对应 `TEST_*` 连接变量；禁用测试缓存，以确保真实执行。

| 数据库 | 结果 | 日志 |
| --- | --- | --- |
| SQLite，仓库默认驱动 | 通过 | `/tmp/gitea-self382-sqlite.log` |
| PostgreSQL 17.12 | 通过 | `/tmp/gitea-self382-pg.log` |
| MySQL 8.4.13 | 通过 | `/tmp/gitea-self382-mysql.log` |
| SQL Server 2019 | 通过 | `/tmp/gitea-self382-mssql.log` |

容器网络因本机 TUN 不可用改用 host 网络，各数据库显式仅绑定 `127.0.0.1`，端口分别为 54382、33082、14382。已核对监听范围，验证后停止并自动删除三个本轮临时容器和测试数据。四库结果指迁移测试；完整业务集成套件使用 SQLite。

**实现验收点**

- 四库迁移命令退出码均为 0。
- SQLite 视图依赖故障测试在其他数据库按原规则跳过。
- 临时库已清理，没有修改线上连接或数据。

## 差异与文档闭环

最终提交与持久正常业务基准 `96cd5ae87f5f9a7258fecf00991d43de86f4b775` 比较，整个 `modelmigration/` 以外差异为空；普通提交仅改迁移注册、边界测试和 self 升级测试三个文件。独立两个 PR 合并比较、官方文件及夹具比较、历史 PR 补丁比较均一致，命令和冲突理由见 [差异审计](conflict-resolutions.md)。

本轮更新现有维护说明、历史补丁中的当前来源、兼容性矩阵、目录及 AGENTS，替换过时的当前版本叙述；保留仍有用途的历史补丁文档。`mdbook build` 通过，mdbook-mermaid 的版本提示不影响输出。`/tmp/todo-mi.md` 本次不存在，因此按仓库设计的实现验收点逐项核对。

**实现验收点**

- 两个 PR 第二父、共同主线祖先、七项追加迁移和四库升级结果与文档一致。
- `git diff --check`、非迁移差异审计和 mdBook 构建通过。
- 内层先推送，外层随后只提交 gitea 指针、self 维护文档、目录和 AGENTS。
- 现有外层 `codespace` 指针及 `src/codespace/runtime-platform.md` 改动原样保留。
