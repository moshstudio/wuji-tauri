import type { PITCH, RATE, VOLUME } from './constants.ts';
import type { BoundaryMetadata, ProsodyOptions as ProtocolProsodyOptions } from './protocol.ts';
import type { Message } from '@/utils/websocketPlugin';
import { Buffer } from 'node:buffer';
import { hasSpeech } from '@/utils/tts/paragraphs';
import TauriWebSocket from '@/utils/websocketPlugin';
import {
  OUTPUT_FORMAT,
  SEC_MS_GEC_VERSION,
  SYNTH_URL,
  VOICE_HEADERS,
  VOICES_URL,
  WSS_HEADERS,
} from './constants.ts';
import {
  dateToString,
  generateSecMsGecToken,
  handleClockSkewFromHeaders,
  headersWithMuid,
  resetClockSkew,
} from './drm.ts';
import {
  buildConfigMessage,
  buildSsml,
  buildSsmlRequest,
  generateConnectId,
  prepareTextChunks,
  TtsStreamSession,
  unescapeXml,
} from './protocol.ts';

export type { BoundaryMetadata };

export interface Voice {
  Name: string;
  ShortName: string;
  Gender: string;
  Locale: string;
  SuggestedCodec: string;
  FriendlyName: string;
  Status: string;
}

export interface ProsodyOptions {
  voice: string;
  voiceLocale: string;
  pitch?: PITCH | string;
  rate?: RATE | string | number;
  volume?: VOLUME | string | number;
}

type EventType = 'data' | 'close' | 'end' | 'metadata';

class EventEmitter {
  private eventListeners: Record<EventType, ((...args: any[]) => void)[]>;

  constructor() {
    this.eventListeners = { data: [], close: [], end: [], metadata: [] };
  }

  on(event: EventType, callback: (...args: any[]) => void) {
    this.eventListeners[event].push(callback);
  }

  emit(event: EventType, data: any) {
    this.eventListeners[event].forEach(callback => callback(data));
  }
}

export class EdgeTTSClient {
  private enableLogging: boolean;
  private closeOnFinish: boolean;
  private ws: TauriWebSocket | null = null;
  private outputFormat = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;
  private connectionStartTime = 0;

  private session = new TtsStreamSession();
  private streamEmitter: EventEmitter | null = null;
  private pendingChunks: string[] = [];
  private chunkIndex = 0;
  private prosody: ProtocolProsodyOptions | null = null;
  private socketGen = 0;

  constructor(enableLogging = false, closeOnFinish = true) {
    this.enableLogging = enableLogging;
    this.closeOnFinish = closeOnFinish;
  }

  private log(...args: any[]) {
    if (this.enableLogging)
      console.log(...args);
  }

