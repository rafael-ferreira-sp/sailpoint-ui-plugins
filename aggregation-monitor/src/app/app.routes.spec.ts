import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, type Routes } from '@angular/router';

import { routes } from './app.routes';

@Component({ template: '' })
class MonitorStub {}

/** The real route table with the lazy monitor page swapped for an empty one. */
const testRoutes: Routes = routes.map((route) => (route.path === 'monitor' ? { ...route, loadComponent: () => MonitorStub } : route));

describe('routes', () => {
  it('has the monitor as the only page', () => {
    expect(routes.filter((route) => route.loadComponent).map((route) => route.path)).toEqual(['monitor']);
  });

  it.each(['/', '/monitor', '/schedules', '/sources/abc123', '/tasks', '/tasks/abc123?kind=account', '/anything/else'])(
    'opens %s on the monitor',
    async (url) => {
      TestBed.configureTestingModule({ providers: [provideRouter(testRoutes)] });
      const router = TestBed.inject(Router);
      await router.navigateByUrl(url);
      expect(router.url.split('?')[0]).toBe('/monitor');
    },
  );
});
