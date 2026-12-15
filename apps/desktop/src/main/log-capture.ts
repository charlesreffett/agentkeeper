import { installLogCapture } from './log-buffer'

// Imported first by index.ts so output from later module initializers is kept.
installLogCapture()
