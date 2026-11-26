import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../kit/components/Button';
import { EmptyState } from '../kit/components/EmptyState';
import { IconButton } from '../kit/components/IconButton';
import { Toolbar, ToolbarSeparator, ToolbarSpacer } from '../kit/components/Toolbar';
import { useClient, useHostEvent, useHostListener } from '../kit/host';
import { readFrameMessage, routeMessage, themeMessage } from './frameMessages';
import { ideaIdOfHash } from './ideaId';
import type { KbTabProtocol, KbTabState, KbTheme } from './protocol';

/**
 * The knowledge base tab: a toolbar over the acadus-kb web UI in a frame. The frame loads from the proxy of the
 * extension host (decision L8); the page here only sets its address, passes the theme and route changes by
 * `postMessage`, and relays what the page in the frame reports (its location and links that leave it).
 */
export function KbTabApp() {
  const client = useClient<KbTabProtocol>();
  const state = useHostEvent<KbTabProtocol, 'state', KbTabState | undefined>('state', undefined);
  // The kit subscribes to the host's events after the first paint, and the host may answer the first `ready` before
  // that. Saying it again once the subscription exists makes the host send the state a second time.
  useEffect(() => client.notify('ready'), [client]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [hash, setHash] = useState('');
  const theme = useRef<KbTheme | undefined>(undefined);
  const origin = state?.phase === 'ready' ? state.origin : undefined;

  const send = (message: unknown) => {
    if (origin !== undefined) frame.current?.contentWindow?.postMessage(message, origin);
  };

  useHostListener<KbTabProtocol, 'theme'>('theme', (payload) => {
    theme.current = payload.theme;
    send(themeMessage(payload.theme));
  });
  // The route asked for last. A page that is still loading has not heard a route sent to it, so the frame is told
  // again when it has loaded.
  const route = useRef<string | undefined>(undefined);
  useHostListener<KbTabProtocol, 'route'>('route', (payload) => {
    route.current = payload.route;
    send(routeMessage(payload.route));
  });

  useEffect(() => {
    if (origin === undefined) return;
    const listener = (event: MessageEvent) => {
      const message = readFrameMessage(event, frame.current?.contentWindow, origin);
      if (!message) return;
      if (message.type === 'location') {
        setHash(message.hash);
        client.notify('location', { hash: message.hash });
      } else client.notify('openExternal', { url: message.url });
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [client, origin]);

  const ideaId = ideaIdOfHash(hash);
  const command = (id: string, ...args: unknown[]) => {
    client.request('command', { id, args }).catch((error: unknown) => {
      client.notify('error', { message: error instanceof Error ? error.message : String(error) });
    });
  };

  return (
    <div class="kbtab">
      <Toolbar label="Knowledge base" class="kbtab__toolbar">
        <span class="kbtab__name">
          <span class="codicon codicon-library" aria-hidden="true" />
          {state?.phase === 'ready' ? state.name : 'Knowledge Base'}
        </span>
        <ToolbarSeparator />
        {state?.phase === 'ready' && !state.hosted ? (
          <IconButton
            icon="sync"
            label="Sync the knowledge base"
            onClick={() => command('acadus.knowledgeBase.sync')}
          >
            Sync
          </IconButton>
        ) : null}
        <IconButton
          icon="lightbulb"
          label={
            ideaId ? `Plan an implementation of ${ideaId}` : 'Plan an implementation from an idea'
          }
          onClick={() => command('acadus.implementation.planFromIdea', ideaId)}
        >
          Plan from idea
        </IconButton>
        <IconButton
          icon="history"
          label={ideaId ? `Show the trajectory of ${ideaId}` : 'Show the trajectory of an idea'}
          onClick={() => command('acadus.trajectory.show', ideaId)}
        >
          Trajectory
        </IconButton>
        <ToolbarSpacer />
        <IconButton
          icon="refresh"
          label="Reload the knowledge base"
          onClick={() => client.notify('toolbar', { id: 'reload' })}
        >
          Reload
        </IconButton>
        <IconButton
          icon="link-external"
          label="Open the knowledge base in the browser"
          onClick={() => client.notify('toolbar', { id: 'openInBrowser' })}
        >
          Open in Browser
        </IconButton>
        <IconButton
          icon="question"
          label="Help on the knowledge base"
          onClick={() => command('acadus.openDocs', 'knowledge-base')}
        >
          Help
        </IconButton>
      </Toolbar>
      <div class="kbtab__body">
        {state === undefined || state.phase === 'starting' ? (
          <EmptyState title={state?.message ?? 'Starting the knowledge base…'} icon="loading" />
        ) : state.phase === 'failed' ? (
          <EmptyState
            title={state.title}
            icon="warning"
            actions={state.actions.map((action, index) => (
              <Button
                key={action.id}
                secondary={index > 0}
                onClick={() => client.notify('action', { id: action.id })}
              >
                {action.label}
              </Button>
            ))}
          >
            {state.message}
          </EmptyState>
        ) : (
          <iframe
            key={state.generation}
            ref={frame}
            class="kbtab__frame"
            title={state.name}
            src={state.src}
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"
            onLoad={() => {
              if (theme.current) send(themeMessage(theme.current));
              if (route.current !== undefined) send(routeMessage(route.current));
            }}
          />
        )}
      </div>
    </div>
  );
}
