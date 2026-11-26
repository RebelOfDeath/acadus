import '../kit/kit.css';
import './review.css';
import { bootstrapView } from '../kit/bootstrap';
import type { ReviewProtocol } from './protocol';
import { ReviewApp } from './ReviewApp';

bootstrapView<ReviewProtocol>(ReviewApp);
