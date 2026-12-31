/**
 * app.js
 * Controlador principal de Karaoke Studio PWA.
 * Orquesta IndexedDB (db.js), Web Audio DSP (audioEngine.js) y sincronización/LRC (syncManager.js).
 */

import {
  getAllSongs,
  getSongById,
  saveSong,
  updateSongLyrics,
  deleteSong,
  generateId
} from './db.js';
import { AudioEngine } from './audioEngine.js';
import {
  parseLyricsText,
  parseLRC,
  exportLRC,
  formatTime,
  parseTimeInput,
  roundTime,
  findActiveLineIndex,
  getSyncStats,
  createInstrumentalLine,
  isInstrumentalLine
} from './syncManager.js';
import { VideoExporter, pickSupportedVideoMimeType, ensureFontLoaded } from './videoExporter.js';

// Estado global de la aplicación
const state = {
  songs: [],
  currentSong: null,
  activeTab: 'library', // 'library' | 'sync' | 'karaoke'
  targetSyncIndex: 0,
  editingSyncIndex: -1,
  lastActiveKaraokeIndex: -2,
  isKaraokeMode: false,
  vocalIntensity: 100,
  playbackRate: 1.0,
  isSeekingSync: false,
  isSeekingKaraoke: false,
  isFullscreen: false,
  pendingImportedLyrics: null, // Usado si el usuario importa un .lrc dentro del modal
  deferredInstallPrompt: null,
  rafId: null,
  toastTimer: null,
  // Estado de recorte y exportación de video
  exportAspect: '9:16',
  exportAudioMode: 'karaoke',
  exportFont: 'modern',
  exportAnim: 'slideUp',
  trimStart: 0,
  trimEnd: 0,
  isPreviewingTrim: false,
  exportedVideo: null,
  exportedVideoUrl: null
};

const engine = new AudioEngine();
const exporter = new VideoExporter();

// Referencias del DOM
const el = {
  appShell: document.getElementById('app'),
  headerTitle: document.getElementById('headerTitle'),
  headerSubtitle: document.getElementById('headerSubtitle'),
  btnInstallPwa: document.getElementById('btnInstallPwa'),
  btnOpenNewSong: document.getElementById('btnOpenNewSong'),
  btnEmptyAdd: document.getElementById('btnEmptyAdd'),

  views: {
    library: document.getElementById('viewLibrary'),
    sync: document.getElementById('viewSync'),
    karaoke: document.getElementById('viewKaraoke')
  },
  navButtons: document.querySelectorAll('.nav-btn'),

  // Biblioteca
  quickImportLrc: document.getElementById('quickImportLrc'),
  songList: document.getElementById('songList'),
  libraryEmpty: document.getElementById('libraryEmpty'),

  // Sync Studio
  syncEmptyState: document.getElementById('syncEmptyState'),
  syncWorkspace: document.getElementById('syncWorkspace'),
  syncCurrentTime: document.getElementById('syncCurrentTime'),
  syncDuration: document.getElementById('syncDuration'),
  syncSeekBar: document.getElementById('syncSeekBar'),
  syncBtnBack5: document.getElementById('syncBtnBack5'),
  syncBtnPlay: document.getElementById('syncBtnPlay'),
  syncBtnFwd5: document.getElementById('syncBtnFwd5'),
  syncProgressBadge: document.getElementById('syncProgressBadge'),
  syncExportLrc: document.getElementById('syncExportLrc'),
  syncLyricsList: document.getElementById('syncLyricsList'),
  btnUndoSync: document.getElementById('btnUndoSync'),
  btnInsertInstrumental: document.getElementById('btnInsertInstrumental'),
  btnMarkLine: document.getElementById('btnMarkLine'),
  markTargetPreview: document.getElementById('markTargetPreview'),

  // Karaoke
  karaokeEmptyState: document.getElementById('karaokeEmptyState'),
  karaokeStage: document.getElementById('karaokeStage'),
  btnOpenExport: document.getElementById('btnOpenExport'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  karaokeLyricsViewport: document.getElementById('karaokeLyricsViewport'),
  karaokeLyricsTrack: document.getElementById('karaokeLyricsTrack'),
  fullscreenFloatingControls: document.getElementById('fullscreenFloatingControls'),
  fsBtnKaraoke: document.getElementById('fsBtnKaraoke'),
  fsBtnPlay: document.getElementById('fsBtnPlay'),
  fsBtnExit: document.getElementById('fsBtnExit'),
  btnToggleKaraoke: document.getElementById('btnToggleKaraoke'),
  intensityValue: document.getElementById('intensityValue'),
  vocalIntensitySlider: document.getElementById('vocalIntensitySlider'),
  karaokeCurrentTime: document.getElementById('karaokeCurrentTime'),
  karaokeDuration: document.getElementById('karaokeDuration'),
  karaokeSeekBar: document.getElementById('karaokeSeekBar'),
  karaokeBtnBack5: document.getElementById('karaokeBtnBack5'),
  karaokeBtnPlay: document.getElementById('karaokeBtnPlay'),
  karaokeBtnFwd5: document.getElementById('karaokeBtnFwd5'),

  // Speed buttons (presentes en Sync y Karaoke)
  speedButtons: document.querySelectorAll('.speed-btn'),

  // Modal Canción
  songModal: document.getElementById('songModal'),
  modalTitle: document.getElementById('modalTitle'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  btnCancelModal: document.getElementById('btnCancelModal'),
  songForm: document.getElementById('songForm'),
  editingSongId: document.getElementById('editingSongId'),
  inputAudioFile: document.getElementById('inputAudioFile'),
  audioFileHint: document.getElementById('audioFileHint'),
  inputTitle: document.getElementById('inputTitle'),
  inputArtist: document.getElementById('inputArtist'),
  inputLyrics: document.getElementById('inputLyrics'),
  inputLrcFile: document.getElementById('inputLrcFile'),
  btnSaveSong: document.getElementById('btnSaveSong'),

  // Modal Exportar MP4 + Recorte
  exportModal: document.getElementById('exportModal'),
  btnCloseExportModal: document.getElementById('btnCloseExportModal'),
  exportPreviewCanvas: document.getElementById('exportPreviewCanvas'),
  exportResultVideo: document.getElementById('exportResultVideo'),
  exportConfigPanel: document.getElementById('exportConfigPanel'),
  aspectButtons: document.querySelectorAll('[data-aspect]'),
  exportAudioButtons: document.querySelectorAll('[data-export-audio]'),
  exportFontSelect: document.getElementById('exportFontSelect'),
  exportAnimSelect: document.getElementById('exportAnimSelect'),
  trimDurationBadge: document.getElementById('trimDurationBadge'),
  trimStartRange: document.getElementById('trimStartRange'),
  trimEndRange: document.getElementById('trimEndRange'),
  trimStartLabel: document.getElementById('trimStartLabel'),
  trimEndLabel: document.getElementById('trimEndLabel'),
  btnSetTrimStart: document.getElementById('btnSetTrimStart'),
  btnSetTrimEnd: document.getElementById('btnSetTrimEnd'),
  btnResetTrim: document.getElementById('btnResetTrim'),
  btnPreviewTrim: document.getElementById('btnPreviewTrim'),
  exportFormatHint: document.getElementById('exportFormatHint'),
  exportProgressBox: document.getElementById('exportProgressBox'),
  exportProgressLabel: document.getElementById('exportProgressLabel'),
  exportProgressPercent: document.getElementById('exportProgressPercent'),
  exportProgressFill: document.getElementById('exportProgressFill'),
  exportReadyInfo: document.getElementById('exportReadyInfo'),
  exportFooterConfig: document.getElementById('exportFooterConfig'),
  exportFooterRecording: document.getElementById('exportFooterRecording'),
  exportFooterReady: document.getElementById('exportFooterReady'),
  btnCancelExportConfig: document.getElementById('btnCancelExportConfig'),
  btnStartExport: document.getElementById('btnStartExport'),
  btnAbortExport: document.getElementById('btnAbortExport'),
  btnEditTrimAgain: document.getElementById('btnEditTrimAgain'),
  btnDownloadExport: document.getElementById('btnDownloadExport'),

  toast: document.getElementById('toast')
};

/* =====================================================================
 * Inicialización
 * ===================================================================== */
async function init() {
  bindEvents();
  bindAudioCallbacks();
  registerServiceWorker();
  await refreshLibrary();
  startRenderLoop();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service Worker no registrado:', err);
    });
  }
}

