import type { AcadusWorkspace, IconStatus } from '@acadus/core';
import { TikzIconServiceKey } from '@acadus/core';
import type { IconRequests } from '@acadus/webview-ui/tikz/protocol';

const MAX_QUERY = 200;

type Handlers = {
  [M in keyof IconRequests]: (
    params: IconRequests[M]['params'],
  ) => Promise<IconRequests[M]['result']>;
};

/** The icon search and the packs, for the diagram editor and the slide editor. */
export function iconRequests(workspace: AcadusWorkspace): Handlers {
  const icons = workspace.get(TikzIconServiceKey);
  const status = (): Promise<IconStatus> => icons.status();
  return {
    iconStatus: status,
    async searchIcons({ query }) {
      const { icons: found, problem } = await icons.search(String(query).slice(0, MAX_QUERY), {
        online: await icons.isOnline(),
      });
      return { icons: found, ...(problem === undefined ? {} : { problem }) };
    },
    async setOnlineIcons({ online }) {
      await icons.setOnline(online === true);
      return await status();
    },
    async changeIconPack({ id, installed }) {
      if (installed) await icons.install(String(id));
      else await icons.remove(String(id));
      return await status();
    },
  };
}
