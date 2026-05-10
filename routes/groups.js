const { Router } = require('express');
const { db } = require('../db');

const router = Router();

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM project_groups ORDER BY created_at DESC').all();
  res.json(rows);
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM project_groups WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: '项目组不存在' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { name, description } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '项目组名称不能为空' });

  const result = db.prepare(
    'INSERT INTO project_groups (name, description) VALUES (?, ?)'
  ).run(name.trim(), description || '');

  const row = db.prepare('SELECT * FROM project_groups WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(row);
});

router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM project_groups WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '项目组不存在' });

  const fields = ['name', 'description'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(req.body[f]); }
  }
  if (sets.length === 0) return res.json(existing);

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(req.params.id);
  db.prepare(`UPDATE project_groups SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const row = db.prepare('SELECT * FROM project_groups WHERE id = ?').get(req.params.id);
  res.json(row);
});

router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM project_groups WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '项目组不存在' });

  db.prepare('DELETE FROM project_groups WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
