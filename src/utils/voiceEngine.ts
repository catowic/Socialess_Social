// Web Audio API P2P Voice Engine (16 kHz mono Int16 PCM + VAD + per-peer jitter buffer)

const TARGET_SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 640; // 40 ms @ 16 kHz

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLen = Math.floor(input.length / ratio);
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const idx = Math.floor(i * ratio);
    const s = Math.max(-1, Math.min(1, input[idx] ?? 0));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new Int16Array(bytes.buffer);
  const out = new Float32Array(view.length);
  for (let i = 0; i < view.length; i++) {
    out[i] = view[i] / 32768;
  }
  return out;
}

export class VoiceEngine {
  private captureCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private sampleBuffer: number[] = [];
  private lastVoiceMs = 0;

  private playCtx: AudioContext | null = null;
  private peerNextTime = new Map<string, number>();

  async startCapture(
    onFrame: (pcmB64: string, speaking: boolean, rms: number) => void,
  ): Promise<void> {
    this.stopCapture();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Bu ortamda mikrofon erişimi (getUserMedia) desteklenmiyor.");
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
    }
    this.stream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.captureCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    this.sourceNode = source;

    // 2048 samples buffer (~42ms at 48kHz)
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    this.processor = processor;
    this.sampleBuffer = [];

    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      const pcm16 = downsampleTo16k(input, ctx.sampleRate);
      for (let i = 0; i < pcm16.length; i++) {
        this.sampleBuffer.push(pcm16[i]);
      }

      while (this.sampleBuffer.length >= FRAME_SAMPLES) {
        const chunk = new Int16Array(this.sampleBuffer.splice(0, FRAME_SAMPLES));
        let sumSq = 0;
        for (let i = 0; i < chunk.length; i++) {
          const norm = chunk[i] / 32768;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / chunk.length);
        const now = Date.now();
        if (rms > 0.014) {
          this.lastVoiceMs = now;
        }
        const speaking = now - this.lastVoiceMs < 350;
        if (speaking) {
          onFrame(int16ToBase64(chunk), true, rms);
        } else {
          onFrame("", false, rms);
        }
      }
    };

    // Connect through silent gain so ScriptProcessor fires without local feedback
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);
  }

  stopCapture(): void {
    try {
      this.processor?.disconnect();
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.processor = null;
    this.sourceNode = null;
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.captureCtx) {
      this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    this.sampleBuffer = [];
  }

  playRemotePcm(senderId: string, pcmB64: string): void {
    if (!pcmB64) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.playCtx || this.playCtx.state === "closed") {
      this.playCtx = new AudioCtx();
    }
    const ctx = this.playCtx;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const floats = base64ToFloat32(pcmB64);
    if (floats.length === 0) return;

    const audioBuf = ctx.createBuffer(1, floats.length, TARGET_SAMPLE_RATE);
    audioBuf.copyToChannel(floats, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    let startAt = this.peerNextTime.get(senderId) ?? now + 0.04;
    if (startAt < now) {
      startAt = now + 0.03;
    } else if (startAt > now + 0.35) {
      // Çok birikmişse gecikmeyi sıfırla
      startAt = now + 0.04;
    }
    src.start(startAt);
    this.peerNextTime.set(senderId, startAt + audioBuf.duration);
  }

  closePlayback(): void {
    this.peerNextTime.clear();
    if (this.playCtx) {
      this.playCtx.close().catch(() => {});
      this.playCtx = null;
    }
  }

  dispose(): void {
    this.stopCapture();
    this.closePlayback();
  }
}
