import { afterEach } from 'vitest';
import { TempProjects } from './tempProject';

/**
 * Call once at the top of a test file (or describe block). Projects created through the returned
 * registry are deleted after each test.
 */
export function useTempProjects(): TempProjects {
  const projects = new TempProjects();
  afterEach(async () => {
    await projects.disposeAll();
  });
  return projects;
}
