const Like = require('../models/likeModel');
const Post = require('../models/postModel');
const User = require('../models/userModel');
const { addNotification, removeNotification } = require('./notificationController');
const mongoose = require('mongoose');

// @desc    Post/remove like from post
// @route   POST /api/likes/:postId/toggle
// @access  Private
exports.toggleLikePost = async (req, res) => {
  const { postId } = req.params;
  const userId = req.user.id;

  if (typeof postId !== 'string' || !/^[0-9a-fA-F]{24}$/.test(postId) || !mongoose.isValidObjectId(postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' });
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    session.startTransaction();

    // Find post and check its existence
    const post = await Post.findById(postId).session(session);
    if (!post) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Post not found.' });
    }

    // Use the 'Like' collection as the single source of truth
    const existingLike = await Like.findOne({ user: userId, post: postId }).session(session);

    if (existingLike) {
      // --- UNLIKE LOGIC ---
      // Remove like from all collections
      // B-45: операции одной транзакции выполняются последовательно
      await Like.findByIdAndDelete(existingLike._id, { session });
      await Post.updateOne(
        { _id: postId },
        { $pull: { likes: userId } },
        { session }
      );
      await User.updateOne(
        { _id: userId },
        { $pull: { likes: postId } },
        { session }
      );

      // Remove notification about like
      if (post.author.toString() !== userId.toString()) {
        await removeNotification(post.author, {
          sender: userId,
          type: 'like',
          post: postId
        });
      }

    } else {
      // --- LIKE LOGIC ---
      // Add like to all collections
      await new Like({ user: userId, post: postId }).save({ session });
      await Post.updateOne(
        { _id: postId },
        { $addToSet: { likes: userId } },
        { session }
      );
      await User.updateOne(
        { _id: userId },
        { $addToSet: { likes: postId } },
        { session }
      );

      // Create notification about like
      if (post.author.toString() !== userId.toString()) {
        await addNotification(post.author, {
          sender: userId,
          type: 'like',
          post: postId
        });
      }
    }

    await session.commitTransaction();

    // Get updated post with actual like count
    const updatedPost = await Post.findById(postId)
      .select('likes')
      .lean();

    const likeCount = updatedPost.likes.length;

    res.json({
      success: true,
      liked: !existingLike,
      likeCount,
      likes: updatedPost.likes
    });

  } catch (error) {
    try {
      if (session && session.inTransaction()) await session.abortTransaction();
    } catch (abortError) {
      console.error('Error aborting transaction:', abortError);
    }
    console.error('Error toggling like:', error);
    res.status(500).json({ message: 'Server error.' });
  } finally {
    if (session) session.endSession();
  }
};