import './viewer.css';
import { bootstrapView } from '../kit';
import { PdfApp } from './PdfApp';
import type { PdfProtocol } from './protocol';

bootstrapView<PdfProtocol>(PdfApp);
