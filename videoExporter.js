/**
 * videoExporter.js
 * Exportador de video karaoke (MP4 / WebM fallback) 100% nativo y offline
 * usando Canvas 2D + captureStream + Web Audio MediaStreamDestination + MediaRecorder.
 * Incluye vista previa de fotogramas y recorte por rango [startTime, endTime].
 */

import { findActiveLineIndex, formatTime } from './syncManager.js';

export const ASPECT_PRESETS = {
  '9:16': { width: 720, height: 1280, label: 'Vertical 9:16' },
  '16:9': { width: 1280, height: 720, label: 'Horizontal 16:9' },
  '1:1': { width: 720, height: 720, label: 'Cuadrado 1:1' }
};

/**
 * Detecta el mejor formato de video soportado por el navegador, priorizando MP4 (H.264 + AAC).
 * @returns {{ mimeType: string, extension: string, isMp4: boolean }}
 */
export function pickSupportedVideoMimeType() {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', extension: 'mp4', isMp4: false };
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
      return item;
    }
  }

  return { mimeType: '', extension: 'webm', isMp4: false };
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
 * Dibuja un rectángulo con esquinas redondeadas compatible con navegadores antiguos.
 */
function drawRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renderiza un fotograma completo del reproductor karaoke en el canvas indicado.
 */
