import type { BoundaryMetadata, EdgeTTSClient, ProsodyOptions } from '../edge-tts/edge-tts-client';
import type { WordTimelineItem } from '../edge-tts/wordTimeline';
import { buildWordTimeline } from '../edge-tts/wordTimeline';
import { hasSpeech } from './paragraphs';

export interface CachedVoice {
  blob: Blob;
  timeline: WordTimelineItem[];
}

type VoiceStream = Pick<Awaited<ReturnType<EdgeTTSClient['toStream']>>, 'on'>;

interface VoiceClient {
  toStream: (message: string, options: ProsodyOptions, onStream: (stream: VoiceStream) => void) => Promise<VoiceStream>;
  close: () => void;
}

export function readVoiceStream(
  client: VoiceClient,
  message: string,
  options: ProsodyOptions,
  idleTimeout = 30000,
): Promise<CachedVoice | undefined> {
  if (!hasSpeech(message))
    return Promise.resolve(undefined);

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    function finish(value?: CachedVoice) {
      if (settled)
        return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
      if (!value)
        client.close();
    }
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(() => finish(), idleTimeout);
    }

    let listening = false;
    function listen(stream: VoiceStream) {
      if (listening)
        return;
      if (settled) {
        client.close();
        return;
      }
      listening = true;
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      stream.on('data', (chunk: Uint8Array<ArrayBuffer>) => {
        if (settled)
          return;
        resetTimeout();
        chunks.push(chunk);
      });
      stream.on('end', (metadata: BoundaryMetadata[] = []) => {
        if (settled)
          return;
        const blob = new Blob(chunks, { type: 'audio/mpeg' });
        if (!blob.size)
          return finish();
        finish({
          blob,
          timeline: buildWordTimeline(message, metadata),
        });
      });
      stream.on('close', () => finish());
    }

    // IPC 的音频、断开或结束事件可能先于 send 的 Promise 返回。
    resetTimeout();
    client.toStream(message, options, listen).then(listen).catch(() => finish());
  });
}

// 预加载只请求一次。真正轮到播放时才重试，避免断网时多个段落同时重连。
export async function loadForPlayback(
  load: () => Promise<CachedVoice | undefined>,
  valid: () => boolean,
) {
  for (const delay of [0, 400, 1200]) {
    if (delay)
      await new Promise(resolve => setTimeout(resolve, delay));
    if (!valid())
      return;
    const audio = await load();
    if (!valid())
      return;
    if (audio?.blob.size)
      return audio;
  }
}
