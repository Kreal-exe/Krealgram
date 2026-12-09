const User = require('../models/userModel');
const Post = require('../models/postModel');
const { addNotification, removeNotification } = require('./notificationController');
const mongoose = require('mongoose');
const sharp = require('sharp');
const googleDrive = require('../config/googleDrive');
const path = require('path');
const fs = require('fs').promises;
const { parseDirectMedia, finalizeDriveFile, sendUploadError } = require('../utils/directUpload'); // KG10
const { escapeRegex } = require('../utils/sanitize');
const { parseLimit, parsePage } = require('../utils/requestHelpers');

const isValidId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id) && mongoose.isValidObjectId(id); // 24 hex: isValidObjectId сам пропускает любую строку из 12 символов

// B-47: страница списка подписчиков/подписок. Ответ прежней формы ({followers} или {following}) плюс поля пагинации.
const getUserListPage = async (req, res, field, okMessage, errMessage) => {
  try {
    const { userId } = req.params;
    if (!isValidId(userId)) {
      return res.status(400).json({ message: 'Некорректный ID пользователя.' });
    }
    const page = parsePage(req.query.page);
    // Без page/limit — весь список, как было (фронт страниц не листает); с параметрами — страница до 100.
    const paged = req.query.page !== undefined || req.query.limit !== undefined;
    const limit = paged ? parseLimit(req.query.limit, 50, 100) : 5000;
    const skip = (page - 1) * limit;

    const user = await User.findById(userId).select(field).lean();
    if (!user) {
      return res.status(404).json({ message: 'Пользователь не найден.' });
    }

    const allIds = user[field] || [];
    const pageIds = allIds.slice(skip, skip + limit);
    const found = pageIds.length > 0
      ? await User.find({ _id: { $in: pageIds } }).select('username avatar _id bio').lean()
      : [];
    const byId = new Map(found.map(u => [String(u._id), u]));
    const list = pageIds.map(id => byId.get(String(id))).filter(Boolean);

    res.status(200).json({
      message: okMessage,
      [field]: list,
      currentPage: page,
      totalPages: Math.ceil(allIds.length / limit),
      totalCount: allIds.length
    });
  } catch (error) {
    console.error(errMessage, error);
    res.status(500).json({ message: errMessage, error: error.message });
  }
};

// Белый список полей публичного профиля. followers/following нужны только для счётчиков
// и isFollowedByCurrentUser, в ответ не попадают (см. PUBLIC_PROFILE_KEYS).
const PROFILE_FIELDS = 'username avatar bio website fullName createdAt isOnline lastActive followers following posts';
const PUBLIC_PROFILE_KEYS = [
  '_id', 'username', 'avatar', 'bio', 'website', 'fullName', 'createdAt', 'isOnline', 'lastActive',
  'posts', 'postsCount', 'followersCount', 'followingCount', 'isFollowedByCurrentUser'
];

const pickPublicProfile = (user) => {
  const out = {};
  for (const key of PUBLIC_PROFILE_KEYS) {
    if (user[key] !== undefined) out[key] = user[key];
  }
  return out;
};