export function renderKaraokeFrame(ctx, width, height, song, currentTime, startTime, endTime, isKaraokeAudio) {
  const isPortrait = height > width;
  const minSide = Math.min(width, height);
  const padX = Math.round(width * 0.08);
  const maxTextWidth = width - padX * 2;

  // Fondo AMOLED negro puro
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  // Resplandor radial sutil en cian eléctrico
  const glow = ctx.createRadialGradient(
    width / 2,
    height * 0.5,
    minSide * 0.05,
    width / 2,
    height * 0.5,
    minSide * 0.65
  );
  glow.addColorStop(0, 'rgba(0, 229, 255, 0.11)');
  glow.addColorStop(0.55, 'rgba(0, 229, 255, 0.03)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Encabezado: Título, artista y etiqueta de modo
  const topY = Math.round(height * (isPortrait ? 0.07 : 0.08));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleSize = Math.round(minSide * 0.044);
  ctx.font = `700 ${titleSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  const titleLines = wrapText(ctx, song?.title || 'Karaoke Studio', maxTextWidth);
  ctx.fillText(titleLines[0], width / 2, topY);

  const artistSize = Math.round(minSide * 0.028);
  ctx.font = `500 ${artistSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillStyle = '#9A9A9A';
  ctx.fillText(song?.artist || 'Artista desconocido', width / 2, topY + titleSize * 1.15);

  // Pill de modo (KARAOKE / ORIGINAL)
  const pillText = isKaraokeAudio ? 'KARAOKE' : 'ORIGINAL';
  const pillFontSize = Math.round(minSide * 0.022);
  ctx.font = `700 ${pillFontSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const pillW = ctx.measureText(pillText).width + 28;
  const pillH = Math.round(pillFontSize * 1.85);
  const pillX = (width - pillW) / 2;
  const pillY = topY + titleSize * 1.75;

  drawRoundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = isKaraokeAudio ? 'rgba(0, 229, 255, 0.16)' : 'rgba(255, 255, 255, 0.1)';
  ctx.fill();
  ctx.strokeStyle = isKaraokeAudio ? 'rgba(0, 229, 255, 0.55)' : 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = isKaraokeAudio ? '#00E5FF' : '#FFFFFF';
  ctx.fillText(pillText, width / 2, pillY + pillH / 2 + 1);

  // Letras sincronizadas centradas verticalmente
  const lyrics = Array.isArray(song?.lyrics) ? song.lyrics : [];
  const centerY = height * 0.51;

  if (lyrics.length === 0) {
    ctx.font = `600 ${Math.round(minSide * 0.045)}px Inter, sans-serif`;
    ctx.fillStyle = '#9A9A9A';
    ctx.fillText(song?.title || '♪', width / 2, centerY);
  } else {
    const activeIdx = findActiveLineIndex(lyrics, currentTime);
    const activeSize = Math.round(minSide * (isPortrait ? 0.068 : 0.064));
    const secondarySize = Math.round(activeSize * 0.68);
    const lineGap = Math.round(activeSize * 1.25);

    // Línea activa (centro)
    const displayIdx = activeIdx >= 0 ? activeIdx : 0;
    const isBeforeStart = activeIdx === -1;
    const activeLine = lyrics[displayIdx];

    ctx.save();
    ctx.font = `800 ${activeSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const activeWrapped = wrapText(ctx, activeLine.text, maxTextWidth).slice(0, 3);
    const activeBlockHeight = activeWrapped.length * lineGap;
    const activeStartY = centerY - activeBlockHeight / 2 + lineGap / 2;

    if (isBeforeStart) {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = '#FFFFFF';
    } else if (activeLine.isInstrumental) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#00E5FF';
      ctx.shadowColor = 'rgba(0, 229, 255, 0.45)';
      ctx.shadowBlur = 22;
    } else {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = 'rgba(0, 229, 255, 0.32)';
      ctx.shadowBlur = 22;
    }

    activeWrapped.forEach((txt, i) => {
      ctx.fillText(txt, width / 2, activeStartY + i * lineGap);
    });
    ctx.restore();

    // Línea anterior (arriba, atenuada)
    if (activeIdx > 0) {
      const prevLine = lyrics[activeIdx - 1];
      ctx.save();
      ctx.font = `600 ${secondarySize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = prevLine.isInstrumental ? '#00E5FF' : '#FFFFFF';
      const prevWrapped = wrapText(ctx, prevLine.text, maxTextWidth).slice(-2);
      const prevGap = Math.round(secondarySize * 1.28);
      const prevBottomY = centerY - activeBlockHeight / 2 - prevGap * 0.9;
      prevWrapped.reverse().forEach((txt, i) => {
        ctx.fillText(txt, width / 2, prevBottomY - i * prevGap);
      });
      ctx.restore();
    }

    // Próxima línea (abajo, 45% opacidad)
    const nextIdx = displayIdx + 1;
    if (nextIdx < lyrics.length) {
      const nextLine = lyrics[nextIdx];
      ctx.save();
      ctx.font = `600 ${secondarySize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.globalAlpha = isBeforeStart ? 0.22 : 0.45;
      ctx.fillStyle = nextLine.isInstrumental ? '#00E5FF' : '#FFFFFF';
      const nextWrapped = wrapText(ctx, nextLine.text, maxTextWidth).slice(0, 2);
      const nextGap = Math.round(secondarySize * 1.28);
      const nextTopY = centerY + activeBlockHeight / 2 + nextGap * 0.9;
      nextWrapped.forEach((txt, i) => {
        ctx.fillText(txt, width / 2, nextTopY + i * nextGap);
      });
      ctx.restore();

      // Línea posterior (+2, 18% opacidad en vertical/cuadrado)
      if (height >= width && nextIdx + 1 < lyrics.length) {
        const farLine = lyrics[nextIdx + 1];
        ctx.save();
        ctx.font = `600 ${Math.round(secondarySize * 0.9)}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = '#FFFFFF';
        const farText = wrapText(ctx, farLine.text, maxTextWidth)[0];
        ctx.fillText(farText, width / 2, nextTopY + nextWrapped.length * nextGap + nextGap * 0.55);
        ctx.restore();
      }
    }
  }

  // Barra de progreso inferior relativa al recorte
  const clipDuration = Math.max(0.01, endTime - startTime);
  const clipElapsed = Math.max(0, Math.min(clipDuration, currentTime - startTime));
  const progress = clipElapsed / clipDuration;

  const barY = Math.round(height * (isPortrait ? 0.89 : 0.87));
  const barW = width - padX * 2;
  const barH = Math.max(6, Math.round(minSide * 0.01));

  drawRoundRect(ctx, padX, barY, barW, barH, barH / 2);
  ctx.fillStyle = '#222222';
  ctx.fill();

  const fillW = Math.max(barH, barW * progress);
  drawRoundRect(ctx, padX, barY, fillW, barH, barH / 2);
  ctx.fillStyle = '#00E5FF';
  ctx.fill();

  // Tiempos del clip
  const timeSize = Math.round(minSide * 0.025);
  ctx.font = `600 ${timeSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillStyle = '#9A9A9A';
  ctx.textAlign = 'left';
  ctx.fillText(formatTime(clipElapsed, false), padX, barY + barH + timeSize * 1.15);

  ctx.textAlign = 'right';
  ctx.fillText(formatTime(clipDuration, false), padX + barW, barY + barH + timeSize * 1.15);

  // Marca sutil inferior
  ctx.textAlign = 'center';
  ctx.font = `600 ${Math.round(minSide * 0.022)}px Inter, sans-serif`;
  ctx.fillStyle = '#4A4A4A';
  ctx.fillText('Karaoke Studio PWA', width / 2, barY + barH + timeSize * 1.15);
}

/**
 * Controlador de exportación de video con soporte de cancelación limpia.
 */
export class VideoExporter {
  constructor() {
    this.isExporting = false;
    this.cancelled = false;
    this.recorder = null;
    this.rafId = null;
    this.previewTimer = null;
  }

  /**
   * Dibuja un fotograma de vista previa en el canvas según el recorte seleccionado.
   */
  previewFrame(canvas, song, time, startTime, endTime, aspectRatio, isKaraokeAudio) {
    const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
    if (canvas.width !== preset.width || canvas.height !== preset.height) {
      canvas.width = preset.width;
      canvas.height = preset.height;
    }
    const ctx = canvas.getContext('2d');
    renderKaraokeFrame(ctx, canvas.width, canvas.height, song, time, startTime, endTime, isKaraokeAudio);
  }

  /**
   * Graba en tiempo real el segmento recortado [startTime, endTime] y devuelve el Blob de video.
   */
  async exportClip({
    canvas,
    engine,
    song,
    startTime,
    endTime,
    aspectRatio = '9:16',
    useKaraokeAudio = true,
    onProgress
  }) {
    if (this.isExporting) {
      throw new Error('Ya hay una exportación en curso.');
    }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      throw new Error('Tu navegador no soporta la grabación de video desde Canvas.');
    }

    const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext('2d');

    const format = pickSupportedVideoMimeType();
    this.isExporting = true;
    this.cancelled = false;

    // Guardar estado previo del motor de audio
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

      // Posicionar en el inicio del recorte y esperar a que el elemento audio termine de saltar
      await seekAndWait(engine.audio, startTime);

      // Dibujar el primer frame antes de iniciar la captura
      renderKaraokeFrame(ctx, canvas.width, canvas.height, song, startTime, startTime, endTime, useKaraokeAudio);

      const canvasStream = canvas.captureStream(30);
      const audioStream = engine.getCaptureStream();
      const combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioStream.getAudioTracks()
      ]);

      const chunks = [];
      const recorderOptions = {
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 128_000
      };
      if (format.mimeType) {
        recorderOptions.mimeType = format.mimeType;
      }

      const recorder = new MediaRecorder(combinedStream, recorderOptions);
      this.recorder = recorder;

      const resultPromise = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            chunks.push(event.data);
          }
        };

        recorder.onerror = (event) => {
          reject(event.error || new Error('Error durante la grabación del video.'));
        };

        recorder.onstop = () => {
          if (this.cancelled) {
            resolve(null);
            return;
          }
          const finalMime = recorder.mimeType || format.mimeType || 'video/webm';
          const isMp4 = finalMime.includes('mp4');
          const blob = new Blob(chunks, { type: finalMime });
          resolve({
            blob,
            mimeType: finalMime,
            extension: isMp4 ? 'mp4' : 'webm',
            isMp4,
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
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        canvasStream.getVideoTracks().forEach((t) => t.stop());
      };

      const renderLoop = () => {
        if (this.cancelled) {
          stopRecording();
          return;
        }

        const current = engine.getCurrentTime();
        renderKaraokeFrame(ctx, canvas.width, canvas.height, song, current, startTime, endTime, useKaraokeAudio);

        const pct = Math.max(0, Math.min(100, ((current - startTime) / clipDuration) * 100));
        if (typeof onProgress === 'function') {
          onProgress(pct, Math.max(0, Math.min(clipDuration, current - startTime)), clipDuration);
        }

        if (current >= endTime - 0.03 || engine.audio.ended) {
          if (typeof onProgress === 'function') {
            onProgress(100, clipDuration, clipDuration);
          }
          stopRecording();
          return;
        }

        this.rafId = requestAnimationFrame(renderLoop);
      };

      this.rafId = requestAnimationFrame(renderLoop);

      const exported = await resultPromise;
      return exported;
    } finally {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.recorder = null;
      this.isExporting = false;

      // Restaurar estado original del reproductor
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
    // Fallback de seguridad en caso de navegadores que tarden en disparar 'seeked'
    setTimeout(() => {
      audioEl.removeEventListener('seeked', onSeeked);
      resolve();
    }, 350);
  });
}
