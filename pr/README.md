Create a Codespace from a branch, tag, commit, or pull request and work in a Web IDE or over SSH. Users can review repository access and secrets before starting, follow logs, and stop or resume their workspace from Gitea.

Gitea manages permissions and lifecycle state. A separately deployed [Codespace Manager](https://github.com/ExplodingDragon/gitea-codespace) runs the Dev Container, keeping cluster configuration outside Gitea.

![Creation review](https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/codespace-create.png)
![Manager administration](https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/codespace-managers.png)
![Web IDE](https://raw.githubusercontent.com/ExplodingDragon/gitea-dev/main/pr/codespace-web-ide.png)

Fixes: https://github.com/go-gitea/gitea/issues/27766
Fixes: https://github.com/go-gitea/gitea/issues/33904

Assisted-by: Codex:GPT-5
