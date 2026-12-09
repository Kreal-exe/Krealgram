/**
 * KG12: перекодировка старых GIF-превью роликов в анимированный WebP.
 *
 *   node backend/scripts/migrate-gif-previews.js                  # --dry-run (по умолчанию): только чтение
 *   node backend/scripts/migrate-gif-previews.js --apply [--limit N]
 *   node backend/scripts/migrate-gif-previews.js --rollback <журнал.jsonl>
 *
 * Правила:
 *  - трогаются только файлы с mimeType image/gif (проверяется в Drive через files.get);
 *  - порядок: скачать -> ffmpeg -> загрузить WebP -> записать журнал -> точечный updateOne;
 *    при сбое любого шага до updateOne ссылка в БД остаётся прежней;
 *  - старые GIF в Drive не удаляются;
 *  - если WebP не меньше GIF, запись пропускается.
 * Переменные: MONGO_URI, GOOGLE_*, GOOGLE_DRIVE_PREVIEWS_FOLDER_ID (или GOOGLE_DRIVE_GIFS_FOLDER_ID),
 * FFMPEG_PATH (по умолчанию ffmpeg; нужен libwebp_anim).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const LOG_PATH = path.join(__dirname, 'migrate-gif-previews.log.jsonl');
const TEMP_DIR = path.join(__dirname, '..', 'temp');

// Поля превью у постов (по getPostPreviewSrc на фронте и схеме postModel)
const POST_FIELDS = [
  'thumbnailUrl',
  'gifPreview',
  'mobileThumbnailUrl',
  'preview',
  'externalVideoData.googleDriveData.thumbnailUrl'
];
const MESSAGE_FIELD = 'media.thumbnail';

function getByPath(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

// Drive-URL: uc?id=, /file/d/<id>, proxy-drive/<id>
function extractDriveId(url) {
  if (typeof url !== 'string' || !url) return null;
  const m =
    url.match(/[?&]id=([A-Za-z0-9_-]{10,})/) ||
    url.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ||
    url.match(/\/proxy-drive\/([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : null;
}

function isVideoPost(post) {
  return post.mediaType === 'video' || !!post.videoUrl || !!(post.externalVideoData && post.externalVideoData.platform);
}

function runProcess(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} exit ${code}: ${err}`))));
  });
}

// GIF -> анимированный WebP (libwebp_anim, не libwebp: иначе один кадр)
async function convertGifToWebp(inPath, outPath, ffmpegBin = process.env.FFMPEG_PATH || 'ffmpeg') {
  await runProcess(ffmpegBin, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', inPath,
    '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', '30', '-compression_level', '6', '-loop', '0', '-an',
    outPath
  ]);
}

function appendLog(logPath, entry) {
  fs.appendFileSync(logPath, JSON.stringify(entry) + '\n');
}

/**
 * deps: { Post, Conversation, drive: {getMeta(id), download(id, destPath), upload(buffer, name, mime, folderId)},
 *         convert(inPath, outPath), folderId, logPath, tempDir, log }
 */
