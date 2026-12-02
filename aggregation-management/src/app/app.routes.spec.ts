import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, type Routes } from '@angular/router';

import { routes } from './app.routes';

@Component({ template: '' })
class SchedulesStub {}

/** The real route table with the lazy Scheduled aggregations page swapped for an empty one. */
const testRoutes: Routes = routes.map((route) => (route.path === 'schedules' ? { ...route, loadComponent: () => SchedulesStub } : route));

describe('routes', () => {
  it('has Scheduled aggregations as the only page', () => {
    expect(routes.filter((route) => route.loadComponent).map((route) => route.path)).toEqual(['schedules']);
  });

  it.each(['/', '/schedules', '/sources/abc123', '/tasks', '/tasks/abc123?kind=account', '/aggregation-tasks', '/anything/else'])(
    'opens %s on Scheduled aggregations',
    async (url) => {
      TestBed.configureTestingModule({ providers: [provideRouter(testRoutes)] });
      const router = TestBed.inject(Router);
      await router.navigateByUrl(url);
      expect(router.url.split('?')[0]).toBe('/schedules');
    },
  );
});
