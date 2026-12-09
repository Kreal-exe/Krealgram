// Тесты KG3 без БД: контроллеры с поддельными req/res и stub-методами моделей.
// Запуск: node backend/scripts/test-kg3.js   (подключения к MongoDB нет)
process.env.JWT_SECRET = 'test-secret-kg3';
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_USER_IDS;

const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const results = [];
const check = (name, fn) =>
  Promise.resolve()
    .then(fn)
    .then(() => results.push([name, true]))
    .catch((e) => results.push([name, false, e && e.message]));

const fakeRes = () => {
  const r = { statusCode: 200, body: undefined };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
};

const Post = require('../models/postModel');
const User = require('../models/userModel');
const Conversation = require('../models/conversationModel');
const GoogleDriveFileManager = require('../utils/googleDriveFileManager');
const postController = require('../controllers/postController');
const conversationController = require('../controllers/conversationController');
const { parseLimit, parsePage } = require('../utils/requestHelpers');
const errorHandler = require('../middlewares/errorHandler');

const listen = (app) =>
  new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
  });
const get = (srv, path, headers = {}) =>
  fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method: 'POST', headers });

(async () => {
  // (1) cancelExternalVideoUpload: чужой файл -> 403, Drive не вызван; свой пост -> 200
  await check('1a cancel чужого файла -> 403, deleteFiles не вызван', async () => {
    let called = 0;
    const origDel = GoogleDriveFileManager.deleteFiles;
    const origFind = Post.findOne;
    GoogleDriveFileManager.deleteFiles = async () => { called++; return { success: [], failed: [] }; };
    Post.findOne = () => ({ select: () => ({ lean: async () => null }) });
    try {
      const res = fakeRes();
      await postController.cancelExternalVideoUpload(
        { user: { _id: 'user1' }, body: { fileIds: ['VictimFileId123456'] } }, res);
      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(called, 0);
    } finally {
      GoogleDriveFileManager.deleteFiles = origDel;
      Post.findOne = origFind;
    }
  });
  await check('1b cancel файла из своего поста -> 200, deleteFiles вызван', async () => {
    let calledWith = null;
    const origDel = GoogleDriveFileManager.deleteFiles;
    const origFind = Post.findOne;
    GoogleDriveFileManager.deleteFiles = async (ids) => { calledWith = ids; return { success: ids, failed: [] }; };
    Post.findOne = () => ({ select: () => ({ lean: async () => ({ _id: 'p1' }) }) });
    try {
      const res = fakeRes();
      await postController.cancelExternalVideoUpload(
        { user: { _id: 'user1' }, body: { fileIds: ['OwnFileId1234567'] } }, res);
      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(calledWith, ['OwnFileId1234567']);
    } finally {
      GoogleDriveFileManager.deleteFiles = origDel;
      Post.findOne = origFind;
    }
  });

  // (2) sendMessage: media.url из тела не попадает в сообщение
  const runSend = async (reqExtra) => {
    const saved = [];
    const fakeSession = {
      startTransaction() {}, commitTransaction: async () => {}, abortTransaction: async () => {},
      endSession() {}, inTransaction: () => false
    };
    const origSess = mongoose.startSession;
    const origFind = Conversation.findOne;
    const origUser = User.findById;
    mongoose.startSession = async () => fakeSession;
    const conv = {
      _id: 'c1', messages: [],
      save: async () => { saved.push(...conv.messages); },
      populate: async () => {}
    };
    Conversation.findOne = () => ({ session: async () => conv });
    User.findById = () => ({ select: async () => null });
    try {
      const res = fakeRes();
      await conversationController.sendMessage({
        user: { _id: 'u1' },
        params: { recipientId: '64b000000000000000000002' },
        app: { get: () => null },
        body: { text: 'hi', media: { type: 'image', url: 'https://drive.google.com/uc?id=VICTIM' } },
        ...reqExtra
      }, res);
      return { res, saved };
    } finally {
      mongoose.startSession = origSess;
      Conversation.findOne = origFind;
      User.findById = origUser;
    }
  };
  await check('2a sendMessage с media.url в теле: url не сохраняется', async () => {
    const { res, saved } = await runSend({});
    assert.strictEqual(res.statusCode, 201, 'status ' + res.statusCode + ' ' + JSON.stringify(res.body));
    assert.ok(saved.length === 1);
    const url = saved[0].media && saved[0].media.url;
    assert.notStrictEqual(url, 'https://drive.google.com/uc?id=VICTIM');
    assert.ok(!url, 'media.url должен быть пуст, а не ' + url);
  });
  await check('2b sendMessage с файлом: url и fileId только из uploadResult', async () => {
    const { res, saved } = await runSend({
      file: { mimetype: 'image/png', originalname: 'a.png', size: 1000 },
      uploadResult: { secure_url: 'https://drive.google.com/uc?id=SERVERID', public_id: 'SERVERID' }
    });
    assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));
    assert.strictEqual(saved[0].media.fileId, 'SERVERID');
    assert.notStrictEqual(saved[0].media.url, 'https://drive.google.com/uc?id=VICTIM');
  });

  // (3) parseLimit
  await check('3 parseLimit: 100000->50, abc->20, -5->1, 0->20, 7->7; parsePage', () => {
    assert.strictEqual(parseLimit('100000'), 50);
    assert.strictEqual(parseLimit('abc'), 20);
    assert.strictEqual(parseLimit('-5'), 1);
    assert.strictEqual(parseLimit('0'), 20);
    assert.strictEqual(parseLimit('7'), 7);
    assert.strictEqual(parseLimit(undefined, 10), 10);
    assert.strictEqual(parsePage('-3'), 1);
    assert.strictEqual(parsePage('abc'), 1);
    assert.strictEqual(parsePage('4'), 4);
  });

  // (4) админ-роуты: без токена 401, не-админ 403, админ проходит гейт
  await check('4 admin-роут: без токена 401, не-админ 403, без ADMIN_USER_IDS 403, админ -> не 401/403', async () => {
    const origFindById = User.findById;
    // KG4: authMiddleware грузит узко (.select) и пишет lastActive через updateOne
    const origUpdateOne = User.updateOne;
    User.updateOne = async () => ({});
    User.findById = (id) => { const p = Promise.resolve({ _id: id, save: async () => {} }); p.select = () => p; return p; };
    const adminRoutes = require('../routes/adminRoutes');
    const app = express();
    app.use('/api/admin', adminRoutes);
    const srv = await listen(app);
    try {
      const url = '/api/admin/reset-user-statuses';
      const r1 = await get(srv, url);
      assert.strictEqual(r1.status, 401);
      const tok = jwt.sign({ id: 'user-regular' }, process.env.JWT_SECRET);
      const r2 = await get(srv, url, { Authorization: 'Bearer ' + tok });
      assert.strictEqual(r2.status, 403);
      process.env.ADMIN_USER_IDS = 'someone-else';
      const r3 = await get(srv, url, { Authorization: 'Bearer ' + tok });
      assert.strictEqual(r3.status, 403);
      process.env.ADMIN_USER_IDS = 'someone-else, user-regular';
      const admin = await get(srv, '/api/admin/migration-status', { Authorization: 'Bearer ' + tok });
      assert.ok(admin.status !== 401 && admin.status !== 403, 'admin status ' + admin.status);
    } finally {
      delete process.env.ADMIN_USER_IDS;
      User.findById = origFindById;
      User.updateOne = origUpdateOne;
      srv.close();
    }
  });

  // (5) обработчик ошибок в production не отдаёт message
  await check('5 errorHandler: production без message исключения, development с ним', async () => {
    const app = express();
    app.get('/boom', () => { throw new Error('MONGO_SECRET_DETAIL /srv/path'); });
    app.use(errorHandler);
    const srv = await listen(app);
    const origErr = console.error;
    console.error = () => {};
    try {
      process.env.NODE_ENV = 'production';
      const r = await fetch(`http://127.0.0.1:${srv.address().port}/boom`);
      const text = await r.text();
      assert.strictEqual(r.status, 500);
      assert.ok(!text.includes('MONGO_SECRET_DETAIL'), 'утечка: ' + text);
      process.env.NODE_ENV = 'development';
      const r2 = await fetch(`http://127.0.0.1:${srv.address().port}/boom`);
      assert.ok((await r2.text()).includes('MONGO_SECRET_DETAIL'));
    } finally {
      console.error = origErr;
      process.env.NODE_ENV = 'test';
      srv.close();
    }
  });

  let failed = 0;
  for (const [name, ok, msg] of results) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + msg}`);
    if (!ok) failed++;
  }
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
})();
