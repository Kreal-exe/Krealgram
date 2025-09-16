#!/usr/bin/env node
/**
 * Проверка доступности превью YouTube для конкретного видео.
 * Перебирает набор стандартных путей картинок и печатает статус.
 */
import fs from 'fs';
import https from 'https';

const videoId = process.argv[2] || 'Z80ihvVv1Mk';

const variants = [
  `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
  `https://img.youtube.com/vi_webp/${videoId}/maxresdefault.webp`,
  `https://img.youtube.com/vi/${videoId}/sddefault.jpg`,
  `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
  `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
  `https://img.youtube.com/vi/${videoId}/default.jpg`,
  // Индексированные кадры
  ...Array.from({ length: 5 }).flatMap((_, i) => [
    `https://img.youtube.com/vi/${videoId}/${i}.jpg`,
    `https://img.youtube.com/vi/${videoId}/${i}.webp`,
  ]),
  // Альтернативный домен i.ytimg.com
  `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
  `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
  `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
  `https://i.ytimg.com/vi/${videoId}/default.jpg`,
];

function head(url) {
  return new Promise((resolve) => {
    const req = https.request(url, { method: 'HEAD' }, (res) => {
      const size = Number(res.headers['content-length'] || 0);
      resolve({ url, status: res.statusCode, size, type: res.headers['content-type'] });
    });
    req.on('error', () => resolve({ url, status: 0, size: 0 }));
    req.end();
  });
}

function get(url) {
  return new Promise((resolve) => {
    https.get(url, (res) => {
      let bytes = 0;
      res.on('data', (chunk) => (bytes += chunk.length));
      res.on('end', () => resolve({ url, status: res.statusCode, size: bytes, type: res.headers['content-type'] }));
    }).on('error', () => resolve({ url, status: 0, size: 0 }));
  });
}

(async () => {
  console.log(`YouTube thumbnail probe for videoId=${videoId}`);
  const results = [];

  for (const url of variants) {
    // Сначала быстрый HEAD
    const h = await head(url);
    // Если сервер не даёт контент-ленгтх или возвращает 200 с маленьким размером, продублируем GET
    if ((h.status === 200 && (!h.size || h.size < 2000)) || h.status === 302 || h.status === 301) {
      const g = await get(url);
      results.push(g);
    } else {
      results.push(h);
    }
  }

  // Отсортировать: сначала успешные и по размеру по убыванию
  results.sort((a, b) => {
    if ((b.status === 200) !== (a.status === 200)) return (b.status === 200) ? 1 : -1;
    return (b.size || 0) - (a.size || 0);
  });

  console.log('\nResults (status size type url):');
  for (const r of results) {
    console.log(`${r.status}\t${r.size}\t${r.type || ''}\t${r.url}`);
  }

  // Предложение лучшего варианта
  const best = results.find(r => r.status === 200 && r.size > 4000);
  if (best) {
    console.log(`\nBest candidate: ${best.url}`);
  } else {
    console.log('\nNo high-quality thumbnail found. Use hqdefault or default as fallback.');
  }
})();


