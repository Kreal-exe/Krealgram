const axios = require('axios');

/**
 * Простой Instagram видео экстрактор
 * Единственный рабочий метод — Reels API (остальные удалены в KG6 как неиспользуемые)
 */

// Специальная обработка для Reels
async function extractViaReelsAPI(url) {
  try {
    console.log('🔍 Trying Instagram Reels specific extraction...');
    
    // Извлекаем shortcode из URL
    const shortcodeMatch = url.match(/\/(?:p|reel)\/([^\/\?]+)/);
    if (!shortcodeMatch) {
      throw new Error('Invalid Instagram URL format');
    }
    
    const shortcode = shortcodeMatch[1];
    const isReel = url.includes('/reel/');
    
    if (!isReel) {
      throw new Error('Not a Reel URL');
    }
    
    // Простой подход: получаем HTML страницу и ищем видео URL
    const response = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1'
      },
      timeout: 15000
    });
    
    const html = response.data;
    
    // Ищем видео URL в различных форматах
    const videoPatterns = [
      /"video_url":"([^"]+)"/,
      /"contentUrl":"([^"]+)"/,
      /<meta property="og:video" content="([^"]+)"/,
      /<meta property="og:video:url" content="([^"]+)"/,
      /<meta property="og:video:secure_url" content="([^"]+)"/,
      /"url":"([^"]*\.mp4[^"]*)"/,
      /"url":"([^"]*video[^"]*)"/,
      /"src":"([^"]*\.mp4[^"]*)"/,
      /"src":"([^"]*video[^"]*)"/
    ];
    
    for (const pattern of videoPatterns) {
      const match = html.match(pattern);
      
      if (match && match[1]) {
        let videoUrl = match[1];
        
        // Очищаем URL от экранированных символов
        videoUrl = videoUrl
          .replace(/\\u0026/g, '&')
          .replace(/\\u002F/g, '/')
          .replace(/\\u003D/g, '=')
          .replace(/\\u002B/g, '+')
          .replace(/\\u002D/g, '-')
          .replace(/\\u005F/g, '_')
          .replace(/\\u002E/g, '.')
          .replace(/\\u003F/g, '?')
          .replace(/\\u003A/g, ':')
          .replace(/\\\\/g, '\\')
          // Дополнительная обработка для двойного экранирования
          .replace(/\\u00253D/g, '=')
          .replace(/\\u00252F/g, '/')
          .replace(/\\u00252B/g, '+')
          .replace(/\\u00252D/g, '-')
          .replace(/\\u00255F/g, '_')
          .replace(/\\u00252E/g, '.')
          .replace(/\\u00253F/g, '?')
          .replace(/\\u00253A/g, ':')
          // Финальная очистка от оставшихся обратных слешей
          .replace(/\\/g, '');
        
        // Проверяем, что это действительно видео URL
        if (videoUrl.includes('cdninstagram.com') || videoUrl.includes('.mp4') || videoUrl.includes('video')) {
          const metaTitleMatch = html.match(/<meta property="og:title" content="([^"]+)"/);
          const metaDescMatch = html.match(/<meta property="og:description" content="([^"]+)"/);
          return {
            success: true,
            platform: 'instagram',
            videoUrl: videoUrl,
            thumbnailUrl: null,
            title: metaTitleMatch ? metaTitleMatch[1] : 'Instagram Reel',
            description: metaDescMatch ? metaDescMatch[1] : null,
            author: 'Unknown',
            originalUrl: url
          };
        }
      }
    }
    
    throw new Error('No Reel data found in HTML');
    
  } catch (error) {
    console.log('❌ Instagram Reels API method failed:', error.message);
    throw error;
  }
}

// Основная функция экстрактора
async function extractInstagramVideo(url) {
  console.log(`🚀 Starting Instagram video extraction for: ${url}`);
  
  // Проверяем, что это действительно Instagram URL
  if (!url.includes('instagram.com')) {
    throw new Error('Not an Instagram URL');
  }
  
  // Нормализуем: всегда пробуем как Reel
  let normalizedUrl = url;
  const pMatch = url.match(/^(https?:\/\/[^/]+)\/(?:p|reel)\/([^\/\?#]+)(.*)$/);
  if (pMatch) {
    const base = pMatch[1];
    const shortcode = pMatch[2];
    normalizedUrl = `${base}/reel/${shortcode}/`;
    if (normalizedUrl !== url) {
      console.log(`🔁 Normalized to Reel URL: ${normalizedUrl}`);
    }
  }
  
  // Используем только Reels метод
  const extractionMethods = [
    extractViaReelsAPI
  ];
  
  let lastError = null;
  
  for (const method of extractionMethods) {
    try {
      const result = await method(normalizedUrl);
      if (result && result.success && result.videoUrl) {
        console.log('✅ Instagram video extraction successful!');
        console.log(`📹 Video URL: ${result.videoUrl}`);
        console.log(`🖼️ Thumbnail: ${result.thumbnailUrl}`);
        console.log(`📝 Title: ${result.title}`);
        return result;
      }
    } catch (error) {
      lastError = error;
      console.log(`⚠️ Method failed: ${error.message}`);
    }
  }
  
  console.log('❌ All Instagram extraction methods failed');
  console.log('📝 Note: Instagram may have blocked extraction methods');
  
  if (lastError && (lastError.message.includes('VIDEO_RESTRICTED_18_PLUS') || lastError.message.includes('VIDEO_REQUIRES_LOGIN'))) {
    throw lastError;
  } else {
    throw new Error(`Instagram extraction failed: ${lastError?.message || 'Unknown error'}`);
  }
}

module.exports = {
  extractInstagramVideo
};
