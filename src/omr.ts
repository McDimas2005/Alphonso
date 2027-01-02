import { glyphs } from './scan-glyphs.ts';
import { bottomStep, majorKeyForSignature, measureLength, meterLength, pitchName } from './score.ts';
import type { Accidental, Clef, Duration, Layout, Measure, NoteEvent, Part } from './score.ts';

interface Band { start: number; end: number; center: number }
interface Staff {
  lines: Band[];
  space: number;
  left: number;
  right: number;
}
interface Head {
  x: number;
  y: number;
  position: number;
  quality: number;
  hollow: boolean;
  stem?: { x: number; tip: number; up: boolean };
}
interface StaffReading {
  measures: Measure[];
  clef?: Clef;
  key?: string;
  meter?: string;
  text?: { left: number; right: number; top: number; bottom: number; space: number;
    lyricBottom: number; onsets: ScanEvent[][] };
}
interface Header { clef?: Clef; end: number; key?: string; meter?: string }
interface Match { x: number; size: number; score: number }
interface ScanEvent { x: number; note: NoteEvent }
export interface Raster { width: number; height: number; pixels: Uint8ClampedArray }
export interface PageReading { page: number; groups: StaffReading[][] }

function runs(start: number, end: number, check: (position: number) => boolean): Band[] {
  const result: Band[] = [];
  let first: number | undefined;
  for (let i = start; i <= end + 1; i++) {
    if (i <= end && check(i)) {
      first ??= i;
    } else if (first !== undefined) {
      result.push({ start: first, end: i - 1, center: Math.round((first + i - 1) / 2) });
      first = undefined;
    }
  }
  return result;
}

class Ink {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor({ width, height, pixels }: Raster) {
    this.width = width;
    this.height = height;
    const luminance = new Uint8Array(width * height);
    const histogram = new Uint32Array(256);
    for (let i = 0; i < luminance.length; i++) {
      const px = i * 4;
      const light = (pixels[px] * 3 + pixels[px + 1] * 6 + pixels[px + 2]) / 10;
      const value = Math.round(255 - (255 - light) * pixels[px + 3] / 255);
      luminance[i] = value;
      histogram[value]++;
    }
    const total = luminance.length;
    const mean = histogram.reduce((sum, count, value) => sum + count * value, 0);
    let weight = 0;
    let sum = 0;
    let best = 0;
    let threshold = 140;
    for (let value = 0; value < 255; value++) {
      weight += histogram[value];
      sum += histogram[value] * value;
      if (!weight || weight === total) continue;
      const distance = sum / weight - (mean - sum) / (total - weight);
      const variance = weight * (total - weight) * distance * distance;
      if (variance > best) {
        best = variance;
        threshold = value;
      }
    }
    threshold = Math.min(190, Math.max(95, threshold + 12));
    for (let i = 0; i < total; i++) luminance[i] = Number(luminance[i] < threshold);
    this.data = this.deskew(luminance);
  }

  private deskew(data: Uint8Array) {
    let best = 0;
    let slope = 0;
    const projection = new Int32Array(this.height);
    const sampleStep = Math.max(4, Math.floor(this.width / 160));
    for (const candidate of [0, -.004, .004, -.008, .008, -.012, .012, -.018, .018, -.025, .025, -.034, .034]) {
      projection.fill(0);
      for (let x = sampleStep; x < this.width; x += sampleStep) {
        const shift = Math.round((x - this.width / 2) * candidate);
        for (let y = Math.max(0, shift); y < Math.min(this.height, this.height + shift); y++) {
          projection[y - shift] += data[y * this.width + x];
        }
      }
      const score = projection.reduce((total, count) => total + Math.max(0, count - 9) ** 3, 0);
      if (score > best * 1.012) {
        best = score;
        slope = candidate;
      }
    }
    if (!slope) return data;
    const aligned = new Uint8Array(data.length);
    for (let x = 0; x < this.width; x++) {
      const shift = Math.round((x - this.width / 2) * slope);
      for (let y = Math.max(0, -shift); y < Math.min(this.height, this.height - shift); y++) {
        aligned[y * this.width + x] = data[(y + shift) * this.width + x];
      }
    }
    return aligned;
  }

  straighten(staves: Staff[]) {
    const source = this.data.slice();
    for (const [index, staff] of staves.entries()) {
      const { lines, space } = staff;
      const radius = Math.round(space * .7);
      const stride = Math.round(space * 5);
      const offsets: { x: number; shift: number }[] = [];
      for (let x = 0; x < this.width + stride; x += stride) {
        let best = 0;
        let shift = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          let score = 0;
          for (const line of lines) {
            for (let px = x - stride / 2; px <= x + stride / 2; px += 2) {
              score += this.at(px, line.center + dy);
            }
          }
          score -= Math.abs(dy) * .2;
          if (score > best) { best = score; shift = dy; }
        }
        if (best > stride * .65) offsets.push({ x, shift });
      }
      if (!offsets.length || offsets.every(sample => sample.shift === 0)) continue;
      const top = Math.max(0, Math.round(staves[index - 1]
        ? (staves[index - 1].lines[4].center + lines[0].center) / 2 : lines[0].center - space * 5));
      const bottom = Math.min(this.height, Math.round(staves[index + 1]
        ? (staves[index + 1].lines[0].center + lines[4].center) / 2 : lines[4].center + space * 5));
      let after = 0;
      for (let x = 0; x < this.width; x++) {
        while (after < offsets.length - 1 && x > offsets[after].x) after++;
        const a = offsets[Math.max(0, after - 1)];
        const b = offsets[after];
        const ratio = a === b ? 0 : Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
        const dy = Math.round(a.shift + (b.shift - a.shift) * ratio);
        for (let y = top; y < bottom; y++) this.data[y * this.width + x] = source[(y + dy) * this.width + x];
      }
    }
    return source;
  }

  at(x: number, y: number): number {
    const column = Math.round(x);
    const row = Math.round(y);
    return column >= 0 && column < this.width && row >= 0 && row < this.height
      ? this.data[row * this.width + column] : 0;
  }
}

