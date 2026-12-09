// Тесты KG4 без БД: контроллеры и middleware с поддельными req/res и stub-методами моделей.
// Запуск: node backend/scripts/test-kg4.js   (подключения к MongoDB нет)
process.env.JWT_SECRET = 'test-secret-kg4';
process.env.NODE_ENV = 'test';

const assert = require('assert');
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

const fakeSession = () => ({
  startTransaction() {}, commitTransaction: async () => {}, abortTransaction: async () => {},
  endSession() {}, inTransaction: () => false
});

const Post = require('../models/postModel');
const User = require('../models/userModel');
const Comment = require('../models/commentModel');
const Like = require('../models/likeModel');
const UserNotifications = require('../models/notificationModel');
const GoogleDriveFileManager = require('../utils/googleDriveFileManager');
const emailService = require('../utils/emailService');

const ID1 = '64b000000000000000000001';
const ID2 = '64b000000000000000000002';
const POST = '64b0000000000000000000aa';

(async () => {
  // (1) удаление поста каскадно чистит комментарии, лайки, уведомления — только по postId этого поста
  await check('1 deletePost: Comment/Like/уведомления удаляются по postId поста', async () => {
    const postController = require('../controllers/postController');
    const calls = { comment: null, like: null, notif: null, driveIds: null };
    const saved = {
      Post: [Post.findById, Post.findByIdAndDelete], User: [User.findByIdAndUpdate, User.updateMany],
      Comment: Comment.deleteMany, Like: Like.deleteMany, N: UserNotifications.updateMany,
      Drive: GoogleDriveFileManager.deleteFiles
    };
    Post.findById = async () => ({ _id: POST, author: ID1, comments: ['64b0000000000000000000c1'] });
    Post.findByIdAndDelete = async () => ({});
    User.findByIdAndUpdate = async () => ({});
    User.updateMany = async () => ({});
    Comment.deleteMany = async (f) => { calls.comment = f; return {}; };
    Like.deleteMany = async (f) => { calls.like = f; return {}; };
    UserNotifications.updateMany = async (f, u) => { calls.notif = { f, u }; return {}; };
    GoogleDriveFileManager.deleteFiles = async () => ({ success: [], failed: [] });
    try {
      const res = fakeRes();
      await postController.deletePost({ user: { id: ID1 }, params: { postId: POST } }, res);
      assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
      assert.deepStrictEqual(calls.comment, { post: POST });
      assert.deepStrictEqual(calls.like, { post: POST });
      assert.ok(calls.notif && String(calls.notif.f['notifications.post']) === POST, 'фильтр уведомлений по postId');
      // нечужое: невалидный id не доходит до БД
      const bad = fakeRes();
      await postController.deletePost({ user: { id: ID1 }, params: { postId: '{"$ne":null}' } }, bad);
      assert.strictEqual(bad.statusCode, 400);
    } finally {
      [Post.findById, Post.findByIdAndDelete] = saved.Post;
      [User.findByIdAndUpdate, User.updateMany] = saved.User;
      Comment.deleteMany = saved.Comment; Like.deleteMany = saved.Like;
      UserNotifications.updateMany = saved.N; GoogleDriveFileManager.deleteFiles = saved.Drive;
    }
  });

  // (2) authMiddleware: два запроса подряд -> одна запись lastActive
  await check('2 authMiddleware: два запроса подряд -> одна запись lastActive', async () => {
    const authMiddleware = require('../middlewares/authMiddleware');
    let writes = 0;
    let selected = null;
    const origFind = User.findById;
    const origUpdate = User.updateOne;
    User.findById = (id) => {
      const doc = { _id: id, username: 'u', avatar: null };
      const p = Promise.resolve(doc);
      p.select = (s) => { selected = s; return p; };
      return p;
    };
    User.updateOne = async () => { writes++; return {}; };
    try {
      const token = jwt.sign({ id: ID2 }, process.env.JWT_SECRET);
      for (let i = 0; i < 2; i++) {
        const req = { header: () => 'Bearer ' + token };
        let nextCalled = false;
        await authMiddleware(req, fakeRes(), () => { nextCalled = true; });
        assert.ok(nextCalled && req.user, 'next вызван');
      }
      assert.strictEqual(writes, 1, 'записей lastActive: ' + writes);
      assert.ok(selected && !/followers|following|likes|comments|posts|savedPosts/.test(selected), 'узкий select: ' + selected);
    } finally {
      User.findById = origFind;
      User.updateOne = origUpdate;
    }
  });

  // (3) комментарий с postId = {"$ne":null} -> 400, до БД не доходит
  await check('3 addComment postId={"$ne":null} -> 400, Post.findById не вызван', async () => {
    const commentController = require('../controllers/commentController');
    let findCalls = 0;
    const origSess = mongoose.startSession;
    const origFind = Post.findById;
    mongoose.startSession = async () => fakeSession();
    Post.findById = () => { findCalls++; return { session: async () => null }; };
    try {
      const res = fakeRes();
      await commentController.addComment(
        { user: { id: ID1 }, body: { postId: { $ne: null }, text: 'hi' } }, res);
      assert.strictEqual(res.statusCode, 400, JSON.stringify(res.body));
      assert.strictEqual(findCalls, 0);
      const res2 = fakeRes();
      await commentController.addCommentToPost(
        { user: { id: ID1 }, params: { postId: '{"$ne":null}' }, body: { text: 'hi' } }, res2);
      assert.strictEqual(res2.statusCode, 400);
    } finally {
      mongoose.startSession = origSess;
      Post.findById = origFind;
    }
  });

  // (4) поиск: в ответе нет followers/following (stub честно применяет select)
  await check('4 поиск: в ответе пользователей нет ключей followers/following', async () => {
    const searchController = require('../controllers/searchController');
    const fixture = [{ _id: ID1, username: 'anna', avatar: 'a', bio: 'b', followers: [ID2], following: [ID2] }];
    const project = (sel) => {
      const keys = sel.split(/\s+/).filter(Boolean);
      return fixture.map((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k === '_id' || keys.includes(k))));
    };
    const origFind = User.find;
    const origCount = User.countDocuments;
    const origPostFind = Post.find;
    User.find = () => {
      let sel = '';
      const chain = {
        select(s) { sel = s; return chain; }, skip() { return chain; }, limit() { return chain; },
        lean: async () => project(sel)
      };
      return chain;
    };
    User.countDocuments = async () => 1;
    Post.find = () => {
      const chain = { populate: () => chain, sort: () => chain, limit: () => chain, lean: async () => [] };
      return chain;
    };
    try {
      const r1 = fakeRes();
      await searchController.searchUsers({ query: { q: 'an' }, user: { id: ID2 } }, r1);
      assert.strictEqual(r1.statusCode, 200, JSON.stringify(r1.body));
      assert.ok(r1.body.users.length === 1 && r1.body.users[0].username === 'anna');
      const r2 = fakeRes();
      await searchController.searchAll({ query: { q: 'an' } }, r2);
      assert.strictEqual(r2.statusCode, 200, JSON.stringify(r2.body));
      for (const u of [...r1.body.users, ...r2.body.users]) {
        assert.ok(!('followers' in u) && !('following' in u), 'утечка ключей: ' + Object.keys(u));
      }
    } finally {
      User.find = origFind; User.countDocuments = origCount; Post.find = origPostFind;
    }
  });

  // (5) уведомления: в запрос к БД ушли skip и limit
  await check('5 getNotifications: пагинация на уровне запроса ($slice skip/limit)', async () => {
    const notificationController = require('../controllers/notificationController');
    let pipeline = null;
    const origAgg = UserNotifications.aggregate;
    const origPop = UserNotifications.populate;
    UserNotifications.aggregate = async (p) => {
      pipeline = p;
      return [{ unreadCount: 3, totalNotifications: 23, notifications: [{ _id: 'n1', type: 'follow', post: null }] }];
    };
    UserNotifications.populate = async (doc) => doc;
    try {
      const res = fakeRes();
      await notificationController.getNotifications({ user: { id: ID1 }, query: { page: '3', limit: '5' } }, res);
      assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
      const slice = JSON.stringify(pipeline);
      assert.ok(/"\$slice":\[.*,10,5\]/.test(slice), 'skip=10 limit=5 в запросе: ' + slice);
      assert.strictEqual(res.body.totalNotifications, 23);
      assert.strictEqual(res.body.totalPages, 5);
      assert.strictEqual(res.body.notifications.length, 1);
    } finally {
      UserNotifications.aggregate = origAgg;
      UserNotifications.populate = origPop;
    }
  });

  // (6) resendVerification при ошибке письма -> 200
  await check('6 resendVerification: ошибка письма -> 200 с тем же текстом', async () => {
    const origSend = emailService.sendEmailVerificationEmail;
    emailService.sendEmailVerificationEmail = async () => { throw new Error('SMTP down'); };
    // authController деструктурирует функции при require: подгружаем заново после подмены
    delete require.cache[require.resolve('../controllers/authController')];
    const authController = require('../controllers/authController');
    const origFindOne = User.findOne;
    const user = { email: 'a@b.co', username: 'a', isEmailVerified: false, save: async () => {} };
    User.findOne = async () => user;
    const origErr = console.error;
    console.error = () => {};
    try {
      const res = fakeRes();
      await authController.resendVerification({ body: { email: 'a@b.co' } }, res);
      assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
      const res2 = fakeRes();
      User.findOne = async () => null;
      await authController.resendVerification({ body: { email: 'none@b.co' } }, res2);
      assert.strictEqual(res2.statusCode, 200);
      assert.strictEqual(res.body.message, res2.body.message);
    } finally {
      console.error = origErr;
      emailService.sendEmailVerificationEmail = origSend;
      User.findOne = origFindOne;
      delete require.cache[require.resolve('../controllers/authController')];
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
