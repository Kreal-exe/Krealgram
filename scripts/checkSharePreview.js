#!/usr/bin/env node

const cheerio = require('cheerio');

const TARGET_URL = process.argv[2];

if (!TARGET_URL) {
  console.error('Usage: node scripts/checkSharePreview.js <post-url>');
  console.error('Example: node scripts/checkSharePreview.js https://krealgram.com/post/xxxxxxxxxxxxxxxxxxxx');
  process.exit(1);
}

const USER_AGENT =
  process.env.SHARE_CHECK_UA ||
  'TelegramBot/1.0 (+https://core.telegram.org/bots)';

const INTERESTING_META = [
  'og:site_name',
  'og:url',
  'og:type',
  'og:title',
  'og:description',
  'og:image',
  'og:video',
  'og:video:type',
  'twitter:card',
  'twitter:title',
  'twitter:description',
  'twitter:image'
];

const formatRow = (key, value) => {
  const cleanValue = value ? value.trim() : '';
  if (!cleanValue) return null;
  return `${key.padEnd(18)} ${cleanValue}`;
};

(async () => {
  console.log(`Fetching ${TARGET_URL}`);
  const response = await fetch(TARGET_URL, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'
    }
  });

  console.log(`Status: ${response.status}`);
  if (!response.ok) {
    const text = await response.text();
    console.error('Failed to load page:');
    console.error(text.slice(0, 400));
    process.exit(1);
  }

  const html = await response.text();
  const $ = cheerio.load(html);

  const results = [];
  for (const metaName of INTERESTING_META) {
    const selector = `meta[property="${metaName}"], meta[name="${metaName}"]`;
    const content = $(selector).attr('content');
    const formatted = formatRow(metaName, content);
    if (formatted) {
      results.push(formatted);
    }
  }

  if (!results.length) {
    console.warn('No Open Graph or Twitter meta tags were found in the response.');
  } else {
    console.log('Extracted metadata:');
    for (const line of results) {
      console.log(`  ${line}`);
    }
  }

  const redirectMatch = html.match(/window\.location\.replace\((['"])(.+?)\1\)/);
  if (redirectMatch) {
    console.log('\nRedirect target detected:', redirectMatch[2]);
  }

  const preview = html.replace(/\s+/g, ' ').slice(0, 200);
  console.log('\nHTML preview:', preview, html.length > 200 ? '…' : '');
})().catch((error) => {
  console.error('Unexpected error while checking preview:', error);
  process.exit(1);
});
