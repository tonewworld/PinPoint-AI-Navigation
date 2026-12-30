const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('../out/adapters/lua/navigation');
function refs(snippet) {
  const text = snippet.replace(/[@|]/g, '');
  const markers = Array.from(snippet.matchAll(/[@|]/g), (m, i) => ({ start: m.index - i, tag: m[0] }));
  const declaration = markers.find((m) => m.tag === '@').start;
  const uses = markers.filter((m) => m.tag === '|').map((m) => m.start);
  const name = text.slice(declaration).match(/^\w+/)[0];
  for (const pos of [declaration, ...uses]) {
    const local = inspect(text, pos, name, new Set()).selected;
    assert.deepEqual(local, { declaration, uses }, snippet);
  }
}
test('local reads, writes and indexed keys are distinct from field names and labels', () => {
  refs('local @x = 1; |x = |x + 1; local t = {x = |x, [|x] = obj.x}; t.x = |x; obj:x(|x)');
  refs('local @x\nlocal t = { x = function(x) return x end }\n::x:: goto x\nreturn |x');
  refs('local @M = {}\nfunction |M:x() return |M.y end\nfunction |M.z() end\nreturn |M');
  refs('local @x = 1; function obj:x() return |x end; return |x.x');
  refs('local @unused; local t = { unused = true }; print(t.unused)');
});

test('initializers use the previous binding, including closures and multiple declarations', () => {
  refs('local @x = 0; local a, x = f(|x),\n  |x + 2; print(x, a)');
  refs('local x = 0; local a, @x = f(x),\n  x + 2; print(|x, a)');
  refs('local @x = 7; local x = function() return |x end; return x()');
  refs('local @x = x or 0; local f = function() return |x end; local x; return x');
  refs('local a, @b, c; a, |b, c = |b, a, c');
  refs('local @x <const>, stream <close> = 1, open(); return |x');
});

test('locals, recursion and parameters distinguish nested and sibling functions', () => {
  refs('local function @f(n) if n > 0 then return |f(n-1) end end; local cb = |f; |f(3)');
  refs('local @x = 0; local function outer() return function() |x = |x + 1 end end; f(|x)');
  refs('local @x = 1; function T:f(x) return x end; function T:g() return |x end');
  refs('function T:f(a, @x, ...) return function() return |x end end; function T:g(x) return x end');
  refs('local @self = {}; function T:f() self:run() end; function T.g() |self:run() end');
  refs('local @x; local f = function(x) return x end; return |x');
  refs('local @f; function |f() return |f end; |f()');
});

test('repeated declaration names stay local even when shadowed immediately', () => {
  refs('local @_, _, value = get(); return _, value');
  refs('local _, @_, value = get(); return |_, value');
  refs('return function(@_, _, value) return _, value end');
  refs('return function(_, @_, value) return |_, value end');
});

test('branches, loop variables and repeat conditions obey Lua visibility', () => {
  refs('local @x; if |x then local x; print(x) elseif |x then print(|x) else local x end; return |x');
  refs('do local @x; while |x do local x = |x; print(x) end; print(|x) end; print(x)');
  refs('local @i = 2; for i = |i, 5, |i do print(i) end; return |i');
  refs('local i = 2; for @i = i, 5 do print(|i) end; return i');
  refs('for k, @v in pairs(v) do log(k, |v); do local v; log(v) end end; print(v)');
  refs('repeat local @x = read(); use(|x) until valid(|x) and |x > 0; print(x)');
});

test('UTF-16 offsets survive CRLF, strings, escaped newlines and comments', () => {
  refs('local @x = "汉字🙂"; print("🙂", |x)\r\n-- x\r\nreturn |x');
  refs('local @x = [=[x\nx]=]\n|x = "x"; --[==[ local x = x ]==]\n|x = |x .. "x"');
  refs('local @x = "hello\\\r\nx"; print(|x); local y = "abc\\z\n x"; print(|x)');
  refs('local @x = require "x"\n|x:f(); f { x = |x }; |x "x"');
});
