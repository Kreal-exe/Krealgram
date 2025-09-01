const sharp = require('sharp');
const path = require('path');
const fs = require('fs').promises;
const ffmpeg = require('fluent-ffmpeg');

// Убедимся, что временные директории существуют
const TEMP_DIR = path.resolve(process.cwd(), 'temp');
const TEMP_INPUT_DIR = path.join(TEMP_DIR, 'input');
const TEMP_OUTPUT_DIR = path.join(TEMP_DIR, 'output');

const ensureTempDirs = async () => {
  await fs.mkdir(TEMP_INPUT_DIR, { recursive: true });
  await fs.mkdir(TEMP_OUTPUT_DIR, { recursive: true });
};

// Вызовем функцию при инициализации модуля
ensureTempDirs();

class ImageCompressor {
  constructor() {
    // Максимальный размер изображения в байтах (5 МБ)
    this.MAX_FILE_SIZE = 4 * 1024 * 1024;
    
    // Максимальная ширина/высота изображения
    this.MAX_DIMENSION = 1600;
  }

  /**
   * Сжимает изображение из файла без потери качества
   * @param {string} inputPath - путь к исходному файлу
   * @param {string} originalName - оригинальное имя файла
   * @returns {Promise<{buffer: Buffer, info: Object}>}
   */
  async compressImage(inputPath, originalName) {
    try {
      const stats = await fs.stat(inputPath);
      const fileSizeMB = (stats.size / 1024 / 1024).toFixed(2);
      
      console.log(`[IMAGE_COMPRESSOR] Обрабатываем файл: ${originalName}`);
      // Определяем расширение файла в начале
      const ext = path.extname(originalName).toLowerCase();
      
      console.log(`[IMAGE_COMPRESSOR] Размер файла: ${fileSizeMB} МБ`);
      console.log(`[IMAGE_COMPRESSOR] Лимит сжатия: ${(this.MAX_FILE_SIZE / 1024 / 1024).toFixed(2)} МБ`);
      console.log(`[IMAGE_COMPRESSOR] Расширение файла: ${ext}`);
      
      // Если файл меньше MAX_FILE_SIZE И НЕ является HEIC/HEIF, возвращаем его без изменений
      if (stats.size <= this.MAX_FILE_SIZE && ext !== '.heic' && ext !== '.heif') {
        console.log(`[IMAGE_COMPRESSOR] Файл ${originalName} не требует сжатия (${fileSizeMB} МБ <= ${(this.MAX_FILE_SIZE / 1024 / 1024).toFixed(2)} МБ)`);
        const buffer = await fs.readFile(inputPath);
        return {
          buffer: buffer,
          info: {
            size: stats.size,
            filename: originalName
          }
        };
      }
      
      // Для HEIC/HEIF файлов всегда делаем конвертацию в JPG (даже если размер позволяет не сжимать)
      if (ext === '.heic' || ext === '.heif') {
        console.log(`[IMAGE_COMPRESSOR] HEIC/HEIF файл ${originalName} требует конвертации в JPG`);
      }

      console.log(`[IMAGE_COMPRESSOR] Начинаем сжатие файла ${originalName} (${fileSizeMB} МБ)`);

      const tempOutputPath = path.join(TEMP_OUTPUT_DIR, `compressed-${Date.now()}-${originalName}`);
      
      const filename = path.basename(originalName, ext);
      
      const pipeline = sharp(inputPath, { failOnError: false })
        .rotate(); // failOnError: false для обработки некорректных изображений

      // Проверяем, является ли изображение HDR
      const isHDR = ext === '.heic' || ext === '.heif' || 
                   originalName.toLowerCase().includes('hdr') ||
                   originalName.toLowerCase().includes('dolby');
      
      // Для HDR изображений логируем
      if (isHDR) {
        console.log(`[IMAGE_COMPRESSOR] 🎨 HDR изображение обнаружено: ${originalName}`);
      }

      let outputFormat = ext.substring(1);
      
      // Для HEIC/HEIF всегда конвертируем в JPG
      if (ext === '.heic' || ext === '.heif') {
        outputFormat = 'jpg';
        console.log(`[IMAGE_COMPRESSOR] HEIC/HEIF конвертируется в JPG`);
      }

      switch (outputFormat) {
        case 'jpg':
        case 'jpeg':
          if (isHDR) {
            // Для HDR JPG используем высокое качество и сохраняем цветовой профиль
            pipeline.jpeg({ 
              quality: 95, 
              progressive: true, 
              mozjpeg: true,
              chromaSubsampling: '4:4:4' // Сохраняем полное цветовое разрешение для HDR
            });
          } else {
            pipeline.jpeg({ quality: 85, progressive: true, mozjpeg: true });
          }
          break;
        case 'png':
          if (isHDR) {
            // Для HDR PNG используем меньшее сжатие
            pipeline.png({ compressionLevel: 3, quality: 95, effort: 4 });
          } else {
            pipeline.png({ compressionLevel: 7, quality: 85, effort: 8 });
          }
          break;
        case 'webp':
          if (isHDR) {
            // Для HDR WebP используем высокое качество
            pipeline.webp({ quality: 95, effort: 4, nearLossless: true });
          } else {
            pipeline.webp({ quality: 85, effort: 6 });
          }
          break;

        default:
          // Для HEIC/HEIF и других форматов конвертируем в JPG с HDR качеством
          if (isHDR) {
            pipeline.jpeg({ 
              quality: 95, 
              progressive: true, 
              mozjpeg: true,
              chromaSubsampling: '4:4:4'
            });
          } else {
            pipeline.jpeg({ quality: 85, progressive: true, mozjpeg: true });
          }
          outputFormat = 'jpg';
          break;
      }

      let info, outputBuffer;
      
      try {
        info = await pipeline.toFile(tempOutputPath);
        outputBuffer = await fs.readFile(tempOutputPath);
      } catch (error) {
        // Если Sharp не может обработать HEIC, пробуем конвертацию через другой метод
        if (ext === '.heic' || ext === '.heif') {
          console.log(`[IMAGE_COMPRESSOR] ⚠️ Sharp не смог обработать HEIC, пробуем альтернативную конвертацию`);
          
          try {
            // Пробуем конвертировать HEIC в JPG через другой pipeline
            const heicPipeline = sharp(inputPath, { failOnError: false })
              .rotate()
              .jpeg({ 
                quality: 95, 
                progressive: true, 
                mozjpeg: true,
                chromaSubsampling: '4:4:4'
              });
            
            const heicOutputPath = path.join(TEMP_OUTPUT_DIR, `heic-converted-${Date.now()}.jpg`);
            info = await heicPipeline.toFile(heicOutputPath);
            outputBuffer = await fs.readFile(heicOutputPath);
            
            // Очищаем временный JPG файл
            await fs.unlink(heicOutputPath).catch(err => console.error(`Failed to clean up heic temp file: ${heicOutputPath}`, err));
            
            console.log(`[IMAGE_COMPRESSOR] ✅ HEIC успешно сконвертирован в JPG`);
          } catch (heicError) {
            console.error(`[IMAGE_COMPRESSOR] ❌ Альтернативная конвертация HEIC тоже не удалась:`, heicError.message);
            throw new Error(`HEIC файл не может быть обработан: ${heicError.message}`);
          }
        } else {
          throw error; // Для других форматов пробрасываем ошибку
        }
      }

      // Проверяем размер сжатого файла
      const compressedSizeMB = (outputBuffer.length / 1024 / 1024).toFixed(2);
      const compressionRatio = ((1 - outputBuffer.length / stats.size) * 100).toFixed(1);

      console.log(`[IMAGE_COMPRESSOR] ✅ Сжатие завершено:`);
      console.log(`[IMAGE_COMPRESSOR]   Оригинал: ${fileSizeMB} МБ`);
      console.log(`[IMAGE_COMPRESSOR]   Сжатый: ${compressedSizeMB} МБ`);
      console.log(`[IMAGE_COMPRESSOR]   Степень сжатия: ${compressionRatio}%`);

      // Очистка временного файла
      await fs.unlink(tempOutputPath).catch(err => console.error(`Failed to clean up temp file: ${tempOutputPath}`, err));

      return {
        buffer: outputBuffer,
        info: {
          ...info,
          filename: `${filename}.${outputFormat}`
        }
      };
    } catch (error) {
      console.error(`[IMAGE_COMPRESSOR] ❌ Ошибка сжатия ${originalName}:`, error);
      // В случае ошибки возвращаем оригинальный файл
      const buffer = await fs.readFile(inputPath);
      return {
        buffer: buffer,
        info: {
          size: buffer.length,
          filename: originalName
        }
      };
    }
  }

