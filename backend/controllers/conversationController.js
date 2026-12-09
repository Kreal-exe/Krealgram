const Conversation = require('../models/conversationModel');
const { parseLimit, parsePage, safeError } = require('../utils/requestHelpers');
const User = require('../models/userModel');
const mongoose = require('mongoose');
const { processYouTubeUrl, createMediaResponse, validateMediaFile } = require('../utils/mediaHelper');
const googleDrive = require('../config/googleDrive');
const Post = require('../models/postModel'); // Добавляем импорт Post
const { parseDirectMedia, finalizeDriveFile, sendUploadError } = require('../utils/directUpload'); // KG10
const { getMediaUrl } = require('../utils/urlUtils');
const { sendNewMessageNotification } = require('../utils/emailService');

const isValidId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id) && mongoose.isValidObjectId(id); // 24 hex: isValidObjectId сам пропускает любую строку из 12 символов

// B-46: ключ пары участников (отсортированные id). Уникальный partial-индекс по нему
// не трогает старые диалоги без поля, поэтому миграция не нужна.
const pairKeyOf = (a, b) => [String(a), String(b)].sort().join(':');

// Найти диалог пары или атомарно создать (upsert по pairKey). Всё в сессии отправки:
// при гонке уникальный индекс не даёт создать второй диалог, а проигравшая транзакция откатится.
const findOrCreateConversation = async (senderId, recipientId, session) => {
  const existing = await Conversation.findOne({
    participants: { $all: [senderId, recipientId] }
  }).session(session);
  if (existing) return existing;
  const pairKey = pairKeyOf(senderId, recipientId);
  return Conversation.findOneAndUpdate(
    { pairKey },
    { $setOnInsert: { pairKey, participants: [senderId, recipientId], messages: [] } },
    { upsert: true, new: true, session }
  );
};

// @desc    Получение списка диалогов пользователя
// @route   GET /api/conversations
// @access  Private
exports.getConversations = async (req, res) => {
  try {
    const userId = req.user.id;

    const conversations = await Conversation.find({ participants: userId })
      .populate({
        path: 'participants',
        select: 'username avatar isOnline lastActive',
        match: { _id: { $ne: userId } } // Получаем только другого участника, а не себя
      })
      .sort({ lastMessageAt: -1 })
      .lean();

    // Модифицируем результат, чтобы participants был объектом другого пользователя, а не массивом
    const { getMediaUrl } = require('../utils/urlUtils');
    const formattedConversations = conversations.map(conv => {
      // Убедимся, что есть участники и сообщения (для случаев новых пустых диалогов)
      const otherParticipant = conv.participants.find(p => p._id.toString() !== userId);
      // Получаем последнее сообщение из массива сообщений
      let lastMessage = conv.messages && conv.messages.length > 0 
        ? conv.messages.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] 
        : null;
      
      // Обрабатываем URL для медиа в последнем сообщении
      if (lastMessage) {
        if (lastMessage.media && lastMessage.media.url) {
          lastMessage.media.url = getMediaUrl(lastMessage.media.url, lastMessage.media.type || 'image');
        }
        if (lastMessage.image) {
          lastMessage.image = getMediaUrl(lastMessage.image, 'image');
        }
      }
      
      return {
        _id: conv._id,
        participant: otherParticipant,
        lastMessage: lastMessage,
        lastMessageAt: conv.lastMessageAt,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt
      };
    });

    res.status(200).json({
      message: 'Conversations fetched successfully',
      conversations: formattedConversations
    });

  } catch (error) {
    console.error('Error fetching conversations:', error);
    res.status(500).json({ message: 'Server error while fetching conversations.', error: safeError(error) });
  }
};

