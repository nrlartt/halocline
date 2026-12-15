import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { haloclineAgent } from './agent/desk.js';
import { appConfig } from './config/env.js';
import { actionsRouter } from './routes/actions.js';
import { apiRouter } from './routes/api.js';

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Solana Actions / Blinks routes
app.use(actionsRouter);

// Core API routes
app.use('/api', apiRouter);

// Serve built frontend bundle when present
const webDistDir = path.join(appConfig.rootDir, 'dist', 'web');
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path === '/actions.json') {
      next();
      return;
    }
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

const server = app.listen(appConfig.port, '0.0.0.0', () => {
  console.log(`Halocline Spatial Intelligence listening on http://0.0.0.0:${appConfig.port}`);
  haloclineAgent.start();
});

process.on('SIGINT', () => {
  haloclineAgent.stop();
  server.close(() => process.exit(0));
});

process.on('SIGTERM', () => {
  haloclineAgent.stop();
  server.close(() => process.exit(0));
});
