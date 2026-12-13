import {SPECTRUM_RATE} from './rootSpectrum';

export const MAX_SPECTRUM_AUDIO_BYTES = 160_000_000;
const HEADER_PROBE_BYTES = 4096;
const DEFAULT_CACHE_MAX_BYTES = 40 * 1024 * 1024;

export type LinearWavHeader = {
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  dataOffset: number;
  dataByteLength: number;
  totalFrames: number;
  duration: number;
  fmtPayload: Uint8Array;
};

export type DecodedAudioLike = {
  sampleRate: number;
  duration: number;
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
};

export type SpectrumAudioSlice = {
  channels: Float32Array[];
  rate: number;
  offset: number;
};

type CachedEntry = {
  url: string;
  key: string;
  channels: Float32Array[];
  rate: number;
  offset: number;
  bytes: number;
};

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[start + i]);
  return out;
}

export function parseLinearWavHeader(headerBytes: Uint8Array, totalFileBytes: number): LinearWavHeader | null {
  if (headerBytes.byteLength < 44 || totalFileBytes < 44) return null;
  if (ascii(headerBytes, 0, 4) !== 'RIFF' || ascii(headerBytes, 8, 4) !== 'WAVE') return null;

  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  let cursor = 12;
  let fmtPayload: Uint8Array | null = null;
  let channels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let linearFormat = false;
  let dataOffset = -1;
  let dataByteLength = -1;

  while (cursor + 8 <= headerBytes.byteLength) {
    const id = ascii(headerBytes, cursor, 4);
    const size = view.getUint32(cursor + 4, true);
    const payloadOffset = cursor + 8;

    if (id === 'fmt ') {
      if (size < 16 || payloadOffset + size > headerBytes.byteLength) return null;
      const formatTag = view.getUint16(payloadOffset, true);
      channels = view.getUint16(payloadOffset + 2, true);
      sampleRate = view.getUint32(payloadOffset + 4, true);
      blockAlign = view.getUint16(payloadOffset + 12, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
      if (formatTag === 1 || formatTag === 3) {
        linearFormat = true;
      } else if (formatTag === 0xfffe && size >= 40) {
        const subFormatTag = view.getUint16(payloadOffset + 24, true);
        linearFormat = subFormatTag === 1 || subFormatTag === 3;
      }
      fmtPayload = headerBytes.slice(payloadOffset, payloadOffset + size);
    } else if (id === 'data') {
      dataOffset = payloadOffset;
      dataByteLength = Math.min(size, Math.max(0, totalFileBytes - payloadOffset));
      break;
    }

    const padded = size + (size % 2);
    if (padded < 0 || payloadOffset + padded > totalFileBytes) return null;
    cursor = payloadOffset + padded;
  }

  if (
    !linearFormat ||
    !fmtPayload ||
    dataOffset < 44 ||
    dataByteLength <= 0 ||
    channels < 1 ||
    channels > 2 ||
    sampleRate < 8000 ||
    sampleRate > 192000 ||
    ![8, 16, 24, 32, 64].includes(bitsPerSample) ||
    blockAlign !== channels * (bitsPerSample / 8)
  ) {
    return null;
  }

  const totalFrames = Math.floor(dataByteLength / blockAlign);
  if (totalFrames <= 0) return null;

  return {
    channels,
    sampleRate,
    bitsPerSample,
    blockAlign,
    dataOffset,
    dataByteLength: totalFrames * blockAlign,
    totalFrames,
    duration: totalFrames / sampleRate,
    fmtPayload,
  };
}

export function buildWavClip(header: LinearWavHeader, pcmSlice: Uint8Array): ArrayBuffer {
  const fmtSize = header.fmtPayload.byteLength;
  const fmtPad = fmtSize % 2;
  const riffPayloadSize = 4 + (8 + fmtSize + fmtPad) + (8 + pcmSlice.byteLength);
  const out = new ArrayBuffer(8 + riffPayloadSize);
  const bytes = new Uint8Array(out);
  const view = new DataView(out);

  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < 4; i++) bytes[offset + i] = tag.charCodeAt(i);
  };

  writeTag(0, 'RIFF');
  view.setUint32(4, riffPayloadSize, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, fmtSize, true);
  bytes.set(header.fmtPayload, 20);
  const dataHeaderOffset = 20 + fmtSize + fmtPad;
  writeTag(dataHeaderOffset, 'data');
  view.setUint32(dataHeaderOffset + 4, pcmSlice.byteLength, true);
  bytes.set(pcmSlice, dataHeaderOffset + 8);
  return out;
}

