import { alignChoir, choirSystems, choirTokens } from './choir-layout.ts';
import type { ChoirSegment, ChoirToken } from './choir-layout.ts';
import { accidentalText, eventLyrics, numbered } from './score.ts';
import type { Score } from './score.ts';

interface PrintArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  newPage(key: string, meter: string): number;
}

interface PlacedToken {
  token: ChoirToken;
  x: number;
  key: string;
}

const INK = '#191919';
const MARK = '#535353';
const BEAM_GAP = 2.6;
const CHORD_GAP = 20;
const LABEL_COLUMN = 39;

function shortPart(name: string) {
  const standard: Record<string, string> = { Soprano: 'S', Alto: 'A', Tenor: 'T', Bass: 'B',
    'Soprano / Alto': 'S/A', 'Tenor / Bass': 'T/B', 'Piano RH': 'P. RH', 'Piano LH': 'P. LH',
    'Additional upper staff': 'Add.', 'Upper staff': 'Up.', 'Lower staff': 'Low.' };
  return standard[name] ?? name;
}

export function printChoir(score: Score, ctx: CanvasRenderingContext2D, area: PrintArea) {
  const bars = alignChoir(score);
  const musicLeft = area.left + LABEL_COLUMN;
  const available = area.right - musicLeft;
  const lyricWidth = (value: string) => {
    ctx.font = '14px Georgia, serif';
    return Math.min(103, ctx.measureText(value).width);
  };
  const systems = choirSystems(bars, available, lyricWidth);
  const fill = (value: string, x: number, y: number, font: string, color = INK,
    align: CanvasTextAlign = 'left', maxWidth?: number) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, maxWidth);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color = INK, width = .8) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const dot = (x: number, y: number, radius = 1.25) => {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  const arc = (from: number, to: number, y: number, depth: number) => {
    if (to - from < 5) return;
    ctx.beginPath();
    ctx.strokeStyle = MARK;
    ctx.lineWidth = .72;
    ctx.moveTo(from, y);
    ctx.quadraticCurveTo((from + to) / 2, y + depth, to, y);
    ctx.stroke();
  };

  function writeToken({ token, x, key }: PlacedToken, base: number) {
    const pitches = [...token.event?.pitches ?? []].sort((a, b) => a.step - b.step);
    if (token.kind === 'extend') dot(x, base - 4, 1.1);
    if (token.kind === 'rest') fill('0', x, base, '15px sans-serif', INK, 'center');
    for (const [index, pitch] of pitches.entries()) {
      const { degree, octave, alteration } = numbered(pitch, key);
      const baseline = base - index * CHORD_GAP;
      fill(String(degree), x, baseline, '15px sans-serif', INK, 'center');
      if (alteration) fill(accidentalText(alteration), x - 5, baseline - 1, '10px sans-serif', INK, 'right');
      for (let octaveIndex = 0; octaveIndex < Math.min(6, Math.abs(octave)); octaveIndex++) {
        dot(x, octave > 0 ? baseline - 15 - octaveIndex * 3.1 : baseline + 4 + octaveIndex * 3.1, .98);
      }
    }
    if (token.event?.dotted && token.duration < 16) dot(x + 8, base - 4, 1.1);
  }

  function writeBeams(segment: ChoirSegment, voice: number, xFor: (segment: ChoirSegment, tick: number) => number,
    topBeamY: number) {
    const tokens = choirTokens(segment, voice);
    for (let depth = 1; depth <= 4; depth++) {
      let start: ChoirToken | undefined;
      let end: ChoirToken | undefined;
      const flush = () => {
        if (!start || !end) return;
        const y = topBeamY + (depth - 1) * BEAM_GAP;
        line(xFor(segment, start.tick) - 4.6, y, xFor(segment, end.tick) + 4.6, y, INK, .85);
      };
      for (const token of tokens) {
        const connects = end && end.tick + end.duration === token.tick &&
          Math.floor(end.tick / segment.bar.beat) === Math.floor(token.tick / segment.bar.beat);
        if (token.beams < depth || !connects) {
          flush();
          start = undefined;
          end = undefined;
        }
        if (token.beams >= depth) {
          start ??= token;
          end = token;
        }
      }
      flush();
    }
  }

  let pageTop = area.top;
  let y = pageTop;
  if (bars.some(bar => bar.review)) {
    fill('* Check the rhythm in marked measures. A ? marks an unread part.',
      musicLeft, y + 10, '10px sans-serif', MARK);
    y += 22;
  }
  let pendingTies = score.parts.map(() => false);
  for (const system of systems) {
    const naturalWidth = system.reduce((sum, segment) => sum + segment.width, 0);
    const scale = Math.min(1.22, available / naturalWidth);
    const starts = new Map<ChoirSegment, number>();
    let right = musicLeft;
    for (const segment of system) {
      starts.set(segment, right);
      right += segment.width * scale;
    }
    const xFor = (segment: ChoirSegment, tick: number) =>
      starts.get(segment)! + (segment.columns.get(tick) ?? 10) * scale;
    const voiceTokens = score.parts.map((_, voice): PlacedToken[] => system.flatMap(segment =>
      choirTokens(segment, voice).map(token => ({ token, x: xFor(segment, token.tick), key: segment.bar.key }))));
    const verseRows = voiceTokens.map(tokens => tokens.map(item => eventLyrics(item.token.event)));
    const lyricSignatures = verseRows.map((verses, voice) => JSON.stringify(verses.flatMap((lines, i) =>
      lines.length ? [[voiceTokens[voice][i].x, lines]] : [])));
    const lyrics = lyricSignatures.map((signature, index) => signature === lyricSignatures[index + 1] ? 0 :
      Math.max(0, ...verseRows[index].map(verses => verses.length)));

    const rows = voiceTokens.map((tokens, voice) => {
      let above = 0;
      let below = 0;
      let beamDepth = 1;
      for (const { token, key } of tokens) {
        beamDepth = Math.max(beamDepth, token.beams);
        const pitches = [...token.event?.pitches ?? []].sort((a, b) => a.step - b.step);
        for (const [index, pitch] of pitches.entries()) {
          const octave = Math.max(-6, Math.min(6, numbered(pitch, key).octave));
          above = Math.max(above, index * CHORD_GAP + (octave > 0 ? (octave - 1) * 3.1 + 15 : 12));
          below = Math.max(below, octave < 0 ? Math.max(0, (Math.abs(octave) - 1) * 3.1 + 5 - index * CHORD_GAP) : 0);
        }
      }
      const hasTie = pendingTies[voice] || tokens.some(placed => placed.token.event?.tieOut);
      return { above: Math.max(above, 15), below: Math.max(below, 5), beamDepth, hasTie,
        lyric: lyrics[voice], fermata: tokens.some(placed => placed.token.event?.fermata) };
    });
    const first = system[0];
    const label = first.start === 0 ? first.bar.label : '';
    const headerHeight = label ? 36 : 19;
    const rowHeight = (row: typeof rows[number]) =>
      row.above + 11 + (row.fermata ? 10 : 0) + row.below + (row.hasTie ? 6 : 0) + row.lyric * 17 + 7;
    const total = headerHeight + rows.reduce((height, row) => height + rowHeight(row), 0) + 17;
    if (y + total > area.bottom && y > pageTop) {
      pageTop = area.newPage(first.bar.key, first.bar.meter);
      y = pageTop;
    }

    const heightScale = Math.min(1, (area.bottom - y) / total);
    ctx.save();
    ctx.translate(0, y * (1 - heightScale));
    ctx.scale(1, heightScale);

    if (label) fill(label, musicLeft, y + 11, 'bold 13px Georgia, serif', INK, 'left', right - musicLeft);
    const top = y + headerHeight;
    let cursor = top;
    const baselines: number[] = [];
    for (const [voice, row] of rows.entries()) {
      const baseline = cursor + row.above + 11 + (row.fermata ? 10 : 0);
      const beamY = baseline - row.above - 3 - (row.beamDepth - 1) * BEAM_GAP;
      const tieY = baseline + row.below + 2;
      const lyricY = baseline + row.below + (row.hasTie ? 19 : 14);
      baselines.push(baseline);
      fill(shortPart(score.parts[voice].name), area.left + 8, baseline,
        'bold 12px Georgia, serif', INK, 'left', LABEL_COLUMN - 13);

      const tokens = voiceTokens[voice];
      for (const [index, placed] of tokens.entries()) {
        writeToken(placed, baseline);
        if (row.lyric) verseRows[voice][index].forEach((verse, verseIndex) => {
          if (verse) fill(verse, placed.x, lyricY + verseIndex * 16, '14px Georgia, serif', INK, 'center', 103);
        });
        if (placed.token.event?.fermata) {
          arc(placed.x - 5, placed.x + 5, beamY - 5, -8);
          dot(placed.x, beamY - 6, 1);
        }
        if (placed.token.event?.tieOut) {
          const next = tokens.slice(index + 1).find(item => item.token.event || item.token.kind === 'rest');
          if (!next || next.token.kind === 'note') arc(placed.x + 2, next?.x ?? right - 2, tieY, 8);
        }
      }
      if (pendingTies[voice]) {
        const firstNote = tokens.find(placed => placed.token.event || placed.token.kind === 'rest');
        if (firstNote?.token.kind === 'note') arc(musicLeft + 1, firstNote.x - 1, tieY, 6);
      }

      for (const segment of system) {
        writeBeams(segment, voice, xFor, beamY);
        if (!segment.bar.voices[voice].length && !segment.bar.absent?.[voice]) {
          fill('?', (starts.get(segment)! + segment.width * scale / 2), baseline, '13px sans-serif', MARK, 'center');
        }
      }
      const lastEvent = tokens.findLast(placed => placed.token.event || placed.token.kind === 'rest');
      pendingTies[voice] = Boolean(lastEvent?.token.event?.tieOut);
      cursor += rowHeight(row);
    }

    const bottom = cursor - 8;
    line(area.left, top + 4, area.left, bottom, INK, 1.45);
    line(area.left, top + 4, area.left + 5, top, INK, 1);
    line(area.left, bottom, area.left + 5, bottom + 4, INK, 1);
    for (const segment of system) {
      const x = starts.get(segment)!;
      const end = x + segment.width * scale;
      const completeBar = segment.end === segment.bar.length;
      const startRepeat = segment.start === 0 && segment.bar.repeatStart;
      const endRepeat = completeBar && segment.bar.repeatEnd;
      const number = String(segment.bar.index + 1) + (segment.start ? ' cont.' : '');
      fill(number + (segment.bar.review ? ' *' : ''), x + 5, top - 3, '9px sans-serif', MARK);
      if (completeBar) line(end, top + 4, end, bottom, INK, .8);
      if (endRepeat) line(end - 3.5, top + 4, end - 3.5, bottom, INK, .95);
      if (startRepeat) {
        line(x + 1.5, top + 4, x + 1.5, bottom, INK, 1.15);
        line(x + 5, top + 4, x + 5, bottom, INK, .7);
      }
      for (const baseline of baselines) {
        if (endRepeat) {
          dot(end - 7, baseline - 9, 1.1);
          dot(end - 7, baseline - 4, 1.1);
        }
        if (startRepeat) {
          dot(x + 8.5, baseline - 9, 1.1);
          dot(x + 8.5, baseline - 4, 1.1);
        }
      }
    }
    ctx.restore();
    y += total * heightScale;
  }
}
