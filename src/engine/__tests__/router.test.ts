import { it, expect } from 'vitest';
import { parseRoute, pathOf, sectionOf, gamePath, poolPath } from '../../router';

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

it('reads the calibration and admin pages, and their gold games', async () => {
  const { calibratePath, goldPath } = await import('../../router');
  expect(parseRoute('/calibrate/')).toEqual({ name: 'calibrate' });
  expect(parseRoute('/calibrate/abc')).toEqual({ name: 'calibrate', id: 'abc' });
  expect(parseRoute('/admin')).toEqual({ name: 'admin' });
  expect(parseRoute('/admin/gold/abc/')).toEqual({ name: 'admin', id: 'abc' });
  expect(parseRoute('/admin/abc')).toEqual({ name: 'notfound', path: '/admin/abc' });
  expect(parseRoute('/admin/pool')).toEqual({ name: 'pool' });
  expect(parseRoute('/admin/pool/abc/')).toEqual({ name: 'pool', id: 'abc' });
  expect(pathOf(parseRoute(poolPath('x')))).toBe('/admin/pool/x');
  expect(sectionOf(parseRoute('/admin/pool'))).toBe('admin');
  expect(parseRoute('/calibrate/%E0%A4')).toEqual({ name: 'notfound', path: '/calibrate/%E0%A4' });
  expect(pathOf(parseRoute(calibratePath('a b')))).toBe('/calibrate/a%20b');
  expect(pathOf(parseRoute(goldPath('x')))).toBe('/admin/gold/x');
  expect(sectionOf(parseRoute('/calibrate/x'))).toBe('calibrate');
  expect(sectionOf(parseRoute('/admin/gold/x'))).toBe('admin');
});
