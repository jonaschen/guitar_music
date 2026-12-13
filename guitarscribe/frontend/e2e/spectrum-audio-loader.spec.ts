import {test, expect} from '@playwright/test';
import {
  buildWavClip,
  loadSpectrumAudio,
  parseLinearWavHeader,
  SpectrumAudioCache,
} from '../src/spectrumAudioLoader';

function makePcm16Wav(seconds: number, sampleRate = 8000, channels = 2, withJunkChunk = false): Uint8Array {
  const totalFrames = Math.round(seconds * sampleRate);
  const blockAlign = channels * 2;
  const dataBytes = totalFrames * blockAlign;
  const junkPayload = withJunkChunk ? 20 : 0;
  const junkChunkSize = withJunkChunk ? 8 + junkPayload : 0;
  const buffer = Buffer.alloc(44 + junkChunkSize + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + junkChunkSize + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * blockAlign, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(16, 34);
  let cursor = 36;
  if (withJunkChunk) {
    buffer.write('JUNK', cursor);
    buffer.writeUInt32LE(junkPayload, cursor + 4);
    cursor += 8 + junkPayload;
  }
  buffer.write('data', cursor);
  buffer.writeUInt32LE(dataBytes, cursor + 4);
  const pcmOffset = cursor + 8;
  for (let frame = 0; frame < totalFrames; frame++) {
    const sample = (frame % 127) - 63;
    for (let ch = 0; ch < channels; ch++) {
      buffer.writeInt16LE(sample * (ch + 1), pcmOffset + frame * blockAlign + ch * 2);
    }
  }
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function fakeDecodeWav(bytes: ArrayBuffer) {
  const view = new Uint8Array(bytes);
  const header = parseLinearWavHeader(view, view.byteLength);
  if (!header) throw new Error('Fake decoder requires valid linear WAV');
  const frames = header.totalFrames;
  const channels = Array.from({length: header.channels}, () => new Float32Array(frames));
  const dv = new DataView(bytes, header.dataOffset, header.dataByteLength);
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < header.channels; ch++) {
      channels[ch][i] = dv.getInt16(i * header.blockAlign + ch * 2, true) / 32768;
    }
  }
  return Promise.resolve({
    sampleRate: header.sampleRate,
    duration: frames / header.sampleRate,
    numberOfChannels: header.channels,
    length: frames,
    getChannelData: (i: number) => channels[i],
  });
}

test('parses linear WAV headers with metadata chunks and builds valid playable WAV clips', async () => {
  const fullWav = makePcm16Wav(10, 8000, 2, true);
  const header = parseLinearWavHeader(fullWav.subarray(0, 4096), fullWav.byteLength);
  expect(header).not.toBeNull();
  expect(header!.channels).toBe(2);
  expect(header!.sampleRate).toBe(8000);
  expect(header!.blockAlign).toBe(4);
  expect(header!.duration).toBeCloseTo(10, 5);

  // Extract 2s..5s (3 seconds = 24000 frames = 96000 bytes)
  const startByte = header!.dataOffset + 2 * 8000 * header!.blockAlign;
  const endByte = header!.dataOffset + 5 * 8000 * header!.blockAlign;
  const clipBuffer = buildWavClip(header!, fullWav.subarray(startByte, endByte));
  const clipHeader = parseLinearWavHeader(new Uint8Array(clipBuffer), clipBuffer.byteLength);
  expect(clipHeader).not.toBeNull();
  expect(clipHeader!.duration).toBeCloseTo(3, 5);

  // Rejects non-WAV bytes cleanly so callers fall back to full-file decode
  expect(parseLinearWavHeader(new TextEncoder().encode('ID3-fake-mp3-file-header'), 50000)).toBeNull();
});

