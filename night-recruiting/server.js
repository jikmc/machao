const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const PORT = Number(process.env.PORT || 3080);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_FILE = path.join(__dirname, 'data', 'store.json');

const STAGES = [
  { id: 'new', label: '新线索' },
  { id: 'contacted', label: '已联系' },
  { id: 'interview', label: '待面试' },
  { id: 'offer', label: '已发邀约' },
  { id: 'onboarded', label: '已入职' },
  { id: 'rejected', label: '暂不合适' }
];

const WORKFLOW_ROLES = [
  { id: 'script', label: '剧本负责人', responsibility: '负责招聘口径、人物关系、对白和故事节奏。' },
  { id: 'shots', label: '镜头负责人', responsibility: '负责 KTV 场景、人物素材、镜头调度和字幕呈现。' },
  { id: 'review', label: '审核负责人', responsibility: '负责 18+、隐私、收入边界、字幕和时间轴质检。' }
];

const WORKFLOW_STATUSES = [
  { id: 'pending', label: '待处理' },
  { id: 'in_progress', label: '进行中' },
  { id: 'approved', label: '已通过' },
  { id: 'needs_changes', label: '需修改' }
];

const CHARACTER_MATERIALS = [
  { id: 'manager', label: 'KTV 夜场经理', kind: '角色', source: '仓库未发现可复用图片或视频', status: '需补充', guidance: '明确成年、职业着装、KTV 前台或包厢内出镜。' },
  { id: 'candidate', label: '成年求职者', kind: '角色', source: '仓库未发现可复用图片或视频', status: '需补充', guidance: '明确成年、自然咨询岗位，不使用暧昧或夸张表演。' },
  { id: 'venue', label: 'KTV 店内环境', kind: '场景', source: '仓库未发现可复用图片或视频', status: '需补充', guidance: '前台、包厢、点歌屏、走廊，保持同一门店视觉连续。' }
];

const DEFAULT_TIPS_POLICY = '小费按店内规则日结；实际收入因班次、客流和个人表现而异，不保证收入，不以固定金额承诺。';

function createWorkflow(input = {}) {
  const owners = {
    script: cleanString(input.scriptOwner, 80) || '剧本负责人',
    shots: cleanString(input.shotOwner, 80) || '镜头负责人',
    review: cleanString(input.reviewOwner, 80) || '审核负责人'
  };
  return WORKFLOW_ROLES.reduce((workflow, role, index) => {
    workflow[role.id] = {
      owner: owners[role.id],
      status: index === 0 ? 'in_progress' : 'pending',
      updatedAt: new Date().toISOString()
    };
    return workflow;
  }, {});
}

function normalizeWorkflow(workflow, fallbackInput = {}) {
  const fallback = createWorkflow(fallbackInput);
  return WORKFLOW_ROLES.reduce((result, role) => {
    const value = workflow && typeof workflow[role.id] === 'object' ? workflow[role.id] : {};
    result[role.id] = {
      owner: cleanString(value.owner, 80) || fallback[role.id].owner,
      status: WORKFLOW_STATUSES.some(status => status.id === value.status) ? value.status : fallback[role.id].status,
      updatedAt: cleanString(value.updatedAt, 40) || fallback[role.id].updatedAt
    };
    return result;
  }, {});
}

const DEFAULT_JOBS = [
  {
    id: 'host',
    title: '现场接待 / 服务生',
    minAge: 18,
    responsibilities: '负责迎宾、点单协助、包间服务与现场秩序维护。',
    shift: '晚班 19:00–次日 02:00，可协商排班',
    tipsPolicy: DEFAULT_TIPS_POLICY,
    status: 'open'
  },
  {
    id: 'bartender',
    title: '调酒师 / 吧台助理',
    minAge: 18,
    responsibilities: '按标准完成饮品出品、吧台备料、清洁和库存交接。',
    shift: '晚班 18:30–次日 02:30，具体以门店排班为准',
    tipsPolicy: DEFAULT_TIPS_POLICY,
    status: 'open'
  },
  {
    id: 'frontdesk',
    title: '前台 / 运营助理',
    minAge: 18,
    responsibilities: '负责预约登记、来访接待、基础数据记录和内容素材整理。',
    shift: '轮班制，晚班优先；面试时确认具体时段',
    tipsPolicy: DEFAULT_TIPS_POLICY,
    status: 'open'
  }
];

