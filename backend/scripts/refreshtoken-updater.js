#!/usr/bin/env node

require('dotenv').config();
const { google } = require('googleapis');
const OAuth2Client = google.auth.OAuth2;
const fs = require('fs').promises;
const path = require('path');
const http = require('http');
const { exec } = require('child_process');

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'profile',
  'email'
];

const CONFIG = {
  ENV_PATH: path.join(__dirname, '..', '.env'),
  CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET
};

function openUrl(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  exec(`${command} "${url}"`);
}

// Проверка валидности токена (берем логику из работающего скрипта)
async function validateToken(oauth2Client) {
  try {
    const { credentials } = await oauth2Client.refreshAccessToken();
    console.log('✅ Access token успешно обновлен');
    return { valid: true, credentials };
  } catch (error) {
    if (error.message.includes('invalid_grant')) {
      console.log('❌ Refresh token недействителен');
      return { valid: false };
    }
    throw error;
  }
}

async function getNewTokensInteractive() {
  return new Promise((resolve, reject) => {
    const oauth2Client = new OAuth2Client(
      CONFIG.CLIENT_ID,
      CONFIG.CLIENT_SECRET,
      'http://localhost:3000/oauth2callback'
    );

    const server = http.createServer(async (req, res) => {
      try {
        const code = new URL(req.url, 'http://localhost:3000').searchParams.get('code');
        if (code) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<h1>Авторизация успешна! Можете закрыть это окно.</h1>');
          server.close();

          const { tokens } = await oauth2Client.getToken(code);
          resolve(tokens);
        }
      } catch (error) {
        reject(error);
      }
    });

    server.listen(3000, async () => {
      const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: SCOPES,
        prompt: 'consent'
      });
      console.log('🔗 Открываю браузер для авторизации...');
      openUrl(authUrl);
    });

    server.on('error', (error) => {
      reject(error);
    });
  });
}

async function updateEnvFile(updates) {
  let envContent = '';
  try {
    envContent = await fs.readFile(CONFIG.ENV_PATH, 'utf8');
  } catch {}

  const lines = envContent.split('\n').filter(Boolean);
  const existing = new Set(lines.map(line => line.split('=')[0]));

  Object.entries(updates).forEach(([key, value]) => {
    if (existing.has(key)) {
      const index = lines.findIndex(line => line.startsWith(`${key}=`));
      lines[index] = `${key}=${value}`;
    } else {
      lines.push(`${key}=${value}`);
    }
  });

  await fs.writeFile(CONFIG.ENV_PATH, lines.join('\n') + '\n', 'utf8');
  console.log('✅ Локальный .env обновлен');
}

async function main() {
  try {
    const oauth2Client = new OAuth2Client(CONFIG.CLIENT_ID, CONFIG.CLIENT_SECRET);
    let tokens;

    if (process.env.GOOGLE_DRIVE_REFRESH_TOKEN) {
      oauth2Client.setCredentials({
        refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN
      });

      const { valid, credentials } = await validateToken(oauth2Client);
      if (valid) {
        tokens = credentials;
        console.log('✅ Текущий refresh token валиден');
      } else {
        console.log('⚠️ Получаем новые токены через OAuth...');
        tokens = await getNewTokensInteractive();
      }
    } else {
      console.log('⚠️ Refresh token отсутствует, получаем новые токены...');
      tokens = await getNewTokensInteractive();
    }

    await updateEnvFile({
      GOOGLE_DRIVE_REFRESH_TOKEN: tokens.refresh_token || process.env.GOOGLE_DRIVE_REFRESH_TOKEN,
      GOOGLE_DRIVE_ACCESS_TOKEN: tokens.access_token
    });

    console.log('✅ Токены записаны в backend/.env. Для деплоя перенесите GOOGLE_DRIVE_REFRESH_TOKEN в переменные хостинга вручную (см. DEPLOY.md).');
  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  }
}

main();