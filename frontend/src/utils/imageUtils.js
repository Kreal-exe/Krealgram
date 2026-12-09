import { resolveMediaUrl } from './mediaUrlResolver';
import { IMAGE_WIDTHS, handleImageError } from './mediaUrl';
import axios from 'axios';
import { API_URL } from '../config';

const isImageFile = (file) => {
  return file && file.type.startsWith('image/');
};

// Аватар: сжатие в браузере (400 px, WebP/JPEG) → прямая загрузка в Drive → завершение JSON.
// При сбое нового пути — прежний multipart с уже сжатым файлом.
export const uploadAvatar = async (file) => {
  try {
    // Если передан base64, конвертируем в File
    if (typeof file === 'string') {
      const response = await fetch(file);
      const blob = await response.blob();
      const mimeType = response.headers.get('content-type') || 'image/jpeg';
      file = new File([blob], `avatar.${mimeType.split('/')[1]}`, { type: mimeType });
    }

    if (!isImageFile(file)) {
      throw new Error('Файл не является изображением.');
    }

    const { prepareImage } = await import('./mediaPipeline');
    const prepared = await prepareImage(file, { maxSide: 400 });
    const token = localStorage.getItem('token');

    try {
      const { uploadToDrive } = await import('./directUpload');
      const media = await uploadToDrive(prepared, { kind: 'avatar', name: prepared.name });
      const response = await axios.put(
        `${API_URL}/api/users/profile/avatar`,
        { media },
        { headers: { 'Authorization': `Bearer ${token}` } }
      );
      return response.data;
    } catch (directError) {
      console.warn('⚠️ Direct avatar upload failed, using multipart:', directError);
    }

    const formData = new FormData();
    formData.append('avatar', prepared);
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
