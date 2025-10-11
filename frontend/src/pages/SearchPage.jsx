import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAvatarUrl, getAvatarThumbnailUrl, getImageUrl } from '../utils/imageUtils';
import { getRecentUsers, addRecentUser } from '../utils/recentUsers';
import { API_URL } from '../config';
import './SearchPage.css';

const SearchPage = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [userResults, setUserResults] = useState([]);
  const [postResults, setPostResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [recentUsers, setRecentUsers] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);

  const handleSearch = async (query) => {
    if (!query || query.length < 2) {
      setUserResults([]);
      setPostResults([]);
      setHasSearched(false);
      return;
    }
    
    setLoading(true);
    setHasSearched(true);
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
      const res = await fetch(`${API_URL}/api/search?q=${encodeURIComponent(query)}&userLimit=10&postLimit=10`, {
        headers
      });
      if (res.ok) {
        const data = await res.json();
        const processedUsers = (data.users || [])
          .map(user => ({
            ...user,
            avatarUrl: getAvatarUrl(user.avatar)
          }));
        const processedPosts = (data.posts || []).map(post => {
          const previewCandidates = [
            post.thumbnailUrl,
            post.imageUrl,
            post.image,
            post.preview,
            post.gifPreview,
            post.youtubeData?.thumbnailUrl,
            post.youtubeData?.preview
          ].filter(Boolean);

          const rawPreview = previewCandidates.length > 0
            ? previewCandidates.find(Boolean)
            : '/default-post-placeholder.png';

          const previewImage = getImageUrl(rawPreview) || rawPreview || '/default-post-placeholder.png';

          return {
            ...post,
            previewImage
          };
        });
        setUserResults(processedUsers);
        setPostResults(processedPosts);
      }
    } catch (e) {
      console.error('Search error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      handleSearch(searchQuery);
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [searchQuery]);

  useEffect(() => {
    window.scrollTo(0, 0);
    
    const validateRecentUsers = async () => {
      const recent = getRecentUsers();
      if (recent.length === 0) {
        setRecentUsers([]);
        return;
      }
      
      try {
        const token = localStorage.getItem('token');
        const validUsers = [];
        
        for (const user of recent) {
          try {
            const res = await fetch(`${API_URL}/api/users/profile/${user.username}`, {
              headers: token ? { 'Authorization': `Bearer ${token}` } : {}
            });
            
            if (res.ok) {
              const data = await res.json();
              if (data.user) {
                validUsers.push({
                  ...user,
                  avatarUrl: getAvatarUrl(data.user.avatar)
                });
              }
            }
          } catch (e) {
            console.log(`User ${user.username} no longer exists`);
          }
        }
        
        if (validUsers.length !== recent.length) {
          localStorage.setItem('recentUsers', JSON.stringify(validUsers));
        }
        
        setRecentUsers(validUsers);
      } catch (error) {
        console.error('Error validating recent users:', error);
        setRecentUsers(recent);
      }
    };
    
    validateRecentUsers();
  }, []);

  const handleUserClick = (user) => {
    addRecentUser(user);
    setRecentUsers(getRecentUsers());
  };

  return (
    <div className="search-page">
      <div className="search-container">
        <div className="search-header">
          <h2>Search</h2>
          <input
            type="text"
            placeholder="Search users or posts..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="search-input"
            autoFocus
          />
        </div>
        
        <div className="search-results">
          {loading && <div className="search-loading">Searching...</div>}
          
          {!loading && searchQuery.length >= 2 && hasSearched && userResults.length === 0 && postResults.length === 0 && (
            <div className="search-no-results">Nothing found</div>
          )}

          {!loading && searchQuery.length >= 2 && (userResults.length > 0 || postResults.length > 0) && (
            <div className="search-sections">
              {userResults.length > 0 && (
                <div className="search-section">
                  <h3 className="search-section-title">Users</h3>
                  {userResults.map(user => (
                    <Link 
                      key={user._id} 
                      to={`/profile/${user.username}`} 
                      className="search-result"
                      onClick={() => handleUserClick(user)}
                    >
                      <img 
                        src={getAvatarThumbnailUrl(user.avatar)}
                        alt={user.username}
                        className="search-result-avatar"
                        onError={(e) => {
                          e.target.onerror = null;
                          e.target.src = '/default-avatar.png';
                        }}
                      />
                      <div className="search-result-info">
                        <div className="search-result-username">{user.username}</div>
                        {user.bio && <div className="search-result-bio">{user.bio}</div>}
                      </div>
                    </Link>
                  ))}
                </div>
              )}

              {postResults.length > 0 && (
                <div className="search-section">
                  <h3 className="search-section-title">Posts</h3>
                  {postResults.map(post => (
                    <Link
                      key={post._id}
                      to={`/post/${post._id}`}
                      className="search-post-card"
                    >
                      <div className="search-post-thumbnail">
                        <img
                          src={post.previewImage}
                          alt={post.caption || 'Post preview'}
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = '/default-post-placeholder.png';
                          }}
                        />
                      </div>
                      <div className="search-post-info">
                        {post.author && (
                          <div className="search-post-author">
                            <img
                              src={getAvatarThumbnailUrl(post.author.avatar)}
                              alt={post.author.username}
                              onError={(e) => {
                                e.target.onerror = null;
                                e.target.src = '/default-avatar.png';
                              }}
                            />
                            <span>{post.author.username}</span>
                          </div>
                        )}
                        {post.caption && (
                          <div className="search-post-caption">{post.caption}</div>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
          
          {searchQuery.length < 2 && recentUsers.length > 0 && (
            <div className="recent-section">
              <h3 className="recent-title">Recent</h3>
              {recentUsers.map(user => (
                <Link 
                  key={user._id} 
                  to={`/profile/${user.username}`} 
                  className="search-result"
                  onClick={() => handleUserClick(user)}
                >
                  <img 
                    src={getAvatarThumbnailUrl(user.avatar)}
                    alt={user.username} 
                    className="search-result-avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = '/default-avatar.png';
                    }}
                  />
                  <div className="search-result-info">
                    <div className="search-result-username">{user.username}</div>
                    {user.bio && <div className="search-result-bio">{user.bio}</div>}
                  </div>
                </Link>
              ))}
            </div>
          )}
          
          {searchQuery.length < 2 && recentUsers.length === 0 && (
            <div className="search-placeholder">
              <h3>Search Krealgram</h3>
              <p>Enter at least 2 characters to search users and posts</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SearchPage; 
