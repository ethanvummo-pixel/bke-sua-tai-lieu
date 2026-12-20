// Hai nơi viết chữ: Claude (qua Claude Code) và ChatGPT (qua Codex của OpenAI).
// Cả hai là chương trình chính thức, chạy nguyên bản, người dùng đăng nhập trong chính chương trình đó.
// App không đọc, không giữ phiên đăng nhập. Mọi công cụ đều tắt nên AI chỉ nhận chữ và trả chữ.
import { aiError } from './ai-loi.mjs'
import { run, install as setup } from './chay.mjs'

export const codeOf = t => (/hit your|usage limit|limit reached|rate.?limit|\b429\b/i.test(t) ? 'het-luot'
  : /not (supported|available|included)[^.]*(plan|account)|upgrade (your|to)/i.test(t) ? 'goi'
    : /log ?in|sign in|authenticat|unauthorized|oauth|refresh token|\b401\b|api key/i.test(t) ? 'dang-nhap'
      : /connect|network|ENOTFOUND|ECONN|ETIMEDOUT|fetch failed|offline|stream disconnected|dns/i.test(t) ? 'mang' : 'loi')

// OpenAI bắt buộc khai đủ mọi mục, mục không dùng thì để null
const editSchema = full => {
  const id = { type: full ? ['integer', 'null'] : 'integer' }
  return JSON.stringify({
    type: 'object', additionalProperties: false, required: ['tom_tat', 'viec'],
    properties: { tom_tat: { type: 'string' }, viec: { type: 'array', items: { type: 'object', additionalProperties: false, required: full ? ['loai', 'khoi', 'sau', 'khuon', 'chu'] : ['loai', 'chu'], properties: { loai: { type: 'string', enum: ['sua', 'them'] }, khoi: id, sau: id, khuon: id, chu: { type: 'array', items: { type: 'string' } } } } } },
  })
}
const pickSchema = (schema, full) => (typeof schema === 'function' ? schema(full) : schema || editSchema(full))
function fail(ten, code, why) { console.error(ten, code, String(why).slice(0, 300)); throw aiError(codeOf(String(why).slice(0, 2000)), ten) }

const claude = {
  ten: 'Claude',
  async loggedIn(signal) {
    const r = await run('claude', ['auth', 'status', '--json'], { wait: 30000, signal })
    try { return !!JSON.parse(r.out).loggedIn } catch { return false }
  },
  login: signal => run('claude', ['auth', 'login'], { wait: 600000, signal }),
  async ask({ rules, text, schema, signal }) {
    const r = await run('claude', ['-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', '--json-schema', pickSchema(schema, false), '--system-prompt', rules], { input: text, wait: 240000, signal })
    let j
    try { j = JSON.parse(r.out); if (Array.isArray(j)) j = j.findLast(x => x.type === 'result') } catch { /* xử lý ngay dưới */ }
    if (!j || j.is_error) fail('Claude', r.code, j?.result || r.err || r.out)
    return j.structured_output ? JSON.stringify(j.structured_output) : String(j.result ?? '')
  },
}

const OFF = 'shell_tool unified_exec code_mode_host apps plugins remote_plugin browser_use browser_use_external in_app_browser computer_use image_generation view_image multi_agent hooks goals tool_suggest skill_mcp_dependency_install workspace_dependencies sleep_tool'.split(' ')
// {tep} là thư mục tạm chứa các file đi kèm
const CODEX = ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--json', '--color', 'never', '--output-schema', '{tep}/khuon.json',
  ...['model_instructions_file="{tep}/quy-tac.md"', 'web_search="disabled"', 'model_reasoning_effort="low"', 'project_doc_max_bytes=0', 'skills.bundled.enabled=false', 'skills.include_instructions=false', ...OFF.map(x => `features.${x}=false`)].flatMap(x => ['-c', x]), '-']
const chatgpt = {
  ten: 'ChatGPT',
  async loggedIn(signal) {
    const r = await run('chatgpt', ['login', 'status'], { wait: 30000, signal })
    return r.code === 0 && !/not logged in/i.test(r.out + r.err)
  },
  login: signal => run('chatgpt', ['login'], { wait: 600000, signal }),
  async ask({ rules, text, schema, signal }) {
    const r = await run('chatgpt', CODEX, { input: text, files: { 'quy-tac.md': rules, 'khuon.json': pickSchema(schema, true) }, wait: 240000, signal })
    const ev = r.out.split('\n').flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })
    const last = ev.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message'), bad = ev.findLast(e => e.type === 'turn.failed' || e.type === 'error')
    if (!last || r.code || !ev.some(e => e.type === 'turn.completed')) fail('ChatGPT', r.code, bad?.error?.message || bad?.message || r.err || r.out)
    return last.item.text
  },
}

export const NGUON = { chatgpt, claude }
// Chưa đăng nhập thì mở trang đăng nhập chính thức trên trình duyệt và chờ xong
export async function connect(which, signal) {
  const x = NGUON[which]
  if (!x) throw new Error('Chưa chọn AI')
  if (await x.loggedIn(signal)) return false
  await x.login(signal)
  if (!(await x.loggedIn(signal))) throw aiError('dang-nhap', x.ten)
  return true
}
// Cài từ nguồn chính thức, chỉ khi người dùng bấm
export async function install(which, signal) {
  if (!NGUON[which]) throw new Error('Chưa chọn AI')
  await setup(which, signal)
}
export const PAGES = { claude: 'https://claude.com/product/claude-code', chatgpt: 'https://developers.openai.com/codex/cli' }
