# GitHub Pages 调研与功能评估

本章说明哪些使用习惯来自 GitHub Pages，以及独立部署的 Gitea Pages 为什么做出不同选择。接口、配置和故障处理以各专题章节为准。

## 网站地址与发布入口

| 参考行为 | Gitea Pages 的选择与原因 |
| --- | --- |
| [用户、组织和项目站点](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) | 沿用所有者子域和项目路径。主页由固定仓库名 `.pages` 识别，因此不同根域的实例可以使用同一个主页仓库。 |
| [从分支发布](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) | GitHub 提供根目录和 `/docs`。Gitea 定期检查分支头，允许指定仓库内的相对目录，适合直接发布已生成的静态文件。 |
| [自定义工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) | 工作流负责构建，Gitea 核对运行身份和成品归属。接入时以 [upload-pages-artifact](https://github.com/actions/upload-pages-artifact) 和 [deploy-pages](https://github.com/actions/deploy-pages) 为协议参考，在实际 Runner 上验证选用的版本。 |

网页和 API 上传是额外的[版本操作](publishing.md#网页与-api-上传)。它与自动发布方式分开，管理员可直接选择外部构建的成品，同时保留原分支的检查进度。三种入口都由 Gitea 保存 TAR.GZ，方便在工作流记录清理后继续恢复版本。

### 实现验收点

- 同一所有者的主页与项目站点可同时访问；在不同实例根域下，主页仓库的选择一致。
- 分支目录和 Actions 成品都能产生可恢复的版本，手动上传后保留自动来源与分支处理进度。

## 公开访问与部署结果

[自定义域名](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site)和 [HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https) 在 Gitea Pages 中由不同角色负责。Gitea 管理域名归属；各实例根据部署环境使用 HTTP、由前置代理提供 HTTPS，或由 Pages 管理证书。源码权限与网站访问分开：私有仓库也能发布公开网站，因此启用时需要管理员明确确认。

多个实例可以共用一个公开地址，也可能在不同时间完成部署。Gitea 接受成品后，Actions 通过[部署状态接口](publishing.md#actions-成品发布)等待各实例确认默认地址。自定义域名可能仍在等待 DNS 或证书，仓库按地址展示进度和失败原因，便于区分内容问题与单个入口故障。

### 实现验收点

- 公开仓库改为私有时关闭站点，管理员确认后可以重新公开网站。
- 默认地址尚有实例待确认时，Actions 能区分成品已提交与网站已发布；仅自定义域名失败时，默认地址可正常发布。
