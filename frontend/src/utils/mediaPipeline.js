// Подготовка медиа в браузере (KG11): сжатие фото, пережатие тяжёлых видео, анимированное превью.
// Тяжёлые модули (heic2any, mediabunny, ffmpeg) грузятся только динамическим import при вызове.

export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_TARGET_BYTES = 92 * 1024 * 1024; // запас под контейнер и неточность кодировщика
const FFMPEG_CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.9/dist/esm';

const isHeic = (file) => {
  const name = (file.name || '').toLowerCase();
  return file.type === 'image/heic' || file.type === 'image/heif' || name.endsWith('.heic') || name.endsWith('.heif');
};

const canvasToBlob = (canvas, type, quality) =>
  new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));

const withExt = (name, ext) => `${(name || 'file').replace(/\.[^.]+$/, '')}.${ext}`;

// Картинка → Blob (webp, запасной jpeg), ресайз по большей стороне, EXIF-поворот применяется при декодировании.
// GIF не трогаем (анимация).
export async function prepareImage(file, { maxSide = 1600 } = {}) {
  if (file.type === 'image/gif') return file;

  let source = file;
  if (isHeic(file)) {
    const heic2any = (await import('heic2any')).default;
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    source = Array.isArray(converted) ? converted[0] : converted;
  }

  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', 0.85);
    // Браузер без WebP-кодировщика отдаёт PNG — тогда JPEG
    if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
    if (!blob) throw new Error('Не удалось сжать изображение');

    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], withExt(file.name, ext), { type: blob.type, lastModified: Date.now() });
  } finally {
    bitmap.close?.();
  }
}

// Пережатие через WebCodecs (mediabunny): H.264/AAC MP4, максимум 1080p, битрейт по длительности
async function recompressWithWebCodecs(file, onProgress, bitrateScale = 1, maxShortSide = 1080) {
  const mb = await import('mediabunny');
  if (typeof VideoEncoder === 'undefined' || !(await mb.canEncodeVideo('avc'))) {
    throw new Error('WebCodecs H.264 не поддерживается');
  }

  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('Нет видеодорожки');
  const duration = Math.max(1, await input.computeDuration());

  const audioBitrate = 128000;
  const videoBitrate = Math.floor(Math.max(
    300000,
    Math.min(16_000_000, Math.floor((VIDEO_TARGET_BYTES * 8) / duration) - audioBitrate)
  ) * bitrateScale);

  const shortSide = Math.min(track.displayWidth, track.displayHeight);
  const video = { codec: 'avc', bitrate: videoBitrate };
  if (shortSide > maxShortSide) {
    if (track.displayWidth >= track.displayHeight) video.height = maxShortSide;
    else video.width = maxShortSide;
  }

  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
  const conversion = await mb.Conversion.init({ input, output, video, audio: { codec: 'aac', bitrate: audioBitrate } });
  if (!conversion.isValid) throw new Error('Конвертация недоступна');
  if (typeof onProgress === 'function') conversion.onProgress = (p) => onProgress(Math.round(p * 100));
  await conversion.execute();

  return new File([target.buffer], withExt(file.name, 'mp4'), { type: 'video/mp4', lastModified: Date.now() });
}

// Видео ≤ 100 МБ — без изменений; больше — пережать до ≤ 100 МБ
export async function prepareVideo(file, onProgress) {
  if (file.size <= MAX_VIDEO_BYTES) return file;

  const tooBig = () => new Error('Видео больше 100 МБ, браузер не может его сжать');
  let result = null;
  try {
    // Кодировщик может превысить заданный битрейт — до двух повторов: ниже битрейт и разрешение (1080 → 720 → 480)
    let scale = 1;
    for (const maxShortSide of [1080, 720, 480]) {
      result = await recompressWithWebCodecs(file, onProgress, scale, maxShortSide);
      if (result.size <= MAX_VIDEO_BYTES) break;
      scale *= (VIDEO_TARGET_BYTES / result.size) * 0.85;
    }
  } catch (webCodecsError) {
    console.warn('WebCodecs: пережатие не удалось, пробуем ffmpeg.wasm', webCodecsError);
    try {
      const { compressVideo } = await import('./videoCompressor');
      result = await compressVideo(file, onProgress);
    } catch (ffmpegError) {
      console.warn('ffmpeg.wasm: пережатие не удалось', ffmpegError);
      throw tooBig();
    }
  }
  if (!result || result.size > MAX_VIDEO_BYTES) {
    console.warn('Пережатое видео всё ещё больше 100 МБ:', result?.size);
    throw tooBig();
  }
  return result;
}