function findStaves(ink: Ink): Staff[] {
  const counts = new Uint32Array(ink.height);
  for (let y = 0; y < ink.height; y++) {
    for (let x = 0; x < ink.width; x += 2) counts[y] += ink.at(x, y);
  }
  const bands = runs(0, ink.height - 1, y => counts[y] > ink.width * 0.105)
    .filter(band => band.end - band.start < ink.width * .006);
  const staves: Staff[] = [];
  for (let i = 0; i + 4 < bands.length; i++) {
    const candidates = bands.slice(i, i + 5);
    const space = (candidates[4].center - candidates[0].center) / 4;
    if (space < 4 || space > ink.width / 19) continue;
    if (candidates.some((line, j) =>
      Math.abs(line.center - candidates[0].center - j * space) > Math.max(1.5, space * .16))) continue;
    const horizontal = runs(0, ink.width - 1, x => candidates.filter(line =>
      ink.at(x, line.center) || ink.at(x, line.center - 1) || ink.at(x, line.center + 1)).length >= 4);
    const extent = horizontal.filter(band => band.end - band.start > space * 2);
    if (!extent.length) continue;
    const left = extent[0].start;
    const right = extent.at(-1)!.end;
    if (right - left < 15 * space) continue;
    staves.push({ lines: candidates, left, right, space });
    i += 4;
  }
  return staves;
}

function matchSymbol(ink: Ink, staff: Staff, name: keyof typeof glyphs, start: number, end: number,
  y: number, scales = [1]): Match {
  const [left, top, width, rows] = glyphs[name];
  const best = { x: start, size: 0, score: 0 };
  for (const scale of scales) {
    const unit = staff.space * scale / 8;
    const samples = rows.flatMap((row, index) => {
      const sampleY = Math.round(y + (top + index + .5) * unit);
      if (staff.lines.some(line => sampleY >= line.start && sampleY <= line.end)) return [];
      return [{ row, sampleY }];
    });
    for (let x = Math.round(start); x <= end; x += Math.max(1, Math.floor(unit))) {
      let overlap = 0;
      let combined = 0;
      for (const { row, sampleY } of samples) {
        for (let dx = 0; dx < width; dx++) {
          const expected = row >> dx & 1;
          const visible = ink.at(x + (left + dx + .5) * unit, sampleY);
          overlap += expected & visible;
          combined += expected + visible;
        }
      }
      const score = combined ? 2 * overlap / combined : 0;
      if (score > best.score) Object.assign(best, { x, size: (width + left - 1) * unit, score });
    }
  }
  return best;
}

function readHeader(ink: Ink, staff: Staff): Header {
  const { left, space, lines } = staff;
  const clefs = (['treble', 'treble8', 'bass'] as const).map(clef => ({
    clef, ...matchSymbol(ink, staff, clef, left, left + space * 2.3,
      lines[clef === 'bass' ? 1 : 3].center, [.9, 1, 1.1])
  }));
  const found = clefs.sort((a, b) => b.score - a.score)[0];
  if (found.score < .53) return { end: left + space * 3.8 };
  const clef = found.clef;
  let end = found.x + found.size;
  let key = 'C';
  for (const [kind, order, sign] of [['sharp', 'FCGDAEB', 1], ['flat', 'BEADGCF', -1]] as const) {
    let cursor = end;
    let count = 0;
    for (const letter of order) {
      const positions = Array.from({ length: 11 }, (_, i) => i - 1)
        .filter(position => pitchName(bottomStep[clef] + position)[0] === letter);
      const match = positions.map(position => matchSymbol(ink, staff, kind, cursor, cursor + space * 1.55,
        lines[4].center - position * space / 2, [.9, 1, 1.1])).sort((a, b) => b.score - a.score)[0];
      if (!match || match.score < .66) break;
      cursor = match.x + match.size * .8;
      count++;
    }
    if (count) {
      end = cursor;
      key = majorKeyForSignature(count * sign);
      break;
    }
  }
  const searchDigits = (digits: number[], y: number) => digits.map(digit => ({
    digit, ...matchSymbol(ink, staff, `digit${digit}` as keyof typeof glyphs,
      end + space * .2, end + space * 1.9, y, [.85, 1, 1.13])
  })).sort((a, b) => b.score - a.score);
  const top = searchDigits([2, 3, 4, 5, 6, 7, 8, 9], lines[1].center);
  const bottom = searchDigits([2, 4, 8], lines[3].center);
  const pair = top.flatMap(upper => bottom.filter(lower => upper.score >= .56 && lower.score >= .59 &&
    Math.abs(upper.x - lower.x) < space * .6)
    .map(lower => ({ upper, lower, confidence: upper.score + lower.score })))
    .sort((a, b) => b.confidence - a.confidence)[0];
  if (!pair) return { end, clef, key };
  return { end: Math.max(pair.upper.x + pair.upper.size, pair.lower.x + pair.lower.size),
    clef, key, meter: pair.upper.digit + '/' + pair.lower.digit };
}

