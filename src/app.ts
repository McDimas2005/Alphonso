import '@fontsource-variable/dm-sans';
import '@fontsource-variable/manrope';
import './style.css';
import { Capacitor } from '@capacitor/core';
import { icon } from './icons';
import { choirLayoutIssue } from './choir-layout';
import type { ScoreExportLayout } from './choir-layout';
import {
  accidentalText, bottomStep, changeClef, checkMeasureRhythm, clefs, createDemo, durationNames,
  eventLyrics, eventText, keyLabel, keys, measureKeys, measureMeters, numbered, pitchName, rhythm
} from './score';
import type { Accidental, Clef, Duration, Layout, NoteEvent, Pitch, Score } from './score';
import { deleteProject, listProjects, projectSource, saveProject } from './storage';
import type { ImportSettings } from './pdf';

const app = document.querySelector<HTMLDivElement>('#app')!;
const MAX_SIZE_MB = 35;
const MAX_PAGES = 30;
const meters = ['1/4', '2/4', '3/4', '4/4', '5/4', '6/4', '2/2', '3/8', '6/8', '7/8', '9/8', '12/8'];
const layouts: Record<Layout, string> = {
  auto: 'Detect automatically', single: 'One staff', pair: 'Two staves', satb: 'Four staves (SATB)'
};
const savedDefaults: ImportSettings = { key: 'auto', meter: 'auto', layout: 'auto' };

type View = 'convert' | 'library' | 'guide' | 'score';
type EditTarget = { measure: number; event: number; value: NoteEvent; insertAt?: number };

let view: View = 'convert';
let score: Score | undefined;
let projects: Score[] = [];
let partIndex = 0;
let sourcePage = 1;
let scorePage = 1;
let sourceFocus: { y: number; x?: number; width?: number } | undefined;
let sourceZoom = 1;
let reviewOnly = false;
let sourceOpen = false;
let pendingFile: File | undefined;
let currentSource: Blob | undefined;
let conversion: AbortController | undefined;
let sourceRender: AbortController | undefined;
let edit: EditTarget | undefined;
let installPrompt: (Event & { prompt(): Promise<void> }) | undefined;
let toastTimer = 0;
let writes: Promise<unknown> = Promise.resolve();

