// Тесты KG10 без БД и без сети: прямая загрузка в Drive. Drive, fetch и модели — stub.
// Запуск: node backend/scripts/test-kg10.js
process.env.JWT_SECRET = 'test-secret-kg10';
process.env.NODE_ENV = 'test';
process.env.GOOGLE_DRIVE_POSTS_FOLDER_ID = 'F_POSTS';
process.env.GOOGLE_DRIVE_VIDEOS_FOLDER_ID = 'F_VIDEOS';
process.env.GOOGLE_DRIVE_AVATARS_FOLDER_ID = 'F_AVATARS';
process.env.GOOGLE_DRIVE_MESSAGES_FOLDER_ID = 'F_MESSAGES';
process.env.GOOGLE_DRIVE_GIFS_FOLDER_ID = 'F_GIFS';

const assert = require('assert');
const mongoose = require('mongoose');

const results = [];
const check = (name, fn) =>
  Promise.resolve().then(fn)
    .then(() => results.push([name, true]))
    .catch((e) => results.push([name, false, e && e.message]));

const fakeRes = () => {
  const r = { statusCode: 200, body: undefined };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};

const ID1 = '64b000000000000000000001';
const ID2 = '64b000000000000000000002';
const ORIGIN = 'https://krealgram.com';
const user1 = { _id: ID1, id: ID1, username: 'u1' };
const user2 = { _id: ID2, id: ID2, username: 'u2' };

// stub Google Drive: хранилище файлов + журнал вызовов
const googleDrive = require('../config/googleDrive');
const driveFiles = {};
const permCalls = [];
googleDrive.isInitialized = true;
googleDrive.auth = { getAccessToken: async () => ({ token: 'access-token' }) };
googleDrive.drive = {
  files: {
    get: async ({ fileId }) => {
      if (!driveFiles[fileId]) throw Object.assign(new Error('404'), { code: 404 });
      return { data: driveFiles[fileId] };
    }
  },
  permissions: { create: async (args) => { permCalls.push(args); return {}; } }
};
googleDrive.deleteFile = async () => true;

const fetchCalls = [];
global.fetch = async (url, opts) => {
  fetchCalls.push({ url, opts });
  return { ok: true, headers: { get: (h) => (h.toLowerCase() === 'location' ? 'https://upload.stub/session?id=1' : null) } };
};

const uploadController = require('../controllers/uploadController');
const directUpload = require('../utils/directUpload');
const postController = require('../controllers/postController');
const userController = require('../controllers/userController');
const conversationController = require('../controllers/conversationController');
const Post = require('../models/postModel');
const User = require('../models/userModel');
const Conversation = require('../models/conversationModel');

const sessionReq = (body, origin = ORIGIN, user = user1) => ({
  body, user, get: (h) => (h.toLowerCase() === 'origin' ? (origin || undefined) : undefined)
});
const goodBody = { kind: 'post', name: 'a b.jpg', mimeType: 'image/jpeg', size: 1000 };

const putFile = (sid, id, over = {}) => {
  driveFiles[id] = {
    id, name: `${sid}_x.jpg`, mimeType: 'image/jpeg', size: '1000',
    parents: ['F_POSTS'], trashed: false, ...over
  };
};
const tokenOf = (uid, kind, sid) => directUpload.signUploadToken({ uid, kind, sid });