function staffPositionY({ space, lines }: Staff, position: number) {
  const line = 4 - position / 2;
  const lower = Math.floor(line);
  if (lower < 0) return lines[0].center + line * space;
  if (line >= 4) return lines[4].center + (line - 4) * space;
  return lines[lower].center + (line - lower) * (lines[lower + 1].center - lines[lower].center);
}

function onStaffLine(ink: Ink, staff: Staff, x: number, y: number) {
  return staff.lines.some(line => y >= line.start - 1 && y <= line.end + 1) &&
    [-1.8, -1.55, 1.55, 1.8].filter(dx => ink.at(x + dx * staff.space, y)).length >= 3;
}

function headShape(ink: Ink, staff: Staff, x: number, y: number, wide = false) {
  let center = 0;
  let outline = 0;
  let surround = 0;
  let weight = 0;
  let moment = 0;
  let samples = 0;
  let edgeSamples = 0;
  let outsideSamples = 0;
  let leftInk = 0;
  let rightInk = 0;
  let topInk = 0;
  let bottomInk = 0;
  const radiusX = wide ? .79 : .63;
  for (let dy = -.57; dy <= .58; dy += .095) {
    const row = Math.round(y + dy * staff.space);
    if (onStaffLine(ink, staff, x, row)) continue;
    for (let dx = -1.05; dx <= 1.06; dx += .105) {
      const value = ink.at(x + dx * staff.space, row);
      const radius = ((dx + dy * (wide ? .07 : .42)) / radiusX) ** 2 + (dy / .43) ** 2;
      if (radius < .26) {
        center += value;
        samples++;
      } else if (radius < 1.08) {
        outline += value;
        edgeSamples++;
        if (value) {
          if (dx < -.27) leftInk++;
          if (dx > .27) rightInk++;
          if (dy < -.17) topInk++;
          if (dy > .17) bottomInk++;
        }
      } else if (Math.abs(dx) < radiusX + .12 || Math.abs(dy) < .31) {
        surround += value;
        outsideSamples++;
      }
      if (radius < 1.08 && value) {
        weight++;
        moment += dy;
      }
    }
  }
  center /= samples || 1;
  outline /= edgeSamples || 1;
  surround /= outsideSamples || 1;
  const enclosed = Math.min(leftInk, rightInk, topInk, bottomInk) >= 3;
  const hollow = samples >= 3 && center < .63 && enclosed;
  const balance = Math.abs(moment) / Math.max(weight, 1);
  const quality = (hollow ? outline * 1.02 + (1 - center) * .12 : center * .43 + outline * .61) -
    surround * .75 - balance * .88;
  return { quality, hollow, surround, outline, center, enclosed };
}

function shapesForStaff(ink: Ink, staff: Staff, top: number, bottom: number, bars: Band[], start: number): Head[] {
  const { space, lines, right } = staff;
  const lowLine = lines[4].center;
  const stems = new Map<string, Head>();
  const inBar = (x: number) => bars.some(band => x >= band.start - space * .28 && x <= band.end + space * .28);
  for (let x = Math.round(start); x < right; x++) {
    if (inBar(x)) continue;
    const vertical = runs(top, bottom, y => Boolean(ink.at(x, y)));
    for (const run of vertical) {
      const length = (run.end - run.start) / space;
      if (length < 2.25 || length > 8) continue;
      for (const up of [true, false]) {
        const tip = up ? run.start : run.end;
        const near = up ? run.end : run.start;
        const sign = up ? -1 : 1;
        const step = Math.round((lowLine - near) * 2 / space);
        for (let position = step - 4; position <= step + 4; position++) {
          const y = staffPositionY(staff, position);
          const extent = (y - tip) * (up ? 1 : -1) / space;
          const overhang = (y - near) * (up ? 1 : -1) / space;
          if (extent < 2.15 || overhang > .63 || y < top || y > bottom) continue;
          for (const offset of [.44, .61, .78]) {
            const center = x + sign * space * offset;
            for (const adjust of [0, -.13, .13]) {
              const shape = headShape(ink, staff, center, y + adjust * space);
              const score = shape.quality - Math.max(0, Math.abs(y - near) / space - .52) * .068 -
                Math.abs(adjust) * .22;
              if (center < start || !shape.enclosed || score < (shape.hollow ? .45 : .49)) continue;
              const key = position + ':' + Math.round(center / Math.max(1, space * .35));
              const existing = stems.get(key);
              if (!existing || score > existing.quality) {
                stems.set(key, { x: center, y: y + adjust * space, position, quality: score, hollow: shape.hollow,
                  stem: { x, tip, up } });
              }
            }
          }
        }
      }
    }
  }
  const all = [...stems.values()].sort((a, b) => b.quality - a.quality);
  const result: Head[] = [];
  for (const candidate of all) {
    const duplicate = result.some(head => {
      if (Math.abs(head.x - candidate.x) < space * .9 && Math.abs(head.position - candidate.position) <= 1) return true;
      if (!candidate.stem || !head.stem || candidate.stem.up === head.stem.up) return false;
      const sameStroke = Math.abs(head.stem.x - candidate.stem.x) < space * .35;
      // A curved flag has a vertical stroke of its own. Its apparent stem leads back
      // toward the real notehead, and the apparent head is within the flag region.
      return Math.abs(candidate.stem.tip - head.y) < space * .95 &&
        Math.abs(head.stem.tip - candidate.y) < space * 1.85 &&
        (sameStroke || Math.abs(head.x - candidate.x) < space * .88 && head.quality - candidate.quality > .13);
    });
    if (!duplicate) result.push(candidate);
  }

  // Stemless whole notes need a complete hollow outline and no nearby stemmed head.
  const whole: Head[] = [];
  for (let position = -4; position <= 12; position++) {
    const y = staffPositionY(staff, position);
    if (y < top || y > bottom) continue;
    for (let x = Math.round(start); x < right; x += Math.max(1, Math.floor(space / 8))) {
      if (inBar(x) || ink.at(x, y - space * .33) + ink.at(x, y + space * .33) < 2) continue;
      if (result.some(head => Math.abs(head.x - x) < space * 1.5 && Math.abs(head.y - y) < space * 3.3)) continue;
      const shape = headShape(ink, staff, x, y, true);
      if (shape.hollow && shape.center < .28 && shape.outline > .46 && shape.surround < .20 && shape.quality > .43) {
        whole.push({ x, y, position, hollow: true, quality: shape.quality });
      }
    }
  }
  for (const candidate of whole.sort((a, b) => b.quality - a.quality)) {
    if (!result.some(head => Math.abs(head.x - candidate.x) < space * 1.05
        && Math.abs(head.y - candidate.y) < space * .75)) result.push(candidate);
  }
  return result.sort((a, b) => a.x - b.x);
}

