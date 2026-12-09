import { imageSrc, IMAGE_WIDTHS } from './mediaUrl';

// Утилиты для работы с видео

const VIDEO_PLACEHOLDER = '/video-placeholder.svg';
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i;

// Видео-пост: ролик лежит в поле image/imageUrl, поэтому его нельзя брать как картинку (F-04)
export const isVideoPost = (post) => {
  if (!post) return false;
  if (post.mediaType === 'video' || post.type === 'video' || post.videoUrl || post.video || post.youtubeData) return true;
  const main = post.image || post.imageUrl;
  return typeof main === 'string' && (VIDEO_EXT_RE.test(main) || main.includes('/video/upload/'));
};

// Получение thumbnail для видео
export const getVideoThumbnail = (videoUrl, options = {}) => {
  // Возвращаем оригинальный URL, если нет специальной обработки
    return videoUrl;
};

// Получение статичного превью для fallback
export const getStaticThumbnail = (post) => {
  if (!post) return VIDEO_PLACEHOLDER;

  // Приоритет: новые поля с backend -> старые поля -> placeholder
  if (post.mobileThumbnailUrl) {
    return imageSrc(post.mobileThumbnailUrl, IMAGE_WIDTHS.grid) || VIDEO_PLACEHOLDER;
  }

  if (post.thumbnailUrl) {
    return imageSrc(post.thumbnailUrl, IMAGE_WIDTHS.grid) || VIDEO_PLACEHOLDER;
  }

  return VIDEO_PLACEHOLDER;
};

// Превью поста для сетки профиля, уведомлений, сообщений, поиска (400).
// У видео-поста поле image — сам ролик, поэтому берём только отдельные превью (F-04).
export const getPostPreviewSrc = (post, width = IMAGE_WIDTHS.grid) => {
  if (!post) return '/default-post-placeholder.png';
  const video = isVideoPost(post);
  const sources = video
    ? [post.thumbnailUrl, post.mobileThumbnailUrl, post.gifPreview, post.preview, post.youtubeData?.thumbnailUrl]
    : [post.thumbnailUrl, post.imageUrl, post.image, post.youtubeData?.thumbnailUrl, post.preview, post.gifPreview];
  for (const source of sources) {
    const resolved = imageSrc(source, width);
    if (resolved) return resolved;
  }
  return video ? VIDEO_PLACEHOLDER : '/default-post-placeholder.png';
};

