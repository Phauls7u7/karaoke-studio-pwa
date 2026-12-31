/**
 * audioEngine.js
 * Motor DSP en tiempo real basado en Web Audio API.
 *
 * Grafo de audio (Supresión Vocal Real por cancelación de fase + preservación de graves):
 *
 *   HTMLAudioElement -> MediaElementAudioSourceNode
 *      ├── [DRY]  -> dryGain ──────────────────────────────────┐
 *      └── [WET]  -> ChannelSplitterNode(2)                    │
 *                     ├── L (ch 0) ──────────────┐             │
 *                     └── R (ch 1) -> invert(-1) ┼-> vocalSum ─┼─> wetGain -> masterGain -> destination
 *                 -> BiquadFilterNode(lowpass 150Hz)           │
 *                     └── bassGain ──────────────┘ (sumado)    │
 */

export class AudioEngine {
  constructor(audioElement) {
    this.audio = audioElement || new Audio();
    this.audio.preload = 'metadata';
    this.audio.crossOrigin = 'anonymous';
    this.audio.playsInline = true;

    this.ctx = null;
    this.source = null;
    this.dryGain = null;
    this.wetGain = null;
    this.splitter = null;
    this.rightInvertGain = null;
    this.vocalCancelSum = null;
    this.bassFilter = null;
    this.bassGain = null;
    this.masterGain = null;
    this.mediaStreamDest = null;

    this.currentObjectUrl = null;
    this.isInitialized = false;
    this.karaokeEnabled = false;
    this.vocalIntensity = 100; // 0 a 100%
    this.playbackRate = 1.0;

    // Callbacks para desacoplar UI
    this.onEnded = null;
    this.onError = null;
    this.onLoadedMetadata = null;
    this.onPlayStateChange = null;

    this._bindAudioEvents();
  }

  _bindAudioEvents() {
    this.audio.addEventListener('ended', () => {
      if (typeof this.onPlayStateChange === 'function') this.onPlayStateChange(false);
      if (typeof this.onEnded === 'function') this.onEnded();
    });

    this.audio.addEventListener('play', () => {
      if (typeof this.onPlayStateChange === 'function') this.onPlayStateChange(true);
    });

    this.audio.addEventListener('pause', () => {
      if (typeof this.onPlayStateChange === 'function') this.onPlayStateChange(false);
    });

    this.audio.addEventListener('loadedmetadata', () => {
      this.audio.playbackRate = this.playbackRate;
      if (typeof this.onLoadedMetadata === 'function') {
        this.onLoadedMetadata(this.getDuration());
      }
    });

    this.audio.addEventListener('error', () => {
      if (typeof this.onError === 'function') {
        this.onError(this.audio.error || new Error('Error al decodificar el archivo de audio.'));
      }
    });
  }

  /**
   * Inicializa y conecta el grafo DSP. Debe invocarse tras una interacción del usuario
   * para respetar las políticas de autoplay/audio en navegadores móviles.
   */
  initGraph() {
    if (this.isInitialized) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API no está soportada en este navegador.');
    }

    this.ctx = new AudioCtx();
    this.source = this.ctx.createMediaElementSource(this.audio);

    // Rutas paralelas Dry (original) y Wet (karaoke)
    this.dryGain = this.ctx.createGain();
    this.wetGain = this.ctx.createGain();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 1.0;

    // Conexión Dry
    this.source.connect(this.dryGain);
    this.dryGain.connect(this.masterGain);

    // Conexión Wet: cancelación de fase central L + (-R)
    this.splitter = this.ctx.createChannelSplitter(2);
    this.rightInvertGain = this.ctx.createGain();
    this.rightInvertGain.gain.value = -1.0;

    // Suma L + (-R) con ligera compensación para evitar clipping en mezclas anchas
    this.vocalCancelSum = this.ctx.createGain();
    this.vocalCancelSum.gain.value = 0.85;

    this.source.connect(this.splitter);
    this.splitter.connect(this.vocalCancelSum, 0); // Canal L
    this.splitter.connect(this.rightInvertGain, 1); // Canal R
    this.rightInvertGain.connect(this.vocalCancelSum); // (-R)