function stemRhythm(ink: Ink, staff: Staff, head: Head, neighbors: Head[]): Duration {
  if (!head.stem) return 'whole';
  if (head.hollow) return 'half';
  const { x, tip, up } = head.stem;
  const sign = up ? 1 : -1;
  const { space } = staff;
  const beamNeighbor = neighbors.find(other => {
    const stem = other.stem;
    if (!stem || stem.up !== up || other.hollow || Math.abs(x - stem.x) < space * 1.4 ||
      Math.abs(x - stem.x) > space * 12 || Math.abs(tip - stem.tip) > space * 2.2) return false;
    return [.2, .33, .45, .55, .67, .8].filter(ratio => {
      const column = x + (stem.x - x) * ratio;
      const y = tip + (stem.tip - tip) * ratio + space * .22 * sign;
      return ink.at(column, y) && ink.at(column, y + space * .17 * sign) &&
        !staff.lines.some(line => Math.abs(line.center - y) < space * .2 &&
          Math.abs(line.center - y - space * .17 * sign) < space * .22);
    }).length >= 4;
  });
  if (beamNeighbor?.stem) {
    const slope = (beamNeighbor.stem.tip - tip) / (beamNeighbor.stem.x - x);
    const direction = Math.sign(beamNeighbor.stem.x - x);
    const secondary = [.58, .8, 1.02, 1.24].filter(offset => {
      const dx = direction * offset * space;
      const y = tip + slope * dx + space * sign;
      return ink.at(x + dx, y) && !staff.lines.some(line => Math.abs(line.center - y) < space * .22);
    }).length >= 3;
    return secondary ? 'sixteenth' : 'eighth';
  }
  const flag = (name: keyof typeof glyphs) => Math.max(...[-.38, -.19, 0, .19, .38].map(offset =>
    matchSymbol(ink, staff, name, x - space * .23, x + space * .23, tip + offset * space, [.84, 1, 1.16]).score));
  const eighth = flag(up ? 'flagUp' : 'flagDown');
  const sixteenth = flag(up ? 'doubleFlagUp' : 'doubleFlagDown');
  if (sixteenth >= .65 && sixteenth > eighth + .055) return 'sixteenth';
  if (eighth >= .57) return 'eighth';
  const wing = [.65, .85, 1.05, 1.25, 1.45, 1.65, 1.85, 2.05].filter(offset => {
    const y = Math.round(tip + sign * offset * space);
    if (Math.abs(y - head.y) < space * 1.08 || onStaffLine(ink, staff, x, y)) return false;
    return [.42, .58, .74, .9, 1.06].filter(dx => ink.at(x + dx * space, y)).length >= 2;
  });
  if (wing.length >= 3 && eighth > .37) return 'eighth';
  return 'quarter';
}

function hasDot(ink: Ink, staff: Staff, head: Head, nextX: number) {
  const { space } = staff;
  const left = Math.round(head.x + space * .61);
  const right = Math.min(Math.round(head.x + space * 2.52), Math.round(nextX - space * .52));
  const top = Math.round(head.y - space * 1.02);
  const bottom = Math.round(head.y + space * 1.02);
  const width = right - left + 1;
  const height = bottom - top + 1;
  if (width < 3) return false;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels[y * width + x] = Number(ink.at(left + x, top + y) && !onStaffLine(ink, staff, left + x, top + y));
    }
  }
  for (let seed = 0; seed < pixels.length; seed++) {
    if (!pixels[seed]) continue;
    const queue = [seed];
    pixels[seed] = 0;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    for (const offset of queue) {
      const x = offset % width;
      const y = Math.floor(offset / width);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
        for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
          const neighbor = row * width + col;
          if (!pixels[neighbor]) continue;
          pixels[neighbor] = 0;
          queue.push(neighbor);
        }
      }
    }
    if (minX <= 0 || maxX >= width - 1 || minY <= 0 || maxY >= height - 1) continue;
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const cx = left + (minX + maxX) / 2;
    const cy = top + (minY + maxY) / 2;
    if (Math.min(w, h) >= Math.max(2, space * .14) && Math.max(w, h) <= space * .63 &&
        w / h >= .55 && w / h <= 1.9 && queue.length >= Math.max(4, space ** 2 * .036, w * h * .48) &&
        cx - head.x >= space * 1.06 && Math.abs(cy - head.y) <= space * .75) return true;
  }
  return false;
}

