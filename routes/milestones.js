const { Router } = require('express');
const { db } = require('../db');
const { COMPLETED_TASK_STATUS } = require('../config');

const router = Router();

// 列表
router.get('/', (req, res) => {
  const { project_id } = req.query;
  let query = `
    SELECT m.*, p.name as project_name,
      (SELECT COUNT(*) FROM tasks t WHERE t.milestone_id = m.id) as task_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.milestone_id = m.id AND t.status = '${COMPLETED_TASK_STATUS}') as done_count
    FROM milestones m
    JOIN projects p ON m.project_id = p.id
  `;
  const params = [];
  if (project_id) { query += ' WHERE m.project_id = ?'; params.push(project_id); }
  query += ' ORDER BY m.date ASC';

  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

// 创建
router.post('/', (req, res) => {
  const { project_id, name, date, status, deliverables } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '里程碑名称不能为空' });
  if (!project_id) return res.status(400).json({ error: '所属项目不能为空' });

  const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(project_id);
  if (!project) return res.status(400).json({ error: '项目不存在' });

  const result = db.prepare(`
    INSERT INTO milestones (project_id, name, date, status, deliverables)
    VALUES (?, ?, ?, ?, ?)
  `).run(project_id, name.trim(), date || '', status || 'pending', deliverables || '');

  const row = db.prepare(`
    SELECT m.*, p.name as project_name FROM milestones m
    JOIN projects p ON m.project_id = p.id WHERE m.id = ?
  `).get(result.lastInsertRowid);
  res.status(201).json(row);
});

// 更新
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM milestones WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '里程碑不存在' });

  const fields = ['project_id','name','date','status','deliverables'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(req.body[f]); }
  }
  if (sets.length === 0) return res.json(existing);

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(req.params.id);
  db.prepare(`UPDATE milestones SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const row = db.prepare(`
    SELECT m.*, p.name as project_name FROM milestones m
    JOIN projects p ON m.project_id = p.id WHERE m.id = ?
  `).get(req.params.id);
  res.json(row);
});

// 删除
router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM milestones WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '里程碑不存在' });
  db.prepare('DELETE FROM milestones WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
