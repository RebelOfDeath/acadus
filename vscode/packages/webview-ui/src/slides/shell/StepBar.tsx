import type { Store } from '../store';
import { ToolButton } from './icons';

/** The steps of an animated slide. */
export function StepBar(props: { store: Store }) {
  const { store } = props;
  const count = store.slide?.stepCount ?? 1;
  const { step } = store.state;
  if (count < 2) return null;
  return (
    <div class="sl-steps" role="group" aria-label="Steps of the slide">
      <ToolButton
        icon="minus"
        label="Step before"
        disabled={step <= 1}
        onClick={() => store.setStep(step - 1)}
      />
      <input
        type="range"
        min="1"
        max={count}
        value={step}
        aria-label="Step"
        aria-valuetext={`Step ${step} of ${count}`}
        onInput={(event) => store.setStep(Number(event.currentTarget.value))}
        onKeyDown={(event) => event.stopPropagation()}
      />
      <ToolButton
        icon="plus"
        label="Next step"
        disabled={step >= count}
        onClick={() => store.setStep(step + 1)}
      />
      <span class="sl-steps__text">
        Step {step} of {count}
      </span>
    </div>
  );
}
