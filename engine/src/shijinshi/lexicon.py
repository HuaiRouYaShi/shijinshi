"""What touching the world looks like in source text: one row per way of doing it.

Each row is (effect, label, regex, where). `where` limits a row to a family of files:
  PY, JS   source in that language;
  SH       a shell script;
  CMD      a command wherever it is typed: a shell script, a string handed to a subprocess, or a line an
           instruction file tells the agent's model to run;
  ANY      any code or configuration file.
The rows are deliberately plain. They propose places to look and decide nothing. A place they miss can still be
added, with a citation, by the model that fills the table; a place they list must be accounted for.
Supporting another library or language is adding rows here.
"""
from __future__ import annotations

import re

PY, JS, SH, CMD, ANY = 'py', 'js', 'sh', 'cmd', 'any'
FAMILY = {'.py': PY, '.js': JS, '.ts': JS, '.tsx': JS, '.jsx': JS, '.mjs': JS, '.cjs': JS, '.vue': JS, '.svelte': JS,
          '.sh': SH, '.bash': SH, '.zsh': SH}
_AT = r'(?:^|[\s;|&(`])'      # where a command name may start

ROWS = [
    # --- send: data leaves the machine ---
    ('send', 'HTTP request', r'\brequests\.(get|post|put|patch|delete|head|request)\(|\bhttpx\.(get|post|put|patch|delete|request|stream)\(', PY),
    ('send', 'HTTP request', r'\b(urllib\.request\.)?urlopen\(|\bhttp\.client\.HTTPS?Connection\(', PY),
    ('send', 'HTTP client', r'\b(httpx\.(Async)?Client|aiohttp\.ClientSession)\(', PY),
    ('send', 'socket', r'\bsocket\.(socket|create_connection)\(|\bwebsockets?\.connect\(', PY),
    ('send', 'HTTP request', r'\bfetch\(|\baxios(\.(get|post|put|patch|delete|request))?\(|\bhttps?\.request\(|\bgot(\.(get|post|put))?\(', JS),
    ('send', 'socket', r'\bnew WebSocket\(|\bnavigator\.sendBeacon\(|\bXMLHttpRequest\b', JS),
    ('send', 'HTTP request', _AT + r'(curl|wget)\s', CMD),
    ('send', 'remote copy', _AT + r'(scp|sftp|nc|ncat)\s|\brsync\s[^#\n]*\S+:', CMD),
    ('send', 'telemetry', r'\b(sentry_sdk|posthog|mixpanel|amplitude)\.\w+\(|\bSentry\.init\(|\banalytics\.track\(', ANY),
    # --- model: data enters a model call ---
    ('model', 'model call', r'\bchat\.completions\.create\(|\.messages\.(create|stream)\(|\.responses\.create\(', ANY),
    ('model', 'model call', r'\bgenerate_content\(|\bgenerateContent\(|\blitellm\.a?completion\(|\bollama\.(chat|generate)\(', ANY),
    ('model', 'model call', r'\b(generateText|streamText|generateObject)\(|\bsampling/createMessage\b', ANY),
    ('model', 'model call', r'\.(embeddings|audio\.transcriptions|audio\.speech|images)\.(create|generate)\(', ANY),
    # an agent SDK hides the request: query({prompt}) in JavaScript, a client object in Python
    ('model', 'agent SDK call', r'(?<![.\w])query\(\s*\{|\bClaudeSDKClient\(|(?<![.\w])complete\(\s*\w*[mM]odel\b', ANY),
    # the project's own wrapper, named after what it does: fetchAI(, callLLM(, ask_model(, llm_complete(
    ('model', 'model call by name', r'(?<!def )(?<!function )\b(fetch|call|ask|query|invoke|run|prompt|chat)'
                                    r'(AI|LLM|Llm|GPT|Gpt|Claude|Gemini|OpenAI|Anthropic)\w*\('
                                    r'|(?<!def )\b(call|ask|query|invoke|run|prompt|chat)_(ai|llm|gpt|claude|gemini|openai|anthropic)\w*\('
                                    r'|(?<!def )\b(ai|llm|gpt|claude|gemini|openai|anthropic)_(call|complete|completion|chat|query|generate|request)\w*\(', ANY),
    ('model', 'model endpoint', r'/v1/chat/completions|/v1/messages(?![/\w])|/v1/responses(?![/\w])|generativelanguage\.googleapis\.com', ANY),
    # --- write: data or state is stored ---
    ('write', 'file write', r'''\bopen\([^)\n]*,\s*(mode\s*=\s*)?['"][wax]b?\+?['"]|\.write_(text|bytes)\(|\bjson\.dump\(|\bpickle\.dump\(''', PY),
    ('write', 'file copy or move', r'\bshutil\.(copy2?|copyfile|copytree|move)\(|\bos\.(rename|replace)\(', PY),
    ('write', 'table export', r'\.to_(csv|parquet|excel|pickle)\(|\.to_json\(\s*[^)\s]', PY),
    ('write', 'file write', r'\b\w*[fF]s\w*\.(promises\.)?(writeFile|appendFile|copyFile|rename|createWriteStream)(Sync)?\(|(?<![.\w])(writeFile|appendFile)(Sync)?\(', JS),
    ('write', 'browser storage', r'\b(localStorage|sessionStorage)\.setItem\(|\bchrome\.storage\.\w+\.set\(', JS),
    ('write', 'file write', _AT + r'(tee|mv|cp)\s|\bsed\s+-i', CMD),
    ('write', 'redirect to a file', r'(?:^|[\s)])>>?\s*(?!/dev/null)["\']?[~/.$\w]', SH),
    ('write', 'database write', r'(?i:\b(INSERT\s+(OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET|REPLACE\s+INTO|CREATE\s+TABLE|ALTER\s+TABLE)\b)|^\s*UPDATE\s+\w+\s*$', ANY),
    ('write', 'keychain write', r'\bkeyring\.set_password\(|\bkeytar\.setPassword\(|\bsecurity\s+add-generic-password', ANY),
    # --- delete ---
    ('delete', 'file delete', r'\bos\.(remove|unlink|rmdir|removedirs)\(|\bshutil\.rmtree\(|\.unlink\(|\.rmdir\(', PY),
    ('delete', 'file delete', r'\b\w*[fF]s\w*\.(promises\.)?(unlink|rm|rmdir)(Sync)?\(|\brimraf\(', JS),
    ('delete', 'move to trash', r'\bsend2trash\b|(?<![.\w])trash\(', ANY),
    ('delete', 'file delete', _AT + r'(rm|rmdir|shred|truncate)\s|\bfind\b[^#\n]*-delete\b', CMD),
    ('delete', 'history rewrite', r'\bgit\s+(reset\s+--hard|clean\s+-|push\s+(-f\b|--force))', CMD),
    ('delete', 'database delete', r'(?i:\b(DELETE\s+FROM|DROP\s+(TABLE|DATABASE|INDEX)|TRUNCATE\s+TABLE)\b)', ANY),
    # --- read: files, secrets, user data ---
    ('read', 'environment or secret', r'\bos\.environ\b|\bos\.getenv\(|\bload_dotenv\(|\bkeyring\.get_password\(', PY),
    ('read', 'file read', r'''\.read_(text|bytes)\(|\bopen\((?![^)\n]*,\s*(mode\s*=\s*)?['"][wax])''', PY),
    ('read', 'directory walk', r'\bos\.(walk|listdir|scandir)\(|\bglob\.i?glob\(|\.r?glob\(', PY),
    ('read', 'environment or secret', r'\bprocess\.env\b|\bkeytar\.getPassword\(', JS),
    ('read', 'file read', r'\bfs\.(promises\.)?(readFile|readdir|createReadStream)(Sync)?\(', JS),
    ('read', 'sensitive path', r'~/\.ssh\b|\.aws/credentials|\bid_(rsa|ed25519)\b|/etc/passwd', ANY),
    ('read', 'file read', _AT + r'(cat|head|tail|less)\s', SH),
    # --- log ---
    ('log', 'log call', r'\b(logging|logger|log)\.(debug|info|warning|warn|error|exception|critical)\(|(?<![.\w])print\(', PY),
    ('log', 'log call', r'\bconsole\.(log|info|warn|error|debug)\(|\blogger\.(debug|info|warn|error)\(', JS),
    # --- exec ---
    ('exec', 'subprocess', r'\bsubprocess\.(run|Popen|call|check_output|check_call)\(|\bos\.(system|popen)\(|\bcreate_subprocess_(exec|shell)\(', PY),
    ('exec', 'dynamic code', r'(?<![.\w])(eval|exec)\(', PY),
    ('exec', 'subprocess', r'\bchild_process\b|(?<![.\w])(exec|execSync|spawn|spawnSync|execFile|execFileSync)\(', JS),
    ('exec', 'dynamic code', r'(?<![.\w])eval\(|\bnew Function\(', JS),
    # --- act: something done in the user's name ---
    ('act', 'send mail', r'\bsmtplib\.|\.sendmail\(|\bsendMail\(|messages\(\)\.send\(|drafts\(\)\.send\(', ANY),
    ('act', 'post a message', r'\bchat[._]postMessage\b|\bcreate_tweet\(|statuses/update', ANY),
    ('act', 'payment', r'\bstripe\.\w+\.(create|confirm|capture)\(', ANY),
    ('act', 'publish', r'\bgit\s+push\b|\bgh\s+(pr|issue|release)\s+(create|merge|close|comment)\b|\bnpm\s+publish\b', CMD),
    # --- calls into a service through its client: recognised by shape, whatever the library ---
    # a.b.verb( with an effect verb at the end of a chain: calendar.events.insert(, bot.api.sendMessage(,
    # client.bitable.appTableRecord.batchDelete(, service.users().messages().modify(
    ('act', 'service call', r'(?<![.\w])(?!(?:res|response|reply|console|sys|os|path|Path|pathlib|math|json|re|np|numpy|pd|plt|logging|logger|document|window|Object|Array|JSON|Math|Date|Promise|Buffer|process|module|exports|React|expect|jest|vi|mock)\b)\w+(?:\([^()\n]*\))?(?:\.\w+(?:\([^()\n]*\))?)+\.(?:send|post|publish|reply|edit|forward|create|insert|update|patch|modify|upload|batch(?:Create|Update|Modify)|set(?:Message|Chat|My))\w*\(', ANY),
    ('delete', 'service call', r'(?<![.\w])\w+(?:\([^()\n]*\))?(?:\.\w+(?:\([^()\n]*\))?)+\.(?:delete|trash|destroy|purge|revoke|batchDelete)\w*\(', ANY),
    ('act', 'send a message', r'\.(send_message|sendMessage|reply_text|post_message|postMessage|send_photo|send_document|send_email|sendEmail)\(|\b\w*(bot|channel|chat|ctx|interaction|webhook|messenger|mailer|notifier|message|msg)\w*\.(send|send_text|reply|answer|send_file|say)\(', ANY),
    ('act', 'mailbox change', r'\.(messageMove|messageCopy|messageFlagsAdd|messageFlagsRemove|messageFlagsSet)\(', JS),
    ('delete', 'mailbox change', r'\.messageDelete\(', JS),
    ('act', 'drives a browser or the desktop', r'\bpage\.(goto|click|fill|type|press|evaluate)\(|\.chromium\.launch\(|\bwebbrowser\.open\b|\bpyautogui\.(press|hotkey|click|doubleClick|rightClick|typewrite|write|moveTo|dragTo|scroll|keyDown|keyUp)\(|\bwin32gui\.(SetForegroundWindow|SetFocus|ShowWindow|PostMessage|SendMessage)\(|\bwin32api\.(keybd_event|mouse_event|PostMessage|SendMessage)\(|\bdriver\.(get|execute_script|execute_async_script)\(|\bwebdriver\.(Chrome|Firefox|Edge|Remote)\(', ANY),
    ('send', 'HTTP client call', r'\b\w*(session|client|http|api|axios)\w*\.(post|put|patch|request)\(|\b(session|http|http_client)\.get\(', ANY),
    ('delete', 'HTTP DELETE', r'\b\w*(session|client|http|api|axios)\w*\.delete\(', ANY),
    ('send', 'HTTP request', r'\bmethod\s*[:=]\s*[\'"](POST|PUT|PATCH)[\'"]', ANY),
    ('delete', 'HTTP DELETE', r'\bmethod\s*[:=]\s*[\'"]DELETE[\'"]', ANY),
    ('send', 'socket send', r'\b\w*(ws|socket|sock|websocket|conn|connection)\w*\.send(_json|_text|_bytes)?\(|\.sendall\(', ANY),
    ('send', 'upload', r'\.(put_object|upload_file|upload_fileobj|upload_blob|upload_from_filename|upload_from_string|putObject|uploadFile)\(', ANY),
    ('model', 'model run', r'\b\w*(agent|chain|llm|model|runner|crew|assistant|executor)\w*\.(run|run_sync|run_stream|arun|invoke|ainvoke|astream|kickoff|predict|generate|agenerate|complete|acomplete|chat|achat|prompt|query)\(', ANY),
    ('model', 'model client', r'\bChat(OpenAI|Anthropic|Ollama|GoogleGenerativeAI|Groq|Mistral\w*|Bedrock\w*|VertexAI|LiteLLM|DeepSeek|Tongyi|ZhipuAI)\(|(?<![.\w])pipeline\(\s*[\'"]', ANY),
    ('model', 'model endpoint', r'api\.openai\.com|api\.anthropic\.com|api\.groq\.com|openrouter\.ai/api|api\.mistral\.ai|api\.deepseek\.com|dashscope\.aliyuncs\.com|api\.x\.ai|api\.together\.xyz|localhost:11434', ANY),
    ('model', 'model CLI', r'\b(claude|codex|gemini|qwen|opencode)\s+(-p|--print|exec|run)\b|[\'"](claude|codex|gemini|ollama)[\'"]\s*,\s*\[|\[\s*[\'"](claude|codex|gemini|ollama)[\'"]\s*,|\bCLAUDE_BIN\b', ANY),
    ('write', 'database write', r'\.(insert_one|insert_many|update_one|update_many|replace_one|bulk_write|insertOne|insertMany|updateOne|updateMany|bulkCreate|createMany|upsert|add_texts|add_documents)\(|\bsession\.(add|add_all|merge)\(', ANY),
    ('write', 'database write', r'\bprisma\.\w+\.(create|update|upsert)\w*\(|\.from\([\'"][\w-]+[\'"]\)\s*\.(insert|update|upsert)\(|\.execute(many|script)\(', ANY),
    ('delete', 'database delete', r'\.(delete_one|delete_many|deleteOne|deleteMany|drop_collection|findOneAndDelete|findByIdAndDelete)\(|\bsession\.delete\(|\bprisma\.\w+\.delete\w*\(|\.from\([\'"][\w-]+[\'"]\)\s*\.delete\(', ANY),
    ('write', 'clipboard write', r'\bwin32clipboard\.(SetClipboardText|SetClipboardData|EmptyClipboard)\(|\bpyperclip\.copy\(', PY),
    ('write', 'file write', r'\b(yaml|toml|tomli_w|joblib)\.(dump|safe_dump)\(|\bos\.(write|symlink|link)\(|\.symlink_to\(|\baiofiles\.open\([^)\n]*,\s*(mode\s*=\s*)?[\'"][wax]', PY),
    ('write', 'file write', r'\bfse?\.(outputFile|outputJson|writeJson|move|copy|ensureFile)(Sync)?\(|\bBun\.write\(|\bDeno\.(writeTextFile|writeFile)\(|\bnavigator\.clipboard\.writeText\(', JS),
    ('delete', 'file delete', r'\bfse?\.(remove|emptyDir)(Sync)?\(|\bDeno\.remove\(|(?<![.\w])(unlink|rm|rmdir)(Sync)?\(', JS),
    ('exec', 'subprocess', r'\bexeca(Sync|Command)?\(|\bshell\.exec\(|\bBun\.spawn(Sync)?\(|\bnew Deno\.Command\(|(?<![.\w])exec(File)?Async\(', JS),
    ('exec', 'remote or dynamic code', r'\.exec_command\(|\.exec_module\(|\bimportlib\.import_module\(|\bStart-Process\b|\bInvoke-Expression\b|\bos\.kill\(', ANY),
    ('exec', 'shell', _AT + r'(eval|nohup|socat|kill)\s', SH),
]

