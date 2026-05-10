/**
 * 项目管理系统配置文件 v2.0
 * 修改此文件后重启服务即可生效
 */

// ── 项目状态（研发六阶段流程）──
const PROJECT_STATUSES = [
  { key: 'research', label: '调研中', color: '#94a3b8' },
  { key: 'design',   label: '设计中', color: '#8b5cf6' },
  { key: 'dev',      label: '开发中', color: '#3b82f6' },
  { key: 'test',     label: '测试中', color: '#f59e0b' },
  { key: 'staging',  label: '预发版', color: '#f97316' },
  { key: 'released', label: '已上线', color: '#10b981' },
];
const DEFAULT_PROJECT_STATUS = PROJECT_STATUSES[0].key;
const COMPLETED_PROJECT_STATUS = PROJECT_STATUSES[PROJECT_STATUSES.length - 1].key;

// ── 任务执行状态 ──
const TASK_STATUSES = [
  { key: 'pending',     label: '未开始', color: '#94a3b8' },
  { key: 'in_progress', label: '进行中', color: '#3b82f6' },
  { key: 'completed',   label: '已完成', color: '#10b981' },
  { key: 'cancelled',   label: '已取消', color: '#ef4444' },
  { key: 'paused',      label: '已暂停', color: '#f59e0b' },
];
const DEFAULT_TASK_STATUS = TASK_STATUSES[0].key;          // pending
const COMPLETED_TASK_STATUS = 'completed';
const CANCELLED_TASK_STATUS = 'cancelled';

// ── 任务类型（对应研发角色/阶段）──
const TASK_TYPES = [
  { key: 'design',  label: '设计任务', color: '#8b5cf6' },
  { key: 'dev',     label: '开发任务', color: '#3b82f6' },
  { key: 'test',    label: '测试任务', color: '#f59e0b' },
  { key: 'release', label: '上线任务', color: '#10b981' },
];
const DEFAULT_TASK_TYPE = 'dev';

// 功能类型与任务类型共用
const FEATURE_TYPES = TASK_TYPES;
const DEFAULT_FEATURE_TYPE = 'dev';

// ── 任务优先级 ──
const TASK_PRIORITIES = [
  { key: 'low',    label: '低',   color: '#94a3b8' },
  { key: 'medium', label: '中',   color: '#3b82f6' },
  { key: 'high',   label: '高',   color: '#f59e0b' },
  { key: 'urgent', label: '紧急', color: '#ef4444' },
];
const DEFAULT_TASK_PRIORITY = 'medium';

// ── 默认人天 ──
const DEFAULT_ESTIMATED_DAYS = 1;

// ── 风险检测配置 ──
const RISK_CONFIG = {
  taskDueSoonDays: 3,
  taskDueSoonProgressThreshold: 80,
  projectBehindThreshold: 20,
};

// ── AI 模型配置 ──
const AI_CONFIG = {
  provider: process.env.AI_PROVIDER || 'deepseek',

  deepseek: {
    endpoint: 'https://api.deepseek.com/chat/completions',
    apiKey: process.env.DEEPSEEK_API_KEY || '',
    model: 'deepseek-v4-pro',
  },

  anthropic: {
    endpoint: 'https://api.anthropic.com/v1/messages',
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: 'claude-sonnet-4-20250514',
  },
};

// ── 辅助函数 ──
function getStatusKeys() {
  return TASK_STATUSES.map(s => s.key);
}

function getStatusLabel(key) {
  const s = TASK_STATUSES.find(s => s.key === key);
  return s ? s.label : key;
}

function getStatusColor(key) {
  const s = TASK_STATUSES.find(s => s.key === key);
  return s ? s.color : '#94a3b8';
}

function getProjectStatusKeys() {
  return PROJECT_STATUSES.map(s => s.key);
}

function getProjectStatusLabel(key) {
  const s = PROJECT_STATUSES.find(s => s.key === key);
  return s ? s.label : key;
}

function getProjectStatusColor(key) {
  const s = PROJECT_STATUSES.find(s => s.key === key);
  return s ? s.color : '#94a3b8';
}

function getTaskTypeKeys() {
  return TASK_TYPES.map(t => t.key);
}

function getTaskTypeLabel(key) {
  const t = TASK_TYPES.find(t => t.key === key);
  return t ? t.label : key;
}

function getTaskTypeColor(key) {
  const t = TASK_TYPES.find(t => t.key === key);
  return t ? t.color : '#94a3b8';
}

module.exports = {
  PROJECT_STATUSES, DEFAULT_PROJECT_STATUS, COMPLETED_PROJECT_STATUS,
  TASK_STATUSES, DEFAULT_TASK_STATUS, COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS,
  TASK_TYPES, DEFAULT_TASK_TYPE,
  FEATURE_TYPES, DEFAULT_FEATURE_TYPE,
  TASK_PRIORITIES, DEFAULT_TASK_PRIORITY,
  DEFAULT_ESTIMATED_DAYS,
  AI_CONFIG,
  RISK_CONFIG,
  getStatusKeys, getStatusLabel, getStatusColor,
  getProjectStatusKeys, getProjectStatusLabel, getProjectStatusColor,
  getTaskTypeKeys, getTaskTypeLabel, getTaskTypeColor,
};
