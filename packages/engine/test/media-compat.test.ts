import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { YtDlpAdapter, ensurePlayableAudio } from '../src/ytdlp-adapter.ts';

const ffmpeg = YtDlpAdapter.getFfmpegPath();

describe('Media compatibility', { skip: !ffmpeg && 'ffmpeg.exe not available' }, () => {
  test('MP4 with Opus audio is converted to AAC so Windows players have sound', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-media-'));
    const file = path.join(dir, 'clip.mp4');
    try {
      const make = spawnSync(ffmpeg!, [
        '-hide_banner', '-y',
        '-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x120:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-c:v', 'mpeg4', '-c:a', 'libopus', '-shortest', file,
      ], { encoding: 'utf-8' });
      assert.strictEqual(make.status, 0, make.stderr);
      assert.match(spawnSync(ffmpeg!, ['-hide_banner', '-i', file], { encoding: 'utf-8' }).stderr, /Audio: opus/);

      await ensurePlayableAudio(file, ffmpeg);

      const info = spawnSync(ffmpeg!, ['-hide_banner', '-i', file], { encoding: 'utf-8' }).stderr;
      assert.match(info, /Audio: aac/);
      assert.match(info, /Video: mpeg4/, 'video must be kept untouched');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('files that already have AAC audio are left untouched', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-media-'));
    const file = path.join(dir, 'ok.mp4');
    try {
      spawnSync(ffmpeg!, [
        '-hide_banner', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', file,
      ]);
      const before = fs.statSync(file).mtimeMs;
      await ensurePlayableAudio(file, ffmpeg);
      assert.strictEqual(fs.statSync(file).mtimeMs, before);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
