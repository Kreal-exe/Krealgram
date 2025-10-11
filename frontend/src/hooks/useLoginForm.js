import { useEffect, useState } from 'react';
import { API_URL } from '../config';

const useLoginForm = ({
  setIsAuthenticated,
  setUser,
  fetchUnreadCount,
  onSuccess
} = {}) => {
  const [formData, setFormData] = useState({
    identifier: '',
    password: ''
  });
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showResendVerification, setShowResendVerification] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [resendLoading, setResendLoading] = useState(false);
  const [cooldownTime, setCooldownTime] = useState(0);

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
    setError('');
  };

  const handleResendVerification = async () => {
    if (cooldownTime > 0 || !userEmail) return;

    setResendLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/auth/resend-verification`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: userEmail }),
      });

      const data = await response.json();
      
      if (response.ok) {
        alert(data.message);
        setCooldownTime(60);
      } else {
        setError(data.message);
      }
    } catch (resendError) {
      console.error('Resend error:', resendError);
      setError('An error occurred while sending the email.');
    } finally {
      setResendLoading(false);
    }
  };

  useEffect(() => {
    if (cooldownTime > 0) {
      const timer = setTimeout(() => {
        setCooldownTime((prev) => prev - 1);
      }, 1000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [cooldownTime]);

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) {
      e.preventDefault();
    }
    setIsLoading(true);
    setError('');
    setShowResendVerification(false);

    try {
      const response = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify(formData)
      });

      let data;
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        throw new Error('Server returned non-JSON response');
      }

      if (!response.ok) {
        if (response.status === 403 && data.requiresVerification) {
          setShowResendVerification(true);
          setUserEmail(data.email);
          setError(data.message);
        } else {
          throw new Error(data.message || 'Login error');
        }
        return;
      }

      if (!data.token || !data.user) {
        throw new Error('Invalid server response');
      }

      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      if (typeof setIsAuthenticated === 'function') {
        setIsAuthenticated(true);
      }
      if (typeof setUser === 'function') {
        setUser(data.user);
      }
      
      if (typeof fetchUnreadCount === 'function') {
        fetchUnreadCount(data.token);
      }

      if (typeof onSuccess === 'function') {
        onSuccess(data);
      }
    } catch (submitError) {
      console.error('Login error:', submitError);
      setError(submitError.message || 'An error occurred during login. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return {
    formData,
    error,
    isLoading,
    showResendVerification,
    resendLoading,
    cooldownTime,
    handleChange,
    handleSubmit,
    handleResendVerification
  };
};

export default useLoginForm;
