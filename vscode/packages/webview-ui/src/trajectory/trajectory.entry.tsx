import '../kit/kit.css';
import './trajectory.css';
import { bootstrapView } from '../kit/bootstrap';
import type { TrajectoryProtocol } from './protocol';
import { TrajectoryApp } from './TrajectoryApp';

bootstrapView<TrajectoryProtocol>(TrajectoryApp);