// @desc    Получение профиля пользователя по ID или username
// @route   GET /api/users/:identifier
// @access  Public (или Private, если профили закрыты)
exports.getUserProfile = async (req, res) => {
  try {
    const { identifier } = req.params;
    const { page = 1, limit = 33 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    let user;

    // Проверяем, является ли идентификатор валидным ObjectId
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      user = await User.findById(identifier)
        .select(PROFILE_FIELDS)
        .populate({
            path: 'posts',
            select: 'image caption likes comments createdAt author videoData thumbnailUrl youtubeData mediaType videoUrl',
            options: { 
              sort: { createdAt: -1 },
              limit: parseInt(limit),
              skip: parseInt(skip)
            },
            populate: [
                { path: 'author', select: 'username avatar _id' },
                { 
                    path: 'comments', 
                    select: 'text user createdAt _id',
                    populate: { path: 'user', select: 'username avatar _id' }
                }
            ]
        })
        .lean();
    } else {
      // Если не ObjectId, предполагаем, что это username
      // Используем case-insensitive поиск
      
      // Сначала попробуем найти без populate
      const basicUser = await User.findOne({ username: { $regex: new RegExp(`^${escapeRegex(identifier)}$`, 'i') } })
        .select(PROFILE_FIELDS)
        .lean();
      
      if (basicUser) {
        // Если пользователь найден, попробуем с populate
        try {
          user = await User.findById(basicUser._id)
            .select(PROFILE_FIELDS)
            .populate({
                path: 'posts',
                select: 'image caption likes comments createdAt author videoData thumbnailUrl youtubeData mediaType videoUrl',
                options: { 
                  sort: { createdAt: -1 },
                  limit: parseInt(limit),
                  skip: parseInt(skip)
                },
                populate: [
                    { path: 'author', select: 'username avatar _id' },
                    { 
                        path: 'comments', 
                        select: 'text user createdAt _id',
                        populate: { path: 'user', select: 'username avatar _id' }
                    }
                ]
            })
            .lean();
        } catch (populateError) {
          console.error(`🔍 Populate error:`, populateError);
          // Если populate не работает, попробуем получить посты отдельно
          try {
            const posts = await Post.find({ author: basicUser._id })
              .select('image caption likes comments createdAt author videoData thumbnailUrl youtubeData mediaType videoUrl')
              .populate([
                { path: 'author', select: 'username avatar _id' },
                { 
                  path: 'comments', 
                  select: 'text user createdAt _id',
                  populate: { path: 'user', select: 'username avatar _id' }
                }
              ])
              .sort({ createdAt: -1 })
              .limit(parseInt(limit))
              .skip(parseInt(skip))
              .lean();
            
            user = { ...basicUser, posts };
          } catch (postsError) {
            console.error(`🔍 Posts fetch error:`, postsError);
            // Если и это не работает, используем базового пользователя
            user = basicUser;
          }
        }
      }
    }

    if (!user) {
      // Дополнительная проверка существования пользователя с case-insensitive поиском
      const userExists = await User.findOne({ username: { $regex: new RegExp(`^${escapeRegex(identifier)}$`, 'i') } }).select('_id');
      
      if (userExists) {
        
        // Если пользователь существует, но populate не сработал, попробуем получить посты отдельно
        try {
          const basicUser = await User.findById(userExists._id)
            .select(PROFILE_FIELDS)
            .lean();
          
          if (basicUser) {
            const posts = await Post.find({ author: basicUser._id })
              .select('image caption likes comments createdAt author videoData thumbnailUrl youtubeData mediaType videoUrl')
              .populate([
                { path: 'author', select: 'username avatar _id' },
                { 
                  path: 'comments', 
                  select: 'text user createdAt _id',
                  populate: { path: 'user', select: 'username avatar _id' }
                }
              ])
              .sort({ createdAt: -1 })
              .limit(parseInt(limit))
              .skip(parseInt(skip))
              .lean();
            
            user = { ...basicUser, posts };
          }
        } catch (error) {
          console.error(`🔍 Error getting basic user or posts:`, error);
        }
      }
      
      if (!user) {
        return res.status(404).json({ 
          message: 'Пользователь не найден.',
          details: {
            identifier,
            userExists: !!userExists,
            userExistsId: userExists?._id
          }
        });
      }
    }
    
    // Проверяем, что пользователь активен (не удален)
    if (!user.username || user.username.trim() === '') {
      return res.status(404).json({ 
        message: 'Пользователь не найден.',
        details: {
          identifier,
          reason: 'empty_username'
        }
      });
    }

    // Получаем общее количество постов для пагинации
    const totalPosts = await Post.countDocuments({ author: user._id });
    
    // Добавляем безопасную обработку image
    if (user.posts && Array.isArray(user.posts) && user.posts.length > 0) {
      user.posts = user.posts.map(post => {
        // Используем ту же логику, что и в уведомлениях - приоритет для thumbnailUrl
        let imageUrl;
        let thumbnailUrl;
        
        // Приоритет для thumbnailUrl (готовые превью)
        if (post.thumbnailUrl) {
          thumbnailUrl = post.thumbnailUrl;
        }
        
        // Для основного изображения всегда используем оригинал
        if (post.image) {
          imageUrl = post.image.startsWith('http') 
            ? post.image 
            : `${req.protocol}://${req.get('host')}/uploads/${post.image}`;
        } else {
          imageUrl = '/default-post-placeholder.png';
        }

        const commentCount = post.comments && Array.isArray(post.comments) 
          ? post.comments.length 
          : 0;

        return {
          ...post,
          imageUrl: imageUrl,
          thumbnailUrl: thumbnailUrl,
          likeCount: post.likes ? post.likes.length : 0,
          commentCount: commentCount
        };
      }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
    
    // Явно добавляем postsCount
    user.postsCount = totalPosts;
    user.followersCount = user.followers ? user.followers.length : 0;
    user.followingCount = user.following ? user.following.length : 0;

    // Можно добавить информацию о том, подписан ли текущий пользователь на этого пользователя (если req.user существует)
    if (req.user) {
        user.isFollowedByCurrentUser = user.followers.some(followerId => followerId.equals(req.user.id));
    } else {
        user.isFollowedByCurrentUser = false; // Для анонимных пользователей
    }

    res.status(200).json({ 
      message: 'Профиль пользователя успешно получен',
      user: pickPublicProfile(user),
      pagination: {
        currentPage: parseInt(page),
        limit: parseInt(limit),
        totalPosts,
        hasMore: totalPosts > (parseInt(page) * parseInt(limit)),
        remainingPosts: Math.max(0, totalPosts - (parseInt(page) * parseInt(limit)))
      }
    });

  } catch (error) {
    console.error('Ошибка получения профиля пользователя:', error);
    if (error.kind === 'ObjectId' && !user) { // Если ошибка из-за ObjectId и юзер не найден по username потом
        return res.status(400).json({ message: 'Некорректный идентификатор пользователя.' });
    }
    res.status(500).json({ message: 'На сервере произошла ошибка при получении профиля.', error: error.message });
  }
};

// @desc    Обновление профиля текущего пользователя
// @route   PUT /api/users/profile
// @access  Private
exports.updateUserProfile = async (req, res) => {
  try {
    const userId = req.user.id;
    const { bio, removeAvatar } = req.body;

    const fieldsToUpdate = {};
    if (bio !== undefined) {
      fieldsToUpdate.bio = bio.trim();
    }

    const currentUser = await User.findById(userId);
    if (!currentUser) {
      return res.status(404).json({ message: 'Пользователь не найден.' });
    }

    // Если загружен новый аватар
    if (req.uploadResult) {
      console.log('[AVATAR_UPDATE_DEBUG] Upload result:', req.uploadResult);

      // Проверяем корректность URL
      const avatarUrl = req.uploadResult.secure_url;
      if (!avatarUrl || !avatarUrl.startsWith('http')) {
        console.error('[AVATAR_UPDATE_ERROR] Некорректный URL аватара:', avatarUrl);
        return res.status(400).json({ message: 'Некорректный URL аватара' });
      }

      // Удаляем старый аватар, если он был и хранился на Google Drive
      if (currentUser.avatar && currentUser.avatar.includes('drive.google.com')) {
          try {
              const fileId = currentUser.avatar.split('id=')[1];
              if (fileId) {
                await googleDrive.deleteFile(fileId);
                console.log(`[AVATAR] Старый аватар ${fileId} удален.`);
              }
              
              // Thumbnail удаляется в middleware uploadToGoogleDrive
          } catch(e) {
              console.error(`[AVATAR] Не удалось удалить старый аватар: ${e.message}`);
          }
      }
      
      // Используем только secure_url
      fieldsToUpdate.avatar = avatarUrl;
      
      // Создаем новый thumbnail для аватарки
      try {
        // Используем thumbnailUrl из uploadResult, если он есть
        if (req.uploadResult.thumbnailUrl) {
          // thumbnailUrl уже обработан
        }
      } catch (thumbError) {
        console.error(`[AVATAR] Не удалось обработать thumbnail: ${thumbError.message}`);
      }
    }

    // Если нужно удалить аватар
    else if (removeAvatar === 'true') {
      if (currentUser.avatar && currentUser.avatar.includes('drive.google.com')) {
           try {
              const fileId = currentUser.avatar.split('id=')[1];
              if (fileId) {
                await googleDrive.deleteFile(fileId);
              }
          } catch(e) {
              console.error(`[AVATAR] Не удалось удалить аватар по запросу: ${e.message}`);
          }
      }
      
      // Также удаляем thumbnail аватара
      if (currentUser.username) {
        try {
          await googleDrive.deleteAvatarThumbnail(currentUser.username);
          console.log(`[AVATAR] Thumbnail удален для ${currentUser.username} при удалении аватара в updateUserProfile`);
        } catch (error) {
          console.error(`[AVATAR] Ошибка удаления thumbnail при удалении аватара для ${currentUser.username}:`, error.message);
        }
      }
      
      fieldsToUpdate.avatar = null;
    }

    if (Object.keys(fieldsToUpdate).length === 0) {
      return res.status(400).json({ message: 'Нет данных для обновления.' });
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: fieldsToUpdate },
      { new: true, runValidators: true }
    ).select('-password');

    if (!updatedUser) {
      return res.status(404).json({ message: 'Пользователь не найден.' });
    }

    res.status(200).json(updatedUser);

  } catch (error) {
    console.error('Ошибка обновления профиля:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: 'Ошибка валидации: ' + error.message });
    }
    res.status(500).json({ message: 'На сервере произошла ошибка при обновлении профиля.', error: error.message });
  }
};

// @desc    Обновление аватара текущего пользователя
// @route   PUT /api/users/profile/avatar
// @access  Private
exports.updateUserAvatar = async (req, res) => {
  try {
    const userId = req.user.id;
    let avatarUrl = '';

    // KG10: аватар уже загружен браузером напрямую в Drive — JSON {media: {fileId, uploadToken}}
    const directMedia = req.file ? null : parseDirectMedia(req.body && req.body.media);
    let directAvatarUrl = null;
    if (directMedia) {
      try {
        const file = await finalizeDriveFile(directMedia.fileId, directMedia.uploadToken, req.user, 'avatar');
        directAvatarUrl = file.url;
      } catch (error) {
        return sendUploadError(res, error);
      }
    }

    // Сначала получаем текущего пользователя и удаляем старый аватар
    const currentUser = await User.findById(userId);
    if (currentUser.avatar && currentUser.avatar.includes('drive.google.com') && currentUser.avatar !== directAvatarUrl) { // KG10: тот же файл повторно — не удаляем
      const fileId = currentUser.avatar.split('id=')[1];
      if (fileId) {
        await googleDrive.deleteFile(fileId);
        console.log(`[AVATAR] Старый аватар удален: ${fileId}`);
      }
      
      // Thumbnail удаляется в middleware uploadToGoogleDrive
    }

    // Теперь загружаем новый аватар
    if (directAvatarUrl) {
      avatarUrl = directAvatarUrl;
    } else if (req.file) {
      // Используем результат из uploadToGoogleDrive middleware
      avatarUrl = req.uploadResult.secure_url;
      console.log(`[AVATAR] Новый аватар загружен через multipart: ${avatarUrl}`);
    } else if (req.body.avatar) {
      let base64Data = req.body.avatar;
      
      // Удаляем префикс data URI, если он есть
      if (base64Data.startsWith('data:image')) {
        const parts = base64Data.split(',');
        if (parts.length > 1) {
            base64Data = parts[1];
        } else {
          return res.status(400).json({ message: 'Invalid Data URI format for avatar.' });
        }
      }

      if (!base64Data) {
        return res.status(400).json({ message: 'Invalid base64 format for avatar.' });
      }

      const imageBuffer = Buffer.from(base64Data, 'base64');

      // Используем оригинальное изображение (сжатие на клиенте)
      const processedImageBuffer = imageBuffer;

      // Создаем thumbnail для аватара
      const thumbnailBuffer = await sharp(imageBuffer)
        .resize(300, 300, { fit: 'cover', position: 'center' })
        .jpeg({ quality: 90 })
        .toBuffer();
      
      // Загружаем thumbnail в Google Drive
      const thumbnailFilename = `thumb_${req.user.username}.jpeg`;
      const thumbnailResult = await googleDrive.uploadFile(
        thumbnailBuffer,
        thumbnailFilename,
        'image/jpeg',
        process.env.GOOGLE_DRIVE_AVATARS_FOLDER_ID
      );
      console.log(`[AVATAR] Новый thumbnail загружен: ${thumbnailResult.secure_url}`);

      // Загружаем сжатое изображение в Google Drive
      const uploadResult = await googleDrive.uploadFile(
        processedImageBuffer,
        `avatar_${req.user.username}.jpeg`,
        'image/jpeg',
        process.env.GOOGLE_DRIVE_AVATARS_FOLDER_ID
      );
      console.log(`[AVATAR] Новый аватар загружен: ${uploadResult.secure_url}`);

      avatarUrl = uploadResult.secure_url;
    } else {
      // Если нет ни файла, ни base64 - удаляем аватар
      avatarUrl = null;
      console.log(`[AVATAR] Аватар удален для ${currentUser.username}`);
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: { avatar: avatarUrl } },
      { new: true, runValidators: true }
    ).select('-password');

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found.' });
    }

    res.status(200).json({
      message: avatarUrl === null ? 'Avatar successfully removed' : 'Avatar successfully updated',
      user: updatedUser
    });

  } catch (error) {
    console.error('Avatar update error:', error);
    if (error.message.includes('Input buffer contains unsupported image format') || error.message.includes('Input buffer is invalid')) {
      return res.status(400).json({ message: 'Unsupported or corrupted image format for avatar.' });
    }
    res.status(500).json({ message: 'Server error during avatar update.', error: error.message });
  }
};

