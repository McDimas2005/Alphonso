import assert from 'node:assert/strict';
import test from 'node:test';
import { saveOnAndroid } from '../src/android-export.ts';
import type { AndroidExports } from '../src/android-export.ts';

class TestFileReader {
  result = '';
  error: unknown;
  onload?: () => void;
  onerror?: () => void;

  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then(bytes => {
      this.result = 'data:;base64,' + Buffer.from(bytes).toString('base64');
      this.onload?.();
    }, error => {
      this.error = error;
      this.onerror?.();
    });
  }
}

Object.defineProperty(globalThis, 'FileReader', { value: TestFileReader, configurable: true });

function mockBridge(saveResult: boolean, failChunk = false) {
  const chunks: Buffer[] = [];
  const events: string[] = [];
  let length = 0;
  const bridge: AndroidExports = {
    async beginExport() {
      events.push('begin');
      return { id: 'stage-id' };
    },
    async appendExport(options) {
      if (failChunk && length > 0) throw new Error('Staging unavailable');
      assert.equal(options.id, 'stage-id');
      assert.equal(options.offset, length);
      const bytes = Buffer.from(options.data, 'base64');
      assert.ok(bytes.length <= 64 * 1024);
      chunks.push(bytes);
      length += bytes.length;
      events.push('append');
    },
    async save(options) {
      assert.deepEqual(Object.keys(options).sort(), ['id', 'length', 'mime', 'name']);
      assert.ok(JSON.stringify(options).length < 256);
      assert.equal(options.length, length);
      assert.equal(options.mime, 'application/pdf');
      events.push('save');
      return { saved: saveResult };
    },
    async discardExport({ id }) {
      assert.equal(id, 'stage-id');
      events.push('discard');
    }
  };
  return { bridge, events, chunks };
}

test('multi-megabyte Android export sends bounded chunks and opens the picker with metadata only', async () => {
  const bytes = Buffer.alloc(3_310_777);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const file = new Blob([bytes], { type: 'application/pdf' });
  const mock = mockBridge(true);
  assert.equal(await saveOnAndroid(mock.bridge, file, 'Score.pdf'), true);
  assert.deepEqual(Buffer.concat(mock.chunks), bytes);
  assert.ok(mock.chunks.length > 40);
  assert.deepEqual(mock.events.slice(-2), ['save', 'discard']);
});

test('cancel and chunk failures clean up staged files', async () => {
  const file = new Blob([Buffer.alloc(100_000)], { type: 'application/pdf' });
  const cancelled = mockBridge(false);
  assert.equal(await saveOnAndroid(cancelled.bridge, file, 'Score.pdf'), false);
  assert.deepEqual(cancelled.events.slice(-2), ['save', 'discard']);

  const failed = mockBridge(false, true);
  await assert.rejects(saveOnAndroid(failed.bridge, file, 'Score.pdf'), /Staging unavailable/);
  assert.deepEqual(failed.events, ['begin', 'append', 'discard']);
});