function findBars(ink: Ink, staff: Staff): Band[] {
  const { space, left, right, lines } = staff;
  const first = lines[0].center;
  const last = lines[4].center;
  return runs(left, right, x => {
    let count = 0;
    for (let y = first; y <= last; y++) count += ink.at(x, y);
    return count / (last - first + 1) > .82 && Boolean(ink.at(x, first + space * .32) &&
      ink.at(x, last - space * .32));
  }).filter(band => band.end - band.start < space);
}

function linkedStaves(ink: Ink, upper: Staff, lower: Staff) {
  const space = (upper.space + lower.space) / 2;
  if (Math.abs(upper.left - lower.left) > space * 1.7) return false;
  const top = upper.lines[4].center;
  const bottom = lower.lines[0].center;
  const near = Math.ceil(space * .2);
  const start = Math.min(upper.left, lower.left) - Math.round(space * 1.2);
  const end = Math.max(upper.left, lower.left) + Math.round(space * .55);
  for (let x = start; x <= end; x++) {
    let linked = 0;
    for (let y = top; y <= bottom; y++) {
      if (ink.at(x, y) || ink.at(x - near, y) || ink.at(x + near, y)) linked++;
    }
    if (linked >= (bottom - top + 1) * .83) return true;
  }
  return false;
}

function interiorBars(staff: Staff, bars: Band[], header?: Header) {
  return bars.filter(band => band.center > Math.max(staff.left + staff.space * 4.8, (header?.end ?? 0) + staff.space) &&
    band.center < staff.right - staff.space * 1.15);
}

function alignedBars(upper: Staff, lower: Staff, bars: Map<Staff, Band[]>) {
  const a = interiorBars(upper, bars.get(upper)!);
  const b = interiorBars(lower, bars.get(lower)!);
  return b.filter(bar => a.some(other =>
    Math.abs(bar.center - lower.right - other.center + upper.right) < upper.space * .55)).length;
}

function cleanBar(ink: Ink, staff: Staff, x: number) {
  return !ink.at(x, staff.lines[0].center - staff.space * .35) &&
    !ink.at(x, staff.lines[4].center + staff.space * .35);
}

function attachedHead(ink: Ink, staff: Staff, x: number) {
  for (let step = -3; step <= 11; step++) {
    const y = staff.lines[4].center - step * staff.space / 2;
    for (const side of [-1, 1]) {
      const cx = x + side * staff.space * .67;
      if (!ink.at(cx, y - staff.space * .23) || !ink.at(cx, y + staff.space * .23)) continue;
      const shape = headShape(ink, staff, cx, y);
      if (!shape.hollow && shape.quality > .62) return true;
    }
  }
  return false;
}

function restInkHeight(ink: Ink, staff: Staff, match: Match, y: number) {
  const { space } = staff;
  const rows: number[] = [];
  const center = match.x + match.size / 2;
  for (let row = Math.round(y - space * 1.7); row <= y + space * 1.7; row++) {
    if (onStaffLine(ink, staff, center, row)) continue;
    let dark = 0;
    for (let x = Math.round(center - space * .48); x <= center + space * .48; x++) dark += ink.at(x, row);
    if (dark >= Math.max(2, space * .16)) rows.push(row);
  }
  return rows.length ? (rows.at(-1)! - rows[0] + 1) / space : 0;
}

function attachScanTies(ink: Ink, staff: Staff, events: ScanEvent[]) {
  const { space } = staff;
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1];
    const b = events[i];
    const [pitch] = a.note.pitches;
    const [next] = b.note.pitches;
    const width = b.x - a.x;
    if (width < space * 2.3 || width > space * 26 || a.note.pitches.length !== 1 ||
        b.note.pitches.length !== 1 || pitch.step !== next.step ||
        pitch.accidental !== undefined && next.accidental !== undefined && pitch.accidental !== next.accidental) continue;
    const y = staffPositionY(staff, pitch.step);
    const samples = [.12, .21, .30, .40, .50, .60, .70, .79, .88];
    const extent = Math.max(1, Math.round(space * .135));
    const maxOffset = Math.min(3.75, .42 + width / (2.35 * space));
    const close = width < space * 6;
    const curveInk = (x: number, expected: number) => {
      for (let row = expected - extent; row <= expected + extent; row++) {
        if (ink.at(x, row) && !onStaffLine(ink, staff, x, row)) return 1;
      }
      return onStaffLine(ink, staff, x, expected) ? -1 : 0;
    };
    const hasArc = [-1, 1].some(side => {
      for (let offset = .68; offset <= maxOffset; offset += .22) {
        for (let depth = .46; depth <= 1.9; depth += .17) {
          const curve = (t: number) => Math.round(y + side * space * (offset + depth * 4 * t * (1 - t)));
          if (samples.filter(t => curveInk(a.x + width * t, curve(t)) === 1).length < 8) continue;
          let hits = 0;
          let tested = 0;
          let gap = 0;
          let longestGap = 0;
          const span = Math.floor(width * .8);
          for (let column = 0; column <= span; column++) {
            const x = a.x + width * .1 + column;
            const evidence = curveInk(x, curve((x - a.x) / width));
            hits += Number(evidence === 1);
            tested += Number(evidence >= 0);
            gap = evidence === 0 ? gap + 1 : 0;
            longestGap = Math.max(longestGap, gap);
          }
          // Letters under a short span can look curved in sparse samples. Require
          // a nearly continuous stroke there before treating it as a tie.
          if (hits >= tested * (close ? .93 : .85) && hits >= span * .52 &&
              (!close || longestGap <= space * .24)) return true;
        }
      }
      return false;
    });
    if (hasArc) {
      a.note.tieOut = true;
      next.accidental ??= pitch.accidental;
    }
  }
}

