# Быстрый запуск Krealgram (локально)

## Backend (порт 3000)
```bash
cd backend
npm install
npm start
```

## Frontend (порт 4000)
```bash
cd frontend
npm install
npm start
```

Оба сразу из корня: `npm run start-all` (или `./start-all.sh`).

## Доступ
- Frontend: http://localhost:4000
- Backend API: http://localhost:3000

## Переменные окружения
Файл `.env` в `backend/` — полный список и значения для продакшена в [DEPLOY.md](DEPLOY.md). Минимум для локального запуска:
```
JWT_SECRET=your_secret_key
MONGO_URI=mongodb://localhost:27017/krealgram
PORT=3000
```

Деплой (хостинг, домен, переменные) — только по [DEPLOY.md](DEPLOY.md).