function createInitialStore() {
  return { jobs: DEFAULT_JOBS, leads: [], dramas: [] };
}

function ensureStore(dataFile) {
  const directory = path.dirname(dataFile);
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, JSON.stringify(createInitialStore(), null, 2), 'utf8');
  }
}

function readStore(dataFile) {
  ensureStore(dataFile);
  try {
    const value = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    return {
      jobs: Array.isArray(value.jobs) ? value.jobs : DEFAULT_JOBS,
      leads: Array.isArray(value.leads) ? value.leads : [],
      dramas: Array.isArray(value.dramas) ? value.dramas : []
    };
  } catch (error) {
    return createInitialStore();
  }
}

function writeStore(dataFile, store) {
  ensureStore(dataFile);
  fs.writeFileSync(dataFile, JSON.stringify(store, null, 2), 'utf8');
}

function cleanString(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function maskPhone(phone) {
  const normalized = cleanString(phone, 30).replace(/\s+/g, '');
  if (normalized.length < 7) return '已保护';
  return `${normalized.slice(0, 3)}****${normalized.slice(-4)}`;
}

function redactLead(lead) {
  return {
    id: lead.id,
    name: lead.name,
    phoneMasked: maskPhone(lead.phone),
    jobId: lead.jobId,
    stage: lead.stage,
    notes: lead.notes,
    privacyConsent: Boolean(lead.privacyConsent),
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt
  };
}

function validPhone(phone) {
  return /^[0-9+()\-\s]{6,24}$/.test(cleanString(phone, 30));
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(payload));
}

function sendText(response, status, content, contentType = 'text/plain; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(content);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('请求内容过大'));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('请求格式不是有效 JSON'));
      }
    });
    request.on('error', reject);
  });
}

function findJob(store, jobId) {
  return store.jobs.find(job => job.id === jobId);
}

function checkTimeline(shots) {
  const issues = [];
  const safeShots = Array.isArray(shots) ? shots : [];
  if (!safeShots.length) issues.push('至少需要一个 10 秒分镜。');

  safeShots.forEach((shot, shotIndex) => {
    const timeline = Array.isArray(shot.dialogueTimeline) ? shot.dialogueTimeline : [];
    if (shot.durationSeconds !== 10) issues.push(`第 ${shotIndex + 1} 段时长不是 10 秒。`);
    if (timeline.length > 2) issues.push(`第 ${shotIndex + 1} 段对白超过两句，请拆分镜头。`);
    timeline.forEach((line, lineIndex) => {
      const start = Number(line.start);
      const end = Number(line.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 10 || end <= start) {
        issues.push(`第 ${shotIndex + 1} 段第 ${lineIndex + 1} 句对白不在 0–10 秒内。`);
      }
      if (!['男声', '女声'].includes(line.speaker)) {
        issues.push(`第 ${shotIndex + 1} 段第 ${lineIndex + 1} 句缺少男声或女声标记。`);
      }
    });
    for (let index = 1; index < timeline.length; index += 1) {
      if (Number(timeline[index].start) < Number(timeline[index - 1].end)) {
        issues.push(`第 ${shotIndex + 1} 段对白时间重叠，请保留停顿。`);
      }
    }
  });

  return {
    ok: issues.length === 0,
    issues,
    summary: issues.length ? '需要修改对白时间轴。' : '时间轴通过：无重叠、每段不超过两句、均在 10 秒内。'
  };
}

