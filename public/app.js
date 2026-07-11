const chatEl = document.getElementById('chat');
const stateViewEl = document.getElementById('stateView');
const formEl = document.getElementById('composer');
const inputEl = document.getElementById('messageInput');
const statusEl = document.getElementById('status');
const toolStatusEl = document.getElementById('toolStatus');
const viewModeBtn = document.getElementById('viewModeBtn');
const resetBtn = document.getElementById('resetBtn');
const VIEW_MODE_KEY = 'uiViewMode';
const DEVELOPER_MODE = 'developer';
const NORMIE_MODE = 'normie';
const PLACEHOLDER_NORMIE = 'Type your message...';
const PLACEHOLDER_DEVELOPER = 'Send a turn into the canonical JSON state...';

function renderToolStatus(toolContext = []) {
  if (!toolStatusEl) return;
  if (document.body.classList.contains('mode-normie')) {
    toolStatusEl.textContent = '';
    return;
  }

  if (!Array.isArray(toolContext) || toolContext.length === 0) {
    toolStatusEl.textContent = 'Tools: 0';
    return;
  }

  const last = toolContext[toolContext.length - 1];
  const lastName = last?.tool_call?.name || 'unknown';
  const lastStatus = last?.result?.ok ? 'ok' : 'fail';
  toolStatusEl.textContent = `Tools: ${toolContext.length} · last: ${lastStatus} (${lastName})`;
}

function escapeHtml(value = '') {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyInlineMarkdown(line = '') {
  return line
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*]+)\*(?=\s|$)/g, '$1<em>$2</em>');
}

function renderMarkdown(text = '') {
  const escaped = escapeHtml(text).replace(/\r\n/g, '\n');
  const codeBlocks = [];

  const withCodePlaceholders = escaped.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const token = `__CODE_BLOCK_${codeBlocks.length}__`;
    const languageClass = lang ? ` class="language-${lang}"` : '';
    codeBlocks.push(`<pre><code${languageClass}>${code.trimEnd()}</code></pre>`);
    return token;
  });

  function leadingSpaces(line = '') {
    const m = line.match(/^(\s*)/);
    return m ? m[1].length : 0;
  }

  function isListItem(line = '') {
    return /^\s*(?:[-*]|\d+[.)])\s+/.test(line);
  }

  function parseList(lines, startIndex) {
    const first = lines[startIndex];
    const firstMatch = first.match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
    if (!firstMatch) {
      return { html: '', nextIndex: startIndex };
    }

    const baseIndent = firstMatch[1].length;
    const ordered = /^\d+[.)]$/.test(firstMatch[2]);
    const tag = ordered ? 'ol' : 'ul';
    const items = [];
    let i = startIndex;

    while (i < lines.length) {
      if (!lines[i].trim()) {
        i += 1;
        continue;
      }

      const m = lines[i].match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
      if (!m) break;

      const indent = m[1].length;
      const marker = m[2];
      const sameType = ordered ? /^\d+[.)]$/.test(marker) : /^[-*]$/.test(marker);
      if (indent < baseIndent || (indent === baseIndent && !sameType)) break;
      if (indent > baseIndent) break;

      const contentLines = [m[3]];
      let childHtml = '';
      i += 1;

      while (i < lines.length) {
        if (!lines[i].trim()) {
          const lookahead = lines.slice(i + 1).findIndex((line) => line.trim());
          if (lookahead === -1) {
            i = lines.length;
            break;
          }
          const nextIndex = i + 1 + lookahead;
          const nextLine = lines[nextIndex];
          if (isListItem(nextLine) && leadingSpaces(nextLine) <= baseIndent) {
            i = nextIndex;
            break;
          }
          i = nextIndex;
        }

        const next = lines[i];
        if (!next.trim()) continue;

        if (isListItem(next)) {
          const nextIndent = leadingSpaces(next);
          if (nextIndent <= baseIndent) break;
          const nested = parseList(lines, i);
          childHtml += nested.html;
          i = nested.nextIndex;
          continue;
        }

        const nextIndent = leadingSpaces(next);
        if (nextIndent > baseIndent) {
          contentLines.push(next.trim());
          i += 1;
          continue;
        }

        break;
      }

      const content = applyInlineMarkdown(contentLines.join('<br>'));
      items.push(`<li>${content}${childHtml}</li>`);
    }

    return { html: `<${tag}>${items.join('')}</${tag}>`, nextIndex: i };
  }

  const lines = withCodePlaceholders.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const tokenMatch = line.match(/^__CODE_BLOCK_(\d+)__$/);
    if (tokenMatch) {
      blocks.push(line);
      i += 1;
      continue;
    }

    const headingMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${applyInlineMarkdown(headingMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(`<blockquote>${quoteLines.map((q) => applyInlineMarkdown(q)).join('<br>')}</blockquote>`);
      continue;
    }

    if (isListItem(line)) {
      const parsed = parseList(lines, i);
      blocks.push(parsed.html);
      i = parsed.nextIndex;
      continue;
    }

    const paragraphLines = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (/^\s*(#{1,3})\s+/.test(current)) break;
      if (/^\s*>\s?/.test(current)) break;
      if (isListItem(current)) break;
      if (/^__CODE_BLOCK_(\d+)__$/.test(current)) break;
      paragraphLines.push(current);
      i += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push(`<p>${paragraphLines.map((p) => applyInlineMarkdown(p)).join('<br>')}</p>`);
    }
  }

  const html = blocks.join('');

  let finalHtml = html;
  for (let i = 0; i < codeBlocks.length; i += 1) {
    finalHtml = finalHtml.replace(`__CODE_BLOCK_${i}__`, codeBlocks[i]);
  }

  return finalHtml;
}