function bindAudioCallbacks() {
  engine.onPlayStateChange = (isPlaying) => {
    updatePlayButtonsUI(isPlaying);
  };

  engine.onLoadedMetadata = (duration) => {
    el.syncDuration.textContent = formatTime(duration, false);
    el.karaokeDuration.textContent = formatTime(duration, false);
    el.syncSeekBar.max = duration || 100;
    el.karaokeSeekBar.max = duration || 100;

    if (state.currentSong && duration > 0 && (!state.currentSong.duration || Math.abs(state.currentSong.duration - duration) > 1)) {
      state.currentSong.duration = duration;
      saveSong(state.currentSong).catch(() => {});
    }
  };

  engine.onEnded = () => {
    updatePlayButtonsUI(false);
  };

  engine.onError = () => {
    showToast('Error al reproducir este archivo de audio.');
  };
}

function bindEvents() {
  // Navegación inferior
  el.navButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Botones auxiliares para ir a biblioteca desde estados vacíos
  document.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.goTab));
  });

  // PWA install prompt
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    el.btnInstallPwa.classList.remove('hidden');
  });

  el.btnInstallPwa.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    el.btnInstallPwa.classList.add('hidden');
  });

  // Liberación de ObjectURL al cerrar pestaña
  window.addEventListener('beforeunload', () => {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    engine.releaseCurrentUrl();
  });

  // Modal Nueva / Editar Canción
  el.btnOpenNewSong.addEventListener('click', () => openSongModal(null));
  el.btnEmptyAdd.addEventListener('click', () => openSongModal(null));
  el.btnCloseModal.addEventListener('click', closeSongModal);
  el.btnCancelModal.addEventListener('click', closeSongModal);
  el.songModal.addEventListener('click', (e) => {
    if (e.target === el.songModal) closeSongModal();
  });
  el.songForm.addEventListener('submit', handleSaveSong);

  // Autocompletar título/artista desde el nombre del archivo de audio
  el.inputAudioFile.addEventListener('change', () => {
    const file = el.inputAudioFile.files?.[0];
    if (!file) return;
    el.audioFileHint.textContent = `Seleccionado: ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
    if (!el.inputTitle.value.trim()) {
      const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[_]+/g, ' ').trim();
      const parts = baseName.split(/\s+-\s+/);
      if (parts.length >= 2) {
        el.inputArtist.value = el.inputArtist.value.trim() || parts[0].trim();
        el.inputTitle.value = parts.slice(1).join(' - ').trim();
      } else {
        el.inputTitle.value = baseName;
      }
    }
  });

  // Importar .lrc dentro del modal
  el.inputLrcFile.addEventListener('change', async () => {
    const file = el.inputLrcFile.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseLRC(text);
    if (parsed.lyrics.length === 0) {
      showToast('El archivo .lrc no contiene letras válidas.');
      el.inputLrcFile.value = '';
      return;
    }
    state.pendingImportedLyrics = parsed.lyrics;
    if (parsed.title && !el.inputTitle.value.trim()) el.inputTitle.value = parsed.title;
    if (parsed.artist && !el.inputArtist.value.trim()) el.inputArtist.value = parsed.artist;
    el.inputLyrics.value = parsed.lyrics.map((l) => l.text).join('\n');
    showToast(`Importadas ${parsed.lyrics.length} líneas con timestamps.`);
    el.inputLrcFile.value = '';
  });

  // Importar .lrc rápido a la canción actual desde Biblioteca
  el.quickImportLrc.addEventListener('change', async () => {
    const file = el.quickImportLrc.files?.[0];
    el.quickImportLrc.value = '';
    if (!file) return;
    if (!state.currentSong) {
      showToast('Primero selecciona o carga una canción.');
      return;
    }
    const text = await file.text();
    const parsed = parseLRC(text);
    if (parsed.lyrics.length === 0) {
      showToast('No se encontraron líneas válidas en el archivo .lrc.');
      return;
    }
    state.currentSong.lyrics = parsed.lyrics;
    await updateSongLyrics(state.currentSong.id, parsed.lyrics);
    await refreshLibrary();
    renderSyncStudio();
    renderKaraokeLyrics();
    showToast(`Sincronización .LRC aplicada a "${state.currentSong.title}".`);
  });

  // Controles de reproducción (Sync Studio)
  el.syncBtnPlay.addEventListener('click', handleTogglePlay);
  el.syncBtnBack5.addEventListener('click', () => engine.skip(-5));
  el.syncBtnFwd5.addEventListener('click', () => engine.skip(5));
  el.syncExportLrc.addEventListener('click', () => {
    if (state.currentSong) downloadLRC(state.currentSong);
  });

  el.syncSeekBar.addEventListener('pointerdown', () => { state.isSeekingSync = true; });
  el.syncSeekBar.addEventListener('pointerup', () => { state.isSeekingSync = false; });
  el.syncSeekBar.addEventListener('input', () => {
    const val = parseFloat(el.syncSeekBar.value);
    el.syncCurrentTime.textContent = formatTime(val, true);
    engine.seek(val);
  });

  // Botones Tap-to-Sync
  el.btnMarkLine.addEventListener('click', handleMarkCurrentLine);
  el.btnUndoSync.addEventListener('click', handleUndoSyncLine);
  el.btnInsertInstrumental.addEventListener('click', handleInsertInstrumental);

  // Atajo de teclado: Barra espaciadora en la vista Sincronizar
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (!el.songModal.classList.contains('hidden')) return;

    if (state.activeTab === 'sync' && state.currentSong) {
      e.preventDefault();
      handleMarkCurrentLine();
    } else if (state.activeTab === 'karaoke' && state.currentSong) {
      e.preventDefault();
      handleTogglePlay();
    }
  });

  // Controles de Karaoke
  el.karaokeBtnPlay.addEventListener('click', handleTogglePlay);
  el.fsBtnPlay.addEventListener('click', handleTogglePlay);
  el.karaokeBtnBack5.addEventListener('click', () => engine.skip(-5));
  el.karaokeBtnFwd5.addEventListener('click', () => engine.skip(5));

  el.karaokeSeekBar.addEventListener('pointerdown', () => { state.isSeekingKaraoke = true; });
  el.karaokeSeekBar.addEventListener('pointerup', () => { state.isSeekingKaraoke = false; });
  el.karaokeSeekBar.addEventListener('input', () => {
    const val = parseFloat(el.karaokeSeekBar.value);
    el.karaokeCurrentTime.textContent = formatTime(val, false);
    engine.seek(val);
    state.lastActiveKaraokeIndex = -2;
  });

  // Switch Original / Karaoke
  el.btnToggleKaraoke.addEventListener('click', () => setKaraokeMode(!state.isKaraokeMode));
  el.fsBtnKaraoke.addEventListener('click', () => setKaraokeMode(!state.isKaraokeMode));

  // Slider de intensidad vocal (0% a 100%)
  el.vocalIntensitySlider.addEventListener('input', () => {
    const val = parseInt(el.vocalIntensitySlider.value, 10);
    state.vocalIntensity = val;
    el.intensityValue.textContent = `${val}%`;
    engine.setVocalIntensity(val);
    // Si el usuario mueve el slider hacia arriba mientras está en Original, activar Karaoke automáticamente
    if (!state.isKaraokeMode && val > 0) {
      setKaraokeMode(true);
    }
  });

  // Selector de velocidad (0.75x, 1.0x, 1.25x)
  el.speedButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const rate = parseFloat(btn.dataset.rate);
      state.playbackRate = rate;
      engine.setPlaybackRate(rate);
      el.speedButtons.forEach((b) => {
        b.classList.toggle('active', parseFloat(b.dataset.rate) === rate);
      });
    });
  });

  // Pantalla completa
  el.btnFullscreen.addEventListener('click', () => toggleFullscreen(true));
  el.fsBtnExit.addEventListener('click', () => toggleFullscreen(false));

  document.addEventListener('fullscreenchange', () => {
    const isNativeFs = Boolean(document.fullscreenElement);
    if (!isNativeFs && state.isFullscreen) {
      setFullscreenVisualState(false);
    }
  });

  // Modal Exportar MP4 + Recorte
  el.btnOpenExport.addEventListener('click', openExportModal);
  el.btnCloseExportModal.addEventListener('click', closeExportModal);
  el.btnCancelExportConfig.addEventListener('click', closeExportModal);
  el.exportModal.addEventListener('click', (e) => {
    if (e.target === el.exportModal && !exporter.isExporting) closeExportModal();
  });

  el.aspectButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.exportAspect = btn.dataset.aspect;
      el.aspectButtons.forEach((b) => b.classList.toggle('active', b === btn));
      refreshExportPreviewFrame(state.trimStart);
    });
  });

  el.exportAudioButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.exportAudioMode = btn.dataset.exportAudio;
      el.exportAudioButtons.forEach((b) => b.classList.toggle('active', b === btn));
      refreshExportPreviewFrame(state.trimStart);
    });
  });

  el.exportFontSelect.addEventListener('change', async () => {
    state.exportFont = el.exportFontSelect.value;
    await ensureFontLoaded(state.exportFont);
    refreshExportPreviewFrame(state.isPreviewingTrim ? engine.getCurrentTime() : state.trimStart);
  });

  el.exportAnimSelect.addEventListener('change', () => {
    state.exportAnim = el.exportAnimSelect.value;
    // Mostrar un instante dentro de la línea para que la animación sea visible en la vista previa
    const baseTime = state.isPreviewingTrim ? engine.getCurrentTime() : state.trimStart;
    refreshExportPreviewFrame(baseTime + 0.25);
  });

  el.trimStartRange.addEventListener('input', () => {
    const val = parseFloat(el.trimStartRange.value);
    state.trimStart = Math.min(val, Math.max(0, state.trimEnd - 1));
    el.trimStartRange.value = String(state.trimStart);
    updateTrimLabels();
    refreshExportPreviewFrame(state.trimStart);
  });

  el.trimEndRange.addEventListener('input', () => {
    const val = parseFloat(el.trimEndRange.value);
    state.trimEnd = Math.max(val, state.trimStart + 1);
    el.trimEndRange.value = String(state.trimEnd);
    updateTrimLabels();
    refreshExportPreviewFrame(state.trimEnd);
  });

  el.btnSetTrimStart.addEventListener('click', () => {
    const cur = roundTime(engine.getCurrentTime());
    state.trimStart = Math.min(cur, Math.max(0, state.trimEnd - 1));
    el.trimStartRange.value = String(state.trimStart);
    updateTrimLabels();
    refreshExportPreviewFrame(state.trimStart);
  });

  el.btnSetTrimEnd.addEventListener('click', () => {
    const dur = engine.getDuration() || state.trimEnd;
    const cur = roundTime(engine.getCurrentTime());
    state.trimEnd = Math.min(dur, Math.max(cur, state.trimStart + 1));
    el.trimEndRange.value = String(state.trimEnd);
    updateTrimLabels();
    refreshExportPreviewFrame(state.trimEnd);
  });

  el.btnResetTrim.addEventListener('click', () => {
    const dur = engine.getDuration() || 0;
    state.trimStart = 0;
    state.trimEnd = dur;
    el.trimStartRange.value = '0';
    el.trimEndRange.value = String(dur);
    updateTrimLabels();
    refreshExportPreviewFrame(0);
  });

  el.btnPreviewTrim.addEventListener('click', handleTogglePreviewTrim);
  el.btnStartExport.addEventListener('click', handleStartVideoExport);
  el.btnAbortExport.addEventListener('click', () => {
    exporter.cancel();
    showToast('Grabación cancelada.');
  });
  el.btnEditTrimAgain.addEventListener('click', () => showExportStep('config'));
  el.btnDownloadExport.addEventListener('click', handleDownloadExportedVideo);
}

/* =====================================================================
 * Navegación y Estado Visual
 * ===================================================================== */
function switchTab(tab) {
  if (!el.views[tab]) return;
  state.activeTab = tab;

  Object.entries(el.views).forEach(([key, section]) => {
    section.classList.toggle('active', key === tab);
  });

  el.navButtons.forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  updateHeader();

  if (tab === 'sync') {
    renderSyncStudio();
  } else if (tab === 'karaoke') {
    state.lastActiveKaraokeIndex = -2;
    renderKaraokeLyrics();
  }
}

function updateHeader() {
  const titles = {
    library: 'Biblioteca',
    sync: 'Estudio de Sincronización',
    karaoke: 'Reproductor Karaoke'
  };
  el.headerTitle.textContent = titles[state.activeTab] || 'Karaoke Studio';

  if (state.currentSong && state.activeTab !== 'library') {
    el.headerSubtitle.textContent = `${state.currentSong.title} — ${state.currentSong.artist}`;
  } else {
    el.headerSubtitle.textContent = `${state.songs.length} ${state.songs.length === 1 ? 'canción' : 'canciones'} offline`;
  }
}

function setKaraokeMode(enabled) {
  state.isKaraokeMode = Boolean(enabled);
  // Asegurar que el AudioContext esté inicializado al interactuar
  engine.unlockContext().catch(() => {});
  engine.setKaraokeEnabled(state.isKaraokeMode);

  el.btnToggleKaraoke.setAttribute('aria-checked', String(state.isKaraokeMode));
  el.btnToggleKaraoke.querySelector('[data-mode="original"]').classList.toggle('active', !state.isKaraokeMode);
  el.btnToggleKaraoke.querySelector('[data-mode="karaoke"]').classList.toggle('active', state.isKaraokeMode);

  el.fsBtnKaraoke.textContent = state.isKaraokeMode ? 'Karaoke: ON' : 'Karaoke: OFF';
  el.fsBtnKaraoke.classList.toggle('active', state.isKaraokeMode);
  el.fsBtnKaraoke.setAttribute('aria-pressed', String(state.isKaraokeMode));
}

function toggleFullscreen(enter) {
  setFullscreenVisualState(enter);

  if (enter) {
    if (el.appShell.requestFullscreen && !document.fullscreenElement) {
      el.appShell.requestFullscreen().catch(() => {});
    }
  } else if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

function setFullscreenVisualState(active) {
  state.isFullscreen = active;
  el.appShell.classList.toggle('fullscreen-karaoke', active);
  el.fullscreenFloatingControls.classList.toggle('hidden', !active);
  state.lastActiveKaraokeIndex = -2;
}

async function handleTogglePlay() {
  if (!state.currentSong) {
    showToast('Selecciona una canción primero.');
    return;
  }
  try {
    await engine.togglePlay();
  } catch (err) {
    showToast('Toca de nuevo para habilitar el audio.');
    console.error(err);
  }
}

function updatePlayButtonsUI(isPlaying) {
  [el.syncBtnPlay, el.karaokeBtnPlay, el.fsBtnPlay].forEach((btn) => {
    if (!btn) return;
    btn.querySelector('.icon-play')?.classList.toggle('hidden', isPlaying);
    btn.querySelector('.icon-pause')?.classList.toggle('hidden', !isPlaying);
  });
}

/* =====================================================================
 * Biblioteca (IndexedDB CRUD)
 * ===================================================================== */
async function refreshLibrary() {
  try {
    state.songs = await getAllSongs();
    renderLibrary();
    updateHeader();
  } catch (err) {
    showToast('Error al leer la biblioteca local.');
    console.error(err);
  }
}

function renderLibrary() {
  el.songList.innerHTML = '';

  if (state.songs.length === 0) {
    el.libraryEmpty.classList.remove('hidden');
    return;
  }
  el.libraryEmpty.classList.add('hidden');

  for (const song of state.songs) {
    const stats = getSyncStats(song);
    const isSelected = state.currentSong && state.currentSong.id === song.id;

    const card = document.createElement('article');
    card.className = `song-card${isSelected ? ' selected' : ''}`;
    card.setAttribute('role', 'listitem');

    const header = document.createElement('div');
    header.className = 'song-card-header';

    const info = document.createElement('div');
    info.className = 'song-card-info';
    const titleEl = document.createElement('h3');
    titleEl.className = 'song-card-title';
    titleEl.textContent = song.title;
    const artistEl = document.createElement('p');
    artistEl.className = 'song-card-artist';
    artistEl.textContent = `${song.artist}${song.duration ? ' • ' + formatTime(song.duration, false) : ''}`;
    info.append(titleEl, artistEl);

    const badge = document.createElement('span');
    badge.className = `badge${stats.isSynced ? ' synced' : ''}`;
    badge.textContent = stats.isSynced
      ? `Sincronizada ${stats.percent}%`
      : stats.total > 0 ? 'Sin sincronizar' : 'Sin letra';

    header.append(info, badge);

    const actions = document.createElement('div');
    actions.className = 'song-card-actions';

    const btnPlay = document.createElement('button');
    btnPlay.className = 'card-action-btn primary';
    btnPlay.textContent = 'Karaoke';
    btnPlay.addEventListener('click', async () => {
      await loadSong(song.id);
      switchTab('karaoke');
    });

    const btnSync = document.createElement('button');
    btnSync.className = 'card-action-btn';
    btnSync.textContent = 'Sincronizar';
    btnSync.addEventListener('click', async () => {
      await loadSong(song.id);
      switchTab('sync');
    });

    const btnExport = document.createElement('button');
    btnExport.className = 'card-action-btn icon-only';
    btnExport.title = 'Exportar .LRC';
    btnExport.setAttribute('aria-label', 'Exportar archivo LRC');
    btnExport.textContent = '↓';
    btnExport.addEventListener('click', () => downloadLRC(song));

    const btnEdit = document.createElement('button');
    btnEdit.className = 'card-action-btn icon-only';
    btnEdit.title = 'Editar';
    btnEdit.setAttribute('aria-label', 'Editar canción');
    btnEdit.textContent = '✎';
    btnEdit.addEventListener('click', () => openSongModal(song));

    const btnDelete = document.createElement('button');
    btnDelete.className = 'card-action-btn icon-only danger';
    btnDelete.title = 'Eliminar';
    btnDelete.setAttribute('aria-label', 'Eliminar canción');
    btnDelete.textContent = '🗑';
    btnDelete.addEventListener('click', () => handleDeleteSong(song));

    actions.append(btnPlay, btnSync, btnExport, btnEdit, btnDelete);
    card.append(header, actions);
    el.songList.appendChild(card);
  }
}

async function loadSong(songId) {
  const song = await getSongById(songId);
  if (!song) {
    showToast('No se encontró la canción.');
    return;
  }

  state.currentSong = song;
  state.lastActiveKaraokeIndex = -2;
  state.editingSyncIndex = -1;

  // Ubicar el cursor de sincronización en la primera línea sin tiempo
  const firstUnsynced = song.lyrics.findIndex((l) => l.time === null || !Number.isFinite(l.time));
  state.targetSyncIndex = firstUnsynced >= 0 ? firstUnsynced : 0;

  if (song.audioBlob) {
    engine.loadBlob(song.audioBlob);
    engine.setKaraokeEnabled(state.isKaraokeMode);
    engine.setVocalIntensity(state.vocalIntensity);
    engine.setPlaybackRate(state.playbackRate);
  } else {
    showToast('Esta canción no tiene archivo de audio adjunto.');
  }

  renderLibrary();
  updateHeader();
  renderSyncStudio();
  renderKaraokeLyrics();
}

function openSongModal(song = null) {
  state.pendingImportedLyrics = null;
  el.songForm.reset();

  if (song) {
    el.modalTitle.textContent = 'Editar Canción';
    el.editingSongId.value = song.id;
    el.inputTitle.value = song.title || '';
    el.inputArtist.value = song.artist || '';
    el.inputLyrics.value = (song.lyrics || []).map((l) => l.text).join('\n');
    el.audioFileHint.textContent = song.fileName
      ? `Audio actual: ${song.fileName} (deja vacío para conservarlo).`
      : 'Selecciona un nuevo archivo de audio si deseas reemplazarlo.';
  } else {
    el.modalTitle.textContent = 'Nueva Canción';
    el.editingSongId.value = '';
    el.audioFileHint.textContent = 'Formatos soportados: .mp3, .wav, .m4a, .ogg. Se guarda offline.';
  }

  el.songModal.classList.remove('hidden');
}

function closeSongModal() {
  el.songModal.classList.add('hidden');
  state.pendingImportedLyrics = null;
}

async function handleSaveSong(event) {
  event.preventDefault();

  const editingId = el.editingSongId.value.trim();
  const title = el.inputTitle.value.trim();
  const artist = el.inputArtist.value.trim() || 'Artista desconocido';
  const audioFile = el.inputAudioFile.files?.[0] || null;
  const rawLyrics = el.inputLyrics.value;

  if (!title) {
    showToast('Por favor escribe el título de la canción.');
    return;
  }

  let existingSong = null;
  if (editingId) {
    existingSong = await getSongById(editingId);
  }

  if (!existingSong && !audioFile) {
    showToast('Selecciona un archivo de audio local.');
    return;
  }

  // Preservar timestamps si se edita una canción y las líneas coinciden en texto
  let lyrics;
  if (state.pendingImportedLyrics) {
    lyrics = state.pendingImportedLyrics;
  } else {
    const parsedLines = parseLyricsText(rawLyrics);
    if (existingSong && Array.isArray(existingSong.lyrics)) {
      const oldByIndex = existingSong.lyrics;
      lyrics = parsedLines.map((line, idx) => {
        const old = oldByIndex[idx];
        if (old && old.text === line.text && old.time !== null) {
          return { ...line, time: old.time };
        }
        return line;
      });
    } else {
      lyrics = parsedLines;
    }
  }

  const record = {
    ...(existingSong || {}),
    id: existingSong?.id || generateId('song'),
    title,
    artist,
    lyrics,
    audioBlob: audioFile ? audioFile : existingSong.audioBlob,
    fileName: audioFile ? audioFile.name : (existingSong?.fileName || ''),
    mimeType: audioFile ? audioFile.type : (existingSong?.mimeType || '')
  };

  try {
    el.btnSaveSong.disabled = true;
    const saved = await saveSong(record);
    closeSongModal();
    await refreshLibrary();
    await loadSong(saved.id);
    showToast(existingSong ? 'Canción actualizada.' : 'Canción guardada para uso offline.');
  } catch (err) {
    showToast('No se pudo guardar en IndexedDB: ' + err.message);
    console.error(err);
  } finally {
    el.btnSaveSong.disabled = false;
  }
}

async function handleDeleteSong(song) {
  const ok = window.confirm(`¿Eliminar "${song.title}" de tu biblioteca offline?`);
  if (!ok) return;

  await deleteSong(song.id);
  if (state.currentSong && state.currentSong.id === song.id) {
    engine.pause();
    engine.releaseCurrentUrl();
    state.currentSong = null;
    state.lastActiveKaraokeIndex = -2;
  }

  await refreshLibrary();
  renderSyncStudio();
  renderKaraokeLyrics();
  showToast('Canción eliminada.');
}

/* =====================================================================
 * Estudio de Sincronización Manual (Tap-to-Sync)
 * ===================================================================== */
function renderSyncStudio() {
  if (!state.currentSong) {
    el.syncEmptyState.classList.remove('hidden');
    el.syncWorkspace.classList.add('hidden');
    return;
  }

  el.syncEmptyState.classList.add('hidden');
  el.syncWorkspace.classList.remove('hidden');

  const lyrics = state.currentSong.lyrics || [];
  const stats = getSyncStats(state.currentSong);
  el.syncProgressBadge.textContent = `${stats.synced} / ${stats.total} marcadas`;
  el.syncProgressBadge.classList.toggle('synced', stats.isSynced);

  if (state.targetSyncIndex >= lyrics.length) {
    state.targetSyncIndex = Math.max(0, lyrics.length - 1);
  }

  const targetLine = lyrics[state.targetSyncIndex];
  el.markTargetPreview.textContent = targetLine
    ? `Línea ${state.targetSyncIndex + 1}: ${targetLine.text}`
    : 'Todas las líneas sincronizadas';

  el.syncLyricsList.innerHTML = '';

  lyrics.forEach((line, index) => {
    const isTarget = index === state.targetSyncIndex;
    const isSynced = line.time !== null && Number.isFinite(line.time);
    const isEditing = index === state.editingSyncIndex;

    const item = document.createElement('div');
    item.className = `sync-line-item${isTarget ? ' target' : ''}${isSynced ? ' synced' : ''}${line.isInstrumental ? ' instrumental' : ''}${isEditing ? ' editing' : ''}`;
    item.dataset.index = String(index);

    const top = document.createElement('div');
    top.className = 'sync-line-top';

    if (isEditing) {
      const editWrap = document.createElement('div');
      editWrap.className = 'sync-edit-wrap';

      const editInput = document.createElement('input');
      editInput.type = 'text';
      editInput.className = 'sync-edit-input';
      editInput.value = line.text;
      editInput.setAttribute('aria-label', `Editar texto línea ${index + 1}`);

      const saveEdit = async () => {
        const cleaned = editInput.value.trim();
        if (!cleaned) {
          showToast('La línea no puede quedar vacía.');
          editInput.focus();
          return;
        }
        line.text = cleaned;
        line.isInstrumental = isInstrumentalLine(cleaned);
        state.editingSyncIndex = -1;
        await persistCurrentLyrics();
        renderSyncStudio();
        renderKaraokeLyrics();
        showToast('Letra actualizada.');
      };

      const cancelEdit = () => {
        state.editingSyncIndex = -1;
        renderSyncStudio();
      };

      editInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveEdit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelEdit();
        }
      });

      const editActions = document.createElement('div');
      editActions.className = 'sync-edit-actions';

      const btnSave = document.createElement('button');
      btnSave.type = 'button';
      btnSave.className = 'sync-edit-btn save';
      btnSave.textContent = '✓ Guardar';
      btnSave.addEventListener('click', saveEdit);

      const btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.className = 'sync-edit-btn';
      btnCancel.textContent = 'Cancelar';
      btnCancel.addEventListener('click', cancelEdit);

      editActions.append(btnSave, btnCancel);
      editWrap.append(editInput, editActions);
      top.append(editWrap);

      setTimeout(() => {
        editInput.focus();
        editInput.select();
      }, 20);
    } else {
      const textEl = document.createElement('div');
      textEl.className = 'sync-line-text';
      textEl.textContent = line.text;
      textEl.addEventListener('click', () => {
        state.targetSyncIndex = index;
        if (isSynced) {
          engine.seek(line.time);
        }
        renderSyncStudio();
        scrollTargetSyncLineIntoView();
      });

      const topRight = document.createElement('div');
      topRight.className = 'sync-line-top-right';

      const btnEditText = document.createElement('button');
      btnEditText.type = 'button';
      btnEditText.className = 'sync-edit-trigger';
      btnEditText.title = 'Editar letra de esta línea';
      btnEditText.setAttribute('aria-label', `Editar letra línea ${index + 1}`);
      btnEditText.textContent = '✎';
      btnEditText.addEventListener('click', (e) => {
        e.stopPropagation();
        state.editingSyncIndex = index;
        renderSyncStudio();
      });

      const numBadge = document.createElement('span');
      numBadge.className = 'badge';
      numBadge.textContent = `#${index + 1}`;

      topRight.append(btnEditText, numBadge);
      top.append(textEl, topRight);
    }

    const controls = document.createElement('div');
    controls.className = 'sync-line-controls';

    const timeInput = document.createElement('input');
    timeInput.type = 'text';
    timeInput.className = 'timestamp-input';
    timeInput.value = isSynced ? formatTime(line.time, true) : '--:--.--';
    timeInput.setAttribute('aria-label', `Timestamp línea ${index + 1}`);
    timeInput.addEventListener('focus', () => {
      if (!isSynced) timeInput.value = formatTime(engine.getCurrentTime(), true);
      timeInput.select();
    });
    timeInput.addEventListener('change', async () => {
      const parsed = parseTimeInput(timeInput.value);
      if (parsed === null) {
        timeInput.value = isSynced ? formatTime(line.time, true) : '--:--.--';
        showToast('Formato inválido. Usa mm:ss.xx o segundos.');
        return;
      }
      line.time = parsed;
      await persistCurrentLyrics();
      renderSyncStudio();
    });

    const btnMinus = document.createElement('button');
    btnMinus.className = 'nudge-btn';
    btnMinus.textContent = '-0.1s';
    btnMinus.addEventListener('click', async () => {
      const base = line.time !== null ? line.time : engine.getCurrentTime();
      line.time = roundTime(Math.max(0, base - 0.1));
      await persistCurrentLyrics();
      renderSyncStudio();
    });

    const btnPlus = document.createElement('button');
    btnPlus.className = 'nudge-btn';
    btnPlus.textContent = '+0.1s';
    btnPlus.addEventListener('click', async () => {
      const base = line.time !== null ? line.time : engine.getCurrentTime();
      line.time = roundTime(base + 0.1);
      await persistCurrentLyrics();
      renderSyncStudio();
    });

    const btnClear = document.createElement('button');
    btnClear.className = 'sync-clear-btn';
    btnClear.title = 'Limpiar marca';
    btnClear.textContent = '✕';
    btnClear.addEventListener('click', async () => {
      line.time = null;
      await persistCurrentLyrics();
      renderSyncStudio();
    });

    controls.append(timeInput, btnMinus, btnPlus, btnClear);
    item.append(top, controls);
    el.syncLyricsList.appendChild(item);
  });

  if (state.editingSyncIndex === -1) {
    scrollTargetSyncLineIntoView();
  }
}