  /**
   * Создает превью для изображения из файла
   * @param {string} inputPath - путь к исходному файлу
   * @returns {Promise<Buffer>}
   */
  async createThumbnail(inputPath) {
    try {
      console.log(`[IMAGE_COMPRESSOR] Создаем превью 300x300`);
      
      return await sharp(inputPath, { failOnError: false })
        .rotate()
        .resize(300, 300, { fit: 'cover', position: 'center' })
        .webp({ quality: 75 })
        .toBuffer();
        
    } catch (error) {
      console.error(`[IMAGE_COMPRESSOR] ❌ Ошибка создания превью:`, error);
      throw error;
    }
  }

  /**
   * Оптимизирует изображение для веба, работая с файловыми путями
   * @param {string} inputPath - путь к исходному файлу
   * @param {string} originalName - оригинальное имя файла
   * @returns {Promise<Object>}
   */
  async optimizeForWeb(inputPath, originalName) {
    try {
      const compressed = await this.compressImage(inputPath, originalName);
      const thumbnailBuffer = await this.createThumbnail(inputPath);
      
      return {
        original: compressed,
        thumbnail: {
          buffer: thumbnailBuffer,
          filename: `thumb_${compressed.info.filename.replace(/\.[^/.]+$/, '.webp')}`
        }
      };
    } catch (error) {
      console.error(`[IMAGE_COMPRESSOR] ❌ Ошибка оптимизации для веба:`, error);
      throw error;
    }
  }
}

const imageCompressor = new ImageCompressor();

module.exports = {
  ImageCompressor,
  imageCompressor,
  optimizeForWeb: imageCompressor.optimizeForWeb.bind(imageCompressor),
  TEMP_INPUT_DIR, // Экспортируем для использования в middleware
}; 