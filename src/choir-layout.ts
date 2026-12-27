import { eventLength, eventLyrics, keyLabel, measureKeys, measureLength, measureMeters, meterLength, rhythm } from './score.ts';
import type { NoteEvent, Score } from './score.ts';

export type ScoreExportLayout = 'choir' | 'separate' | 'selected';

export interface ChoirToken {
  tick: number;
  duration: number;
  beams: number;
  kind: 'note' | 'extend' | 'rest';
  event?: NoteEvent;
  lyric?: string;
}

export interface ChoirBar {
  index: number;
  label: string;
  key: string;
  meter: string;
  length: number;
  beat: number;
  voices: ChoirToken[][];
  absent?: boolean[];
  repeatStart: boolean;
  repeatEnd: boolean;
  review: boolean;
}

export interface ChoirSegment {
  bar: ChoirBar;
  start: number;
  end: number;
  width: number;
  columns: Map<number, number>;
}

const QUARTER = 16;
const EDGE = 10;

export function choirLayoutIssue(score: Score): string | undefined {
  const reference = score.parts[0]?.measures;
  if (!reference?.length || score.parts.length < 2) return 'A choir score needs at least two parts.';
  const unmatched = score.parts.some(part => part.measures.length !== reference.length ||
    part.measures.some((measure, i) => {
      const other = reference[i];
      if (measure.page !== other.page) return true;
      if (measure.sourceX === undefined || other.sourceX === undefined) return false;
      return Math.abs(measure.sourceX - other.sourceX) > .003 ||
        Math.abs((measure.sourceWidth ?? 0) - (other.sourceWidth ?? 0)) > .005;
    }));
  if (unmatched || score.warnings.some(message =>
    /different bar counts|changing staff counts|staff counts vary/i.test(message))) {
    return 'The parts have unmatched measures. Check the source before combining them.';
  }
}

function pulseLength(meter: string) {
  const [beats, denominator] = meter.split('/').map(Number);
  const unit = 64 / denominator;
  return beats > 3 && beats % 3 === 0 && denominator >= 8 ? unit * 3 : unit;
}

function isBarRest(events: NoteEvent[]) {
  return events.length === 1 && events[0].measureRest && events[0].pitches.length === 0;
}

function continuation(start: number, duration: number, pulse: number, kind: 'extend' | 'rest') {
  const tokens: ChoirToken[] = [];
  for (let elapsed = 0; elapsed < duration;) {
    const remaining = Math.min(duration - elapsed, pulse);
    const span = 2 ** Math.floor(Math.log2(remaining));
    tokens.push({ tick: start + elapsed, kind, duration: span,
      beams: Math.max(0, Math.round(Math.log2(QUARTER / span))) });
    elapsed += span;
  }
  return tokens;
}

function timeline(events: NoteEvent[], length: number, meter: string) {
  if (isBarRest(events)) {
    const pulse = Math.min(QUARTER, 64 / Number(meter.split('/')[1]));
    return continuation(0, length, pulse || QUARTER, 'rest');
  }
  const tokens: ChoirToken[] = [];
  let tick = 0;
  for (const event of events) {
    const duration = eventLength(event);
    if (duration > QUARTER) {
      tokens.push({ tick, kind: event.pitches.length ? 'note' : 'rest',
        duration: QUARTER, beams: 0, event, lyric: event.lyric });
      tokens.push(...continuation(tick + QUARTER, duration - QUARTER, QUARTER,
        event.pitches.length ? 'extend' : 'rest'));
    } else {
      tokens.push({ tick, kind: event.pitches.length ? 'note' : 'rest',
        duration, beams: rhythm(event).underlines, event, lyric: event.lyric });
    }
    tick += duration;
  }
  return tokens;
}

