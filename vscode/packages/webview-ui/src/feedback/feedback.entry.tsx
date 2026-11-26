import '../kit/kit.css';
import './feedback.css';
import { bootstrapView } from '../kit/bootstrap';
import type { FeedbackProtocol } from './protocol';
import { FeedbackApp } from './FeedbackApp';

bootstrapView<FeedbackProtocol>(FeedbackApp);