const escape = (text: string) => text.replace(/[&<>"']/g, value =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value]!);
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const activePart = () => score!.parts[partIndex];
const countLabel = (amount: number, unit: string) => amount + ' ' + unit + (amount === 1 ? '' : 's');

function options<T extends string>(values: T[], label: (value: T) => string, selected: string) {
  return values.map(value => '<option value="' + escape(value) + '"' +
    (value === selected ? ' selected' : '') + '>' + escape(label(value)) + '</option>').join('');
}

function button(action: string, label: string, glyph: string, style = 'secondary') {
  return '<button type="button" class="button ' + style + '" data-action="' + action + '">' +
    icon(glyph) + '<span>' + label + '</span></button>';
}

function brand() {
  return '<span class="brand-mark" aria-hidden="true"><b></b><b></b><b></b></span>' +
    '<span class="brand-text">Alphonso<span>STUDIO</span></span>';
}

function nav() {
  return '<nav aria-label="Main navigation" class="navigation">' +
    ([['convert', 'Convert', 'scan-line'], ['library', 'Library', 'library'], ['guide', 'Guide', 'circle-help']] as const)
      .map(([page, name, glyph]) => '<button type="button" data-action="nav-' + page + '"' +
        ((view === page || view === 'score' && page === 'convert') ? ' aria-current="page"' : '') +
        '>' + icon(glyph) + '<span>' + name + '</span></button>').join('') + '</nav>';
}

function render() {
  sourceRender?.abort();
  app.innerHTML = `
    <a class="skip" href="#main">Skip to content</a>
    <header class="topbar"><div class="topbar-inner">
      <button type="button" class="brand" data-action="nav-convert" aria-label="Alphonso Studio home">${brand()}</button>
      ${nav()}
      <span class="privacy-badge">${icon('lock-keyhole')} On-device</span>
    </div></header>
    <main id="main" tabindex="-1" class="workspace ${view === 'score' ? 'score-workspace' : ''}">
      ${view === 'convert' ? home() : view === 'library' ? library() : view === 'guide' ? guide() : editor()}
    </main>
    <footer><div><span>Alphonso Studio</span><span>${icon('shield-check')} Your scores stay on this device.</span></div></footer>
    <input id="pdf-input" type="file" accept="application/pdf,.pdf" hidden>
    <dialog id="modal" class="modal"></dialog>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>`;
  if (view === 'score' && sourceOpen) void renderSource();
}

function sampleGraphic() {
  const notes = [41, 37, 33, 29, 25, 21, 17, 13];
  const heads = notes.map((offset, index) =>
    '<span class="staff-note" style="--x:' + (9 + index * 11.65) + '%;--y:' + offset + 'px"></span>').join('');
  return '<div class="sample-graphic" aria-hidden="true">' +
    '<div class="source-slip"><span>STAFF NOTATION</span><div class="staff-art">' + heads + '</div></div>' +
    '<div class="arrow-orb">' + icon('arrow-down') + '</div>' +
    '<div class="number-slip"><span>NUMBERED NOTATION</span><div>1 <i>2</i> 3 <i>4</i><em></em>5 <i>6</i> 7 <i>1<sup>•</sup></i></div></div></div>';
}

function home() {
  return `
    <section class="intro">
      <div class="eyebrow">${icon('scan-line')} SHEET MUSIC CONVERTER</div>
      <h1>Staff to <span>numbered notation.</span></h1>
      <p>Turn sheet music and choir scores into editable numbered notation, right on your device.</p>
    </section>
    <div class="feature-grid">
      <section class="card upload-card" aria-labelledby="import-title">
        <div class="card-heading"><span class="square purple">${icon('file-music')}</span><div>
          <h2 id="import-title">Import a score</h2><p>Start with a sheet music PDF.</p>
        </div></div>
        <div class="dropzone" id="dropzone">
          <div class="upload-symbol">${icon('upload')}</div>
          <div class="dropcopy"><strong class="desktop-drop">Drop your PDF here</strong><strong class="mobile-drop">Select a sheet music PDF</strong><span class="desktop-drop">or browse for a file on your device</span></div>
          ${button('choose', 'Choose PDF', 'folder-open', 'primary')}
          <small>PDF only · Up to ${MAX_SIZE_MB} MB and ${MAX_PAGES} pages</small>
        </div>
        <div class="card-note">${icon('lock-keyhole')}<span>Files are processed and saved locally.</span></div>
      </section>
      <section class="card sample-card" aria-labelledby="sample-title">
        <div class="sample-top"><div><div class="overline"><span></span> BUILT-IN EXAMPLE</div>
          <h2 id="sample-title">See it in action</h2></div><span class="sample-type">${icon('music')}</span></div>
        ${sampleGraphic()}
        <button type="button" class="sample-link" data-action="demo"><span>Open sample score</span>${icon('arrow-right')}</button>
      </section>
    </div>
    <section class="recent">
      <div class="section-heading"><div><h2>Recent scores</h2><p>Pick up where you left off.</p></div>
        <button class="text-button" data-action="nav-library" type="button">View library ${icon('arrow-right')}</button></div>
      ${projects.length ? scoreList(projects.slice(0, 3), false) : emptyLibrary()}
    </section>`;
}

function emptyLibrary() {
  return '<div class="empty card"><span class="square muted">' + icon('library') +
    '</span><div><strong>Your scores will appear here</strong><p>Import a PDF to start your library.</p></div></div>';
}

function scoreList(entries: Score[], showDelete: boolean) {
  return '<div class="score-list card">' + entries.map(item => `
    <div class="score-row">
      <button type="button" class="score-open" data-project="${escape(item.id)}">
        <span class="square purple">${icon('file-music')}</span>
        <span><strong>${escape(item.title)}</strong><small>${escape(keyLabel(item.key))} · ${countLabel(item.parts.length, 'part')}
          · ${new Date(item.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></span>
        ${icon('chevron-right')}
      </button>
      ${showDelete ? '<button type="button" class="icon-button" data-delete="' + escape(item.id) +
      '" aria-label="Delete ' + escape(item.title) + '">' + icon('trash-2') + '</button>' : ''}
    </div>`).join('') + '</div>';
}

function library() {
  return `<section class="intro secondary-intro"><div class="eyebrow">${icon('library')} ON THIS DEVICE</div>
    <h1>Your library.</h1><p>Open a saved score to review, edit or export it.</p></section>
    <section class="recent"><div class="section-heading"><div><h2>Saved scores</h2><p>${countLabel(projects.length, 'score')}</p></div>
    ${button('choose', 'Import PDF', 'plus', 'primary')}</div>
    ${projects.length ? scoreList(projects, true) : emptyLibrary()}</section>`;
}

function guide() {
  return `<section class="intro secondary-intro"><div class="eyebrow">${icon('book-open')} QUICK GUIDE</div>
    <h1>Read the numbers.</h1><p>Get a score ready to sing or share.</p></section>
    <div class="guide-grid">
      <section class="card guide-card"><span class="square purple">${icon('file-music')}</span><h2>Import and review</h2>
      <p>Choose your PDF, check its key and meter, and select the number of staves per system. Open the source beside the results to verify each part.</p>
      <p>On supported engraved PDFs, Alphonso reads embedded score symbols and lyrics. Scanned pages use visual recognition. Use the review flags to check rhythm, and tap a measure number to find its staff in the source.</p>
      <p>Check the result for slurs, ties across systems, complex subdivisions, and separate voices sharing a staff.</p></section>
      <section class="card guide-card"><span class="square purple">${icon('music')}</span><h2>Numbered notation</h2>
      <dl><div><dt>1–7</dt><dd>Scale degrees beginning on the selected tonic.</dd></div>
      <div><dt>0</dt><dd>A rest.</dd></div><div><dt>•</dt><dd>Dots above or below indicate octave.</dd></div>
      <div><dt>–</dt><dd>Hold the note for one more beat.</dd></div>
      <div><dt>1̲</dt><dd>One underline marks an eighth note. Two mark a sixteenth.</dd></div></dl></section>
      <section class="card guide-card"><span class="square purple">${icon('shield-check')}</span><h2>Work offline</h2>
      <p>Android includes all conversion tools. The web app works offline after its files finish downloading on your first visit. Saved scores live in app or browser storage.</p>
      ${installPrompt ? button('install', 'Install Alphonso', 'arrow-down-to-line') : ''}</section>
      <section class="card guide-card"><span class="square purple">${icon('arrow-down-to-line')}</span><h2>Take your score with you</h2>
      <p>Choose <strong>Choir score</strong> to print the voices on a shared beat grid, with their own lyrics where they differ. Separate parts and text copies are also available.</p>
      ${button('demo', 'Open sample score', 'arrow-right')}</section>
    </div>`;
}

function renderEvent(event: NoteEvent, key: string) {
  const timing = rhythm(event);
  const pitches = [...event.pitches].sort((a, b) => b.step - a.step);
  const notes = pitches.length ? pitches.map(pitch => {
    const { degree, octave, alteration } = numbered(pitch, key);
    const dots = Math.min(5, Math.abs(octave));
    return '<span class="digit"><span class="octave above">' + (octave > 0 ? '•'.repeat(dots) : '') + '</span>' +
      '<span><small>' + accidentalText(alteration) + '</small>' + degree + '</span>' +
      '<span class="octave below">' + (octave < 0 ? '•'.repeat(dots) : '') + '</span></span>';
  }).join('') : '<span class="digit">0</span>'.repeat(timing.restCount);
  return '<span class="event-main"><span class="digits lines-' + timing.underlines +
    (!pitches.length ? ' rest' : '') + '">' + notes + '</span>' + (event.dotted ? '<span>·</span>' : '') +
    Array(timing.holds).fill('<span class="hold">–</span>').join('') +
    (event.tieOut ? '<span class="event-mark" aria-hidden="true">⌢</span>' : '') +
    (event.fermata ? '<span class="event-mark" aria-hidden="true">𝄐</span>' : '') + '</span>' +
    eventLyrics(event).map(lyric => '<span class="lyric">' + (lyric ? escape(lyric) : '&nbsp;') + '</span>').join('');
}

function editor() {
  const current = score!;
  const part = activePart();
  const activeKeys = measureKeys(current, part);
  const activeMeters = measureMeters(current, part);
  const entries = part.measures.map((measure, index) => ({
    measure, index, key: activeKeys[index], meter: activeMeters[index],
    review: current.isDemo ? undefined : checkMeasureRhythm(measure, activeMeters[index])
  })).filter(entry => entry.measure.page === scorePage);
  const flagged = entries.filter(entry => entry.review || entry.measure.events.some(event => event.uncertain));
  const shown = reviewOnly ? flagged : entries;
  const method = current.reading === 'engraved' ? 'Engraved notation' :
    current.reading === 'mixed' ? 'Engraved notation and scan recognition' : 'Scan recognition';
  return `<div class="editor-top">
    <button type="button" class="text-button back" data-action="nav-convert">${icon('arrow-left')} Convert</button>
    <div class="editor-heading">
      <div><div class="eyebrow">${icon(current.isDemo ? 'music' : 'check')} ${current.isDemo ? 'BUILT-IN EXAMPLE' : 'NUMBERED SCORE'}</div>
      <h1>${escape(current.title)}</h1>
      <p>${current.isDemo ? 'A two-part scale exercise' : escape(current.sourceName ?? '')}
        · ${countLabel(current.parts.length, 'part')} · ${countLabel(current.pageCount, 'page')}</p></div>
      <div class="editor-actions">
        ${current.sourceName ? button('source', sourceOpen ? 'Hide source' : 'View source', 'eye') : ''}
        ${button('export', 'Export', 'arrow-down-to-line', 'primary')}
      </div>
    </div>
  </div>
  ${!current.isDemo ? `<aside class="review">${icon('info')}<div><strong>Review your conversion</strong>
    <p>${escape(method)} · ${countLabel(flagged.length, 'measure')} flagged on this page in ${escape(part.name)}.</p>
    <p>Tap a measure number to compare with the PDF. Tap a note to edit it.</p>
    ${current.warnings.map(warning => '<p>' + escape(warning) + '</p>').join('')}</div></aside>` : ''}
  <div class="score-layout ${sourceOpen ? 'with-source' : ''}">
    <section class="card notation-card" aria-label="Numbered score">
      <div class="notation-toolbar">
        <div class="notation-heading"><span class="square purple">${icon('music')}</span>
          <div><h2>Numbered notation</h2><p>Tap any note to edit.</p></div></div>
        <button class="icon-button settings-button" data-action="settings" aria-label="Score settings" type="button">${icon('settings-2')}</button>
      </div>
      <div class="part-picker" aria-label="Score parts">${current.parts.map((entry, index) =>
        '<button type="button" class="part-chip" data-part="' + index + '" aria-pressed="' + (index === partIndex) + '">' +
        escape(entry.name) + '</button>').join('')}</div>
      ${current.pageCount > 1 || flagged.length ? `<div class="score-pages">
        ${current.pageCount > 1 ? `<div class="score-page-picker">
          <button type="button" class="icon-button" data-action="score-prev" aria-label="Previous score page" ${scorePage <= 1 ? 'disabled' : ''}>${icon('chevron-left')}</button>
          <label class="sr-only" for="score-page">Score page</label>
          <select class="score-page-select" id="score-page">${options(Array.from({ length: current.pageCount }, (_, i) => String(i + 1)), value => 'Page ' + value + ' of ' + current.pageCount, String(scorePage))}</select>
          <button type="button" class="icon-button" data-action="score-next" aria-label="Next score page" ${scorePage >= current.pageCount ? 'disabled' : ''}>${icon('chevron-right')}</button>
        </div>` : ''}
        <button type="button" class="part-chip" data-action="toggle-review" aria-pressed="${reviewOnly}">${reviewOnly ? 'Show all measures' : 'Flagged only'}</button>
      </div>` : ''}
      <div class="notation-meta"><span>1 = ${escape(keyLabel(entries[0]?.key ?? current.key))}</span><span>${escape(entries[0]?.meter ?? current.meter)}</span>
        <span>${escape(clefs[part.clef])} clef</span></div>
      <div class="measures">${shown.map(({ measure, index, key, meter, review }) => `
        <div class="measure${review ? ' measure-flagged' : ''}">
          ${current.sourceName ? `<button class="measure-label measure-link" type="button" data-view-measure="${index}" aria-label="View measure ${index + 1} in source PDF">${index + 1} ${icon('eye')}</button>` :
            `<span class="measure-label" aria-label="Measure ${index + 1}">${index + 1}</span>`}
          ${measure.section || measure.ending || measure.tempo || measure.key || measure.meter || measure.pickup ?
            '<div class="measure-context">' + [measure.section, measure.tempo ? '♩ = ' + measure.tempo : '',
              measure.key ? '1 = ' + keyLabel(key) : '', measure.meter ? meter : '', measure.pickup ? 'Pickup' : '',
              measure.ending ? 'Ending ' + measure.ending : ''].filter(Boolean)
              .map(value => '<span>' + escape(value!) + '</span>').join('') + '</div>' : ''}
          ${review ? '<p class="measure-review">' + escape(review) + '</p>' : ''}
          ${measure.absent && !measure.events.length ? '<p class="measure-review">Staff absent in the source</p>' : ''}
          <div class="measure-content">${measure.events.map((event, eventIndex) =>
            '<button type="button" class="note-event' + (event.uncertain ? ' uncertain' : '') + '" data-measure="' + index +
            '" data-event="' + eventIndex + '" aria-label="Edit measure ' + (index + 1) + ', note ' + (eventIndex + 1) +
            ', ' + escape(eventText(event, key)) + '">' + renderEvent(event, key) + '</button>').join('')}
            ${measure.repeatStart || measure.repeatEnd ? '<span class="repeat-mark">' +
              [measure.repeatStart ? 'Start repeat' : '', measure.repeatEnd ? 'End repeat' : ''].filter(Boolean).join(' · ') + '</span>' : ''}
            <button class="add-note" type="button" data-measure="${index}" data-event="-1" aria-label="Add note to measure ${index + 1}">${icon('plus')}</button>
          </div>
        </div>`).join('') || '<p class="measure-empty">' + (reviewOnly ? 'No flagged measures on this page.' : 'No measures were read on this page.') + '</p>'}</div>
      <div class="notation-bottom">${button('add-measure', 'Add measure', 'plus', 'plain')}</div>
    </section>
    ${sourceOpen ? `<section class="card source-card" aria-label="Original PDF">
      <div class="source-head"><div><h2>Original PDF</h2><p>Page ${sourcePage} of ${current.pageCount}</p></div><div>
        <button type="button" class="icon-button" aria-label="Previous source page" data-action="source-prev" ${sourcePage <= 1 ? 'disabled' : ''}>${icon('chevron-left')}</button>
        <button type="button" class="icon-button" aria-label="Next source page" data-action="source-next" ${sourcePage >= current.pageCount ? 'disabled' : ''}>${icon('chevron-right')}</button>
        <button type="button" class="part-chip source-zoom" data-action="source-zoom" aria-label="Zoom original PDF" aria-pressed="${sourceZoom > 1}">${sourceZoom > 1 ? '1×' : '2×'}</button>
      </div></div><div id="source-canvas" class="source-canvas" aria-live="polite">Loading original page…</div>
      </section>` : ''}
  </div>`;
}

function showDialog(title: string, content: string, adornment = 'settings-2') {
  const modal = byId<HTMLDialogElement>('modal')!;
  modal.innerHTML = '<div class="dialog-head"><span class="square purple">' + icon(adornment) +
    '</span><button type="button" class="icon-button" aria-label="Close dialog" data-action="close">' + icon('x') +
    '</button></div><h2 id="dialog-title">' + title + '</h2>' + content;
  modal.setAttribute('aria-labelledby', 'dialog-title');
  if (!modal.open) modal.showModal();
}

function formField(label: string, name: string, values: string) {
  return '<label class="field"><span>' + escape(label) + '</span><span class="select-wrap"><select name="' + name +
    '" aria-label="' + escape(label) + '">' + values + '</select>' + icon('chevron-down') + '</span></label>';
}

function importFile(file: File) {
  if (conversion) {
    toast('A conversion is already running.');
    return;
  }
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    toast('Choose a sheet music PDF.');
    return;
  }
  if (file.size > MAX_SIZE_MB * 1024 * 1024) {
    toast('Choose a PDF smaller than ' + MAX_SIZE_MB + ' MB.');
    return;
  }
  pendingFile = file;
  showDialog('Set up your score', `<p class="dialog-subtitle">${escape(file.name)}</p>
    <form data-form="import" class="dialog-form">
      ${formField('Starting key', 'key', options(['auto', ...keys], value => value === 'auto' ? 'Detect from PDF' : keyLabel(value), savedDefaults.key))}
      ${formField('Time signature', 'meter', options(['auto', ...meters], value => value === 'auto' ? 'Detect from PDF' : value, savedDefaults.meter))}
      ${formField('Staves per system', 'layout', options(Object.keys(layouts) as Layout[], value => layouts[value], savedDefaults.layout))}
      <p class="field-help">Choose a key and meter if you know them. Auto reads printed signatures where possible and falls back to C major and 4/4.</p>
      <div class="dialog-actions">${button('close', 'Cancel', 'x')}<button type="submit" class="button primary">${icon('scan-line')} Convert score</button></div>
    </form>`, 'file-music');
}

function settings() {
  const current = score!;
  showDialog('Score settings', `<form data-form="settings" class="dialog-form">
      <label class="field"><span>Title</span><input name="title" value="${escape(current.title)}" maxlength="100" required></label>
      ${formField('Starting key', 'key', options(keys, keyLabel, current.key))}
      ${formField('Starting time signature', 'meter', options([...new Set([...meters, current.meter])], meter => meter, current.meter))}
      <label class="field"><span>Part name</span><input name="part" value="${escape(activePart().name)}" maxlength="45" required></label>
      ${formField('Staff clef', 'clef', options(Object.keys(clefs) as Clef[], value => clefs[value], activePart().clef))}
      <div class="dialog-actions"><button type="submit" class="button primary">${icon('check')} Save settings</button></div>
    </form>`);
}

const pitchValues = Array.from({ length: 63 }, (_, i) => String(i));
const accidentalValues = ['key', '-2', '-1', '0', '1', '2'];
const accidentalLabels: Record<string, string> = {
  key: 'From key signature', '-2': 'Double flat', '-1': 'Flat', '0': 'Natural', '1': 'Sharp', '2': 'Double sharp'
};

function noteDialog(target: EditTarget) {
  edit = target;
  const note = target.value;
  showDialog(target.event < 0 ? 'Add a note' : 'Edit note', `
    <p class="dialog-subtitle">Measure ${target.measure + 1}${target.insertAt !== undefined ? ' · position ' + (target.insertAt + 1) : ''}</p>
    <form data-form="note" class="dialog-form">
      <div class="pitch-controls">${note.pitches.map((pitch, index) => `<div class="pitch-row">
        ${formField('Pitch ' + (index + 1), 'pitch', options(pitchValues, value => pitchName(Number(value)), String(pitch.step)))}
        ${formField('Accidental', 'accidental', options(accidentalValues, value => accidentalLabels[value], String(pitch.accidental ?? 'key')))}
        <button type="button" class="icon-button remove-pitch" aria-label="Remove pitch ${index + 1}" data-remove-pitch="${index}">${icon('x')}</button>
      </div>`).join('')}</div>
      ${note.pitches.length === 0 ? '<p class="field-help">This event is a rest.</p>' : ''}
      <div class="pitch-actions">
        ${note.pitches.length < 6 ? button('add-pitch', note.pitches.length ? 'Add chord tone' : 'Add pitch', 'plus', 'plain') : ''}
        ${note.pitches.length ? '<button type="button" class="text-button" data-action="make-rest">Make rest</button>' : ''}
      </div>
      ${formField('Duration', 'duration', options(Object.keys(durationNames) as Duration[], value => durationNames[value], note.duration))}
      <label class="checkbox"><input type="checkbox" name="dotted" ${note.dotted ? 'checked' : ''}> Dotted duration</label>
      ${note.pitches.length ? '<label class="checkbox"><input type="checkbox" name="tie" ' +
        (note.tieOut ? 'checked' : '') + '> Tie to the next note</label>' : '<label class="checkbox"><input type="checkbox" name="measureRest" ' +
        (note.measureRest ? 'checked' : '') + '> Whole-measure rest</label>'}
      <label class="checkbox"><input type="checkbox" name="fermata" ${note.fermata ? 'checked' : ''}> Fermata</label>
      <label class="field"><span>Lyric</span><input name="lyric" maxlength="60" value="${escape(note.lyric ?? '')}" placeholder="Optional syllable"></label>
      ${Array.from({ length: note.alternateLyrics?.length ?? 0 }, (_, i) =>
        '<label class="field"><span>Verse ' + (i + 2) + '</span><input name="verse" maxlength="60" value="' +
        escape(note.alternateLyrics?.[i] ?? '') + '"></label>').join('')}
      ${target.event >= 0 ? '<button type="button" class="text-button insert-button" data-action="insert-note">' +
        icon('plus') + ' Insert note before this one</button>' : ''}
      <div class="dialog-actions">${target.event >= 0 ? button('delete-note', 'Delete', 'trash-2', 'danger') : ''}
        <button type="submit" class="button primary">${icon('check')} Save note</button></div>
    </form>`, 'pencil');
}

function editedValue(form: HTMLFormElement): NoteEvent {
  const data = new FormData(form);
  const alterations = data.getAll('accidental');
  const previous = edit!.value;
  const pitches = data.getAll('pitch').map((value, index): Pitch => {
    const step = Number(value);
    const alteration = alterations[index];
    const old = previous.pitches[index];
    return { step, accidental: alteration === 'key' ? undefined : Number(alteration) as Accidental,
      staffPosition: old?.step === step ? old.staffPosition : undefined };
  });
  return { pitches, duration: data.get('duration') as Duration,
    dotted: data.has('dotted'), lyric: String(data.get('lyric')).trim(),
    alternateLyrics: data.getAll('verse').map(value => String(value).trim() || undefined),
    tieOut: data.has('tie'), fermata: data.has('fermata'), measureRest: data.has('measureRest') };
}

function toast(message: string) {
  const toast = byId('toast')!;
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 4600);
}

