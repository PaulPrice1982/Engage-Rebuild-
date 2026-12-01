import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantOpening, materialiseAssistantBehaviour, readAssistantBehaviour } from '../../server/shared/assistant-behaviour.mjs';
import { handoffQualification } from '../../server/shared/handoff.ts';
import { memoryService } from './helpers/memory-service.ts';

test('published legacy behaviour moves once and survives subsequent enquiry edits', async () => {
  const workspace = { id: 'A', greeting: 'Welcome', tone: 'formal', fallback_message: 'We do not have that information.' };
  const published = { id: 'published', workspace_id: 'A', status: 'published', version: 1, greeting: 'What are you working on?', disclosure: 'This is an AI assistant.', request_type: 'appointment', goal: 'qualify_only' };
  const { service } = memoryService({ Workspace: [workspace], BDConfigVersion: [published, { ...published, id: 'other', workspace_id: 'B', greeting: 'Other tenant' }] });
  const migrated = await materialiseAssistantBehaviour(service, workspace);
  assert.equal(migrated.opening, published.greeting);
  assert.equal(migrated.requestType, 'appointment');
  assert.equal(migrated.goal, 'qualify_only');
  assert.equal(migrated.tone, 'formal');
  assert.equal(assistantOpening(migrated), 'This is an AI assistant. What are you working on?');
  await service.entities.BDConfigVersion.update(published.id, { greeting: 'Retired enquiry wording', goal: 'answer_only' });
  assert.deepEqual(await readAssistantBehaviour(service, await service.entities.Workspace.get('A')), migrated);
});

test('zero or high historical scores cannot decide whether to offer follow-up', () => {
  const config = { behaviour: { goal: 'qualify_and_book' } };
  assert.equal(handoffQualification(config, true), true);
  assert.equal(handoffQualification(config, false), false);
  assert.equal(handoffQualification({ behaviour: { goal: 'answer_only' } }, true), false);
  assert.equal(handoffQualification({ behaviour: { goal: 'answer_only' } }, false, true), true);
});
