// Прямая загрузка файла в Google Drive из браузера (KG11): сессия на нашем API, PUT с прогрессом через XHR.
import { API_URL } from '../config';

export async function uploadToDrive(blob, { kind, name, onProgress } = {}) {
  const fileName = name || blob.name || 'file';
  const token = localStorage.getItem('token');

  const sessionRes = await fetch(`${API_URL}/api/uploads/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind, name: fileName, mimeType: blob.type || 'application/octet-stream', size: blob.size }),
  });
  if (!sessionRes.ok) {
    const err = new Error(`uploads/session: ${sessionRes.status}`);
    err.status = sessionRes.status;
    throw err;
  }
  const { uploadUrl, uploadToken } = await sessionRes.json();

  const fileId = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    if (typeof onProgress === 'function') {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
    }
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`Drive PUT: ${xhr.status}`));
        return;
      }
      try {
        resolve(JSON.parse(xhr.responseText).id);
      } catch (e) {
        reject(new Error('Drive: ответ без id'));
      }
    };
    xhr.onerror = () => reject(new Error('Drive PUT: сеть'));
    xhr.onabort = () => reject(new Error('Drive PUT: отмена'));
    xhr.send(blob);
  });

  return { fileId, uploadToken };
}
