const { google } = require('googleapis');

// KG6: оставлено только то, что реально вызывает config/googleDrive.js (initialize + getOAuth2Client).
// Авто-обновление токена по таймеру, запись token-backup.json «для Render» и статус никто не вызывал.
class TokenAutoRefresher {
  constructor() {
    this.oauth2Client = null;
  }

  /**
   * Инициализация OAuth2 клиента
   */
  initialize() {
    this.oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      'http://localhost'
    );

    // Устанавливаем текущий refresh token
    this.oauth2Client.setCredentials({
      refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN
    });

    console.log('[TOKEN_REFRESHER] ✅ Инициализирован');
  }

  /**
   * Возвращает OAuth2 клиент
   */
  getOAuth2Client() {
    return this.oauth2Client;
  }
}

module.exports = new TokenAutoRefresher();
