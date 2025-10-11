import React from 'react';
import { useNavigate } from 'react-router-dom';
import Feed from '../Feed/Feed';
import Profile from '../User/Profile';
import PostPage from '../Post/PostPage';
import './GuestLayout.css';

const GuestLayout = () => {
  const navigate = useNavigate();

  const handleLoginClick = () => {
    navigate('/');
  };

  const handleRegisterClick = () => {
    navigate('/register');
  };

  return (
    <div className="guest-layout">
      <div className="guest-header">
        <div className="guest-header-content">
          <h1>Krealgram</h1>
          <p>Просматривайте посты без регистрации</p>
          <div className="guest-actions">
            <button onClick={handleLoginClick} className="login-btn">Войти</button>
            <button onClick={handleRegisterClick} className="register-btn">Регистрация</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default GuestLayout;