function buildDrama(input, store) {
  const title = cleanString(input.title, 80) || '今晚，把机会说清楚';
  const job = findJob(store, input.jobId) || store.jobs[0];
  const setting = cleanString(input.setting, 100) || 'KTV 前台、包厢和点歌屏组成的竖屏直播间场景';
  const tone = cleanString(input.tone, 40) || '真实、快节奏、像直播间切片但不低俗';
  const hook = cleanString(input.hook, 120) || '把 KTV 里的真实工作、排班和结算规则拍给应聘者看。';
  const requestedCount = Number(input.sceneCount);
  const sceneCount = Number.isInteger(requestedCount) ? Math.min(6, Math.max(3, requestedCount)) : 6;
  const pairTemplates = [
    ['你们这里招什么岗位？', `主要招 ${job.title}，先把职责、班次和规则讲清楚。`],
    ['需要什么条件？', `年满 18 岁，能接受${job.shift}，具体安排面试时确认。`],
    ['收入怎么计算？', '小费按店内规则日结，但收入不保证，也不会用固定金额承诺。'],
    ['那工作会做些什么？', job.responsibilities],
    ['如果想了解，下一步怎么做？', '留下联系方式并确认隐私授权，我们只用于招聘联系。'],
    ['听起来信息挺透明。', '对，先了解清楚，再决定是否面试，任何问题都可以当场问。']
  ];
  const shots = Array.from({ length: sceneCount }, (_, index) => {
    const pair = pairTemplates[index % pairTemplates.length];
    const shotNumber = index + 1;
    const timeline = [
      { speaker: index % 2 === 0 ? '男声' : '女声', start: 1.5, end: 4.2, text: pair[0], subtitle: pair[0] },
      { speaker: index % 2 === 0 ? '女声' : '男声', start: 5.0, end: 8.7, text: pair[1], subtitle: pair[1] }
    ];
    const visual = index === 0
      ? `人物在${setting}自然入画，先展示环境和岗位海报，再切到两人保持安全距离的对话。`
      : `${setting}内的${index % 2 ? '吧台与排班表' : '接待区与工作动线'}，人物用克制表情完成一问一答。`;
    const musePrompt = [
      `第${shotNumber}段，时长严格 10 秒。${visual}`,
      `风格：${tone}。主题：${title}。核心信息：${hook}`,
      `仅允许两句对白：${timeline[0].start}–${timeline[0].end} 秒仅${timeline[0].speaker}说“${timeline[0].text}”；${timeline[1].start}–${timeline[1].end} 秒仅${timeline[1].speaker}说“${timeline[1].text}”。两句不得重叠。`,
      '对白之外保留停顿和表情表演；必须生成逐句同步的简体中文字幕，白字黑边、底部安全区、无乱码和漂移；禁止增加台词、旁白、背景笑声、夸大收入、暧昧动作和水印。保持人物五官、服装、音色与场景连续。外部视频 API 未接入，本提示词需手动复制到本地视频工具使用。'
    ].join(' ');
    return {
      id: `shot-${shotNumber}`,
      durationSeconds: 10,
      visual,
      camera: index % 2 ? '中近景固定机位，轻微推近' : '广角建立镜头，平稳切到中景',
      dialogueTimeline: timeline,
      musePrompt,
      qa: checkTimeline([{ durationSeconds: 10, dialogueTimeline: timeline }])
    };
  });
  const drama = {
    id: crypto.randomUUID(),
    title,
    jobId: job.id,
    jobTitle: job.title,
    setting,
    tone,
    hook,
    source: 'local-template',
    apiConnected: false,
    workflow: createWorkflow(input),
    characterMaterials: CHARACTER_MATERIALS,
    production: { generator: 'LocModel desktop', status: 'not_started', note: '本地电脑执行，不假设外部视频 API 已接通。' },
    shots,
    qa: checkTimeline(shots),
    createdAt: new Date().toISOString()
  };
  return drama;
}

function csvEscape(value) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

function leadsCsv(leads) {
  const header = ['姓名', '电话（脱敏）', '岗位', '阶段', '备注', '创建时间'];
  const rows = leads.map(lead => [lead.name, maskPhone(lead.phone), lead.jobId, lead.stage, lead.notes, lead.createdAt]);
  return [header, ...rows].map(row => row.map(csvEscape).join(',')).join('\n');
}

function contentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
  }[extension] || 'application/octet-stream';
}