function scrollTargetSyncLineIntoView() {
  const targetEl = el.syncLyricsList.querySelector(`.sync-line-item[data-index="${state.targetSyncIndex}"]`);
  if (targetEl) {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

async function handleMarkCurrentLine() {
  if (!state.currentSong) return;
  const lyrics = state.currentSong.lyrics || [];
  if (lyrics.length === 0) {
    showToast('Esta canción no tiene líneas para sincronizar.');
    return;
  }

  const now = roundTime(engine.getCurrentTime());
  const idx = Math.min(state.targetSyncIndex, lyrics.length - 1);
  lyrics[idx].time = now;

  if (state.targetSyncIndex < lyrics.length - 1) {
    state.targetSyncIndex += 1;
  } else {
    showToast('¡Has marcado la última línea!');
  }

  await persistCurrentLyrics();
  renderSyncStudio();
}

async function handleUndoSyncLine() {
  if (!state.currentSong) return;
  const lyrics = state.currentSong.lyrics || [];
  if (lyrics.length === 0) return;

  const prevIdx = Math.max(0, state.targetSyncIndex - 1);
  lyrics[prevIdx].time = null;
  state.targetSyncIndex = prevIdx;

  // Retroceder el audio 3 segundos para reintentar al instante
  engine.skip(-3);

  await persistCurrentLyrics();
  renderSyncStudio();
  showToast('Línea deshecha (-3s)');
}

async function handleInsertInstrumental() {
  if (!state.currentSong) return;
  const lyrics = state.currentSong.lyrics || [];
  const now = roundTime(engine.getCurrentTime());
  const instLine = createInstrumentalLine(now);

  const insertAt = Math.min(state.targetSyncIndex, lyrics.length);
  lyrics.splice(insertAt, 0, instLine);
  state.targetSyncIndex = Math.min(insertAt + 1, lyrics.length - 1);

  await persistCurrentLyrics();
  renderSyncStudio();
  showToast('Pausa instrumental insertada.');
}

async function persistCurrentLyrics() {
  if (!state.currentSong) return;
  await updateSongLyrics(state.currentSong.id, state.currentSong.lyrics);
  const idx = state.songs.findIndex((s) => s.id === state.currentSong.id);
  if (idx >= 0) {
    state.songs[idx].lyrics = state.currentSong.lyrics;
  }
  state.lastActiveKaraokeIndex = -2;
}

/* =====================================================================
 * Reproductor Karaoke (rAF en tiempo real)
 * ===================================================================== */
function renderKaraokeLyrics() {
  if (!state.currentSong) {
    el.karaokeEmptyState.classList.remove('hidden');
    el.karaokeStage.classList.add('hidden');
    return;
  }

  el.karaokeEmptyState.classList.add('hidden');
  el.karaokeStage.classList.remove('hidden');
  el.karaokeLyricsTrack.innerHTML = '';

  const lyrics = state.currentSong.lyrics || [];
  if (lyrics.length === 0) {
    const emptyMsg = document.createElement('p');
    emptyMsg.className = 'k-no-lyrics';
    emptyMsg.textContent = 'Esta canción aún no tiene letra. Edítala desde la Biblioteca para añadirla.';
    el.karaokeLyricsTrack.appendChild(emptyMsg);
    return;
  }

  lyrics.forEach((line, index) => {
    const lineEl = document.createElement('div');
    lineEl.className = `k-line next-far${line.isInstrumental ? ' instrumental' : ''}`;
    lineEl.dataset.index = String(index);
    lineEl.textContent = line.text;

    lineEl.addEventListener('click', () => {
      if (line.time !== null && Number.isFinite(line.time)) {
        engine.seek(line.time);
        state.lastActiveKaraokeIndex = -2;
        if (!engine.isPlaying()) {
          engine.play().catch(() => {});
        }
      } else {
        showToast('Esta línea aún no tiene marca de tiempo.');
      }
    });

    el.karaokeLyricsTrack.appendChild(lineEl);
  });

  state.lastActiveKaraokeIndex = -2;
}

function updateKaraokeHighlight(currentTime) {
  if (!state.currentSong || state.activeTab !== 'karaoke') return;
  const lyrics = state.currentSong.lyrics || [];
  if (lyrics.length === 0) return;

  const activeIdx = findActiveLineIndex(lyrics, currentTime);
  if (activeIdx === state.lastActiveKaraokeIndex) return;
  state.lastActiveKaraokeIndex = activeIdx;

  const lineNodes = el.karaokeLyricsTrack.children;
  for (let i = 0; i < lineNodes.length; i++) {
    const node = lineNodes[i];
    node.classList.remove('past', 'active', 'next-1', 'next-far');

    if (activeIdx === -1) {
      if (i === 0) node.classList.add('next-1');
      else node.classList.add('next-far');
    } else if (i < activeIdx) {
      node.classList.add('past');
    } else if (i === activeIdx) {
      node.classList.add('active');
    } else if (i === activeIdx + 1) {
      node.classList.add('next-1');
    } else {
      node.classList.add('next-far');
    }
  }

  // Centrar suavemente la línea activa en el viewport vertical
  if (activeIdx >= 0 && lineNodes[activeIdx]) {
    const targetNode = lineNodes[activeIdx];
    const viewport = el.karaokeLyricsViewport;
    const targetTop = targetNode.offsetTop - (viewport.clientHeight / 2) + (targetNode.clientHeight / 2);
    viewport.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth'
    });
  }
}

