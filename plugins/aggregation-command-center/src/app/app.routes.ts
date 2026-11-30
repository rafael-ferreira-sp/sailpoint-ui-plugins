import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/fleet/fleet.component').then((m) => m.FleetComponent) },
  {
    path: 'sources/:id',
    loadComponent: () => import('./features/source-detail/source-detail.component').then((m) => m.SourceDetailComponent),
  },
  { path: 'tasks', loadComponent: () => import('./features/tasks/running-tasks.component').then((m) => m.RunningTasksComponent) },
  { path: 'tasks/:id', loadComponent: () => import('./features/tasks/task-monitor.component').then((m) => m.TaskMonitorComponent) },
  { path: '**', redirectTo: '' },
];