export class SpectrumAudioCache {
  private readonly entries = new Map<string, CachedEntry>();
  private totalBytes = 0;

  constructor(private readonly maxBytes = DEFAULT_CACHE_MAX_BYTES) {}

  private static cloneChannels(channels: Float32Array[]): Float32Array[] {
    return channels.map(ch => ch.slice());
  }

  getSlice(url: string, sourceDuration: number, minTime: number, maxTime: number, focused: boolean): SpectrumAudioSlice | null {
    const fullKey = `${url}|${sourceDuration.toFixed(6)}|full`;
    const full = this.entries.get(fullKey);
    if (full) {
      this.touch(fullKey, full);
      const first = Math.max(0, Math.floor(minTime * full.rate));
      const last = Math.min(full.channels[0].length, Math.ceil(maxTime * full.rate));
      if (last > first) {
        return {
          channels: full.channels.map(ch => ch.slice(first, last)),
          rate: full.rate,
          offset: first / full.rate,
        };
      }
    }
    if (!focused) return null;
    const rangeKey = `${url}|${sourceDuration.toFixed(6)}|${minTime.toFixed(4)}:${maxTime.toFixed(4)}`;
    const hit = this.entries.get(rangeKey);
    if (!hit) return null;
    this.touch(rangeKey, hit);
    return {
      channels: SpectrumAudioCache.cloneChannels(hit.channels),
      rate: hit.rate,
      offset: hit.offset,
    };
  }

  putFull(url: string, sourceDuration: number, channels: Float32Array[], rate: number): void {
    const key = `${url}|${sourceDuration.toFixed(6)}|full`;
    this.store({url, key, channels: SpectrumAudioCache.cloneChannels(channels), rate, offset: 0, bytes: this.measure(channels)});
  }

  putRange(url: string, sourceDuration: number, minTime: number, maxTime: number, slice: SpectrumAudioSlice): void {
    const key = `${url}|${sourceDuration.toFixed(6)}|${minTime.toFixed(4)}:${maxTime.toFixed(4)}`;
    this.store({
      url,
      key,
      channels: SpectrumAudioCache.cloneChannels(slice.channels),
      rate: slice.rate,
      offset: slice.offset,
      bytes: this.measure(slice.channels),
    });
  }

  evictUrl(url: string): void {
    for (const [key, entry] of this.entries) {
      if (entry.url === url) {
        this.totalBytes -= entry.bytes;
        this.entries.delete(key);
      }
    }
  }

  private measure(channels: Float32Array[]): number {
    return channels.reduce((sum, ch) => sum + ch.byteLength, 0);
  }