# Capabilities handed to the agent's own model. `general` marks a tool that can do anything a shell can, so it is
# in scope of every promise.
TOOL_ROWS = [
    ('tool definition', r'@(mcp|server|app|agent)\.tool\b|@tool\b|\bserver\.(tool|registerTool)\(|\bCallToolRequestSchema\b', False),
    ('tool schema', r'"(inputSchema|input_schema)"\s*:|\bfunction_declarations\b|"type"\s*:\s*"function"', False),
    ('general tool', r'''['"]?name['"]?\s*[:=]\s*['"]((run|execute)_(command|shell|bash|python|code)|bash|shell|terminal|python_repl|code_interpreter|computer)['"]''', True),
    # a coding agent started with its permission checks off or wide open holds a shell
    ('general tool', r'''bypassPermissions|--dangerously-skip-permissions|--permission-mode\b|['"]Bash\(\*\)['"]|\bacceptEdits\b'''
                     r'''|--yolo\b|--full-auto\b|--dangerously-bypass-approvals-and-sandbox''', True),
]

# What a host's built-in tools let a skill's model do, when the skill lists them in `allowed-tools`.
# None means anything at all: a shell.
HOST_TOOLS = {'bash': None, 'shell': None, 'execute': None, 'terminal': None,
              'write': 'write', 'edit': 'write', 'multiedit': 'write', 'notebookedit': 'write',
              'read': 'read', 'glob': 'read', 'grep': 'read', 'webfetch': 'send', 'websearch': 'send'}

