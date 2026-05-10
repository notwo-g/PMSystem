const { Router } = require('express');
const { db } = require('../db');
const { generateOperations } = require('../services/ai-service');
const { DEFAULT_TASK_STATUS, COMPLETED_TASK_STATUS, CANCELLED_TASK_STATUS } = require('../config');

const router = Router();

// 简易限流
const rateMap = new Map();
function checkRate(ip) {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (entry && now < entry.resetTime && entry.count >= 10) return false;
  if (!entry || now >= entry.resetTime) {
    rateMap.set(ip, { count: 1, resetTime: now + 60000 });
  } else {
    entry.count++;
  }
  return true;
}

// 预览 AI 建议的变更
router.post('/', async (req, res, next) => {
  try {
    const ip = req.ip;
    if (!checkRate(ip)) return res.status(429).json({ error: '请求太频繁，请稍后再试' });

    const { instruction } = req.body;
    if (!instruction || !instruction.trim()) return res.status(400).json({ error: '请输入指令' });

    const result = await generateOperations(instruction);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

function executeOne(op) {
  switch (op.action) {
    case 'create_group': {
      const d = op.data;
      const r = db.prepare('INSERT INTO project_groups (name, description) VALUES (?,?)').run(d.name, d.description || '');
      return r.lastInsertRowid;
    }
    case 'update_group': { buildAndRunUpdate('project_groups', op.id, op.data); return null; }
    case 'delete_group': { db.prepare('DELETE FROM project_groups WHERE id = ?').run(op.id); return null; }

    case 'create_project': {
      const d = op.data;
      const r = db.prepare(
        'INSERT INTO projects (group_id, name, description, status, start_date, end_date, owner) VALUES (?,?,?,?,?,?,?)'
      ).run(d.group_id || null, d.name, d.description || '', d.status || 'research', d.start_date || '', d.end_date || '', d.owner || '');
      return r.lastInsertRowid;
    }
    case 'update_project': { buildAndRunUpdate('projects', op.id, op.data); return null; }
    case 'delete_project': { db.prepare('DELETE FROM projects WHERE id = ?').run(op.id); return null; }

    case 'create_feature': {
      const d = op.data;
      const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 as next FROM features WHERE project_id = ?').get(d.project_id);
      const r = db.prepare(
        'INSERT INTO features (project_id, name, description, type, sort_order) VALUES (?,?,?,?,?)'
      ).run(d.project_id, d.name, d.description || '', d.type || 'dev', maxSort.next);
      return r.lastInsertRowid;
    }
    case 'update_feature': { buildAndRunUpdate('features', op.id, op.data); return null; }
    case 'delete_feature': { db.prepare('DELETE FROM features WHERE id = ?').run(op.id); return null; }

    case 'create_task': {
      const d = op.data;
      const targetStatus = d.status || DEFAULT_TASK_STATUS;
      const est = d.estimated_days != null ? d.estimated_days : 1;
      let act = d.actual_days != null ? d.actual_days : 0;
      if (targetStatus === COMPLETED_TASK_STATUS) act = est;
      if (targetStatus === CANCELLED_TASK_STATUS) act = 0;
      const maxOrder = db.prepare(
        'SELECT MAX(sort_order) as mx FROM tasks WHERE project_id = ? AND COALESCE(feature_id,0) = ? AND status = ?'
      ).get(d.project_id, d.feature_id || 0, targetStatus);
      const r = db.prepare(
        'INSERT INTO tasks (project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, start_date, due_date, milestone_id, notes, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      ).run(d.project_id, d.feature_id || null, d.title, d.assignee || '', d.type || 'dev', d.priority || 'medium',
        targetStatus, est, act, d.start_date || '', d.due_date || '', d.milestone_id || null, d.notes || '', (maxOrder?.mx ?? -1) + 1);
      return r.lastInsertRowid;
    }
    case 'update_task': {
      // Auto-sync actual_days on status change
      if (op.data.status === COMPLETED_TASK_STATUS && op.data.actual_days === undefined) {
        const existing = db.prepare('SELECT estimated_days FROM tasks WHERE id = ?').get(op.id);
        if (existing) op.data.actual_days = existing.estimated_days;
      } else if (op.data.status === CANCELLED_TASK_STATUS && op.data.actual_days === undefined) {
        op.data.actual_days = 0;
      }
      buildAndRunUpdate('tasks', op.id, op.data);
      return null;
    }
    case 'delete_task': { db.prepare('DELETE FROM tasks WHERE id = ?').run(op.id); return null; }

    case 'create_milestone': {
      const d = op.data;
      const r = db.prepare(
        'INSERT INTO milestones (project_id, name, date, status, deliverables) VALUES (?,?,?,?,?)'
      ).run(d.project_id, d.name, d.date || '', d.status || 'pending', d.deliverables || '');
      return r.lastInsertRowid;
    }
    case 'update_milestone': { buildAndRunUpdate('milestones', op.id, op.data); return null; }
    case 'delete_milestone': { db.prepare('DELETE FROM milestones WHERE id = ?').run(op.id); return null; }

    case 'clarification': return null;
    default: throw new Error(`未知操作类型: ${op.action}`);
  }
}

router.post('/apply', (req, res) => {
  const { operations } = req.body;
  if (!Array.isArray(operations) || operations.length === 0) {
    return res.status(400).json({ error: 'operations 必须是非空数组' });
  }

  try {
    for (const op of operations) {
      try {
        op.result_id = executeOne(op);
      } catch (innerErr) {
        throw new Error(`操作 "${op.action}" 失败: ${innerErr.message}`);
      }
    }

    const groups = db.prepare('SELECT * FROM project_groups ORDER BY created_at DESC').all();
    const projects = db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all();
    const features = db.prepare('SELECT * FROM features ORDER BY sort_order ASC').all();
    const tasks = db.prepare(`
      SELECT t.*, p.name as project_name, m.name as milestone_name, f.name as feature_name
      FROM tasks t JOIN projects p ON t.project_id = p.id
      LEFT JOIN milestones m ON t.milestone_id = m.id
      LEFT JOIN features f ON t.feature_id = f.id
      ORDER BY t.sort_order ASC, t.created_at DESC
    `).all();
    const milestones = db.prepare(`
      SELECT m.*, p.name as project_name FROM milestones m
      JOIN projects p ON m.project_id = p.id ORDER BY m.date ASC
    `).all();

    res.json({ success: true, groups, projects, features, tasks, milestones });
  } catch (err) {
    res.status(500).json({ error: `执行变更失败: ${err.message}` });
  }
});

function buildAndRunUpdate(table, id, data) {
  const allowed = {
    project_groups: ['name','description'],
    projects: ['group_id','name','description','status','start_date','end_date','owner'],
    features: ['project_id','name','description','type'],
    tasks: ['project_id','feature_id','title','assignee','type','priority','status','estimated_days','actual_days','start_date','due_date','milestone_id','notes'],
    milestones: ['project_id','name','date','status','deliverables'],
  }[table];
  if (!allowed) throw new Error(`未知表: ${table}`);

  const sets = [];
  const vals = [];
  for (const f of allowed) {
    if (data[f] !== undefined) { sets.push(`${f} = ?`); vals.push(data[f]); }
  }
  if (sets.length === 0) return;

  sets.push("updated_at = datetime('now','localtime')");
  vals.push(id);
  db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}

module.exports = router;