/**
 * Bucle de animación de alta precisión (requestAnimationFrame) leyendo audio.currentTime
 */
function startRenderLoop() {
  const tick = () => {
    if (engine.hasSource()) {
      const current = engine.getCurrentTime();

      if (state.activeTab === 'sync') {
        if (!state.isSeekingSync) {
          el.syncCurrentTime.textContent = formatTime(current, true);
          el.syncSeekBar.value = current;
        }
      } else if (state.activeTab === 'karaoke') {
        if (!state.isSeekingKaraoke) {
          el.karaokeCurrentTime.textContent = formatTime(current, false);
          el.karaokeSeekBar.value = current;
        }
        updateKaraokeHighlight(current);
      }

      if (state.isPreviewingTrim && !exporter.isExporting) {
        refreshExportPreviewFrame(current);
        if (current >= state.trimEnd || !engine.isPlaying()) {
          stopTrimPreview();
        }
      }
    }

    state.rafId = requestAnimationFrame(tick);
  };

  state.rafId = requestAnimationFrame(tick);
}

/* =====================================================================
 * Recortar y Exportar Video MP4 (Canvas + MediaRecorder)
 * ===================================================================== */
function openExportModal() {
  if (!state.currentSong || !engine.hasSource()) {
    showToast('Carga y selecciona una canción primero.');
    return;
  }

  const duration = engine.getDuration() || state.currentSong.duration || 0;
  if (duration <= 0) {
    showToast('Espera a que cargue la duración del audio.');
    return;
  }

  stopTrimPreview();
  engine.pause();

  state.trimStart = 0;
  state.trimEnd = roundTime(duration);
  state.exportAudioMode = state.isKaraokeMode ? 'karaoke' : 'original';

  el.trimStartRange.min = '0';
  el.trimStartRange.max = String(duration);
  el.trimStartRange.value = '0';

  el.trimEndRange.min = '0';
  el.trimEndRange.max = String(duration);
  el.trimEndRange.value = String(duration);

  el.exportAudioButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.exportAudio === state.exportAudioMode);
  });

  const format = pickSupportedVideoMimeType();
  el.exportFormatHint.textContent = format.isFast
    ? '⚡ Modo rápido activado (WebCodecs MP4): se genera sin esperar la duración del clip.'
    : format.isMp4
      ? 'Formato nativo detectado: MP4 (H.264 + AAC). Todo se genera localmente en tu dispositivo.'
      : 'Tu navegador no soporta codificar MP4 directo; se exportará en formato WebM compatible.';

  updateTrimLabels();
  releaseExportedVideoUrl();
  showExportStep('config');
  el.exportModal.classList.remove('hidden');
  refreshExportPreviewFrame(state.trimStart);
}