// @desc    Подписаться/отписаться от пользователя
// @route   POST /api/users/:userIdToFollow/follow
// @route   DELETE /api/users/:userIdToFollow/follow
// @access  Private
exports.toggleFollowUser = async (req, res) => {
  const currentUserId = req.user.id;
  const { userIdToFollow } = req.params;
  const isFollowAction = req.method === 'POST';

  if (currentUserId.toString() === userIdToFollow.toString()) {
    return res.status(400).json({ message: 'Вы не можете подписаться на самого себя.' });
  }

  if (!isValidId(userIdToFollow)) {
    return res.status(400).json({ message: 'Некорректный ID пользователя.' });
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    session.startTransaction();
    const currentUser = await User.findById(currentUserId).session(session);
    const userToFollow = await User.findById(userIdToFollow).session(session);

    if (!currentUser || !userToFollow) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Один из пользователей не найден.' });
    }

    const isAlreadyFollowing = currentUser.following.some(id => id.equals(userIdToFollow));

    if (isFollowAction) {
      if (isAlreadyFollowing) {
        await session.abortTransaction();
          return res.status(400).json({ message: 'Вы уже подписаны на этого пользователя.' });
      }
      
      currentUser.following.push(userIdToFollow);
      userToFollow.followers.push(currentUserId);

      await addNotification(userIdToFollow, {
        sender: currentUserId,
        type: 'follow'
      });
    } else {
      if (!isAlreadyFollowing) {
        await session.abortTransaction();
          return res.status(400).json({ message: 'Вы не подписаны на этого пользователя.' });
      }
      
      currentUser.following.pull(userIdToFollow);
      userToFollow.followers.pull(currentUserId);

      await removeNotification(userIdToFollow, {
        sender: currentUserId,
        type: 'follow'
      });
    }

    await currentUser.save({ session });
    await userToFollow.save({ session });

    await session.commitTransaction();

    const updatedUserToFollowData = await User.findById(userIdToFollow).select('followers following').lean();

    res.status(200).json({
      message: isFollowAction ? 'Вы успешно подписались.' : 'Вы успешно отписались.',
      isFollowing: isFollowAction,
      followersCount: updatedUserToFollowData.followers.length,
      followingCount: updatedUserToFollowData.following.length 
    });

  } catch (error) {
    try {
      if (session && session.inTransaction()) await session.abortTransaction();
    } catch (abortError) {
      console.error('Error aborting transaction:', abortError);
    }
    console.error('Ошибка при подписке/отписке:', error);
    res.status(500).json({ message: 'На сервере произошла ошибка.', error: error.message });
  } finally {
    if (session) session.endSession();
  }
};