test('focused section loads only WAV header + section Range bytes instead of full 50+ MB recording', async () => {
  const fullWav = makePcm16Wav(60, 8000, 2, true); // 60s stereo = 1,920,072 bytes
  const rangeCalls: Array<string | null> = [];
  let transferredBytes = 0;

  const fetchFn = async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const range = headers.get('Range');
    rangeCalls.push(range);
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)!;
      const start = Number(m[1]);
      const end = Math.min(fullWav.byteLength - 1, Number(m[2]));
      const slice = fullWav.slice(start, end + 1);
      transferredBytes += slice.byteLength;
      return new Response(slice, {
        status: 206,
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Range': `bytes ${start}-${end}/${fullWav.byteLength}`,
          ETag: '"wav-v1"',
        },
      });
    }
    transferredBytes += fullWav.byteLength;
    return new Response(fullWav.slice(), {status: 200, headers: {'Content-Type': 'audio/wav'}});
  };

  const cache = new SpectrumAudioCache();
  const result = await loadSpectrumAudio({
    url: 'https://studio.test/backend/api/v1/jobs/j1/song-structure/audio?fingerprint=' + 'a'.repeat(64) + '&audio_sha256=' + 'b'.repeat(64),
    sourceDuration: 60,
    minTime: 10,
    maxTime: 16,
    focused: true,
    forceRefresh: false,
    fetchFn,
    decodeFn: fakeDecodeWav,
    cache,
  });

  expect(rangeCalls).toHaveLength(2);
  expect(rangeCalls[0]).toBe('bytes=0-4095');
  expect(transferredBytes).toBeLessThan(fullWav.byteLength * 0.15); // ~10% + 4 KiB header
  expect(result.offset).toBeCloseTo(10, 5);
  expect(result.channels[0].length / result.rate).toBeCloseTo(6, 5);
});

test('cache returns detachable copies safe for Web Worker transfer and avoids repeat downloads until forceRefresh', async () => {
  const fullWav = makePcm16Wav(20, 8000, 1);
  let networkCalls = 0;
  const fetchFn = async (_url: string, init?: RequestInit) => {
    networkCalls++;
    const range = new Headers(init?.headers).get('Range');
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)!;
      const start = Number(m[1]);
      const end = Math.min(fullWav.byteLength - 1, Number(m[2]));
      return new Response(fullWav.slice(start, end + 1), {
        status: 206,
        headers: {'Content-Range': `bytes ${start}-${end}/${fullWav.byteLength}`, ETag: '"v1"'},
      });
    }
    return new Response(fullWav.slice(), {status: 200});
  };

  const cache = new SpectrumAudioCache();
  const url = 'https://studio.test/audio?fingerprint=' + 'c'.repeat(64) + '&audio_sha256=' + 'd'.repeat(64);
  const first = await loadSpectrumAudio({
    url,
    sourceDuration: 20,
    minTime: 4,
    maxTime: 8,
    focused: true,
    forceRefresh: false,
    fetchFn,
    decodeFn: fakeDecodeWav,
    cache,
  });
  expect(networkCalls).toBe(2);

  // Simulate RootSpectrogram transferring ArrayBuffer ownership to a Web Worker (detaching first.channels[0].buffer!)
  structuredClone(first.channels[0], {transfer: [first.channels[0].buffer]});
  expect(first.channels[0].byteLength).toBe(0);

  // Second read of same locked section uses cache with 0 network calls AND intact non-detached Float32Array!
  const second = await loadSpectrumAudio({
    url,
    sourceDuration: 20,
    minTime: 4,
    maxTime: 8,
    focused: true,
    forceRefresh: false,
    fetchFn,
    decodeFn: fakeDecodeWav,
    cache,
  });
  expect(networkCalls).toBe(2);
  expect(second.channels[0].length).toBe(4 * 8000);

  // Explicit forceRefresh ("重新產生低頻圖") bypasses cache and re-verifies upstream
  await loadSpectrumAudio({
    url,
    sourceDuration: 20,
    minTime: 4,
    maxTime: 8,
    focused: true,
    forceRefresh: true,
    fetchFn,
    decodeFn: fakeDecodeWav,
    cache,
  });
  expect(networkCalls).toBe(4);
});

test('duration mismatch in WAV header is rejected before downloading body, and non-WAV falls back cleanly', async () => {
  const wrongDurationWav = makePcm16Wav(25, 8000, 1);
  let sliceFetched = false;
  await expect(
    loadSpectrumAudio({
      url: 'https://studio.test/audio.wav',
      sourceDuration: 12,
      minTime: 2,
      maxTime: 6,
      focused: true,
      forceRefresh: false,
      fetchFn: async (_u, init) => {
        const range = new Headers(init?.headers).get('Range')!;
        if (!range.startsWith('bytes=0-')) sliceFetched = true;
        const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(range)!;
        const end = Math.min(wrongDurationWav.byteLength - 1, Number(b));
        return new Response(wrongDurationWav.slice(Number(a), end + 1), {
          status: 206,
          headers: {'Content-Range': `bytes ${a}-${end}/${wrongDurationWav.byteLength}`},
        });
      },
      decodeFn: fakeDecodeWav,
      cache: new SpectrumAudioCache(),
    }),
  ).rejects.toThrow('音訊長度與工作稿不符');
  expect(sliceFetched).toBe(false);
});

