/**
 * 编译器补全的类型感知过滤：容器成员白名单 + 接收者类型推断。
 *
 * 回归背景：CPP_MEMBERS 是所有 STL 类型的成员并集，`. ` 一按就整表弹出，
 * 于是 `queue<int> q; q.` 也会看到 push_back（queue 根本没这个成员）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CPP_MEMBERS,
  CPP_CONTAINER_MEMBERS,
  cppAccessKind,
  cppMemberReceiver,
  cppDeclaredContainer,
  cppReceiverMembers,
  localCompletionContext,
} from '../lib/compiler/completions.js';

const known = new Set(CPP_MEMBERS.map((m) => m.label));
const labelsAt = (source, lineText, column) =>
  cppReceiverMembers(source, lineText, column, CPP_MEMBERS).map((m) => m.label);

test('成员白名单：每个 label 都真实存在于 CPP_MEMBERS（防表漂移）', () => {
  for (const [container, labels] of Object.entries(CPP_CONTAINER_MEMBERS)) {
    for (const label of labels) {
      assert.ok(known.has(label), `${container} 白名单里的 ${label} 不在 CPP_MEMBERS`);
    }
  }
});

test('容器适配器只暴露自己的接口：queue 不出 push_back / top', () => {
  const labels = cppReceiverMembers('queue<int> q;\nq.', 'q.', 3, CPP_MEMBERS).map((m) => m.label);
  assert.ok(labels.includes('push'));
  assert.ok(labels.includes('front'));
  assert.ok(labels.includes('back'));
  assert.ok(!labels.includes('push_back'));
  assert.ok(!labels.includes('push_front'));
  assert.ok(!labels.includes('top'));
  assert.ok(!labels.includes('begin'));
});

test('priority_queue / stack 只有 push-pop-top，没有 front/back', () => {
  const pq = cppReceiverMembers(
    'priority_queue<int, vector<int>, greater<int>> pq;\npq.',
    'pq.',
    4,
    CPP_MEMBERS,
  ).map((m) => m.label);
  assert.ok(pq.includes('top'));
  assert.ok(!pq.includes('front'));
  assert.ok(!pq.includes('back'));
  assert.ok(!pq.includes('push_back'));

  const st = cppReceiverMembers('stack<int> st;\nst.', 'st.', 4, CPP_MEMBERS).map((m) => m.label);
  assert.ok(st.includes('top'));
  assert.ok(!st.includes('front'));
});

test('vector 有 push_back 但没有 push / top', () => {
  const labels = cppReceiverMembers('vector<int> v;\nv.', 'v.', 3, CPP_MEMBERS).map((m) => m.label);
  assert.ok(labels.includes('push_back'));
  assert.ok(labels.includes('emplace_back'));
  assert.ok(labels.includes('capacity'));
  assert.ok(!labels.includes('push'));
  assert.ok(!labels.includes('top'));
  assert.ok(!labels.includes('substr'));
});

test('string / map / set 各自的成员表', () => {
  const s = cppReceiverMembers('string s;\ns.', 's.', 3, CPP_MEMBERS).map((m) => m.label);
  assert.ok(s.includes('substr'));
  assert.ok(s.includes('c_str'));
  assert.ok(!s.includes('push'));

  const mp = cppReceiverMembers('map<string, vector<int>> mp;\nmp.', 'mp.', 4, CPP_MEMBERS).map((m) => m.label);
  assert.ok(mp.includes('lower_bound'));
  assert.ok(mp.includes('contains'));
  assert.ok(!mp.includes('push_back'));

  const se = cppReceiverMembers('set<int> se;\nse.', 'se.', 4, CPP_MEMBERS).map((m) => m.label);
  assert.ok(se.includes('insert'));
  assert.ok(!se.includes('push_back'));
});

test('标准流对象按名字认类型：cout. 只出 put/flush/precision', () => {
  assert.deepEqual(labelsAt('int main(){\ncout.', 'cout.', 6), ['put', 'flush', 'precision']);
  assert.deepEqual(labelsAt('int main(){\ncin.', 'cin.', 5), ['ignore', 'get', 'getline', 'peek']);
});

test('推不出类型时保留整表（不猜）', () => {
  const full = CPP_MEMBERS.length;
  assert.equal(cppReceiverMembers('int x;\nx.', 'x.', 3, CPP_MEMBERS).length, full);
  assert.equal(cppReceiverMembers('node->', 'node->', 7, CPP_MEMBERS).length, full);
  assert.equal(cppReceiverMembers('a.b.', 'a.b.', 5, CPP_MEMBERS).length, full);
  assert.equal(cppReceiverMembers('', '.', 2, CPP_MEMBERS).length, full);
});

test('cppMemberReceiver：取光标前紧邻的接收者标识符', () => {
  assert.equal(cppMemberReceiver('q.', 3), 'q');
  assert.equal(cppMemberReceiver('    v.pu', 9), 'v');
  assert.equal(cppMemberReceiver('p->', 4), 'p');
  assert.equal(cppMemberReceiver('a.b.', 5), 'b');
  assert.equal(cppMemberReceiver('std::sort(', 11), null);
  assert.equal(cppMemberReceiver('1.5', 4), null);
});

test('cppDeclaredContainer：模板参数 / std:: 前缀 / 嵌套尖括号都能认', () => {
  assert.equal(cppDeclaredContainer('queue<int> q;\nq.push();', 'q'), 'queue');
  assert.equal(cppDeclaredContainer('std::vector<std::pair<int, int>> v;', 'v'), 'vector');
  assert.equal(cppDeclaredContainer('priority_queue<int, vector<int>, greater<int>> pq;', 'pq'), 'priority_queue');
  assert.equal(cppDeclaredContainer('unordered_map<string, int> cnt;', 'cnt'), 'unordered_map');
  assert.equal(cppDeclaredContainer('void solve(vector<int>& a, int n) {}', 'a'), 'vector');
  assert.equal(cppDeclaredContainer('array<int, 10> f;', 'f'), 'array');
  assert.equal(cppDeclaredContainer('queue<int> q; // vector<int> q;', 'q'), 'queue');
  assert.equal(cppDeclaredContainer('auto q = std::queue<int>();', 'q'), 'queue');
  assert.equal(cppDeclaredContainer('class Node { public: std::string text; };', 'text'), 'string');
});

test('cppDeclaredContainer：非容器声明与非声明语句', () => {
  // 非容器类型 → 不猜（调用方回整表）
  assert.equal(cppDeclaredContainer('int q;', 'q'), null);
  assert.equal(cppDeclaredContainer('auto q = make();', 'q'), null);
  // 语句关键字不算声明，不会把前面的正确声明冲掉（return 行极其常见）
  assert.equal(cppDeclaredContainer('queue<int> q;\nint f() { return q; }', 'q'), 'queue');
  // 局部变量遮蔽：最后一次真实声明说了算
  assert.equal(cppDeclaredContainer('vector<int> v;\n{ int v; v = 0; }', 'v'), null);
});

const locals = (source, language = 'cpp') => new Map(
  localCompletionContext(source, language).symbols.map((symbol) => [symbol.label, symbol.kind]),
);

test('本地 C++ 名字包含短名、参数、模板函数、多声明、结构化绑定和别名', () => {
  const source = `#include <bits/stdc++.h>
    #define MAX_SIZE 1000
    using ll = long long;
    template<class T> vector<T> go(const vector<T>& data, ll n) {
      int x{0}, y{1}, *ptr, dist[MAX_SIZE];
      vector<int> edges(n), seen(n, 0);
      auto dfs = [&](int parent){ return parent; };
      for (auto &[to, cost] : edges) {
  `;
  assert.deepEqual(Object.fromEntries(locals(source)), {
    MAX_SIZE: 'Constant', ll: 'Class', go: 'Function', data: 'Variable', n: 'Variable',
    x: 'Variable', y: 'Variable', ptr: 'Variable', dist: 'Variable', edges: 'Variable',
    seen: 'Variable', dfs: 'Function', to: 'Variable', cost: 'Variable',
  });
});

test('本地 C++ 名字区分定义和调用，函数、循环及其形参退出作用域后不泄漏', () => {
  const source = `int f(int previous) { int local; return previous; }
    int g(int hidden);
    int main() { int n; f(n); for (int i=0;i<n;++i) { int j; } `;
  assert.deepEqual(Object.fromEntries(locals(source)), { f: 'Function', g: 'Function', main: 'Function', n: 'Variable' });
  assert.ok(locals(source + 'for (int idx=0; idx<n; ++idx) {').has('idx'));
  assert.ok(locals(source + 'auto dfs = [&](auto&& self, int u) {').has('self'));
});

test('本地候选跳过 C++ 注释、字符、转义字符串与原始字符串，光标在其中时禁用补全', () => {
  const source = String.raw`// int ghost;
    /* int fake; { */ int count = 1'000;
    cout << "\"; int trap; \"" << R"tag( "; int missing; )tag" << '}';
    int 总数;`;
  assert.deepEqual([...locals(source).keys()], ['count', '总数']);
  for (const suffix of ['// ', '/*\n', '"', "'", 'R"tag( "']) {
    assert.equal(localCompletionContext(source + suffix).inLiteral, true);
  }
});

test('成员表复用光标前声明，可识别容器参数和类型别名，离开同名内层声明恢复外层类型', () => {
  const source = 'using Q = std::queue<int>; void run(const Q& q) { ';
  const labels = (prefix) => labelsAt(localCompletionContext(prefix), 'q.', 3);
  assert.ok(labels(source).includes('push'));
  assert.ok(labels(source + '{ vector<int> a, q;').includes('push_back'));
  assert.ok(!labels(source + '{ vector<int> a, q; } // stack<int> q;\n').includes('push_back'));
  assert.equal(labels(source + 'for (auto& q : input) {').length, CPP_MEMBERS.length);
  assert.ok(!labelsAt('deque<int> q;', 'q.', 3).includes('reserve'));
});

test('成员访问允许下标、调用、空格与中文，不把链式成员误认成同名局部变量', () => {
  for (const text of ['a[i].', 'get().pu', '队列 . pu']) {
    assert.equal(cppAccessKind(text, text.length + 1), 'dot');
  }
  assert.equal(cppAccessKind('1.5', 4), null);
  assert.equal(cppAccessKind('p -> pu', 8), 'arrow');
  assert.equal(cppAccessKind('std::ve', 8), 'scope');
  assert.ok(!labelsAt('queue<int> 队列;', '队列 . pu', 8).includes('push_back'));
  assert.equal(labelsAt('queue<int> q;', 'obj.q.', 7).length, CPP_MEMBERS.length);
});

test('本地 Python 名字支持缩进作用域、导入别名、参数、赋值、解包和循环', () => {
  const source = `import heapq as h