async function refreshLibrary() {
  projects = await listProjects();
  if ((view === 'convert' || view === 'library') && !byId<HTMLDialogElement>('modal')?.open) render();
}

function store() {
  const current = score!;
  current.updatedAt = Date.now();
  const snapshot = structuredClone(current);
  const source = currentSource;
  writes = writes.catch(() => {}).then(() => saveProject(snapshot, source)).then(refreshLibrary);
  void writes.catch(() => toast('Could not save this score. Export a copy to keep your work.'));
}

function navigate(next: View) {
  view = next;
  render();
  window.scrollTo(0, 0);
  byId('main')?.focus({ preventScroll: true });
}

function openScore(item: Score, original?: Blob) {
  score = structuredClone(item);
  currentSource = original;
  sourcePage = 1;
  scorePage = 1;
  sourceFocus = undefined;
  sourceZoom = 1;
  reviewOnly = false;
  sourceOpen = false;
  partIndex = Math.max(0, item.parts.findIndex(part => part.measures.some(measure => measure.page === 1 &&
    !measure.absent && measure.events.length > 0)));
  navigate('score');
}

async function renderSource() {
  const controller = new AbortController();
  sourceRender = controller;
  const host = byId('source-canvas');
  const current = score!;
  try {
    const blob = currentSource ?? await projectSource(current.id);
    if (!blob) throw new Error('The original PDF is unavailable on this device.');
    const { sourcePreview } = await import('./pdf');
    const canvas = await sourcePreview(blob, sourcePage, controller.signal);
    canvas.setAttribute('aria-label', 'Original sheet music page ' + sourcePage);
    if (!controller.signal.aborted && host) {
      const sheet = document.createElement('div');
      sheet.className = 'source-sheet';
      sheet.style.width = sourceZoom * 100 + '%';
      sheet.append(canvas);
      if (sourceFocus) {
        const mark = document.createElement('span');
        mark.className = 'source-highlight';
        mark.style.top = 100 * sourceFocus.y + '%';
        if (sourceFocus.x !== undefined) mark.style.left = 100 * sourceFocus.x + '%';
        if (sourceFocus.width !== undefined) mark.style.width = 100 * sourceFocus.width + '%';
        mark.setAttribute('aria-hidden', 'true');
        sheet.append(mark);
      }
      host.replaceChildren(sheet);
      if (sourceFocus) {
        host.scrollTop = Math.max(0, sheet.offsetHeight * sourceFocus.y - host.clientHeight * .36);
        host.scrollLeft = sheet.offsetWidth * ((sourceFocus.x ?? 0) + (sourceFocus.width ?? 1) / 2) -
          host.clientWidth / 2;
      }
    }
  } catch (error) {
    if (!controller.signal.aborted && host) host.textContent = error instanceof Error ? error.message : 'Could not open the original PDF.';
  }
}

