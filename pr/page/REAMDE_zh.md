通过独立部署的 [gitea-pages](https://github.com/ExplodingDragon/gitea-pages) 提供公开的仓库网站。可以发布分支目录、Actions 成品或上传的 TAR.GZ，按需保留、注释、恢复和删除版本。名为 `.pages` 的仓库提供所有者主页。

每个实例都在本机部署网站，Gitea 暂时不可用时仍可提供访问。多个实例可在代理后共用一个公开地址。部署详情按地址汇总结果，并指出具体哪个实例需要处理。Gitea 默认通过 TXT 记录验证自定义域名。

即使源码来自私有仓库，网站也公开可见。公开仓库转为私有时，站点会关闭，直到管理员重新启用。

| 调整前 | 调整后 |
| --- | --- |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-versions-before.png?v=20261213" alt="部署详情 · 调整前" width="320"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-versions.png?v=20261213" alt="部署详情 · 调整后" width="264"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-list-before.png?v=20261213" alt="版本列表 · 调整前" width="438"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-list.png?v=20261213" alt="版本列表 · 调整后" width="438"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-settings-before.png?v=20261213" alt="仓库设置 · 调整前" width="438"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-settings.png?v=20261213" alt="仓库设置 · 调整后" width="438"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-instances-before.png?v=20261213" alt="实例管理 · 调整前" width="436"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-instances.png?v=20261213" alt="实例管理 · 调整后" width="436"> |

<img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-version-edit.png?v=20261213" alt="编辑版本" width="326">

[Actions 发布工作流](https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-actions.png)

相关问题：https://github.com/go-gitea/gitea/issues/302, https://github.com/go-gitea/gitea/issues/23521, https://github.com/go-gitea/gitea/issues/28907

Assisted-by: Codex:GPT-6
