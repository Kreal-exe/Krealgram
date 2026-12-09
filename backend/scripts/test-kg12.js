// KG12: тест без БД и сети (stub моделей и Drive); ffmpeg — локальный
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { migrate, rollback, convertGifToWebp } = require('./migrate-gif-previews');

const FFMPEG = process.env.FFMPEG_PATH || path.join(os.homedir(), '.local/bin/ffmpeg');
process.env.FFMPEG_PATH = FFMPEG;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kg12-'));
const gif = path.join(tmp, 'src.gif');
const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=300x170:rate=20', gif]);
assert.strictEqual(r.status, 0, 'ffmpeg gif');

const ID_GIF = 'GIFFILEID0000000001';
const ID_JPG = 'JPGFILEID0000000002';

function make({ convert } = {}) {
  const calls = { updatePost: [], updateConv: [], upload: [] };
  const posts = [
    { _id: 'p1', mediaType: 'video', image: 'https://drive.google.com/uc?id=VIDEO0000000000001', thumbnailUrl: `https://drive.google.com/uc?id=${ID_GIF}`, gifPreview: `https://x/proxy-drive/${ID_JPG}` },
    { _id: 'p2', mediaType: 'image', image: 'https://drive.google.com/uc?id=PHOTO0000000000003', thumbnailUrl: `https://drive.google.com/uc?id=${ID_GIF}` }
  ];
  const convs = [{ _id: 'c1', messages: [{ _id: 'm1', media: { type: 'video', thumbnail: `https://drive.google.com/file/d/${ID_GIF}/view` } }] }];
  const q = (arr) => ({ select() { return this; }, lean: async () => arr });
  const deps = {
    Post: { find: () => q(posts), updateOne: async (...a) => { calls.updatePost.push(a); } },
    Conversation: { find: () => q(convs), updateOne: async (...a) => { calls.updateConv.push(a); } },
    drive: {
      getMeta: async (id) => ({ mimeType: id === ID_GIF ? 'image/gif' : 'image/jpeg', size: '100', name: id + '.gif' }),
      download: async (id, dest) => fs.copyFileSync(gif, dest),
      upload: async (buf, name, mime, folder) => {
        calls.upload.push({ len: buf.length, name, mime, folder });
        return { fileId: 'NEWWEBP', directUrl: 'https://drive.google.com/uc?id=NEWWEBP' };
      }
    },
    convert: convert || ((i, o) => convertGifToWebp(i, o, FFMPEG)),
    folderId: 'PREV',
    logPath: path.join(tmp, `log${Math.random().toString(36).slice(2)}.jsonl`),
    tempDir: path.join(tmp, 't'),
    log: () => {}
  };
  return { deps, calls };
}

let n = 0;
const pass = (m) => console.log(`PASS ${++n} ${m}`);

(async () => {
  // 1 dry-run
  let t = make();
  let s = await migrate(t.deps, { apply: false });
  assert.strictEqual(t.calls.updatePost.length + t.calls.updateConv.length + t.calls.upload.length, 0);
  assert(!fs.existsSync(t.deps.logPath));
  assert.strictEqual(s.found, 2);
  pass(`dry-run: ни updateOne, ни uploadFile, ни журнала (найдено ${s.found})`);

  // 2 apply
  t = make();
  s = await migrate(t.deps, { apply: true });
  assert.strictEqual(s.converted, 2);
  assert.strictEqual(t.calls.upload.length, 1, 'дубль fileId загружается один раз');
  assert.strictEqual(t.calls.upload[0].mime, 'image/webp');
  assert.strictEqual(t.calls.upload[0].folder, 'PREV');
  const [pf, pu] = t.calls.updatePost[0];
  assert.deepStrictEqual(pu, { $set: { thumbnailUrl: 'https://drive.google.com/uc?id=NEWWEBP' } });
  assert.strictEqual(pf._id, 'p1');
  const [cf, cu, co] = t.calls.updateConv[0];
  assert.strictEqual(cf._id, 'c1');
  assert.strictEqual(cu.$set['messages.$[m].media.thumbnail'], 'https://drive.google.com/uc?id=NEWWEBP');
  assert.strictEqual(co.arrayFilters[0]['m._id'], 'm1');
  const lines = fs.readFileSync(t.deps.logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(lines.length, 2);
  assert(lines[0].old && lines[0].new && lines[0].webpBytes < lines[0].gifBytes && lines[0].at && lines[0].field === 'thumbnailUrl');
  assert.strictEqual(lines[1].messageId, 'm1');
  assert.deepStrictEqual(fs.readdirSync(t.deps.tempDir), [], 'временные файлы удалены');
  pass(`apply: ffmpeg → uploadFile → updateOne (uc?id=NEWWEBP), журнал 2 строки, temp пуст, ${s.gifBytes} → ${s.webpBytes} B`);
  const logCopy = t.deps.logPath;

  // 3 не-GIF и фото-пост
  assert(s.skipped['not-gif'] === 1 && s.skipped['photo-post'] === 1, JSON.stringify(s.skipped));
  assert(!t.calls.updatePost.some(([f]) => f._id === 'p2'));
  pass('image/jpeg (gifPreview p1) пропущен, фото-пост p2 не тронут');

  // 4 WebP больше GIF
  t = make({ convert: async (i, o) => fs.writeFileSync(o, Buffer.alloc(fs.statSync(i).size + 10)) });
  s = await migrate(t.deps, { apply: true });
  assert.strictEqual(s.converted, 0);
  assert.strictEqual(t.calls.upload.length + t.calls.updatePost.length + t.calls.updateConv.length, 0);
  assert(s.skipped['webp-not-smaller'] >= 1);
  pass('WebP не меньше GIF: запись и загрузка пропущены');

  // 4b сбой загрузки: БД не тронута
  t = make();
  t.deps.drive.upload = async () => { throw new Error('boom'); };
  s = await migrate(t.deps, { apply: true });
  assert.strictEqual(t.calls.updatePost.length + t.calls.updateConv.length, 0);
  assert(!fs.existsSync(t.deps.logPath));
  pass('сбой загрузки: updateOne не вызван, журнала нет');

  // 5 rollback
  t = make();
  await rollback({ ...t.deps }, logCopy);
  assert.strictEqual(t.calls.updatePost.length, 1);
  assert.deepStrictEqual(t.calls.updatePost[0][1], { $set: { thumbnailUrl: `https://drive.google.com/uc?id=${ID_GIF}` } });
  assert.strictEqual(t.calls.updatePost[0][0].thumbnailUrl, 'https://drive.google.com/uc?id=NEWWEBP');
  assert.strictEqual(t.calls.updateConv[0][1].$set['messages.$[m].media.thumbnail'], `https://drive.google.com/file/d/${ID_GIF}/view`);
  pass('rollback: old восстановлен точечно (фильтр по текущему new)');

  // реальная конвертация
  const webp = path.join(tmp, 'o.webp');
  await convertGifToWebp(gif, webp, FFMPEG);
  const g = fs.statSync(gif).size;
  const w = fs.statSync(webp).size;
  const pr = spawnSync(FFMPEG.replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', webp]);
  const frames = parseInt(String(pr.stdout).trim(), 10);
  assert(w < g && frames > 1, `w=${w} g=${g} frames=${frames}`);
  console.log(`REAL: gif ${g} B, webp ${w} B, кадров ${frames}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('ALL PASS');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
