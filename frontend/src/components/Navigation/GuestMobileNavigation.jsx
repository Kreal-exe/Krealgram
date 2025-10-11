import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import './MobileNavigation.css';

const GuestMobileNavigation = ({ onRequireAuth }) => {
  const location = useLocation();
  const navigate = useNavigate();

  const isActive = (path) => location.pathname === path;

  const handleHomeClick = (event) => {
    event.preventDefault();
    if (location.pathname === '/feed' || location.pathname === '/') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      navigate('/feed');
    }
  };

  const handleRequireAuth = (event) => {
    event.preventDefault();
    if (typeof onRequireAuth === 'function') {
      onRequireAuth();
    }
  };

  return (
    <div className="mobile-navigation">
      <div className="mobile-nav-container">
        <Link
          to="/feed"
          className={`mobile-nav-item ${isActive('/feed') ? 'active' : ''}`}
          onClick={handleHomeClick}
        >
          <img src="/home.svg" alt="Home" className="mobile-nav-icon" />
          <span>Home</span>
        </Link>

        <Link
          to="/search"
          className={`mobile-nav-item ${isActive('/search') ? 'active' : ''}`}
        >
          <img src="/search.svg" alt="Search" className="mobile-nav-icon" />
          <span>Search</span>
        </Link>

        <button
          type="button"
          className="mobile-nav-item mobile-nav-button"
          onClick={handleRequireAuth}
        >
          <img src="/create-post.svg" alt="Create Post" className="mobile-nav-icon" />
          <span>Create</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item mobile-nav-button"
          onClick={handleRequireAuth}
        >
          <img src="/messenger.svg" alt="Messages" className="mobile-nav-icon" />
          <span>Messages</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item mobile-nav-button"
          onClick={handleRequireAuth}
        >
          <img src="/notifications.svg" alt="Notifications" className="mobile-nav-icon" />
          <span>Notifications</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item mobile-nav-button"
          onClick={handleRequireAuth}
        >
          <div className="mobile-nav-avatar">
            <img
              src="/default-avatar.png"
              alt="Profile"
              className="nav-avatar-img"
            />
          </div>
          <span>Profile</span>
        </button>
      </div>
    </div>
  );
};

export default GuestMobileNavigation;
