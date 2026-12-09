module.exports = async (req, res) => {
  const mod = await import('../../frontend/api/og/post.js');
  return mod.default(req, res);
};
