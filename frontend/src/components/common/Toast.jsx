import React, { useEffect, useRef, useState } from 'react';
import './Toast.css';

const Toast = ({ message, type = 'success', duration = 3000, onDone }) => {
  const [visible, setVisible] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (message) {
      setVisible(true);
      let doneTimer;
      const timer = setTimeout(() => {
        setVisible(false);
        doneTimer = setTimeout(() => onDoneRef.current && onDoneRef.current(), 300);
      }, duration);

      return () => {
        clearTimeout(timer);
        clearTimeout(doneTimer);
      };
    }
  }, [message, duration]);

  if (!message) {
    return null;
  }

  return (
    <div className={`toast ${type} ${visible ? 'show' : ''}`}>
      {message}
    </div>
  );
};

export default Toast; 