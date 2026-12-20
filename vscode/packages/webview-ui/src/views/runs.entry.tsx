import '../kit/kit.css';
import './runs/runs.css';
import { bootstrapView } from '../kit/bootstrap';
import type { RunsProtocol } from './runs/protocol';
import { RunsApp } from './runs/RunsApp';

bootstrapView<RunsProtocol>(RunsApp);