async function migrate(deps, opts = {}) {
  const { Post, Conversation, drive, convert, folderId, logPath = LOG_PATH, tempDir = TEMP_DIR } = deps;
  const log = deps.log || console.log;
  const apply = !!opts.apply;
  const limit = opts.limit > 0 ? opts.limit : Infinity;

  const stats = { found: 0, converted: 0, skipped: {}, gifBytes: 0, webpBytes: 0 };
  const skip = (reason) => { stats.skipped[reason] = (stats.skipped[reason] || 0) + 1; };
  const cache = new Map(); // fileId -> {url, gifBytes, webpBytes} | {skip}
  let handled = 0;

  fs.mkdirSync(tempDir, { recursive: true });

  // Возвращает {skip} | {url, gifBytes, webpBytes} | {dry, gifBytes}
  async function processFile(fileId) {
    if (cache.has(fileId)) return cache.get(fileId);
    let result;
    try {
      const meta = await drive.getMeta(fileId);
      if (!meta || meta.mimeType !== 'image/gif') {
        result = { skip: 'not-gif' };
      } else if (!apply) {
        result = { dry: true, gifBytes: Number(meta.size) || 0, name: meta.name };
      } else {
        const stamp = `${process.pid}_${Date.now()}_${fileId.slice(0, 8)}`;
        const inPath = path.join(tempDir, `kg12_${stamp}.gif`);
        const outPath = path.join(tempDir, `kg12_${stamp}.webp`);
        try {
          await drive.download(fileId, inPath);
          const gifBytes = fs.statSync(inPath).size;
          await convert(inPath, outPath);
          const webpBytes = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
          if (!webpBytes) {
            result = { skip: 'empty-webp' };
          } else if (webpBytes >= gifBytes) {
            result = { skip: 'webp-not-smaller' };
          } else {
            const base = String(meta.name || fileId).replace(/\.gif$/i, '');
            const up = await drive.upload(fs.readFileSync(outPath), `${base}.webp`, 'image/webp', folderId);
            const newUrl = up.directUrl || up.secure_url || `https://drive.google.com/uc?id=${up.fileId}`;
            result = { url: newUrl, gifBytes, webpBytes };
          }
        } finally {
          for (const f of [inPath, outPath]) { try { fs.unlinkSync(f); } catch (_) { /* нет файла */ } }
        }
      }
    } catch (e) {
      result = { skip: 'error: ' + (e.message || e).toString().slice(0, 120) };
    }
    cache.set(fileId, result);
    return result;
  }

  // Общий путь для поста и сообщения: target = {collection, _id, messageId?, field, old, update()}
  async function handle(target) {
    if (handled >= limit) return;
    const fileId = extractDriveId(target.old);
    if (!fileId) return; // не Drive-URL: к миграции не относится
    handled++;
    const r = await processFile(fileId);
    if (r.skip) { skip(r.skip); log(`SKIP ${target.collection} ${target._id} ${target.field}: ${r.skip}`); return; }
    stats.found++;
    if (r.dry) {
      stats.gifBytes += r.gifBytes;
      log(`FOUND ${target.collection} ${target._id}${target.messageId ? '/' + target.messageId : ''} ${target.field} gif ${r.gifBytes} B ${target.old}`);
      return;
    }
    try {
      const entry = {
        collection: target.collection,
        _id: String(target._id),
        ...(target.messageId ? { messageId: String(target.messageId) } : {}),
        field: target.field,
        old: target.old,
        new: r.url,
        gifBytes: r.gifBytes,
        webpBytes: r.webpBytes,
        at: new Date().toISOString()
      };
      // журнал до записи в БД: откат по нему безопасен (rollback меняет только поле, равное new)
      appendLog(logPath, entry);
      await target.update(r.url);
      stats.converted++;
      stats.gifBytes += r.gifBytes;
      stats.webpBytes += r.webpBytes;
      log(`OK ${target.collection} ${target._id} ${target.field}: ${r.gifBytes} -> ${r.webpBytes} B`);
    } catch (e) {
      skip('db-error');
      log(`ERROR ${target.collection} ${target._id}: ${e.message}`);
    }
  }

  // --- posts ---
  const postSel = ['mediaType', 'videoUrl', 'externalVideoData.platform', 'image', ...POST_FIELDS].join(' ');
  const posts = await Post.find({ $or: POST_FIELDS.map((f) => ({ [f]: { $type: 'string', $ne: '' } })) })
    .select(postSel).lean();
  for (const post of posts) {
    if (handled >= limit) break;
    for (const field of POST_FIELDS) {
      const old = getByPath(post, field);
      if (typeof old !== 'string' || !old) continue;
      if (!isVideoPost(post)) { if (extractDriveId(old)) skip('photo-post'); continue; }
      if (old === post.image) { skip('same-as-media'); continue; }
      await handle({
        collection: 'posts', _id: post._id, field, old,
        update: (url) => Post.updateOne({ _id: post._id, [field]: old }, { $set: { [field]: url } }, { strict: false })
      });
    }
  }

  // --- messages ---
  const convs = await Conversation.find({ 'messages.media.thumbnail': { $type: 'string', $ne: '' } })
    .select('messages._id messages.media').lean();
  for (const conv of convs) {
    if (handled >= limit) break;
    for (const msg of conv.messages || []) {
      const old = msg.media && msg.media.thumbnail;
      if (typeof old !== 'string' || !old) continue;
      if (msg.media.type !== 'video') { if (extractDriveId(old)) skip('photo-message'); continue; }
      await handle({
        collection: 'conversations', _id: conv._id, messageId: msg._id, field: MESSAGE_FIELD, old,
        update: (url) => Conversation.updateOne(
          { _id: conv._id },
          { $set: { 'messages.$[m].media.thumbnail': url } },
          { arrayFilters: [{ 'm._id': msg._id, 'm.media.thumbnail': old }] }
        )
      });
    }
  }

  const skippedStr = Object.entries(stats.skipped).map(([k, v]) => `${k}=${v}`).join(', ') || '0';
  log(`ИТОГО [${apply ? 'APPLY' : 'DRY-RUN'}]: найдено ${stats.found}, конвертировано ${stats.converted}, ` +
      `пропущено ${skippedStr}, байт до ${stats.gifBytes}, после ${stats.webpBytes}`);
  return stats;
}