// @desc    Получение сообщений для конкретного диалога
// @route   GET /api/conversations/:conversationId/messages
// @access  Private
exports.getMessagesForConversation = async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.user.id;
    if (!isValidId(conversationId)) {
      return res.status(400).json({ message: 'Invalid conversation ID.' });
    }
    const limit = parseLimit(req.query.limit, 20); // Количество сообщений на запрос
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0); // Смещение от конца

    const conversation = await Conversation.findOne({
      _id: conversationId,
      participants: userId // Убедимся, что текущий пользователь является участником диалога
    })
    .populate({
      path: 'messages.sender',
      select: 'username avatar' // Данные отправителя для каждого сообщения
    })
    .populate({
      path: 'messages.sharedPost.post',
      model: 'Post',
      populate: [
        {
          path: 'author',
          model: 'User',
          select: 'username avatar'
        },
        {
          path: 'comments',
          populate: {
            path: 'user',
            model: 'User',
            select: 'username avatar'
          }
        }
      ]
    })
    .select('messages participants'); // Выбираем только сообщения и участников

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found or you do not have access.' });
    }

    // Сортируем сообщения по дате (старые -> новые)
    const sortedMessages = conversation.messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    
    const totalMessages = sortedMessages.length;

    // Для offset=0 берем последние limit сообщений
    // Для offset>0 берем сообщения с конца, пропуская offset сообщений
    const endIndex = totalMessages - offset;
    const startIndex = Math.max(0, endIndex - limit);

    const paginatedMessages = sortedMessages.slice(startIndex, endIndex);

    // Обрабатываем URL для медиа в сообщениях - используем прокси для Google Drive
    const { getMediaUrl } = require('../utils/urlUtils');
    const processedMessages = paginatedMessages.map(message => {
      if (message.media && message.media.url) {
        message.media.url = getMediaUrl(message.media.url, message.media.type || 'image');
      }
      if (message.image) {
        message.image = getMediaUrl(message.image, 'image');
      }
      return message;
    });

    res.status(200).json({
      message: 'Conversation messages fetched successfully',
      conversationId,
      messages: processedMessages,
      totalCount: totalMessages,
      limit,
      offset
    });

  } catch (error) {
    console.error('Error fetching conversation messages:', error);
    if (error.kind === 'ObjectId') {
        return res.status(400).json({ message: 'Invalid conversation ID.' });
    }
    res.status(500).json({ message: 'Server error while fetching messages.', error: safeError(error) });
  }
};

