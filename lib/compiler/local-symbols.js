const identifier = /^[\p{ID_Start}_][\p{ID_Continue}]*$/u;
const validName = (token) => !!token && identifier.test(token);
const cppModifiers = new Set(['const', 'constexpr', 'consteval', 'constinit', 'static', 'extern', 'inline', 'virtual', 'mutable', 'volatile', 'friend', 'register', 'typename', 'thread_local']);
const numericTypes = new Set(['unsigned', 'signed', 'long', 'short', 'int', 'char', 'double']);
const controls = new Set(['for', 'if', 'while', 'switch', 'catch']);

function tokenize(source, python) {
  const pattern = python
    ? /\n[ \t]*|#[^\n]*|(?:[rfbu]{1,2})?(?:'''|"""|'|")|[\p{ID_Start}_]\p{ID_Continue}*|\d\w*|[<>=!]=|:=|\S/giu
    : /\/\/[^\n]*|\/\*|#[^\n]*|(?:u8?|U|L)?R"[^\s()\\]{0,16}\(|[\p{ID_Start}_]\p{ID_Continue}*|\d[\w']*|::|->|\.\.\.|\S/gu;
  const tokens = [];
  let match;
  while ((match = pattern.exec(source))) {
    const token = match[0];
    if (token.startsWith('//') || token.startsWith('#')) {
      if (!python && token.startsWith('#')) {
        const macro = token.match(/^#\s*define\s+([\p{ID_Start}_]\p{ID_Continue}*)(\()?/u);
        if (macro) tokens.push('#define', macro[1], macro[2] ? 'Function' : 'Constant', ';');
      } else if (pattern.lastIndex === source.length) return { tokens, inLiteral: true };
      continue;
    }
    if (token === '/*' || token.includes('R"')) {
      const close = token === '/*' ? '*/' : ')' + token.slice(token.indexOf('"') + 1, -1) + '"';
      const end = source.indexOf(close, pattern.lastIndex);
      if (end < 0) return { tokens, inLiteral: true };
      pattern.lastIndex = end + close.length;
      if (token !== '/*') tokens.push('0');
      continue;
    }
    if (/^[rfbu]*['"]/i.test(token)) {
      const quote = token.replace(/^[rfbu]+/i, '');
      let offset = pattern.lastIndex;
      while (offset < source.length && !source.startsWith(quote, offset)) {
        if (quote.length === 1 && source[offset] === '\n') break;
        offset += source[offset] === '\\' ? 2 : 1;
      }
      if (offset >= source.length) return { tokens, inLiteral: true };
      pattern.lastIndex = offset + (source[offset] === '\n' ? 0 : quote.length);
      tokens.push('0');
      continue;
    }
    tokens.push(token);
  }
  return { tokens, inLiteral: false };
}

function afterGroup(tokens, start, open, close) {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    if (tokens[index] === open) depth++;
    if (tokens[index] === close && --depth === 0) return index + 1;
  }
  return tokens.length;
}

function splitItems(tokens, cpp = false) {
  const result = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === ',' && depth === 0) {
      result.push(tokens.slice(start, index));
      start = index + 1;
    } else if (token === '(' || token === '[' || token === '{' || (cpp && token === '<')) depth++;
    else if (token === ')' || token === ']' || token === '}' || (cpp && token === '>')) depth = Math.max(0, depth - 1);
  }
  result.push(tokens.slice(start));
  return result;
}

function cppType(tokens, start) {
  let index = start;
  while (cppModifiers.has(tokens[index])) index++;
  if (numericTypes.has(tokens[index])) {
    while (numericTypes.has(tokens[index])) index++;
  } else {
    if (tokens[index] === '::') index++;
    while (validName(tokens[index])) {
      index++;
      if (tokens[index] === '<') index = afterGroup(tokens, index, '<', '>');
      if (tokens[index] !== '::') break;
      index++;
    }
  }
  return index;
}