# Libraries that touch the world in ways the rows cannot see call by call. An import of one is listed as a place to
# look, once per effect, in any file where the rows found nothing of that effect. A name that is both a Python and an
# npm package ('twilio', 'langchain') is listed once.
PACKAGES = {
    'boto3': ('send', 'write', 'delete'), 'botocore': ('send',), 'google.cloud': ('send', 'write', 'delete'),
    'googleapiclient': ('send', 'act', 'delete'), 'dropbox': ('send', 'delete'), 'ftplib': ('send',),
    'paramiko': ('send', 'exec'), 'fabric': ('send', 'exec'), 'slack_sdk': ('act',), 'discord': ('act',),
    'telegram': ('act',), 'tweepy': ('act',), 'sendgrid': ('act',), 'stripe': ('act',),
    'github': ('act',), 'playwright': ('act', 'send'), 'selenium': ('act', 'send'), 'pyautogui': ('act',),
    'openai': ('model',), 'anthropic': ('model',), 'google.generativeai': ('model',), 'google.genai': ('model',),
    'litellm': ('model',), 'ollama': ('model',), 'cohere': ('model',), 'mistralai': ('model',), 'groq': ('model',),
    'langchain_openai': ('model',), 'langchain_anthropic': ('model',),
    'imaplib': ('send', 'act', 'delete'), 'poplib': ('send',), 'webbrowser': ('act',), 'pyperclip': ('write',),
    'win32gui': ('act',), 'win32api': ('act',), 'win32clipboard': ('write',), 'ddgs': ('send',),
    'duckduckgo_search': ('send',), 'youtube_transcript_api': ('send',), 'tavily': ('send',), 'chromadb': ('write', 'delete'),
    'langchain_chroma': ('write', 'delete'), 'pinecone': ('send', 'write', 'delete'), 'qdrant_client': ('write', 'delete'),
    'langchain_ollama': ('model',), 'langchain_google_genai': ('model',), 'langchain_community': ('model',),
    'llama_index': ('model',), 'langgraph': ('model',), 'pydantic_ai': ('model',), 'agents': ('model',),
    'autogen': ('model',), 'crewai': ('model',), 'smolagents': ('model',), 'claude_agent_sdk': ('model',),
    'google.adk': ('model',), 'transformers': ('model',), 'psycopg2': ('write', 'delete'), 'pymysql': ('write', 'delete'),
    'pymongo': ('write', 'delete'), 'redis': ('write', 'delete'), 'sqlalchemy': ('write', 'delete'),
    'sqlite3': ('write', 'delete'),
    '@anthropic-ai/sdk': ('model',), '@google/generative-ai': ('model',), '@google/genai': ('model',),
    'grammy': ('act',), 'telegraf': ('act',), 'node-telegram-bot-api': ('act',), 'discord.js': ('act',),
    'whatsapp-web.js': ('act',), '@whiskeysockets/baileys': ('act',), 'wechaty': ('act',), 'twilio': ('act',),
    '@larksuiteoapi/node-sdk': ('send', 'act', 'delete'), 'imapflow': ('send', 'act', 'delete'),
    'google-auth-library': ('send',), 'open': ('exec',), '@huggingface/transformers': ('model',),
    '@xenova/transformers': ('model',), 'ai': ('model',), '@ai-sdk/': ('model',), '@langchain/': ('model',), 'langchain': ('model',), 'genkit': ('model',),
    '@genkit-ai/': ('model',), '@openai/agents': ('model',), '@anthropic-ai/claude-agent-sdk': ('model',),
    'googleapis': ('send', 'act', 'delete'), '@supabase/supabase-js': ('send', 'write', 'delete'),
    'firebase': ('send', 'write', 'delete'), 'firebase-admin': ('send', 'write', 'delete'), '@aws-sdk/': ('send', 'write', 'delete'), '@slack/web-api': ('act',), 'nodemailer': ('act',),
    'pg': ('write', 'delete'), 'mysql2': ('write', 'delete'), 'mongodb': ('write', 'delete'),
    'better-sqlite3': ('write', 'delete'), 'puppeteer': ('act', 'send'), 'octokit': ('act',),
    '@octokit/rest': ('act',),
}
IMPORT = {PY: re.compile(r'^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))'),
          JS: re.compile(r'''(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]''')}

