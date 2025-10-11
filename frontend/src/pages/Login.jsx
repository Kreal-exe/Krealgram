import React from 'react';
import { useNavigate } from 'react-router-dom';
import useLoginForm from '../hooks/useLoginForm';
import LoginForm from '../components/Auth/LoginForm';
import '../components/Auth/Auth.css';

const Login = ({ setIsAuthenticated, setUser, fetchUnreadCount }) => {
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
    onSuccess: () => navigate('/feed')
  });

  return (
    <div className="auth-main-container">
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
      />
    </div>
  );
};

export default Login;
