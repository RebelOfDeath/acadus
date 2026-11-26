import '../kit/kit.css';
import './experiments/experiments.css';
import { bootstrapView } from '../kit/bootstrap';
import { ExperimentsApp } from './experiments/ExperimentsApp';
import type { ExperimentsProtocol } from './experiments/protocol';

bootstrapView<ExperimentsProtocol>(ExperimentsApp);
