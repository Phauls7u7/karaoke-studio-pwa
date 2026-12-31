/**
 * videoExporter.js
 * Exportador HD (1080p) ultrarrápido de video karaoke MP4 con fondo AMOLED puro (#000000).
 * Sin sombreado central, sin título, sin barra de progreso ni marcas de agua:
 * únicamente fondo negro puro + letra HD personalizable (fuente y animación) + audio.
 */

import { findActiveLineIndex, formatTime } from './syncManager.js';
import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.mjs';

export const ASPECT_PRESETS = {
  '9:16': { width: 1080, height: 1920, label: 'Vertical 9:16 (HD)' },
  '16:9': { width: 1920, height: 1080, label: 'Horizontal 16:9 (HD)' },
  '1:1': { width: 1080, height: 1080, label: 'Cuadrado 1:1 (HD)' }
};

export const FONT_PRESETS = {
  modern: {
    id: 'modern',
    label: 'Moderna (Inter)',
    family: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    weightActive: 800,
    weightSecondary: 600,
    loadSpec: '800 64px "Inter"'
  },
  montserrat: {
    id: 'montserrat',
    label: 'Impacto (Montserrat)',
    family: '"Montserrat", "Inter", "Segoe UI", Arial, sans-serif',
    weightActive: 800,
    weightSecondary: 600,
    loadSpec: '800 64px "Montserrat"'
  },
  oswald: {
    id: 'oswald',
    label: 'Condensada (Oswald)',
    family: '"Oswald", "Arial Narrow", "Roboto Condensed", sans-serif',
    weightActive: 700,
    weightSecondary: 500,
    loadSpec: '700 64px "Oswald"'
  },
  playfair: {
    id: 'playfair',
    label: 'Elegante (Playfair)',
    family: '"Playfair Display", Georgia, "Times New Roman", serif',
    weightActive: 700,
    weightSecondary: 500,
    loadSpec: '700 64px "Playfair Display"'
  },
  poppins: {
    id: 'poppins',
    label: 'Redondeada (Poppins)',
    family: '"Poppins", "Inter", "Segoe UI", sans-serif',
    weightActive: 700,
    weightSecondary: 500,
    loadSpec: '700 64px "Poppins"'
  },
  mono: {
    id: 'mono',
    label: 'Máquina (Space Mono)',
    family: '"Space Mono", ui-monospace, "Courier New", monospace',
    weightActive: 700,
    weightSecondary: 400,
    loadSpec: '700 56px "Space Mono"'
  }
};

export const ANIMATION_PRESETS = [
  { id: 'slideUp', label: 'Subir suave' },
  { id: 'fade', label: 'Fade suave' },
  { id: 'zoom', label: 'Zoom Pop' },
  { id: 'focus', label: 'Enfoque suave' },
  { id: 'typewriter', label: 'Máquina de escribir' },
  { id: 'karaokeFill', label: 'Barrido Karaoke' },
  { id: 'none', label: 'Sin animación' }
];

export function hasWebCodecsSupport() {
  return (
    typeof window !== 'undefined' &&
    typeof window.VideoEncoder === 'function' &&
    typeof window.AudioEncoder === 'function' &&
    typeof window.VideoFrame === 'function' &&
    typeof window.AudioData === 'function'
  );
}

/**
 * Detecta el mejor formato de video soportado por el navegador, priorizando MP4 (H.264 + AAC).
 */
export function pickSupportedVideoMimeType() {
  if (hasWebCodecsSupport()) {
    return {
      mimeType: 'video/mp4',
      extension: 'mp4',
      isMp4: true,
      isFast: true
    };
  }

  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', extension: 'mp4', isMp4: false, isFast: false };
  }

  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4', isMp4: true },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', extension: 'mp4', isMp4: true },
    { mimeType: 'video/mp4', extension: 'mp4', isMp4: true },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm', isMp4: false },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm', isMp4: false },
    { mimeType: 'video/webm', extension: 'webm', isMp4: false }
  ];

  for (const item of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(item.mimeType)) {
      return { ...item, isFast: false };
    }
  }

  return { mimeType: '', extension: 'webm', isMp4: false, isFast: false };
}

