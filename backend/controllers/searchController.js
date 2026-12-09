const User = require('../models/userModel');
const { parseLimit, parsePage, safeError } = require('../utils/requestHelpers');
const Post = require('../models/postModel');
const { escapeRegex } = require('../utils/sanitize');
const { getMediaUrl, getVideoThumbnailUrl, getReliableThumbnailUrl } = require('../utils/urlUtils');

const MAX_QUERY_LENGTH = 50;

// @desc    Поиск пользователей по имени пользователя (username)
// @route   GET /api/search/users?q=query&page=1&limit=10
// @access  Private
exports.searchUsers = async (req, res) => {
  try {
    const { q, page = 1, limit = 10 } = req.query;
    const currentUserId = req.user?.id; // Может отсутствовать для гостей

    if (typeof q !== 'string' || q.trim() === '') {
      return res.status(400).json({ message: 'Search query cannot be empty.' });
    }

    if (q.trim().length > MAX_QUERY_LENGTH) {
      return res.status(400).json({ message: `Search query is too long (max ${MAX_QUERY_LENGTH} characters).` });
    }

    const searchQuery = q.trim();
    const regex = new RegExp(escapeRegex(searchQuery), 'i'); // 'i' для регистронезависимого поиска

    const pageNum = parsePage(page);
    const limitNum = parseLimit(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    // Ищем пользователей, у которых username соответствует regex, и исключаем текущего пользователя
    const userFilter = {
      username: regex
    };

    if (currentUserId) {
      userFilter._id = { $ne: currentUserId };
    }

    const users = await User.find(userFilter)
    .select('username avatar bio') // Выбираем только необходимые поля (KG2 #4: без массивов followers/following)
    .skip(skip)
    .limit(limitNum)
    .lean();

    const totalUsersFound = await User.countDocuments(userFilter);

    res.status(200).json({
      message: 'Users found successfully',
      users,
      currentPage: pageNum,
      totalPages: Math.ceil(totalUsersFound / limitNum),
      totalResults: totalUsersFound
    });

  } catch (error) {
    console.error('Error searching users:', error);
    res.status(500).json({ message: 'Server error occurred while searching users.', error: safeError(error) });
  }
};

// @desc    Поиск пользователей и постов по запросу
// @route   GET /api/search?q=query
// @access  Public (auth optional)
exports.searchAll = async (req, res) => {
  try {
    const { q, userLimit = 10, postLimit = 10 } = req.query;

    if (typeof q !== 'string' || q.trim() === '') {
      return res.status(400).json({ message: 'Search query cannot be empty.' });
    }

    if (q.trim().length > MAX_QUERY_LENGTH) {
      return res.status(400).json({ message: `Search query is too long (max ${MAX_QUERY_LENGTH} characters).` });
    }

    const searchQuery = q.trim();
    const regex = new RegExp(escapeRegex(searchQuery), 'i');

    const usersPromise = User.find({ username: regex })
      .select('username avatar bio')
      .limit(parseLimit(userLimit, 10))
      .lean();

    const postsPromise = Post.find({ caption: { $regex: regex } })
      .populate('author', 'username avatar')
      .sort({ createdAt: -1 })
      .limit(parseLimit(postLimit, 10))
      .lean();

    const [users, posts] = await Promise.all([usersPromise, postsPromise]);

    const postsWithMedia = posts.map(post => {
      const postObj = { ...post };
      let imageUrl = null;
      let thumbnailUrl = post.thumbnailUrl || null;

      if (!post.image && post.youtubeData) {
        const fallback = post.youtubeData.thumbnailUrl || post.youtubeData.preview || null;
        imageUrl = fallback;
        if (!thumbnailUrl && fallback) {
          thumbnailUrl = fallback;
        }
      } else if (post.image) {
        imageUrl = post.image.startsWith('http')
          ? post.image
          : getMediaUrl(post.image, post.mediaType === 'video' ? 'video' : 'image');

        if (!thumbnailUrl) {
          thumbnailUrl = post.image.startsWith('http')
            ? post.image
            : getReliableThumbnailUrl(post.image);
        }
      } else if (post.imageUrl) {
        imageUrl = post.imageUrl;
        if (!thumbnailUrl) {
          thumbnailUrl = post.imageUrl;
        }
      }

      if (!thumbnailUrl && imageUrl) {
        thumbnailUrl = imageUrl;
      }

      if (!thumbnailUrl && post.mediaType === 'video') {
        thumbnailUrl = getVideoThumbnailUrl(post.image || post.imageUrl);
      }

      return {
        _id: post._id,
        caption: post.caption,
        createdAt: post.createdAt,
        author: post.author ? {
          _id: post.author._id,
          username: post.author.username,
          avatar: post.author.avatar
        } : null,
        imageUrl,
        thumbnailUrl,
        mediaType: post.mediaType,
        youtubeData: post.youtubeData || null,
        likesCount: post.likes ? post.likes.length : (post.likesCount || 0),
        commentsCount: post.comments ? post.comments.length : (post.commentsCount || 0)
      };
    });

    res.status(200).json({
      message: 'Search completed successfully',
      users,
      posts: postsWithMedia
    });
  } catch (error) {
    console.error('Error performing search:', error);
    res.status(500).json({ message: 'Server error occurred while searching.', error: safeError(error) });
  }
};
