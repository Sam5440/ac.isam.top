import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';

const browser = await chromium.launch();
const pageErrors = [];
const unexpectedConsoleErrors = [];
let allowMockedHttpError = false;

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/\[ai\/webllm\] WebGPU 预检未通过/.test(text)) return;
    if (/status of 404 \(Not Found\)/.test(text)) return;
    if (allowMockedHttpError && /401|Failed to load resource/.test(text)) return;
    unexpectedConsoleErrors.push(text);
  });

  // 模拟 /api/ai/proxy 端点：默认返回模型列表，支持切换 401 错误场景
  let proxyFailStatus = 0;
  await page.route('**/api/ai/proxy', async (route) => {
    if (proxyFailStatus) {
      await route.fulfill({
        status: proxyFailStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: `上游返回 HTTP ${proxyFailStatus}（测试模拟）` }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'deepseek-chat' },
          { id: 'deepseek-coder' },
          { id: 'deepseek-reasoner' },
        ],
      }),
    });
  });

  const openAiSettings = async (forceReload = false) => {
    if (forceReload) {
      const res = await page.reload({ waitUntil: 'networkidle' });
      if (res) assert.equal(res.status(), 200);
    } else {
      const res = await page.goto(new URL('/settings#ai', base).href, { waitUntil: 'networkidle' });
      if (res) assert.equal(res.status(), 200);
    }
    await page.getByRole('heading', { name: 'AI 助手', level: 2 }).waitFor();
    await page.evaluate(() => document.fonts.ready);
  };

  await openAiSettings();
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('ac-seen-version-v1', '9.9.9');
  });
  await openAiSettings(true);

  // 1. 顶部能力总览初始状态
  const overview = page.locator('section[aria-label="AI 能力总览"]');
  await overview.waitFor();
  assert.ok((await overview.textContent()).includes('未启用'));
  assert.ok((await overview.textContent()).includes('待配置'));

  // 2. 服务商管理：使用模板新建 DeepSeek 与 Ollama 本地，并检查编辑器切换状态重置
  await page.locator('#ai-providers').getByRole('button', { name: '添加服务商', exact: true }).click();
  await page.locator('#ai-providers').getByRole('button', { name: 'DeepSeek', exact: true }).click();
  const baseUrlInput = page.locator('#ai-providers input[placeholder="https://api.deepseek.com"]');
  assert.equal(await baseUrlInput.inputValue(), 'https://api.deepseek.com');

  const keyInput = page.locator('#ai-providers input[placeholder="sk-..."]');
  await keyInput.fill('sk-test-deepseek-key');
  assert.equal(await keyInput.getAttribute('type'), 'password');
  await page.getByRole('button', { name: '显示 API Key' }).click();
  assert.equal(await keyInput.getAttribute('type'), 'text');
  await page.getByRole('button', { name: '隐藏 API Key' }).click();
  assert.equal(await keyInput.getAttribute('type'), 'password');

  await page.getByRole('button', { name: '从端点获取并测试' }).click();
  await page.locator('#ai-providers').getByText(/发现 3 个模型/).waitFor();
  await page.getByRole('button', { name: /应用所选/ }).click();
  await page.locator('#ai-providers').getByRole('button', { name: '添加服务商', exact: true }).last().click();

  await page.locator('#ai-providers').getByText('DeepSeek', { exact: true }).waitFor();
  await page.locator('#ai-providers').getByText('已就绪').waitFor();

  // 添加 Ollama 本地服务商（无需 Key 应直接显示本地就绪）
  await page.locator('#ai-providers').getByRole('button', { name: '添加服务商', exact: true }).click();
  await page.locator('#ai-providers').getByRole('button', { name: 'Ollama 本地', exact: true }).click();
  await page.locator('#ai-providers').getByRole('button', { name: '添加服务商', exact: true }).last().click();
  await page.locator('#ai-providers').getByText('本地就绪').waitFor();

  // 回归检查：编辑 DeepSeek 时直接点击编辑 Ollama 本地，表单必须立即切换
  await page.getByRole('button', { name: '编辑 DeepSeek' }).click();
  const editorNameInput = page.locator('#ai-providers input[placeholder*="DeepSeek"]');
  assert.equal(await editorNameInput.inputValue(), 'DeepSeek');
  await page.getByRole('button', { name: '编辑 Ollama 本地' }).click();
  assert.equal(await editorNameInput.inputValue(), 'Ollama 本地');
  await page.getByRole('button', { name: '取消编辑' }).click();

  // 3. 模块模型分配与代理开关测试
  const compAssignCard = page.locator('#ai-assign-completion');
  await compAssignCard.getByRole('button', { name: '展开AI 代码补全模型列表' }).click();
  await compAssignCard.getByRole('option', { name: 'deepseek-coder' }).click();
  assert.equal(await compAssignCard.getByRole('textbox', { name: 'AI 代码补全模型', exact: true }).inputValue(), 'deepseek-coder');

  const compThinking = compAssignCard.getByRole('radiogroup', { name: 'AI 代码补全思考深度' });
  await compThinking.getByRole('radio', { name: '低', exact: true }).click();
  assert.equal(await compThinking.getByRole('radio', { name: '低', exact: true }).getAttribute('aria-checked'), 'true');

  const compProxySwitch = compAssignCard.getByRole('switch', { name: 'AI 代码补全经过本站转发' });
  assert.equal(await compProxySwitch.getAttribute('aria-checked'), 'false');
  await compProxySwitch.click();
  assert.equal(await compProxySwitch.getAttribute('aria-checked'), 'true');

  // 本地 Ollama 服务商必须锁定直连
  const transAssignCard = page.locator('#ai-assign-translation');
  await transAssignCard.getByLabel('实时翻译服务商').selectOption({ label: 'Ollama 本地（本地免 Key）' });
  const transProxySwitch = transAssignCard.getByRole('switch', { name: '实时翻译经过本站转发' });
  assert.equal(await transProxySwitch.isDisabled(), true);
  await transAssignCard.getByText(/本地服务：转发不可达/).waitFor();

  // 4. AI 代码补全配置、即时同步、预设、数值输入、模式隔离与方案切换
  const compSection = page.locator('#ai-completion');
  await compSection.getByRole('switch', { name: '启用 AI 代码补全' }).click();

  // 无需建方案即可看到完整配置，且已实时同步 DeepSeek 端点与模型
  await compSection.getByText('https://api.deepseek.com/v1/chat/completions').waitFor();

  // 套用 DeepSeek FIM 预设，验证原子更新与端点切换
  await compSection.getByRole('button', { name: /DeepSeek 官方 API（FIM）/ }).click();
  assert.equal(await compSection.getByLabel('API 协议格式').inputValue(), 'deepseek-fim');
  assert.equal(await compSection.getByLabel('FIM 提示模板').isDisabled(), true);
  await compSection.getByText('https://api.deepseek.com/beta/completions').waitFor();

  // 顶部总览应实时显示已就绪 + DeepSeek FIM
  assert.ok((await overview.textContent()).includes('已就绪'));
  assert.ok((await overview.textContent()).includes('DeepSeek FIM'));

  // 测试连接成功 & 失败路径
  await compSection.getByRole('button', { name: '测试连接' }).click();
  await compSection.getByText(/连接成功.*发现 3 个模型/).waitFor();

  proxyFailStatus = 401;
  allowMockedHttpError = true;
  await compSection.getByRole('button', { name: '测试连接' }).click();
  await compSection.getByText(/HTTP 401/).waitFor();
  proxyFailStatus = 0;
  allowMockedHttpError = false;

  // 数字输入框清空与输入 temperature=0 / debounceMs=150 / maxTokens=512
  const tempInput = compSection.getByLabel('补全采样温度', { exact: true });
  await tempInput.fill('');
  assert.equal(await tempInput.inputValue(), '');
  await tempInput.fill('0');
  await tempInput.blur();
  assert.equal(await tempInput.inputValue(), '0');

  const debounceInput = compSection.getByLabel('补全额外防抖毫秒', { exact: true });
  await debounceInput.fill('150');
  await debounceInput.blur();

  const maxTokInput = compSection.getByLabel('补全最大生成长度', { exact: true });
  await maxTokInput.fill('512');
  await maxTokInput.blur();

  const stopInput = compSection.getByLabel('自定义停止词', { exact: true });
  await stopInput.fill('END');

  // 刷新验证持久化
  await openAiSettings(true);
  assert.equal(await page.locator('#ai-completion').getByLabel('补全采样温度').inputValue(), '0');
  assert.equal(await page.locator('#ai-completion').getByLabel('补全额外防抖毫秒').inputValue(), '150');
  assert.equal(await page.locator('#ai-completion').getByLabel('补全最大生成长度').inputValue(), '512');
  assert.equal(await page.locator('#ai-completion').getByLabel('自定义停止词').inputValue(), 'END');

  // 在线 ↔ WebGPU 模型隔离测试
  const modeGroup = page.locator('#ai-completion').getByRole('radiogroup', { name: '补全推理模式' });
  await modeGroup.getByRole('radio', { name: /WebGPU 本地/ }).click();
  const webllmSelect = page.locator('#ai-completion').getByLabel('本地 WebGPU 模型');
  assert.equal(await webllmSelect.inputValue(), 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
  await webllmSelect.selectOption('Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC');
  await compAssignCard.getByText(/WebGPU 本地.*仅在切换回在线模型时生效/).waitFor();

  await modeGroup.getByRole('radio', { name: /在线模型/ }).click();
  assert.equal(await page.locator('#ai-completion').getByLabel('API 协议格式').inputValue(), 'deepseek-fim');
  assert.equal(await compAssignCard.getByRole('textbox', { name: 'AI 代码补全模型', exact: true }).inputValue(), 'deepseek-coder');

  await modeGroup.getByRole('radio', { name: /WebGPU 本地/ }).click();
  assert.equal(await webllmSelect.inputValue(), 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC');
  await modeGroup.getByRole('radio', { name: /在线模型/ }).click();

  // 多方案新增、重命名、切换、全部删除
  await page.locator('#ai-completion').getByRole('button', { name: '保存当前为方案' }).click();
  await page.locator('#ai-completion').getByRole('button', { name: '新建方案' }).click();
  const delButtons = page.locator('#ai-completion button[title="删除方案"]');
  assert.equal(await delButtons.count(), 2);
  await delButtons.last().click();
  assert.equal(await delButtons.count(), 1);
  await delButtons.first().click();
  assert.equal(await delButtons.count(), 0);
  // 删除最后一个方案后表单依然可见且温度已复位合法值
  assert.equal(await page.locator('#ai-completion').getByLabel('补全采样温度').inputValue(), '0.2');

  // 5. 诊断用量与日志检索
  await page.evaluate(() => {
    localStorage.setItem(
      'ysc-ai-token-stats-v1',
      JSON.stringify({
        since: Date.now(),
        profiles: {
          default: { name: 'DeepSeek', model: 'deepseek-coder', prompt: 120, completion: 30, promptCacheHit: 80, promptCacheMiss: 40, requests: 2, errors: 0, lastLatencyMs: 210, updatedAt: Date.now() },
        },
        recent: [],
      }),
    );
  });
  await openAiSettings(true);
  await page.locator('details summary', { hasText: '补全用量统计与诊断日志' }).click();
  await page.getByText('deepseek-coder').first().waitFor();
  const logSearch = page.getByLabel('搜索诊断日志');
  await logSearch.fill('__no_match_xyz__');
  await page.getByText(/显示 0 \/ 匹配 0 条/).waitFor();
  await logSearch.fill('');

  // 6. AI 对话：默认来源为 DeepSeek（无扩展时给出提示），可切换回站内 AI
  const chatSection = page.locator('#ai-chat');
  const sourceGroup = chatSection.getByRole('radiogroup', { name: '默认对话来源' });
  await sourceGroup.waitFor();
  assert.equal(await sourceGroup.getByRole('radio', { name: 'DeepSeek', exact: true }).getAttribute('aria-checked'), 'true');
  await chatSection.getByText(/未检测到浏览器扩展/).waitFor();
  const dsModelGroup = chatSection.getByRole('radiogroup', { name: 'DeepSeek 模型' });
  assert.equal(await dsModelGroup.getByRole('radio', { name: '快速', exact: true }).getAttribute('aria-checked'), 'true');
  const floatTopSwitch = chatSection.getByRole('switch', { name: 'AI 对话窗口浮于上层' });
  assert.equal(await floatTopSwitch.getAttribute('aria-checked'), 'false');
  await floatTopSwitch.click();
  assert.equal(await floatTopSwitch.getAttribute('aria-checked'), 'true');
  await page.waitForFunction(() => {
    try {
      return JSON.parse(localStorage.getItem('stmt-settings-v1') || '{}')?.chat?.floatOnTop === true;
    } catch {
      return false;
    }
  });
  await sourceGroup.getByRole('radio', { name: '站内 AI', exact: true }).click();
  await chatSection.getByText(/站内 AI 就绪/).waitFor();
  page.once('dialog', async (d) => {
    assert.ok(d.message().includes('确定清空'));
    await d.dismiss();
  });
  await chatSection.getByRole('button', { name: '清空全部' }).click();

  // 7. 亮色与暗色主题 + 桌面及窄屏响应式不溢出验证
  for (const theme of ['onedark-light', 'onedark-dark']) {
    await page.evaluate((t) => {
      const raw = JSON.parse(localStorage.getItem('stmt-settings-v1') || '{}');
      raw.theme = t;
      localStorage.setItem('stmt-settings-v1', JSON.stringify(raw));
    }, theme);
    for (const vw of [1440, 430, 390, 320]) {
      await page.setViewportSize({ width: vw, height: 844 });
      await openAiSettings(true);
      const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      assert.equal(isDark, theme === 'onedark-dark', `主题 ${theme} 状态与类名不匹配`);
      await page.waitForFunction(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        undefined,
        { timeout: 1500 },
      ).catch(async (error) => {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        throw new Error(`主题 ${theme} 在 ${vw}px 出现横向溢出 ${overflow}px`, { cause: error });
      });
    }
  }

  assert.deepEqual(pageErrors, [], `发现未捕获页面错误: ${pageErrors.join('; ')}`);
  assert.deepEqual(unexpectedConsoleErrors, [], `发现控制台错误: ${unexpectedConsoleErrors.join('; ')}`);
  console.log('AI 设置页与代码补全配置 E2E 全量检查通过');
} finally {
  await browser.close();
}
