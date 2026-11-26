import '../kit/kit.css';
import './forms.css';
import { bootstrapView } from '../kit/bootstrap';
import type { FormsProtocol } from './protocol';
import { FormsApp } from './FormsApp';

bootstrapView<FormsProtocol>(FormsApp);
