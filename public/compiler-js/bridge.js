/*
 * bridge.js —— 浏览器内 clang 编排层（classic script，挂 self.CPBridge）。
 *
 * 改编自 cppstudio-io/wasm-clang-runtime v0.1.0 的 src/compiler-bridge.js 与
 * src/error-parser.js（Apache-2.0），上游血统为 binji/wasm-clang
 * （Apache-2.0，WebAssembly Community Group participants）。本站改动：
 *   - 诊断解析内联（上游是独立 ESM 模块，worker 里走 importScripts）
 *   - host_read 重写为「预喂 stdin → 耗尽后 SAB 交互阻塞读」，支持刷题
 *     的交互式输入；同时修掉 Latin-1 单字节写入（stdin 走 UTF-8）
 *   - 新增 syntaxCheck（-fsyntax-only 实时诊断）与 codeComplete
 *     （-code-completion-at）两个编排入口
 *
 * 协议约定：worker 侧先 eval shared.js 取回 {API, MemFS}，把本文件挂到
 * self.CPBridge，再以 createClangApi({APIClass, MemFS, ...}) 创建实例。
 * 注意：MemFS 的 stdin 补丁必须打在原型上、且先于 new API() —— emscripten
 * 导入表在 MemFS 构造时即 bind 固化，事后改实例方法无效。
 */
