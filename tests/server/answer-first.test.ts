import assert from 'node:assert/strict';
import test from 'node:test';
import { nextAnswerFirstQuestion } from '../../server/shared/handoff.ts';
import { formulateFollowUp } from '../../server/shared/bd.ts';

const config = {
  meta: { goal: 'qualify_and_book' },
  questions: [
    { key: 'need', wording: 'What are you looking for?' },
    { key: 'expertise', wording: 'How much do you already know?' },
  ],
};
const options = { qualified: false, discussionUseful: false, handoff: '' };

test('qualification only asks for a useful missing detail once', () => {
  assert.equal(nextAnswerFirstQuestion(config, {}, options), null);
  const selected = { ...options, suggestedKey: 'need' };
  assert.equal(nextAnswerFirstQuestion(config, {}, selected)?.key, 'need');
  assert.equal(nextAnswerFirstQuestion(config, { need: 'House purchase' }, selected), null);
  assert.equal(nextAnswerFirstQuestion(config, {}, { ...selected, askedKeys: ['need'] }), null);
  assert.equal(nextAnswerFirstQuestion(config, {}, { ...options, suggestedKey: 'expertise' }), null);
});

test('a qualified lead gets one proactive offer only when discussion would help', () => {
  const qualified = { ...options, qualified: true };
  assert.equal(nextAnswerFirstQuestion(config, {}, qualified), null);
  const useful = { ...qualified, discussionUseful: true };
  assert.equal(nextAnswerFirstQuestion(config, {}, useful)?.key, 'handoff_interest');
  for (const handoff of ['offered', 'declined']) {
    assert.equal(nextAnswerFirstQuestion(config, {}, { ...useful, handoff }), null);
  }
});

test('an already asked question or invalid wording does not trigger a fallback question', async () => {
  const history = [{ role: 'agent', content: 'I can help with that. What are you looking for?' }];
  for (const question of ['What are you looking for?', '### How can I help?']) {
    const wording = await formulateFollowUp({}, {}, config.questions[0], {}, history, '', async () => ({ question }), true);
    assert.equal(wording, '');
  }
});