function sharedBoundaries(ink: Ink, group: Staff[], bars: Map<Staff, Band[]>, headers: Map<Staff, Header>) {
  const first = group[0];
  const tolerance = Math.max(2, first.space * .45);
  const interior = group.map(staff => interiorBars(staff, bars.get(staff)!, headers.get(staff)));
  // A faint edge can shorten one staff's detected extent. Use recurring barlines to register
  // the staves before voting on boundaries, so the clipped edge cannot shift every bar.
  const offsets = group.map((staff, index) => {
    if (!index) return 0;
    const edge = staff.right - first.right;
    const shifts = interior[index].flatMap(bar => interior[0].map(ref => bar.center - ref.center))
      .filter(shift => Math.abs(shift) < first.space * 2.6);
    const candidates = shifts.map(shift => ({ shift, count: shifts.filter(other => Math.abs(other - shift) <= tolerance).length }));
    const agreed = candidates.sort((a, b) => b.count - a.count || Math.abs(a.shift - edge) - Math.abs(b.shift - edge))[0];
    return agreed && agreed.count > 1 ? agreed.shift : edge;
  });
  const rightEdges = group.map((staff, i) => staff.right - offsets[i]).sort((a, b) => a - b);
  const right = rightEdges[Math.floor(rightEdges.length / 2)];
  const byStaff = group.map((staff, i) => interior[i].map(bar =>
    ({ x: bar.center - offsets[i], clean: cleanBar(ink, staff, bar.center) })));
  const candidates = byStaff.flat().map(({ x }) => {
    const matches = byStaff.flatMap(row => row.find(other => Math.abs(other.x - x) <= tolerance) ?? []);
    return { x, votes: matches.length, clean: matches.filter(match => match.clean).length };
  });
  const accepted: { x: number; votes: number }[] = [];
  for (const candidate of candidates.sort((a, b) => b.votes - a.votes || a.x - b.x)) {
    if (candidate.votes < Math.min(group.length, Math.floor(group.length / 2) + 1) ||
      candidate.votes !== group.length && candidate.clean < 2 ||
      group.length === 1 && attachedHead(ink, first, candidate.x) ||
      candidate.x <= first.left || candidate.x >= right ||
      accepted.some(bar => Math.abs(bar.x - candidate.x) < first.space * 1.35)) continue;
    accepted.push(candidate);
  }
  return { boundaries: [first.left, ...accepted.map(bar => bar.x).sort((a, b) => a - b), right], right, offsets };
}

