const { Router } = require('express');
const { db } = require('../db');
const { DEFAULT_TASK_STATUS, COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS } = require('../config');

const router = Router();

// 列表（支持多条件筛选）
router.get('/', (req, res) => {
  const { project_id, feature_id, status, assignee, priority, type, search } = req.query;
  const conditions = [];
  const params = [];

  if (project_id) { conditions.push('t.project_id = ?'); params.push(project_id); }
  if (feature_id) { conditions.push('t.feature_id = ?'); params.push(feature_id); }
  if (status) { conditions.push('t.status = ?'); params.push(status); }
  if (assignee) { conditions.push('t.assignee = ?'); params.push(assignee); }
  if (priority) { conditions.push('t.priority = ?'); params.push(priority); }
  if (type) { conditions.push('t.type = ?'); params.push(type); }
  if (search) { conditions.push('t.title LIKE ?'); params.push(`%${search}%`); }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT t.*, p.name as project_name, m.name as milestone_name, f.name as feature_name
    FROM tasks t
    JOIN projects p ON t.project_id = p.id
    LEFT JOIN milestones m ON t.milestone_id = m.id
    LEFT JOIN features f ON t.feature_id = f.id
    ${where}
    ORDER BY t.sort_order ASC, t.created_at DESC
  `).all(...params);

  // 为每个任务附加自动计算的 progress 字段
  const enriched = rows.map(t => ({
    ...t,
    progress: t.estimated_days > 0 ? Math.min(Math.round(t.actual_days / t.estimated_days * 100), 100) : 0
  }));

  res.json(enriched);
});

// 创建
router.post('/', (req, res) => {
  const { project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, start_date, due_date, milestone_id, notes } = req.body;
  if (!title || !title.trim()) return res.status(400).json({ error: '任务名称不能为空' });
  if (!project_id) return res.status(400).json({ error: '所属项目不能为空' });

  const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(project_id);
  if (!project) return res.status(400).json({ error: '项目不存在' });

  const targetStatus = status || DEFAULT_TASK_STATUS;
  const maxOrder = db.prepare(
    'SELECT MAX(sort_order) as mx FROM tasks WHERE project_id = ? AND COALESCE(feature_id, 0) = ? AND status = ?'
  ).get(project_id, feature_id || 0, targetStatus);
  const nextOrder = (maxOrder?.mx ?? -1) + 1;

  const est = estimated_days != null ? estimated_days : 1;
  let act = actual_days != null ? actual_days : 0;
  if (targetStatus === COMPLETED_TASK_STATUS) act = est;
  if (targetStatus === CANCELLED_TASK_STATUS) act = 0;

  const result = db.prepare(`
    INSERT INTO tasks (project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, start_date, due_date, milestone_id, notes, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(project_id, feature_id || null, title.trim(), assignee || '', type || 'dev', priority || 'medium',
    targetStatus, est, act, start_date || '', due_date || '', milestone_id || null, notes || '', nextOrder);

  const row = db.prepare(`
    SELECT t.*, p.name as project_name, m.name as milestone_name, f.name as feature_name
    FROM tasks t JOIN projects p ON t.project_id = p.id
    LEFT JOIN milestones m ON t.milestone_id = m.id
    LEFT JOIN features f ON t.feature_id = f.id
    WHERE t.id = ?
  `).get(result.lastInsertRowid);
  row.progress = row.estimated_days > 0 ? Math.min(Math.round(row.actual_days / row.estimated_days * 100), 100) : 0;
  res.status(201).json(row);
});

// 更新
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '任务不存在' });

  const fields = ['project_id', 'feature_id', 'title', 'assignee', 'type', 'priority', 'status',
                   'estimated_days', 'actual_days', 'start_date', 'due_date', 'milestone_id', 'notes'];
  const sets = [];
  const vals = [];

  for (const f of fields) {
    if (req.body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(req.body[f]); }
  }

  // 状态变更时自动同步人天
  const newStatus = req.body.status;
  if (newStatus === COMPLETED_TASK_STATUS) {
    // completed: actual_days = estimated_days
    const estDays = req.body.estimated_days !== undefined ? req.body.estimated_days : existing.estimated_days;
    if (!req.body.actual_days) {
      if (!sets.includes('actual_days = ?')) { sets.push('actual_days = ?'); vals.push(estDays); }
    }
  } else if (newStatus === CANCELLED_TASK_STATUS) {
    if (!req.body.actual_days) {
      if (!sets.includes('actual_days = ?')) { sets.push('actual_days = ?'); vals.push(0); }
    }
  } else if (newStatus === 'pending' && !req.body.actual_days) {
    if (!sets.includes('actual_days = ?')) { sets.push('actual_days = ?'); vals.push(0); }
  }

  if (sets.length === 0) return res.json(existing);

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(req.params.id);
  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const row = db.prepare(`
    SELECT t.*, p.name as project_name, m.name as milestone_name, f.name as feature_name
    FROM tasks t JOIN projects p ON t.project_id = p.id
    LEFT JOIN milestones m ON t.milestone_id = m.id
    LEFT JOIN features f ON t.feature_id = f.id
    WHERE t.id = ?
  `).get(req.params.id);
  row.progress = row.estimated_days > 0 ? Math.min(Math.round(row.actual_days / row.estimated_days * 100), 100) : 0;
  res.json(row);
});

// 删除
router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '任务不存在' });
  db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// 快速状态变更（看板拖拽）
router.patch('/:id/status', (req, res) => {
  const { status, sort_order } = req.body;
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '任务不存在' });
  if (!status) return res.status(400).json({ error: '状态不能为空' });

  // 状态变更时自动同步人天
  let actual_days = existing.actual_days;
  if (status === COMPLETED_TASK_STATUS) {
    actual_days = existing.estimated_days;
  } else if (status === CANCELLED_TASK_STATUS) {
    actual_days = 0;
  } else if (status === 'pending' && existing.actual_days === 0) {
    actual_days = 0;
  }

  db.prepare("UPDATE tasks SET status = ?, actual_days = ?, sort_order = ?, updated_at = datetime('now','localtime') WHERE id = ?")
    .run(status, actual_days, sort_order ?? existing.sort_order, req.params.id);

  const row = db.prepare(`
    SELECT t.*, p.name as project_name, m.name as milestone_name, f.name as feature_name
    FROM tasks t JOIN projects p ON t.project_id = p.id
    LEFT JOIN milestones m ON t.milestone_id = m.id
    LEFT JOIN features f ON t.feature_id = f.id WHERE t.id = ?
  `).get(req.params.id);
  row.progress = row.estimated_days > 0 ? Math.min(Math.round(row.actual_days / row.estimated_days * 100), 100) : 0;
  res.json(row);
});

// 批量排序
router.patch('/reorder', (req, res) => {
  const { tasks } = req.body;
  if (!Array.isArray(tasks)) return res.status(400).json({ error: 'tasks 必须是数组' });

  const update = db.prepare('UPDATE tasks SET sort_order = ?, status = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?');
  const reorder = db.transaction((items) => {
    for (const t of items) {
      update.run(t.sort_order, t.status, t.id);
    }
  });
  reorder(tasks);
  res.json({ success: true });
});

module.exports = router;
