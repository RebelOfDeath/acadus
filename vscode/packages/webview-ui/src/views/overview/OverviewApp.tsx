import { Button } from '../../kit/components/Button';
import { EmptyState } from '../../kit/components/EmptyState';
import { Icon } from '../../kit/components/Icon';
import { IconButton } from '../../kit/components/IconButton';
import { LinkButton } from '../../kit/components/LinkButton';
import { useCommand, useHostEvent, useClient } from '../../kit/host';
import type {
  GetStartedStep,
  OverviewFeature,
  OverviewLink,
  OverviewProtocol,
  OverviewState,
  StatusTone,
} from './protocol';

const TONE_ICON: Record<
  StatusTone,
  { icon: string; tone: 'error' | 'warning' | 'passed' | 'info' }
> = {
  error: { icon: 'error', tone: 'error' },
  warning: { icon: 'warning', tone: 'warning' },
  ok: { icon: 'pass', tone: 'passed' },
  info: { icon: 'info', tone: 'info' },
};

function Links(props: { links: readonly OverviewLink[]; run: (link: OverviewLink) => void }) {
  return (
    <>
      {props.links.map((link) => (
        <LinkButton key={link.label} onClick={() => props.run(link)}>
          {link.label}
        </LinkButton>
      ))}
    </>
  );
}

function GetStarted(props: {
  steps: readonly GetStartedStep[];
  run: (link: OverviewLink) => void;
  onHide: () => void;
}) {
  const done = props.steps.filter((step) => step.done && !step.optional).length;
  const required = props.steps.filter((step) => !step.optional).length;
  return (
    <section class="ov-card" aria-labelledby="ov-getstarted">
      <div class="ov-card__header">
        <h2 id="ov-getstarted" class="ov-card__title">
          Get started
        </h2>
        <span class="acadus-muted">
          {done} of {required}
        </span>
        <IconButton icon="close" label="Hide the Get started checklist" onClick={props.onHide} />
      </div>
      <ol class="ov-steps">
        {props.steps.map((step) => (
          <li key={step.label} class="ov-step">
            <Icon
              name={step.done ? 'pass-filled' : 'circle-large-outline'}
              tone={step.done ? 'passed' : 'skipped'}
              label={step.done ? 'Done' : 'To do'}
            />
            <span class={step.done ? 'ov-step__label ov-step__label--done' : 'ov-step__label'}>
              {step.label}
              {step.link && !step.done ? (
                <>
                  {' '}
                  <LinkButton onClick={() => props.run(step.link as OverviewLink)}>
                    {step.link.label}
                  </LinkButton>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Feature(props: {
  feature: OverviewFeature;
  run: (link: OverviewLink) => void;
  learnMore: (topic: string) => void;
}) {
  const { feature } = props;
  const describedBy = `ov-f-${feature.id}-d`;
  return (
    <section
      class="ov-feature"
      aria-labelledby={`ov-f-${feature.id}`}
      aria-describedby={describedBy}
      title={feature.description}
    >
      <div class="ov-feature__row">
        <Icon name={feature.icon} />
        <h3 class="ov-feature__title" id={`ov-f-${feature.id}`}>
          {feature.title}
        </h3>
        {feature.status ? (
          <span class="ov-feature__status acadus-muted">{feature.status}</span>
        ) : null}
        <IconButton
          class="ov-feature__help"
          icon="question"
          label={`Learn more about ${feature.title.toLowerCase()}`}
          onClick={() => props.learnMore(feature.topic)}
        />
      </div>
      <p id={describedBy} class="acadus-visually-hidden">
        {feature.description}
      </p>
      {feature.links.length > 0 ? (
        <div class="ov-links">
          <Links links={feature.links} run={props.run} />
        </div>
      ) : null}
    </section>
  );
}

function ProjectOverview(props: { state: Extract<OverviewState, { kind: 'project' }> }) {
  const { state } = props;
  const command = useCommand();
  const client = useClient<OverviewProtocol>();
  const run = (link: OverviewLink) => command(link.command, ...(link.args ?? []));
  const status = TONE_ICON[state.status.tone];
  return (
    <div class="ov">
      <header class="ov-header">
        <h1 class="ov-header__name">{state.name}</h1>
        <p class="acadus-muted">{state.summary}</p>
        <p class="ov-status">
          <Icon name={status.icon} tone={status.tone} />
          <span class="ov-status__text">
            {state.status.text}
            {state.status.link ? (
              <>
                {' '}
                <Links links={[state.status.link]} run={run} />
              </>
            ) : null}
          </span>
        </p>
        {state.pdfOutOfDate ? (
          <p class="ov-status">
            <Icon name="warning" tone="warning" />
            <span class="ov-status__text">
              The PDF is out of date with the propagated values{' '}
              <LinkButton onClick={() => command('acadus.compile')}>Compile</LinkButton>
            </span>
          </p>
        ) : null}
      </header>
      {state.getStarted ? (
        <GetStarted
          steps={state.getStarted.steps}
          run={run}
          onHide={() => {
            client.request('hideGetStarted').catch(() => undefined);
          }}
        />
      ) : null}
      <h2 class="ov-group">Features</h2>
      {state.features.map((feature) => (
        <Feature
          key={feature.id}
          feature={feature}
          run={run}
          learnMore={(topic) => command('acadus.openDocs', topic)}
        />
      ))}
      <footer class="ov-footer">
        <LinkButton onClick={() => command('acadus.openDocs')}>Documentation</LinkButton>
        <LinkButton onClick={() => command('acadus.openSettings')}>Settings</LinkButton>
        <LinkButton onClick={() => command('acadus.about')}>About Acadus</LinkButton>
      </footer>
    </div>
  );
}

export function OverviewApp() {
  const state = useHostEvent<OverviewProtocol, 'state'>('state');
  const command = useCommand();
  if (!state) return null;
  if (state.kind === 'notSetUp') {
    return (
      <div class="ov">
        <EmptyState title="This project is not an Acadus project yet" icon="beaker">
          Initializing creates .acadus/ with the manifest, a manuscript from a plain or venue
          template, and the instructions AI agents need. Nothing existing is overwritten.
        </EmptyState>
        <div class="ov-actions">
          <Button onClick={() => command('acadus.initializeProject')}>
            Initialize Research Project…
          </Button>
          <LinkButton onClick={() => command('acadus.openDocs', 'quickstart')}>
            Getting started
          </LinkButton>
        </div>
      </div>
    );
  }
  return <ProjectOverview state={state} />;
}
