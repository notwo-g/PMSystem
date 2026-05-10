const { Router } = require('express');
const { db } = require('../db');
const {
  COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS, COMPLETED_PROJECT_STATUS,
  RISK_CONFIG,
} = require('../config');

const router = Router();

// 计算项目的人天加权进度
function calcProjectProgress(projectId) {
  const tasks = db.prepare(
    "SELECT estimated_days, actual_days, status FROM tasks WHERE project_id = ? AND status != ?"
  ).all(projectId, CANCELLED_TASK_STATUS);

  if (tasks.length === 0) return { progress: 0, estimated: 0, earned: 0 };

  let totalEstimated = 0;
  let totalEarned = 0;
  for (const t of tasks) {
    if (t.estimated_days > 0) {
      totalEstimated += t.estimated_days;
      if (t.status === COMPLETED_TASK_STATUS) {
        totalEarned += t.estimated_days;
      } else {
        totalEarned += t.estimated_days * Math.min(t.actual_days / t.estimated_days, 1);
      }
    }
  }
  const progress = totalEstimated > 0 ? Math.round(totalEarned / totalEstimated * 100) : 0;
  return { progress, estimated: Math.round(totalEstimated * 10) / 10, earned: Math.round(totalEarned * 10) / 10 };
}

// 计算项目的预期进度百分比（基于时间）
function calcExpectedProgress(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const start = new Date(startDate);
  const end = new Date(endDate);
  const now = new Date();
  const totalDays = (end - start) / 86400000;
  const elapsedDays = (now - start) / 86400000;
  if (totalDays <= 0) return null;
  if (elapsedDays <= 0) return 0;
  if (elapsedDays >= totalDays) return 100;
  return Math.round(elapsedDays / totalDays * 100);
}

router.get('/stats', (req, res) => {
  // 项目统计
  const projectStats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status != ? THEN 1 ELSE 0 END) as active,
      SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) as completed
    FROM projects
  `).get(COMPLETED_PROJECT_STATUS, COMPLETED_PROJECT_STATUS);

  // 任务按执行状态统计
  const taskByStatus = db.prepare(
    'SELECT status, COUNT(*) as count FROM tasks GROUP BY status'
  ).all();

  // 任务按类型统计
  const taskByType = db.prepare(
    'SELECT type, COUNT(*) as count FROM tasks GROUP BY type'
  ).all();

  // 逾期任务
  const overdueTasks = db.prepare(`
    SELECT t.*, p.name as project_name, f.name as feature_name
    FROM tasks t
    JOIN projects p ON t.project_id = p.id
    LEFT JOIN features f ON t.feature_id = f.id
    WHERE t.due_date < date('now','localtime')
      AND t.due_date != ''
      AND t.status NOT IN (?, ?)
    ORDER BY t.due_date ASC
  `).all(COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS);

  // 风险任务（即将到期 + 进度低）
  const atRiskTasks = db.prepare(`
    SELECT t.*, p.name as project_name, f.name as feature_name
    FROM tasks t
    JOIN projects p ON t.project_id = p.id
    LEFT JOIN features f ON t.feature_id = f.id
    WHERE t.due_date BETWEEN date('now','localtime') AND date('now','+${RISK_CONFIG.taskDueSoonDays} days','localtime')
      AND t.due_date != ''
      AND t.status != ?
      AND (t.estimated_days > 0 AND t.actual_days / t.estimated_days < ${RISK_CONFIG.taskDueSoonProgressThreshold / 100})
    ORDER BY t.due_date ASC
  `).all(COMPLETED_TASK_STATUS);

  // 逾期项目
  const overdueProjects = db.prepare(`
    SELECT * FROM projects
    WHERE end_date < date('now','localtime')
      AND end_date != ''
      AND status != ?
    ORDER BY end_date ASC
  `).all(COMPLETED_PROJECT_STATUS);

  // 近期里程碑
  const upcomingMilestones = db.prepare(`
    SELECT m.*, p.name as project_name
    FROM milestones m JOIN projects p ON m.project_id = p.id
    WHERE m.date BETWEEN date('now','localtime') AND date('now','+14 days','localtime')
      AND m.date != ''
      AND m.status != 'completed'
    ORDER BY m.date ASC
    LIMIT 10
  `).all();

  // 人员负载（含人天）
  const assigneeLoad = db.prepare(`
    SELECT assignee,
      COUNT(*) as total,
      SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) as done,
      SUM(estimated_days) as total_estimated_days,
      SUM(CASE WHEN status = ? THEN estimated_days ELSE actual_days END) as earned_days
    FROM tasks WHERE assignee != '' AND status != ?
    GROUP BY assignee
  `).all(COMPLETED_TASK_STATUS, COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS);

  // 进度落后项目
  const allProjects = db.prepare(
    "SELECT * FROM projects WHERE status != ?"
  ).all(COMPLETED_PROJECT_STATUS);

  const behindSchedule = [];
  for (const p of allProjects) {
    const { progress } = calcProjectProgress(p.id);
    const expected = calcExpectedProgress(p.start_date, p.end_date);
    if (expected !== null && progress < (expected - RISK_CONFIG.projectBehindThreshold)) {
      behindSchedule.push({
        id: p.id,
        name: p.name,
        status: p.status,
        progress,
        expectedProgress: expected,
        gap: expected - progress,
        start_date: p.start_date,
        end_date: p.end_date,
      });
    }
  }
  behindSchedule.sort((a, b) => b.gap - a.gap);

  // 为每个项目计算进度
  const projectProgresses = {};
  for (const p of db.prepare('SELECT id FROM projects').all()) {
    projectProgresses[p.id] = calcProjectProgress(p.id);
  }

  // 项目阶段推荐
  const phaseRecommendations = [];
  for (const p of db.prepare("SELECT * FROM projects WHERE status NOT IN (?, ?)").all(COMPLETED_PROJECT_STATUS, CANCELLED_TASK_STATUS)) {
    const phaseTypes = { research: null, design: 'design', dev: 'dev', test: 'test', staging: 'release' };
    const currentType = phaseTypes[p.status];
    if (currentType) {
      const typeTasks = db.prepare(
        "SELECT id, status FROM tasks WHERE project_id = ? AND type = ? AND status != ?"
      ).all(p.id, currentType, CANCELLED_TASK_STATUS);
      if (typeTasks.length > 0 && typeTasks.every(t => t.status === COMPLETED_TASK_STATUS)) {
        const currentIdx = ['research','design','dev','test','staging','released'].indexOf(p.status);
        const nextPhase = currentIdx >= 0 && currentIdx < 5 ? ['research','design','dev','test','staging','released'][currentIdx + 1] : null;
        if (nextPhase) {
          phaseRecommendations.push({ project_id: p.id, project_name: p.name, recommend: nextPhase, reason: '当前阶段任务已全部完成' });
        }
      }
    }
  }

  res.json({
    projects: projectStats,
    taskByStatus,
    taskByType,
    overdueTasks,
    atRiskTasks,
    overdueProjects,
    behindSchedule,
    upcomingMilestones,
    assigneeLoad,
    projectProgresses,
    phaseRecommendations,
  });
});

module.exports = router;
