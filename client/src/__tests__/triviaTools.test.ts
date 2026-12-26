import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAboutUsQuiz,
  containsProfanity,
  generateSafeAutoName,
  parseBulkTriviaDeck,
  sanitizeGuestText,
} from '../utils/triviaTools.ts';

test('parseBulkTriviaDeck parses valid Q | Correct | W1 | W2 | W3 lines and flags malformed lines', () => {
  const raw = [
    '# Comment line ignored',
    'What is 2 + 2? | 4 | 3 | 5 | 6',
    'Capital of Japan? | Tokyo | Kyoto | Osaka | Nara',
    'Malformed single field line',
  ].join('\n');

  const res = parseBulkTriviaDeck(raw);
  assert.equal(res.questions.length, 2);
  assert.equal(res.errors.length, 1);
  assert.equal(res.questions[0].options[res.questions[0].correctIndex], '4');
  assert.equal(res.questions[1].options[res.questions[1].correctIndex], 'Tokyo');
});

test('buildAboutUsQuiz turns 5 fun facts into a 5-question quiz with exact correct answers', () => {
  const quiz = buildAboutUsQuiz('Maya & Jordan', [
    { topic: 'First coffee spot', answer: 'Harbor Roasters', decoy1: 'Starbucks', decoy2: 'Diner', decoy3: 'Bakery' },
    { topic: 'Dog name', answer: 'Waffles' },
    { topic: 'Honeymoon city', answer: 'Kyoto' },
    { topic: 'Favorite snack', answer: 'Truffle Fries' },
    { topic: 'Song on repeat', answer: 'Golden Hour' },
  ]);
  assert.equal(quiz.length, 5);
  assert.equal(quiz[0].options[quiz[0].correctIndex], 'Harbor Roasters');
  assert.equal(quiz[1].options[quiz[1].correctIndex], 'Waffles');
  assert.ok(quiz[0].prompt.includes('Maya & Jordan'));
});

test('Venue/Kid-Safe Auto-Names and profanity filter behave cleanly', () => {
  const autoName = generateSafeAutoName(42);
  assert.match(autoName, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.equal(containsProfanity('Cosmic Otter'), false);
  assert.equal(containsProfanity('what the fuck'), true);
  assert.equal(sanitizeGuestText('shithead', 'Friendly Guest'), 'Friendly Guest');
  assert.equal(sanitizeGuestText('  Table 4 Crew  '), 'Table 4 Crew');
});
