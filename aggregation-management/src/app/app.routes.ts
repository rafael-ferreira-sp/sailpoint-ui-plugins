import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: 'schedules', loadComponent: () => import('./features/schedules/schedules.component').then((m) => m.SchedulesComponent) },
  { path: '**', redirectTo: 'schedules' },
];