(async () => {
  await check('1 сессия: 200, uploadUrl из Location, в запросе Origin и X-Upload-Content-Length, имя с sid, папка', async () => {
    fetchCalls.length = 0;
    const res = fakeRes();
    await uploadController.createSession(sessionReq(goodBody), res);
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.uploadUrl, 'https://upload.stub/session?id=1');
    assert.strictEqual(res.body.maxBytes, 100 * 1024 * 1024);
    const { headers, body } = fetchCalls[0].opts;
    assert.strictEqual(headers.Origin, ORIGIN);
    assert.strictEqual(headers['X-Upload-Content-Length'], '1000');
    assert.strictEqual(headers['X-Upload-Content-Type'], 'image/jpeg');
    assert.strictEqual(headers.Authorization, 'Bearer access-token');
    const meta = JSON.parse(body);
    assert.deepStrictEqual(meta.parents, ['F_POSTS']);
    const payload = directUpload.verifyUploadToken(res.body.uploadToken);
    assert.strictEqual(payload.uid, ID1);
    assert.strictEqual(payload.kind, 'post');
    assert.ok(meta.name.startsWith(`${payload.sid}_`));
  });

  await check('1b видео поста идёт в папку VIDEOS, превью — в GIFS', async () => {
    fetchCalls.length = 0;
    await uploadController.createSession(sessionReq({ kind: 'post', name: 'v.mp4', mimeType: 'video/mp4', size: 5 }), fakeRes());
    await uploadController.createSession(sessionReq({ kind: 'preview', name: 'p.webp', mimeType: 'image/webp', size: 5 }), fakeRes());
    assert.deepStrictEqual(JSON.parse(fetchCalls[0].opts.body).parents, ['F_VIDEOS']);
    assert.deepStrictEqual(JSON.parse(fetchCalls[1].opts.body).parents, ['F_GIFS']);
  });

  await check("2 kind='evil' → 400 (и constructor/__proto__ тоже)", async () => {
    for (const kind of ['evil', 'constructor', '__proto__', undefined]) {
      const res = fakeRes();
      await uploadController.createSession(sessionReq({ ...goodBody, kind }), res);
      assert.strictEqual(res.statusCode, 400, String(kind));
    }
    const res = fakeRes();
    await uploadController.createSession(sessionReq({ ...goodBody, mimeType: 'application/x-msdownload' }), res);
    assert.strictEqual(res.statusCode, 400);
  });

  await check('3 size > max → 413 (post 100 МБ, avatar 10 МБ, preview 5 МБ)', async () => {
    const MB = 1024 * 1024;
    for (const [kind, mimeType, size] of [
      ['post', 'image/jpeg', 100 * MB + 1], ['avatar', 'image/jpeg', 10 * MB + 1], ['preview', 'image/webp', 5 * MB + 1]
    ]) {
      const res = fakeRes();
      await uploadController.createSession(sessionReq({ kind, name: 'f', mimeType, size }), res);
      assert.strictEqual(res.statusCode, 413, kind);
    }
  });

  await check('4 Origin не из списка или отсутствует → 403, Drive не вызывается', async () => {
    fetchCalls.length = 0;
    for (const origin of ['https://evil.example', null, 'https://krealgram.com.evil.example']) {
      const res = fakeRes();
      await uploadController.createSession(sessionReq(goodBody, origin), res);
      assert.strictEqual(res.statusCode, 403, String(origin));
    }
    assert.strictEqual(fetchCalls.length, 0);
  });

  const makePostReq = (user, body) => ({ user, body, file: undefined });
  const stubPostModels = () => {
    let saved;
    Post.prototype.save = async function () { saved = this; return this; };
    Post.findById = () => ({ populate: async () => saved });
    User.findByIdAndUpdate = async () => ({});
    User.findById = () => ({ populate() { return this; }, select() { return this; }, lean: async () => ({ followers: [] }) });
    return () => saved;
  };

  await check('5 createPost с uploadToken другого пользователя → 403', async () => {
    stubPostModels();
    putFile('sid5', 'FILE5');
    const res = fakeRes();
    await postController.createPost(makePostReq(user2, { caption: 'c', media: { fileId: 'FILE5', uploadToken: tokenOf(ID1, 'post', 'sid5') } }), res);
    assert.strictEqual(res.statusCode, 403, JSON.stringify(res.body));
    // токен другого вида и мусорный токен
    const res2 = fakeRes();
    await postController.createPost(makePostReq(user1, { media: { fileId: 'FILE5', uploadToken: tokenOf(ID1, 'avatar', 'sid5') } }), res2);
    assert.strictEqual(res2.statusCode, 403);
    const res3 = fakeRes();
    await postController.createPost(makePostReq(user1, { media: { fileId: 'FILE5', uploadToken: 'junk' } }), res3);
    assert.strictEqual(res3.statusCode, 403);
  });

  await check('6 файл без префикса sid / не в папке / слишком большой → 403/413, permissions.create не вызван', async () => {
    stubPostModels();
    permCalls.length = 0;
    putFile('other', 'FILE6a'); // имя начинается с чужого sid
    putFile('sid6', 'FILE6b', { parents: ['F_AVATARS'] }); // чужая папка
    putFile('sid6', 'FILE6c', { size: String(101 * 1024 * 1024) });
    const cases = [['FILE6a', 403], ['FILE6b', 403], ['FILE6c', 413], ['NOPE_FILE', 400]];
    for (const [id, code] of cases) {
      const res = fakeRes();
      await postController.createPost(makePostReq(user1, { media: { fileId: id, uploadToken: tokenOf(ID1, 'post', 'sid6') } }), res);
      assert.strictEqual(res.statusCode, code, id + ' ' + JSON.stringify(res.body));
    }
    assert.strictEqual(permCalls.length, 0);
  });

  await check('7 корректный createPost → пост с uc?id, превью в thumbnailUrl, permissions.create anyone/reader', async () => {
    const getSaved = stubPostModels();
    permCalls.length = 0;
    putFile('sid7', 'VIDEO7', { name: 'sid7_v.mp4', mimeType: 'video/mp4', parents: ['F_VIDEOS'] });
    putFile('sid7p', 'PREV7', { name: 'sid7p_p.webp', mimeType: 'image/webp', parents: ['F_GIFS'], size: '2000' });
    const res = fakeRes();
    await postController.createPost(makePostReq(user1, {
      caption: 'hi',
      media: { fileId: 'VIDEO7', uploadToken: tokenOf(ID1, 'post', 'sid7') },
      preview: { fileId: 'PREV7', uploadToken: tokenOf(ID1, 'preview', 'sid7p') }
    }), res);
    assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));
    const post = getSaved();
    assert.strictEqual(post.image, 'https://drive.google.com/uc?id=VIDEO7');
    assert.strictEqual(post.mediaType, 'video');
    assert.strictEqual(post.thumbnailUrl, 'https://drive.google.com/uc?id=PREV7');
    assert.strictEqual(permCalls.length, 2);
    assert.deepStrictEqual(permCalls[0], { fileId: 'VIDEO7', requestBody: { role: 'reader', type: 'anyone' } });
    // фото без превью
    putFile('sid7i', 'IMAGE7');
    const res2 = fakeRes();
    await postController.createPost(makePostReq(user1, { caption: '', media: { fileId: 'IMAGE7', uploadToken: tokenOf(ID1, 'post', 'sid7i') } }), res2);
    assert.strictEqual(res2.statusCode, 201);
    assert.strictEqual(getSaved().image, 'https://drive.google.com/uc?id=IMAGE7');
    assert.strictEqual(getSaved().mediaType, 'image');
  });

  await check('8a аватар по JSON-пути: User.avatar = uc?id, файл публичный', async () => {
    permCalls.length = 0;
    putFile('sid8', 'AVATAR8', { parents: ['F_AVATARS'] });
    let setTo;
    User.findById = async () => ({ avatar: null, username: 'u1' });
    User.findByIdAndUpdate = (id, upd) => { setTo = upd.$set.avatar; return { select: async () => ({ _id: id, avatar: setTo }) }; };
    const res = fakeRes();
    await userController.updateUserAvatar({ user: user1, body: { media: { fileId: 'AVATAR8', uploadToken: tokenOf(ID1, 'avatar', 'sid8') } } }, res);
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(setTo, 'https://drive.google.com/uc?id=AVATAR8');
    assert.strictEqual(permCalls.length, 1);
    // чужой токен — 403, аватар не меняется
    setTo = undefined;
    const bad = fakeRes();
    await userController.updateUserAvatar({ user: user2, body: { media: { fileId: 'AVATAR8', uploadToken: tokenOf(ID1, 'avatar', 'sid8') } } }, bad);
    assert.strictEqual(bad.statusCode, 403);
    assert.strictEqual(setTo, undefined);
  });

  await check('8b сообщение по JSON-пути: media в сообщении диалога = проверенный файл Drive', async () => {
    permCalls.length = 0;
    putFile('sid9', 'MESSAGE9', { name: 'sid9_pic.jpg', parents: ['F_MESSAGES'] });
    mongoose.startSession = async () => ({
      startTransaction() {}, commitTransaction: async () => {}, abortTransaction: async () => {}, endSession() {}, inTransaction: () => false
    });
    const conv = { _id: 'c1', messages: [], save: async () => {}, populate: async () => {} };
    Conversation.findOne = () => ({ session: async () => conv });
    User.findById = () => ({ select: async () => null });
    const res = fakeRes();
    await conversationController.sendMessage({
      user: user1, params: { recipientId: ID2 }, app: { get: () => null },
      body: { text: 'yo', media: { fileId: 'MESSAGE9', uploadToken: tokenOf(ID1, 'message', 'sid9') } }
    }, res);
    assert.strictEqual(conv.messages.length, 1, JSON.stringify(res.body));
    const m = conv.messages[0].media;
    assert.strictEqual(m.url, 'https://drive.google.com/uc?id=MESSAGE9');
    assert.strictEqual(m.type, 'image');
    assert.strictEqual(m.filename, 'pic.jpg');
    assert.strictEqual(permCalls.length, 1);
    // чужой токен — 403, сообщение не добавлено
    const bad = fakeRes();
    conv.messages.length = 0;
    await conversationController.sendMessage({
      user: user2, params: { recipientId: ID1 }, app: { get: () => null },
      body: { text: '', media: { fileId: 'MESSAGE9', uploadToken: tokenOf(ID1, 'message', 'sid9') } }
    }, bad);
    assert.strictEqual(bad.statusCode, 403);
    assert.strictEqual(conv.messages.length, 0);
  });

  let failed = 0;
  for (const [name, ok, msg] of results) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + msg}`);
    if (!ok) failed++;
  }
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
})();
