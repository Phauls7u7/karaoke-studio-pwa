/**
 * db.js
 * Capa de persistencia offline-first basada en IndexedDB.
 * Almacena proyectos completos de karaoke (metadatos, Blob de audio y letras con timestamps).
 */

const DB_NAME = 'KaraokeStudioDB';
const DB_VERSION = 1;
const STORE_SONGS = 'songs';

let dbInstancePromise = null;

function openDB() {
  if (dbInstancePromise) return dbInstancePromise;

  dbInstancePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_SONGS)) {
        const store = db.createObjectStore(STORE_SONGS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('title', 'title', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      const db = event.target.result;
      db.onversionchange = () => {
        db.close();
        dbInstancePromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbInstancePromise = null;
      reject(new Error('No se pudo abrir IndexedDB: ' + (request.error?.message || 'error desconocido')));
    };

    request.onblocked = () => {
      reject(new Error('La base de datos local está bloqueada por otra pestaña.'));
    };
  });

  return dbInstancePromise;
}

/**
 * Obtiene todas las canciones ordenadas por última actualización (más reciente primero).
 * @returns {Promise<Array<Object>>}
 */
export async function getAllSongs() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readonly');
    const store = tx.objectStore(STORE_SONGS);
    const request = store.getAll();

    request.onsuccess = () => {
      const songs = Array.isArray(request.result) ? request.result : [];
      songs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(songs);
    };

    request.onerror = () => reject(request.error || new Error('Error al leer canciones.'));
  });
}

/**
 * Obtiene una canción completa por su ID.
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export async function getSongById(id) {
  if (!id) return null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readonly');
    const store = tx.objectStore(STORE_SONGS);
    const request = store.get(id);

    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Error al obtener la canción.'));
  });
}

/**
 * Inserta o actualiza una canción completa (incluyendo audioBlob y lyrics JSON).
 * @param {Object} song
 * @returns {Promise<Object>}
 */
export async function saveSong(song) {
  const db = await openDB();
  const now = Date.now();
  const record = {
    ...song,
    id: song.id || generateId(),
    title: (song.title || 'Sin título').trim(),
    artist: (song.artist || 'Artista desconocido').trim(),
    lyrics: Array.isArray(song.lyrics) ? song.lyrics : [],
    createdAt: song.createdAt || now,
    updatedAt: now
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readwrite');
    const store = tx.objectStore(STORE_SONGS);
    const request = store.put(record);

    request.onsuccess = () => resolve(record);
    request.onerror = () => reject(request.error || new Error('Error al guardar la canción.'));
  });
}

/**
 * Actualiza únicamente las letras/timestamps (y opcionalmente duración) de una canción existente.
 * @param {string} id
 * @param {Array<Object>} lyrics
 * @param {Object} [extraFields]
 * @returns {Promise<Object>}
 */
export async function updateSongLyrics(id, lyrics, extraFields = {}) {
  const existing = await getSongById(id);
  if (!existing) {
    throw new Error('La canción no existe en la biblioteca local.');
  }
  return saveSong({
    ...existing,
    ...extraFields,
    lyrics
  });
}

/**
 * Elimina una canción por su ID.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteSong(id) {
  if (!id) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readwrite');
    const store = tx.objectStore(STORE_SONGS);
    const request = store.delete(id);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error('Error al eliminar la canción.'));
  });
}

/**
 * Genera un identificador único seguro para proyectos y líneas.
 * @returns {string}
 */
export function generateId(prefix = 'song') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