(function () {
  'use strict';

  const ANSI_RE = /\x1b\[[0-9;]*m/g;
  const DIAG_RE = /^([^\s][^:]*):(\d+):(\d+): (fatal error|error|warning|note|remark): (.*)$/;

  /** clang 文本诊断 → 结构化数组（非诊断行忽略）。 */
  function parseClangDiagnostics(text) {
    const clean = String(text ?? '').replace(ANSI_RE, '');
    const diags = [];
    for (const rawLine of clean.split('\n')) {
      const line = rawLine.trim();
      const m = DIAG_RE.exec(line);
      if (!m) {
        const error = /^(?:clang: )?(?:fatal )?error: (.+)$/.exec(line);
        if (error) diags.push({ file: 'clang', line: 1, col: 1, severity: 'error', message: error[1] });
        continue;
      }
      diags.push({
        file: m[1],
        line: Number(m[2]),
        col: Number(m[3]),
        severity: m[4] === 'fatal error' ? 'error' : m[4],
        message: m[5],
      });
    }
    return diags;
  }

  function hasErrors(diags) {
    return diags.some((d) => d.severity === 'error');
  }

  function editorColumn(text, byteColumn) {
    let col = 0;
    let bytes = 1;
    while (col < text.length && bytes < byteColumn) {
      const point = text.codePointAt(col);
      bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
      col += point < 0x10000 ? 1 : 2;
    }
    return col;
  }

  function editorDiagnostics(all, input, contents) {
    if (!all.length) return [];
    const lines = contents.split(/\r\n?|\n/);
    const diagnostics = [];
    let headerError = null;
    for (const diagnostic of all) {
      if (diagnostic.severity !== 'note') headerError = null;
      if (diagnostic.file !== input && diagnostic.file !== `/${input}`) {
        if (diagnostic.severity === 'error') headerError = diagnostic;
        continue;
      }
      const text = lines[diagnostic.line - 1] ?? '';
      const col = editorColumn(text, diagnostic.col);
      const token = /^[\p{ID_Continue}]+|^./u.exec(text.slice(col));
      const marker = { ...diagnostic, col, endCol: col + (token?.[0].length ?? 1) };
      if (headerError) {
        marker.severity = 'error';
        marker.message = `${headerError.message}\n${diagnostic.message}`;
        headerError = null;
      }
      diagnostics.push(marker);
    }
    if (!hasErrors(diagnostics) && hasErrors(all)) {
      const first = all.find((diagnostic) => diagnostic.severity === 'error');
      diagnostics.push({ ...first, file: input, line: 1, col: 0, endCol: 1, message: `${first.file}: ${first.message}` });
    }
    return diagnostics;
  }

  class CompileError extends Error {
    constructor(diagnostics, rawLog) {
      const first = diagnostics.find((d) => d.severity === 'error') ?? diagnostics[0];
      super(first ? `${first.line}:${first.col + 1} ${first.message}` : '编译失败');
      this.name = 'CompileError';
      this.diagnostics = diagnostics;
      this.rawLog = rawLog;
    }
  }

  /** LLVM 22.1.8 / wasi-sdk 33 的 clang22/lld22/sysroot22 标准配置。 */
  const CLANG22_CONFIG = Object.freeze({
    clang: 'clang22',
    lld: 'lld22',
    sysroot: 'sysroot22.tar',
    memfs: 'memfs',
    clangResourceInclude: '/lib/clang/22/include',
    clangExtraArgs: Object.freeze([
      '-internal-isystem', '/include/wasm32-wasip1/noeh/c++/v1',
      '-internal-isystem', '/include/wasm32-wasip1',
    ]),
    lldFlags: Object.freeze(['--export-dynamic']),
    lldLibdir: 'lib/wasm32-wasip1',
    lldLibs: Object.freeze(['-lc', '-lc++', '-lc++abi', '-lclang_rt.builtins']),
  });

  const LOG_CAP = 8 * 1024 * 1024; // 单请求日志上限（超限截断，防线）
  const OUT_CAP = 2 * 1024 * 1024; // 转发给主线程的上限
  const SAB_MAGIC = 0x43505331; // 'CPS1'

  const PCH_HEADER = '/include/wasm32-wasip1/noeh/c++/v1/bits/stdc++.h';
  const BITS_INCLUDE_RE = /^\uFEFF?(?:[ \t\r\n]|\/\/[^\\\r\n]*\r?\n|\/\*(?:[^*\\]|\*(?!\/))*\*\/)*#[ \t]*include[ \t]*(?:<bits\/stdc\+\+\.h>|"bits\/stdc\+\+\.h")/;
  const PCH_DISK_LIMIT = 3;
  const PCH_MAX_BYTES = 40 * 1024 * 1024;

  function pchStore(mode, operate) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('ac-compiler-pch-v1', 1);
      let expired = false;
      let transaction;
      const timeout = setTimeout(() => {
        expired = true;
        try { transaction?.abort(); } catch {}
        resolve(null);
      }, 2000);
      const finish = (value) => {
        clearTimeout(timeout);
        resolve(value);
      };
      request.onupgradeneeded = () => {
        request.result.createObjectStore('headers').createIndex('created', 'created');
      };
      request.onerror = () => finish(null);
      request.onsuccess = () => {
        const database = request.result;
        try {
          if (expired) return;
          transaction = database.transaction('headers', mode);
          transaction.onabort = () => finish(null);
          const result = operate(transaction.objectStore('headers'));
          transaction.oncomplete = () => finish(result?.result);
        } catch (error) {
          clearTimeout(timeout);
          reject(error);
        } finally {
          database.close();
        }
      };
    });
  }

  function pchBytesValid(bytes) {
    return bytes instanceof Uint8Array && bytes.byteLength <= PCH_MAX_BYTES &&
      bytes[0] === 67 && bytes[1] === 80 && bytes[2] === 67 && bytes[3] === 72;
  }

  async function pchChecksum(bytes) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join('.');
  }

  async function restorePch(key, memfs, path) {
    try {
      const record = await pchStore('readonly', (store) => store.get(key));
      if (!record || !pchBytesValid(record.bytes) || record.digest !== await pchChecksum(record.bytes)) return false;
      memfs.addFile(path, record.bytes);
      return true;
    } catch {
      return false;
    }
  }

  async function savePch(key, memfs, path) {
    try {
      const source = memfs.getFileContents(path);
      if (!pchBytesValid(source)) return;
      const bytes = source.slice();
      const digest = await pchChecksum(bytes);
      await pchStore('readwrite', (store) => {
        store.put({ bytes, digest, created: Date.now() }, key);
        const keys = store.index('created').getAllKeys();
        keys.onsuccess = () => {
          for (const stale of keys.result.slice(0, -PCH_DISK_LIMIT)) store.delete(stale);
        };
      });
    } catch {}
  }

  function pchOptimization(value) {
    return value === 'O1' || value === 'O2' ? value : 'O0';
  }

  /**
   * 创建 clang API 实例 + 独立日志缓冲，并给 MemFS 打上「预喂 stdin + SAB
   * 交互读」补丁。
   *
   * @param {object} args
   * @param {Function} args.APIClass    shared.js 的 API 类
   * @param {Function} args.MemFS       shared.js 的 MemFS 类（原型补丁对象）
   * @param {(name: string) => Promise<ArrayBuffer>} args.readBuffer
   * @param {(name: string) => Promise<WebAssembly.Module>} args.compileStreaming
   * @param {(str: string) => void} args.hostWrite 日志输出（worker → 主线程）
   * @param {(msg: object) => void} [args.notify]  主动事件（need-input 等）
   * @param {object} [args.config]
   */
  function createClangApi({ APIClass, MemFS, readBuffer, compileStreaming, hostWrite, notify = () => {}, config = CLANG22_CONFIG }) {
    // log / forwarded 是「本次请求」级的缓冲：runSetup 里整体复位（旧实现
    // 整个实例生命周期累计，多次大输出运行后 8MB 截断冻结 sliceFrom 返回
    // 空串，样例判定整体失效且无提示 —— 审查 2026-11-09 编译-02）。
    const log = { text: '', truncated: false };
    let forwarded = 0;
    // 程序运行期 stderr（cerr/clog）独立缓冲：不进 log.text，判题的
    // stdout 切片因此不再混入调试输出（编译-07）；仍转发给主线程控制台。
    const errLog = { text: '' };
    // true = 程序执行中（fd 2 走 hostErr 分流）；false = clang 编译期
    // （诊断必须留在 log.text 供 parseClangDiagnostics 解析）
    let divertStderr = false;
    // 交互读状态：由 worker 侧注入 SAB 视图；runTeardown 复位
    const interactive = { i32: null, u8: null, active: false, eof: false };
    let activeRequestCap = null;

    // ---- MemFS 原型补丁（必须在 new APIClass() 之前！见文件头说明） ----
    // 预喂 stdin 以 UTF-8 字节消费（原实现 Latin-1 单字节直写，中文输入乱码）
    MemFS.prototype.setStdinStr = function (str) {
      this._stdinBytes = new TextEncoder().encode(String(str ?? ''));
      this._stdinPos = 0;
      this._stdinRemainder = null;
    };
    MemFS.prototype.host_read = function (fd, iovs, iovs_len, nread) {
      this.hostMem_.check();
      let size = 0;
      for (let i = 0; i < iovs_len; ++i) {
        const buf = this.hostMem_.read32(iovs);
        iovs += 4;
        const len = this.hostMem_.read32(iovs);
        iovs += 4;
        if (len === 0) continue;
        let chunk = this._stdinRemainder;
        if (chunk && chunk.length) {
          // 上次读剩的尾巴先给
        } else if (interactive.active) {
          chunk = readInteractive(len);
        } else if (this._stdinBytes && this._stdinPos < this._stdinBytes.length) {
          chunk = this._stdinBytes.subarray(this._stdinPos, this._stdinPos + len);
          this._stdinPos += chunk.length;
        } else {
          chunk = null; // EOF
        }
        if (!chunk || chunk.length === 0) break;
        const take = Math.min(chunk.length, len);
        const rest = chunk.length > take ? chunk.subarray(take) : null;
        this._stdinRemainder = rest && rest.length ? rest : null;
        this.hostMem_.write(buf, chunk.subarray(0, take));
        size += take;
        if (take < len) break; // 短读：本次 iov 满/数据尽
      }
      this.hostMem_.write32(nread, size);
      return 0; // ESUCCESS
    };
    function readInteractive(maxLen) {
      if (interactive.eof) return null;
      if (!interactive.i32) return null;
      const i32 = interactive.i32;
      Atomics.store(i32, 0, 1); // WAIT
      notify({ type: 'need-input' });
      for (;;) {
        Atomics.wait(i32, 0, 1); // 阻塞至主线程喂入（data/eof）
        const st = Atomics.load(i32, 0);
        if (st === 2) {
          const len = Atomics.load(i32, 1);
          const bytes = interactive.u8.slice(8, 8 + Math.max(0, len));
          Atomics.store(i32, 0, 0);
          if (!bytes.length) return null; // 空喂给当 EOF，防死循环
          return bytes;
        }
        if (st === 3) {
          Atomics.store(i32, 0, 0);
          interactive.eof = true;
          return null;
        }
        // 其它状态：惊醒，继续等
      }
    }

    const api = new APIClass({
      readBuffer,
      compileStreaming,
      hostWrite: (s) => {
        if (!log.truncated) {
          log.text += s;
          if (log.text.length > LOG_CAP) {
            log.truncated = true;
            log.text += '\n[输出过大，已截断]\n';
          }
        }
        if (forwarded < OUT_CAP) {
          forwarded += s.length;
          hostWrite(s);
        }
      },
      hostErr: (s) => {
        if (divertStderr) {
          // 程序运行期：进独立 stderr 缓冲 + 转发主线程显示,不污染 stdout 日志
          if (errLog.text.length < LOG_CAP) errLog.text += s;
          hostWrite(s);
        } else {
          // clang 编译期诊断：走原有 log.text 路径（诊断解析依赖它）
          if (!log.truncated) {
            log.text += s;
            if (log.text.length > LOG_CAP) log.truncated = true;
          }
          if (forwarded < OUT_CAP) {
            forwarded += s.length;
            hostWrite(s);
          }
        }
      },
      showTiming: true,
      ...config,
    });

    /** 每次 run 前调用：绑定交互 SAB、输出上限并复位状态。 */
    function runSetup({ sab, stdoutCap, silent = false }) {
      // 复位请求级缓冲（注释见 createClangApi 顶部；P1-6 修复）
      log.text = '';
      log.truncated = false;
      forwarded = silent ? OUT_CAP : 0;
      errLog.text = '';
      divertStderr = false;
      interactive.i32 = sab ? new Int32Array(sab) : null;
      interactive.u8 = sab ? new Uint8Array(sab) : null;
      interactive.active = !!sab;
      api.memfs.interactive = !!sab;
      interactive.eof = false;
      api.memfs._stdinRemainder = null;
      activeRequestCap = { out: 0, cap: stdoutCap ?? OUT_CAP, hit: false };
      // 交互模式也在 EOF 后给程序一个干净的固定 stdin（空）
      api.memfs.setStdinStr('');
    }
    function runTeardown() {
      interactive.active = false;
      api.memfs.interactive = false;
      interactive.i32 = null;
      interactive.u8 = null;
      divertStderr = false;
    }

    let activeKey;
    let queue = Promise.resolve(null);

    function ensurePch(std, optimization, rebuild = false) {
      if (!/^c\+\+(11|14|17|20|23|26)$/.test(std)) return Promise.resolve(null);
      const level = pchOptimization(optimization);
      const args = [...api.clangCommonArgs, `-${level}`, `-std=${std}`];
      const key = JSON.stringify([bundle.cacheVersion, api.clangFilename, api.sysrootFilename, PCH_HEADER, args]);
      if (!rebuild && activeKey === key) return queue;
      activeKey = key;
      queue = queue.then(async () => {
        const path = 'bits-stdcpp.pch';
        const start = Date.now();
        let persist = false;
        try { persist = !!(bundle.cacheVersion && globalThis.indexedDB && globalThis.crypto?.subtle); } catch {}
        if (persist && !rebuild && await restorePch(key, api.memfs, path)) {
          return { std, path, restored: true, ms: Date.now() - start };
        }
        notify({ type: 'stage', stage: `构建预编译头（${std}，-${level}）` });
        try {
          await api.run(await api.getModule(api.clangFilename), 'clang', '-cc1', '-emit-pch',
            ...args, '-o', path, '-x', 'c++-header', PCH_HEADER);
          const ms = Date.now() - start;
          if (persist) await savePch(key, api.memfs, path);
          return { std, path, restored: false, ms };
        } catch (exn) {
          hostWrite(`⚠ 预编译头构建失败（${std}），本次会话退回普通编译：${exn.message}\n`);
          return null;
        }
      });
      return queue;
    }

    const bundle = { api, log, runSetup, runTeardown, interactive, notify, ensurePch,
      outCapState: () => activeRequestCap,
      // 模块级编排函数(compileLinkRunResult/runCases)也需要读写这两者,
      // 经 bundle 暴露(此前闭包私有 → 模块级函数引用抛 ReferenceError,
      // run-cases 请求静默失败 —— 本会话终验踩中)
      errState: {
        get text() { return errLog.text; },
        set text(v) { errLog.text = v; },
        divert(v) { divertStderr = v; },
      },
    };
    return bundle;
  }

  // ---- 编排入口（worker 调用） ----

  const ANSI = ANSI_RE;

  function sliceFrom(log, start) {
    return log.text.slice(start).replace(ANSI, '');
  }

  async function withPch(bundle, std, optimization, contents, consume) {
    const entry = std && BITS_INCLUDE_RE.test(contents) ? await bundle.ensurePch(std, optimization) : null;
    const start = bundle.log.text.length;
    const incompatible = () => entry?.restored && /^(?:clang: )?(?:fatal )?error: .*\b(?:PCH|precompiled header|AST file)\b/im.test(sliceFrom(bundle.log, start));
    try {
      const result = await consume(entry);
      if (!result.failure || !incompatible()) return result;
    } catch (error) {
      if (!incompatible()) throw error;
    }
    return consume(await bundle.ensurePch(std, optimization, true));
  }

  async function compileWithPch(bundle, { input, contents, obj, std, optimization }) {
    const { api, log } = bundle;
    const level = pchOptimization(optimization);
    return withPch(bundle, std, level, contents, async (entry) => {
      const start = log.text.length;
      const t0 = Date.now();
      const extraArgs = entry ? ['-include-pch', entry.path] : [];
      if (std) extraArgs.push(`-std=${std}`);
      try {
        await api.compile({ input, contents, obj, opt: level.slice(1), extraArgs });
      } catch (exn) {
        const slice = sliceFrom(log, start);
        const diagnostics = editorDiagnostics(parseClangDiagnostics(slice), input, contents);
        if (hasErrors(diagnostics)) throw new CompileError(diagnostics, slice);
        throw exn;
      }
      const pch = entry ? {
        std, optimization: level, builtNow: !entry.served && !entry.restored,
        restored: !entry.served && entry.restored, buildMs: entry.restored ? 0 : entry.ms,
        restoreMs: entry.restored ? entry.ms : 0,
      } : null;
      if (entry) entry.served = true;
      return { ms: Date.now() - t0, pch };
    });
  }

  /** 从日志切片提取程序 stdout：剥掉命令回显、计时行与运行时错误尾块。
   *  trap 时 JS 侧会在程序输出后追加 "Error: <trap>" 与 RuntimeError 堆栈，
   *  从第一个行首 "Error: " 起整块截掉（assert 等程序自身 stderr 输出在其
   *  之前，保留）；否则内部 JS 堆栈会被当程序输出展示进 UI。 */
  function cleanStdout(slice, { trap = null } = {}) {
    let stdout = slice
      .replace(/^> [^\n]*\.wasm\n/, '')
      .replace(/\n?\([^()\n]*s\/[^()\n]*s\)\n?$/, '')
      .replace(/\n?Error: process exited with code \d+\.\n?$/, '');
    if (trap !== null) {
      const match = stdout.match(/\n?Error: /);
      if (match) stdout = stdout.slice(0, match.index);
    }
    return stdout;
  }

  async function buildProgram(bundle, request) {
    const { api, log } = bundle;
    const { obj, wasm, artifact } = request;
    const timings = { pch: null, compileMs: 0, linkMs: 0, moduleMs: 0, runMs: 0, cacheHit: !!artifact };
    if (artifact) return { mod: artifact, timings };
    const pre = await compileWithPch(bundle, request);
    timings.compileMs = pre.ms;
    timings.pch = pre.pch;
    const start = log.text.length;
    bundle.notify?.({ type: 'stage', stage: '链接中' });
    const linkStart = Date.now();
    try {
      await api.link(obj, wasm);
    } catch (error) {
      throw Object.assign(new Error('链接失败', { cause: error }), { name: 'LinkError', rawLog: sliceFrom(log, start) });
    }
    timings.linkMs = Date.now() - linkStart;
    const moduleStart = Date.now();
    const bytes = api.memfs.getFileContents(wasm);
    const mod = await WebAssembly.compile(bytes);
    timings.moduleMs = Date.now() - moduleStart;
    if (request.cacheable && bytes.byteLength <= 8 * 1024 * 1024) {
      try { bundle.notify?.({ type: 'artifact', artifact: mod }); } catch {}
    }
    return { mod, timings };
  }

  async function prepare(bundle, request) {
    bundle.runSetup({ silent: true });
    try {
      if (request.predict) return (await buildProgram(bundle, request)).timings;
      if (!BITS_INCLUDE_RE.test(request.contents)) return { warmed: true, pch: false };
      const entry = await bundle.ensurePch(request.std, request.optimization);
      if (entry) entry.served = true;
      return { warmed: true, pch: !!entry, restored: !!entry?.restored };
    } finally {
      bundle.runTeardown();
    }
  }

  /** 编译 + 链接 + 运行。stdin 为预喂文本；interactive 时忽略 stdin 走 SAB。
   *  std 必须与语法检查同源传递——否则运行按 clang 默认标准编译，用户选
   *  c++20/23 时会出现「检查通过、运行报错」的分裂行为。
   *  返回值附 timings（分阶段毫秒）与 pch 信息供前端打印编译明细。 */
  async function compileLinkRunResult(bundle, request) {
    const { wasm, stdin = '', interactive = false, sab = null } = request;
    const { api, log, runSetup, runTeardown } = bundle;
    runSetup({ sab: interactive ? sab : null });

    // teardown 兜底:编译/链接抛错(CompileError/LinkError)时也复位交互态,
    // 避免 interactive 残留影响下一请求(审查 2026-11-09 编译-19①)
    try {
      const { mod, timings } = await buildProgram(bundle, request);
      api.memfs.setStdinStr(stdin);
      const start = log.text.length;
      bundle.notify?.({ type: 'stage', stage: '运行中' });
      const t0 = Date.now();
      let exitCode = 0;
      let trap = null;
      bundle.errState.divert(true); // 程序 stderr 与 stdout 分流(编译-07)
      try {
        await api.run(mod, wasm);
      } catch (exn) {
        if (typeof exn.code === 'number') exitCode = exn.code;
        else trap = exn.message ?? String(exn);
      }
      bundle.errState.divert(false);
      const elapsedMs = Date.now() - t0;
      timings.runMs = elapsedMs;

      const stdout = cleanStdout(sliceFrom(log, start), { trap });
      return { stdout, exitCode, trap, elapsedMs, truncated: log.truncated, stderr: bundle.errState.text, timings };
    } finally {
      runTeardown();
    }
  }

  /** 编译一次 + 多样例运行（同一 wasm 重复实例化，等价 judge 逐例重跑的
   *  干净进程语义；每例独立 stdin，互不残留）。每例完成即 notify 'case'
   *  事件（前端逐例显示进度），最终仍整体返回 results。
   *  perCaseTimeoutMs：单例预算 —— 运行期无法从外部抢占 wasm,超时标记
   *  在该例结果上（overtime:true,前端判 TE）;无界死循环仍由主线程看门狗
   *  terminate 兜底（总预算 = 编译硬上限 + Σ单例）。
   */
  async function runCases(bundle, request) {
    const { wasm, stdins = [], perCaseTimeoutMs = 0 } = request;
    const { api, log, runSetup, runTeardown } = bundle;
    runSetup({ sab: null });

    try {
      const { mod, timings } = await buildProgram(bundle, request);

      const results = [];
      for (let i = 0; i < stdins.length; i++) {
        bundle.errState.text = '';
        api.memfs.setStdinStr(stdins[i]);
        bundle.notify?.({ type: 'stage', stage: `运行样例 ${i + 1}/${stdins.length}` });
        const mark = log.text.length;
        const t0 = Date.now();
        let exitCode = 0;
        let trap = null;
        bundle.errState.divert(true);
        try {
          await api.run(mod, wasm);
        } catch (exn) {
          if (typeof exn.code === 'number') exitCode = exn.code;
          else trap = exn.message ?? String(exn);
        }
        bundle.errState.divert(false);
        const elapsedMs = Date.now() - t0;
        const result = {
          stdout: cleanStdout(sliceFrom(log, mark), { trap }),
          exitCode,
          trap,
          elapsedMs,
          // 单例超预算：标记 overtime 供前端判 TE(与 Python 路径语义对齐,编译-06)
          overtime: perCaseTimeoutMs > 0 && elapsedMs > perCaseTimeoutMs,
          stderr: bundle.errState.text,
        };
        results.push(result);
        timings.runMs += result.elapsedMs;
        bundle.notify?.({ type: 'case', index: i, total: stdins.length, result });
      }
      return { results, truncated: log.truncated, timings };
    } finally {
      runTeardown();
    }
  }

  async function analyze(bundle, { input, contents, std = 'c++20', optimization }, ...extraArgs) {
    const { api, log, runSetup, runTeardown } = bundle;
    const level = pchOptimization(optimization);
    runSetup({ silent: true });
    try {
      return await withPch(bundle, std, level, contents, async (entry) => {
        const start = log.text.length;
        let failure = null;
        try {
          await api.run(await api.getModule(api.clangFilename), 'clang', '-cc1', '-fsyntax-only',
            ...api.clangCommonArgs, `-${level}`, ...(entry ? ['-include-pch', entry.path] : []),
            `-std=${std}`, '-fno-caret-diagnostics', ...extraArgs, '-x', 'c++', input);
        } catch (exn) {
          if (typeof exn.code !== 'number') throw exn;
          failure = exn;
        }
        return { text: sliceFrom(log, start), failure };
      });
    } finally {
      runTeardown();
    }
  }

  async function syntaxCheck(bundle, request) {
    const { text, failure } = await analyze(bundle, request, '-ferror-limit', '100');
    const all = parseClangDiagnostics(text);
    if (failure && !hasErrors(all)) throw failure;
    return { diagnostics: editorDiagnostics(all, request.input, request.contents), all };
  }

  async function codeComplete(bundle, request) {
    const { input, contents, line, col } = request;
    const prefix = contents.split(/\r\n?|\n/, line)[line - 1]?.slice(0, col - 1);
    if (prefix == null) return [];
    const byteCol = new TextEncoder().encode(prefix).length + 1;
    const { text } = await analyze(bundle, request, '-code-completion-at', `${input}:${line}:${byteCol}`);
    const names = new Map();
    for (const raw of text.split('\n')) {
      const match = /^COMPLETION: (\S+) : ?(.*)$/.exec(raw.trim());
      if (!match || names.has(match[1])) continue;
      names.set(match[1], { name: match[1], pattern: match[2].trim() });
    }
    const items = [...names.values()];
    if (items.length <= 120) return items;
    const sourceNames = new Set(contents.match(/[\p{ID_Start}_][\p{ID_Continue}]*/gu));
    return items.sort((left, right) => Number(sourceNames.has(right.name)) - Number(sourceNames.has(left.name))).slice(0, 120);
  }

  self.CPBridge = {
    CLANG22_CONFIG,
    parseClangDiagnostics,
    hasErrors,
    CompileError,
    createClangApi,
    prepare,
    compileLinkRunResult,
    runCases,
    syntaxCheck,
    codeComplete,
    SAB_MAGIC,
  };
})();
