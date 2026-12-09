import React, { useState, useEffect } from 'react';
import { getAvatarUrl, getAvatarThumbnailUrl } from '../../utils/imageUtils';
import { getVideoPreviewThumbnail } from '../../utils/videoUtils';
import videoManager from '../../utils/videoManager';
import VideoStoriesModal from './VideoStoriesModal';
import { API_URL } from '../../config';
import './VideoStories.css';
const VideoStories = ({ isGuest = false, onRequireAuth }) => {
  const [videoUsers, setVideoUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewedUsers, setViewedUsers] = useState(new Set());

  useEffect(() => {
    // Проверяем кэш перед запросом
    const cachedData = localStorage.getItem('videoUsersCache');
    const cacheTimestamp = localStorage.getItem('videoUsersCacheTimestamp');
    const now = Date.now();
    const cacheAge = now - (cacheTimestamp ? parseInt(cacheTimestamp) : 0);
    const cacheValid = cacheAge < 5 * 60 * 1000; // 5 минут

    if (cachedData && cacheValid) {
      try {
        const parsedData = JSON.parse(cachedData);
        setVideoUsers(parsedData);
        setLoading(false);
        return;
      } catch (error) {
        console.error('Error parsing cached video users:', error);
      }
    }

    fetchVideoUsers();
    // Загружаем просмотренные видео из localStorage
    const saved = localStorage.getItem('viewedVideoStories');
    if (saved) {
      setViewedUsers(new Set(JSON.parse(saved)));
    }
  }, []);

  const fetchVideoUsers = async () => {
    try {
      const token = localStorage.getItem('token');
      const headers = {
        'Content-Type': 'application/json'
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      
      const response = await fetch(`${API_URL}/api/posts/video-users`, {
        headers
      });
      
      if (response.ok) {
        const data = await response.json();
        const users = data.users || [];
        setVideoUsers(users);
        
        // Кэшируем данные
        localStorage.setItem('videoUsersCache', JSON.stringify(users));
        localStorage.setItem('videoUsersCacheTimestamp', Date.now().toString());
      } else {
        const errorText = await response.text().catch(() => 'No error text');
      }
    } catch (error) {
      console.error('Error fetching video users:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleUserClick = (user) => {
    setSelectedUser(user);
    setIsModalOpen(true);
  };

  const closeModal = (userWasViewed = false) => {
    if (userWasViewed && selectedUser) {
      // Отмечаем пользователя как просмотренного
      const newViewedUsers = new Set(viewedUsers);
      newViewedUsers.add(selectedUser._id);
      setViewedUsers(newViewedUsers);
      
      // Сохраняем в localStorage
      localStorage.setItem('viewedVideoStories', JSON.stringify([...newViewedUsers]));
    }
    
    setIsModalOpen(false);
    setSelectedUser(null);
  };



  // Временно отключаем VideoStories если есть проблемы с API
  if (videoUsers.length === 0) {
    return null; // Не показываем ленту если нет видео
  }

  return (
    <>
      <div className="video-stories-container">
        <div className="video-stories-header">
          <h3>Latest Videos</h3>
        </div>
        <div className="video-stories-list">
          {videoUsers.map((user) => {
            const isViewed = viewedUsers.has(user._id);
            return (
              <div 
                key={user._id} 
                className="video-story-item"
                onClick={() => handleUserClick(user)}
              >
                <div className="video-story-avatar-container">
                  <img loading="lazy" decoding="async" 
                    src={getAvatarThumbnailUrl(user.avatar)} 
                    alt={user.username}
                    className={`video-story-avatar ${isViewed ? 'viewed' : ''}`}
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = '/default-avatar.png';
                    }}
                  />
                  <div className="video-count-badge">
                    {user.videoCount}
                  </div>
                </div>
                <span className="video-story-username">{user.username}</span>
              </div>
            );
          })}
        </div>
      </div>

      {isModalOpen && selectedUser && (
        <VideoStoriesModal 
          user={selectedUser}
          isOpen={isModalOpen}
          onClose={closeModal}
          isGuest={isGuest}
          onRequireAuth={onRequireAuth}
        />
      )}
    </>
  );
};

export default React.memo(VideoStories);