    // Preservación de graves (bajo y bombo) en paralelo
    this.bassFilter = this.ctx.createBiquadFilter();
    this.bassFilter.type = 'lowpass';
    this.bassFilter.frequency.value = 150;
    this.bassFilter.Q.value = 0.707;

    this.bassGain = this.ctx.createGain();
    this.bassGain.gain.value = 0.9;

    this.source.connect(this.bassFilter);
    this.bassFilter.connect(this.bassGain);

    // Mezcla final de la ruta Karaoke (cancelación central + graves preservados)
    this.vocalCancelSum.connect(this.wetGain);
    this.bassGain.connect(this.wetGain);
    this.wetGain.connect(this.masterGain);

    this.masterGain.connect(this.ctx.destination);

    this.isInitialized = true;
    this._applyMix(true);
  }

  /**
   * Desbloquea el AudioContext si se encuentra suspendido (móviles iOS/Android).
   */
  async unlockContext() {
    if (!this.isInitialized) {
      this.initGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  /**
   * Aplica la mezcla Dry/Wet usando rampas suaves para evitar clics audibles.
   * @param {boolean} immediate
   */
  _applyMix(immediate = false) {
    if (!this.isInitialized || !this.ctx) return;

    const wetRatio = this.karaokeEnabled
      ? Math.max(0, Math.min(1, this.vocalIntensity / 100))
      : 0;
    const dryRatio = 1 - wetRatio;

    const now = this.ctx.currentTime;
    const timeConstant = immediate ? 0.005 : 0.03;

    this.dryGain.gain.cancelScheduledValues(now);
    this.wetGain.gain.cancelScheduledValues(now);

    if (immediate) {
      this.dryGain.gain.setValueAtTime(dryRatio, now);
      this.wetGain.gain.setValueAtTime(wetRatio, now);
    } else {
      this.dryGain.gain.setTargetAtTime(dryRatio, now, timeConstant);
      this.wetGain.gain.setTargetAtTime(wetRatio, now, timeConstant);
    }
  }

  /**
   * Carga un Blob de audio liberando la URL temporal anterior para evitar fugas de memoria.
   * @param {Blob} blob
   */
  loadBlob(blob) {
    if (!blob) {
      throw new Error('No se proporcionó un archivo de audio válido.');
    }

    this.audio.pause();
    this.releaseCurrentUrl();

    this.currentObjectUrl = URL.createObjectURL(blob);
    this.audio.src = this.currentObjectUrl;
    this.audio.load();
    this.audio.playbackRate = this.playbackRate;
  }

  /**
   * Libera el ObjectURL actual de la memoria.
   */
  releaseCurrentUrl() {
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
  }

  async play() {
    if (!this.audio.src) return false;
    await this.unlockContext();
    await this.audio.play();
    return true;
  }

  pause() {
    this.audio.pause();
  }

  async togglePlay() {
    if (this.isPlaying()) {
      this.pause();
      return false;
    }
    return this.play();
  }

  seek(timeSeconds) {
    const duration = this.getDuration();
    if (!Number.isFinite(timeSeconds)) return;
    const clamped = duration > 0
      ? Math.max(0, Math.min(duration, timeSeconds))
      : Math.max(0, timeSeconds);
    this.audio.currentTime = clamped;
  }

  skip(deltaSeconds) {
    this.seek(this.getCurrentTime() + deltaSeconds);
  }

  setPlaybackRate(rate) {
    const numeric = Number(rate);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    this.playbackRate = numeric;
    this.audio.playbackRate = numeric;
  }

  setKaraokeEnabled(enabled) {
    this.karaokeEnabled = Boolean(enabled);
    this._applyMix(false);
  }

  setVocalIntensity(percent) {
    const numeric = Number(percent);
    if (!Number.isFinite(numeric)) return;
    this.vocalIntensity = Math.max(0, Math.min(100, numeric));
    this._applyMix(false);
  }

  getCurrentTime() {
    return this.audio.currentTime || 0;
  }

  getDuration() {
    const dur = this.audio.duration;
    return Number.isFinite(dur) ? dur : 0;
  }

  isPlaying() {
    return !this.audio.paused && !this.audio.ended;
  }

  hasSource() {
    return Boolean(this.audio.src);
  }

  /**
   * Crea (si no existe) y devuelve un MediaStream con el audio procesado (Dry/Wet actual)
   * para integrarlo con MediaRecorder al exportar video karaoke.
   * @returns {MediaStream}
   */
  getCaptureStream() {
    if (!this.isInitialized) {
      this.initGraph();
    }
    if (!this.mediaStreamDest) {
      this.mediaStreamDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.mediaStreamDest);
    }
    return this.mediaStreamDest.stream;
  }

  /**
   * Decodifica el Blob y renderiza en modo offline (más rápido que en tiempo real)
   * el rango [startTime, endTime] aplicando exactamente la misma cadena DSP.
   * @param {Blob} audioBlob
   * @param {number} startTime
   * @param {number} endTime
   * @param {boolean} useKaraokeAudio
   * @param {number} vocalIntensityPercent
   * @returns {Promise<AudioBuffer>}
   */
  async renderProcessedAudioBuffer(audioBlob, startTime, endTime, useKaraokeAudio, vocalIntensityPercent = 100) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const decodeCtx = this.ctx || new AudioCtx();
    const shouldCloseDecodeCtx = !this.ctx;

    try {
      const arrayBuffer = await audioBlob.arrayBuffer();
      const decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));

      const safeStart = Math.max(0, Math.min(decoded.duration - 0.1, startTime));
      const safeEnd = Math.max(safeStart + 0.1, Math.min(decoded.duration, endTime));
      const clipDuration = safeEnd - safeStart;
      const sampleRate = decoded.sampleRate;
      const frameCount = Math.max(1, Math.ceil(clipDuration * sampleRate));

      const offlineCtx = new OfflineAudioContext(2, frameCount, sampleRate);
      const source = offlineCtx.createBufferSource();
      source.buffer = decoded;

      if (!useKaraokeAudio || decoded.numberOfChannels < 2) {
        source.connect(offlineCtx.destination);
      } else {
        const wetRatio = Math.max(0, Math.min(1, vocalIntensityPercent / 100));
        const dryRatio = 1 - wetRatio;

        const dryGain = offlineCtx.createGain();
        dryGain.gain.value = dryRatio;
        source.connect(dryGain);
        dryGain.connect(offlineCtx.destination);

        const wetGain = offlineCtx.createGain();
        wetGain.gain.value = wetRatio;

        const splitter = offlineCtx.createChannelSplitter(2);
        const rightInvert = offlineCtx.createGain();
        rightInvert.gain.value = -1.0;

        const vocalCancelSum = offlineCtx.createGain();
        vocalCancelSum.gain.value = 0.85;

        source.connect(splitter);
        splitter.connect(vocalCancelSum, 0);
        splitter.connect(rightInvert, 1);
        rightInvert.connect(vocalCancelSum);

        const bassFilter = offlineCtx.createBiquadFilter();
        bassFilter.type = 'lowpass';
        bassFilter.frequency.value = 150;
        bassFilter.Q.value = 0.707;

        const bassGain = offlineCtx.createGain();
        bassGain.gain.value = 0.9;

        source.connect(bassFilter);
        bassFilter.connect(bassGain);

        vocalCancelSum.connect(wetGain);
        bassGain.connect(wetGain);
        wetGain.connect(offlineCtx.destination);
      }

      source.start(0, safeStart, clipDuration);
      return await offlineCtx.startRendering();
    } finally {
      if (shouldCloseDecodeCtx) {
        decodeCtx.close().catch(() => {});
      }
    }
  }

  destroy() {
    this.audio.pause();
    this.releaseCurrentUrl();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.mediaStreamDest) {
      try {
        this.masterGain?.disconnect(this.mediaStreamDest);
      } catch (_) {}
      this.mediaStreamDest = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.isInitialized = false;
  }
}
