const { Router } = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { db } = require('../db');
const { DEFAULT_TASK_STATUS } = require('../config');

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// ── 表头映射 ──

const GROUP_HEADER_MAP = {
  '项目组名称': 'name', 'name': 'name',
  '描述': 'description', 'description': 'description',
};

const PROJECT_HEADER_MAP = {
  '项目名称': 'name', 'name': 'name',
  '所属项目组': 'group_name', 'group_name': 'group_name',
  '描述': 'description', 'description': 'description',
  '状态': 'status', 'status': 'status',
  '开始日期': 'start_date', 'start_date': 'start_date',
  '结束日期': 'end_date', 'end_date': 'end_date',
  '负责人': 'owner', 'owner': 'owner',
};

const FEATURE_HEADER_MAP = {
  '功能名称': 'name', 'name': 'name',
  '所属项目': 'project_name', 'project_name': 'project_name',
  '描述': 'description', 'description': 'description',
  '类型': 'type', 'type': 'type',
};

const TASK_HEADER_MAP = {
  '任务名称': 'title', 'title': 'title', '标题': 'title',
  '所属项目': 'project_name', 'project_name': 'project_name', '项目': 'project_name',
  '所属功能': 'feature_name', 'feature_name': 'feature_name',
  '负责人': 'assignee', 'assignee': 'assignee',
  '任务类型': 'type', 'type': 'type',
  '优先级': 'priority', 'priority': 'priority',
  '状态': 'status', 'status': 'status',
  '预计人天': 'estimated_days', 'estimated_days': 'estimated_days',
  '已花费人天': 'actual_days', 'actual_days': 'actual_days',
  '开始日期': 'start_date', 'start_date': 'start_date',
  '截止日期': 'due_date', 'due_date': 'due_date',
  '关联里程碑': 'milestone_name', 'milestone_name': 'milestone_name', '里程碑': 'milestone_name',
  '备注': 'notes', 'notes': 'notes',
};

function mapHeaders(sheetData, mapping) {
  if (sheetData.length === 0) return [];
  const newData = [];
  for (let i = 1; i < sheetData.length; i++) {
    const row = {};
    for (const [key, val] of Object.entries(sheetData[i])) {
      const mapped = mapping[key] || key;
      row[mapped] = val;
    }
    newData.push(row);
  }
  return newData;
}

function getSheetData(wb, names) {
  for (const name of names) {
    if (wb.Sheets[name]) return XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
  }
  return null;
}

// ── 导入 ──

