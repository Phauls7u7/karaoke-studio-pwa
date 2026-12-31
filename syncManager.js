/**
 * syncManager.js
 * Utilidades para procesamiento de letras, sincronización manual (Tap-to-Sync)
 * e importación/exportación de archivos estándar .lrc.
 */

import { generateId } from './db.js';

export const INSTRUMENTAL_LABEL = '[ ♪ Instrumental ♪ ]';

/**
 * Convierte texto plano pegado por el usuario en un arreglo estructurado de líneas.
 * Conserva marcadores de pausa como [Instrumental].
 * @param {string} rawText
 * @returns {Array<{id: string, text: string, time: number|null, isInstrumental: boolean}>}
 */
export function parseLyricsText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text) => ({
      id: generateId('line'),
      text,
      time: null,
      isInstrumental: isInstrumentalLine(text)
    }));
}

/**
 * Detecta si una línea corresponde a una pausa instrumental.
 * @param {string} text
 * @returns {boolean}
 */
export function isInstrumentalLine(text) {
  return /\[.*(instrumental|pausa|solo|♪).*\]/i.test(text.trim());
}

/**
 * Crea un nuevo objeto de línea instrumental.
 * @param {number|null} time
 */
export function createInstrumentalLine(time = null) {
  return {
    id: generateId('inst'),
    text: INSTRUMENTAL_LABEL,
    time: time !== null ? roundTime(time) : null,
    isInstrumental: true
  };
}

/**
 * Formatea segundos en mm:ss o mm:ss.xx
 * @param {number} seconds
 * @param {boolean} withHundredths
 * @returns {string}
 */
export function formatTime(seconds, withHundredths = false) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return withHundredths ? '00:00.00' : '00:00';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  if (!withHundredths) return base;
  const hundredths = Math.floor((seconds - Math.floor(seconds)) * 100);
  return `${base}.${String(hundredths).padStart(2, '0')}`;
}

/**
 * Parsea una cadena de tiempo escrita por el usuario (ej. "01:23.45", "1:23", o "83.45").
 * @param {string} input
 * @returns {number|null}
 */
export function parseTimeInput(input) {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().replace(',', '.');
  if (!cleaned) return null;

  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    return roundTime(Math.max(0, parseFloat(cleaned)));
  }

  const match = cleaned.match(/^(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;

  const minutes = parseInt(match[1], 10);
  const seconds = parseInt(match[2], 10);
  const fracStr = match[3] ? `0.${match[3]}` : '0';
  const total = minutes * 60 + seconds + parseFloat(fracStr);
  return Number.isFinite(total) ? roundTime(Math.max(0, total)) : null;
}

/**
 * Redondea un timestamp a 3 decimales (precisión de milisegundos).
 * @param {number} value
 * @returns {number}
 */
export function roundTime(value) {
  return Math.round(Math.max(0, value) * 1000) / 1000;
}

/**
 * Parsea un archivo .lrc estándar.
 * Soporta metadatos [ti:], [ar:] y múltiples marcas por línea.
 * @param {string} lrcContent
 * @returns {{title: string, artist: string, lyrics: Array<Object>}}
 */
export function parseLRC(lrcContent) {
  const result = {
    title: '',
    artist: '',
    lyrics: []
  };

  if (!lrcContent || typeof lrcContent !== 'string') return result;

  const lines = lrcContent
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const timeTagRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const parsedEntries = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const titleMatch = line.match(/^\[ti:\s*(.+?)\s*\]$/i);
    if (titleMatch) {
      result.title = titleMatch[1];
      continue;
    }

    const artistMatch = line.match(/^\[ar:\s*(.+?)\s*\]$/i);
    if (artistMatch) {
      result.artist = artistMatch[1];
      continue;
    }

    // Ignorar otras etiquetas de metadatos como [al:], [by:], [offset:]
    if (/^\[[a-z]+:.*\]$/i.test(line)) continue;

    const matches = [...line.matchAll(timeTagRegex)];
    if (matches.length === 0) {
      parsedEntries.push({
        id: generateId('line'),
        text: line,
        time: null,
        isInstrumental: isInstrumentalLine(line)
      });
      continue;
    }

    const text = line.replace(timeTagRegex, '').trim() || INSTRUMENTAL_LABEL;
    for (const match of matches) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const fracRaw = match[3] || '0';
      const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
      const time = roundTime(mins * 60 + secs + frac);

      parsedEntries.push({
        id: generateId('line'),
        text,
        time,
        isInstrumental: isInstrumentalLine(text)
      });
    }
  }

  // Si todas o varias tienen timestamp, ordenar respetando el orden temporal
  const hasTimed = parsedEntries.some((entry) => entry.time !== null);
  if (hasTimed) {
    parsedEntries.sort((a, b) => {
      if (a.time === null && b.time === null) return 0;
      if (a.time === null) return 1;
      if (b.time === null) return -1;
      return a.time - b.time;
    });
  }

  result.lyrics = parsedEntries;
  return result;
}

/**
 * Exporta una canción en formato .lrc estándar listo para descargar.
 * @param {Object} song
 * @returns {string}
 */
export function exportLRC(song) {
  const header = [
    `[ti:${song.title || 'Sin título'}]`,
    `[ar:${song.artist || 'Artista desconocido'}]`,
    `[by:Karaoke Studio PWA]`,
    ''
  ];

  const lines = (song.lyrics || [])
    .filter((line) => line.time !== null && Number.isFinite(line.time))
    .sort((a, b) => a.time - b.time)
    .map((line) => `[${formatTime(line.time, true)}]${line.text}`);

  return [...header, ...lines].join('\n') + '\n';
}

/**
 * Devuelve el índice de la línea activa para un tiempo dado (optimizado para rAF).
 * @param {Array<Object>} lyrics
 * @param {number} currentTime
 * @returns {number} índice activo o -1 si aún no inicia la primera línea
 */
export function findActiveLineIndex(lyrics, currentTime) {
  if (!Array.isArray(lyrics) || lyrics.length === 0) return -1;

  let active = -1;
  for (let i = 0; i < lyrics.length; i++) {
    const t = lyrics[i].time;
    if (t !== null && Number.isFinite(t)) {
      if (t <= currentTime + 0.02) {
        active = i;
      } else {
        break;
      }
    }
  }
  return active;
}

/**
 * Calcula estadísticas de sincronización de una canción.
 * @param {Object} song
 * @returns {{total: number, synced: number, percent: number, isSynced: boolean}}
 */
export function getSyncStats(song) {
  const lyrics = Array.isArray(song?.lyrics) ? song.lyrics : [];
  const total = lyrics.length;
  const synced = lyrics.filter((l) => l.time !== null && Number.isFinite(l.time)).length;
  const percent = total > 0 ? Math.round((synced / total) * 100) : 0;
  return {
    total,
    synced,
    percent,
    isSynced: total > 0 && synced > 0
  };
}
