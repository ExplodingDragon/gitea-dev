# 数据模型与运行配置

Gitea 保存用户选择的版本、站点配置和各实例最近的部署结果。Pages 保存本机提供服务和重试所需的状态。两端都以仓库 ID 标识站点，因此改名和转移无需搬迁成品。

## Gitea 数据表

五张表分别记录站点、版本、实例、域名和部署结果。版本历史用于恢复内容，而仓库页面只需要各实例对当前目标的最近一次确认，因此两者分别保存。

### `pages_site`

每行对应一个曾配置过 Pages 的仓库，`repo_id` 是站点身份。

| 字段 | 含义 |
| --- | --- |
| `repo_id` | 仓库 ID，主键。 |
| `deleted`、`enabled` | 删除标记和当前启用状态。 |
| `source_type`、`source_branch`、`source_path` | 站点使用 `artifact` 或 `branch` 及相应配置；仓库删除后清空来源。 |
| `source_commit_id`、`source_next_check_unix`、`source_error_code` | 分支来源的已处理提交、下次检查时间和最近错误。 |
| `current_version_id` | 当前内容版本 ID；`0` 表示当前没有选择可部署内容。 |
| `version_retention_count` | 后台任务自动保留的最新版本数量，默认 10，范围 1 到 100。 |
| `pages_updated_unix_nano` | 站点当前状态更新时间和同步分页依据；切换当前版本会推进此时间。 |

当前摘要和首次来源由版本记录取得。调整保留数量只影响历史清理，因此保持站点同步时间不变。仓库删除后仍保留原 ID 和删除时间，供失联的实例恢复后撤销旧路由。

### `pages_version`

每行对应一个已通过检查并完整写入 Gitea 存储 的 TAR.GZ。版本在同一仓库内按摘要去重；内容身份和首次来源保持不变，用户可以修改用于管理历史的注释和长期保留标记。

| 字段 | 含义 |
| --- | --- |
| `id` | 版本 ID，主键。 |
| `repo_id` | 所属仓库 ID，与摘要组成唯一约束。 |
| `tar_gz_sha256` | 完整 TAR.GZ 的 SHA-256，与 `repo_id` 组成唯一约束。 |
| `origin_type` | 首次创建该版本的 `upload`、`branch` 或 `actions` 来源。 |
| `origin_action_run_id` | 首次来源为 Actions 时的运行 ID，其他来源为 `0`。 |
| `comment` | 可选的单行说明，首尾空白清理后最多 255 个 Unicode 字符。 |
| `keep_forever` | 是否在自动清理时长期保留；显式删除仍然有效。 |
| `created_unix` | 版本首次创建时间。 |

### `pages_instance`

每行对应一个全局管理员登记的 Pages 实例。

| 字段 | 含义 |
| --- | --- |
| `id` | 实例 ID。 |
| `root_url`、`root_updated_unix_nano` | 实例注册的公开根地址及其 Gitea 更新时间；多个实例可以登记同一根地址。 |
| `last_communication_unix` | 当前凭据最近一次通过认证访问 Gitea 的时间；`0` 表示尚未通信。 |
| `token_hash` | 实例通信凭据的 SHA-256，Gitea 不保存明文。 |

### `pages_domain`

每行对应一个自定义域名绑定。`host` 规范化后全局唯一；业务 TXT 结果由 Gitea 维护，Pages 进行本机复查。

| 字段 | 含义 |
| --- | --- |
| `id`、`repo_id`、`host` | 绑定身份、所属站点和规范化 Host。 |
| `txt_token`、`txt_result` | 业务 TXT 期望值和最近结果。 |
| `state` | `pending`、`active` 或 `releasing`。 |
| `txt_last_success_unix_nano`、`txt_last_check_unix` | 最近成功时间和最近一次 Gitea 实际查询时间；后者为 `0` 表示等待首次查询。 |
| `created_unix_nano` | 创建时间。 |

### `pages_instance_site`

每行保存一个实例对一个站点最后一次被 Gitea 接受的结果。这个表用于判断当前网站状态，新的结果覆盖同一实例和站点的旧结果。

| 字段 | 含义 |
| --- | --- |
| `instance_id`、`repo_id` | 联合主键。 |
| `applied_pages_updated_unix_nano` | 实例处理的站点时间。 |
| `applied_root_updated_unix_nano` | 实例处理的根地址时间。 |
| `applied_require_gitea_txt_record` | 实例处理自定义域名时使用的业务 TXT 要求。 |
| `config_applied` | 当前站点配置是否已在本机落实。 |
| `actual_tar_gz_sha256` | 本机实际安装的成品摘要。 |
| `default_published`、`custom_published` | 默认地址和自定义地址是否发布。 |
| `error_code` | 当前稳定错误码。 |