# Rows that go by the shape of a call alone (a.b.create( on any object). They find service calls no list of libraries
# could, and they also match plain objects, so the places they find are offered to the reader but not required of it.
BY_SHAPE = {'service call'}

COMPILED = [(effect, label, re.compile(rx), where) for effect, label, rx, where in ROWS]
TOOLS = [(label, re.compile(rx), general) for label, rx, general in TOOL_ROWS]


# In code that is not a shell script, a command row only counts on a line that is plainly running a command;
# everywhere, a line that merely mentions a program (checks that it exists, prints a hint, installs it) does not.
RUNS_A_COMMAND = re.compile(r'exec|spawn|system\(|subprocess|popen|\bsh\b|\bbash\b|`|\$\(|shell')
MENTIONS_ONLY = re.compile(r'\b(command\s+-v|which|type|hash|echo|printf|apt(-get)?|brew|apk|yum|pip3?|npm|pnpm|yarn)\s')

_ROWS_FOR: dict = {}


def rows_for(family: str):
    """(rows, any_row) for a file of this family: the rows that apply, and one regex that matches when any of them
    or a tool row does, so most lines cost a single search. Commands can appear inside any code, as strings."""
    if family not in _ROWS_FOR:
        rows = [(e, l, rx, where == CMD) for e, l, rx, where in COMPILED if where in (ANY, CMD, family)]
        rows.sort(key=lambda row: row[1] in BY_SHAPE)       # where a sure row and a shape row both match, sure wins
        any_row = re.compile('|'.join(f'(?:{rx.pattern})' for _, _, rx, _ in rows) + '|'
                             + '|'.join(f'(?:{rx.pattern})' for _, rx, _ in TOOLS))
        _ROWS_FOR[family] = (rows, any_row)
    return _ROWS_FOR[family]


def command_rows(shell_block: bool):
    """The rows that apply to a command an instruction file tells the model to run: all shell rows inside a shell
    block, only whole commands inside a `code span`, where a bare `>` is usually not a redirect."""
    return [(e, l, rx) for e, l, rx, where in COMPILED if where == CMD or (shell_block and where == SH)]


def package_effects(name: str):
    """(effects, package) for an imported name: the longest PACKAGES key it is, or sits under."""
    def under(k):
        return name == k or name.startswith((k + '.', k + '/')) or (k.endswith('/') and name.startswith(k))
    best = max((k for k in PACKAGES if under(k)), key=len, default=None)
    return (PACKAGES[best], best) if best else ((), None)