function closeExportModal() {
  if (exporter.isExporting) {
    exporter.cancel();
  }
  stopTrimPreview();
  el.exportResultVideo.pause();
  el.exportModal.classList.add('hidden');
}

function showExportStep(step) {
  const isConfig = step === 'config';
  const isRecording = step === 'recording';
  const isReady = step === 'ready';

  el.exportConfigPanel.classList.toggle('hidden', !isConfig);
  el.exportFooterConfig.classList.toggle('hidden', !isConfig);

  el.exportProgressBox.classList.toggle('hidden', !isRecording);
  el.exportFooterRecording.classList.toggle('hidden', !isRecording);

  el.exportReadyInfo.classList.toggle('hidden', !isReady);
  el.exportFooterReady.classList.toggle('hidden', !isReady);

  el.exportPreviewCanvas.classList.toggle('hidden', isReady);
  el.exportResultVideo.classList.toggle('hidden', !isReady);
}

function updateTrimLabels() {
  const clipDuration = Math.max(0, state.trimEnd - state.trimStart);
  el.trimStartLabel.textContent = formatTime(state.trimStart, true);
  el.trimEndLabel.textContent = formatTime(state.trimEnd, true);
  el.trimDurationBadge.textContent = `Clip: ${formatTime(clipDuration, false)}`;
}

