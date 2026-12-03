import { spawn } from "node:child_process";

const cancelled = () => new Error("执行已取消或超时，不能记为通过");

/** A cancelled request owns its process group until forced cleanup has run. */
export function executeLocal(command, args, res, { cwd, timeout = 60000, inputJSON, terminateGraceMs = 750, pdfFont } = {}) {
  if (res.destroyed || res.writableEnded) return Promise.reject(cancelled());
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|LANG|LC_ALL|TMPDIR|SYSTEMROOT|VIRTUAL_ENV|SHIJINSHI_PDF_FONT)$/.test(k)));
    if (pdfFont) env.SHIJINSHI_PDF_FONT = pdfFont;
    const grouped = process.platform !== "win32";
    const child = spawn(command, args, { cwd, env, detached: grouped, stdio: [inputJSON === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    let bytes = 0, stopped = false, closed = false, forced = false, settled = false, escalation;
    const signal = (name) => {
      try { if (grouped && child.pid) process.kill(-child.pid, name); else child.kill(name); } catch (error) { if (error.code !== "ESRCH") child.kill(name); }
    };
    const finish = (error, code) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearTimeout(escalation); res.removeListener("close", disconnected);
      if (error) reject(error); else resolve(code);
    };
    const stop = () => {
      if (stopped || settled) return;
      stopped = true; signal("SIGTERM");
      // Also reap descendants if the launcher exits before a child releases its pipes.
      escalation = setTimeout(() => { forced = true; signal("SIGKILL"); if (closed) finish(cancelled()); }, terminateGraceMs);
    };
    const timer = setTimeout(stop, timeout);
    const disconnected = () => { if (!res.writableEnded) stop(); };
    res.on("close", disconnected);
    if (res.destroyed) stop();
    if (inputJSON !== undefined) { child.stdin.on("error", () => {}); child.stdin.end(inputJSON); }
    for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { bytes += data.length; if (bytes > 2000000) stop(); });
    child.on("error", () => finish(new Error("本地执行器启动失败，请检查 Python 路径及依赖")));
    child.on("close", code => { closed = true; if (!stopped) finish(null, code); else if (forced) finish(cancelled()); });
  });
}
