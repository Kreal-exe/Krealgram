const UserNotifications = require('../models/notificationModel');
const { parseLimit, parsePage, safeError } = require('../utils/requestHelpers');
const User = require('../models/userModel');
const mongoose = require('mongoose');

// Добавляем отладочную информацию о посте
const processNotificationPost = (post) => {
  if (!post) return null;

  const debugPost = {
    _id: post._id,
    mediaType: post.mediaType,
    image: post.image,
    imageUrl: post.imageUrl,
    videoUrl: post.videoUrl,
    thumbnailUrl: post.thumbnailUrl,
    preview: post.preview,
    gifPreview: post.gifPreview,
    youtubeData: post.youtubeData ? { 
      thumbnailUrl: post.youtubeData.thumbnailUrl 
    } : null,
    type: post.type
  };



  return debugPost;
};

// Get all notifications for the current user (with pagination)
exports.getNotifications = async (req, res) => {
  const userId = req.user.id;
  const page = parsePage(req.query.page);
  const limit = parseLimit(req.query.limit, 10);
  const skip = (page - 1) * limit;

  try {
    // B-19: пагинация в БД. Массив уведомлений хранится новыми вперёд ($position: 0),
    // поэтому $slice(skip, limit) отдаёт нужную страницу без загрузки и populate всего массива.
    const pipeline = [
      { $match: { userId: new mongoose.Types.ObjectId(userId) } },
      {
        $project: {
          unreadCount: 1,
          totalNotifications: { $size: { $ifNull: ['$notifications', []] } },
          notifications: { $slice: [{ $ifNull: ['$notifications', []] }, skip, limit] }
        }
      }
    ];
    const [aggregated] = await UserNotifications.aggregate(pipeline);

    let userNotifications = null;
    if (aggregated) {
      userNotifications = await UserNotifications.populate(aggregated, [
        { path: 'notifications.sender', select: 'username avatar' },
        {
          path: 'notifications.post',
          select: '_id caption image imageUrl videoUrl mediaType thumbnailUrl youtubeData author',
          populate: [
            { path: 'author', select: 'username avatar' },
            { path: 'youtubeData', select: 'thumbnailUrl' }
          ]
        }
      ]);
    }

    if (!userNotifications) {
      return res.json({
        notifications: [],
        currentPage: page,
        totalPages: 0,
        totalNotifications: 0,
        unreadCount: 0
      });
    }

    // Sort notifications by creation date (newest first) and apply pagination
    const sortedNotifications = userNotifications.notifications
      .map(notification => {
        // Обработка превью для поста
        if (notification.post) {
          notification.post = processNotificationPost(notification.post);
        }
        return notification;
      });

    const totalNotifications = userNotifications.totalNotifications || 0;
    const unreadCount = userNotifications.unreadCount || 0;
    
    res.json({
      notifications: sortedNotifications,
      currentPage: page,
      totalPages: Math.ceil(totalNotifications / limit),
      totalNotifications,
      unreadCount
    });
  } catch (error) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ message: 'Server error while fetching notifications.', error: safeError(error) });
  }
};

// Mark all notifications as read
exports.markAllNotificationsAsRead = async (req, res) => {
  try {
    const userId = req.user.id;
    
    const result = await UserNotifications.updateOne(
      { userId },
      { 
        $set: { 
          'notifications.$[].read': true,
          unreadCount: 0
        }
      }
    );

    res.json({ success: true, message: 'All notifications marked as read.' });
  } catch (error) {
    console.error('Error marking notifications as read:', error);
    res.status(500).json({ message: 'Server error.', error: safeError(error) });
  }
};

// @desc    Mark a specific notification as read
// @route   POST /api/notifications/:notificationId/mark-read
// @access  Private
exports.markNotificationAsRead = async (req, res) => {
  try {
    const userId = req.user.id;
    const { notificationId } = req.params;

    // Find the document and update one notification
    const result = await UserNotifications.updateOne(
      { userId, 'notifications._id': notificationId, 'notifications.read': false },
      { 
        $set: { 'notifications.$.read': true },
        $inc: { unreadCount: -1 }
      }
    );
    
    // If we didn't update anything (maybe already read), do nothing
    // This prevents unnecessary checks for negative unreadCount

    res.status(200).json({ 
      message: 'Notification marked as read.'
    });
  } catch (error) {
    console.error('Error marking notification as read:', error);
    if (error.kind === 'ObjectId') {
        return res.status(400).json({ message: 'Invalid notification ID.' });
    }
    res.status(500).json({ message: 'Server error.', error: safeError(error) });
  }};

