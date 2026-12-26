import { bottomStep } from './score.ts';
import type { Clef, Duration, Layout, Measure, NoteEvent, Part } from './score.ts';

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
interface StaffReading { measures: Measure[] }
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

function headShape(ink: Ink, staff: Staff, x: number, y: number) {
  let center = 0;
  let outline = 0;
  let surround = 0;
  let weight = 0;
  let moment = 0;
  let samples = 0;
  let edgeSamples = 0;
  let outsideSamples = 0;
  for (let dy = -0.56; dy <= .57; dy += .11) {
    const row = y + dy * staff.space;
    const line = staff.lines.some(band => Math.round(row) >= band.start && Math.round(row) <= band.end);
    if (line) continue;
    for (let dx = -.92; dx <= .93; dx += .12) {
      const value = ink.at(x + dx * staff.space, row);
      const radius = ((dx + dy * .34) / .61) ** 2 + (dy / .43) ** 2;
      if (radius < .36) {
        center += value;
        samples++;
      } else if (radius < 1.08) {
        outline += value;
        edgeSamples++;
      } else if (Math.abs(dx) < .74 || Math.abs(dy) < .31) {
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
  const hollow = center < .43;
  const balance = Math.abs(moment) / Math.max(weight, 1);
  const quality = (hollow ? outline * 1.04 : center * .43 + outline * .61) - surround * .7 - balance * .8;
  return { quality, hollow, surround, outline };
}

function shapesForStaff(ink: Ink, staff: Staff, top: number, bottom: number, bars: Band[]): Head[] {
  const { space, lines, left, right } = staff;
  const lowLine = lines[4].center;
  const stems = new Map<string, Head>();
  const inBar = (x: number) => bars.some(band => x >= band.start - space * .28 && x <= band.end + space * .28);
  for (let x = Math.round(left + space * 3.8); x < right; x++) {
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
          const y = lowLine - position * space / 2;
          const extent = (y - tip) * (up ? 1 : -1) / space;
          if (extent < 2.15 || y < top || y > bottom) continue;
          for (const offset of [.42, .61, .78]) {
            const center = x + sign * space * offset;
            const shape = headShape(ink, staff, center, y);
            const score = shape.quality - Math.max(0, Math.abs(y - near) / space - .4) * .025;
            if (score < (shape.hollow ? .38 : .44)) continue;
            const key = position + ':' + Math.round(center / Math.max(1, space * .35));
            const existing = stems.get(key);
            if (!existing || score > existing.quality) {
              stems.set(key, { x: center, y, position, quality: score, hollow: shape.hollow,
                stem: { x, tip, up } });
            }
          }
        }
      }
    }
  }
  const all = [...stems.values()].sort((a, b) => b.quality - a.quality);
  const result: Head[] = [];
  for (const candidate of all) {
    if (!result.some(head => Math.abs(head.x - candidate.x) < space * .9
        && Math.abs(head.y - candidate.y) <= space * .51)) result.push(candidate);
  }

  // Stemless whole notes need a complete hollow outline and no nearby stemmed head.
  const whole: Head[] = [];
  for (let position = -4; position <= 12; position++) {
    const y = lowLine - position * space / 2;
    if (y < top || y > bottom) continue;
    for (let x = Math.round(left + space * 4.9); x < right; x += Math.max(1, Math.floor(space / 8))) {
      if (inBar(x) || ink.at(x, y - space * .33) + ink.at(x, y + space * .33) < 2) continue;
      if (result.some(head => Math.abs(head.x - x) < space * 1.05 && Math.abs(head.y - y) < space * .85)) continue;
      const shape = headShape(ink, staff, x, y);
      if (shape.hollow && shape.outline > .48 && shape.surround < .23 && shape.quality > .38) {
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

function stemRhythm(ink: Ink, staff: Staff, head: Head): Duration {
  if (!head.stem) return 'whole';
  if (head.hollow) return 'half';
  const { x, tip, up } = head.stem;
  const sign = up ? 1 : -1;
  const { space } = staff;
  const beamBands = runs(0, Math.round(space * 1.55), offset => {
    const y = tip + offset * sign;
    return [-1, 1].some(side => {
      const length = [.34, .52, .69, .86, 1.02, 1.18].filter(dx => ink.at(x + side * dx * space, y)).length;
      return length >= 5;
    });
  }).filter(band => band.end - band.start >= Math.max(1, Math.floor(space * .13)));
  if (beamBands.length >= 2) return 'sixteenth';
  if (beamBands.length || [.55, .8, 1.05].filter(offset =>
    ink.at(x + .54 * space, tip + sign * offset * space)).length >= 2) return 'eighth';
  return 'quarter';
}

function hasDot(ink: Ink, staff: Staff, head: Head, nextX: number) {
  const { space } = staff;
  const start = Math.round(head.x + space * .82);
  const end = Math.min(Math.round(head.x + space * 1.64), Math.round(nextX - space * .72));
  const rows = head.position % 2 === 0 ? [head.y - space / 2, head.y + space / 2] : [head.y];
  for (const center of rows) {
    for (let y = Math.round(center - space * .11); y <= Math.round(center + space * .11); y++) {
      const row = runs(start - Math.ceil(space * .3), end + Math.ceil(space * .3), x => Boolean(ink.at(x, y)));
      if (row.some(band => band.center >= start && band.center <= end &&
          band.end - band.start <= space * .32 && !ink.at(band.start - 1, y) && !ink.at(band.end + 1, y) &&
          !ink.at(band.center, y - space * .25) && !ink.at(band.center, y + space * .25))) return true;
    }
  }
  return false;
}

function readStaff(ink: Ink, staff: Staff, previous: Staff | undefined, next: Staff | undefined, page: number): StaffReading {
  const { space, left, right, lines } = staff;
  const first = lines[0].center;
  const last = lines[4].center;
  const top = Math.round(Math.max(0, first - space * 3,
    previous ? (first + previous.lines[4].center) / 2 : 0));
  const bottom = Math.round(Math.min(ink.height - 1, last + space * 3,
    next ? (last + next.lines[0].center) / 2 : ink.height - 1));
  const bars = runs(left, right, x => {
    let count = 0;
    for (let y = first; y <= last; y++) count += ink.at(x, y);
    const inStaff = count / (last - first + 1);
    return inStaff > .93 && !ink.at(x, first - .55 * space) && !ink.at(x, last + .55 * space);
  }).filter(band => band.end - band.start < space * .85);
  const boundaries = bars.map(band => band.center).filter(x => x > left + 5 * space && x < right - 1.3 * space)
    .filter((x, index, array) => index === 0 || x - array[index - 1] > 1.1 * space);
  const measures = Array.from({ length: boundaries.length + 1 }, (): Measure => ({ page, events: [] }));
  const heads = shapesForStaff(ink, staff, top, bottom, bars);
  for (const [index, head] of heads.entries()) {
    const bar = boundaries.findIndex(x => head.x < x);
    const measure = measures[bar < 0 ? measures.length - 1 : bar];
    const previousHead = heads[index - 1];
    const existing = measure.events.at(-1);
    const pitch = { step: head.position, staffPosition: head.position };
    const sharesStem = previousHead?.stem && head.stem
      && Math.abs(previousHead.stem.x - head.stem.x) < space * .32;
    if (existing && previousHead && (sharesStem || head.x - previousHead.x < space * .6)) {
      if (!existing.pitches.some(note => note.step === pitch.step)) existing.pitches.push(pitch);
    } else {
      const nextX = heads.find(other => other.x > head.x + space)?.x ?? right;
      measure.events.push({
        pitches: [pitch],
        duration: stemRhythm(ink, staff, head),
        dotted: hasDot(ink, staff, head, nextX),
        uncertain: head.quality < .56 || head.x < left + 5.5 * space || !head.stem
      });
    }
  }
  return { measures };
}

export function recognizePage(raster: Raster, page: number, layout: Layout): PageReading {
  const ink = new Ink(raster);
  const staves = findStaves(ink);
  const groups: StaffReading[][] = [];
  const size = layout === 'satb' ? 4 : layout === 'pair' ? 2 : layout === 'single' ? 1 : 0;
  staves.forEach((staff, index) => {
    const previous = staves[index - 1];
    const next = staves[index + 1];
    const gap = previous ? staff.lines[0].center - previous.lines[4].center : Infinity;
    const sameSystem = previous && Math.abs(staff.left - previous.left) < staff.space
      && gap < staff.space * 6.2;
    if (!index || (size ? index % size === 0 : !sameSystem)) groups.push([]);
    groups.at(-1)!.push(readStaff(ink, staff, previous, next, page));
  });
  return { page, groups };
}

export function assembleParts(pages: PageReading[], layout: Layout): { parts: Part[]; warnings: string[] } {
  const groups = pages.flatMap(page => page.groups);
  if (!groups.length) throw new Error('No five-line staves were found. Try a sharper scan or an engraved score.');
  const sizes = groups.map(group => group.length);
  const common = [...new Set(sizes)].sort((a, b) =>
    sizes.filter(n => n === b).length - sizes.filter(n => n === a).length || b - a)[0];
  const expected = layout === 'satb' ? 4 : layout === 'pair' ? 2 : layout === 'single' ? 1 : common;
  const voices = expected === 4 ? ['Soprano', 'Alto', 'Tenor', 'Bass'] :
    expected === 2 ? ['Upper staff', 'Lower staff'] : [];
  const partCount = Math.max(expected, ...sizes);
  const parts = Array.from({ length: partCount }, (_, index): Part => {
    const clef: Clef = index === 1 && expected === 2 || index === 3 && expected === 4
      ? 'bass' : index === 2 && expected === 4 ? 'treble8' : 'treble';
    return { name: voices[index] ?? (partCount === 1 ? 'Melody' : 'Staff ' + (index + 1)), clef, measures: [] };
  });
  for (const group of groups) {
    const count = Math.max(...group.map(staff => staff.measures.length));
    parts.forEach((part, index) => {
      const page = group[0].measures[0].page;
      const measures = group[index]?.measures ?? [];
      for (let bar = 0; bar < count; bar++) {
        const measure = measures[bar];
        part.measures.push(measure ? { ...measure, events: measure.events.map(event => ({
          ...event,
          pitches: event.pitches.map(pitch => ({ ...pitch, step: bottomStep[part.clef] + pitch.step }))
        })) } : { page, events: [] });
      }
    });
  }
  if (!parts.some(part => part.measures.some(measure => measure.events.length))) {
    throw new Error('Staff lines were found, but the notes could not be read. Try a clearer PDF.');
  }
  const warnings = [];
  const missed = pages.filter(page => !page.groups.length).map(page => page.page);
  if (missed.length) warnings.push('No staff lines were read on page ' + missed.join(', ') + '.');
  if (sizes.some(size => size !== expected)) warnings.push('Staff counts vary across systems. Check part assignments and measure alignment.');
  if (groups.some(group => new Set(group.map(staff => staff.measures.length)).size > 1)) {
    warnings.push('Some staves have different bar counts. Check measures against the original.');
  }
  return { parts, warnings };
}