function cppSymbols(tokens, symbols, nonTypes, allScopes) {
  function declaration(statement, parameter = false, block = false) {
    let start = 0;
    if (statement[0] === 'template') start = afterGroup(statement, 1, '<', '>');
    const head = statement[start];
    if (head === '#define') return symbols.add(statement[1], statement[2], '宏');
    if (head === 'using' && statement[start + 2] === '=') {
      const type = statement[start + 3] === 'std' ? statement[start + 5] : statement[start + 3];
      return symbols.add(statement[start + 1], 'Class', '类型别名', type);
    }
    if (head === 'class' || head === 'struct' || head === 'enum' || head === 'namespace') {
      return symbols.add(statement[start + 1], head === 'namespace' ? 'Module' : 'Class', head);
    }
    const alias = head === 'typedef';
    if (alias) start++;
    if (nonTypes.has(statement[start])) return;
    const end = cppType(statement, start);
    if (end === start || end >= statement.length) return;
    const typeName = statement.slice(start, end).find((part) => validName(part) && part !== 'std' && !cppModifiers.has(part));
    const known = symbols.lookup(typeName);
    if (known && known.kind !== 'Class') return;
    const type = known?.type ?? typeName;
    if (typeName === 'auto' && statement.includes('[') && !statement.slice(end, statement.indexOf('[')).some(validName)) {
      const close = statement.indexOf(']');
      for (const name of statement.slice(statement.indexOf('[') + 1, close)) symbols.add(name, 'Variable', '结构化绑定');
      return;
    }
    const detail = statement.slice(start, end).join(' ').replace(/\s*([:<>,])\s*/g, '$1');
    for (const item of splitItems(statement.slice(end), true)) {
      let index = 0;
      while (['&', '*', '...', 'const', 'volatile'].includes(item[index])) index++;
      const name = item[index];
      if (!validName(name)) continue;
      const next = item[index + 1];
      if (next && !['(', '[', '=', '{', ':'].includes(next)) continue;
      const lambda = next === '=' && item[index + 2] === '[';
      const argument = item[index + 2];
      const prototype = argument === ')' || (validName(argument) &&
        (numericTypes.has(argument) || cppModifiers.has(argument) || validName(item[index + 3])));
      const callable = lambda || (!parameter && next === '(' && (block || prototype));
      const constructor = item[index + 2] === 'std' && item[index + 3] === '::' ? index + 4 : index + 2;
      const explicitType = type === 'auto' && next === '=' && item[constructor + 1] === '<';
      symbols.add(name, alias ? 'Class' : callable ? 'Function' : 'Variable', detail, explicitType ? item[constructor] : type);
    }
  }

  function finish(statement, block, atCursor) {
    const control = controls.has(statement[0]);
    if (!control) declaration(statement, false, block);
    if (block && !allScopes) symbols.enter();
    const open = statement.indexOf('(');
    if (open < 0 || (!block && !allScopes && !atCursor)) return;
    const end = afterGroup(statement, open, '(', ')');
    const closed = statement[end - 1] === ')';
    if (!block && !allScopes && closed && !control) return;
    const params = statement.slice(open + 1, closed ? end - 1 : end);
    if (control) {
      const semi = params.indexOf(';');
      declaration(semi < 0 ? params : params.slice(0, semi));
    } else if (open > 1) {
      for (const part of splitItems(params, true)) declaration(part, true);
    }
  }

  let statement = [];
  let depth = 0;
  for (const token of tokens) {
    if (token === ':' && statement.length === 1 && ['public', 'private', 'protected'].includes(statement[0])) {
      statement = [];
      continue;
    }
    if (token === '{' && (depth || (statement.length &&
      !['class', 'struct', 'enum', 'namespace', 'union', 'do', 'else', 'try', 'template'].includes(statement[0]) &&
      !statement.includes(')') && (statement.at(-1) !== ']' || !statement.includes('='))))) {
      depth++;
      statement.push(token);
      continue;
    }
    if (token === '(' || token === '[') depth++;
    if (token === '}' && depth) {
      depth--;
      statement.push(token);
      continue;
    }
    if (token === ')' || token === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && (token === ';' || token === '{' || token === '}')) {
      finish(statement, token === '{', false);
      if (token === '}' && !allScopes) symbols.leave();
      statement = [];
    } else statement.push(token);
  }
  finish(statement, false, true);
}

function pythonSymbols(tokens, symbols) {
  const parents = [];
  let indent = 0;
  function finish(statement, atCursor) {
    if (!statement.length && !atCursor) return;
    while (parents.length && parents.at(-1) >= indent) {
      parents.pop();
      symbols.leave();
    }
    if (statement[0] === 'async') statement.shift();
    const head = statement[0];
    if (head === 'def' || head === 'class') {
      symbols.add(statement[1], head === 'def' ? 'Function' : 'Class', head);
      parents.push(indent);
      symbols.enter();
      if (head === 'def' && statement[2] === '(') {
        const end = afterGroup(statement, 2, '(', ')');
        for (const part of splitItems(statement.slice(3, end))) {
          symbols.add(part.find(validName), 'Variable', '参数');
        }
      }
    } else if (head === 'from' || head === 'import') {
      const items = statement.slice(statement.indexOf('import') + 1).filter((token) => token !== '(' && token !== ')');
      for (const part of splitItems(items)) symbols.add(part[part.indexOf('as') + 1], 'Module', '导入');
    } else {
      const loop = head === 'for';
      const end = loop ? statement.indexOf('in') : statement.findIndex((part) => part === '=' || part === ':' || part === ':=');
      if (end < 1) return;
      for (const part of splitItems(statement.slice(loop ? 1 : 0, end))) {
        if (part.length === 1) symbols.add(part[0], 'Variable', loop ? '循环变量' : '变量');
      }
    }
  }

  let statement = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.startsWith('\n') || token === ';') {
      if (depth) continue;
      finish(statement, false);
      if (token !== ';') indent = token.length - 1;
      statement = [];
    } else {
      if (token === '(' || token === '[' || token === '{') depth++;
      if (token === ')' || token === ']' || token === '}') depth = Math.max(0, depth - 1);
      statement.push(token);
    }
  }
  finish(statement, true);
}

export function collectLocalSymbols(source, python, keywords, nonTypes, allScopes = false) {
  const { tokens, inLiteral } = tokenize(source, python);
  if (inLiteral && !allScopes) return { inLiteral, symbols: [] };
  const visible = new Map();
  const scopes = [new Map()];
  const symbols = {
    lookup: (name) => visible.get(name),
    add(label, kind, detail, type) {
      if (!validName(label) || keywords.has(label)) return;
      const scope = scopes.at(-1);
      if (!scope.has(label)) scope.set(label, visible.get(label));
      visible.set(label, { label, kind, detail, type });
    },
    enter() { scopes.push(new Map()); },
    leave() {
      if (scopes.length === 1) return;
      for (const [name, previous] of scopes.pop()) {
        if (previous) visible.set(name, previous);
        else visible.delete(name);
      }
    },
  };
  if (python) pythonSymbols(tokens, symbols);
  else cppSymbols(tokens, symbols, nonTypes, allScopes);
  return { inLiteral, symbols: [...visible.values()] };
}
