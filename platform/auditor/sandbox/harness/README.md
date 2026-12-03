# 驱动脚本（harness）

`run_in_sandbox.sh` 把这个目录只读挂载到容器里的 `/harness`。这里放“怎样在断网容器里调用被审项目自己的代码”的脚本：只调用被审项目自己的函数或命令，给它假数据（隐私数据里埋一个暗记），结果写到 `/work`，模型请求一律走 `127.0.0.1:8000`（经 `sockfwd.py` 和宿主机上的录制桩），之后在回执里查暗记。

```bash
bash platform/auditor/sandbox/run_in_sandbox.sh 运行名 /path/to/被审仓库 python -I /harness/你的驱动.py
```

驱动脚本针对具体的被审项目编写。公开仓库不附带针对真实项目的驱动，以免指认不具名的被审项目；也可以用 `SHIJINSHI_SANDBOX_HARNESS` 指向别处的驱动目录。