function serveStatic(request, response) {
  const requestPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const relativePath = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relativePath);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return sendText(response, 403, 'Forbidden');
  fs.readFile(filePath, (error, content) => {
    if (error) return sendText(response, 404, 'Not Found');
    response.writeHead(200, { 'Content-Type': contentType(filePath), 'X-Content-Type-Options': 'nosniff' });
    response.end(content);
  });
}

function createServer(options = {}) {
  const dataFile = options.dataFile || process.env.NIGHT_RECRUITING_DATA || DEFAULT_DATA_FILE;
  ensureStore(dataFile);
  return http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
      return response.end();
    }
    try {
      if (requestUrl.pathname === '/api/health') return sendJson(response, 200, { ok: true, apiConnected: false, mode: 'local' });
      if (!requestUrl.pathname.startsWith('/api/')) return serveStatic(request, response);

      const store = readStore(dataFile);
      if (request.method === 'GET' && requestUrl.pathname === '/api/jobs') return sendJson(response, 200, { jobs: store.jobs });
      if (request.method === 'GET' && requestUrl.pathname === '/api/leads') return sendJson(response, 200, { leads: store.leads.map(redactLead), stages: STAGES });
      if (request.method === 'GET' && requestUrl.pathname === '/api/workflow/roles') return sendJson(response, 200, { roles: WORKFLOW_ROLES, statuses: WORKFLOW_STATUSES, characterMaterials: CHARACTER_MATERIALS });
      if (request.method === 'GET' && requestUrl.pathname === '/api/stats') {
        return sendJson(response, 200, {
          openJobs: store.jobs.filter(job => job.status === 'open').length,
          newLeads: store.leads.filter(lead => lead.stage === 'new').length,
          activeLeads: store.leads.filter(lead => !['rejected', 'onboarded'].includes(lead.stage)).length,
          dramas: store.dramas.length
        });
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/dramas') return sendJson(response, 200, { dramas: store.dramas });
      if (request.method === 'GET' && requestUrl.pathname === '/api/leads/export.csv') {
        return sendText(response, 200, `\ufeff${leadsCsv(store.leads)}`, 'text/csv; charset=utf-8');
      }
      if (request.method === 'GET' && requestUrl.pathname.startsWith('/api/dramas/')) {
        const dramaId = requestUrl.pathname.split('/').pop();
        const drama = store.dramas.find(item => item.id === dramaId);
        return drama ? sendJson(response, 200, drama) : sendJson(response, 404, { error: '短剧草稿不存在' });
      }

      if (request.method === 'PATCH' && requestUrl.pathname.match(/^\/api\/dramas\/[^/]+\/workflow$/)) {
        const dramaId = requestUrl.pathname.split('/')[3];
        const body = await readBody(request);
        const drama = store.dramas.find(item => item.id === dramaId);
        if (!drama) return sendJson(response, 404, { error: '短剧草稿不存在' });
        const stage = cleanString(body.stage, 20);
        if (!WORKFLOW_ROLES.some(role => role.id === stage)) return sendJson(response, 400, { error: '无效的协作阶段' });
        const status = cleanString(body.status, 20);
        if (!WORKFLOW_STATUSES.some(item => item.id === status)) return sendJson(response, 400, { error: '无效的协作状态' });
        const owner = cleanString(body.owner, 80);
        drama.workflow = normalizeWorkflow(drama.workflow);
        drama.workflow[stage] = {
          owner: owner || drama.workflow[stage].owner,
          status,
          updatedAt: new Date().toISOString()
        };
        if (stage === 'review' && status === 'approved') drama.production = { ...(drama.production || {}), generator: 'LocModel desktop', status: 'ready', note: '审核负责人已通过，可在本地电脑执行视频制作。' };
        writeStore(dataFile, store);
        return sendJson(response, 200, { drama });
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/jobs') {
        const body = await readBody(request);
        const minAge = Number(body.minAge || 18);
        if (minAge < 18) return sendJson(response, 400, { error: '夜场岗位最低年龄必须为 18 岁。' });
        const job = {
          id: crypto.randomUUID(),
          title: cleanString(body.title, 80),
          minAge,
          responsibilities: cleanString(body.responsibilities, 500),
          shift: cleanString(body.shift, 160),
          tipsPolicy: DEFAULT_TIPS_POLICY,
          status: 'open',
          createdAt: new Date().toISOString()
        };
        if (!job.title || !job.responsibilities || !job.shift) return sendJson(response, 400, { error: '岗位名称、职责和工作时段均为必填。' });
        store.jobs.unshift(job);
        writeStore(dataFile, store);
        return sendJson(response, 201, { job });
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/leads') {
        const body = await readBody(request);
        if (!body.privacyConsent) return sendJson(response, 400, { error: '请先确认隐私授权，联系方式仅用于招聘联系。' });
        if (!cleanString(body.name, 40) || !validPhone(body.phone)) return sendJson(response, 400, { error: '请填写有效的姓名和联系方式。' });
        if (!findJob(store, cleanString(body.jobId, 80))) return sendJson(response, 400, { error: '请选择有效岗位。' });
        const now = new Date().toISOString();
        const lead = {
          id: crypto.randomUUID(),
          name: cleanString(body.name, 40),
          phone: cleanString(body.phone, 30),
          jobId: cleanString(body.jobId, 80),
          stage: 'new',
          notes: cleanString(body.notes, 500),
          privacyConsent: true,
          createdAt: now,
          updatedAt: now
        };
        store.leads.unshift(lead);
        writeStore(dataFile, store);
        return sendJson(response, 201, { lead: redactLead(lead) });
      }

      if (request.method === 'PATCH' && requestUrl.pathname.startsWith('/api/leads/')) {
        const leadId = requestUrl.pathname.split('/').pop();
        const body = await readBody(request);
        const lead = store.leads.find(item => item.id === leadId);
        if (!lead) return sendJson(response, 404, { error: '线索不存在' });
        if (body.stage && !STAGES.some(stage => stage.id === body.stage)) return sendJson(response, 400, { error: '无效的线索阶段' });
        if (body.stage) lead.stage = body.stage;
        if (typeof body.notes === 'string') lead.notes = cleanString(body.notes, 500);
        lead.updatedAt = new Date().toISOString();
        writeStore(dataFile, store);
        return sendJson(response, 200, { lead: redactLead(lead) });
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/dramas/generate') {
        const body = await readBody(request);
        return sendJson(response, 200, { drama: buildDrama(body, store) });
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/dramas/qa') {
        const body = await readBody(request);
        return sendJson(response, 200, checkTimeline(body.shots || body.drama?.shots));
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/dramas') {
        const body = await readBody(request);
        const drama = body.drama || body;
        const qa = checkTimeline(drama.shots);
        if (!qa.ok) return sendJson(response, 400, { error: '时间轴质检未通过', qa });
        const saved = {
          ...drama,
          id: drama.id || crypto.randomUUID(),
          qa,
          workflow: normalizeWorkflow(drama.workflow),
          characterMaterials: Array.isArray(drama.characterMaterials) ? drama.characterMaterials : CHARACTER_MATERIALS,
          production: drama.production || { generator: 'LocModel desktop', status: 'not_started', note: '本地电脑执行，不假设外部视频 API 已接通。' },
          savedAt: new Date().toISOString()
        };
        store.dramas = [saved, ...store.dramas.filter(item => item.id !== saved.id)].slice(0, 50);
        writeStore(dataFile, store);
        return sendJson(response, 201, { drama: saved });
      }

      return sendJson(response, 404, { error: '接口不存在' });
    } catch (error) {
      if (!response.headersSent) sendJson(response, 400, { error: error.message || '请求处理失败' });
    }
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => {
    console.log(`夜场招人台已启动：http://localhost:${PORT}`);
  });
}

module.exports = { createServer, checkTimeline, buildDrama, maskPhone, DEFAULT_JOBS, STAGES, WORKFLOW_ROLES, WORKFLOW_STATUSES, CHARACTER_MATERIALS, normalizeWorkflow };
