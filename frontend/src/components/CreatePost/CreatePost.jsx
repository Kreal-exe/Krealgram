import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_URL } from '../../config';
import { imageSrc } from '../../utils/mediaUrl';
import ExternalVideoUpload from '../ExternalVideoUpload/ExternalVideoUpload';
import './CreatePost.css';
import { prepareImage, prepareVideo, makeAnimatedPreview } from '../../utils/mediaPipeline';
import { uploadToDrive } from '../../utils/directUpload';

// Последовательно пытаемся получить рабочее превью YouTube
const resolveYouTubeThumbnailUrl = async (videoId) => {
  const candidates = [
    // Сразу пробуем sddefault как самый надёжный
    `https://img.youtube.com/vi/${videoId}/sddefault.jpg`,
    `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
    `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
    `https://img.youtube.com/vi/${videoId}/default.jpg`,
    // И в конце — maxresdefault (если вдруг доступен)
    `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`
  ];

  for (const url of candidates) {
    try {
      // Проверяем загрузку изображения через объект Image
      // чтобы избежать лишних сетевых ошибок в UI
      // и выбрать первый реально доступный вариант
      // eslint-disable-next-line no-await-in-loop
      const ok = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
      });
      if (ok) return url;
    } catch (_) {}
  }
  // На крайний случай вернём placeholder
  return `https://img.youtube.com/vi/${videoId}/default.jpg`;
};