// @desc    Delete a specific notification
// @route   DELETE /api/notifications/:notificationId
// @access  Private
exports.deleteNotification = async (req, res) => {
  try {
    const userId = req.user.id;
    const { notificationId } = req.params;

    const userNotificationsDoc = await UserNotifications.findOne({ userId });

    if (!userNotificationsDoc) {
      return res.status(404).json({ message: 'User notifications not found.' });
    }

    const notificationToRemove = userNotificationsDoc.notifications.find(n => n._id.toString() === notificationId);

    if (!notificationToRemove) {
      return res.status(404).json({ message: 'Notification not found.' });
    }
    
    const shouldDecrementUnread = !notificationToRemove.read;

    const updateQuery = {
      $pull: {
        notifications: { _id: notificationId }
      }
    };

    if (shouldDecrementUnread) {
      updateQuery.$inc = { unreadCount: -1 };
    }

    await UserNotifications.updateOne({ userId }, updateQuery);
    
    // Ensure unreadCount doesn't go below zero
    await UserNotifications.updateOne(
        { userId, unreadCount: { $lt: 0 } },
        { $set: { unreadCount: 0 } }
    );

    res.status(200).json({ 
      message: 'Notification deleted successfully.',
      deletedNotificationId: notificationId
    });

  } catch (error) {
    console.error('Error deleting notification:', error);
    if (error.kind === 'ObjectId') {
        return res.status(400).json({ message: 'Invalid notification ID.' });
    }
    res.status(500).json({ message: 'Server error while deleting notification.', error: safeError(error) });
  }
};

// Function to add a notification (used in other controllers)
exports.addNotification = async (recipientId, notificationData) => {
  try {
    // Check if we are sending a notification to ourselves
    if (recipientId.toString() === notificationData.sender.toString()) {
      return;
    }

    const findQuery = { userId: recipientId };
    const notificationDetails = {
      type: notificationData.type,
      sender: notificationData.sender,
      post: notificationData.post,
    };

    // For likes and follows - prevent duplicates атомарно (B-46):
    // условие "такого уведомления ещё нет" входит в фильтр одного findOneAndUpdate.
    // Если документ есть, а уведомление уже лежит в нём, upsert упрётся в unique userId (E11000) — дубль не создан.
    if (notificationData.type === 'like' || notificationData.type === 'follow') {
      findQuery.notifications = {
        $not: {
          $elemMatch: {
            type: notificationData.type,
            sender: notificationData.sender,
            post: notificationData.post || null
          }
        }
      };
    }

    const update = {
      $push: {
        notifications: {
          $each: [notificationData],
          $position: 0 // Add to the beginning of the array
        }
      },
      $inc: { unreadCount: 1 }
    };

    const options = {
      upsert: true, // Create document if not found
      new: true
    };
    
    await UserNotifications.findOneAndUpdate(findQuery, update, options);

  } catch (error) {
    if (error && error.code === 11000) {
      return; // Notification already exists (race), nothing to do
    }
    console.error('Error adding notification:', error);
  }
};

// Function to remove a notification (e.g., when unliking)
exports.removeNotification = async (recipientId, notificationQuery) => {
  try {
    // Find the notification to be deleted to check if it was read
    const userNotificationsDoc = await UserNotifications.findOne({
      userId: recipientId,
      'notifications.type': notificationQuery.type,
      'notifications.sender': notificationQuery.sender,
      'notifications.post': notificationQuery.post || null,
    }).lean(); // lean() for speed

    if (!userNotificationsDoc) {
      return; // Document or notification not found
    }

    const notificationToRemove = userNotificationsDoc.notifications.find(n =>
      n.type === notificationQuery.type &&
      n.sender.toString() === notificationQuery.sender.toString() &&
      (n.post ? n.post.toString() : null) === (notificationQuery.post ? notificationQuery.post.toString() : null)
    );

    if (!notificationToRemove) {
      return;
    }

    // Determine if unreadCount needs to be decremented
    const shouldDecrementUnread = !notificationToRemove.read;
    
    const updateQuery = {
      $pull: {
        notifications: {
          type: notificationQuery.type,
          sender: notificationQuery.sender,
          post: notificationQuery.post,
        }
      }
    };
    
    if (shouldDecrementUnread) {
      updateQuery.$inc = { unreadCount: -1 };
    }

    await UserNotifications.updateOne({ userId: recipientId }, updateQuery);
    
    // Additional check to ensure unreadCount does not become negative
    await UserNotifications.updateOne(
        { userId: recipientId, unreadCount: { $lt: 0 } },
        { $set: { unreadCount: 0 } }
    );

  } catch (error) {
    console.error('Error deleting notification:', error);
  }
};