export function alignChoir(score: Score): ChoirBar[] {
  const issue = choirLayoutIssue(score);
  if (issue) throw new Error(issue);
  const primary = score.parts[0];
  const keys = measureKeys(score, primary);
  const meters = measureMeters(score, primary);
  return primary.measures.map((measure, index) => {
    const voices = score.parts.map(part => part.measures[index]);
    const meter = meters[index];
    const expected = meterLength(meter) || 4 * QUARTER;
    const lengths = voices.map(voice => voice.absent || isBarRest(voice.events) ? undefined : measureLength(voice));
    const actual = Math.max(0, ...lengths.map(length => length ?? 0));
    const pickup = voices.some(voice => voice.pickup) && actual > 0;
    const length = pickup ? actual : Math.max(expected, actual);
    const key = keys[index];
    const section = voices.find(voice => voice.section)?.section;
    const ending = voices.find(voice => voice.ending)?.ending;
    const tempo = voices.find(voice => voice.tempo)?.tempo;
    const label = [
      section, ending ? 'Ending ' + ending : '', pickup ? 'Pickup' : '',
      index > 0 && key !== keys[index - 1] ? '1 = ' + keyLabel(key) : '',
      index > 0 && meter !== meters[index - 1] ? meter : '',
      tempo ? '♩ = ' + tempo : ''
    ].filter(Boolean).join('   ·   ');
    return {
      index, label, key, meter, length, beat: pulseLength(meter) || QUARTER,
      voices: voices.map(voice => timeline(voice.events, length, meter)),
      absent: voices.map(voice => Boolean(voice.absent && !voice.events.length)),
      repeatStart: voices.some(voice => voice.repeatStart),
      repeatEnd: voices.some(voice => voice.repeatEnd),
      review: lengths.some(voice => voice !== undefined && voice !== length) ||
        voices.some(voice => voice.events.some(event => event.uncertain || event.measureRest && !isBarRest(voice.events)))
    };
  });
}

export function choirSystems(bars: ChoirBar[], width: number, lyricWidth: (lyric: string) => number) {
  const systems: ChoirSegment[][] = [];
  let row: ChoirSegment[] = [];
  let used = 0;

  function flush() {
    if (row.length) systems.push(row);
    row = [];
    used = 0;
  }

  for (const bar of bars) {
    const extents = new Map<number, { left: number; right: number }>();
    for (const token of bar.voices.flat()) {
      const lyric = Math.max(0, ...eventLyrics(token.event).map(value => value ? lyricWidth(value) / 2 + 1 : 0));
      const altered = token.event?.pitches.some(pitch => pitch.accidental !== undefined);
      const bounds = extents.get(token.tick) ?? { left: 0, right: 0 };
      bounds.left = Math.max(bounds.left, lyric, altered ? 16 : 7);
      bounds.right = Math.max(bounds.right, lyric, token.event?.dotted ? 13 : 7);
      extents.set(token.tick, bounds);
    }
    const ticks = [...new Set([0, ...extents.keys(), bar.length])].sort((a, b) => a - b);

    const segment = (start: number, end: number): ChoirSegment => {
      const columns = new Map<number, number>();
      let left = EDGE + (start === 0 && bar.repeatStart ? 7 : 0);
      let previousTick = start;
      let previousRight = 0;
      for (const tick of ticks.filter(tick => tick >= start && tick < end)) {
        const { left: before, right: after } = extents.get(tick) ?? { left: 0, right: 0 };
        left += Math.max((tick - previousTick) / QUARTER * 24, previousRight + before + (columns.size ? 4 : 0));
        columns.set(tick, left);
        previousTick = tick;
        previousRight = after;
      }
      const tail = Math.max(previousRight + 4, (end - previousTick) / QUARTER * 24 * .72);
      const span = left + tail + EDGE + (end === bar.length && bar.repeatEnd ? 7 : 0);
      return { bar, start, end, columns, width: Math.max(66, span) };
    };

    if (bar.label) flush();
    const whole = segment(0, bar.length);
    if (whole.width <= width) {
      if (used + whole.width > width || row.length === 4) flush();
      row.push(whole);
      used += whole.width;
      continue;
    }

    flush();
    let start = 0;
    while (start < bar.length) {
      let fitting = ticks.find(tick => tick > start) ?? bar.length;
      let beatBoundary = 0;
      for (const end of ticks) {
        if (end <= start) continue;
        if (segment(start, end).width > width) break;
        fitting = end;
        if (end % bar.beat === 0) beatBoundary = end;
      }
      const end = fitting < bar.length && beatBoundary > start ? beatBoundary : fitting;
      systems.push([segment(start, end)]);
      start = end;
    }
  }
  flush();
  return systems;
}

export function choirTokens(segment: ChoirSegment, voice: number) {
  return segment.bar.voices[voice].filter(token => token.tick >= segment.start && token.tick < segment.end);
}