async function convert(file: File, settings: ImportSettings) {
  const controller = new AbortController();
  conversion = controller;
  showDialog('Reading your score', '<p class="dialog-subtitle">' + escape(file.name) +
    '</p><div class="conversion-progress"><progress id="convert-progress"></progress>' +
    '<p id="convert-status" role="status">Opening PDF…</p></div><div class="dialog-actions">' +
    button('close', 'Cancel conversion', 'x') + '</div>', 'scan-line');
  const modal = byId<HTMLDialogElement>('modal')!;
  modal.addEventListener('cancel', () => controller.abort(), { signal: controller.signal });
  try {
    const { readScore } = await import('./pdf');
    const result = await readScore(file, settings, controller.signal, (page, total, stage) => {
      const progress = byId<HTMLProgressElement>('convert-progress');
      if (progress) {
        progress.max = total;
        progress.value = page - 1;
      }
      const label = byId('convert-status');
      if (label) label.textContent = (stage === 'text' ? 'Reading lyrics and tempo' : stage === 'scan' ? 'Recognizing scan' : 'Reading notation') +
        ' on page ' + page + ' of ' + total + '…';
    });
    controller.signal.throwIfAborted();
    modal.close();
    openScore(result, file);
    store();
    toast('Conversion ready for review.');
  } catch (error) {
    if (!controller.signal.aborted) {
      modal.close();
      showDialog('Couldn’t convert this score', '<p class="dialog-subtitle">' +
        escape(error instanceof Error ? error.message : 'The PDF could not be processed.') +
        '</p><div class="dialog-actions">' + button('choose', 'Choose another PDF', 'folder-open', 'primary') +
        '</div>', 'triangle-alert');
    }
  } finally {
    controller.abort();
    conversion = undefined;
  }
}

