// Web Audio API P2P Voice Engine v2
// - 24 kHz wideband mono Int16 PCM with linear interpolation resampling
// - Selectable input device, live RMS level meter, adjustable VAD threshold
// - Push-to-Talk (PTT) mode, input gain, master volume, per-peer volume (0%..200%)
// - Subtle Web Audio UI chimes for join / leave / mute / unmute

export const VOICE_SAMPLE_RATE = 24000;
const FRAME_SAMPLES = 960; // 40 ms @ 24 kHz

export interface AudioInputDevice {
  deviceId: string;
  label: string;
}

export interface VoiceCaptureOptions {
  deviceId?: string;
  inputGain?: number; // 0.5 .. 2.0
  vadThreshold?: number; // 0.004 .. 0.08
  pttMode?: boolean;
  isPttPressed?: () => boolean;
}

function resampleLinearToInt16(
  input: Float32Array,
  inputSampleRate: number,
  gain: number,
): Int16Array {
  if (inputSampleRate === VOICE_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i] * gain));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / VOICE_SAMPLE_RATE;
  const newLen = Math.floor(input.length / ratio);
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const pos = i * ratio;
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = pos - idx0;
    const sample = (input[idx0] * (1 - frac) + input[idx1] * frac) * gain;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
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

export async function listAudioInputs(): Promise<AudioInputDevice[]> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    return [];
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput")
    .map((d, i) => ({
      deviceId: d.deviceId,
      label: d.label || `Mikrofon ${i + 1}`,
    }));
}

export function playVoiceSfx(kind: "join" | "leave" | "mute" | "unmute"): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    const t = ctx.currentTime;
    if (kind === "join") {
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(780, t + 0.11);
    } else if (kind === "leave") {
      osc.frequency.setValueAtTime(620, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.13);
    } else if (kind === "mute") {
      osc.frequency.setValueAtTime(440, t);
      osc.frequency.exponentialRampToValueAtTime(300, t + 0.08);
    } else {
      osc.frequency.setValueAtTime(360, t);
      osc.frequency.exponentialRampToValueAtTime(540, t + 0.08);
    }
    gain.gain.setValueAtTime(0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.17);
    setTimeout(() => ctx.close().catch(() => {}), 250);
  } catch {
    // ignore sfx errors
  }
}

export class VoiceEngine {
  private captureCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private sampleBuffer: number[] = [];
  private lastVoiceMs = 0;

  private inputGain = 1.0;
  private vadThreshold = 0.015;
  private pttMode = false;
  private isPttPressed: () => boolean = () => false;

  private playCtx: AudioContext | null = null;
  private masterGainNode: GainNode | null = null;
  private masterVolume = 1.0;
  private peerGains = new Map<string, GainNode>();
  private peerVolumeValues = new Map<string, number>();
  private peerNextTime = new Map<string, number>();

  updateCaptureSettings(opts: Partial<VoiceCaptureOptions>): void {
    if (opts.inputGain !== undefined) this.inputGain = Math.max(0.2, Math.min(2.5, opts.inputGain));
    if (opts.vadThreshold !== undefined) this.vadThreshold = Math.max(0.002, Math.min(0.12, opts.vadThreshold));
    if (opts.pttMode !== undefined) this.pttMode = opts.pttMode;
    if (opts.isPttPressed !== undefined) this.isPttPressed = opts.isPttPressed;
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(2.0, vol));
    if (this.masterGainNode) {
      this.masterGainNode.gain.value = this.masterVolume;
    }
  }

  setPeerVolume(peerId: string, vol: number): void {
    const clamped = Math.max(0, Math.min(2.0, vol));
    this.peerVolumeValues.set(peerId, clamped);
    const node = this.peerGains.get(peerId);
    if (node) {
      node.gain.value = clamped;
    }
  }

  async startCapture(
    onFrame: (pcmB64: string, speaking: boolean, rms: number) => void,
    options?: VoiceCaptureOptions,
  ): Promise<void> {
    this.stopCapture();
    if (options) this.updateCaptureSettings(options);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Bu ortamda mikrofon erişimi (getUserMedia) desteklenmiyor.");
    }

    const baseAudioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      ...(options?.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: baseAudioConstraints,
        video: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: options?.deviceId ? { deviceId: { ideal: options.deviceId } } : true,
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

    const processor = ctx.createScriptProcessor(2048, 1, 1);
    this.processor = processor;
    this.sampleBuffer = [];

    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      const pcm16 = resampleLinearToInt16(input, ctx.sampleRate, this.inputGain);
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

        let speaking = false;
        if (this.pttMode) {
          speaking = this.isPttPressed();
        } else {
          if (rms >= this.vadThreshold) {
            this.lastVoiceMs = now;
          }
          speaking = now - this.lastVoiceMs < 350;
        }

        if (speaking) {
          onFrame(int16ToBase64(chunk), true, rms);
        } else {
          onFrame("", false, rms);
        }
      }
    };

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

  private ensurePlayCtx(): AudioContext {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.playCtx || this.playCtx.state === "closed") {
      this.playCtx = new AudioCtx();
      this.masterGainNode = this.playCtx.createGain();
      this.masterGainNode.gain.value = this.masterVolume;
      this.masterGainNode.connect(this.playCtx.destination);
      this.peerGains.clear();
    }
    if (this.playCtx.state === "suspended") {
      this.playCtx.resume().catch(() => {});
    }
    return this.playCtx;
  }

  playRemotePcm(senderId: string, pcmB64: string): void {
    if (!pcmB64) return;
    const ctx = this.ensurePlayCtx();
    const floats = base64ToFloat32(pcmB64);
    if (floats.length === 0) return;

    let peerGain = this.peerGains.get(senderId);
    if (!peerGain && this.masterGainNode) {
      peerGain = ctx.createGain();
      peerGain.gain.value = this.peerVolumeValues.get(senderId) ?? 1.0;
      peerGain.connect(this.masterGainNode);
      this.peerGains.set(senderId, peerGain);
    }

    const audioBuf = ctx.createBuffer(1, floats.length, VOICE_SAMPLE_RATE);
    audioBuf.copyToChannel(floats, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(peerGain ?? ctx.destination);

    const now = ctx.currentTime;
    let startAt = this.peerNextTime.get(senderId) ?? now + 0.04;
    if (startAt < now) {
      startAt = now + 0.025;
    } else if (startAt > now + 0.32) {
      startAt = now + 0.035;
    }
    src.start(startAt);
    this.peerNextTime.set(senderId, startAt + audioBuf.duration);
  }

  closePlayback(): void {
    this.peerNextTime.clear();
    this.peerGains.clear();
    this.masterGainNode = null;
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
