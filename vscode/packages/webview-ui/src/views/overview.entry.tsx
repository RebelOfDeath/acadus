import '../kit/kit.css';
import './overview/overview.css';
import { bootstrapView } from '../kit/bootstrap';
import { OverviewApp } from './overview/OverviewApp';
import type { OverviewProtocol } from './overview/protocol';

bootstrapView<OverviewProtocol>(OverviewApp);
