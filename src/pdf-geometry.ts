import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

type Matrix = [number, number, number, number, number, number];

export interface Glyph {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  run: number;
  font?: string;
  code?: number;
}

export interface Drawing {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points: { x: number; y: number }[];
  kind: 'line' | 'polygon' | 'curve';
}

export interface PageGeometry {
  glyphs: Glyph[];
  drawings: Drawing[];
}

interface PdfOperators {
  fnArray: number[];
  argsArray: (unknown[] | null)[];
}

interface State {
  matrix: Matrix;
  textMatrix: Matrix;
  line: [number, number];
  x: number;
  size: number;
  hScale: number;
  charSpace: number;
  wordSpace: number;
  leading: number;
  rise: number;
  font?: string;
}

const identity: Matrix = [1, 0, 0, 1, 0, 0];

function combine(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

function point(matrix: Matrix, x: number, y: number) {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5] };
}

const paintedPaths: number[] = [OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke,
  OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];

function drawing(matrix: Matrix, args: unknown[], results: Drawing[]) {
  const operation = args[0] as number;
  const paths = args[1] as (ArrayLike<number> | null)[] | undefined;
  if (!paths || !paintedPaths.includes(operation)) return;
  const stroke = operation === OPS.stroke || operation === OPS.closeStroke;
  for (const path of paths) {
    if (!path) continue;
    let points: Drawing['points'] = [];
    let curved = false;
    const finish = () => {
      if (points.length < 2) return;
      const xs = points.map(p => p.x);
      const ys = points.map(p => p.y);
      results.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs),
        y2: Math.max(...ys), points, kind: curved ? 'curve' : stroke ? 'line' : 'polygon' });
    };
    for (let i = 0; i < path.length;) {
      const kind = path[i++];
      const count = kind === 0 || kind === 1 ? 1 : kind === 2 ? 3 : kind === 3 ? 2 : 0;
      if (kind === 0 && points.length) {
        finish();
        points = [];
        curved = false;
      }
      if (kind === 2 || kind === 3) curved = true;
      for (let n = 0; n < count; n++, i += 2) {
        const next = point(matrix, path[i], path[i + 1]);
        if (stroke && !curved && kind === 1 && points.length > 1) {
          finish();
          points = [points.at(-1)!];
        }
        points.push(next);
      }
    }
    finish();
  }
}

/** Recover positioned glyphs and paths for horizontal text from PDF.js paint operators. */
export function readGeometry(list: PdfOperators, viewport: number[], fontName?: (id: string) => string | undefined): PageGeometry {
  let current: State = { matrix: viewport as Matrix, textMatrix: identity, line: [0, 0], x: 0,
    size: 0, hScale: 1, charSpace: 0, wordSpace: 0, leading: 0, rise: 0 };
  const frames: State[] = [];
  const glyphs: Glyph[] = [];
  const drawings: Drawing[] = [];
  const fonts = new Map<string, string | undefined>();
  let run = 0;
  const moveText = (x: number, y: number) => {
    current.line = [current.line[0] + x, current.line[1] + y];
    current.x = current.line[0];
  };
  for (const [index, op] of list.fnArray.entries()) {
    const args = list.argsArray[index] ?? [];
    const n = args as number[];
    switch (op) {
      case OPS.save: frames.push({ ...current }); break;
      case OPS.restore: current = frames.pop() ?? current; break;
      case OPS.transform: current.matrix = combine(current.matrix, n as Matrix); break;
      case OPS.beginText:
        run++;
        current.textMatrix = identity;
        current.line = [0, 0];
        current.x = 0;
        break;
      case OPS.setTextMatrix:
        current.textMatrix = args[0] as Matrix;
        current.line = [0, 0];
        current.x = 0;
        break;
      case OPS.setFont: {
        const id = args[0] as string;
        current.size = n[1];
        if (!fonts.has(id)) fonts.set(id, fontName?.(id));
        current.font = fonts.get(id);
        break;
      }
      case OPS.setHScale: current.hScale = n[0] / 100; break;
      case OPS.setCharSpacing: current.charSpace = n[0]; break;
      case OPS.setWordSpacing: current.wordSpace = n[0]; break;
      case OPS.setLeading: current.leading = -n[0]; break;
      case OPS.setTextRise: current.rise = n[0]; break;
      case OPS.moveText: moveText(n[0], n[1]); break;
      case OPS.setLeadingMoveText:
        current.leading = n[1];
        moveText(n[0], n[1]);
        break;
      case OPS.nextLine: moveText(0, current.leading); break;
      case OPS.showText: {
        const chars = args[0] as (number | { unicode: string; width: number; isSpace: boolean; originalCharCode?: number })[];
        const matrix = combine(current.matrix, current.textMatrix);
        const size = Math.abs(current.size);
        const scale = current.hScale * Math.sign(current.size);
        let advance = 0;
        for (const char of chars) {
          if (typeof char === 'number') {
            advance -= char * size / 1000;
            continue;
          }
          const width = char.width * size / 1000;
          if (char.unicode && Math.abs(matrix[1]) < .2 && Math.abs(matrix[2]) < .2) {
            const coordinate = point(matrix, current.x + advance * scale, current.line[1] + current.rise);
            glyphs.push({ ...coordinate, run, text: char.unicode, size: size * Math.abs(matrix[3]),
              width: width * Math.abs(matrix[0] * scale), font: current.font, code: char.originalCharCode });
          }
          advance += width + current.charSpace + (char.isSpace ? current.wordSpace : 0);
        }
        current.x += advance * scale;
        break;
      }
      case OPS.constructPath: drawing(current.matrix, args, drawings); break;
    }
  }
  return { glyphs, drawings };
}