function refreshEditor() {
  byId<HTMLDialogElement>('modal')?.close();
  render();
  store();
}

function setPart(index: number) {
  partIndex = index;
  render();
  document.querySelector<HTMLButtonElement>('[data-part="' + index + '"]')?.focus({ preventScroll: true });
}

function setScorePage(page: number) {
  scorePage = Math.min(score!.pageCount, Math.max(1, page));
  sourcePage = scorePage;
  sourceFocus = undefined;
  render();
  byId('score-page')?.focus({ preventScroll: true });
}

let exporting = false;

async function act(action: string) {
  switch (action) {
    case 'nav-convert': navigate('convert'); break;
    case 'nav-library': navigate('library'); break;
    case 'nav-guide': navigate('guide'); break;
    case 'choose': byId<HTMLInputElement>('pdf-input')?.click(); break;
    case 'demo': openScore(projects.find(item => item.id === 'morning-warm-up') ?? createDemo()); break;
    case 'close':
      conversion?.abort();
      byId<HTMLDialogElement>('modal')?.close();
      break;
    case 'settings': settings(); break;
    case 'score-prev': setScorePage(scorePage - 1); break;
    case 'score-next': setScorePage(scorePage + 1); break;
    case 'toggle-review': reviewOnly = !reviewOnly; render(); break;
    case 'source':
      sourceOpen = !sourceOpen;
      sourcePage = scorePage;
      sourceFocus = undefined;
      render();
      if (sourceOpen && window.matchMedia('(max-width: 820px)').matches) {
        byId('source-canvas')?.scrollIntoView({ block: 'center' });
      }
      break;
    case 'source-prev':
    case 'source-next':
      sourcePage += action === 'source-prev' ? -1 : 1;
      sourceFocus = undefined;
      render();
      document.querySelector('.source-head button:not(:disabled)')?.scrollIntoView({ block: 'nearest' });
      break;
    case 'source-zoom': {
      const host = byId('source-canvas');
      const sheet = host?.querySelector<HTMLElement>('.source-sheet');
      const previous = sourceZoom;
      sourceZoom = sourceZoom === 1 ? 2 : 1;
      if (host && sheet) {
        const scroll = host.scrollTop + host.clientHeight / 2;
        sheet.style.width = sourceZoom * 100 + '%';
        host.scrollTop = scroll * sourceZoom / previous - host.clientHeight / 2;
      }
      const control = document.querySelector<HTMLButtonElement>('.source-zoom');
      if (control) {
        control.textContent = sourceZoom > 1 ? '1×' : '2×';
        control.setAttribute('aria-pressed', String(sourceZoom > 1));
      }
      break;
    }
    case 'add-measure': {
      for (const { measures } of score!.parts) {
        const nextPage = measures.findIndex(measure => measure.page > scorePage);
        measures.splice(nextPage < 0 ? measures.length : nextPage, 0, { events: [], page: scorePage });
      }
      reviewOnly = false;
      refreshEditor();
      const add = document.querySelectorAll<HTMLButtonElement>('.add-note');
      add[add.length - 1]?.focus();
      break;
    }
    case 'add-pitch':
    case 'make-rest': {
      edit!.value = editedValue(document.querySelector<HTMLFormElement>('[data-form="note"]')!);
      if (action === 'add-pitch') edit!.value.pitches.push({ step: Math.min(62, (edit!.value.pitches.at(-1)?.step ?? bottomStep[activePart().clef] - 2) + 2) });
      else edit!.value.pitches = [];
      noteDialog(edit!);
      break;
    }
    case 'delete-note':
      activePart().measures[edit!.measure].events.splice(edit!.event, 1);
      refreshEditor();
      break;
    case 'insert-note':
      noteDialog({ measure: edit!.measure, event: -1, insertAt: edit!.event,
        value: { pitches: [{ step: bottomStep[activePart().clef] }], duration: 'quarter' } });
      break;
    case 'export': {
      if (exporting) return;
      const multiple = score!.parts.length > 1;
      const issue = multiple ? choirLayoutIssue(score!) : undefined;
      const layouts: ScoreExportLayout[] = issue ? ['separate', 'selected'] : ['choir', 'separate', 'selected'];
      const labels = { choir: 'Choir score', separate: 'Separate parts', selected: 'Only ' + activePart().name };
      showDialog('Export score', '<p class="dialog-subtitle">Save a printable PDF or a text copy.</p>' +
        (multiple ? '<div class="export-part">' + formField('Layout', 'export-layout',
          options(layouts, value => labels[value], layouts[0])) + '<p class="field-help export-help">' +
          (issue ? escape(issue) : 'Choir PDF aligns voices and lyrics by beat. Text lists the parts separately.') + '</p></div>' : '') +
        '<div class="export-actions">' + button('download-pdf', 'Save PDF', 'file-text', 'primary') +
        button('download-text', 'Save text file', 'arrow-down-to-line') +
        button('copy', 'Copy notation', 'clipboard') + '</div><p id="export-status" class="dialog-subtitle" role="status"></p>',
        'arrow-down-to-line');
      break;
    }
    case 'copy':
    case 'download-pdf':
    case 'download-text': {
      if (exporting) return;
      exporting = true;
      const layout = document.querySelector<HTMLSelectElement>('[name="export-layout"]')?.value;
      const current = layout === 'selected' ?
        { ...score!, title: score!.title + ' – ' + activePart().name, parts: [activePart()] } : score!;
      const modal = byId<HTMLDialogElement>('modal');
      const status = byId('export-status');
      if (status) status.textContent = action === 'copy' ? 'Copying notation…' :
        action === 'download-pdf' ? 'Preparing PDF…' : 'Preparing text file…';
      const buttons = document.querySelectorAll<HTMLButtonElement>('.export-actions button');
      buttons.forEach(control => { control.disabled = true; });
      try {
        const { copyScore, exportPdf, exportText } = await import('./export');
        if (action === 'copy') {
          await copyScore(current);
          modal?.close();
          toast('Numbered notation copied.');
        } else if (await (action === 'download-pdf' ? exportPdf(current, layout === 'choir' ? 'choir' : 'separate') : exportText(current))) {
          modal?.close();
          toast('Score exported.');
        }
      } catch (error) {
        modal?.close();
        const message = error instanceof Error ? error.message : '';
        toast(message || 'Could not export this score. Please try again.');
      } finally {
        exporting = false;
        if (status) status.textContent = '';
        buttons.forEach(control => { control.disabled = false; });
      }
      break;
    }
    case 'install': await installPrompt?.prompt(); break;
  }
}

