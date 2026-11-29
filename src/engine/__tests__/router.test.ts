import { it, expect } from 'vitest';
import { parseRoute, pathOf, sectionOf, gamePath } from '../../router';

it('reads each page from its address, ignoring trailing slashes', () => {
  expect(parseRoute('/')).toEqual({ name: 'home' });
  expect(parseRoute('/home/')).toEqual({ name: 'home' });
  expect(parseRoute('/battlelogs')).toEqual({ name: 'battlelogs' });
  expect(parseRoute('/battlelogs/stats/')).toEqual({ name: 'stats' });
  expect(parseRoute('/reviewer')).toEqual({ name: 'reviewer' });
  expect(parseRoute('/reviewer/1a2b3c4d/')).toEqual({ name: 'game', id: '1a2b3c4d' });
  expect(parseRoute('/about')).toEqual({ name: 'about' });
  expect(parseRoute('/signin')).toEqual({ name: 'signin' });
  expect(parseRoute('/reviewer/a/b')).toEqual({ name: 'notfound', path: '/reviewer/a/b' });
  expect(parseRoute('/nope')).toEqual({ name: 'notfound', path: '/nope' });
  // A cut-off % escape is a page that isn't there, not a crash.
  expect(parseRoute('/reviewer/%E0%A4')).toEqual({ name: 'notfound', path: '/reviewer/%E0%A4' });
});

it('gives each page one address, and the menu section it belongs to', () => {
  expect(pathOf(parseRoute('/'))).toBe('/home');
  expect(pathOf(parseRoute('/reviewer/abc/'))).toBe('/reviewer/abc');
  expect(gamePath('a b')).toBe('/reviewer/a%20b');
  expect(parseRoute(gamePath('a b'))).toEqual({ name: 'game', id: 'a b' });
  expect(sectionOf(parseRoute('/battlelogs/stats'))).toBe('battlelogs');
  expect(sectionOf(parseRoute('/reviewer/abc'))).toBe('reviewer');
  expect(sectionOf(parseRoute('/signin'))).toBeUndefined();
});