  private async syncClockSkew() {
    try {
      const url
        = `${VOICES_URL}&Sec-MS-GEC=${generateSecMsGecToken()}`
          + `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
      const response = await fetch(url, {
        headers: headersWithMuid(VOICE_HEADERS),
      });
      handleClockSkewFromHeaders(response.headers);
    }
    catch (error) {
      this.log('Clock skew sync failed:', error);
    }
  }

  private async initWebSocket(attempt = 0): Promise<void> {
    const gen = ++this.socketGen;
    try {
      const url
        = `${SYNTH_URL}&Sec-MS-GEC=${generateSecMsGecToken()}`
          + `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`
          + `&ConnectionId=${generateConnectId()}`;
      const socket = await TauriWebSocket.connect(url, {
        headers: headersWithMuid(WSS_HEADERS),
      });
      if (gen !== this.socketGen) {
        void socket.disconnect();
        throw new Error('TTS connection cancelled');
      }
      this.ws = socket;

      this.log(
        'Connected in',
        (Date.now() - this.connectionStartTime) / 1000,
        'seconds',
      );

      this.ws.addListener((message: Message) => {
        if (gen !== this.socketGen)
          return;
        try {
          this.handleSocketMessage(message);
        }
        catch (error) {
          // 帧损坏或其中一个分片无音频时，不允许把残缺的段落提交给缓存。
          this.log('Invalid TTS response:', error);
          this.close();
          this.streamEmitter?.emit('close', error);
        }
      });

      await this.ws.send(buildConfigMessage(this.outputFormat));
    }
    catch (error) {
      if (gen !== this.socketGen)
        throw error;
      this.log('Connection Error:', error);
      this.close();
      // 普通连接错误交给播放队列退避重试，避免每次重试都再次发起多轮连接。
      if (attempt === 0 && /\b403\b/.test(String(error))) {
        const retryGen = this.socketGen;
        await this.syncClockSkew();
        if (retryGen !== this.socketGen)
          throw error;
        return this.initWebSocket(1);
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private handleSocketMessage(message: Message) {
    if (message.type === 'Binary') {
      this.dispatchSessionEvent(
        this.session.handleBinary(Buffer.from(message.data)),
      );
      return;
    }
    if (message.type === 'Close') {
      this.handleClose();
      return;
    }
    if (message.type === 'Text') {
      for (const event of this.session.handleText(message.data))
        this.dispatchSessionEvent(event);
      return;
    }
    this.log('Unknown message type:', message.type);
  }

  private dispatchSessionEvent(event: ReturnType<TtsStreamSession['handleBinary']>) {
    if (event.type === 'audio') {
      this.streamEmitter?.emit('data', event.data);
      return;
    }
    if (event.type === 'metadata') {
      this.streamEmitter?.emit('metadata', event.data);
      return;
    }
    if (event.type === 'turn.end')
      void this.onTurnEnd();
  }

  private async onTurnEnd() {
    try {
      this.chunkIndex += 1;
      if (this.chunkIndex < this.pendingChunks.length) {
        this.close();
        this.connectionStartTime = Date.now();
        await this.initWebSocket();
        await this.sendCurrentChunk();
        return;
      }
      this.streamEmitter?.emit('end', this.session.metadata);
      if (this.closeOnFinish)
        this.close();
    }
    catch (error) {
      this.log('Failed to continue TTS stream:', error);
      this.streamEmitter?.emit('close', null);
      this.close();
    }
  }

  private handleClose() {
    this.log(
      'Disconnected after:',
      (Date.now() - this.connectionStartTime) / 1000,
      'seconds',
    );
    this.ws = null;
    if (this.chunkIndex < this.pendingChunks.length && this.streamEmitter)
      this.streamEmitter.emit('close', null);
  }

  private async sendCurrentChunk() {
    if (!this.ws)
      throw new Error('WebSocket not connected');
    if (!this.prosody)
      throw new Error('TTS prosody is not set');
    const text = this.pendingChunks[this.chunkIndex];
    const ssml = buildSsml(text, this.prosody);
    const requestId = generateConnectId();
    await this.ws.send(buildSsmlRequest(requestId, dateToString(), ssml));
  }

  async getVoices(): Promise<Voice[]> {
    const request = () => {
      const url
        = `${VOICES_URL}&Sec-MS-GEC=${generateSecMsGecToken()}`
          + `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
      return fetch(url, { headers: headersWithMuid(VOICE_HEADERS) });
    };

    let response = await request();
    if (response.status === 403) {
      handleClockSkewFromHeaders(response.headers);
      response = await request();
    }
    if (response.status === 403) {
      resetClockSkew();
      response = await request();
    }
    const data = await response.json();
    return data.filter((voice: Voice) =>
      voice.FriendlyName.includes('Chinese'),
    );
  }

  close() {
    // 超时或切换分片后，旧连接迟到的消息和建连结果都不再属于当前请求。
    this.socketGen++;
    void this.ws?.disconnect();
    this.ws = null;
  }

  async toStream(text: string, options: ProsodyOptions, onStream?: (stream: EventEmitter) => void): Promise<EventEmitter> {
    options.pitch ||= '+0Hz';
    options.rate ||= 1.0;
    options.volume ||= 200;

    this.prosody = options;
    // 整段含正文也可能单独切出一串标点。还原 XML 后再判断，避免把 &amp; 当成单词。
    this.pendingChunks = prepareTextChunks(text).filter(chunk => hasSpeech(unescapeXml(chunk)));
    if (!this.pendingChunks.length)
      throw new Error('No speakable text');
    this.chunkIndex = 0;
    this.session = new TtsStreamSession();
    this.streamEmitter = new EventEmitter();
    onStream?.(this.streamEmitter);

    if (!this.ws) {
      this.connectionStartTime = Date.now();
      await this.initWebSocket();
    }
    await this.sendCurrentChunk();
    return this.streamEmitter;
  }
}