// Получение превью для любого типа медиа (для модалки и фоновых изображений)
export const getMediaThumbnail = (post, width = IMAGE_WIDTHS.feed) => {
  if (!post) return '/video-placeholder.svg';

  // Приоритет: новые поля с backend для мобильных превью
  if (post.mobileThumbnailUrl) {
    return imageSrc(post.mobileThumbnailUrl, width) || VIDEO_PLACEHOLDER;
  }
  
  if (post.thumbnailUrl) {
    return imageSrc(post.thumbnailUrl, width) || VIDEO_PLACEHOLDER;
  }

  // YouTube видео - возвращаем статичный thumbnail
  if (post.youtubeData && post.youtubeData.thumbnailUrl) {
    return post.youtubeData.thumbnailUrl;
  }

  // Проверяем YouTube URL
  let youtubeId = null;
  
  if (post.videoUrl) {
    // Стандартный YouTube URL
    if (post.videoUrl.includes('youtube.com/watch?v=')) {
      const match = post.videoUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
    // Короткий YouTube URL
    else if (post.videoUrl.includes('youtu.be/')) {
      const match = post.videoUrl.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
    // Embed URL
    else if (post.videoUrl.includes('youtube.com/embed/')) {
      const match = post.videoUrl.match(/embed\/([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
  }

  if (youtubeId) {
    return `https://img.youtube.com/vi/${youtubeId}/maxresdefault.jpg`;
  }

  // Видео без собственного превью — placeholder, не сам ролик
  if (isVideoPost(post)) {
    return VIDEO_PLACEHOLDER;
  }

  // Для изображений
  return imageSrc(post.imageUrl || post.image, width) || VIDEO_PLACEHOLDER;
};

// Получение GIF превью для VideoPreview в ленте
export const getVideoPreviewThumbnail = (post, options = {}) => {
  if (!post) return '/video-placeholder.svg';

  // Приоритет: новые поля с backend для мобильных превью
  if (post.mobileThumbnailUrl) {
    return imageSrc(post.mobileThumbnailUrl, IMAGE_WIDTHS.grid) || VIDEO_PLACEHOLDER;
  }
  
  if (post.thumbnailUrl) {
    return imageSrc(post.thumbnailUrl, IMAGE_WIDTHS.grid) || VIDEO_PLACEHOLDER;
  }

  // YouTube видео - возвращаем статичный thumbnail
  if (post.youtubeData && post.youtubeData.thumbnailUrl) {
    return post.youtubeData.thumbnailUrl;
  }

  // Проверяем YouTube URL
  let youtubeId = null;
  
  if (post.videoUrl) {
    // Стандартный YouTube URL
    if (post.videoUrl.includes('youtube.com/watch?v=')) {
      const match = post.videoUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
    // Короткий YouTube URL
    else if (post.videoUrl.includes('youtu.be/')) {
      const match = post.videoUrl.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
    // Embed URL
    else if (post.videoUrl.includes('youtube.com/embed/')) {
      const match = post.videoUrl.match(/embed\/([a-zA-Z0-9_-]{11})/);
      youtubeId = match ? match[1] : null;
    }
  }

  if (youtubeId) {
    return `https://img.youtube.com/vi/${youtubeId}/maxresdefault.jpg`;
  }

  // Cloudinary-ролик: GIF-превью трансформацией ссылки
  const videoUrl = post.videoUrl || post.video || post.image || post.imageUrl;
  if (typeof videoUrl === 'string' && videoUrl.includes('/video/upload/')) {
    const isMobile = window.innerWidth <= 900;
    const gifParams = isMobile
      ? (videoUrl.includes('.webm') ? 'w_300,c_scale,f_gif,fl_animated,q_70' : 'w_300,c_scale,f_gif,q_70')
      : (videoUrl.includes('.webm') ? 'w_400,c_scale,f_gif,fl_animated,q_80' : 'w_400,c_scale,f_gif,q_80');
    return videoUrl.replace('/video/upload/', `/video/upload/${gifParams}/`);
  }

  // Превью ролика никогда не берётся из самого ролика (F-04)
  return VIDEO_PLACEHOLDER;
};

// Создание встраиваемого URL для YouTube
export const createYouTubeEmbedUrl = (url) => {
  const videoId = extractYouTubeId(url);
  
  if (!videoId) return url;
  
  // Создаем embed URL с дополнительными параметрами
  return `https://www.youtube.com/embed/${videoId}?` + 
         'enablejsapi=1' +
         '&origin=' + encodeURIComponent(window.location.origin) +
         '&rel=0' +
         '&showinfo=0' +
         '&modestbranding=1' +
         '&iv_load_policy=3' +
         '&disablekb=1' +
         '&autoplay=0' +
         '&controls=1';
};

// Проверка является ли URL видео ссылкой
export const isVideoUrl = (url) => {
  const videoPatterns = [
    /youtube\.com\/watch\?v=/,
    /youtu\.be\//,
    /tiktok\.com\/@[\w.-]+\/video\/\d+/,
    /vm\.tiktok\.com\/[\w.-]+/,
    /vk\.com\/video/,
    /vkvideo\.ru\/video/,
    /instagram\.com\/(?:p|reel)\//
  ];

  return videoPatterns.some(pattern => pattern.test(url));
}; 

// Создание данных YouTube для модальных окон
export const createYouTubeData = (url) => {
  if (!url) return null;

  const videoId = extractYouTubeId(url);
  if (!videoId) return null;

  return {
    videoId,
    embedUrl: `https://www.youtube.com/embed/${videoId}`,
    thumbnailUrl: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
    mobileThumbnailUrl: `https://img.youtube.com/vi/${videoId}/default.jpg`,
    platform: 'youtube',
    originalUrl: url
  };
};

// Извлечение YouTube ID из различных форматов URL
export const extractYouTubeId = (url) => {
  if (!url) return null;
  
  // Массив регулярных выражений для разных форматов YouTube URL
  const patterns = [
    /(?:https?:\/\/)?(?:www\.)?youtube\.com\/(?:[^\/\n\s]+\/\S+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)([a-zA-Z0-9_-]{11})/,
    /(?:https?:\/\/)?youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /(?:https?:\/\/)?(?:www\.)?youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
    /(?:https?:\/\/)?img\.youtube\.com\/vi\/([a-zA-Z0-9_-]{11})/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) {
      return match[1];
  }
  }

  return null;
};