app.addEventListener('click', event => {
  const control = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!control) return;
  const data = control.dataset;
  if (data.action) void act(data.action);
  if (data.part !== undefined) setPart(Number(data.part));
  if (data.viewMeasure !== undefined) {
    const measure = activePart().measures[Number(data.viewMeasure)];
    sourcePage = measure.page;
    sourceFocus = measure.sourceY === undefined ? undefined :
      { y: measure.sourceY, x: measure.sourceX, width: measure.sourceWidth };
    sourceOpen = true;
    render();
    byId('source-canvas')?.scrollIntoView({ block: 'nearest' });
  }
  if (data.project) {
    const project = projects.find(item => item.id === data.project);
    if (project) openScore(project);
  }
  if (data.delete) {
    const item = projects.find(entry => entry.id === data.delete)!;
    showDialog('Delete score?', '<p class="dialog-subtitle">Remove ' + escape(item.title) +
      ' and its source PDF from this device.</p><form data-form="delete" class="dialog-actions">' +
      '<input type="hidden" name="id" value="' + escape(item.id) + '">' + button('close', 'Cancel', 'x') +
      '<button type="submit" class="button danger">' + icon('trash-2') + ' Delete score</button></form>', 'trash-2');
  }
  if (data.measure !== undefined) {
    const measure = Number(data.measure);
    const index = Number(data.event);
    const value: NoteEvent = index < 0 ? { pitches: [{ step: bottomStep[activePart().clef] }], duration: 'quarter' } :
      structuredClone(activePart().measures[measure].events[index]);
    noteDialog({ measure, event: index, value });
  }
  if (data.removePitch !== undefined) {
    edit!.value = editedValue(control.form!);
    edit!.value.pitches.splice(Number(data.removePitch), 1);
    noteDialog(edit!);
  }
});

