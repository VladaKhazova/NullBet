import { Routes } from '@angular/router';

import { AppLayout } from './core/layout/app-layout/app-layout';

export const routes: Routes = [
  {
    path: '',
    component: AppLayout,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      {
        path: 'login',
        loadComponent: () => import('./pages/login/login').then((m) => m.Login),
        title: 'NullBet. Вход',
      },
      {
        path: 'register',
        loadComponent: () => import('./pages/register/register').then((m) => m.Register),
        title: 'NullBet. Регистрация',
      },
    ],
  },
  { path: '**', redirectTo: 'login' },
];