function refreshExportPreviewFrame(time) {
  if (!state.currentSong) return;
  const useKaraoke = state.exportAudioMode === 'karaoke';
  exporter.previewFrame(
    el.exportPreviewCanvas,
    state.currentSong,
    time,
    state.trimStart,
    state.trimEnd,
    state.exportAspect,
    useKaraoke,
    { fontId: state.exportFont, animationId: state.exportAnim }
  );
}

async function handleTogglePreviewTrim() {
  if (state.isPreviewingTrim) {
    stopTrimPreview();
    return;
  }

  try {
    await engine.unlockContext();
    await ensureFontLoaded(state.exportFont);
    engine.setKaraokeEnabled(state.exportAudioMode === 'karaoke');
    engine.seek(state.trimStart);
    await engine.play();
    state.isPreviewingTrim = true;
    el.btnPreviewTrim.textContent = '■ Detener prueba';
  } catch (err) {
    showToast('No se pudo reproducir la vista previa.');
    console.error(err);
  }
}

function stopTrimPreview() {
  if (!state.isPreviewingTrim) return;
  state.isPreviewingTrim = false;
  engine.pause();
  engine.setKaraokeEnabled(state.isKaraokeMode);
  el.btnPreviewTrim.textContent = '▶ Probar recorte';
}