app.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  switch (form.dataset.form) {
    case 'import':
      if (pendingFile) {
        const settings = { key: String(data.get('key')), meter: String(data.get('meter')),
          layout: data.get('layout') as Layout };
        Object.assign(savedDefaults, settings);
        void convert(pendingFile, settings);
        pendingFile = undefined;
      }
      break;
    case 'note': {
      const events = activePart().measures[edit!.measure].events;
      const value = editedValue(form);
      const index = edit!.event < 0 ? edit!.insertAt ?? events.length : edit!.event;
      events.splice(index, edit!.event < 0 ? 0 : 1, value);
      const focus = '[data-measure="' + edit!.measure + '"][data-event="' +
        index + '"]';
      refreshEditor();
      document.querySelector<HTMLButtonElement>(focus)?.focus({ preventScroll: true });
      break;
    }
    case 'settings':
      score!.title = String(data.get('title')).trim() || 'Untitled score';
      score!.key = String(data.get('key'));
      score!.meter = String(data.get('meter'));
      activePart().name = String(data.get('part')).trim() || 'Part ' + (partIndex + 1);
      changeClef(activePart(), data.get('clef') as Clef);
      refreshEditor();
      break;
    case 'delete': {
      const id = String(data.get('id'));
      byId<HTMLDialogElement>('modal')?.close();
      void writes.catch(() => {}).then(() => deleteProject(id)).then(refreshLibrary)
        .then(() => toast('Score deleted.')).catch(() => toast('Could not delete this score.'));
      break;
    }
  }
});

