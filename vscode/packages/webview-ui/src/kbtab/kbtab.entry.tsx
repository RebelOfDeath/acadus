import '../kit/kit.css';
import './kbtab.css';
import { bootstrapView } from '../kit/bootstrap';
import type { KbTabProtocol } from './protocol';
import { KbTabApp } from './KbTabApp';

bootstrapView<KbTabProtocol>(KbTabApp);