function fmtProps(props = {}) {
  return `kind=${props.kind} · stability=${props.stability} · salience=${Number(props.salience ?? 0).toFixed(2)} · emotion=${Number(props.emotion ?? 0).toFixed(2)} · confidence=${Number(props.confidence ?? 0).toFixed(2)} · status=${props.status}`;
}

function renderConversation(state) {
  chatEl.innerHTML = '';
  for (const item of (state.state.recent_conversation || state.state.conversation || [])) {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${item.role}`;

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${item.role} · ${item.id} · ${item.ts}`;

    const text = document.createElement('div');
    text.className = 'text';
    if (item.role === 'assistant') {
      text.classList.add('markdown');
      text.innerHTML = renderMarkdown(item.text);
    } else {
      text.textContent = item.text;
    }

    const props = document.createElement('div');
    props.className = 'props';
    props.textContent = item.props ? fmtProps(item.props) : '';

    bubble.append(meta, text, props);
    chatEl.appendChild(bubble);
  }
  chatEl.scrollTop = chatEl.scrollHeight;
}

function renderState(state) {
  stateViewEl.textContent = JSON.stringify(state, null, 2);
  renderConversation(state);
}

function applyViewMode(mode) {
  const normalizedMode = mode === NORMIE_MODE ? NORMIE_MODE : DEVELOPER_MODE;
  document.body.classList.toggle('mode-normie', normalizedMode === NORMIE_MODE);
  if (viewModeBtn) {
    viewModeBtn.textContent = normalizedMode === NORMIE_MODE
      ? 'Dev View'
      : 'Normie View';
  }
  if (normalizedMode === NORMIE_MODE && statusEl) {
    statusEl.textContent = '';
  }
  if (inputEl) {
    inputEl.placeholder = normalizedMode === NORMIE_MODE ? PLACEHOLDER_NORMIE : PLACEHOLDER_DEVELOPER;
  }
  renderToolStatus();
  localStorage.setItem(VIEW_MODE_KEY, normalizedMode);
}

async function fetchState() {
  const res = await fetch('/api/state');
  const state = await res.json();
  renderState(state);
  renderToolStatus();
}

async function sendMessage(message) {
  statusEl.textContent = document.body.classList.contains('mode-normie')
    ? 'Thinking...'
    : 'Running turn...';
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message })
  });
  const data = await res.json();
  if (!res.ok) {
    statusEl.textContent = data.error || 'Request failed';
    return;
  }
  renderState(data.state);
  renderToolStatus(data.tool_context);
  if (document.body.classList.contains('mode-normie')) {
    statusEl.textContent = '';
  } else {
    const opCount = Array.isArray(data?.output?.ops) ? data.output.ops.length : 0;
    const mode = data?.output?.type || data?.output?.mode || '';
    statusEl.textContent = `Assistant (${mode}) replied · ${opCount} op(s).`;
  }
}

formEl.addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = inputEl.value.trim();
  if (!message) return;
  inputEl.value = '';
  await sendMessage(message);
});

inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    formEl.requestSubmit();
  }
});

resetBtn.addEventListener('click', async () => {
  const confirmed = confirm('Reset the canonical state? This will erase the current conversation history.');
  if (!confirmed) return;
  await fetch('/api/reset', { method: 'POST' });
  statusEl.textContent = 'State reset.';
  await fetchState();
});

viewModeBtn.addEventListener('click', () => {
  const isNormieMode = document.body.classList.contains('mode-normie');
  applyViewMode(isNormieMode ? DEVELOPER_MODE : NORMIE_MODE);
});

applyViewMode(localStorage.getItem(VIEW_MODE_KEY));

fetchState();
