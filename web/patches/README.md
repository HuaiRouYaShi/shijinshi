# 图片解析依赖修补

`image-size@2.0.2.patch` 为本项目维护的边界校验补丁，通过 `pnpm-workspace.yaml` 的 `patchedDependencies` 安装。不要只复制 `package.json` 而遗漏补丁或锁文件。

2026年9月8日核对时，npm没有发布2.0.3，以下官方公告的修复版本均为 None：

- [ICNS零长度记录死循环](https://github.com/advisories/GHSA-w3rx-r6r6-pgpr)
- [HEIF和JXL零长度数据块死循环](https://github.com/advisories/GHSA-5p2g-fcmc-qvqq)

本地补丁拒绝不足8字节的图片块和零长度ICNS记录，并校验ICNS记录不超过声明的文件范围。修改覆盖发行包的CJS、ESM及各格式入口；采用严格拒绝策略，不解析零长度或扩展长度图片块。它仅处理上述已知死循环，不等于对全部图片格式的安全认证。

`tests/image-parser.test.mjs` 在带超时的独立进程中检查三个异常样本、CJS/ESM入口，以及项目正常PNG、WebP。补丁前ICNS样本耗尽子进程内存；补丁后全部在截止时间内拒绝，正常图片可以读取。完整验证使用 `pnpm check`。

依赖审计仍会按2.0.2版本列出两条告警；本项目没有隐藏或忽略这些告警。后续上游发布修复后，应移除本地补丁、升级依赖并重新执行上述回归。
