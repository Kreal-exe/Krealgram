import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import './Sidebar.css';

const GuestSidebar = ({ onRequireAuth }) => {
  const location = useLocation();
  const navigate = useNavigate();

  const handleHomeClick = (event) => {
    event.preventDefault();
    if (location.pathname === '/feed') {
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

  const isActive = (path) => location.pathname === path;

  return (
    <nav className="sidebar">
      <div className="sidebar-logo">
        <Link to="/feed" onClick={handleHomeClick}>
          <img src="/logo.png" alt="Krealgram logo" />
        </Link>
      </div>
      <nav className="sidebar-nav">
        <Link 
          to="/feed" 
          className={`sidebar-link${isActive('/feed') ? ' active' : ''}`} 
          onClick={handleHomeClick}
        >
          <img src="/home.svg" alt="Home" className="sidebar-icon" />
          <span>Home</span>
        </Link>
        <Link
          to="/search"
          className={`sidebar-link${isActive('/search') ? ' active' : ''}`}
        >
          <img src="/search.svg" alt="Search" className="sidebar-icon" />
          <span>Search</span>
        </Link>
        <button
          type="button"
          className="sidebar-link"
          onClick={handleRequireAuth}
        >
          <img src="/messenger.svg" alt="Messages" className="sidebar-icon" />
          <span>Messages</span>
        </button>
        <button
          type="button"
          className="sidebar-link"
          onClick={handleRequireAuth}
        >
          <img src="/notifications.svg" alt="Notifications" className="sidebar-icon" />
          <span>Notifications</span>
        </button>
        <button
          type="button"
          className="sidebar-link"
          onClick={handleRequireAuth}
        >
          <img src="/create-post.svg" alt="Create Post" className="sidebar-icon" />
          <span>Create</span>
        </button>
        <button
          type="button"
          className="sidebar-link"
          onClick={handleRequireAuth}
        >
          <img
            src="/default-avatar.png"
            alt="Profile"
            className="sidebar-avatar"
          />
          <span>Profile</span>
        </button>
      </nav>
    </nav>
  );
};

export default GuestSidebar;
