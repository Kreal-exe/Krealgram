// KG2: проверки безопасности входа и профиля. Без БД и без сети:
// модели подменяются заглушками, письма — тоже. Запуск: node backend/scripts/test-kg2.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');

// --- подмена почты до загрузки контроллера
const emailPath = require.resolve(path.join(root, 'utils/emailService'));
let sentMails = 0;
require.cache[emailPath] = {
  id: emailPath,
  filename: emailPath,
  loaded: true,
  exports: {
    sendPasswordResetEmail: async () => { sentMails++; },
    sendEmailVerificationEmail: async () => { sentMails++; }
  }
};

const mongoose = require('mongoose');
const User = require(path.join(root, 'models/userModel'));
const Post = require(path.join(root, 'models/postModel'));
const authController = require(path.join(root, 'controllers/authController'));
const userController = require(path.join(root, 'controllers/userController'));
const authRoutes = require(path.join(root, 'routes/authRoutes'));
const { escapeRegex } = require(path.join(root, 'utils/sanitize'));

// запрос к модели: thenable-цепочка, которая отдаёт заданный результат
const chain = (result) => {
  const c = {
    select: () => c,
    populate: () => c,
    sort: () => c,
    limit: () => c,
    skip: () => c,
    lean: () => c,
    then: (ok, fail) => Promise.resolve(result).then(ok, fail)
  };
  return c;
};

const fakeRes = () => {
  const res = { statusCode: 200, body: undefined, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  return res;
};

const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
};

(async () => {
  let findOneCalls = 0;
  User.findOne = () => { findOneCalls++; return chain(null); };

  // (1) resetPassword с token-объектом -> 400, в базу запрос не уходит
  {
    const res = fakeRes();
    await authController.resetPassword({ body: { token: { $ne: null }, newPassword: 'x12345' } }, res);
    check('1 resetPassword token={"$ne":null} -> 400', res.statusCode === 400 && findOneCalls === 0,
      `status=${res.statusCode}, findOne calls=${findOneCalls}`);
  }

  // (2) forgotPassword с email-объектом -> 400
  {
    const res = fakeRes();
    await authController.forgotPassword({ body: { email: { $ne: null } } }, res);
    check('2 forgotPassword email={"$ne":null} -> 400', res.statusCode === 400 && findOneCalls === 0,
      `status=${res.statusCode}`);
  }

  // (3) forgot: несуществующий и существующий email дают одинаковый ответ
  {
    let storedToken = null;
    const existing = {
      email: 'a@b.com',
      save: async function () { storedToken = this.resetPasswordToken; }
    };
    User.findOne = (q) => chain(q.email === 'a@b.com' ? existing : null);
    const r1 = fakeRes();
    const r2 = fakeRes();
    await authController.forgotPassword({ body: { email: 'nobody@x.com' } }, r1);
    await authController.forgotPassword({ body: { email: 'a@b.com' } }, r2);
    const hashed = !!storedToken && /^[0-9a-f]{64}$/.test(storedToken);
    const same = r1.body.message === r2.body.message;
    check('3 forgot: existing vs missing email -> same 200 + same text',
      r1.statusCode === 200 && r2.statusCode === 200 && same && hashed && sentMails === 1,
      `missing=${r1.statusCode}, existing=${r2.statusCode}, same text=${same}, token stored as sha256=${hashed}, mails=${sentMails}`);
  }

  // (3b, доп.) reset ищет по хэшу, а не по сырому токену
  {
    let filter = null;
    User.findOne = (q) => { filter = q; return chain(null); };
    await authController.resetPassword({ body: { token: 'abc', newPassword: 'x12345' } }, fakeRes());
    const expected = crypto.createHash('sha256').update('abc').digest('hex');
    check('3b reset compares sha256 hash, not raw token', !!filter && filter.resetPasswordToken === expected);
  }

  // (4) профиль: нет секретных ключей
  {
    const oid = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const doc = {
      _id: oid,
      username: 'bob',
      avatar: '',
      bio: 'hi',
      createdAt: new Date(),
      password: 'HASH',
      email: 'bob@x.com',
      resetPasswordToken: 't1',
      resetPasswordExpires: new Date(),
      emailVerificationToken: 't2',
      emailVerificationExpires: new Date(),
      followers: [other],
      following: [],
      posts: [],
      savedPosts: [other],
      likes: [],
      comments: []
    };
    User.findById = () => chain(doc);
    User.findOne = () => chain(doc);
    Post.countDocuments = async () => 0;
    const res = fakeRes();
    await userController.getUserProfile(
      { params: { identifier: String(oid) }, query: {}, protocol: 'http', get: () => 'h' }, res);
    const json = JSON.parse(JSON.stringify(res.body));
    const banned = ['password', 'email', 'resetPasswordToken', 'resetPasswordExpires',
      'emailVerificationToken', 'emailVerificationExpires', 'followers', 'following',
      'savedPosts', 'likes', 'comments'];
    const leaked = banned.filter((k) => k in json.user);
    const schemaOk = ['password', 'resetPasswordToken', 'resetPasswordExpires',
      'emailVerificationToken', 'emailVerificationExpires']
      .every((k) => User.schema.path(k).options.select === false);
    check('4 profile has no password/email/reset*/emailVerification* keys; schema select:false',
      res.statusCode === 200 && leaked.length === 0 && schemaOk &&
        json.user.followersCount === 1 && json.user.username === 'bob',
      `status=${res.statusCode}, leaked=[${leaked}], keys=[${Object.keys(json.user)}]`);
  }

  // (5) 11-й login с одного IP -> 429 (через реальный роут)
  {
    User.findOne = () => chain(null);
    const layer = authRoutes.stack.find((l) => l.route && l.route.path === '/login' && l.route.methods.post);
    const handlers = layer.route.stack.map((l) => l.handle);
    const run = async (ip) => {
      const req = { ip, body: { identifier: 'bob', password: 'pw' }, headers: {} };
      const res = fakeRes();
      let i = 0;
      const next = async () => { const h = handlers[i++]; if (h) await h(req, res, next); };
      await next();
      return res.statusCode;
    };
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push(await run('1.2.3.4'));
    const otherIp = await run('5.6.7.8');
    check('5 login: 11th request from one IP -> 429, other IP unaffected',
      codes.slice(0, 10).every((c) => c === 401) && codes[10] === 429 && otherIp === 401,
      `codes=${codes.join(',')}, other ip=${otherIp}`);
  }

  // (6) escapeRegex
  {
    let threw = false;
    try { new RegExp('a.*(', 'i').test('abbb'); } catch (e) { threw = true; }
    const safe = new RegExp(escapeRegex('a.*('), 'i');
    const matchesAbbb = safe.test('abbb');
    check("6 escapeRegex('a.*(') does not match 'abbb' (and matches itself)",
      threw && !matchesAbbb && safe.test('xa.*(y'),
      `unescaped regex throws=${threw}, escaped matches 'abbb'=${matchesAbbb}`);
  }

  const failed = results.filter((r) => !r).length;
  console.log(failed === 0 ? `ALL ${results.length} PASS` : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
