// config.js
// Адрес API задаётся в Vercel (VITE_API_URL, VITE_SOCKET_URL). Фолбэк на локальный бэкенд — только в dev.

const trimSlash = (u) => (u || '').replace(/\/+$/, '');
const toWs = (url) => url.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');

export const LOCAL_URL = 'http://localhost:3000';
// Бэкенд на Railway (публичный адрес, не секрет). Старый адрес Render из настроек Vercel игнорируем — сервис закрыт.
export const PROD_API_URL = 'https://krealgram-backend-production.up.railway.app';
const envApi = trimSlash(import.meta.env.VITE_API_URL);
const envApiOk = envApi && !/onrender\.com/i.test(envApi) ? envApi : '';
export const REMOTE_URL = envApiOk || (import.meta.env.DEV ? LOCAL_URL : PROD_API_URL);

if (!REMOTE_URL) {
  console.error('VITE_API_URL не задан: укажите адрес бэкенда в настройках сборки');
}

export let API_URL = REMOTE_URL;
const envSocket = trimSlash(import.meta.env.VITE_SOCKET_URL);
const envSocketOk = envSocket && !/onrender\.com/i.test(envSocket) ? envSocket : '';
export let SOCKET_URL = envSocketOk || toWs(REMOTE_URL);

export function setApiUrl(url) {
  API_URL = url || REMOTE_URL;
  window.API_URL = API_URL;
}

export async function checkAndSetApiUrl() {
  // Проверяем хост для определения среды
  const hostname = window.location.hostname;
  const isLocalhost = ['localhost', '127.0.0.1'].includes(hostname);
  const isKrealgram = ['krealgram.com', 'www.krealgram.com', 'krealgram.vercel.app'].includes(hostname);
  
  // Список разрешенных доменов
  const allowedDomains = [
    'krealgram.com', 
    'www.krealgram.com', 
    'krealgram.vercel.app', 
    'localhost', 
    '127.0.0.1'
  ];



  // Проверяем, что текущий домен разрешен
  const isDomainAllowed = allowedDomains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));

  if (!isDomainAllowed) {
    setApiUrl(REMOTE_URL);
    return;
  }
  
  // Для доменов Krealgram всегда используем удаленный URL
  if (isKrealgram) {
    setApiUrl(REMOTE_URL);
    SOCKET_URL = envSocketOk || toWs(REMOTE_URL);
    return;
  }

  // Если локальная разработка - пытаемся использовать локальный бэкенд
  if (isLocalhost) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const response = await fetch(`${LOCAL_URL}/api/auth/ping`, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Origin': window.location.origin,
          'Accept': 'application/json'
        }
      });

      clearTimeout(timeoutId);

      const responseBody = await response.json();

      if (response.ok && responseBody.status === 'ok') {
        setApiUrl(LOCAL_URL);
        SOCKET_URL = toWs(LOCAL_URL);
        return;
      }
    } catch (error) {
      // Если локальный бэкенд недоступен, явно переключаемся на удаленный
      setApiUrl(REMOTE_URL);
      SOCKET_URL = envSocketOk || toWs(REMOTE_URL);
      return;
    }
  }

  // Если локальный бэкенд недоступен или это не локальная среда - используем удаленный
  setApiUrl(REMOTE_URL);
  SOCKET_URL = trimSlash(import.meta.env.VITE_SOCKET_URL) || toWs(REMOTE_URL);
}

// Добавляем функцию для проверки текущего домена
export function getCurrentDomain() {
  const hostname = window.location.hostname;
  const allowedDomains = {
    'krealgram.com': 'krealgram.com',
    'www.krealgram.com': 'krealgram.com',
    'krealgram.vercel.app': 'krealgram.vercel.app',
    'localhost': 'localhost',
    '127.0.0.1': 'localhost'
  };

  return allowedDomains[hostname] || hostname;
}