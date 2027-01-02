import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const file = new URL('../pages/PartySuitePage.tsx', import.meta.url).pathname;
const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const elements: ts.JsxElement[] = [];
const visit = (node: ts.Node) => {
  if (ts.isJsxElement(node)) elements.push(node);
  ts.forEachChild(node, visit);
};
visit(source);

function classes(node: ts.JsxElement): string[] {
  for (const attr of node.openingElement.attributes.properties) {
    if (ts.isJsxAttribute(attr) && attr.name.getText(source) === 'className' && attr.initializer) {
      const init = attr.initializer;
      const text = ts.isStringLiteral(init) ? init.text : init.getText(source);
      return text.split(String.fromCharCode(10)).join(' ').split(' ').map((c) => c.replaceAll("'", '').replaceAll('{', '').replaceAll('}', ''));
    }
  }
  return [];
}

test('Party Suite user content wraps long words without clipping', () => {
  const markers = [
    "{activeDeck?.title || 'Live Trivia'}",
    '{activeQuestion.prompt}',
    '{opt}',
    '{s.playerName}',
    '{s.teamName}',
    '{poll.question}',
    '{ice.prompt}',
    '{d.winnerName}',
    '{d.prizeLabel}',
    '{ch.title}',
  ];
  for (const marker of markers) {
    const matches = elements.filter((e) => e.children.some((c) => c.getText(source) === marker));
    assert.ok(matches.length > 0, marker);
    for (const match of matches) {
      const cls = classes(match);
      assert.ok(cls.includes('[overflow-wrap:anywhere]'), marker + ' wraps long content');
      assert.equal(cls.some((c) => ['overflow-hidden', 'overflow-x-hidden', 'overflow-clip', 'whitespace-nowrap', 'truncate'].includes(c)), false, marker);
    }
  }

  const answer = elements.find((e) => e.getText(source).includes('String.fromCharCode(65 + idx)') && e.openingElement.tagName.getText(source) === 'button');
  assert.ok(answer);
  assert.ok(classes(answer).includes('[overflow-wrap:anywhere]'));
  assert.ok(classes(answer).includes('min-w-0'));

  const player = elements.find((e) => e.children.some((c) => c.getText(source) === '{s.playerName}'));
  assert.ok(player);
  const ancestors: ts.JsxElement[] = [];
  for (let node: ts.Node = player.parent; node && ancestors.length < 2; node = node.parent) {
    if (ts.isJsxElement(node)) ancestors.push(node);
  }
  assert.equal(ancestors.length, 2);
  for (const ancestor of ancestors) assert.ok(classes(ancestor).includes('min-w-0'));

  const title = elements.find((e) => e.children.some((c) => c.getText(source) === "{activeDeck?.title || 'Live Trivia'}"));
  assert.ok(title);
  assert.ok(classes(title).includes('max-w-full'));
});

test('public assets referenced by the page entry exist', () => {
  const root = new URL('../../', import.meta.url);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  let count = 0;
  for (const attribute of ['href=', 'src=']) {
    for (const part of html.split(attribute + '"').slice(1)) {
      const path = part.split('"')[0];
      if (path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/src/')) {
        assert.doesNotThrow(() => readFileSync(new URL('public' + path, root)), path);
        count++;
      }
    }
  }
  assert.ok(count > 0);
});
