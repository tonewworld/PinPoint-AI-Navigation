/** Small, public, hand-labelled queries. No examples are collected from the user's workspace. */
const cases = [
  {
    language: 'lua',
    symbol: 'paint',
    extension: 'lua',
    target: 'local Canvas = {}\nfunction Canvas:paint(layer) end\nreturn Canvas',
    other: 'local House = {}\nfunction House:paint(color) end\nreturn House',
    caller:
      'local canvas = app:canvas()\nlocal house = app:house()\ncanvas:paint(1)\nhouse:paint("red")\ncanvas:paint(2)',
    rows: [2, 4],
  },
  {
    language: 'python',
    symbol: 'paint',
    extension: 'py',
    target: 'class Canvas:\n    def paint(self, layer: int): pass',
    other: 'class House:\n    def paint(self, color: str): pass',
    caller:
      'from canvas import Canvas\nfrom house import House\ndef draw(canvas: Canvas, house: House):\n    canvas.paint(1)\n    house.paint("red")\n    canvas.paint(2)',
    rows: [3, 5],
  },
  {
    language: 'csharp',
    symbol: 'Paint',
    extension: 'cs',
    target: 'public class Canvas {\n    public void Paint(int layer) {}\n}',
    other: 'public class House {\n    public void Paint(string color) {}\n}',
    caller:
      'class Window {\n    void Show(Canvas canvas, House house) {\n        canvas.Paint(1);\n        house.Paint("red");\n        canvas.Paint(2);\n    }\n}',
    rows: [2, 4],
  },
  ...['javascript', 'typescript'].map((language) => {
    const ts = language === 'typescript';
    return {
      language,
      symbol: 'paint',
      extension: ts ? 'ts' : 'js',
      target: 'export class Canvas {\n    paint(layer' + (ts ? ': number' : '') + ') {}\n}',
      other: 'export class House {\n    paint(color' + (ts ? ': string' : '') + ') {}\n}',
      caller:
        'import { Canvas } from "./canvas";\nimport { House } from "./house";\nconst canvas = new Canvas();\nconst house = new House();\ncanvas.paint(1);\nhouse.paint("red");\ncanvas.paint(2);',
      rows: [4, 6],
    };
  }),
  {
    language: 'cpp',
    symbol: 'paint',
    extension: 'hpp',
    callerExtension: 'cpp',
    target: 'struct Canvas {\n    void paint(int layer) {}\n};',
    other: 'struct House {\n    void paint(const char* color) {}\n};',
    caller:
      '#include "canvas.hpp"\n#include "house.hpp"\nvoid display(Canvas& canvas, House& house) {\n    canvas.paint(1);\n    house.paint("red");\n    canvas.paint(2);\n}',
    rows: [3, 5],
  },
  {
    language: 'c',
    symbol: 'paint',
    extension: 'c',
    target: '#include "canvas.h"\nvoid paint(int layer) {}',
    other: 'static void paint(const char* color) {}\nvoid recolor(void) { paint("red"); }',
    caller: '#include "canvas.h"\nvoid render(void) {\n    paint(1);\n    paint(2);\n}',
    rows: [2, 3],
    extra: { 'canvas.h': 'void paint(int layer);' },
  },
];
module.exports = cases.map((c) => {
  const target = 'canvas.' + c.extension,
    caller = 'main.' + (c.callerExtension || c.extension);
  return {
    language: c.language,
    symbol: c.symbol,
    target,
    caller,
    files: {
      [target]: c.target,
      ['house.' + c.extension]: c.other,
      [caller]: c.caller,
      ...c.extra,
    },
    definitions: [[target, 1, c.target.split('\n')[1].indexOf(c.symbol)]],
    references: c.rows.map((i) => [caller, i, c.caller.split('\n')[i].indexOf(c.symbol)]),
  };
});