/**
 * Intenta asegurar que la fuente seleccionada esté cargada antes de renderizar en Canvas.
 */
export async function ensureFontLoaded(fontId) {
  const preset = FONT_PRESETS[fontId] || FONT_PRESETS.modern;
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await Promise.race([
      document.fonts.load(preset.loadSpec),
      new Promise((resolve) => setTimeout(resolve, 1200))
    ]);
  } catch (_) {}
}

function easeOutCubic(t) {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function easeOutBack(t) {
  const clamped = Math.max(0, Math.min(1, t));
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(clamped - 1, 3) + c1 * Math.pow(clamped - 1, 2);
}

/**
 * Divide un texto en líneas que quepan dentro de maxWidth usando ctx.measureText.
 */
function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/**
 * Calcula la duración estimada de la línea activa para animaciones progresivas.
 */
function getActiveLineTiming(lyrics, activeIdx, currentTime, endTime) {
  if (activeIdx < 0 || !lyrics[activeIdx]) {
    return { elapsed: 0, duration: 2.5, progress: 0 };
  }
  const start = Number.isFinite(lyrics[activeIdx].time) ? lyrics[activeIdx].time : currentTime;
  let nextStart = endTime;
  for (let i = activeIdx + 1; i < lyrics.length; i++) {
    if (lyrics[i].time !== null && Number.isFinite(lyrics[i].time) && lyrics[i].time > start) {
      nextStart = lyrics[i].time;
      break;
    }
  }
  const duration = Math.max(0.6, nextStart - start);
  const elapsed = Math.max(0, currentTime - start);
  const progress = Math.max(0, Math.min(1, elapsed / duration));
  return { elapsed, duration, progress };
}

/**
 * Dibuja las líneas de texto envueltas aplicando la animación seleccionada.
 */
function drawAnimatedActiveLines(ctx, width, centerY, wrapped, lineGap, activeSize, animationId, timing, isBeforeStart, isInstrumental) {
  const blockHeight = wrapped.length * lineGap;
  const startY = centerY - blockHeight / 2 + lineGap / 2;

  const baseColor = isInstrumental ? '#00E5FF' : '#FFFFFF';
  const enterDur = 0.42; // segundos para la entrada suave
  const enterT = Math.min(1, timing.elapsed / enterDur);
  const eased = easeOutCubic(enterT);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (isBeforeStart) {
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#FFFFFF';
    wrapped.forEach((txt, i) => ctx.fillText(txt, width / 2, startY + i * lineGap));
    ctx.restore();
    return;
  }

  switch (animationId) {
    case 'fade': {
      ctx.globalAlpha = Math.max(0.05, eased);
      ctx.fillStyle = baseColor;
      wrapped.forEach((txt, i) => ctx.fillText(txt, width / 2, startY + i * lineGap));
      break;
    }

    case 'slideUp': {
      const offsetY = (1 - eased) * activeSize * 0.65;
      ctx.globalAlpha = Math.max(0.08, eased);
      ctx.fillStyle = baseColor;
      wrapped.forEach((txt, i) => ctx.fillText(txt, width / 2, startY + i * lineGap + offsetY));
      break;
    }

    case 'zoom': {
      const scale = 0.84 + 0.16 * easeOutBack(enterT);
      ctx.translate(width / 2, centerY);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.max(0.1, Math.min(1, enterT * 1.4));
      ctx.fillStyle = baseColor;
      wrapped.forEach((txt, i) => {
        ctx.fillText(txt, 0, (startY + i * lineGap) - centerY);
      });
      break;
    }

    case 'focus': {
      const scale = 1.12 - 0.12 * eased;
      const offsetY = (1 - eased) * activeSize * 0.25;
      ctx.translate(width / 2, centerY + offsetY);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.max(0.08, eased);
      ctx.fillStyle = baseColor;
      wrapped.forEach((txt, i) => {
        ctx.fillText(txt, 0, (startY + i * lineGap) - centerY);
      });
      break;
    }

    case 'typewriter': {
      const revealRatio = Math.min(1, timing.progress / 0.72);
      const totalChars = wrapped.reduce((acc, l) => acc + l.length, 0);
      let remainingChars = Math.max(1, Math.round(totalChars * revealRatio));
      ctx.fillStyle = baseColor;
      ctx.globalAlpha = 1;

      wrapped.forEach((txt, i) => {
        if (remainingChars <= 0) return;
        const slice = txt.slice(0, remainingChars);
        remainingChars -= txt.length;
        ctx.fillText(slice, width / 2, startY + i * lineGap);
      });
      break;
    }

    case 'karaokeFill': {
      const fillRatio = Math.min(1, timing.progress / 0.88);
      const totalWidth = wrapped.reduce((acc, l) => acc + ctx.measureText(l).width, 0);
      let remainingWidth = totalWidth * fillRatio;

      wrapped.forEach((txt, i) => {
        const y = startY + i * lineGap;
        const lineW = ctx.measureText(txt).width;
        const lineLeft = (width - lineW) / 2;

        // Fondo tenue
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(txt, width / 2, y);
        ctx.restore();

        // Barrido nítido blanco (o cian si es instrumental)
        if (remainingWidth > 0) {
          const clipW = Math.min(lineW, remainingWidth);
          remainingWidth -= lineW;
          ctx.save();
          ctx.beginPath();
          ctx.rect(lineLeft, y - activeSize, clipW + 2, activeSize * 2);
          ctx.clip();
          ctx.globalAlpha = 1;
          ctx.fillStyle = baseColor;
          ctx.fillText(txt, width / 2, y);
          ctx.restore();
        }
      });
      break;
    }

    case 'none':
    default: {
      ctx.globalAlpha = 1;
      ctx.fillStyle = baseColor;
      wrapped.forEach((txt, i) => ctx.fillText(txt, width / 2, startY + i * lineGap));
      break;
    }
  }

  ctx.restore();
}

/**
 * Renderiza un fotograma HD minimalista: fondo negro puro AMOLED + letra limpia.
 * Sin sombreado central, sin título, sin badge, sin barra de progreso ni marca de agua.
 */
export function renderKaraokeFrame(ctx, width, height, song, currentTime, startTime, endTime, _isKaraokeAudio, styleOptions = {}) {
  const isPortrait = height > width;
  const minSide = Math.min(width, height);
  const padX = Math.round(width * 0.085);
  const maxTextWidth = width - padX * 2;

  const fontPreset = FONT_PRESETS[styleOptions.fontId] || FONT_PRESETS.modern;
  const animationId = styleOptions.animationId || 'slideUp';

  // Fondo negro puro AMOLED (cero gradientes, cero sombreados)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  const lyrics = Array.isArray(song?.lyrics) ? song.lyrics : [];
  const centerY = height * 0.5;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (lyrics.length === 0) {
    ctx.font = `${fontPreset.weightActive} ${Math.round(minSide * 0.055)}px ${fontPreset.family}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('♪', width / 2, centerY);
    return;
  }

  const activeIdx = findActiveLineIndex(lyrics, currentTime);
  const displayIdx = activeIdx >= 0 ? activeIdx : 0;
  const isBeforeStart = activeIdx === -1;
  const activeLine = lyrics[displayIdx];
  const timing = getActiveLineTiming(lyrics, activeIdx, currentTime, endTime);

  const fontScaleAdjust = fontPreset.id === 'mono' ? 0.84 : fontPreset.id === 'oswald' ? 1.08 : 1.0;
  const activeSize = Math.round(minSide * (isPortrait ? 0.072 : 0.068) * fontScaleAdjust);
  const secondarySize = Math.round(activeSize * 0.64);
  const lineGap = Math.round(activeSize * 1.24);

  // Configurar fuente activa y calcular envoltura
  ctx.font = `${fontPreset.weightActive} ${activeSize}px ${fontPreset.family}`;
  const activeWrapped = wrapText(ctx, activeLine.text, maxTextWidth).slice(0, 3);
  const activeBlockHeight = activeWrapped.length * lineGap;

  // Dibujar línea activa con la animación elegida (sin shadowBlur / halo)
  drawAnimatedActiveLines(
    ctx,
    width,
    centerY,
    activeWrapped,
    lineGap,
    activeSize,
    animationId,
    timing,
    isBeforeStart,
    activeLine.isInstrumental
  );

  // Línea anterior (arriba, opacidad sutil)
  if (activeIdx > 0) {
    const prevLine = lyrics[activeIdx - 1];
    ctx.save();
    ctx.font = `${fontPreset.weightSecondary} ${secondarySize}px ${fontPreset.family}`;
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = prevLine.isInstrumental ? '#00E5FF' : '#FFFFFF';
    const prevWrapped = wrapText(ctx, prevLine.text, maxTextWidth).slice(-2);
    const prevGap = Math.round(secondarySize * 1.28);
    const prevBottomY = centerY - activeBlockHeight / 2 - prevGap * 1.05;
    prevWrapped.reverse().forEach((txt, i) => {
      ctx.fillText(txt, width / 2, prevBottomY - i * prevGap);
    });
    ctx.restore();
  }

  // Próxima línea (abajo, 42% opacidad)
  const nextIdx = displayIdx + 1;
  if (nextIdx < lyrics.length) {
    const nextLine = lyrics[nextIdx];
    ctx.save();
    ctx.font = `${fontPreset.weightSecondary} ${secondarySize}px ${fontPreset.family}`;
    ctx.globalAlpha = isBeforeStart ? 0.22 : 0.42;
    ctx.fillStyle = nextLine.isInstrumental ? '#00E5FF' : '#FFFFFF';
    const nextWrapped = wrapText(ctx, nextLine.text, maxTextWidth).slice(0, 2);
    const nextGap = Math.round(secondarySize * 1.28);
    const nextTopY = centerY + activeBlockHeight / 2 + nextGap * 1.05;
    nextWrapped.forEach((txt, i) => {
      ctx.fillText(txt, width / 2, nextTopY + i * nextGap);
    });
    ctx.restore();

    // Segunda línea siguiente (+2) en formato vertical/cuadrado
    if (height >= width && nextIdx + 1 < lyrics.length) {
      const farLine = lyrics[nextIdx + 1];
      ctx.save();
      ctx.font = `${fontPreset.weightSecondary} ${Math.round(secondarySize * 0.88)}px ${fontPreset.family}`;
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = '#FFFFFF';
      const farText = wrapText(ctx, farLine.text, maxTextWidth)[0];
      ctx.fillText(farText, width / 2, nextTopY + nextWrapped.length * nextGap + nextGap * 0.65);
      ctx.restore();
    }
  }
}

/**
 * Busca la mejor configuración H.264 soportada por VideoEncoder para 1080p HD.
 */
async function findVideoEncoderConfig(width, height, fps) {
  const codecs = [
    'avc1.64002a', // High L4.2 (1080p)
    'avc1.4d002a', // Main L4.2 (1080p)
    'avc1.42002a', // Baseline L4.2 (1080p)
    'avc1.4d0028', // Main L4.0
    'avc1.420028', // Baseline L4.0
    'avc1.42001f'  // Baseline L3.1
  ];
  const hwModes = ['prefer-hardware', 'no-preference'];

  for (const hardwareAcceleration of hwModes) {
    for (const codec of codecs) {
      const config = {
        codec,
        width,
        height,
        bitrate: 5_000_000, // 5 Mbps nítido para letra HD 1080p sobre negro puro
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' }
      };
      try {
        const res = await VideoEncoder.isConfigSupported(config);
        if (res.supported) return res.config || config;
      } catch (_) {}
    }
  }
  return null;
}

/**
 * Busca la mejor configuración de audio soportada por AudioEncoder para MP4 (AAC u Opus).
 */
async function findAudioEncoderConfig(sampleRate, numberOfChannels) {
  const candidates = [
    { codec: 'mp4a.40.2', muxCodec: 'aac', sampleRate, numberOfChannels, bitrate: 128_000 },
    { codec: 'mp4a.40.2', muxCodec: 'aac', sampleRate: 48000, numberOfChannels, bitrate: 128_000 },
    { codec: 'mp4a.40.2', muxCodec: 'aac', sampleRate: 44100, numberOfChannels, bitrate: 128_000 },
    { codec: 'opus', muxCodec: 'opus', sampleRate: 48000, numberOfChannels, bitrate: 128_000 }
  ];

  for (const cand of candidates) {
    const config = {
      codec: cand.codec,
      sampleRate: cand.sampleRate,
      numberOfChannels: cand.numberOfChannels,
      bitrate: cand.bitrate
    };
    try {
      const res = await AudioEncoder.isConfigSupported(config);
      if (res.supported) {
        return { encoderConfig: res.config || config, muxCodec: cand.muxCodec };
      }
    } catch (_) {}
  }
  return null;
}

async function resampleAudioBuffer(buffer, targetSampleRate) {
  if (buffer.sampleRate === targetSampleRate) return buffer;
  const duration = buffer.duration;
  const frameCount = Math.max(1, Math.ceil(duration * targetSampleRate));
  const offline = new OfflineAudioContext(buffer.numberOfChannels, frameCount, targetSampleRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  return offline.startRendering();
}

/**
 * Controlador de exportación HD ultrarrápido con fallback automático.
 */
export class VideoExporter {
  constructor() {
    this.isExporting = false;
    this.cancelled = false;
    this.recorder = null;
    this.rafId = null;
  }

  /**
   * Dibuja un fotograma de vista previa HD en el canvas según el recorte, fuente y animación.
   */
  previewFrame(canvas, song, time, startTime, endTime, aspectRatio, isKaraokeAudio, styleOptions = {}) {
    const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
    if (canvas.width !== preset.width || canvas.height !== preset.height) {
      canvas.width = preset.width;
      canvas.height = preset.height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    renderKaraokeFrame(ctx, canvas.width, canvas.height, song, time, startTime, endTime, isKaraokeAudio, styleOptions);
  }

  /**
   * Exporta el segmento recortado [startTime, endTime] en HD.
   */
  async exportClip(options) {
    if (this.isExporting) {
      throw new Error('Ya hay una exportación en curso.');
    }

    await ensureFontLoaded(options.fontId);

    if (hasWebCodecsSupport() && options.song?.audioBlob) {
      try {
        return await this._exportFastWebCodecs(options);
      } catch (err) {
        if (this.cancelled) return null;
        console.warn('WebCodecs no disponible o falló, usando fallback MediaRecorder:', err);
      }
    }

    return await this._exportFallbackMediaRecorder(options);
  }

  async _exportFastWebCodecs({
    canvas,
    engine,
    song,
    startTime,
    endTime,
    aspectRatio = '9:16',
    useKaraokeAudio = true,
    fontId = 'modern',
    animationId = 'slideUp',
    onProgress
  }) {
    const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
    const width = preset.width;
    const height = preset.height;
    const fps = 24;
    const styleOptions = { fontId, animationId };

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });

    const videoConfig = await findVideoEncoderConfig(width, height, fps);
    if (!videoConfig) {
      throw new Error('Sin soporte de VideoEncoder H.264 1080p en este dispositivo.');
    }

    this.isExporting = true;
    this.cancelled = false;

    const report = (pct, label) => {
      if (typeof onProgress === 'function') onProgress(pct, label);
    };

    let videoEncoder = null;
    let audioEncoder = null;

    try {
      const startedAt = performance.now();
      report(3, 'Procesando audio offline...');

      let audioBuffer = await engine.renderProcessedAudioBuffer(
        song.audioBlob,
        startTime,
        endTime,
        useKaraokeAudio,
        engine.vocalIntensity
      );
      if (this.cancelled) return null;

      const audioConfigMatch = await findAudioEncoderConfig(audioBuffer.sampleRate, 2);
      if (!audioConfigMatch) {
        throw new Error('Sin soporte de AudioEncoder AAC/Opus en este dispositivo.');
      }

      if (audioBuffer.sampleRate !== audioConfigMatch.encoderConfig.sampleRate) {
        report(7, 'Ajustando frecuencia de audio...');
        audioBuffer = await resampleAudioBuffer(audioBuffer, audioConfigMatch.encoderConfig.sampleRate);
      }
      if (this.cancelled) return null;

      const clipDuration = Math.max(0.5, audioBuffer.duration);
      const totalFrames = Math.max(1, Math.ceil(clipDuration * fps));
      const frameDurationUs = Math.round(1_000_000 / fps);

      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: 'avc', width, height },
        audio: {
          codec: audioConfigMatch.muxCodec,
          numberOfChannels: 2,
          sampleRate: audioConfigMatch.encoderConfig.sampleRate
        },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset'
      });

      let encoderError = null;

      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => { encoderError = e; }
      });
      videoEncoder.configure(videoConfig);

      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => { encoderError = e; }
      });
      audioEncoder.configure(audioConfigMatch.encoderConfig);

      report(10, 'Codificando audio HD...');
      const sampleRate = audioBuffer.sampleRate;
      const totalSamples = audioBuffer.length;
      const chunkSamples = 4096;
      const leftData = audioBuffer.getChannelData(0);
      const rightData = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : leftData;

      for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
        if (this.cancelled || encoderError) break;
        const size = Math.min(chunkSamples, totalSamples - offset);
        const planar = new Float32Array(size * 2);
        planar.set(leftData.subarray(offset, offset + size), 0);
        planar.set(rightData.subarray(offset, offset + size), size);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: size,
          numberOfChannels: 2,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar
        });
        audioEncoder.encode(audioData);
        audioData.close();

        if (audioEncoder.encodeQueueSize > 16) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (this.cancelled) return null;
      if (encoderError) throw encoderError;

      const keyFrameInterval = fps * 2;
      for (let i = 0; i < totalFrames; i++) {
        if (this.cancelled || encoderError) break;

        const simTime = startTime + Math.min(clipDuration, i / fps);
        renderKaraokeFrame(ctx, width, height, song, simTime, startTime, startTime + clipDuration, useKaraokeAudio, styleOptions);

        const frame = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs
        });

        videoEncoder.encode(frame, { keyFrame: i % keyFrameInterval === 0 });
        frame.close();

        if (videoEncoder.encodeQueueSize > 8) {
          while (videoEncoder.encodeQueueSize > 4 && !this.cancelled && !encoderError) {
            await new Promise((r) => setTimeout(r, 4));
          }
        } else if (i % 6 === 0) {
          const pct = 12 + (i / totalFrames) * 82;
          report(pct, `Generando HD (${i + 1}/${totalFrames} cuadros)`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (this.cancelled) return null;
      if (encoderError) throw encoderError;

      report(96, 'Finalizando archivo MP4 HD...');
      await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
      muxer.finalize();

      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      const blob = new Blob([target.buffer], { type: 'video/mp4' });
      report(100, `¡Completado en ${elapsedSec}s!`);

      return {
        blob,
        mimeType: 'video/mp4',
        extension: 'mp4',
        isMp4: true,
        isFast: true,
        duration: clipDuration,
        sizeBytes: blob.size,
        elapsedSec: Number(elapsedSec)
      };
    } finally {
      try {
        if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close();
      } catch (_) {}
      try {
        if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
      } catch (_) {}
      this.isExporting = false;
    }
  }

  async _exportFallbackMediaRecorder({
    canvas,
    engine,
    song,
    startTime,
    endTime,
    aspectRatio = '9:16',
    useKaraokeAudio = true,
    fontId = 'modern',
    animationId = 'slideUp',
    onProgress
  }) {
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      throw new Error('Tu navegador no soporta la exportación de video.');
    }

    const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
    const styleOptions = { fontId, animationId };
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext('2d', { alpha: false });

    const format = pickSupportedVideoMimeType();
    this.isExporting = true;
    this.cancelled = false;

    const prevRate = engine.playbackRate;
    const prevKaraoke = engine.karaokeEnabled;
    const prevTime = engine.getCurrentTime();
    const prevPlaying = engine.isPlaying();

    const clipDuration = Math.max(0.5, endTime - startTime);

    try {
      await engine.unlockContext();
      engine.pause();
      engine.setPlaybackRate(1.0);
      engine.setKaraokeEnabled(useKaraokeAudio);

      await seekAndWait(engine.audio, startTime);
      renderKaraokeFrame(ctx, canvas.width, canvas.height, song, startTime, startTime, endTime, useKaraokeAudio, styleOptions);

      const canvasStream = canvas.captureStream(30);
      const audioStream = engine.getCaptureStream();
      const combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioStream.getAudioTracks()
      ]);

      const chunks = [];
      const recorderOptions = {
        videoBitsPerSecond: 5_000_000,
        audioBitsPerSecond: 128_000
      };
      if (format.mimeType && !format.isFast) {
        recorderOptions.mimeType = format.mimeType;
      }

      const recorder = new MediaRecorder(combinedStream, recorderOptions);
      this.recorder = recorder;

      const resultPromise = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) chunks.push(event.data);
        };
        recorder.onerror = (event) => {
          reject(event.error || new Error('Error durante la grabación del video.'));
        };
        recorder.onstop = () => {
          if (this.cancelled) {
            resolve(null);
            return;
          }
          const finalMime = recorder.mimeType || 'video/webm';
          const isMp4 = finalMime.includes('mp4');
          const blob = new Blob(chunks, { type: finalMime });
          resolve({
            blob,
            mimeType: finalMime,
            extension: isMp4 ? 'mp4' : 'webm',
            isMp4,
            isFast: false,
            duration: clipDuration,
            sizeBytes: blob.size
          });
        };
      });

      recorder.start(250);
      await engine.audio.play();

      const stopRecording = () => {
        if (this.rafId) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        engine.pause();
        if (recorder.state !== 'inactive') recorder.stop();
        canvasStream.getVideoTracks().forEach((t) => t.stop());
      };

      const renderLoop = () => {
        if (this.cancelled) {
          stopRecording();
          return;
        }
        const current = engine.getCurrentTime();
        renderKaraokeFrame(ctx, canvas.width, canvas.height, song, current, startTime, endTime, useKaraokeAudio, styleOptions);

        const elapsed = Math.max(0, Math.min(clipDuration, current - startTime));
        const pct = Math.max(0, Math.min(100, (elapsed / clipDuration) * 100));
        if (typeof onProgress === 'function') {
          onProgress(pct, `Grabando ${formatTime(elapsed, false)} / ${formatTime(clipDuration, false)}`);
        }

        if (current >= endTime - 0.03 || engine.audio.ended) {
          if (typeof onProgress === 'function') onProgress(100, 'Finalizando...');
          stopRecording();
          return;
        }
        this.rafId = requestAnimationFrame(renderLoop);
      };

      this.rafId = requestAnimationFrame(renderLoop);
      return await resultPromise;
    } finally {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.recorder = null;
      this.isExporting = false;
      engine.pause();
      engine.setPlaybackRate(prevRate);
      engine.setKaraokeEnabled(prevKaraoke);
      engine.seek(prevTime);
      if (prevPlaying && !this.cancelled) {
        engine.play().catch(() => {});
      }
    }
  }

  cancel() {
    this.cancelled = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch (_) {}
    }
  }
}

function seekAndWait(audioEl, targetTime) {
  return new Promise((resolve) => {
    const safeTarget = Math.max(0, targetTime);
    if (Math.abs((audioEl.currentTime || 0) - safeTarget) < 0.04) {
      resolve();
      return;
    }
    const onSeeked = () => {
      audioEl.removeEventListener('seeked', onSeeked);
      resolve();
    };
    audioEl.addEventListener('seeked', onSeeked, { once: true });
    audioEl.currentTime = safeTarget;
    setTimeout(() => {
      audioEl.removeEventListener('seeked', onSeeked);
      resolve();
    }, 350);
  });
}