  private touch(key: string, entry: CachedEntry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private store(entry: CachedEntry): void {
    if (entry.bytes <= 0 || entry.bytes > this.maxBytes) return;
    const existing = this.entries.get(entry.key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.entries.delete(entry.key);
    }
    while (this.totalBytes + entry.bytes > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value as string;
      const oldest = this.entries.get(oldestKey)!;
      this.totalBytes -= oldest.bytes;
      this.entries.delete(oldestKey);
    }
    this.entries.set(entry.key, entry);
    this.totalBytes += entry.bytes;
  }
}

export const sharedSpectrumAudioCache = new SpectrumAudioCache();

export type LoadSpectrumAudioOptions = {
  url: string;
  /** Original recording to use only if the derived display stream at `url` is unavailable. */
  fallbackUrl?: string;
  sourceDuration: number;
  minTime: number;
  maxTime: number;
  focused: boolean;
  forceRefresh: boolean;
  signal?: AbortSignal;
  onPreparingDecode?: () => void;
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  decodeFn?: (bytes: ArrayBuffer) => Promise<DecodedAudioLike>;
  cache?: SpectrumAudioCache;
};

function defaultDecode(bytes: ArrayBuffer): Promise<DecodedAudioLike> {
  const decoder = new OfflineAudioContext(2, 1, SPECTRUM_RATE);
  return decoder.decodeAudioData(bytes);
}

function parseTotalFromContentRange(value: string | null): number | null {
  if (!value) return null;
  const match = /bytes\s+\d+-\d+\/(\d+)/i.exec(value);
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/** The source changed; another URL for the same song must not be tried instead. */
export class SpectrumSourceConflict extends Error {}

function assertHttpOk(response: Response): void {
  if (response.status === 409) throw new SpectrumSourceConflict('來源已變動，請重新開啟這首歌。');
  if (!response.ok) throw new Error('原曲音訊目前無法取得；仍可查看下方根音工作稿。');
}

function assertDurationMatches(actualDuration: number, expectedDuration: number): void {
  if (Math.abs(actualDuration - expectedDuration) > 0.15) {
    throw new Error('音訊長度與工作稿不符，請重新載入歌曲。');
  }
}

function extractChannels(buffer: DecodedAudioLike, firstSample?: number, lastSample?: number): Float32Array[] {
  const count = Math.min(2, buffer.numberOfChannels);
  return Array.from({length: count}, (_, i) => {
    const channel = buffer.getChannelData(i);
    return firstSample === undefined ? channel.slice() : channel.slice(firstSample, lastSample);
  });
}

export async function loadSpectrumAudio(options: LoadSpectrumAudioOptions): Promise<SpectrumAudioSlice> {
  const {fallbackUrl, ...primary} = options;
  if (!fallbackUrl) return loadFromUrl(primary);
  try {
    return await loadFromUrl(primary);
  } catch (error) {
    if (error instanceof SpectrumSourceConflict || options.signal?.aborted) throw error;
    return loadFromUrl({...primary, url: fallbackUrl});
  }
}

async function loadFromUrl(options: Omit<LoadSpectrumAudioOptions, 'fallbackUrl'>): Promise<SpectrumAudioSlice> {
  const {
    url,
    sourceDuration,
    minTime,
    maxTime,
    focused,
    forceRefresh,
    signal,
    onPreparingDecode,
    fetchFn = (u, init) => fetch(u, init),
    decodeFn = defaultDecode,
    cache = sharedSpectrumAudioCache,
  } = options;

  if (forceRefresh) {
    cache.evictUrl(url);
  } else {
    const cached = cache.getSlice(url, sourceDuration, minTime, maxTime, focused);
    if (cached) {
      onPreparingDecode?.();
      return cached;
    }
  }

  const useRangeSlice = focused && maxTime - minTime < sourceDuration - 0.05;

  if (useRangeSlice) {
    const probeResponse = await fetchFn(url, {
      headers: {Range: `bytes=0-${HEADER_PROBE_BYTES - 1}`},
      signal,
    });
    assertHttpOk(probeResponse);

    if (probeResponse.status === 200) {
      if (Number(probeResponse.headers.get('Content-Length')) > MAX_SPECTRUM_AUDIO_BYTES) {
        throw new Error('音檔太大，請先分析較短片段。');
      }
      const fullBytes = await probeResponse.arrayBuffer();
      if (fullBytes.byteLength > MAX_SPECTRUM_AUDIO_BYTES) {
        throw new Error('音檔太大，請先分析較短片段。');
      }
      onPreparingDecode?.();
      const buffer = await decodeFn(fullBytes);
      assertDurationMatches(buffer.duration, sourceDuration);
      cache.putFull(url, sourceDuration, extractChannels(buffer), buffer.sampleRate);
      const first = Math.floor(minTime * buffer.sampleRate);
      const last = Math.min(buffer.length, Math.ceil(maxTime * buffer.sampleRate));
      return {
        channels: extractChannels(buffer, first, last),
        rate: buffer.sampleRate,
        offset: first / buffer.sampleRate,
      };
    }

    if (probeResponse.status === 206) {
      const totalBytes = parseTotalFromContentRange(probeResponse.headers.get('Content-Range'));
      if (totalBytes !== null && totalBytes > MAX_SPECTRUM_AUDIO_BYTES) {
        throw new Error('音檔太大，請先分析較短片段。');
      }
      const probeBuffer = await probeResponse.arrayBuffer();
      const probeEtag = probeResponse.headers.get('ETag');
      const header = totalBytes !== null ? parseLinearWavHeader(new Uint8Array(probeBuffer), totalBytes) : null;

      if (header && totalBytes !== null) {
        assertDurationMatches(header.duration, sourceDuration);
        const firstFrame = Math.max(0, Math.min(header.totalFrames - 1, Math.floor(minTime * header.sampleRate)));
        const lastFrame = Math.max(firstFrame + 1, Math.min(header.totalFrames, Math.ceil(maxTime * header.sampleRate)));
        // Include a small 5 ms resampler lookahead/tail guard so Chromium and WebKit
        // resamplers produce identical sample counts without filter-tail truncation.
        const guardFrames = Math.max(8, Math.ceil(header.sampleRate * 0.005));
        const fetchFirstFrame = Math.max(0, firstFrame - guardFrames);
        const fetchLastFrame = Math.min(header.totalFrames, lastFrame + guardFrames);
        const pcmStart = header.dataOffset + fetchFirstFrame * header.blockAlign;
        const pcmEndInclusive = header.dataOffset + fetchLastFrame * header.blockAlign - 1;
        const expectedByteLength = pcmEndInclusive - pcmStart + 1;

        let pcmSlice: Uint8Array | null = null;
        if (pcmEndInclusive < probeBuffer.byteLength) {
          pcmSlice = new Uint8Array(probeBuffer, pcmStart, expectedByteLength);
        } else {
          const sliceResponse = await fetchFn(url, {
            headers: {Range: `bytes=${pcmStart}-${pcmEndInclusive}`},
            signal,
          });
          assertHttpOk(sliceResponse);
          if (sliceResponse.status === 206) {
            const sliceTotal = parseTotalFromContentRange(sliceResponse.headers.get('Content-Range'));
            const sliceEtag = sliceResponse.headers.get('ETag');
            if ((probeEtag && sliceEtag && probeEtag !== sliceEtag) || (sliceTotal !== null && sliceTotal !== totalBytes)) {
              throw new Error('來源已變動，請重新開啟這首歌。');
            }
            const sliceBuffer = await sliceResponse.arrayBuffer();
            if (sliceBuffer.byteLength === expectedByteLength) {
              pcmSlice = new Uint8Array(sliceBuffer);
            }
          }
        }

        if (pcmSlice) {
          onPreparingDecode?.();
          const clipWav = buildWavClip(header, pcmSlice);
          const decoded = await decodeFn(clipWav);
          const rate = decoded.sampleRate;
          const targetFirst = Math.floor(minTime * rate);
          const fullDecodedLength = Math.round(header.duration * rate);
          const targetLast = Math.min(fullDecodedLength, Math.ceil(maxTime * rate));
          const desiredLength = Math.max(1, targetLast - targetFirst);
          const clipStartSample = Math.round((fetchFirstFrame / header.sampleRate) * rate);
          const localFirst = Math.max(0, targetFirst - clipStartSample);
          const channels = Array.from({length: Math.min(2, decoded.numberOfChannels)}, (_, i) => {
            const raw = decoded.getChannelData(i);
            const sub = raw.subarray(localFirst, Math.min(raw.length, localFirst + desiredLength));
            if (sub.length === desiredLength) return sub.slice();
            const padded = new Float32Array(desiredLength);
            padded.set(sub);
            return padded;
          });
          const sliceResult: SpectrumAudioSlice = {
            channels,
            rate,
            offset: targetFirst / rate,
          };
          cache.putRange(url, sourceDuration, minTime, maxTime, sliceResult);
          return sliceResult;
        }
      }
    }
  }

  // Whole-song view or non-WAV / non-Range fallback
  const response = await fetchFn(url, {signal});
  assertHttpOk(response);
  if (Number(response.headers.get('Content-Length')) > MAX_SPECTRUM_AUDIO_BYTES) {
    throw new Error('音檔太大，請先分析較短片段。');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_SPECTRUM_AUDIO_BYTES) {
    throw new Error('音檔太大，請先分析較短片段。');
  }
  onPreparingDecode?.();
  const buffer = await decodeFn(bytes);
  assertDurationMatches(buffer.duration, sourceDuration);
  const fullChannels = extractChannels(buffer);
  cache.putFull(url, sourceDuration, fullChannels, buffer.sampleRate);
  const first = Math.floor(minTime * buffer.sampleRate);
  const last = Math.min(buffer.length, Math.ceil(maxTime * buffer.sampleRate));
  return {
    channels: fullChannels.map(ch => ch.slice(first, last)),
    rate: buffer.sampleRate,
    offset: first / buffer.sampleRate,
  };
}