Gitea 接收结果时通过 `current_version_id` 解析当前摘要，并核对站点时间、实例根地址时间和适用的业务 TXT 要求。旧结果返回 `state_changed`，使较早部署的结果不会覆盖当前状态。

字段名以 `_unix` 结尾的时间按秒保存，`_unix_nano` 按纳秒保存。后者用于区分短时间内的连续更新。[同步和结果核对](communication.md)使用站点及实例根地址的更新时间，管理页面的最近通信时间只供运维参考。

### 实现验收点

- 同一仓库重复提交相同摘要时复用版本，保留首次来源、创建时间、注释和长期保留标记。
- 版本与当前指针在同一事务中提交。修改注释、长期保留标记或保留数量时，站点同步时间保持不变。
- 同一公开地址下的两个实例各有独立的凭据、通信时间和站点结果。切换当前版本后，旧结果不能表示新版本已发布。
- 删除仓库后按原仓库 ID 保留删除记录，旧版本引用随仓库事务清除。

## Pages 本地状态与主动部署

一个进程独占一个数据根目录。进程内嵌单节点 etcd，通过进程内接口访问。站点较大时文件数量和体积远高于管理信息，因此网站内容保存在文件系统中，etcd 只记录以下状态：

- 实例登记信息、同步游标、归档限额和业务 TXT 要求；
- 按仓库 ID 保存的目标站点、已安装摘要、路由和发布结果、待确认报告及本机 TXT 检查结果；
- 自管 HTTPS 使用的证书、私钥、ACME 账户和重试信息。

启动时清理临时工作目录，检查已安装的内容并恢复可用路由。同步将站点保存后，按仓库 ID 通知部署队列。工作线程执行时读取最新目标，同一仓库串行处理；排队期间的通知合并，执行期间收到更新则在完成后再处理一次。不同仓库可以并行部署。