async function handleStartVideoExport() {
  if (!state.currentSong) return;
  if (state.trimEnd - state.trimStart < 1) {
    showToast('El recorte debe durar al menos 1 segundo.');
    return;
  }

  stopTrimPreview();
  releaseExportedVideoUrl();
  showExportStep('recording');

  el.exportProgressFill.style.width = '0%';
  el.exportProgressPercent.textContent = '0%';
  el.exportProgressLabel.textContent = 'Preparando exportación HD...';

  try {
    const result = await exporter.exportClip({
      canvas: el.exportPreviewCanvas,
      engine,
      song: state.currentSong,
      startTime: state.trimStart,
      endTime: state.trimEnd,
      aspectRatio: state.exportAspect,
      useKaraokeAudio: state.exportAudioMode === 'karaoke',
      fontId: state.exportFont,
      animationId: state.exportAnim,
      onProgress: (pct, label) => {
        const rounded = Math.round(pct);
        el.exportProgressFill.style.width = `${rounded}%`;
        el.exportProgressPercent.textContent = `${rounded}%`;
        el.exportProgressLabel.textContent = label || 'Procesando...';
      }
    });

    if (!result) {
      // Exportación cancelada por el usuario
      showExportStep('config');
      refreshExportPreviewFrame(state.trimStart);
      return;
    }

    state.exportedVideo = result;
    state.exportedVideoUrl = URL.createObjectURL(result.blob);
    el.exportResultVideo.src = state.exportedVideoUrl;
    el.exportResultVideo.load();

    const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
    const speedTag = result.elapsedSec ? ` • generado en ${result.elapsedSec}s` : '';
    el.exportReadyInfo.textContent = `Listo: ${result.extension.toUpperCase()} • ${formatTime(result.duration, false)} • ${sizeMb} MB${speedTag}`;
    el.btnDownloadExport.textContent = `Guardar .${result.extension.toUpperCase()}`;
    showExportStep('ready');
    showToast(`Video .${result.extension.toUpperCase()} listo${speedTag}.`);
  } catch (err) {
    showExportStep('config');
    showToast(err?.message || 'Error al generar el video.');
    console.error(err);
  }
}