// @desc    Получить список подписчиков пользователя
// @route   GET /api/users/:userId/followers
// @access  Public
exports.getFollowersList = (req, res) =>
  getUserListPage(req, res, 'followers', 'Список подписчиков успешно получен', 'На сервере произошла ошибка при получении списка подписчиков.');

// @desc    Получить список подписок пользователя
// @route   GET /api/users/:userId/following
// @access  Public
exports.getFollowingList = (req, res) =>
  getUserListPage(req, res, 'following', 'Список подписок успешно получен', 'На сервере произошла ошибка при получении списка подписок.');

// @desc    Удалить подписчика (только владелец профиля)
// @route   DELETE /api/users/:userId/followers/:followerId
// @access  Private
exports.removeFollower = async (req, res) => {
  const { userId, followerId } = req.params;
  const currentUserId = req.user.id;

  // Проверяем, что текущий пользователь является владельцем профиля
  if (currentUserId.toString() !== userId.toString()) {
    return res.status(403).json({ message: 'Доступ запрещен. Вы можете удалять подписчиков только со своего профиля.' });
  }

  if (!isValidId(followerId) || !isValidId(userId)) {
    return res.status(400).json({ message: 'Некорректный ID пользователя.' });
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    session.startTransaction();
    const profileOwner = await User.findById(userId).session(session);
    const followerUser = await User.findById(followerId).session(session);

    if (!profileOwner) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Профиль не найден.' });
    }

    if (!followerUser) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Подписчик не найден.' });
    }

    // Проверяем, что пользователь действительно является подписчиком
    const isFollower = profileOwner.followers.some(id => id.equals(followerId));
    if (!isFollower) {
      await session.abortTransaction();
      return res.status(400).json({ message: 'Пользователь не является подписчиком.' });
    }

    // Удаляем подписчика из списка подписчиков владельца профиля
    profileOwner.followers.pull(followerId);
    
    // Удаляем владельца профиля из списка подписок подписчика
    followerUser.following.pull(userId);

    await profileOwner.save({ session });
    await followerUser.save({ session });

    // Удаляем уведомление о подписке, если оно существует
    await removeNotification(userId, {
      sender: followerId,
      type: 'follow'
    });

    await session.commitTransaction();

    // Получаем обновленные счетчики
    const updatedProfileOwner = await User.findById(userId).select('followers following').lean();

    res.status(200).json({
      message: 'Подписчик успешно удален.',
      followersCount: updatedProfileOwner.followers.length,
      followingCount: updatedProfileOwner.following.length
    });

  } catch (error) {
    try {
      if (session && session.inTransaction()) await session.abortTransaction();
    } catch (abortError) {
      console.error('Error aborting transaction:', abortError);
    }
    console.error('Ошибка при удалении подписчика:', error);
    res.status(500).json({ message: 'На сервере произошла ошибка при удалении подписчика.', error: error.message });
  } finally {
    if (session) session.endSession();
  }
}; 