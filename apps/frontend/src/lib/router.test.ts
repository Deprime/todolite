import { describe, expect, it } from 'bun:test';

import { buildPath, matchRoute, paths } from './router';

describe('matchRoute', () => {
  it('resolves every screen and extracts its parameters', () => {
    expect(matchRoute('/')).toEqual({ name: 'home', params: {} });
    expect(matchRoute('/teams/abc')).toEqual({ name: 'home', params: { teamId: 'abc' } });
    expect(matchRoute('/teams/abc/settings')).toEqual({
      name: 'team-settings',
      params: { teamId: 'abc' },
    });
    expect(matchRoute('/projects/p1')).toEqual({ name: 'project', params: { projectId: 'p1' } });
    expect(matchRoute('/lists/l1')).toEqual({ name: 'list', params: { listId: 'l1' } });
    expect(matchRoute('/invite/tok')).toEqual({ name: 'invite', params: { token: 'tok' } });
    expect(matchRoute('/shared/tok')).toEqual({ name: 'shared', params: { token: 'tok' } });
    expect(matchRoute('/settings')).toEqual({ name: 'settings', params: {} });
    expect(matchRoute('/login')).toEqual({ name: 'login', params: {} });
  });

  it('is not confused by query, hash, trailing slashes or Telegram parameters', () => {
    expect(matchRoute('/lists/l1/?x=1#tgWebAppData=abc').params).toEqual({ listId: 'l1' });
    expect(matchRoute('/teams/abc///').params).toEqual({ teamId: 'abc' });
  });

  it('reports unknown paths instead of throwing', () => {
    expect(matchRoute('/nope').name).toBe('not-found');
    expect(matchRoute('/teams/abc/unknown').name).toBe('not-found');
    expect(matchRoute('/lists').name).toBe('not-found');
  });

  it('decodes parameters', () => {
    expect(matchRoute('/teams/a%2Fb').params).toEqual({ teamId: 'a/b' });
  });
});

describe('paths', () => {
  it('mirror the route table', () => {
    expect(paths.home('t1')).toBe('/teams/t1');
    expect(paths.teamSettings('t1')).toBe('/teams/t1/settings');
    expect(paths.project('p1')).toBe('/projects/p1');
    expect(paths.list('l1')).toBe('/lists/l1');
    expect(paths.invite('invite_a')).toBe('/invite/invite_a');
    expect(paths.shared('list_a')).toBe('/shared/list_a');
    expect(paths.settings).toBe('/settings');
    expect(paths.login).toBe('/login');
    for (const path of [paths.home('t1'), paths.list('l1'), paths.shared('x')]) {
      expect(matchRoute(path).name).not.toBe('not-found');
    }
  });

  it('escape values that contain reserved characters', () => {
    expect(buildPath('/lists/:listId', { listId: 'a/b?c' })).toBe('/lists/a%2Fb%3Fc');
  });
});