router.post('/import', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请上传Excel文件' });

  const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
  const errors = [];
  const counts = { groups: 0, projects: 0, features: 0, milestones: 0, tasks: 0 };

  const importAll = db.transaction(() => {
    // 1. 项目组
    const groupData = getSheetData(wb, ['项目组', '项目组总览', 'groups']);
    if (groupData) {
      const mapped = mapHeaders(groupData, GROUP_HEADER_MAP);
      const stmt = db.prepare('INSERT INTO project_groups (name, description) VALUES (?,?)');
      for (const row of mapped) {
        if (!row.name) { errors.push('项目组行缺少名称'); continue; }
        stmt.run(row.name, row.description || '');
        counts.groups++;
      }
    }

    // 2. 项目
    const projectData = getSheetData(wb, ['项目总览', '项目', 'projects']);
    if (projectData) {
      const mapped = mapHeaders(projectData, PROJECT_HEADER_MAP);
      const stmt = db.prepare('INSERT INTO projects (group_id, name, description, status, start_date, end_date, owner) VALUES (?,?,?,?,?,?,?)');
      for (const row of mapped) {
        if (!row.name) { errors.push(`项目行缺少名称`); continue; }
        const gid = row.group_name ? resolveGroupId(row.group_name) : null;
        stmt.run(gid, row.name, row.description || '', row.status || 'research', row.start_date || '', row.end_date || '', row.owner || '');
        counts.projects++;
      }
    }

    // 3. 功能
    const featureData = getSheetData(wb, ['功能', '功能清单', 'features']);
    if (featureData) {
      const mapped = mapHeaders(featureData, FEATURE_HEADER_MAP);
      const stmt = db.prepare('INSERT INTO features (project_id, name, description, type) VALUES (?,?,?,?)');
      for (const row of mapped) {
        if (!row.name) { errors.push('功能行缺少名称'); continue; }
        const pid = row.project_name ? resolveProjectId(row.project_name) : null;
        if (!pid) { errors.push(`找不到项目: ${row.project_name}`); continue; }
        stmt.run(pid, row.name, row.description || '', row.type || 'dev');
        counts.features++;
      }
    }

    // 4. 里程碑
    const msData = getSheetData(wb, ['里程碑', 'milestones']);
    if (msData) {
      const mapped = mapHeaders(msData, {
        '名称': 'name', 'name': 'name',
        '所属项目': 'project_name', 'project_name': 'project_name', '项目': 'project_name',
        '日期': 'date', 'date': 'date',
        '状态': 'status', 'status': 'status',
        '交付物': 'deliverables', 'deliverables': 'deliverables',
      });
      const stmt = db.prepare('INSERT INTO milestones (project_id, name, date, status, deliverables) VALUES (?,?,?,?,?)');
      for (const row of mapped) {
        if (!row.name) { errors.push('里程碑行缺少名称'); continue; }
        const pid = row.project_name ? resolveProjectId(row.project_name) : null;
        if (!pid) { errors.push(`找不到项目: ${row.project_name}`); continue; }
        stmt.run(pid, row.name, row.date || '', row.status || 'pending', row.deliverables || '');
        counts.milestones++;
      }
    }

    // 5. 任务
    const taskData = getSheetData(wb, ['任务清单', '任务', 'tasks']);
    if (taskData) {
      const mapped = mapHeaders(taskData, TASK_HEADER_MAP);
      const stmt = db.prepare(
        'INSERT INTO tasks (project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, start_date, due_date, milestone_id, notes, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      );
      for (const row of mapped) {
        if (!row.title) { errors.push('任务行缺少标题'); continue; }
        const pid = row.project_name ? resolveProjectId(row.project_name) : null;
        if (!pid) { errors.push(`找不到项目: ${row.project_name}`); continue; }
        const fid = row.feature_name ? resolveFeatureId(row.feature_name, pid) : null;
        const mid = row.milestone_name ? resolveMilestoneId(row.milestone_name, pid) : null;
        const maxOrder = db.prepare('SELECT MAX(sort_order) as mx FROM tasks WHERE project_id = ? AND COALESCE(feature_id,0) = ? AND status = ?')
          .get(pid, fid || 0, row.status || DEFAULT_TASK_STATUS);
        const est = parseFloat(row.estimated_days) || 1;
        const act = parseFloat(row.actual_days) || 0;
        stmt.run(pid, fid, row.title, row.assignee || '', row.type || 'dev', row.priority || 'medium',
          row.status || DEFAULT_TASK_STATUS, est, act, row.start_date || '', row.due_date || '',
          mid, row.notes || '', (maxOrder?.mx ?? -1) + 1);
        counts.tasks++;
      }
    }
  });

  importAll();
  res.json({ imported: counts, errors });
});

// ── 名称解析辅助 ──

function resolveGroupId(name) {
  const row = db.prepare('SELECT id FROM project_groups WHERE name = ?').get(name.trim());
  return row ? row.id : null;
}
function resolveProjectId(name) {
  const row = db.prepare('SELECT id FROM projects WHERE name = ?').get(name.trim());
  return row ? row.id : null;
}
function resolveFeatureId(name, projectId) {
  const row = db.prepare('SELECT id FROM features WHERE name = ? AND project_id = ?').get(name.trim(), projectId);
  return row ? row.id : null;
}
function resolveMilestoneId(name, projectId) {
  const row = db.prepare('SELECT id FROM milestones WHERE name = ? AND project_id = ?').get(name.trim(), projectId);
  return row ? row.id : null;
}

// ── 导出 ──

