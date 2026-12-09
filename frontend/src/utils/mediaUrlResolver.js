// Тонкий фасад над mediaUrl.js: разбор объектов и placeholder'ы для старых вызовов.
// Вся логика построения URL — в mediaUrl.js.
import { imageSrc, videoSrc, IMAGE_WIDTHS } from './mediaUrl';

const PLACEHOLDERS = {
  image: '/default-post-placeholder.png',
  video: '/video-placeholder.svg',
  avatar: '/default-avatar.png',
  message: null,
};

const URL_KEYS = ['imageUrl', 'image', 'thumbnailUrl', 'videoUrl', 'avatarUrl', 'url', 'secure_url', 'path'];

const placeholderFor = (type) => (type in PLACEHOLDERS ? PLACEHOLDERS[type] : '/default-avatar.png');

/**
 * @param {string|object|null} url
 * @param {'image'|'video'|'avatar'|'message'} type
 * @param {number} [width] ширина картинки (по умолчанию: аватар 400, остальное 1080)
 */
export const resolveMediaUrl = (url, type = 'image', width) => {
  let value = url;
  if (value && typeof value === 'object') {
    const key = URL_KEYS.find((k) => typeof value[k] === 'string' && value[k]);
    value = key ? value[key] : '';
  }
  if (typeof value !== 'string' || !value) return placeholderFor(type);

  const resolved = type === 'video'
    ? videoSrc(value)
    : imageSrc(value, width || (type === 'avatar' ? IMAGE_WIDTHS.avatarLarge : IMAGE_WIDTHS.feed));
  return resolved || placeholderFor(type);
};

export const getImageUrl = (url, width) => resolveMediaUrl(url, 'image', width);
export const getVideoUrl = (url) => resolveMediaUrl(url, 'video');
export const getAvatarUrl = (url) => resolveMediaUrl(url, 'avatar');
/** Сетка профиля, превью в уведомлениях и сообщениях — 400. */
export const getThumbUrl = (url) => resolveMediaUrl(url, 'image', IMAGE_WIDTHS.grid);
