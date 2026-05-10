const { Router } = require('express');
const { db } = require('../db');

const router = Router();

router.get('/', (req, res) => {
  const { project_id } = req.query;
  let sql = 'SELECT * FROM features';
  const params = [];
  if (project_id) { sql += ' WHERE project_id = ?'; params.push(project_id); }
  sql += ' ORDER BY sort_order ASC, created_at ASC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: '功能不存在' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { project_id, name, description, type } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '功能名称不能为空' });
  if (!project_id) return res.status(400).json({ error: '所属项目不能为空' });

  const existingProject = db.prepare('SELECT id FROM projects WHERE id = ?').get(project_id);
  if (!existingProject) return res.status(400).json({ error: '所属项目不存在' });

  const maxSort = db.prepare(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 as next FROM features WHERE project_id = ?'
  ).get(project_id);

  const result = db.prepare(
    'INSERT INTO features (project_id, name, description, type, sort_order) VALUES (?, ?, ?, ?, ?)'
  ).run(project_id, name.trim(), description || '', type || 'dev', maxSort.next);

  const row = db.prepare('SELECT * FROM features WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(row);
});

router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '功能不存在' });

  const fields = ['project_id', 'name', 'description', 'type'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(req.body[f]); }
  }
  if (sets.length === 0) return res.json(existing);

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(req.params.id);
  db.prepare(`UPDATE features SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const row = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  res.json(row);
});

router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '功能不存在' });

  db.prepare('DELETE FROM features WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
