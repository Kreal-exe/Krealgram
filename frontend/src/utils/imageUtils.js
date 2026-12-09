import { resolveMediaUrl } from './mediaUrlResolver';
import { IMAGE_WIDTHS, handleImageError } from './mediaUrl';
import axios from 'axios';
import { API_URL } from '../config';

const isImageFile = (file) => {
  return file && file.type.startsWith('image/');
};

export const compressImage = async (file, maxSizeKB = 500, maxWidth = 1920) => {
  // Заглушка для сжатия изображений
  return file;
};

export const getFileSizeKB = (dataUrl) => {
  return Math.round(dataUrl.length / 1024);
}; 

// Возвращаем оригинальный файл без сжатия
export const compressPostImage = (file) => {
  return Promise.resolve(file);
};

export const compressAvatar = async (file) => {
  try {
    // Проверяем, что файл является изображением
    if (!isImageFile(file)) {
      throw new Error('Файл не является изображением.');
    }

    

    // Проверяем, является ли файл HDR (HEIC/HEIF)
    const isHDR = file.type === 'image/heic' || file.type === 'image/heif' || 
                 file.name.toLowerCase().includes('hdr') ||
                 file.name.toLowerCase().includes('dolby') ||
                 file.name.toLowerCase().endsWith('.heic') || 
                 file.name.toLowerCase().endsWith('.heif');
    
    let processedFile = file;
    
    if (isHDR) {
      
      try {
        // Для HDR изображений используем более высокое качество конвертации
        const convertedBlob = await (await import('heic2any')).default({
          blob: file,
          toType: 'image/jpeg',
          quality: 0.95 // Высокое качество для HDR
        });
        
        processedFile = new File([convertedBlob], file.name.replace(/\.(heic|heif)$/i, '.jpg'), {
          type: 'image/jpeg',
          lastModified: Date.now()
        });
        
        
      } catch (conversionError) {
        console.warn('⚠️ HDR/HEIF conversion failed for avatar, using original file:', conversionError);
        processedFile = file;
      }
    }

    return new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const img = new Image();
      
      img.onload = () => {
        // Сохраняем оригинальный размер для достижения 3.4MB
        const maxWidth = img.width;
        const maxHeight = img.height;
        let { width, height } = img;

        if (width > height) {
          if (width > maxWidth) {
            height = (height * maxWidth) / width;
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = (width * maxHeight) / height;
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;

        

        // Рисуем изображение на canvas с правильной ориентацией
        ctx.drawImage(img, 0, 0, width, height);
        
        // Конвертируем в blob с качеством 65% для достижения 3-3.4MB
        canvas.toBlob((blob) => {
          if (blob) {
            const compressedFile = new File([blob], processedFile.name, {
              type: 'image/jpeg',
              lastModified: Date.now()
            });
            
            resolve(compressedFile);
          } else {
            reject(new Error('Failed to compress avatar'));
          }
        }, 'image/jpeg', 0.65); // Качество 65% для достижения 3-3.4MB
      };
      
      img.onerror = () => reject(new Error('Failed to load avatar image'));
      img.src = URL.createObjectURL(processedFile);
    });
  } catch (error) {
    console.error('Ошибка сжатия аватара:', error);
    return file; // Возвращаем оригинальный файл в случае ошибки
  }
};

export const uploadAvatar = async (file) => {
  try {
    // Если передан base64, конвертируем в File
    if (typeof file === 'string') {
      const response = await fetch(file);
      const blob = await response.blob();
      const mimeType = response.headers.get('content-type') || 'image/jpeg';
      file = new File([blob], `avatar.${mimeType.split('/')[1]}`, { type: mimeType });
    }

    // Проверяем, что файл является изображением
    if (!isImageFile(file)) {
      throw new Error('Файл не является изображением.');
    }

    // Сжимаем изображение на клиенте (как для постов)
    const compressedFile = await compressAvatar(file);

    // Создаем FormData для загрузки
    const formData = new FormData();
    formData.append('avatar', compressedFile);

    const token = localStorage.getItem('token');
    const response = await axios.put(
      `${API_URL}/api/users/profile/avatar`,
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
          'Authorization': `Bearer ${token}`
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Ошибка загрузки аватара:', error);
    throw error;
  }
};

// Алиасы для обратной совместимости
export const getImageUrl = (url, width) => resolveMediaUrl(url, 'image', typeof width === 'number' ? width : undefined);
// Превью для сетки профиля и мелких карточек (400)
export const getThumbUrl = (url) => resolveMediaUrl(url, 'image', IMAGE_WIDTHS.grid);

// Функция для получения thumbnail версии аватара (150)
export const getAvatarThumbnailUrl = (avatarPath) => {
  if (!avatarPath) {
    return '/default-avatar.png';
  }
  return resolveMediaUrl(avatarPath, 'avatar', IMAGE_WIDTHS.avatar);
};

// Синхронная версия для использования в компонентах
export const getAvatarUrl = (avatarPath) => {
  if (!avatarPath) {
    return '/default-avatar.png';
  }
  return resolveMediaUrl(avatarPath, 'avatar');
};

// Улучшенная функция для получения URL видео с оптимизацией для мобильных устройств
export const getVideoUrl = (videoPath, options = {}) => {
  if (!videoPath) return null;
  
  // Используем улучшенную обработку из mediaUrlResolver
  return resolveMediaUrl(videoPath, 'video');
};

// Аватар не загрузился: один повтор через Worker (если задан VITE_MEDIA_URL), без кэш-бастера
export const refreshAvatarOnError = (imgElement, avatarPath) => {
  if (!imgElement || !avatarPath || avatarPath.includes('default-avatar.png')) {
    return;
  }
  handleImageError({ target: imgElement }, avatarPath, '/default-avatar.png');
};

// Функция для проверки состояния прокси (всегда возвращает true, так как прокси должен работать всегда)
export const checkProxyStatus = async () => {
  // Всегда считаем, что прокси работает
  localStorage.removeItem('proxyBroken');
  return true;
};