async function rollback(deps, logFile) {
  const { Post, Conversation } = deps;
  const log = deps.log || console.log;
  const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let restored = 0;
  for (const e of lines.reverse()) {
    if (e.collection === 'posts') {
      await Post.updateOne({ _id: e._id, [e.field]: e.new }, { $set: { [e.field]: e.old } }, { strict: false });
    } else if (e.collection === 'conversations') {
      await Conversation.updateOne(
        { _id: e._id },
        { $set: { 'messages.$[m].media.thumbnail': e.old } },
        { arrayFilters: [{ 'm._id': e.messageId, 'm.media.thumbnail': e.new }] }
      );
    } else continue;
    restored++;
    log(`ROLLBACK ${e.collection} ${e._id} ${e.field}`);
  }
  log(`ИТОГО ROLLBACK: восстановлено ${restored} из ${lines.length}`);
  return restored;
}

// Реальный Drive-адаптер поверх config/googleDrive.js
function realDrive(googleDrive) {
  return {
    async getMeta(id) {
      const r = await googleDrive.drive.files.get({ fileId: id, fields: 'mimeType,size,name' });
      return r.data;
    },
    async download(id, dest) {
      const r = await googleDrive.drive.files.get({ fileId: id, alt: 'media' }, { responseType: 'stream' });
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(dest);
        r.data.on('error', reject).pipe(out).on('finish', resolve).on('error', reject);
      });
    },
    upload: (buf, name, mime, folder) => googleDrive.uploadFile(buf, name, mime, folder)
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const rb = argv.indexOf('--rollback');
  const apply = argv.includes('--apply') && !argv.includes('--dry-run');
  const li = argv.indexOf('--limit');
  const limit = li >= 0 ? parseInt(argv[li + 1], 10) : 0;

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mongoose = require('mongoose');
  const Post = require('../models/postModel');
  const Conversation = require('../models/conversationModel');
  await mongoose.connect(process.env.MONGO_URI);
  try {
    if (rb >= 0) {
      await rollback({ Post, Conversation }, path.resolve(argv[rb + 1]));
      return;
    }
    const googleDrive = require('../config/googleDrive');
    await googleDrive.initialize();
    if (apply) {
      const enc = await new Promise((res) => {
        const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-encoders']);
        let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('error', () => res('')); p.on('close', () => res(o));
      });
      if (!/libwebp_anim/.test(enc)) throw new Error('ffmpeg без libwebp_anim: задайте FFMPEG_PATH');
    }
    const folderId = process.env.GOOGLE_DRIVE_PREVIEWS_FOLDER_ID || process.env.GOOGLE_DRIVE_GIFS_FOLDER_ID;
    console.log(apply ? 'Режим APPLY' : 'Режим DRY-RUN (без записи)');
    await migrate({ Post, Conversation, drive: realDrive(googleDrive), convert: convertGifToWebp, folderId }, { apply, limit });
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { migrate, rollback, convertGifToWebp, extractDriveId, realDrive, LOG_PATH };