const CreatePost = () => {
  const navigate = useNavigate();
  const [previewUrl, setPreviewUrl] = useState(null);
  const [caption, setCaption] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [compressedFile, setCompressedFile] = useState(null);
  const [originalFileName, setOriginalFileName] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [compressionProgress, setCompressionProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');
  const [mediaType, setMediaType] = useState('image');
  const [videoUrl, setVideoUrl] = useState('');
  const [parsedVideoData, setParsedVideoData] = useState(null);
  const [showExternalVideoModal, setShowExternalVideoModal] = useState(false);

  const fileInputRef = useRef(null);
  const previewUrlRef = useRef(null);

  useEffect(() => {
    if (previewUrlRef.current && previewUrlRef.current !== previewUrl && previewUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => () => {
    if (previewUrlRef.current && previewUrlRef.current.startsWith('blob:')) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      const desc = e?.detail?.description;
      if (desc && !caption) {
        setCaption(desc);
      }
    };
    window.addEventListener('external-video-description', handler);
    return () => window.removeEventListener('external-video-description', handler);
  }, [caption]);

  const handleImageChange = useCallback(async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    

    setCompressing(true);
    setError('');

    try {
      // Определяем тип медиа
      const isVideo = file.type.startsWith('video/');
      setMediaType(isVideo ? 'video' : 'image');

      if (isVideo) {
        try {
          setCompressionProgress(0);
          // ≤ 100 МБ — без изменений, больше — пережатие в браузере
          const prepared = await prepareVideo(file, (p) => setCompressionProgress(p));
          setPreviewUrl(URL.createObjectURL(prepared));
          setCompressedFile(prepared);
          setOriginalFileName(file.name);
        } catch (videoCompressionError) {
          console.warn('⚠️ Video preparation failed:', videoCompressionError);
          setError(videoCompressionError.message || 'Не удалось обработать видео');
          setPreviewUrl(null);
          setCompressedFile(null);
        }
      } else {
        // Для изображений сжимаем
        try {
          const compressed = await prepareImage(file, { maxSide: 1600 });
          
          setCompressedFile(compressed);
          setOriginalFileName(file.name);
          
          // Создаем превью для изображения
          const imageUrl = URL.createObjectURL(compressed);
          setPreviewUrl(imageUrl);
        } catch (compressionError) {
          console.warn('⚠️ Compression failed, using original file:', compressionError.message);
          // В случае ошибки сжатия используем оригинальный файл
          setCompressedFile(file);
          setOriginalFileName(file.name);
          
          // Создаем превью для изображения
          const imageUrl = URL.createObjectURL(file);
          setPreviewUrl(imageUrl);
        }
      }
    } catch (error) {
      console.error('Error processing file:', error);
      setError('Error processing file. Please try again.');
    } finally {
      setCompressing(false);
    }
  }, []);

  const handleCaptionChange = useCallback((e) => {
    setCaption(e.target.value);
  }, []);

  const handleSubmit = useCallback(async (e) => {
    e.preventDefault();
    
    
    
    if (!compressedFile && !parsedVideoData) {
      setError('Please select a file or external video first');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const token = localStorage.getItem('token');

      // Новый путь: прямая загрузка в Drive из браузера. При сбое — прежний multipart.
      let directBody = null;
      if (compressedFile && !parsedVideoData) {
        try {
          const isVideo = compressedFile.type.startsWith('video/');
          setUploadStatus(isVideo ? 'Uploading video... 0%' : 'Uploading image... 0%');
          const media = await uploadToDrive(compressedFile, {
            kind: 'post',
            name: compressedFile.name,
            onProgress: (p) => setUploadStatus(`${isVideo ? 'Uploading video' : 'Uploading image'}... ${p}%`),
          });
          let preview;
          if (isVideo) {
            setUploadStatus('Creating preview...');
            try {
              const previewBlob = await makeAnimatedPreview(compressedFile);
              if (previewBlob) {
                preview = await uploadToDrive(previewBlob, {
                  kind: 'preview',
                  name: previewBlob.type === 'image/webp' ? 'preview.webp' : 'preview.jpg',
                });
              }
            } catch (previewError) {
              console.warn('⚠️ Preview upload failed, publishing without preview:', previewError);
            }
          }
          directBody = { caption, media, ...(preview ? { preview } : {}) };
        } catch (directError) {
          console.warn('⚠️ Direct upload failed, using multipart:', directError);
          directBody = null;
        }
      }
      setUploadStatus('');

      const formData = new FormData();
      
      formData.append('caption', caption);

      if (parsedVideoData) {
        
        formData.append('videoUrl', parsedVideoData.videoUrl || parsedVideoData.originalUrl);
        formData.append('videoData', JSON.stringify(parsedVideoData.videoData || parsedVideoData));
      } else if (compressedFile) {
        
        formData.append('image', compressedFile, compressedFile.name);
      }

      
      for (let [key, value] of formData.entries()) {
        
      }

      const multipartInit = {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData
      };
      let response;
      if (directBody) {
        try {
          response = await fetch(`${API_URL}/api/posts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify(directBody)
          });
        } catch (completeError) {
          console.warn('⚠️ JSON completion failed, using multipart:', completeError);
        }
        // Запасной multipart — только если JSON-путь недоступен (сеть, старый бэкенд без него — 404).
        // При отказе сервера (4xx/5xx) пост мог уже сохраниться: не дублируем, показываем ошибку.
        if (!response || response.status === 404) {
          response = await fetch(`${API_URL}/api/posts`, multipartInit);
        }
      } else {
        response = await fetch(`${API_URL}/api/posts`, multipartInit);
      }

      

      let responseData;
      try {
        responseData = await response.json();
      } catch (jsonError) {
        console.error('❌ JSON Parsing Error:', jsonError);
        // Не пытаемся читать response.text() повторно
        throw new Error('Invalid server response - not JSON');
      }

      if (!response.ok) {
        console.error('❌ Server Error:', responseData);
        throw new Error(responseData.message || 'Error creating post');
      }

      // Сбрасываем состояние после успешной загрузки
      setPreviewUrl(null);
      setCompressedFile(null);
      setOriginalFileName('');
      setCaption('');
      setMediaType('image');
      setParsedVideoData(null);

      navigate('/');
    } catch (error) {
      console.error('❌ Post creation error:', error);
      setError(error.message || 'Failed to create post');
    } finally {
      setUploadStatus('');
      setLoading(false);
    }
  }, [compressedFile, parsedVideoData, caption, originalFileName, navigate]);

  const handleExternalVideoSelect = useCallback(async (videoData) => {
    
    
    // Не создаем пост автоматически
    setCompressedFile(null);
    setOriginalFileName('');
    
    // Set video data
    setParsedVideoData(videoData);
    setVideoUrl(videoData.originalUrl || videoData.videoUrl);
    setMediaType('video');
    
    // Улучшенная логика превью для разных платформ
    if (videoData.platform === 'youtube' && videoData.videoId) {
      const resolvedThumb = await resolveYouTubeThumbnailUrl(videoData.videoId);
      setPreviewUrl(resolvedThumb);
      // Перезаписываем превью, чтобы в базу ушло рабочее
      setParsedVideoData(prev => {
        const base = videoData || prev || {};
        const updated = {
          ...base,
          thumbnailUrl: resolvedThumb,
          videoData: {
            ...(base.videoData || {}),
            thumbnailUrl: resolvedThumb
          }
        };
        return updated;
      });
    } else if (videoData.thumbnailUrl) {
      // Для TikTok/Instagram превью лежит на Drive — берём напрямую с CDN
      setPreviewUrl(imageSrc(videoData.thumbnailUrl, 400) || videoData.thumbnailUrl);
    } else {
      setPreviewUrl(`https://via.placeholder.com/300x300/000000/FFFFFF?text=${videoData.platform?.toUpperCase()}+Video`);
    }
    
    setError('');
    setShowExternalVideoModal(false);
  }, []);

  const handleRemoveContent = useCallback(async () => {
    try {
      
      
      // Если это внешнее видео с загруженными файлами, удаляем их из Google Drive
      if (parsedVideoData && parsedVideoData.videoData) {
        
        
        const fileIds = [];
        
        // ID основного видео
        if (parsedVideoData.videoData.googleDriveFileId) {
          fileIds.push(parsedVideoData.videoData.googleDriveFileId);
          
        }
        
        // ID превью gif (thumbnailFileId если есть)
        if (parsedVideoData.videoData.thumbnailFileId) {
          fileIds.push(parsedVideoData.videoData.thumbnailFileId);
          
        } else if (parsedVideoData.videoData.gifPreview) {
          const thumbnailFileId = parsedVideoData.videoData.gifPreview.match(/id=([^&]+)/)?.[1];
          if (thumbnailFileId) {
            fileIds.push(thumbnailFileId);
            
          }
        }
        
        // Если есть файлы для удаления, вызываем API
        if (fileIds.length > 0) {
          
          
          const token = localStorage.getItem('token');
          const response = await fetch(`${API_URL}/api/posts/external-video/cancel`, {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ fileIds })
          });
          
          const responseData = await response.json();
          
          
          if (!response.ok) {
            console.warn('⚠️ Failed to delete some files from Google Drive:', responseData);
          }
        } else {
          
        }
      } else {
        
      }
    } catch (error) {
      console.error('❌ Error deleting files from Google Drive:', error);
    } finally {
      // Очищаем состояние независимо от результата удаления
      setPreviewUrl(null);
      setCompressedFile(null);
      setOriginalFileName('');
      setParsedVideoData(null);
      setVideoUrl('');
      setMediaType('image');
      setError('');
      setCaption(''); // также очищаем автоподставленное описание
    }
  }, [parsedVideoData]);

  return (
      <div className="create-post-box">
        <h2>
          Create new post
        </h2>
        
        {/* External resources button */}
        <div className="upload-mode-switcher">
          <button 
            type="button"
            className="external-video-btn"
            onClick={() => setShowExternalVideoModal(true)}
          >
            <div className="platform-icons">
              🎥🎬📺
            </div>
            <span className="platform-text">TikTok/Instagram/YouTube</span>
          </button>
        </div>

        {/* File upload functionality */}
        <div className="file-upload-section">
          <label className="file-input-label">
            <div className="file-input-icon">📸 Choose Image/Video</div>
            <input 
              type="file" 
              accept=".jpg,.jpeg,.png,.gif,.mp4,.mov,.webm,image/*,video/*" 
              onChange={handleImageChange} 
              disabled={compressing}
            />
          </label>
        </div>

        {compressing && (
          <div className="compression-status">
            {mediaType === 'video' ? `Compressing video... ${compressionProgress}%` : 'Processing image...'}
          </div>
        )}
        {loading && uploadStatus && (
          <div className="compression-status">{uploadStatus}</div>
        )}

        {/* Preview of selected content */}
        {previewUrl && (
          <div className="video-preview-container">
            <div className="video-preview">
              {parsedVideoData ? (
                // For external videos show preview
                <div className="external-video-preview">
                  <div className="external-video-header">
                    <div className="external-video-title">
                      {parsedVideoData.platform === 'youtube' ? '📺' : '🎥'}
                      {' '}
                      {parsedVideoData.platform?.toUpperCase()} Video
                    </div>
                    {parsedVideoData.title && (
                      <div className="external-video-description">
                        {parsedVideoData.title}
                      </div>
                    )}
                    {parsedVideoData.description && (
                      <div className="external-video-subtitle">
                        {parsedVideoData.description}
                      </div>
                    )}
                  </div>
                  {previewUrl && (
                    <div 
                      className="external-video-thumbnail"
                      style={{ backgroundImage: `url(${previewUrl})` }}
                    >
                      {/* Невидимое изображение для каскада фолбеков YouTube */}
                      <img 
                        src={previewUrl}
                        alt=""
                        style={{ display: 'none' }}
                        onError={() => {
                          const vid = parsedVideoData?.videoId;
                          if (!vid) return;
                          const chain = ['sddefault','hqdefault','mqdefault','default'];
                          for (const size of chain) {
                            const url = `https://img.youtube.com/vi/${vid}/${size}.jpg`;
                            const probe = new Image();
                            probe.onload = () => {
                              setPreviewUrl(url);
                            };
                            probe.onerror = () => {};
                            probe.src = url;
                            break;
                          }
                        }}
                      />
                      <div className="external-video-play-button">
                        <svg width="24" height="24" fill="white" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z"/>
                        </svg>
                      </div>
                    </div>
                  )}
                </div>
              ) : mediaType === 'video' ? (
                <video 
                  src={previewUrl} 
                  controls 
                  preload="metadata"
                />
              ) : (
                <img src={previewUrl} alt="Preview" />
              )}
            </div>
            <div className="remove-button-container">
              <button 
                type="button"
                className="remove-button"
                onClick={handleRemoveContent}
              >
                Remove {parsedVideoData ? 'Video' : mediaType === 'video' ? 'Video' : 'Image'}
              </button>
            </div>
          </div>
        )}

        {/* Caption form - always visible */}
        <form className="create-post-form" onSubmit={handleSubmit}>
            <div className="form-group">
              <textarea
                className="create-post-textarea"
                placeholder="Add a caption..."
                value={caption}
                onChange={handleCaptionChange}
                disabled={loading}
                maxLength={500}
              />
              <div className={`char-count ${caption.length > 450 ? 'danger' : caption.length > 400 ? 'warning' : ''}`}>
                {caption.length}/500
              </div>
            </div>
            {error && <div className="create-post-error">{error}</div>}
            <button 
              type="submit" 
              className="create-post-button" 
              disabled={loading || (!compressedFile && !parsedVideoData)}
            >
              {loading ? 'Publishing...' : 'Share'}
            </button>
          </form>

      {/* External video upload modal */}
      <ExternalVideoUpload
        isOpen={showExternalVideoModal}
        onVideoDownloaded={(data) => {
          
          
          
          if (data.success) {
            if (data.isExternalLink) {
              // YouTube iframe или внешние ссылки - позволяем добавить описание
              
              const videoData = {
                platform: data.platform,
                videoId: data.videoData?.videoId || null,
                originalUrl: data.originalUrl,
                embedUrl: data.videoData?.embedUrl || null,
                thumbnailUrl: data.thumbnailUrl,
                note: data.note,
                isExternalLink: true,
                videoData: data.videoData
              };
              
              handleExternalVideoSelect(videoData);
            } else if (data.videoData || data.videoUrl) {
              // TikTok/Instagram/VK - видео скачано, позволяем добавить описание
              
              
              const videoData = {
                platform: data.platform,
                videoId: null,
                originalUrl: data.originalUrl,
                embedUrl: null,
                thumbnailUrl: data.thumbnailUrl,
                note: data.note || `Downloaded ${data.platform} video`,
                isDownloaded: true,
                videoUrl: data.videoUrl,
                videoData: data.videoData
              };
              
              handleExternalVideoSelect(videoData);
            }
          } else {
            console.error('❌ Video processing failed:', data.message);
          }
        }}
        onClose={() => setShowExternalVideoModal(false)}
      />
    </div>
  );
};

export default CreatePost; 