function readStaff(ink: Ink, staff: Staff, previous: Staff | undefined, next: Staff | undefined,
  page: number, boundaries: number[], bars: Band[], header: Header, shift: number): StaffReading {
  const { space, left, right, lines } = staff;
  const first = lines[0].center;
  const last = lines[4].center;
  const top = Math.round(Math.max(0, first - space * 3,
    previous ? (first + previous.lines[4].center) / 2 : 0));
  const bottom = Math.round(Math.min(ink.height - 1, last + space * 3,
    next ? (last + next.lines[0].center) / 2 : ink.height - 1));
  const measures = boundaries.slice(0, -1).map((start, index): Measure => ({
    page, events: [], sourceY: first / ink.height, sourceX: start / ink.width,
    sourceWidth: (boundaries[index + 1] - start) / ink.width
  }));
  const heads = shapesForStaff(ink, staff, top, bottom, bars.filter(bar =>
    boundaries.some(x => Math.abs(bar.center - x - shift) < space * .8) ||
    bar.center > right - space * 1.55 && !attachedHead(ink, staff, bar.center)),
  header.end + space * .48);
  const onsets: ScanEvent[][] = measures.map(() => []);
  const accidentals = measures.map(() => new Map<number, Accidental>());
  for (const [index, head] of heads.entries()) {
    const boundary = boundaries.findIndex(x => head.x - shift < x);
    const bar = Math.max(0, boundary < 0 ? measures.length - 1 : boundary - 1);
    const events = onsets[bar];
    const previousHead = heads[index - 1];
    const existing = events.at(-1)?.note;
    if (head.x - (previousHead?.x ?? -Infinity) > space * 1.7) {
      const start = Math.max(header.end, head.x - space * 2.1);
      const marks = (['sharp', 'flat', 'natural'] as const).map((kind, i) => ({
        value: ([1, -1, 0] as const)[i],
        ...matchSymbol(ink, staff, kind, start, head.x - space * 1.25, head.y, [.85, 1])
      })).sort((a, b) => b.score - a.score);
      if (marks[0].score >= .78) accidentals[bar].set(head.position, marks[0].value);
    }
    const pitch = { step: head.position, staffPosition: head.position, accidental: accidentals[bar].get(head.position) };
    const sharesStem = previousHead?.stem && head.stem && previousHead.stem.up === head.stem.up &&
      Math.abs(previousHead.stem.x - head.stem.x) < space * .32;
    if (existing && previousHead && (sharesStem || head.x - previousHead.x < space * .6)) {
      if (!existing.pitches.some(note => note.step === pitch.step)) existing.pitches.push(pitch);
    } else {
      const nextX = heads.find(other => other.x > head.x + space)?.x ?? right;
      events.push({ x: head.x, note: {
        pitches: [pitch],
        duration: stemRhythm(ink, staff, head, heads.slice(Math.max(0, index - 5), index + 6)
          .filter(other => other.x - shift > boundaries[bar] && other.x - shift < boundaries[bar + 1])),
        dotted: hasDot(ink, staff, head, nextX),
        uncertain: head.quality < .56 || head.x < left + 5.5 * space || !head.stem
      } });
    }
  }
  const rests = [
    { name: 'wholeRest', duration: 'whole', y: lines[1].center },
    { name: 'halfRest', duration: 'half', y: lines[2].center },
    { name: 'quarterRest', duration: 'quarter', y: lines[2].center },
    { name: 'eighthRest', duration: 'eighth', y: lines[2].center },
    { name: 'sixteenthRest', duration: 'sixteenth', y: lines[2].center },
  ] as const;
  for (const [bar, measure] of measures.entries()) {
    const events = onsets[bar];
    const start = Math.max(header.end + space * .7, boundaries[bar] + shift + space * .9);
    const end = boundaries[bar + 1] + shift - space * 1.5;
    const found: { x: number; note: NoteEvent; score: number }[] = [];
    for (let x = Math.round(start); x <= end; x += Math.max(1, Math.floor(space * .18))) {
      if (events.some(event => Math.abs(event.x - x) < space * 1.5) ||
        heads.some(head => Math.abs(head.x - x) < space * 1.35)) continue;
      for (const rest of rests) {
        if (rest.duration === 'whole' && (events.length || Math.abs(x + space * .5 - (start + end) / 2) >
          (end - start) * .28)) continue;
        if (rest.duration !== 'whole' && !ink.at(x + space * .55, rest.y - space * .28) &&
            !ink.at(x + space * .55, rest.y + space * .28) &&
            !ink.at(x + space * .5, rest.y + space * .64)) continue;
        const offsets = rest.duration === 'quarter' ? [-.3, -.15, 0, .15, .3] :
          rest.duration === 'whole' ? [-.18, 0, .18] : [0];
        const match = offsets.map(offset =>
          matchSymbol(ink, staff, rest.name, x, x, rest.y + offset * space,
            rest.duration === 'quarter' ? [.78, .94, 1.1, 1.25] : [.85, 1, 1.15]))
          .sort((a, b) => b.score - a.score)[0];
        const threshold = rest.duration === 'quarter' ? .63 :
          rest.duration === 'eighth' || rest.duration === 'sixteenth' ? .74 : .71;
        if (match.score < threshold) continue;
        const span = restInkHeight(ink, staff, match, rest.y);
        if (rest.duration === 'quarter' && span < 1.6 ||
            rest.duration === 'half' && (span < .24 || span > .92)) continue;
        found.push({ x: x + match.size / 2, score: match.score,
          note: { pitches: [], duration: rest.duration, measureRest: rest.duration === 'whole' || undefined,
            uncertain: match.score < .83 } });
      }
    }
    for (const rest of found.sort((a, b) => b.score - a.score)) {
      if (events.some(event => Math.abs(event.x - rest.x) < space * 1.6 ||
          (event.note.measureRest || rest.note.measureRest))) continue;
      events.push(rest);
    }
    const repeatDots = (x: number, direction: number) => [.5, 1, 1.45].some(offset =>
      [1.5, 2.5].every(row => {
        const y = lines[0].center + space * row;
        const px = x + offset * space * direction;
        return ink.at(px, y) && !ink.at(px, y - space * .3) && !ink.at(px, y + space * .3) &&
          !ink.at(px - space * .34, y) && !ink.at(px + space * .34, y);
      }));
    if (bar > 0 && repeatDots(boundaries[bar] + shift, 1)) measure.repeatStart = true;
    if (repeatDots(boundaries[bar + 1] + shift, -1)) measure.repeatEnd = true;
    events.sort((a, b) => a.x - b.x);
    measure.events = events.map(event => event.note);
  }
  attachScanTies(ink, staff, onsets.flat());
  return { measures, clef: header.clef, key: header.key, meter: header.meter,
    text: { left: header.end, right, top: first, bottom: last, space,
      lyricBottom: Math.min(last + space * 8.2, next ? next.lines[0].center - space * 2 : ink.height),
      onsets } };
}