function handleDownloadExportedVideo() {
  if (!state.exportedVideo || !state.exportedVideoUrl) return;
  const safeTitle = (state.currentSong?.title || 'karaoke')
    .replace(/[^\w\sáéíóúÁÉÍÓÚñÑ-]/g, '')
    .trim() || 'karaoke';
  const a = document.createElement('a');
  a.href = state.exportedVideoUrl;
  a.download = `${safeTitle}-${state.exportAudioMode}.${state.exportedVideo.extension}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast(`Descargando ${a.download}`);
}

function releaseExportedVideoUrl() {
  if (state.exportedVideoUrl) {
    el.exportResultVideo.pause();
    el.exportResultVideo.removeAttribute('src');
    el.exportResultVideo.load();
    URL.revokeObjectURL(state.exportedVideoUrl);
    state.exportedVideoUrl = null;
  }
  state.exportedVideo = null;
}

/* =====================================================================
 * Exportación .LRC y Utilidades
 * ===================================================================== */
function downloadLRC(song) {
  const stats = getSyncStats(song);
  if (!stats.isSynced) {
    showToast('Sincroniza al menos una línea antes de exportar .LRC.');
    return;
  }

  const content = exportLRC(song);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const safeTitle = (song.title || 'karaoke').replace(/[^\w\sáéíóúÁÉÍÓÚñÑ-]/g, '').trim() || 'karaoke';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeTitle}.lrc`;
  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Archivo .LRC exportado.');
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2800);
}

// Arrancar aplicación
init();
