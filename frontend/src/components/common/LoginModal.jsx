import React from 'react';
import { useNavigate } from 'react-router-dom';
import './LoginModal.css';

const LoginModal = ({ isOpen, onClose, message = "Для выполнения этого действия необходимо войти в систему" }) => {
  const navigate = useNavigate();

  if (!isOpen) return null;

  const handleLoginClick = () => {
    onClose();
    navigate('/');
  };

  const handleRegisterClick = () => {
    onClose();
    navigate('/register');
  };

  return (
    <div className="login-modal-overlay" onClick={onClose}>
      <div className="login-modal" onClick={(e) => e.stopPropagation()}>
        <div className="login-modal-header">
          <h3>Требуется вход</h3>
          <button className="close-btn" onClick={onClose}>×</button>
        </div>
        <div className="login-modal-content">
          <p>{message}</p>
          <div className="login-modal-actions">
            <button onClick={handleLoginClick} className="login-btn">
              Войти
            </button>
            <button onClick={handleRegisterClick} className="register-btn">
              Регистрация
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginModal;
