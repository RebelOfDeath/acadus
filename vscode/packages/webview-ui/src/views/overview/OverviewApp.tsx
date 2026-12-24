import { Button } from '../../kit/components/Button';
import { Icon } from '../../kit/components/Icon';
import { IconButton } from '../../kit/components/IconButton';
import { LinkButton } from '../../kit/components/LinkButton';
import { useCommand, useHostEvent, useClient } from '../../kit/host';
import type {
  AvailableFeature,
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

/** One answer to the first question: the job, what it does, and what it still needs. */
function Job(props: { job: AvailableFeature; run: (link: OverviewLink) => void }) {
  const { job } = props;
  const needs = job.status.startsWith('Needs');
  const text = (
    <>
      <Icon name={job.icon} />
      <span class="ov-job__text">
        <span class="ov-job__title">{job.title}</span>
        <span class="ov-job__summary">{job.summary}</span>
        {needs ? <span class="ov-job__summary">{job.status}</span> : null}
      </span>
    </>
  );
  const { link } = job;
  return (
    <li>
      {link ? (
        <button type="button" class="ov-job" onClick={() => props.run(link)}>
          {text}
        </button>
      ) : (
        <div class="ov-job ov-job--waiting">{text}</div>
      )}
    </li>
  );
}

/** The features that are not in use: one line each, with the state and the action that starts it. */
function Available(props: {
  title: string;
  features: readonly AvailableFeature[];
  run: (link: OverviewLink) => void;
}) {
  if (props.features.length === 0) return null;
  return (
    <section aria-labelledby="ov-available">
      <h2 id="ov-available" class="ov-group">
        {props.title}
      </h2>
      <ul class="ov-available">
        {props.features.map((feature) => (
          <li key={feature.id} class="ov-available__row" title={feature.summary}>
            <span>{feature.title}</span>
            <span class="ov-available__end">
              {feature.status ? <span class="acadus-muted">{feature.status}</span> : null}
              {feature.link ? (
                <LinkButton onClick={() => props.run(feature.link as OverviewLink)}>
                  {feature.link.label}
                </LinkButton>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function InUse(props: {
  features: readonly OverviewFeature[];
  run: (link: OverviewLink) => void;
  learnMore: (topic: string) => void;
}) {
  if (props.features.length === 0) return null;
  return (
    <>
      <h2 class="ov-group">In use</h2>
      {props.features.map((feature) => (
        <Feature key={feature.id} feature={feature} run={props.run} learnMore={props.learnMore} />
      ))}
    </>
  );
}

function Footer() {
  const command = useCommand();
  return (
    <footer class="ov-footer">
      <LinkButton onClick={() => command('acadus.openDocs')}>Documentation</LinkButton>
      <LinkButton onClick={() => command('acadus.openSettings')}>Settings</LinkButton>
      <LinkButton onClick={() => command('acadus.about')}>About Acadus</LinkButton>
    </footer>
  );
}

/** The first screen: one question, then the rest of the list. */
function Start(props: { state: Extract<OverviewState, { kind: 'start' }> }) {
  const { state } = props;
  const command = useCommand();
  const run = (link: OverviewLink) => command(link.command, ...(link.args ?? []));
  return (
    <div class="ov">
      <h1 class="ov-header__name">{state.question}</h1>
      <p class="acadus-muted">
        {state.folderOpen ? state.hint : 'Open the folder of your paper or project first.'}
      </p>
      {state.folderOpen ? null : (
        <div class="ov-actions">
          <Button onClick={() => command('workbench.action.files.openFolder')}>Open Folder</Button>
        </div>
      )}
      <ul class="ov-jobs">
        {state.jobs.map((job) => (
          <Job key={job.id} job={job} run={run} />
        ))}
      </ul>
      <InUse
        features={state.inUse}
        run={run}
        learnMore={(topic) => command('acadus.openDocs', topic)}
      />
      <Available title={state.alsoAvailable} features={state.available} run={run} />
      <Footer />
    </div>
  );
}

function ProjectOverview(props: { state: Extract<OverviewState, { kind: 'project' }> }) {
  const { state } = props;
  const command = useCommand();
  const client = useClient<OverviewProtocol>();
  const run = (link: OverviewLink) => command(link.command, ...(link.args ?? []));
  return (
    <div class="ov">
      <header class="ov-header">
        <h1 class="ov-header__name">{state.name}</h1>
        {state.summary ? <p class="acadus-muted">{state.summary}</p> : null}
        {state.status ? (
          <p class="ov-status">
            <Icon
              name={TONE_ICON[state.status.tone].icon}
              tone={TONE_ICON[state.status.tone].tone}
            />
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
        ) : null}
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
      <InUse
        features={state.features}
        run={run}
        learnMore={(topic) => command('acadus.openDocs', topic)}
      />
      <Available title={state.alsoAvailable} features={state.available} run={run} />
      <Footer />
    </div>
  );
}

export function OverviewApp() {
  const state = useHostEvent<OverviewProtocol, 'state'>('state');
  if (!state) return null;
  return state.kind === 'start' ? <Start state={state} /> : <ProjectOverview state={state} />;
}
