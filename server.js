require('dotenv').config();
const express = require('express');
const path = require('path');
const { execSync } = require('child_process');
const { init } = require('./db');
const {
  PROJECT_STATUSES, DEFAULT_PROJECT_STATUS, COMPLETED_PROJECT_STATUS,
  TASK_STATUSES, DEFAULT_TASK_STATUS, COMPLETED_TASK_STATUS,
  TASK_TYPES, DEFAULT_TASK_TYPE,
  TASK_PRIORITIES, DEFAULT_TASK_PRIORITY,
  DEFAULT_ESTIMATED_DAYS,
  RISK_CONFIG,
} = require('./config');

const app = express();
const PORT = process.env.PORT || 3000;

// Windows: 启动前自动释放端口（解决终端强制关闭后进程残留问题）
function freePort(port) {
  if (process.platform !== 'win32') return;
  try {
    const out = execSync(`netstat -ano | findstr ":${port}"`, {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000
    });
    const match = out.match(/LISTENING\s+(\d+)/);
    if (match) {
      const pid = match[1];
      execSync(`taskkill -pid ${pid} -f`, { stdio: 'ignore', timeout: 3000 });
      console.log(`[启动] 已释放端口 ${port}（旧进程 PID: ${pid}）`);
    }
  } catch (_) { /* 端口空闲或命令执行失败，继续启动 */ }
}

// 中间件
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 配置端点（前端读取状态流定义）
app.get('/api/config', (req, res) => {
  res.json({
    projectStatuses: PROJECT_STATUSES,
    defaultProjectStatus: DEFAULT_PROJECT_STATUS,
    completedProjectStatus: COMPLETED_PROJECT_STATUS,
    taskStatuses: TASK_STATUSES,
    defaultTaskStatus: DEFAULT_TASK_STATUS,
    completedTaskStatus: COMPLETED_TASK_STATUS,
    taskTypes: TASK_TYPES,
    defaultTaskType: DEFAULT_TASK_TYPE,
    taskPriorities: TASK_PRIORITIES,
    defaultTaskPriority: DEFAULT_TASK_PRIORITY,
    defaultEstimatedDays: DEFAULT_ESTIMATED_DAYS,
    riskConfig: RISK_CONFIG,
  });
});

// 路由挂载
app.use('/api/groups', require('./routes/groups'));
app.use('/api/projects', require('./routes/projects'));
app.use('/api/features', require('./routes/features'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/milestones', require('./routes/milestones'));
app.use('/api/excel', require('./routes/excel'));
app.use('/api/ai-edit', require('./routes/ai-edit'));
app.use('/api/dashboard', require('./routes/dashboard'));

// 404
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// 全局错误处理
app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({ error: err.message || '服务器内部错误' });
});

// 等数据库就绪再启动
init().then(() => {
  freePort(PORT);
  const server = app.listen(PORT, () => {
    console.log(`PM系统已启动: http://localhost:${PORT}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`端口 ${PORT} 已被占用，请先关闭其他程序或执行: netstat -ano | findstr ":${PORT}" 查看占用进程`);
      process.exit(1);
    }
    throw err;
  });

  // 优雅退出
  function shutdown(signal) {
    console.log(`\n收到 ${signal}，正在关闭...`);
    server.close(() => {
      console.log('服务器已关闭');
      process.exit(0);
    });
    // 3秒后强制退出
    setTimeout(() => process.exit(0), 3000);
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}).catch(err => {
  console.error('数据库初始化失败:', err);
  process.exit(1);
});
