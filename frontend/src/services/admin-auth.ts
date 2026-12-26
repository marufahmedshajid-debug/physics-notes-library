/** Sign-in for the site's administrators only. The session is an HttpOnly cookie that this code never sees. */
import { api } from './api';
import type { AdminUser } from '../types';

export const fetchAdmin = () => api<{ admin: AdminUser | null }>('/admin-auth/me').then((d) => d.admin);
export const adminSignIn = (email: string, password: string) => api<{ admin: AdminUser }>('/admin-auth/login', { method: 'POST', json: { email, password } }).then((d) => d.admin);
export const adminSignOut = () => api('/admin-auth/logout', { method: 'POST', json: {} });
export const changeAdminPassword = (currentPassword: string, newPassword: string) =>
  api('/admin/account/password', { method: 'POST', json: { currentPassword, newPassword } });
