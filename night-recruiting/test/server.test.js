const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createServer } = require('../server');

async function withServer(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'night-recruiting-'));
  const server = createServer({ dataFile: path.join(directory, 'store.json') });
  await new Promise(resolve => server.listen(0, resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('岗位接口默认包含 18+ 和不保证收入说明', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/jobs`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.ok(body.jobs.length >= 3);
    assert.ok(body.jobs.every(job => job.minAge >= 18));
    assert.ok(body.jobs.every(job => job.tipsPolicy.includes('不保证')));
  });
});

test('线索必须授权，返回值不包含完整手机号', async () => {
  await withServer(async baseUrl => {
    const rejected = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '小林', phone: '13812345678', jobId: 'host' })
    });
    assert.equal(rejected.status, 400);

    const accepted = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '小林', phone: '13812345678', jobId: 'host', privacyConsent: true })
    });
    const body = await accepted.json();
    assert.equal(accepted.status, 201);
    assert.equal(body.lead.phone, undefined);
    assert.equal(body.lead.phoneMasked, '138****5678');
  });
});

test('短剧生成包含六段十秒镜头且时间轴通过质检', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/dramas/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '今晚招人', jobId: 'host', sceneCount: 6 })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.drama.apiConnected, false);
    assert.equal(body.drama.shots.length, 6);
    assert.ok(body.drama.shots.every(shot => shot.durationSeconds === 10));
    assert.equal(body.drama.qa.ok, true);
    assert.deepEqual(Object.keys(body.drama.workflow), ['script', 'shots', 'review']);
    assert.equal(body.drama.workflow.script.status, 'in_progress');
    assert.equal(body.drama.workflow.shots.status, 'pending');
    assert.ok(body.drama.shots.every(shot => shot.dialogueTimeline.every(line => line.subtitle === line.text)));
  });
});

test('制作协作接口提供三负责人和人物素材检索结果', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/workflow/roles`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.roles.map(role => role.id), ['script', 'shots', 'review']);
    assert.equal(body.characterMaterials.length, 3);
    assert.ok(body.characterMaterials.every(material => material.status === '需补充'));
  });
});

test('保存短剧后可以更新审核负责人状态', async () => {
  await withServer(async baseUrl => {
    const generated = await fetch(`${baseUrl}/api/dramas/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'KTV直播间招聘', scriptOwner: 'A', shotOwner: 'B', reviewOwner: 'C' })
    });
    const draft = (await generated.json()).drama;
    const savedResponse = await fetch(`${baseUrl}/api/dramas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ drama: draft })
    });
    const saved = (await savedResponse.json()).drama;
    const updatedResponse = await fetch(`${baseUrl}/api/dramas/${saved.id}/workflow`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stage: 'review', status: 'approved' })
    });
    const updated = (await updatedResponse.json()).drama;
    assert.equal(updatedResponse.status, 200);
    assert.equal(updated.workflow.review.owner, 'C');
    assert.equal(updated.workflow.review.status, 'approved');
    assert.equal(updated.production.status, 'ready');
  });
});

test('线索导出只输出脱敏电话', async () => {
  await withServer(async baseUrl => {
    await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '小周', phone: '13987654321', jobId: 'host', privacyConsent: true })
    });
    const response = await fetch(`${baseUrl}/api/leads/export.csv`);
    const csv = await response.text();
    assert.match(csv, /139\*\*\*\*4321/);
    assert.doesNotMatch(csv, /13987654321/);
  });
});
