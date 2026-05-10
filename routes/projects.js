const { Router } = require('express');
const { db } = require('../db');

const router = Router();

// 列表
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all();
  res.json(rows);
});

// 详情
router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: '项目不存在' });
  res.json(row);
});

// 创建
router.post('/', (req, res) => {
  const { name, description, status, start_date, end_date, owner } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '项目名称不能为空' });

  const result = db.prepare(`
    INSERT INTO projects (group_id, name, description, status, start_date, end_date, owner)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.body.group_id || null, name.trim(), description || '', status || 'research', start_date || '', end_date || '', owner || '');

  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(row);
});

// 更新
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '项目不存在' });

  const fields = ['group_id','name','description','status','start_date','end_date','owner'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(req.body[f]); }
  }
  if (sets.length === 0) return res.json(existing);

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(req.params.id);
  db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  res.json(row);
});

// 删除
router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '项目不存在' });

  db.prepare('DELETE FROM projects WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
