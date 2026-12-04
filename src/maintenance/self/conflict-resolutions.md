# 合并结果与数据库差异审计

## 固定来源与独立业务比较

本轮从 self `098facfe362119127e54aed8faddd0c3caa40914`，先合并 Codespace `6f12ea39b91d8ddb7a4d1f87d53968d8942b9c6d`，再合并 Pages `073411683e3e7f7cfab7b2dd9cf33b73a9ef925f`。两者共同包含主线 `03eb1f82213f95ee67f1e8c760addc12fb96598e`。

同时独立对两个 PR 头执行以下命令，避免仅以 self 自己的结果证明自己正确：

```bash
git merge-tree --write-tree \
  6f12ea39b91d8ddb7a4d1f87d53968d8942b9c6d \
  073411683e3e7f7cfab7b2dd9cf33b73a9ef925f
```

返回原始树 `82154005d99e9864f1c2005d5f86ed743253bd42`，存在冲突，退出码 1 是预期结果。迁移目录由 self 独立安排；其余四个冲突按下节组合。业务冲突解决后的临时比较树为 `f5309f6c676cefe900fb02cd4fb0d6628b2a1c3f`，其中迁移目录仍是原始冲突内容，仅用于排除迁移目录后的业务比较。它与持久保存的 Pages 合并提交 `96cd5ae87f5f9a7258fecf00991d43de86f4b775` 的非迁移文件完全一致。后续审计可以直接使用该合并提交，不依赖本机临时对象。

**实现验收点**

- 固定两个 PR 输入可重建原始合并树，业务冲突按下节得到相同文件。
- self 两个合并的第二父分别是对应 PR 头。
- 持久业务基准与独立组合结果在整个非迁移范围逐文件一致。

## 正常业务冲突的组合依据

| 文件 | 正常组合结果 | 原因 |
| --- | --- | --- |
| `routers/api/v1/api.go` | 保留 Pages 路由；compare 路由继续带 Codespace 令牌检查 | 两个功能共用仓库路由，均需保留 |
| `services/org/org.go` | 保留 Codespace 删除前置检查；可见性函数使用 Pages 时间参数 | 两者分别维护组织删除与发布状态 |
| `services/repository/delete.go` | 外层仓库工作锁，内部 Pages 状态锁；事务中解绑 Codespace 并标记 Pages 删除 | 保留双方锁顺序、事务和资源收尾 |
| `tests/integration/api_admin_test.go` | 请求 limit=50，数量断言均为 33 | 官方 29 项、Codespace 1 项、Pages 3 项 |

实际 self 合并还在归档缓存删除和 Pages 既有改动之间产生冲突：`cmd/dump.go`、`cmd/migrate_storage.go`、`services/doctor/storage.go` 保留 Pages 并接受上游移除归档缓存；仓库设置测试同时保留 Pages 和官方合并队列测试。这四个文件采用最新 Pages PR 已完成的上游组合内容。

**实现验收点**

- 只组合两个 PR 的正常行为，没有新增 self 业务处理。
- 生成文件、依赖、业务测试和配置同样纳入完整非迁移比较。
- 合并后的 Cron 数量与实际注册相符。

## 迁移文件身份处理

第一次合并的重命名追踪将官方 `v370.go` 误关联到历史 Codespace patch1。保留 patch1 原内容，并把官方 `v370.go` 恢复到原位置。当前 `v370_test.go` 属于官方并发字段迁移，保留其原内容；上一轮同名文件曾属于 PR，不能沿用上一轮删除结论。

两个 PR 当前完整 `v377.go` 及 Codespace 配套测试由既有 PR 补丁和 self 升级测试承接。五项 PR 补丁及其测试逐字保持上一版 self 内容；七项新官方迁移的实现、测试和夹具逐字保持上游内容。两次合并保留原有 self 注册列表，后续普通提交只追加 375—381 及对应升级测试。

**实现验收点**

- 官方 `v365`—`v376` 实现和测试与固定主线一致。
- 已发布 `pr-*` 文件与更新前 self 一致。
- 新数据库普通提交只修改 `modelmigration/`。

## 最终可复现检查

```bash
git diff --exit-code \
  96cd5ae87f5f9a7258fecf00991d43de86f4b775 0fa60fbb0f29b94981df4863342130e2eed20497 \
  -- . ':!modelmigration'
git diff --name-status 96cd5ae87f5f9a7258fecf00991d43de86f4b775 0fa60fbb0f29b94981df4863342130e2eed20497
git diff --exit-code 098facfe362119127e54aed8faddd0c3caa40914 0fa60fbb0f29b94981df4863342130e2eed20497 \
  -- 'modelmigration/v29/pr-*'
git diff --exit-code 03eb1f82213f95ee67f1e8c760addc12fb96598e 0fa60fbb0f29b94981df4863342130e2eed20497 \
  -- 'modelmigration/v29/v3*.go' modelmigration/fixtures modelmigration/migrationtest
```

**实现验收点**

- 三项一致性比较均输出为空、退出码 0。
- 普通提交的完整差异仅为迁移注册、迁移边界测试和真实 self 升级测试三个文件。
- 外层维护文档与子模块指针单独提交，不属于内层业务差异。
