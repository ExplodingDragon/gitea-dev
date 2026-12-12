Adds public repository sites served by [gitea-pages](https://github.com/ExplodingDragon/gitea-pages). Publish a branch directory, an Actions artifact, or a TAR.GZ upload. Keep, annotate, restore, or delete versions independently of the source. A `.pages` repository serves the owner homepage.

Each instance deploys locally so sites can stay online during a Gitea outage. Instances can share a public URL behind a proxy. Deployment details group results by address and identify which instance needs attention. Gitea verifies custom domains by TXT by default.

Sites are public even with private source code. Making a repository private disables its site until an administrator enables it again.

| Before | After |
| --- | --- |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-versions-before.png?v=20261213" alt="Deployment details · Before" width="320"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-versions.png?v=20261213" alt="Deployment details · After" width="264"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-list-before.png?v=20261213" alt="Versions · Before" width="438"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-list.png?v=20261213" alt="Versions · After" width="438"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-settings-before.png?v=20261213" alt="Settings · Before" width="438"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-settings.png?v=20261213" alt="Settings · After" width="438"> |
| <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-instances-before.png?v=20261213" alt="Instances · Before" width="436"> | <img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-instances.png?v=20261213" alt="Instances · After" width="436"> |

<img src="https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-version-edit.png?v=20261213" alt="Edit version" width="326">

[Actions workflow](https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/page/pages-actions.png)

Related: https://github.com/go-gitea/gitea/issues/302, https://github.com/go-gitea/gitea/issues/23521, https://github.com/go-gitea/gitea/issues/28907

Assisted-by: Codex:GPT-6
