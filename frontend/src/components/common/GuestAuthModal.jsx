import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import useLoginForm from '../../hooks/useLoginForm';
import LoginForm from '../Auth/LoginForm';
import '../Auth/Auth.css';
import './GuestAuthModal.css';

const GuestAuthModal = ({
  isOpen,
  onClose,
  setIsAuthenticated,
  setUser,
  fetchUnreadCount
}) => {
  const navigate = useNavigate();

  const {
    formData,
    error,
    isLoading,
    showResendVerification,
    resendLoading,
    cooldownTime,
    handleChange,
    handleSubmit,
    handleResendVerification
  } = useLoginForm({
    setIsAuthenticated,
    setUser,
    fetchUnreadCount,
    onSuccess: () => {
      onClose();
      navigate('/feed');
    }
  });

  useEffect(() => {
    if (!isOpen) {
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
      return;
    }

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleOverlayClick = () => {
    onClose();
  };

  const handleContentClick = (event) => {
    event.stopPropagation();
  };

  const handleGuestLinkClick = () => {
    onClose();
    navigate('/feed');
  };

  return createPortal(
    <div className="guest-auth-modal-overlay" onClick={handleOverlayClick}>
      <div className="guest-auth-modal" onClick={handleContentClick}>
        <button
          type="button"
          className="guest-auth-close"
          onClick={onClose}
          aria-label="Close login form"
        >
          ×
        </button>
        <div className="auth-main-container modal">
          <div className="auth-image-col">
            <img src="/mockup-phone.png" alt="Krealgram preview" className="auth-side-image" />
          </div>
          <LoginForm
            formData={formData}
            handleChange={handleChange}
            handleSubmit={handleSubmit}
            isLoading={isLoading}
            error={error}
            showResendVerification={showResendVerification}
            handleResendVerification={handleResendVerification}
            resendLoading={resendLoading}
            cooldownTime={cooldownTime}
            guestLinkText="Watch as a guest"
            onGuestLinkClick={handleGuestLinkClick}
          />
        </div>
      </div>
    </div>,
    document.body
  );
};

export default GuestAuthModal;
