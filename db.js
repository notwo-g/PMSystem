const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const {
  getProjectStatusKeys, DEFAULT_PROJECT_STATUS,
  getStatusKeys, DEFAULT_TASK_STATUS,
  getTaskTypeKeys, DEFAULT_TASK_TYPE,
  DEFAULT_ESTIMATED_DAYS,
} = require('./config');

const dbPath = path.join(__dirname, 'pm.db');

const db = {};

class Statement {
  constructor(sqlDb, sql) {
    this._db = sqlDb;
    this._sql = sql;
  }

  _flatten(params) {
    if (!params || params.length === 0) return [];
    if (params.length === 1 && Array.isArray(params[0])) return params[0];
    return params;
  }

  all(...params) {
    const flat = this._flatten(params);
    const stmt = this._db.prepare(this._sql);
    if (flat.length > 0) stmt.bind(flat);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  get(...params) {
    const flat = this._flatten(params);
    const stmt = this._db.prepare(this._sql);
    if (flat.length > 0) stmt.bind(flat);
    let row = null;
    if (stmt.step()) row = stmt.getAsObject();
    stmt.free();
    return row;
  }

  run(...params) {
    const flat = this._flatten(params);
    this._db.run(this._sql, flat);
    const r = this._db.exec('SELECT last_insert_rowid() as id');
    _save();
    return { lastInsertRowid: r[0]?.values[0]?.[0] ?? 0 };
  }
}

function _save() {
  const data = db._db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

function transaction(fn) {
  return (...args) => {
    db._db.run('BEGIN TRANSACTION');
    try {
      const result = fn(...args);
      db._db.run('COMMIT');
      _save();
      return result;
    } catch (e) {
      try { db._db.run('ROLLBACK'); } catch (_) {}
      throw e;
    }
  };
}

async function init() {
  const SQL = await initSqlJs();

  // v2.0 schema: 删除旧数据库重建
  if (fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
    console.log('旧数据库已删除，重建 v2.0 schema');
  }

  const sqlDb = new SQL.Database();

  Object.assign(db, {
    _db: sqlDb,
    prepare: (sql) => new Statement(sqlDb, sql),
    exec: (sql) => { sqlDb.exec(sql); _save(); },
    run: (sql) => { sqlDb.run(sql); },
    transaction,
    pragma: (sql) => { sqlDb.exec(`PRAGMA ${sql}`); _save(); }
  });

  const psk = getProjectStatusKeys().map(k => `'${k}'`).join(',');
  const tsk = getStatusKeys().map(k => `'${k}'`).join(',');
  const ttk = getTaskTypeKeys().map(k => `'${k}'`).join(',');

  db.exec(`
    CREATE TABLE project_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER REFERENCES project_groups(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      status TEXT DEFAULT '${DEFAULT_PROJECT_STATUS}'
        CHECK(status IN (${psk})),
      start_date TEXT,
      end_date TEXT,
      owner TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      type TEXT DEFAULT '${DEFAULT_TASK_TYPE}'
        CHECK(type IN (${ttk})),
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE milestones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      date TEXT,
      status TEXT DEFAULT 'pending'
        CHECK(status IN ('pending','in_progress','completed')),
      deliverables TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      feature_id INTEGER REFERENCES features(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      assignee TEXT DEFAULT '',
      type TEXT DEFAULT '${DEFAULT_TASK_TYPE}'
        CHECK(type IN (${ttk})),
      priority TEXT DEFAULT 'medium'
        CHECK(priority IN ('low','medium','high','urgent')),
      status TEXT DEFAULT '${DEFAULT_TASK_STATUS}'
        CHECK(status IN (${tsk})),
      estimated_days REAL DEFAULT ${DEFAULT_ESTIMATED_DAYS},
      actual_days REAL DEFAULT 0,
      start_date TEXT,
      due_date TEXT,
      milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL,
      notes TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_projects_group ON projects(group_id);
    CREATE INDEX IF NOT EXISTS idx_features_project ON features(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_feature ON tasks(feature_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee);
    CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(project_id);
  `);

  // 种子数据
  try {
    const addGroup = db.prepare(
      "INSERT INTO project_groups (name, description) VALUES (?, ?)"
    );
    const addProject = db.prepare(
      "INSERT INTO projects (group_id, name, description, status, start_date, end_date, owner) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    const addFeature = db.prepare(
      "INSERT INTO features (project_id, name, description, type, sort_order) VALUES (?, ?, ?, ?, ?)"
    );
    const addMilestone = db.prepare(
      "INSERT INTO milestones (project_id, name, date, status, deliverables) VALUES (?, ?, ?, ?, ?)"
    );
    const addTask = db.prepare(
      "INSERT INTO tasks (project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, start_date, due_date, milestone_id, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );

    // 项目组
    const g1 = addGroup.run('核心业务线', '公司核心产品相关项目');
    const g2 = addGroup.run('内部平台', '内部工具和基础设施建设');

    // 项目1: 支付模块升级 (开发中)
    const p1 = addProject.run(g1.lastInsertRowid, '支付模块升级', '对接第三方支付接口，优化支付流程', 'dev', '2026-04-01', '2026-05-30', '张三');
    const f1 = addFeature.run(p1.lastInsertRowid, '支付网关', '第三方API对接', 'dev', 0);
    const f2 = addFeature.run(p1.lastInsertRowid, '退款流程', '退款业务逻辑', 'dev', 1);
    const f3 = addFeature.run(p1.lastInsertRowid, '前端支付页', '用户支付交互', 'design', 2);
    const ms1 = addMilestone.run(p1.lastInsertRowid, '接口联调完成', '2026-04-20', 'completed', '第三方API对接完成，单元测试通过');
    const ms2 = addMilestone.run(p1.lastInsertRowid, '上线发布', '2026-05-25', 'pending', '生产环境部署，监控就位');
    addTask.run(p1.lastInsertRowid, f1.lastInsertRowid, '第三方API对接', '张三', 'dev', 'urgent', 'in_progress', 5, 3, '2026-04-08', '2026-04-18', ms1.lastInsertRowid, '遇到文档不完整问题', 0);
    addTask.run(p1.lastInsertRowid, f1.lastInsertRowid, '支付回调处理', '张三', 'dev', 'high', 'pending', 3, 0, '2026-04-15', '2026-04-25', null, '', 1);
    addTask.run(p1.lastInsertRowid, f2.lastInsertRowid, '退款业务逻辑', '李四', 'dev', 'high', 'in_progress', 3, 1.5, '2026-04-20', '2026-05-05', null, '', 0);
    addTask.run(p1.lastInsertRowid, f2.lastInsertRowid, '退款审批流程', '李四', 'dev', 'medium', 'pending', 2, 0, '2026-04-25', '2026-05-10', null, '', 1);
    addTask.run(p1.lastInsertRowid, f3.lastInsertRowid, '支付页面UI设计', '王五', 'design', 'high', 'completed', 2, 2, '2026-04-10', '2026-04-18', null, 'Figma设计稿已完成', 0);
    addTask.run(p1.lastInsertRowid, f3.lastInsertRowid, '支付页面开发', '王五', 'dev', 'medium', 'pending', 2, 0, '2026-04-18', '2026-04-28', null, '', 1);
    addTask.run(p1.lastInsertRowid, null, '压力测试', '王五', 'test', 'high', 'pending', 3, 0, '2026-05-05', '2026-05-15', ms2.lastInsertRowid, '需准备测试数据', 0);
    addTask.run(p1.lastInsertRowid, null, '上线部署', '张三', 'release', 'urgent', 'pending', 1, 0, '2026-05-25', '2026-05-28', ms2.lastInsertRowid, '', 0);

    // 项目2: 内部工具平台 (开发中)
    const p2 = addProject.run(g2.lastInsertRowid, '内部工具平台', '开发团队内部使用的效率工具集', 'dev', '2026-04-10', '2026-06-15', '李四');
    const f4 = addFeature.run(p2.lastInsertRowid, '数据仪表盘', '可视化数据展示', 'dev', 0);
    const f5 = addFeature.run(p2.lastInsertRowid, '自动化部署', 'CI/CD集成', 'dev', 1);
    const ms3 = addMilestone.run(p2.lastInsertRowid, 'MVP版本', '2026-05-10', 'in_progress', '核心功能可用，内部试运行');
    const ms4 = addMilestone.run(p2.lastInsertRowid, '正式发布', '2026-06-10', 'pending', '全团队推广使用');
    addTask.run(p2.lastInsertRowid, null, '用户需求调研', '李四', 'design', 'high', 'completed', 1, 1, '2026-04-10', '2026-04-15', null, '', 0);
    addTask.run(p2.lastInsertRowid, null, '系统架构设计', '张三', 'design', 'high', 'completed', 2, 2, '2026-04-14', '2026-04-20', null, '', 1);
    addTask.run(p2.lastInsertRowid, f4.lastInsertRowid, '后端数据接口', '李四', 'dev', 'high', 'completed', 3, 3, '2026-04-20', '2026-04-28', ms3.lastInsertRowid, 'Express + SQLite', 0);
    addTask.run(p2.lastInsertRowid, f4.lastInsertRowid, '前端图表组件', '王五', 'dev', 'medium', 'in_progress', 3, 1.5, '2026-04-22', '2026-05-08', null, '', 1);
    addTask.run(p2.lastInsertRowid, f5.lastInsertRowid, 'CI流水线搭建', '李四', 'dev', 'high', 'pending', 2, 0, '2026-05-01', '2026-05-15', null, '', 0);
    addTask.run(p2.lastInsertRowid, null, '用户验收测试', '张三', 'test', 'medium', 'pending', 2, 0, '2026-05-15', '2026-05-25', ms4.lastInsertRowid, '', 0);

    // 项目3: Bug修复专项 (已上线)
    const p3 = addProject.run(g1.lastInsertRowid, 'Bug修复专项', '集中修复遗留系统bug', 'released', '2026-03-01', '2026-03-31', '王五');
    const f6 = addFeature.run(p3.lastInsertRowid, '登录模块修复', 'Session和认证问题', 'dev', 0);
    addTask.run(p3.lastInsertRowid, f6.lastInsertRowid, '登录超时问题', '王五', 'dev', 'urgent', 'completed', 2, 2, '2026-03-01', '2026-03-05', null, 'Session过期策略调整', 0);
    addTask.run(p3.lastInsertRowid, f6.lastInsertRowid, '报表导出乱码', '李四', 'dev', 'high', 'completed', 1, 1, '2026-03-05', '2026-03-10', null, '编码问题已修复', 1);
    addTask.run(p3.lastInsertRowid, null, '批量删除性能优化', '张三', 'dev', 'medium', 'completed', 1.5, 1.5, '2026-03-10', '2026-03-20', null, '改用批量SQL', 0);

    _save();
    console.log('种子数据已插入 (v2.0)');
  } catch (e) {
    console.error('种子数据插入失败:', e.message);
  }

  console.log('数据库初始化完成 (v2.0)');
  return db;
}

module.exports = { db, init };
