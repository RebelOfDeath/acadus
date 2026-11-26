import { defineSuite } from '../support/definition';
import { irisProject } from '../support/projects';

export const suite = defineSuite({
  // The iris example with stand-in producers, for the MCP server's integration suite (E7).
  name: 'mcp',
  testFile: 'mcp.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    const project = await irisProject();
    return project && { target: project.dir, projects: [project] };
  },
});