// @desc    Отправка сообщения в диалог
// @route   POST /api/conversations/:recipientId/messages (или просто /api/conversations/send)
// @access  Private
exports.sendMessage = async (req, res) => {
  let session = null;
  // B-36: файл уже на Drive, а дальше случилась ошибка: не оставляем сироту
  let committed = false; // после коммита сообщение сохранено — файл с Drive не удалять
  const dropUploaded = async () => {
    const fileId = req.uploadResult && req.uploadResult.public_id;
    if (!fileId) return;
    try {
      await googleDrive.deleteFile(fileId);
    } catch (e) {
      console.error('[SEND_MESSAGE] Не удалось удалить загруженный файл:', e && e.message);
    }
  };

  try {
    session = await mongoose.startSession();
    session.startTransaction();
    const { text, media, youtubeUrl, sharedPost: sharedPostString } = req.body;
    const recipientId = req.params.recipientId;
    const senderId = req.user._id;

    // Получаем глобальный объект io из req, если он был установлен в middleware
    const io = req.app.get('io');

    if (!recipientId || !isValidId(recipientId)) {
      await session.abortTransaction();
      await dropUploaded();
      return res.status(400).json({ message: 'Message recipient not specified.' });
    }

    // Находим диалог пары или создаём атомарно (B-46)
    let conversation = await findOrCreateConversation(senderId, recipientId, session);

    const newMessage = {
      sender: senderId,
      text: text ? text.trim() : '',
      createdAt: new Date() // Устанавливаем текущую дату
    };

    // Обработка пересланного поста
    if (sharedPostString) {
      try {
        const sharedPost = JSON.parse(sharedPostString);

        if (sharedPost && (sharedPost.id || sharedPost._id)) {
          // Проверяем, существует ли пост в базе данных
          const existingPost = await Post.findById(sharedPost.id || sharedPost._id);
          
          if (existingPost) {
            newMessage.sharedPost = {
              post: existingPost._id
            };
          } else {
            // Если пост не найден, создаем временный пост
            const tempPost = new Post({
              author: senderId, // Текущий пользователь как автор
              caption: sharedPost.caption || '',
              image: sharedPost.image || sharedPost.imageUrl,
              imageUrl: sharedPost.imageUrl || sharedPost.image,
              mediaType: sharedPost.mediaType || 'image',
              videoUrl: sharedPost.videoUrl,
              youtubeData: sharedPost.youtubeData,
              createdAt: sharedPost.createdAt || new Date()
            });
            
            const savedTempPost = await tempPost.save({ session });
            
            newMessage.sharedPost = {
              post: savedTempPost._id
            };
          }
        }
      } catch(e) {
        console.error("Failed to parse or process sharedPost JSON", e);
        // Не прерываем операцию, просто не добавляем пост
      }
    }

    // Обработка медиа файлов
    if (req.file) {
      // Валидация загруженного файла
      try {
        const fileType = req.file.mimetype.startsWith('image/') ? 'image' : 'video';
        validateMediaFile(req.file, fileType);
        
        // Сохраняем прямой Google Drive URL, как было раньше
        const mediaResponse = {
          type: fileType,
          url: req.uploadResult.secure_url,
          filename: req.file.originalname,
          size: req.file.size,
          mimetype: req.file.mimetype,
          // fileId Drive — только из результата серверной загрузки (B-07)
          fileId: req.uploadResult.public_id || undefined
        };
        newMessage.media = mediaResponse;
        newMessage.image = mediaResponse.url; // Для обратной совместимости
      } catch (error) {
        console.error('❌ Ошибка валидации медиа:', error);
        await session.abortTransaction();
        await dropUploaded();
        return res.status(400).json({ message: `Media validation failed: ${error.message}` });
      }
    } else if (parseDirectMedia(media)) {
      // KG10: файл загружен браузером напрямую в Drive; url — только из проверенного файла сессии
      try {
        const direct = parseDirectMedia(media);
        const file = await finalizeDriveFile(direct.fileId, direct.uploadToken, req.user, 'message');
        req.uploadResult = { public_id: file.fileId }; // dropUploaded уберёт файл при ошибке ниже
        const mediaResponse = {
          type: file.mimeType.startsWith('image/') ? 'image' : 'video',
          url: file.url,
          filename: file.name,
          size: file.size,
          mimetype: file.mimeType,
          fileId: file.fileId
        };
        newMessage.media = mediaResponse;
        newMessage.image = mediaResponse.url;
      } catch (error) {
        await session.abortTransaction();
        return sendUploadError(res, error);
      }
    } else if (youtubeUrl) {
      // B-07: media из тела запроса игнорируется — url только из серверной загрузки
      // Обработка YouTube ссылки
      try {
        const youtubeData = processYouTubeUrl(youtubeUrl);
        
        newMessage.media = createMediaResponse(null, youtubeData);
      } catch (error) {
        console.error('❌ Ошибка обработки YouTube URL:', error);
        await session.abortTransaction();
        return res.status(400).json({ message: `YouTube URL validation failed: ${error.message}` });
      }
    }

    // Добавляем сообщение в диалог
    conversation.messages.push(newMessage);
    conversation.lastMessageAt = newMessage.createdAt;

    await conversation.save({ session });
    await session.commitTransaction();
    committed = true;

    // Населяем данные последнего сообщения для немедленного отображения на клиенте
    const lastMessageIndex = conversation.messages.length - 1;
    await conversation.populate([
      {
        path: `messages.${lastMessageIndex}.sender`,
        select: 'username avatar'
      },
      {
        path: `messages.${lastMessageIndex}.sharedPost.post`,
        model: 'Post',
        populate: [
          {
            path: 'author',
            select: 'username avatar'
          },
          {
            path: 'comments',
            populate: {
              path: 'user',
              model: 'User',
              select: 'username avatar'
            }
          }
        ]
      }
    ]);
    let sentMessage = conversation.messages[lastMessageIndex];
    
    // Обрабатываем URL для медиа в отправленном сообщении
    if (sentMessage.media && sentMessage.media.url) {
      sentMessage.media.url = getMediaUrl(sentMessage.media.url, sentMessage.media.type || 'image');
    }
    if (sentMessage.image) {
      sentMessage.image = getMediaUrl(sentMessage.image, 'image');
    }

    // Отправляем уведомление получателю через Socket.IO, если io доступен
    if (io) {
      // Создаем копию сообщения для Socket.IO с правильными URL
      const socketMessage = {
        ...sentMessage.toObject ? sentMessage.toObject() : sentMessage
      };
      
      // Обрабатываем URL для медиа в Socket.IO сообщении
      if (socketMessage.media && socketMessage.media.url) {
        socketMessage.media.url = getMediaUrl(socketMessage.media.url, socketMessage.media.type || 'image');
      }
      if (socketMessage.image) {
        socketMessage.image = getMediaUrl(socketMessage.image, 'image');
      }
      
      io.to(recipientId).emit('newMessage', {
        conversationId: conversation._id,
        message: socketMessage,
        // B-11: только публичные поля, не весь документ пользователя
        sender: { _id: req.user._id, username: req.user.username, avatar: req.user.avatar }
      });
    }

    // Отправляем email уведомление получателю
    try {
      // Получаем данные получателя
      const recipient = await User.findById(recipientId).select('username email avatar');
      
      if (recipient && recipient.email) {
        // Подготавливаем данные для email
        console.log('📧 Email data preparation:', {
          sentMessage: JSON.stringify(sentMessage, null, 2),
          sharedPost: sentMessage.sharedPost,
          media: sentMessage.media
        });

        const messageData = {
          text: sentMessage.text,
          media: sentMessage.media,
          sharedPost: null
        };

        // Обрабатываем пересланный пост
        if (sentMessage.sharedPost && sentMessage.sharedPost.post) {
          const post = sentMessage.sharedPost.post;
          
          // Определяем, что показывать для видео
          let imageUrl = post.image || post.imageUrl || post.thumbnailUrl;
          let gifUrl = null;
          
          // Для видео постов используем gifPreview если есть
          if (post.mediaType === 'video') {
            gifUrl = post.gifPreview || post.youtubeData?.thumbnailUrl;
            // Если нет gif, используем thumbnail как fallback
            if (!gifUrl) {
              gifUrl = post.thumbnailUrl || post.youtubeData?.thumbnailUrl;
            }
          }
          
          messageData.sharedPost = {
            image: imageUrl,
            gif: gifUrl,
            caption: post.caption || '',
            author: post.author?.username || 'Unknown'
          };
          console.log('📧 Shared post data:', messageData.sharedPost);
        }

        // Обрабатываем медиа вложения
        if (sentMessage.media) {
          if (sentMessage.media.type === 'image') {
            messageData.mediaImage = sentMessage.media.url;
          }
          messageData.hasMedia = true;
        }

        // Проксируем изображения через наш сервер для email
        const emailTemplateManager = require('../utils/emailTemplateManager');
        
        if (messageData.sharedPost) {
          if (messageData.sharedPost.image) {
            messageData.sharedPost.image = emailTemplateManager.getProxiedImageUrl(messageData.sharedPost.image);
          }
          if (messageData.sharedPost.gif) {
            messageData.sharedPost.gif = emailTemplateManager.getProxiedImageUrl(messageData.sharedPost.gif);
          }
        }
        
        if (messageData.mediaImage) {
          messageData.mediaImage = emailTemplateManager.getProxiedImageUrl(messageData.mediaImage);
        }

        const senderData = {
          username: req.user.username,
          avatar: req.user.avatar
        };

        // Отправляем email уведомление асинхронно
        sendNewMessageNotification(recipient.email, messageData, senderData, recipient)
          .then(() => {
            console.log(`📧 Email notification sent to ${recipient.email} for message from ${senderData.username}`);
            console.log(`📧 Email content:`, {
              hasText: !!messageData.text,
              hasSharedPost: !!messageData.sharedPost,
              hasMedia: !!messageData.media,
              sharedPostImage: messageData.sharedPost?.image,
              mediaType: messageData.media?.type
            });
          })
          .catch((error) => {
            console.error(`❌ Failed to send email notification to ${recipient.email}:`, error);
          });
      }
    } catch (emailError) {
      console.error('❌ Error preparing email notification:', emailError);
      // Не прерываем отправку сообщения из-за ошибки email
    }

    res.status(201).json({
      message: 'Message sent successfully',
      sentMessage
    });

  } catch (error) {
    console.error('Error sending message:', error);
    try {
      if (session && session.inTransaction()) {
        await session.abortTransaction();
      }
    } catch (abortError) {
      console.error('Error aborting transaction:', abortError);
    }
    if (!committed) await dropUploaded();
    res.status(500).json({ message: 'Server error while sending message.', error: safeError(error) });
  } finally {
    if (session) session.endSession();
  }
};