app.addEventListener('change', event => {
  const input = event.target as HTMLInputElement;
  if (input.id === 'score-page') {
    setScorePage(Number(input.value));
    return;
  }
  if (input.id !== 'pdf-input' || !input.files?.[0]) return;
  const file = input.files[0];
  input.value = '';
  importFile(file);
});

window.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  const zone = byId('dropzone');
  const inside = (event.target as HTMLElement).closest('#dropzone');
  zone?.classList.toggle('dragging', Boolean(inside));
  event.dataTransfer.dropEffect = inside ? 'copy' : 'none';
});
window.addEventListener('dragleave', event => {
  if (!event.relatedTarget) byId('dropzone')?.classList.remove('dragging');
});
window.addEventListener('drop', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  byId('dropzone')?.classList.remove('dragging');
  if ((event.target as HTMLElement).closest('#dropzone') && event.dataTransfer.files[0]) {
    importFile(event.dataTransfer.files[0]);
  }
});
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event as typeof installPrompt;
  if (view === 'guide' && !byId<HTMLDialogElement>('modal')?.open) render();
});
window.addEventListener('appinstalled', () => {
  installPrompt = undefined;
  if (view === 'guide') render();
});
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
}

render();
void refreshLibrary().catch(() => toast('Local storage is unavailable. Export scores to keep your work.'));
