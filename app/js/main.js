import { app } from './app.js';

app.start().catch((err) => {
  console.error('[weikav-local-driver] 启动失败', err);
});