// @desc    Удаление сообщения
// @route   DELETE /api/conversations/messages/:messageId
// @access  Private
exports.deleteMessage = async (req, res) => {
  let session = null;

  try {
    session = await mongoose.startSession();
    session.startTransaction();
    const messageId = req.params.messageId;
    if (!isValidId(messageId)) {
      await session.abortTransaction();
      return res.status(400).json({ message: 'Invalid message ID.' });
    }
    const userId = req.user._id;

    // Находим сообщение и проверяем права на удаление
    const conversation = await Conversation.findOne({
      'messages._id': messageId,
      participants: userId
    }).session(session);

    if (!conversation) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Message not found or you do not have permission to delete it.' });
    }

    // Находим конкретное сообщение
    const messageToDelete = conversation.messages.id(messageId);

    if (!messageToDelete) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Message not found.' });
    }

    // Проверяем, что удаляющий пользователь является отправителем сообщения
    if (messageToDelete.sender.toString() !== userId.toString()) {
      await session.abortTransaction();
      return res.status(403).json({ message: 'You can only delete your own messages.' });
    }

    // Удаление файла с Google Drive, если есть медиа
    if (messageToDelete.media && messageToDelete.media.url) {
      try {
        const googleDrive = require('../config/googleDrive');
        const url = messageToDelete.media.url;
        // B-07: удаляем только файл, чей fileId сохранён сервером при загрузке
        // отправителем и совпадает с id в URL; у старых сообщений без fileId файл не трогаем
        const storedId = messageToDelete.media.fileId;

        if (storedId && url.includes('drive.google.com')) {
          const fileId = (url.split('id=')[1] || '').split('&')[0];

          if (fileId && fileId === storedId) {
            await googleDrive.deleteFile(fileId);
            console.log(`[DELETE_MESSAGE] ✅ Successfully deleted media file: ${fileId}`);
          }
        }
      } catch (driveError) {
        console.error('[DELETE_MESSAGE] Error deleting file from Google Drive:', driveError);
        // Не прерываем выполнение, если не удалось удалить файл
      }
    }

    // Удаляем сообщение из массива сообщений
    conversation.messages.pull(messageId);

    // Обновляем lastMessageAt, если это было последнее сообщение
    if (conversation.messages.length > 0) {
      conversation.lastMessageAt = conversation.messages[conversation.messages.length - 1].createdAt;
    } else {
      conversation.lastMessageAt = null;
    }

    await conversation.save({ session });
    await session.commitTransaction();

    res.status(200).json({ 
      message: 'Message deleted successfully',
      deletedMedia: messageToDelete.media ? messageToDelete.media.url : null
    });

  } catch (error) {
    console.error('Error deleting message:', error);
    try {
      if (session && session.inTransaction()) {
        await session.abortTransaction();
      }
    } catch (abortError) {
      console.error('Error aborting transaction:', abortError);
    }
    res.status(500).json({ message: 'Server error while deleting message.', error: safeError(error) });
  } finally {
    if (session) session.endSession();
  }
};