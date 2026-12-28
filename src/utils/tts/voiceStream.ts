import type { BoundaryMetadata, EdgeTTSClient, ProsodyOptions } from '../edge-tts/edge-tts-client';
import type { WordTimelineItem } from '../edge-tts/wordTimeline';
import { buildWordTimeline } from '../edge-tts/wordTimeline';

export interface CachedVoice {
  blob: Blob;
  timeline: WordTimelineItem[];
}

interface VoiceClient {
  toStream: (message: string, options: ProsodyOptions) => Promise<Pick<Awaited<ReturnType<EdgeTTSClient['toStream']>>, 'on'>>;
  close: () => void;
}

export function readVoiceStream(
  client: VoiceClient,
  message: string,
  options: ProsodyOptions,
  idleTimeout = 30000,
): Promise<CachedVoice | undefined> {
  if (!message.trim())
    return Promise.resolve({ blob: new Blob(), timeline: [] });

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

    resetTimeout();
    client.toStream(message, options).then((stream) => {
      if (settled) {
        client.close();
        return;
      }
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
        finish({
          blob: new Blob(chunks, { type: 'audio/mpeg' }),
          timeline: buildWordTimeline(message, metadata),
        });
      });
      stream.on('close', () => finish());
    }).catch(() => finish());
  });
}