from sys import stdin
def old(a):
    gone = a
def bfs(n: int, start=0, *args, **kwargs):
    dist: list[int] = []
    x, y = map(int, input().split())
    for to, cost in edges:
        `;
  assert.deepEqual(Object.fromEntries(locals(source, 'python')), {
    h: 'Module', stdin: 'Module', old: 'Function', bfs: 'Function', n: 'Variable',
    start: 'Variable', args: 'Variable', kwargs: 'Variable', dist: 'Variable', x: 'Variable',
    y: 'Variable', to: 'Variable', cost: 'Variable',
  });
  assert.deepEqual([...locals(source + 'pass\n', 'python').keys()], ['h', 'stdin', 'old', 'bfs']);
});

test('Python 忽略注释与多行字符串，光标在未闭合字符串内时禁用补全', () => {
  const source = `# hidden = 1\nx = r'''\ndef ghost():\n    pass\n'''\ny = "trap = 3"\n`;
  assert.deepEqual([...locals(source, 'python').keys()], ['x', 'y']);
  assert.ok(localCompletionContext(source + 'f"""abc\n', 'python').inLiteral);
  assert.ok(localCompletionContext(source + '# ', 'python').inLiteral);
});

test('本地补全能够找到千余条声明后的短名字，不因重复声明而重复生成候选', () => {
  const source = 'int nextValue;\n'.repeat(1200) + 'long long dp;';
  assert.deepEqual(localCompletionContext(source).symbols.map((entry) => entry.label), ['nextValue', 'dp']);
});
