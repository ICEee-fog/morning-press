import test from 'node:test';
import assert from 'node:assert/strict';
import { createEdition } from '../index.mjs';
import { readInFork } from '../examples/read.mjs';
import { demo } from '../examples/demo.mjs';

const paper = await createEdition(demo);

test('fork uses the host query and passes only the edition and matching reader notes', async () => {
  const readings = [
    { number: 1, url: paper.items[1].url, note: 'Wrong article' },
    { number: 1, url: paper.items[0].url, note: 'Reading note', basis: 'article_excerpt', raw: 'Original page' },
  ];
  let request;
  await readInFork({ ...paper, readings }, {
    mainSessionId: 'main', cwd: '/example', disposeFork() {},
    async *query(args) {
      request = args;
      const session_id = args.options.sessionId;
      yield { type: 'system', subtype: 'init', session_id };
      yield { type: 'result', session_id, subtype: 'success', result: 'OK' };
    },
  });
  assert.equal(request.options.model, undefined);
  assert.equal(request.options.env, undefined);
  assert.match(request.prompt, /Reading note/);
  assert.doesNotMatch(request.prompt, /Wrong article|Original page|candidate_count/);
});

test('SDK reads in a distinct child, checks both IDs, and cleans only its own session even on error', async () => {
  for (const mode of ['ok', 'wrong-init', 'wrong-result', 'interrupt']) {
    let options, cleaned, closed = false;
    const read = readInFork(paper, {
      mainSessionId: 'main', cwd: '/example',
      query(args) {
        options = args.options;
        return {
          async *[Symbol.asyncIterator]() {
            yield { type: 'system', subtype: 'init', session_id: mode === 'wrong-init' ? 'main' : options.sessionId };
            if (mode === 'interrupt') throw Error('interrupted');
            yield { type: 'result', subtype: 'success', result: 'A note',
              session_id: mode === 'wrong-result' ? 'main' : options.sessionId };
          },
          close() { closed = true; },
        };
      },
      async disposeFork(id) { cleaned = id; },
    });
    if (mode === 'ok') assert.equal(await read, 'A note');
    else await assert.rejects(read);
    assert.equal(options.forkSession, true);
    assert.equal(options.resume, 'main');
    assert.notEqual(options.sessionId, 'main');
    assert.deepEqual(options.tools, []);
    assert.equal(closed, true);
    assert.equal(cleaned, options.sessionId);
  }
});

test('research is opt-in and only the foreground researcher can use web tools', async () => {
  let options;
  const result = await readInFork(paper, {
    mainSessionId: 'main', cwd: '/example', research: true, disposeFork() {},
    async *query(request) {
      options = request.options;
      const session_id = options.sessionId;
      yield { type: 'system', subtype: 'init', session_id };
      yield { type: 'result', parent_tool_use_id: 'nested', session_id: 'child', subtype: 'success', result: 'child' };
      yield { type: 'result', session_id, subtype: 'success', result: 'parent' };
    },
  });
  assert.equal(result, 'parent');
  assert.deepEqual(Object.keys(options.agents), ['web-researcher']);
  const worker = options.agents['web-researcher'];
  assert.equal(worker.model, 'haiku');
  assert.equal(worker.maxTurns, 8);
  assert.equal(worker.background, false);
  assert.deepEqual(worker.tools, ['WebSearch', 'WebFetch']);
  const hook = options.hooks.PreToolUse[0].hooks[0];
  const check = async (tool_name, tool_input, child = {}) =>
    (await hook({ tool_name, tool_input, ...child })).hookSpecificOutput;
  const task = { subagent_type: 'web-researcher', description: 'Read', prompt: 'Read this source' };
  const allowed = await check('Agent', task);
  assert.equal(allowed.permissionDecision, 'allow');
  assert.equal(allowed.updatedInput.run_in_background, false);
  for (const invalid of [{ model: 'other' }, { run_in_background: true }, { subagent_type: 'other' }, { isolation: 'worktree' }]) {
    assert.equal((await check('Agent', { ...task, ...invalid })).permissionDecision, 'deny');
    assert.equal((await options.canUseTool('Agent', { ...task, ...invalid })).behavior, 'deny');
  }
  const child = { agent_id: 'child', agent_type: 'web-researcher' };
  for (const name of ['Read', 'Edit', 'Bash', 'Skill', 'mcp__a__b', 'Agent']) {
    assert.equal((await check(name, task, child)).permissionDecision, 'deny');
    assert.equal((await options.canUseTool(name, task, { agentID: 'child' })).behavior, 'deny');
  }
  const url = 'https://example.org/facts';
  assert.equal((await check('WebFetch', { url }, child)).permissionDecision, 'allow');
  assert.equal((await check('WebSearch', { query: 'facts' }, child)).permissionDecision, 'allow');
  assert.equal((await check('WebFetch', { url })).permissionDecision, 'deny');
  assert.equal((await check('WebFetch', { url: 'http://localhost/' }, child)).permissionDecision, 'deny');
  assert.equal((await check('WebFetch', { url }, { ...child, agent_type: 'unknown' })).permissionDecision, 'deny');
});
