/**
 * AI 语义编辑服务 v2.0
 * 支持 DeepSeek 和 Anthropic 两种后端
 */
const {
  PROJECT_STATUSES, DEFAULT_PROJECT_STATUS,
  TASK_STATUSES, DEFAULT_TASK_STATUS, COMPLETED_TASK_STATUS,
  TASK_TYPES, DEFAULT_TASK_TYPE,
  AI_CONFIG,
  getStatusKeys, getTaskTypeKeys,
} = require('../config');

function buildSystemPrompt() {
  const projectStatusList = PROJECT_STATUSES.map(s => `${s.key}(${s.label})`).join('|');
  const taskStatusList = TASK_STATUSES.map(s => `${s.key}(${s.label})`).join('|');
  const taskTypeList = TASK_TYPES.map(t => `${t.key}(${t.label})`).join('|');
  return `你是一个项目管理数据库编辑器。将用户的自然语言指令转换为 JSON 操作数组。

## 数据库表结构
- project_groups: { id, name, description }
- projects: { id, group_id, name, description, status(${projectStatusList}), start_date, end_date, owner }
- features: { id, project_id, name, description, type(${taskTypeList}), sort_order }
- milestones: { id, project_id, name, date, status(pending|in_progress|completed), deliverables }
- tasks: { id, project_id, feature_id, title, assignee, type(${taskTypeList}), priority(low|medium|high|urgent), status(${taskStatusList}), estimated_days, actual_days, start_date, due_date, milestone_id, notes }

## 操作类型
1. create_group: { action:"create_group", data:{ name, description? } }
2. update_group: { action:"update_group", id:<number>, data:{ ...变更字段 } }
3. delete_group: { action:"delete_group", id:<number> }
4. create_project: { action:"create_project", data:{ group_id?, name, description?, status?, start_date?, end_date?, owner? } }
5. update_project: { action:"update_project", id:<number>, data:{ ...变更字段 } }
6. delete_project: { action:"delete_project", id:<number> }
7. create_feature: { action:"create_feature", data:{ project_id:<number>, name, description?, type? } }
8. update_feature: { action:"update_feature", id:<number>, data:{ ...变更字段 } }
9. delete_feature: { action:"delete_feature", id:<number> }
10. create_task: { action:"create_task", data:{ project_id:<number>, feature_id?, title, assignee?, type?, priority?, status?, estimated_days?, actual_days?, start_date?, due_date?, milestone_id?, notes? } }
11. update_task: { action:"update_task", id:<number>, data:{ ...变更字段 } }
12. delete_task: { action:"delete_task", id:<number> }
13. create_milestone: { action:"create_milestone", data:{ project_id:<number>, name, date?, status?, deliverables? } }
14. update_milestone: { action:"update_milestone", id:<number>, data:{ ...变更字段 } }
15. delete_milestone: { action:"delete_milestone", id:<number> }
16. clarification: { action:"clarification", message:"需要用户澄清的问题" }

## 项目状态（研发六阶段）
${PROJECT_STATUSES.map(s => `- ${s.key}: ${s.label}`).join('\n')}
新建项目默认: ${DEFAULT_PROJECT_STATUS}

## 任务状态（执行状态）
${TASK_STATUSES.map(s => `- ${s.key}: ${s.label}`).join('\n')}
新建任务默认: ${DEFAULT_TASK_STATUS}
已完成状态: ${COMPLETED_TASK_STATUS}

## 任务类型（对应研发角色）
${TASK_TYPES.map(t => `- ${t.key}: ${t.label}`).join('\n')}
新建任务默认: ${DEFAULT_TASK_TYPE}

## 人天说明
- estimated_days: 预计工作量（人天），影响项目进度权重
- actual_days: 已花费人天，由用户更新
- 进度自动由 actual_days/estimated_days 计算

## 实体匹配规则
- 用户提到实体名称时从数据库快照中查找对应ID
- 优先精确匹配，其次子串匹配
- 找不到对应实体时返回 clarification
- 日期: "下周五""明天""5月20号" → YYYY-MM-DD
- 用户说"XX完成了"时把对应任务设为${COMPLETED_TASK_STATUS}

## 规则
1. 绝不编造ID，只用快照中的ID
2. create_task 必须填 project_id
3. create_feature/create_milestone 必须填 project_id
4. 除非用户明确说"删除"，否则不生成 delete 操作
5. update 只包含实际变更的字段
6. 只返回纯 JSON 数组，不要markdown包裹，不要额外解释
7. 不确定意图时用 clarification`;
}

function slimSnapshot() {
  const { db } = require('../db');
  return {
    groups: db.prepare('SELECT id, name FROM project_groups').all(),
    projects: db.prepare('SELECT id, group_id, name, status, start_date, end_date FROM projects').all(),
    features: db.prepare('SELECT id, project_id, name, type FROM features').all(),
    tasks: db.prepare('SELECT id, project_id, feature_id, title, assignee, type, priority, status, estimated_days, actual_days, due_date, milestone_id FROM tasks').all(),
    milestones: db.prepare('SELECT id, project_id, name, date, status FROM milestones').all(),
  };
}