router.get('/export', (req, res) => {
  const { project_id } = req.query;

  // 项目组
  const groups = db.prepare("SELECT name as '项目组名称', description as '描述' FROM project_groups ORDER BY name").all();

  // 项目
  const projects = db.prepare(`
    SELECT p.name as '项目名称', g.name as '所属项目组', p.description as '描述',
      p.status as '状态', p.start_date as '开始日期', p.end_date as '结束日期', p.owner as '负责人'
    FROM projects p LEFT JOIN project_groups g ON p.group_id = g.id
    ORDER BY g.name, p.name
  `).all();

  // 功能
  const features = db.prepare(`
    SELECT f.name as '功能名称', p.name as '所属项目', f.description as '描述', f.type as '类型'
    FROM features f JOIN projects p ON f.project_id = p.id
    ORDER BY p.name, f.sort_order
  `).all();

  // 里程碑
  const milestones = db.prepare(`
    SELECT p.name as '所属项目', m.name as '名称', m.date as '日期',
      m.status as '状态', m.deliverables as '交付物'
    FROM milestones m JOIN projects p ON m.project_id = p.id
    ORDER BY p.name, m.date
  `).all();

  // 任务
  let taskSql;
  let taskParams = [];
  if (project_id) {
    taskSql = `
      SELECT t.title as '任务名称', p.name as '所属项目', f.name as '所属功能',
        t.assignee as '负责人', t.type as '任务类型', t.priority as '优先级', t.status as '状态',
        t.estimated_days as '预计人天', t.actual_days as '已花费人天',
        t.start_date as '开始日期', t.due_date as '截止日期',
        m.name as '关联里程碑', t.notes as '备注'
      FROM tasks t
      JOIN projects p ON t.project_id = p.id
      LEFT JOIN features f ON t.feature_id = f.id
      LEFT JOIN milestones m ON t.milestone_id = m.id
      WHERE t.project_id = ?
      ORDER BY p.name, f.name, t.sort_order ASC
    `;
    taskParams = [project_id];
  } else {
    taskSql = `
      SELECT t.title as '任务名称', p.name as '所属项目', f.name as '所属功能',
        t.assignee as '负责人', t.type as '任务类型', t.priority as '优先级', t.status as '状态',
        t.estimated_days as '预计人天', t.actual_days as '已花费人天',
        t.start_date as '开始日期', t.due_date as '截止日期',
        m.name as '关联里程碑', t.notes as '备注'
      FROM tasks t
      JOIN projects p ON t.project_id = p.id
      LEFT JOIN features f ON t.feature_id = f.id
      LEFT JOIN milestones m ON t.milestone_id = m.id
      ORDER BY p.name, f.name, t.sort_order ASC
    `;
  }
  const tasks = db.prepare(taskSql).all(...taskParams);

  const wb = XLSX.utils.book_new();

  const wsGroups = XLSX.utils.json_to_sheet(groups);
  wsGroups['!cols'] = [{wch:20},{wch:30}];
  XLSX.utils.book_append_sheet(wb, wsGroups, '项目组');

  const wsProjects = XLSX.utils.json_to_sheet(projects);
  wsProjects['!cols'] = [{wch:20},{wch:16},{wch:30},{wch:10},{wch:12},{wch:12},{wch:10}];
  XLSX.utils.book_append_sheet(wb, wsProjects, '项目总览');

  const wsFeatures = XLSX.utils.json_to_sheet(features);
  wsFeatures['!cols'] = [{wch:20},{wch:16},{wch:20},{wch:10}];
  XLSX.utils.book_append_sheet(wb, wsFeatures, '功能清单');

  const wsTasks = XLSX.utils.json_to_sheet(tasks);
  wsTasks['!cols'] = [{wch:24},{wch:16},{wch:16},{wch:8},{wch:10},{wch:8},{wch:8},{wch:10},{wch:12},{wch:12},{wch:12},{wch:16},{wch:24}];
  XLSX.utils.book_append_sheet(wb, wsTasks, '任务清单');

  const wsMS = XLSX.utils.json_to_sheet(milestones);
  wsMS['!cols'] = [{wch:16},{wch:20},{wch:12},{wch:10},{wch:30}];
  XLSX.utils.book_append_sheet(wb, wsMS, '里程碑');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="pm-export.xlsx"');
  res.send(buf);
});

module.exports = router;