队列达到上限时，待处理的目标仍在 etcd 中。首次成功同步后、队列满时以及每五分钟，后台按页扫描未完成的站点并继续安排部署。这样无需让同步等待每个站点下载和展开完成。同步中断与本地损坏分别按[同步协议](communication.md#当前状态同步)和[故障恢复流程](lifecycle.md#失联重建与永久故障)处理。

### 实现验收点

- 同一目录只允许一个进程运行。正常重启后，已安装的内容可以在 Gitea 暂时不可用时继续服务。
- 同一仓库在部署期间连续更新，最终生效的是最新目标；单个站点失败时其他仓库仍可部署。
- 队列满或进程重启后，保存到本机但尚未部署的站点可通过扫描继续处理。

## Gitea 配置、Pages YAML 与数据根目录

Gitea 从 `app.ini` 的 `[pages]` 读取发布资源限制和域名所有权要求，从 `[storage.pages]` 读取成品存储。资源限制由所有接收入口、分支打包和 Pages 实例部署共同使用；存储复用 Gitea 的存储接口，因此本地、MinIO 和其他已支持后端使用同一套版本代码。

| `[pages]` 配置 | 默认值 | 作用与原因 |
| --- | --- | --- |
| `MAX_TAR_GZ_SIZE` | `100MiB` | 成品压缩大小上限。 |
| `MAX_SITE_SIZE` | `512MiB` | 展开后全部普通文件总大小上限。 |
| `MAX_FILE_SIZE` | `100MiB` | 单个普通文件大小上限。 |
| `MAX_ENTRIES` | `10000` | TAR 条目数上限。 |
| `BRANCH_SOURCE_BATCH_SIZE` | `50` | 每次分支来源任务处理的仓库数。 |
| `DOMAIN_VERIFICATION_BATCH_SIZE` | `100` | 每次业务 TXT 任务处理的域名数。 |
| `DOMAIN_VERIFICATION_INTERVAL` | `15m` | 同一域名两次 Gitea TXT 查询的最短间隔，范围 `1m` 到 `24h`。 |
| `REQUIRE_GITEA_TXT_RECORD` | `true` | 控制 Gitea 和 Pages 是否要求业务 TXT。 |
| `DNS_RESOLVER` | 空 | Gitea 业务 TXT 使用的递归 DNS；空值使用系统解析器。 |

`[storage.pages]` 没有独立配置时继承 `[storage]`。本地默认目录为 `APP_DATA_PATH` 下的 `pages/`，MinIO 默认前缀为 `pages/`。Pages 实例始终通过 Gitea 的鉴权接口下载 TAR.GZ，不读取存储后端配置或凭据。

`[cron.update_pages_branch_sources]` 和 `[cron.verify_pages_domains]` 默认每分钟运行，批量大小均为 1 到 500。域名任务只处理到达复查时间的记录，因此任务频率和单个域名的查询间隔可以不同。`[cron.cleanup_pages]` 默认每天午夜运行，按[仓库保留策略](publishing.md#targz-保存版本保留与对象路径)清理历史版本。三个任务默认启用，启动时也会运行一次，调度间隔至少为一分钟。

Pages 使用 `gitea-pages --config <path>` 读取一个 YAML 文件。解析器检查未知字段，并要求文件只有一个 YAML 文档。配置按职责分组：

| YAML 字段 | 默认值 | 作用 |
| --- | --- | --- |
| `gitea.url` | 必填 | Gitea HTTP 或 HTTPS 根地址，可指定端口，路径为 `/`。 |
| `gitea.token` | 必填 | 当前登记实例的通信凭据。 |
| `pages.root_url` | 必填 | 向 Gitea 登记的公开 HTTP 或 HTTPS 根地址，省略端口。国际化域名转为 ASCII，根路径末尾的 `/` 统一省略。 |
| `pages.data_root` | 必填 | 内嵌 etcd、网站内容、工作目录和进程锁的绝对根目录。 |
| `pages.custom_root` | 空 | 自定义平台资源绝对目录。 |
| `server.http_listen` | 必填 | 内置 HTTP 监听地址。 |
| `server.https.mode` | 必填 | `disabled`、`proxy` 或 `pages`。 |
| `server.https.listen` | `pages` 模式必填 | 内置 HTTPS 监听地址。 |
| `server.https.certificate_root` | 空 | 运维证书绝对目录，与数据根目录分离。 |
| `server.https.acme.directory_url` | 空 | ACME directory 地址。 |
| `server.https.acme.email` | 空 | ACME 联系邮箱，启用 ACME 时必填。 |
| `server.https.acme.eab.kid`、`server.https.acme.eab.hmac_key` | 空 | 成对提供的 EAB 标识与 base64url 密钥。 |
| `server.https.acme.dns01.resolver` | 业务 TXT 解析器 | lego 的权威区查找与传播检查解析器。 |
| `server.https.acme.dns01.provider` | 空 | 为实例默认根域和通配符证书选择的 lego 服务商代码。 |
| `server.https.acme.dns01.parameters` | 空 | 按所选 lego 服务商文档命名的字符串参数。 |
| `server.https.acme.http01.probe_addresses` | 空 | 自定义域名 HTTP-01 预检查使用的 IP:端口列表。 |
| `sync.interval` | `1m` | 增量同步周期，最短一分钟。 |
| `sync.deploy_timeout` | `10m` | 单个部署的最长时间。 |
| `sync.queue_size` | `32` | 有界部署队列容量。 |
| `sync.concurrency` | `2` | 并行部署任务数。 |
| `storage.etcd_quota_bytes` | `2147483648` | 内嵌 etcd 配额，最小 64 MiB。 |
| `domains.resolver` | 系统解析器 | Pages 本机业务 TXT 的递归 DNS。 |
| `domains.refresh_interval` | `15m` | 本机 TXT 缓存与复查周期，范围 `1m` 到 `24h`。 |

`disabled` 使用 HTTP 根地址；`proxy` 和 `pages` 使用 HTTPS 根地址。只有 `pages` 模式配置本机 HTTPS 监听地址、运维证书或 ACME，因为前置代理模式的 TLS 由代理负责。启动时校验模式与字段的组合，证书目录布局和签发条件见[证书管理与部署](certificates.md)。

`pages.custom_root` 中的路径直接覆盖内置平台资源：

```text
<custom-root>/index.html
<custom-root>/errors/404.html
<custom-root>/assets/**
```

启动时检查根目录、常规文件、相对路径、文件数量和总大小。自定义资源最多 1,000 个文件、总计 16 MiB。

数据根目录包含：

```text
<data-root>/etcd/                         内嵌 etcd
<data-root>/sites/<repo-id>/content-*     按摘要保存的已检查内容
<data-root>/work/                         下载和展开临时文件
<data-root>/pages.lock                    进程锁
```

配置文件、运维证书和自定义资源分别由运维维护，与数据根目录分开存放，便于[重建实例](lifecycle.md#失联重建与永久故障)时保留这些输入。

### 实现验收点

- 配置无效时，启动错误能定位到对应字段。两个进程共用公开根地址时，各自使用独立的令牌和数据目录。
- Gitea 各发布入口和 Pages 部署使用同一组[归档限额](publishing.md#targz-目录与安全检查)。切换本地存储或 MinIO 后，实例仍通过同一鉴权接口下载。
- 分支打包、TXT 校验和历史清理分别按各自的调度执行；每个仓库按自己的保留数量清理版本。
- 自定义平台首页、404 页面和资源在启动后生效。超出数量或大小限制时，启动检查给出错误。
