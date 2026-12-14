import { describe, expect, it } from 'vitest';
import { createAppRoutes } from './router';

describe('Knowledge route', () => {
  it('is included beneath the authenticated application shell', () => {
    const routes = createAppRoutes();
    const protectedRoute = routes.find((route) => route.children?.some((child) => child.children));
    const shell = protectedRoute?.children?.find((route) => route.children);
    expect(shell?.children?.some((route) => route.path === 'knowledge')).toBe(true);
  });
});