function validateOperations(ops, snapshot) {
  const groupIds = new Set(snapshot.groups.map(g => g.id));
  const projectIds = new Set(snapshot.projects.map(p => p.id));
  const featureIds = new Set(snapshot.features.map(f => f.id));
  const taskIds = new Set(snapshot.tasks.map(t => t.id));
  const milestoneIds = new Set(snapshot.milestones.map(m => m.id));

  const validActions = [
    'create_group','update_group','delete_group',
    'create_project','update_project','delete_project',
    'create_feature','update_feature','delete_feature',
    'create_task','update_task','delete_task',
    'create_milestone','update_milestone','delete_milestone',
    'clarification',
  ];
  const validStatuses = {
    project: getStatusKeys().map(k => ({research:1,design:1,dev:1,test:1,staging:1,released:1}) ? ['research','design','dev','test','staging','released'] : ['research','design','dev','test','staging','released']),
    // Use hardcoded lists to be safe
    group: [],
    feature: [],
    task: getStatusKeys(),
    milestone: ['pending','in_progress','completed'],
  };
  validStatuses.project = ['research','design','dev','test','staging','released'];
  const validTypes = getTaskTypeKeys();
  const validPriorities = ['low','medium','high','urgent'];

  const idMap = {
    group: groupIds, project: projectIds, feature: featureIds,
    task: taskIds, milestone: milestoneIds,
  };

  for (const op of ops) {
    if (!validActions.includes(op.action)) return { valid: false, error: `未知操作: ${op.action}` };
    if (op.action === 'clarification') continue;

    const parts = op.action.split('_');
    const verb = parts[0];
    const entity = parts[1];

    if (verb === 'update' || verb === 'delete') {
      if (!op.id) return { valid: false, error: `${op.action} 缺少 id` };
      const setId = idMap[entity];
      if (setId && !setId.has(op.id)) return { valid: false, error: `${entity} id=${op.id} 不存在` };
    }

    if (verb === 'create') {
      if (!op.data) return { valid: false, error: `${op.action} 缺少 data` };
      if (entity === 'task' || entity === 'feature' || entity === 'milestone') {
        if (!op.data.project_id) return { valid: false, error: `${op.action} 缺少 project_id` };
      }
      if (entity === 'task' && !op.data.title) return { valid: false, error: 'create_task 缺少 title' };
      if (entity === 'project' && !op.data.name) return { valid: false, error: 'create_project 缺少 name' };
      if (entity === 'feature' && !op.data.name) return { valid: false, error: 'create_feature 缺少 name' };
      if (entity === 'milestone' && !op.data.name) return { valid: false, error: 'create_milestone 缺少 name' };
      if (entity === 'group' && !op.data.name) return { valid: false, error: 'create_group 缺少 name' };
    }

    const data = op.data || {};
    if (data.status && validStatuses[entity] && !validStatuses[entity].includes(data.status))
      return { valid: false, error: `无效状态: ${data.status}` };
    if (data.type && !validTypes.includes(data.type))
      return { valid: false, error: `无效类型: ${data.type}` };
    if (data.priority && !validPriorities.includes(data.priority))
      return { valid: false, error: `无效优先级: ${data.priority}` };
  }
  return { valid: true };
}

function attachCurrentState(ops, snapshot) {
  const groupMap = new Map(snapshot.groups.map(g => [g.id, g]));
  const projectMap = new Map(snapshot.projects.map(p => [p.id, p]));
  const featureMap = new Map(snapshot.features.map(f => [f.id, f]));
  const taskMap = new Map(snapshot.tasks.map(t => [t.id, t]));
  const milestoneMap = new Map(snapshot.milestones.map(m => [m.id, m]));

  const maps = { group: groupMap, project: projectMap, feature: featureMap, task: taskMap, milestone: milestoneMap };

  return ops.map(op => {
    if (op.action === 'clarification') return op;
    const parts = op.action.split('_');
    const verb = parts[0];
    const entity = parts[1];
    if ((verb === 'update' || verb === 'delete') && op.id) {
      op.current = maps[entity]?.get(op.id) || null;
    }
    return op;
  });
}

// ─── LLM 调用 ───

async function callDeepSeek(systemPrompt, userMessage, config) {
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      max_tokens: 4096,
      temperature: 0.1
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`DeepSeek API 错误 (${response.status}): ${errText}`);
  }

  const result = await response.json();
  return result.choices[0].message.content;
}

async function callAnthropic(systemPrompt, userMessage, config) {
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4096,
      system: [
        { type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }
      ],
      messages: [{ role: 'user', content: userMessage }]
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic API 错误 (${response.status}): ${errText}`);
  }

  const result = await response.json();
  return result.content[0].text;
}

function parseResponse(text) {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }
  const ops = JSON.parse(cleaned);
  if (!Array.isArray(ops)) throw new Error('LLM 返回的不是数组');
  return ops;
}

// ─── 主入口 ───

async function generateOperations(userInstruction) {
  const provider = AI_CONFIG.provider;
  const providerConfig = AI_CONFIG[provider];
  if (!providerConfig || !providerConfig.apiKey) {
    throw new Error(`请先在 .env 文件中配置 ${provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'ANTHROPIC_API_KEY'}`);
  }
  if (!userInstruction || !userInstruction.trim()) {
    throw new Error('指令不能为空');
  }

  const systemPrompt = buildSystemPrompt();
  const snapshot = slimSnapshot();
  const userMessage = `## 当前数据库状态\n\`\`\`json\n${JSON.stringify(snapshot, null, 2)}\n\`\`\`\n\n## 用户指令\n${userInstruction.trim()}`;

  let rawText;
  if (provider === 'anthropic') {
    rawText = await callAnthropic(systemPrompt, userMessage, providerConfig);
  } else {
    rawText = await callDeepSeek(systemPrompt, userMessage, providerConfig);
  }

  const ops = parseResponse(rawText);

  const validation = validateOperations(ops, snapshot);
  if (!validation.valid) {
    throw new Error(`AI 返回的操作校验不通过: ${validation.error}\n原始响应: ${rawText}`);
  }

  return {
    operations: attachCurrentState(ops, snapshot),
    raw: rawText
  };
}

module.exports = { generateOperations };