export function recognizePage(raster: Raster, page: number, layout: Layout): PageReading {
  const ink = new Ink(raster);
  const rough = findStaves(ink);
  const source = ink.straighten(rough);
  const aligned = findStaves(ink);
  const sameLines = aligned.length === rough.length && aligned.every((staff, i) =>
    Math.abs(staff.lines[0].center - rough[i].lines[0].center) < staff.space);
  const staves = sameLines ? aligned : rough;
  if (!sameLines) ink.data.set(source);
  const groups: Staff[][] = [];
  const bars = new Map(staves.map(staff => [staff, findBars(ink, staff)]));
  const headers = new Map(staves.map(staff => [staff, readHeader(ink, staff)]));
  const size = layout === 'satb' ? 4 : layout === 'pair' ? 2 : layout === 'single' ? 1 : 0;
  staves.forEach((staff, index) => {
    const previous = staves[index - 1];
    const sameSystem = previous && (linkedStaves(ink, previous, staff) ||
      Math.abs(previous.right - staff.right) < staff.space * 2 &&
      staff.lines[0].center - previous.lines[4].center < staff.space * 17 &&
      alignedBars(previous, staff, bars) >= Math.max(
        staff.lines[0].center - previous.lines[4].center < staff.space * 6 ? 1 : 2,
        Math.ceil(Math.min(interiorBars(previous, bars.get(previous)!).length,
          interiorBars(staff, bars.get(staff)!).length) * .65)));
    if (!index || (size ? index % size === 0 : !sameSystem)) groups.push([]);
    groups.at(-1)!.push(staff);
  });
  return { page, groups: groups.map(group => {
    const { boundaries, right, offsets } = sharedBoundaries(ink, group, bars, headers);
    return group.map((staff, row) => {
      const index = staves.indexOf(staff);
      return readStaff(ink, { ...staff, right: right + offsets[row] }, staves[index - 1], staves[index + 1],
        page, boundaries, bars.get(staff)!, headers.get(staff)!, offsets[row]);
    });
  }) };
}

function frequent<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function assembleParts(pages: PageReading[], layout: Layout): { parts: Part[]; warnings: string[] } {
  const groups = pages.flatMap(page => page.groups);
  if (!groups.length) throw new Error('No five-line staves were found. Try a sharper scan or an engraved score.');
  const sizes = groups.map(group => group.length);
  const expected = layout === 'satb' ? 4 : layout === 'pair' ? 2 : layout === 'single' ? 1 : 1;
  const partCount = Math.max(expected, ...sizes);
  const votes = groups.filter(group => group.length === partCount);
  const detected = Array.from({ length: partCount }, (_, index) =>
    frequent(votes.flatMap(group => group[index].clef ?? [])));
  const choralPiano = partCount === 4 && layout === 'auto' && detected.join(',') === 'treble,bass,treble,bass';
  const extraUpper = layout === 'auto' && partCount === 3 && detected.join(',') === 'treble,treble,bass';
  const voices = choralPiano ? ['Soprano / Alto', 'Tenor / Bass', 'Piano RH', 'Piano LH'] :
    partCount === 4 ? ['Soprano', 'Alto', 'Tenor', 'Bass'] :
    extraUpper ? ['Additional upper staff', 'Upper staff', 'Lower staff'] :
    partCount === 2 ? ['Upper staff', 'Lower staff'] : [];
  const parts = Array.from({ length: partCount }, (_, index): Part => {
    const tenor = index === 2 && partCount === 4 && !choralPiano && detected[index] !== 'bass';
    const clef: Clef = tenor ? 'treble8' : detected[index] ??
      (index === 1 && partCount === 2 || index === 3 && partCount === 4 ? 'bass' : 'treble');
    return { name: voices[index] ?? (partCount === 1 ? 'Melody' : 'Staff ' + (index + 1)), clef, measures: [] };
  });
  const opening = groups[0];
  const key = frequent(opening.flatMap(staff => staff.key ?? []));
  const signatures = opening.flatMap(staff => staff.meter ?? []);
  const meterCandidates = [...new Set([...signatures, '2/4', '3/4', '4/4'])];
  const rhythmSamples = groups.slice(0, 8).flatMap(group => group.flatMap(staff =>
    staff.measures.filter(measure => measure.events.length >= 2 &&
      !measure.events.some(event => event.measureRest)))).map(measureLength);
  const meter = signatures.length ? meterCandidates.map(candidate => {
    const length = meterLength(candidate);
    const support = rhythmSamples.filter(sample => sample === length).length / Math.max(1, rhythmSamples.length);
    const printed = signatures.filter(signature => candidate === signature).length / opening.length;
    return { candidate, score: printed * .35 + support };
  }).sort((a, b) => b.score - a.score)[0].candidate : undefined;
  let ambiguous = false;
  for (const group of groups) {
    const shape = group.map(staff => staff.clef).join(',');
    const start = extraUpper && group.length === 2 && shape === 'treble,bass' ? 1 :
      extraUpper && group.length === 1 && shape === 'treble' ? 1 : 0;
    const known = group.length === partCount ||
      extraUpper && start === 1 ||
      partCount === 2 && group.length === 1 && shape === 'treble';
    ambiguous ||= !known;
    parts.forEach((part, index) => {
      const staff = group[index - start];
      for (const [bar, reference] of group[0].measures.entries()) {
        const measure = staff?.measures[bar];
        const initial = part.measures.length === 0;
        part.measures.push({ ...reference, ...measure, key: initial ? key : undefined,
          meter: initial ? meter : undefined, absent: !staff && known || undefined,
          repeatStart: measure?.repeatStart, repeatEnd: measure?.repeatEnd,
          events: measure?.events.map(event => ({
          ...event,
          pitches: event.pitches.map(pitch => ({ ...pitch,
            step: bottomStep[part.clef === 'treble8' && staff.clef === 'treble' ? part.clef :
              staff.clef ?? part.clef] + pitch.step }))
        })) ?? [] });
      }
    });
  }
  if (!parts.some(part => part.measures.some(measure => measure.events.length))) {
    throw new Error('Staff lines were found, but the notes could not be read. Try a clearer PDF.');
  }
  const warnings = [];
  const missed = pages.filter(page => !page.groups.length).map(page => page.page);
  if (missed.length) warnings.push('No staff lines were read on page ' + missed.join(', ') + '.');
  if (ambiguous) warnings.push('Staff counts vary across systems. Check part assignments and measure alignment.');
  return { parts, warnings };
}