// ---- Анимированное превью ----

let ffmpegPromise = null;
const getFFmpeg = () => {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import('@ffmpeg/ffmpeg'), import('@ffmpeg/util')]);
      const ffmpeg = new FFmpeg();
      // Однопоточное ядро (без SharedArrayBuffer): esm-сборка грузится через blob-URL
      await ffmpeg.load({
        coreURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      return ffmpeg;
    })().catch((e) => {
      ffmpegPromise = null;
      throw e;
    });
  }
  return ffmpegPromise;
};

const waitEvent = (el, ok, timeoutMs = 10000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${ok}`)), timeoutMs);
    el.addEventListener(ok, () => { clearTimeout(t); resolve(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); reject(new Error('video error')); }, { once: true });
  });

// Кадры из <video>: до 3 с от начала, 10 к/с, ширина 300
async function grabFrames(file, { seconds = 3, fps = 10, width = 300 } = {}) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await waitEvent(video, 'loadeddata');
    const span = Math.min(seconds, video.duration || seconds);
    const count = Math.max(1, Math.floor(span * fps));
    const height = Math.max(2, Math.round((video.videoHeight * width) / (video.videoWidth || width) / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const frames = [];
    for (let i = 0; i < count; i += 1) {
      const t = Math.min(i / fps, Math.max(0, (video.duration || span) - 0.05));
      if (i > 0 || video.currentTime !== t) {
        video.currentTime = t;
        await waitEvent(video, 'seeked');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.8);
      if (!blob) throw new Error('кадр не получен');
      frames.push(new Uint8Array(await blob.arrayBuffer()));
    }
    return { frames, canvas };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
}

async function framesToAnimatedWebp(frames, fps) {
  const ffmpeg = await getFFmpeg();
  const names = frames.map((_, i) => `f${String(i).padStart(3, '0')}.jpg`);
  try {
    for (let i = 0; i < frames.length; i += 1) await ffmpeg.writeFile(names[i], frames[i]);
    const code = await ffmpeg.exec([
      '-framerate', String(fps), '-i', 'f%03d.jpg',
      '-vf', 'scale=300:-2', '-loop', '0',
      '-c:v', 'libwebp', '-lossless', '0', '-q:v', '30', '-compression_level', '6',
      '-an', 'preview.webp',
    ]);
    if (code !== 0) throw new Error(`ffmpeg exit ${code}`);
    const data = await ffmpeg.readFile('preview.webp');
    return new Blob([data], { type: 'image/webp' });
  } finally {
    for (const n of [...names, 'preview.webp']) {
      try { await ffmpeg.deleteFile(n); } catch (_) { /* файла нет */ }
    }
  }
}

// Анимированное превью видео (WebP). При сбое — статичный кадр WebP/JPEG, публикацию не блокируем.
export async function makeAnimatedPreview(file) {
  const fps = 20; // как у старых превью (Кирилл: «мне надо 20»)
  let grabbed = null;
  try {
    grabbed = await grabFrames(file, { fps });
    const blob = await framesToAnimatedWebp(grabbed.frames, fps);
    if (blob.size > 0) return blob;
    throw new Error('пустой WebP');
  } catch (e) {
    console.warn('Анимированное превью не получилось, берём статичный кадр', e);
    try {
      const canvas = grabbed?.canvas || (await grabFrames(file, { seconds: 0.1 })).canvas;
      const webp = await canvasToBlob(canvas, 'image/webp', 0.8);
      return webp && webp.type === 'image/webp' ? webp : await canvasToBlob(canvas, 'image/jpeg', 0.8);
    } catch (_) {
      return null;
    }
  }
}
