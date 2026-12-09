const mongoose = require('mongoose');

// Схема для вложенных документов сообщений
const messageSubSchema = new mongoose.Schema({
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  text: {
    type: String,
    required: false,
    trim: true,
    default: ''
  },
  // Медиа контент
  media: {
    type: {
      type: String,
      enum: ['image', 'video'],
      required: false
    },
    url: {
      type: String,
      required: false
    },
    filename: {
      type: String,
      required: false
    },
    // ID файла в Google Drive: ставит только сервер при загрузке (B-07)
    fileId: {
      type: String,
      required: false
    },
    // Для видео YouTube
    youtubeId: {
      type: String,
      required: false
    },
    thumbnail: {
      type: String,
      required: false
    }
  },
  sharedPost: {
    post: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Post'
    }
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const conversationSchema = new mongoose.Schema({
  participants: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  }],
  messages: [messageSubSchema],
  // B-46: ключ пары (отсортированные id участников) для атомарного создания диалога.
  // У старых диалогов поля нет: partial-индекс их не затрагивает и упасть на дублях не может.
  pairKey: {
    type: String,
    required: false
  },
  lastMessageAt: {
    type: Date,
    default: Date.now,
    index: true
  }
}, { 
  timestamps: true
});

// Индексы для оптимизации запросов
conversationSchema.index({ participants: 1 });
conversationSchema.index({ "messages.createdAt": -1 });
conversationSchema.index(
  { pairKey: 1 },
  { unique: true, partialFilterExpression: { pairKey: { $type: 'string' } } }
);

module.exports = mongoose.model('Conversation', conversationSchema); 