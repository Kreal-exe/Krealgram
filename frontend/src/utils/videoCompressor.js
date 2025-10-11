// Утилита клиентского сжатия видео с использованием ffmpeg.wasm
// Задача: принимать .mov/.mp4/etc и возвращать .mp4 ~сильно меньшего размера

import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';

let ffmpegInstance = null;
let ffmpegLoadingPromise = null;

const getFFmpeg = async (onProgress) => {
  if (ffmpegInstance) return ffmpegInstance;

  if (!ffmpegLoadingPromise) {
    const ffmpeg = new FFmpeg();
    if (typeof onProgress === 'function') {
      ffmpeg.on('progress', ({ progress }) => {
        // progress: 0..1
        try { onProgress(Math.round(progress * 100)); } catch (_) {}
      });
    }
    ffmpegLoadingPromise = ffmpeg.load().then(() => {
      ffmpegInstance = ffmpeg;
      return ffmpegInstance;
    });
  }

  return ffmpegLoadingPromise;
};

// Подбор пресета: 720p, H.264, ограничение по битрейту, AAC 96k
// NB: Точный таргет по размеру на клиенте затруднён; эти параметры обычно дают ~5–8 МБ для коротких роликов
export const compressVideo = async (file, onProgress) => {
  if (!file || !(file instanceof File)) {
    throw new Error('Invalid input file');
  }

  // Имя выходного файла с сохранением базового имени и .mp4
  const originalName = file.name || 'video.mov';
  const baseName = originalName.replace(/\.[^.]+$/i, '');
  const outputName = 'output.mp4';

  const ffmpeg = await getFFmpeg(onProgress);

  // Очищаем возможные остатки предыдущих файлов
  try { await ffmpeg.deleteFile('input'); } catch (_) {}
  try { await ffmpeg.deleteFile(outputName); } catch (_) {}

  // Пишем входной файл в FS
  await ffmpeg.writeFile('input', await fetchFile(file));

  // Команда перекодирования:
  // -vf scale: ширина не более 1280, высота сохраняет аспект (-2)
  // -c:v libx264 -preset veryfast -crf 28 (баланс качества/скорости)
  // -b:v/-maxrate ограничивают битрейт, чтобы размер не раздувался
  // -movflags +faststart для прогрессивного воспроизведения
  // -c:a aac -b:a 96k -ac 2
  const args = [
    '-i', 'input',
    '-vf', "scale='min(1280,iw)':'-2'", // 720p-ish
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '28',
    '-b:v', '1200k',
    '-maxrate', '1200k',
    '-bufsize', '2400k',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '96k',
    '-ac', '2',
    outputName
  ];

  await ffmpeg.exec(args);

  const data = await ffmpeg.readFile(outputName);
  const blob = new Blob([data], { type: 'video/mp4' });
  const finalFile = new File([blob], `${baseName}.mp4`, { type: 'video/mp4', lastModified: Date.now() });
  return finalFile;
};

export default compressVideo;



