import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { DrmDetector } from '../src/drm-detector.ts';
import { HlsParser } from '../src/hls-parser.ts';
import { DashParser } from '../src/dash-parser.ts';
import { StreamDownloader } from '../src/stream-downloader.ts';
import { DownloadTask } from '../src/download-task.ts';
import { YtDlpAdapter } from '../src/ytdlp-adapter.ts';

describe('TurboGet Phase 6: Video & Streaming Capture Tests', () => {
  test('DrmDetector strictly detects and flags Apple FairPlay and Google Widevine DRM', () => {
    // 1. FairPlay HLS
    const fairplayHls = `
#EXTM3U
#EXT-X-VERSION:5
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key.example.com/fairplay",KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"
#EXTINF:6.0,
segment-0.ts
    `.trim();

    const fpResult = DrmDetector.checkHls(fairplayHls);
    assert.strictEqual(fpResult.isDrm, true);
    assert.strictEqual(fpResult.system, 'FairPlay');
    assert.ok(fpResult.reason?.includes('TurboGet no elude sistemas DRM'));

    // 2. Widevine HLS
    const widevineHls = `
#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="data:text/plain;base64,...",KEYFORMAT="com.widevine"
#EXTINF:4.0,
seg-1.ts
    `.trim();

    const wvResult = DrmDetector.checkHls(widevineHls);
    assert.strictEqual(wvResult.isDrm, true);
    assert.strictEqual(wvResult.system, 'Widevine');

    // 3. Clear unencrypted HLS
    const cleanHls = `
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXTINF:10.0,
video-001.ts
#EXTINF:10.0,
video-002.ts
#EXT-X-ENDLIST
    `.trim();

    const cleanResult = DrmDetector.checkHls(cleanHls);
    assert.strictEqual(cleanResult.isDrm, false);

    // 4. Widevine in DASH
    const widevineDash = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
      <Representation id="1" bandwidth="2500000" width="1920" height="1080"/>
    </AdaptationSet>
  </Period>
</MPD>
    `.trim();

    const dashWvResult = DrmDetector.checkDash(widevineDash);
    assert.strictEqual(dashWvResult.isDrm, true);
    assert.strictEqual(dashWvResult.system, 'Widevine');

    // 5. PlayReady in DASH
    const playreadyDash = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/>
      <Representation id="1" bandwidth="1500000"/>
    </AdaptationSet>
  </Period>
</MPD>
    `.trim();

    const dashPrResult = DrmDetector.checkDash(playreadyDash);
    assert.strictEqual(dashPrResult.isDrm, true);
    assert.strictEqual(dashPrResult.system, 'PlayReady');
  });

  test('HlsParser extracts multi-quality master variants and media segments', () => {
    const masterPlaylist = `
#EXTM3U
#EXT-X-VERSION:6
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720p/index.m3u8
    `.trim();

    const baseUrl = 'https://stream.example.com/live/master.m3u8';
    const parsedMaster = HlsParser.parse(masterPlaylist, baseUrl);

    assert.strictEqual(parsedMaster.isMaster, true);
    assert.strictEqual(parsedMaster.qualities?.length, 3);
    // Verified sorted highest quality first
    assert.strictEqual(parsedMaster.qualities?.[0].resolution, '1920x1080');
    assert.strictEqual(parsedMaster.qualities?.[0].bandwidth, 5000000);
    assert.strictEqual(parsedMaster.qualities?.[0].url, 'https://stream.example.com/live/1080p/index.m3u8');
    assert.strictEqual(parsedMaster.qualities?.[1].resolution, '1280x720');
    assert.strictEqual(parsedMaster.qualities?.[2].resolution, '640x360');

    // Parse media segment playlist
    const mediaPlaylist = `
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:5.5,
segment_0.ts
#EXTINF:6.0,
segment_1.ts
#EXTINF:4.5,
https://cdn.example.com/segments/segment_2.ts
#EXT-X-ENDLIST
    `.trim();

    const parsedMedia = HlsParser.parse(mediaPlaylist, 'https://stream.example.com/live/720p/index.m3u8');
    assert.strictEqual(parsedMedia.isMaster, false);
    assert.strictEqual(parsedMedia.segments?.length, 3);
    assert.strictEqual(parsedMedia.totalDurationSeconds, 16);
    assert.strictEqual(parsedMedia.segments?.[0].url, 'https://stream.example.com/live/720p/segment_0.ts');
    assert.strictEqual(parsedMedia.segments?.[1].url, 'https://stream.example.com/live/720p/segment_1.ts');
    assert.strictEqual(parsedMedia.segments?.[2].url, 'https://cdn.example.com/segments/segment_2.ts');
  });

  test('DashParser extracts video and audio representations from MPD', () => {
    const mpdXml = `
<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static">
  <Period duration="PT60S">
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate media="video_$RepresentationID$_$Number$.m4s" initialization="video_$RepresentationID$_init.mp4" startNumber="1"/>
      <Representation id="1080p" bandwidth="4500000" width="1920" height="1080" codecs="avc1.640028"/>
      <Representation id="720p" bandwidth="2200000" width="1280" height="720" codecs="avc1.4d401f"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4">
      <SegmentTemplate media="audio_$RepresentationID$_$Number$.m4s" initialization="audio_$RepresentationID$_init.mp4" startNumber="1"/>
      <Representation id="audio-eng" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
</MPD>
    `.trim();

    const parsed = DashParser.parse(mpdXml, 'https://dash.example.com/manifest.mpd');
    assert.strictEqual(parsed.isDash, true);
    assert.strictEqual(parsed.videoRepresentations.length, 2);
    assert.strictEqual(parsed.videoRepresentations[0].id, '1080p');
    assert.strictEqual(parsed.videoRepresentations[0].bandwidth, 4500000);
    assert.strictEqual(parsed.videoRepresentations[0].width, 1920);
    assert.strictEqual(parsed.videoRepresentations[1].id, '720p');
    assert.strictEqual(parsed.audioRepresentations.length, 1);
    assert.strictEqual(parsed.audioRepresentations[0].id, 'audio-eng');
  });

  test('StreamDownloader fetches multiple segments concurrently and concatenates stream', async () => {
    // Setup local HTTP server providing 4 test video segments
    const segmentData = Buffer.from('G@TurboGetTestVideoTSStreamChunkPayload12345');
    let requestedCount = 0;

    const server = http.createServer((req, res) => {
      requestedCount++;
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': segmentData.length.toString() });
      res.end(segmentData);
    });

    const port = await new Promise<number>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve((server.address() as any).port);
      });
    });

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-stream-test-'));
    const outputFile = path.join(tempDir, 'output.ts');

    const testSegments = [
      { index: 0, durationSeconds: 2, url: `http://127.0.0.1:${port}/seg0.ts` },
      { index: 1, durationSeconds: 2, url: `http://127.0.0.1:${port}/seg1.ts` },
      { index: 2, durationSeconds: 2, url: `http://127.0.0.1:${port}/seg2.ts` },
      { index: 3, durationSeconds: 2, url: `http://127.0.0.1:${port}/seg3.ts` },
    ];

    const downloader = new StreamDownloader({
      id: 'stream-task-1',
      segments: testSegments,
      outputFilePath: outputFile,
      tempDirectory: tempDir,
      concurrency: 4,
    });

    let progressCalls = 0;
    downloader.on('progress', () => {
      progressCalls++;
    });

    const finalPath = await downloader.start();
    assert.strictEqual(requestedCount, 4);
    assert.strictEqual(progressCalls, 4);
    assert.ok(fs.existsSync(finalPath));

    const finalBytes = fs.readFileSync(finalPath);
    assert.strictEqual(finalBytes.length, segmentData.length * 4);

    // Clean up
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('DownloadTask.isMediaPlatformUrl accurately detects YouTube, TikTok, Vimeo, and Twitter URLs', () => {
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://youtu.be/dQw4w9WgXcQ'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://vimeo.com/12345678'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://www.tiktok.com/@user/video/12345'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://x.com/user/status/12345'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://twitch.tv/streamer'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://www.instagram.com/reel/DgbJ-QBBoYI/'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://www.reddit.com/r/videos/comments/abc123/title/'), true);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://www.threads.com/@user/post/abc123'), true);

    // Negative tests for direct files
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://example.com/files/archive.zip'), false);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl('https://cdn.example.org/ubuntu-22.04.iso'), false);
    assert.strictEqual(DownloadTask.isMediaPlatformUrl(''), false);
  });

  test('YtDlpAdapter detects bundled executable and correctly reports availability', async () => {
    const isAvail = await YtDlpAdapter.isAvailable();
    assert.strictEqual(isAvail, true, 'Bundled yt-dlp (tools/yt-dlp.exe, or tools/linux/yt-dlp on Linux) must be detected');
    const exePath = YtDlpAdapter.getExecutablePath();
    assert.ok(exePath.includes('yt-dlp'), 'Executable path must contain yt-dlp');
  });
});