test('resampler guard margin preserves exact sample count even when WebKit drops a trailing resampled frame', async () => {
  const fullWav = makePcm16Wav(12, 8000, 1);
  const webkitLikeDecode = async (bytes: ArrayBuffer) => {
    const view = new Uint8Array(bytes);
    const header = parseLinearWavHeader(view, view.byteLength)!;
    // Simulate WebKit 8000 -> 11025 Hz OfflineAudioContext dropping 1 trailing frame on filter tail
    const outRate = 11025;
    const frames = Math.max(1, Math.floor((header.totalFrames * outRate) / header.sampleRate) - 1);
    const ch = new Float32Array(frames);
    return {
      sampleRate: outRate,
      duration: frames / outRate,
      numberOfChannels: 1,
      length: frames,
      getChannelData: () => ch,
    };
  };
  const slice = await loadSpectrumAudio({
    url: 'https://studio.test/webkit-guard.wav',
    sourceDuration: 12,
    minTime: 4,
    maxTime: 10,
    focused: true,
    forceRefresh: false,
    fetchFn: async (_u, init) => {
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range')!)!;
      const end = Math.min(fullWav.byteLength - 1, Number(b));
      return new Response(fullWav.slice(Number(a), end + 1), {
        status: 206,
        headers: {'Content-Range': `bytes ${a}-${end}/${fullWav.byteLength}`},
      });
    },
    decodeFn: webkitLikeDecode,
    cache: new SpectrumAudioCache(),
  });
  expect(slice.rate).toBe(11025);
  expect(slice.channels[0].length / slice.rate).toBe(6);
  expect(slice.offset).toBe(4);
});

test('whole-song spectrum stream falls back to the original audio only when the derived stream is unavailable', async () => {
  const mono = makePcm16Wav(4, 11025, 1);
  const original = makePcm16Wav(4, 8000, 2);
  const requests: string[] = [];
  const respond = (primaryStatus: number) => async (url: string) => {
    requests.push(url);
    if (url === '/spectrum') {
      return primaryStatus === 200
        ? new Response(mono.slice(), {status: 200, headers: {'Content-Type': 'audio/wav'}})
        : new Response('{}', {status: primaryStatus});
    }
    return new Response(original.slice(), {status: 200, headers: {'Content-Type': 'audio/wav'}});
  };
  const base = {sourceDuration: 4, minTime: 0, maxTime: 4, focused: false, forceRefresh: false, decodeFn: fakeDecodeWav};

  const derived = await loadSpectrumAudio({...base, url: '/spectrum', fallbackUrl: '/original', fetchFn: respond(200), cache: new SpectrumAudioCache()});
  expect(derived.rate).toBe(11025);
  expect(derived.channels).toHaveLength(1);
  expect(requests).toEqual(['/spectrum']);

  requests.length = 0;
  const fallback = await loadSpectrumAudio({...base, url: '/spectrum', fallbackUrl: '/original', fetchFn: respond(404), cache: new SpectrumAudioCache()});
  expect(fallback.rate).toBe(8000);
  expect(fallback.channels).toHaveLength(2);
  expect(requests).toEqual(['/spectrum', '/original']);

  requests.length = 0;
  await expect(loadSpectrumAudio({...base, url: '/spectrum', fallbackUrl: '/original', fetchFn: respond(409), cache: new SpectrumAudioCache()}))
    .rejects.toThrow('來源已變動');
  expect(requests).toEqual(['/spectrum']);

  requests.length = 0;
  const abort = new AbortController();
  const aborting = async (url: string) => {
    requests.push(url);
    abort.abort();
    throw new DOMException('Aborted', 'AbortError');
  };
  await expect(loadSpectrumAudio({...base, url: '/spectrum', fallbackUrl: '/original', fetchFn: aborting, signal: abort.signal, cache: new SpectrumAudioCache()}))
    .rejects.toThrow();
  expect(requests).toEqual(['/spectrum']);
});
