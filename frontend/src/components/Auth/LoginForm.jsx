import React from 'react';
import { Link } from 'react-router-dom';
import './Auth.css';

const LoginForm = ({
  formData,
  handleChange,
  handleSubmit,
  isLoading,
  error,
  showResendVerification,
  handleResendVerification,
  resendLoading,
  cooldownTime,
  guestLinkText = 'Watch as a guest',
  onGuestLinkClick
}) => {
  return (
    <div className="auth-form-col">
      <img src="/logo.png" alt="Krealgram" className="krealgram-logo" />
      <div className="auth-box">
        {error && <div className="auth-error">{error}</div>}
        
        {showResendVerification && (
          <div className="verification-reminder">
            <button 
              type="button"
              className="auth-button secondary"
              onClick={handleResendVerification}
              disabled={resendLoading || cooldownTime > 0}
            >
              {resendLoading 
                ? 'Sending...' 
                : cooldownTime > 0 
                  ? `Resend in ${cooldownTime}s`
                  : 'Resend Verification Email'
              }
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="form-group">
            <input
              type="text"
              name="identifier"
              placeholder="Username or email"
              value={formData.identifier}
              onChange={handleChange}
              required
              disabled={isLoading}
            />
          </div>
          <div className="form-group">
            <input
              type="password"
              name="password"
              placeholder="Password"
              value={formData.password}
              onChange={handleChange}
              required
              disabled={isLoading}
            />
          </div>
          <button 
            type="submit" 
            className="auth-button"
            disabled={isLoading}
          >
            {isLoading ? 'Loading...' : 'Log in'}
          </button>
        </form>
        <div className="auth-or">
          <span>OR</span>
        </div>
        <div className="auth-guest">
          <Link
            to="/feed"
            className="guest-link"
            onClick={onGuestLinkClick}
          >
            {guestLinkText}
          </Link>
        </div>
        <div className="auth-forgot">
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
      </div>
      <div className="auth-register-box">
        <span>Don't have an account?</span> <Link to="/register">Sign up</Link>
      </div>
    </div>
  );
};

export default LoginForm;
